import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorize, AuthError, corsHeaders } from "../_shared/auth.ts";
import { embedar, EmbedErro, paraVetor } from "../_shared/embed.ts";
// mktingest · Fase 4.4: recebe dados públicos de mercado coletados fora do banco (GitHub Actions).
// Só aceita token de dispositivo com escopo mktingest:* (nunca sessão de usuário).
// Só grava em mkt.* (dados públicos). Não toca em lançamento, conta ou cofre.
//   fonte "tesouro": { linhas: [{tipo, vencimento, data, taxa_compra, taxa_venda, pu_compra, pu_venda, pu_base}] }
//   fonte "b3":      { linhas: [{ticker, data, nome, bdi, abertura, maxima, minima, fechamento, negocios, volume}] } (COTAHIST)
//   fonte "cvm":     { tickers: [{ticker, cnpj}], fundamentos: [{cnpj, dt_refer, ...contas e indicadores}] } (DFP)
// Fase 5.4 (documentos públicos; embeddings feitos aqui, com a chave do Gemini no Secret):
//   fonte "docs_plano": {}  -> ativos da Watchlist (só código e CNPJ) e documentos que já existem
//   fonte "docs":       { documento: {fonte, chave, versao, ticker, emissor, categoria, titulo, data_doc, url, hash, paginas},
//                         trechos: [{ordem, pagina, texto}] }   (1 documento por chamada, até 200 trechos)
//   fonte "docs_fim":   { ok, gravados, fnet_inativos: [ids], erro }

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const NUM = /^(-?\d+(\.\d+)?)?$/;
const CNPJ = /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/;
const CAMPOS_CVM = ["receita", "ebit", "lucro", "lucro_controladora", "pl", "pl_controladora", "ativo_total", "caixa", "divida_bruta",
  "da", "ebitda", "divida_liquida", "acoes", "acoes_informadas", "lpa", "vpa", "roe", "margem_liquida", "dl_ebitda"];

const URL_DOC = /^https:\/\/(www\.rad\.cvm\.gov\.br|fnet\.bmfbovespa\.com\.br|www\.bcb\.gov\.br)\//;

// Um documento público com seus trechos: tudo validado antes de gastar cota de embedding.
function docInvalido(inp: Record<string, unknown>): string | null {
  const d = inp.documento as Record<string, unknown> | undefined, t = inp.trechos;
  if (!d || typeof d !== "object") return "documento ausente";
  if (!["cvm", "fnet", "copom"].includes(String(d.fonte))) return "fonte do documento inválida";
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(String(d.chave))) return "chave inválida";
  if (!Number.isInteger(d.versao) || (d.versao as number) < 1 || (d.versao as number) > 999) return "versão inválida";
  if (d.ticker != null && !/^[A-Z0-9]{4,12}$/.test(String(d.ticker))) return "código inválido";
  for (const [c, max] of [["emissor", 120], ["categoria", 120], ["titulo", 300]] as const) {
    if (typeof d[c] !== "string" || !(d[c] as string).trim() || (d[c] as string).length > max) return `${c} inválido`;
  }
  if (!DATA.test(String(d.data_doc))) return "data inválida";
  if (typeof d.url !== "string" || d.url.length > 500 || !URL_DOC.test(d.url)) return "link fora das fontes oficiais";
  if (!/^[0-9a-f]{64}$/.test(String(d.hash))) return "hash inválido";
  if (d.paginas != null && !(Number.isInteger(d.paginas) && (d.paginas as number) >= 0 && (d.paginas as number) < 5000)) return "páginas inválidas";
  if (!Array.isArray(t) || t.length < 1 || t.length > 200) return "trechos: de 1 a 200";
  for (const x of t) {
    if (!x || !Number.isInteger(x.ordem) || (x.pagina != null && !Number.isInteger(x.pagina)) ||
      typeof x.texto !== "string" || !x.texto.trim() || x.texto.length > 4000) return "trecho inválido";
  }
  return null;
}

