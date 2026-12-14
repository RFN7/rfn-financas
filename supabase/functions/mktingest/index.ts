import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorize, AuthError, corsHeaders } from "../_shared/auth.ts";
// mktingest · Fase 4.4: recebe dados públicos de mercado coletados fora do banco (GitHub Actions).
// Só aceita token de dispositivo com escopo mktingest:* (nunca sessão de usuário).
// Só grava em mkt.* (dados públicos). Não toca em lançamento, conta ou cofre.
//   fonte "tesouro": { linhas: [{tipo, vencimento, data, taxa_compra, taxa_venda, pu_compra, pu_venda, pu_base}] }
//   fonte "b3":      { linhas: [{ticker, data, nome, bdi, abertura, maxima, minima, fechamento, negocios, volume}] } (COTAHIST)

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const NUM = /^(-?\d+(\.\d+)?)?$/;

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
    if (fonte !== "tesouro" && fonte !== "b3") return j({ error: "fonte deve ser tesouro ou b3" }, 400);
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