async function rpc(nome: string, corpo: unknown) {
  return await fetch(`${SB_URL}/rest/v1/rpc/${nome}`, {
    method: "POST",
    headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

// Lote da CVM: valida cada código e cada empresa; números finitos ou null.
function cvmInvalido(inp: Record<string, unknown>): string | null {
  const t = inp.tickers, f = inp.fundamentos;
  if (!Array.isArray(t) || !Array.isArray(f) || f.length === 0 || t.length > 5000 || f.length > 5000) return "tickers/fundamentos inválidos";
  for (const x of t) if (!x || !/^[A-Z0-9]{4}[3-8]$/.test(String(x.ticker)) || !CNPJ.test(String(x.cnpj))) return "código inválido";
  for (const x of f) {
    if (!x || !CNPJ.test(String(x.cnpj)) || !DATA.test(String(x.dt_refer)) || !Number.isInteger(x.versao) ||
      typeof x.nome !== "string" || x.nome.length > 120 || !["consolidado", "individual"].includes(x.demonstracao) ||
      typeof x.acoes_conferidas !== "boolean") return "empresa inválida";
    for (const c of CAMPOS_CVM) if (x[c] !== null && x[c] !== undefined && !(typeof x[c] === "number" && Number.isFinite(x[c]))) return `campo ${c} inválido`;
  }
  return null;
}

Deno.serve(async (req) => {
  const CORS = corsHeaders(req);
  const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return j({ error: "use POST" }, 405);
  try {
    let who;
    try { who = await authorize(req, "mktingest", null, "write"); }
    catch (e) { if (e instanceof AuthError) return j({ error: e.message }, e.status); throw e; }
    if (who.kind !== "device") return j({ error: "só a coleta automática envia dados de mercado" }, 403);
    const inp = await req.json().catch(() => null);
    const fonte = inp && inp.fonte;
    if (fonte === "docs_plano") {
      const r = await rpc("docs_plano", {});
      if (!r.ok) { console.error("docs_plano", r.status, await r.text()); return j({ error: "falha ao ler" }, 502); }
      return j(await r.json());
    }
    if (fonte === "docs") {
      const erro = docInvalido(inp);
      if (erro) return j({ error: erro }, 400);
      const trechos = inp.trechos as { ordem: number; pagina?: number; texto: string }[];
      let vetores: number[][];
      try {
        // o título entra junto: ajuda o vetor a saber de que empresa/assunto é o trecho
        vetores = await embedar(trechos.map((t) => `${inp.documento.titulo}\n${t.texto}`), "RETRIEVAL_DOCUMENT");
      } catch (e) {
        if (e instanceof EmbedErro) { console.error("embed", e.message); return j({ error: "embedding indisponível", detalhe: e.message }, e.status === 429 ? 429 : 502); }
        throw e;
      }
      const r = await rpc("docs_ingerir", {
        p_doc: inp.documento,
        p_trechos: trechos.map((t, i) => ({ ordem: t.ordem, pagina: t.pagina ?? null, texto: t.texto, embedding: paraVetor(vetores[i]) })),
      });
      if (!r.ok) { console.error("docs_ingerir", r.status, await r.text()); return j({ error: "falha ao gravar" }, 502); }
      return j(await r.json());
    }
    if (fonte === "docs_fim") {
      const inativos = Array.isArray(inp.fnet_inativos) ? inp.fnet_inativos.map(String).filter((x: string) => /^\d{1,12}$/.test(x)).slice(0, 5000) : [];
      const r = await rpc("docs_fim", {
        p_ok: inp.ok === true, p_gravados: Number.isInteger(inp.gravados) ? inp.gravados : 0,
        p_fnet_inativos: inativos, p_erro: typeof inp.erro === "string" ? inp.erro.slice(0, 500) : null,
      });
      if (!r.ok) { console.error("docs_fim", r.status, await r.text()); return j({ error: "falha ao gravar" }, 502); }
      return j(await r.json());
    }
    if (fonte === "cvm") {
      const erro = cvmInvalido(inp);
      if (erro) return j({ error: erro }, 400);
      const rc = await fetch(`${SB_URL}/rest/v1/rpc/cvm_ingerir`, {
        method: "POST",
        headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_tickers: inp.tickers, p_fundamentos: inp.fundamentos }),
      });
      if (!rc.ok) { console.error("ingerir cvm", rc.status, await rc.text()); return j({ error: "falha ao gravar" }, 502); }
      return j(await rc.json());
    }
    if (fonte !== "tesouro" && fonte !== "b3") return j({ error: "fonte deve ser tesouro, b3, cvm ou docs" }, 400);
    const linhas = inp.linhas;
    if (!Array.isArray(linhas) || linhas.length === 0 || linhas.length > 5000) return j({ error: "linhas: lista de 1 a 5000" }, 400);
    const campos = fonte === "tesouro"
      ? ["taxa_compra", "taxa_venda", "pu_compra", "pu_venda", "pu_base"]
      : ["abertura", "maxima", "minima", "fechamento", "negocios", "volume"];
    for (const l of linhas) {
      const ok = l && DATA.test(String(l.data)) && campos.every((c) => NUM.test(String(l[c] ?? ""))) && (fonte === "tesouro"
        ? typeof l.tipo === "string" && /^Tesouro [\p{L}\d +]{1,60}$/u.test(l.tipo) && DATA.test(String(l.vencimento))
        : /^[A-Z0-9]{4,12}$/.test(String(l.ticker)) && ["02", "12", "14"].includes(l.bdi) && String(l.fechamento ?? "") !== "" &&
          typeof (l.nome ?? "") === "string" && String(l.nome ?? "").length <= 40);
      if (!ok) return j({ error: "linha inválida", linha: l }, 400);
    }
    const r = await fetch(`${SB_URL}/rest/v1/rpc/${fonte === "tesouro" ? "tesouro_ingerir" : "b3_ingerir"}`, {
      method: "POST",
      headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_linhas: linhas }),
    });
    if (!r.ok) { console.error("ingerir", fonte, r.status, await r.text()); return j({ error: "falha ao gravar" }, 502); }
    return j(await r.json());
  } catch (e) {
    console.error("mktingest", e);
    return j({ error: "erro interno" }, 500);
  }
});
