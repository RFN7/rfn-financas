import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorize, AuthError, corsHeaders } from "../_shared/auth.ts";
import { chamarClaude, LlmBloqueado, textoDe } from "../_shared/llm.ts";
import { executarFerramenta, FERRAMENTAS } from "../_shared/ferramentas.ts";
import { responder } from "../_shared/pergunta.ts";
import { gerarResumo, MES_RE, mesesSP } from "../_shared/resumo.ts";
import { FichaErro, gerarPontos, TICKER_RE } from "../_shared/ficha.ts";
import { AvaliacaoErro, rodarAvaliacao } from "../_shared/avaliacao_rodar.ts";
// assistente · Fase 5.1 (docs/fase5/plano.md). Só leitura: não grava lançamento, não move dinheiro.
//   action "status": uso do mês (gasto em R$, teto, modelo, últimas chamadas). Não chama a IA.
//   action "teste":  uma chamada mínima ao Claude para medir custo real e conferir a chave.
//                    Não envia nenhum dado financeiro. Respeita o teto como qualquer chamada.
//   action "ferramentas": lista as ferramentas somente leitura (Fase 5.2). Não chama a IA.
//   action "ferramenta":  roda UMA ferramenta com a sessão do usuário e devolve o resultado, sem IA e sem custo.
//                         Serve para conferir que cada número é o mesmo da tela correspondente.
//   action "pergunta":    "Pergunte ao RFN" (Fase 5.3). A IA usa só as ferramentas acima, com a sessão do usuário;
//                         o conferidor (_shared/validador.ts) checa cada número. Não guarda pergunta nem resposta.
//   action "resumo":      resumo escrito do mês do cofre (Fase 5.5, _shared/resumo.ts), conferido número a número.
//   action "avaliacao":   Fase 5.7, parte B: os casos FICTÍCIOS de _shared/avaliacao_casos.ts com a IA de verdade (só o dono,
//                         1x a cada 10 min, custo no teto). action "avaliacoes": últimas rodadas, sem IA.
//   action "ficha":       "pontos de atenção" de um ativo da Watchlist (Fase 5.6, _shared/ficha.ts), opinião conferida
//                         número a número; os números da ficha o painel lê direto de public.ficha_empresa, sem IA.

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

Deno.serve(async (req) => {
  const CORS = corsHeaders(req);
  const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return j({ error: "use POST" }, 405);
  try {
    let who;
    try { who = await authorize(req, "assistente", null, "read"); }
    catch (e) { if (e instanceof AuthError) return j({ error: e.message }, e.status); throw e; }
    if (who.kind !== "user" || !who.userId) return j({ error: "o assistente é só para quem está logado no painel" }, 403);
    const inp = await req.json().catch(() => ({}));

    if (inp.action === "status") {
      // lê com a sessão do próprio usuário (a função do banco confere se é membro)
      const r = await fetch(`${SB_URL}/rest/v1/rpc/ia_uso_resumo`, {
        method: "POST",
        headers: { apikey: SB_ANON, Authorization: req.headers.get("authorization")!, "Content-Type": "application/json" },
        body: "{}",
      });
      if (!r.ok) return j({ error: "falha ao ler o uso" }, 502);
      return j({ ...(await r.json()), chave_configurada: !!Deno.env.get("ANTHROPIC_API_KEY") });
    }

    if (inp.action === "teste") {
      try {
        const { resposta, custo } = await chamarClaude({
          userId: who.userId,
          tipo: "teste",
          system: "Você é o teste de conexão do app RFN Finanças. Responda em português, numa frase curta.",
          messages: [{ role: "user", content: "Confirme que a conexão funciona." }],
          maxTokens: 2000,
          effort: "low",
        });
        return j({
          ok: true, texto: textoDe(resposta), modelo: resposta.model, parada: resposta.stop_reason,
          tokens: { entrada: resposta.usage.input_tokens, saida: resposta.usage.output_tokens }, custo,
        });
      } catch (e) {
        if (e instanceof LlmBloqueado) return j({ ok: false, codigo: e.codigo, error: e.message }, e.status);
        console.error("assistente teste", e);
        return j({ ok: false, error: "a IA não respondeu; tente de novo mais tarde" }, 502);
      }
    }

    if (inp.action === "ferramentas") {
      return j({ ok: true, ferramentas: FERRAMENTAS.map((f) => ({ nome: f.name, descricao: f.description, parametros: Object.keys(f.input_schema.properties) })) });
    }

    if (inp.action === "ferramenta") {
      const cofre = typeof inp.cofre === "string" ? inp.cofre : "";
      if (!/^[a-z0-9-]{1,40}$/.test(cofre)) return j({ error: "cofre inválido" }, 400);
      if (typeof inp.nome !== "string") return j({ error: "informe o nome da ferramenta" }, 400);
      const r = await executarFerramenta(inp.nome, inp.entrada ?? {}, { cofre, authorization: req.headers.get("authorization")! });
      return j(r, r.ok === false ? 422 : 200);
    }

    if (inp.action === "pergunta") {
      const cofre = typeof inp.cofre === "string" ? inp.cofre : "";
      if (!/^[a-z0-9-]{1,40}$/.test(cofre)) return j({ error: "cofre inválido" }, 400);
      const pergunta = typeof inp.pergunta === "string" ? inp.pergunta.trim() : "";
      if (pergunta.length < 2) return j({ error: "escreva a pergunta" }, 400);
      if (pergunta.length > 500) return j({ error: "pergunta muito longa (até 500 letras)" }, 400);
      const hoje = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
      try {
        return j(await responder({ userId: who.userId, cofre, authorization: req.headers.get("authorization")!, pergunta, hoje }));
      } catch (e) {
        if (e instanceof LlmBloqueado) return j({ ok: false, codigo: e.codigo, error: e.message }, e.status);
        console.error("assistente pergunta", e);
        return j({ ok: false, error: "a IA não respondeu; tente de novo mais tarde" }, 502);
      }
    }

    if (inp.action === "resumo") {
      const cofre = typeof inp.cofre === "string" ? inp.cofre : "";
      if (!/^[a-z0-9-]{1,40}$/.test(cofre)) return j({ error: "cofre inválido" }, 400);
      const mes = typeof inp.mes === "string" && inp.mes ? inp.mes : mesesSP().atual;
      if (!MES_RE.test(mes)) return j({ error: "mês inválido (use AAAA-MM)" }, 400);
      try {
        return j(await gerarResumo({ userId: who.userId, mes, cofre }));
      } catch (e) {
        if (e instanceof LlmBloqueado) return j({ ok: false, codigo: e.codigo, error: e.message }, e.status);
        console.error("assistente resumo", e);
        return j({ ok: false, error: "não foi possível escrever o resumo agora" }, 502);
      }
    }

    if (inp.action === "ficha") {
      const cofre = typeof inp.cofre === "string" ? inp.cofre : "";
      if (!/^[a-z0-9-]{1,40}$/.test(cofre)) return j({ error: "cofre inválido" }, 400);
      const ticker = typeof inp.ticker === "string" ? inp.ticker.trim().toUpperCase() : "";
      if (!TICKER_RE.test(ticker)) return j({ error: "código inválido" }, 400);
      try {
        return j(await gerarPontos({ userId: who.userId, authorization: req.headers.get("authorization")!, cofre, ticker }));
      } catch (e) {
        if (e instanceof FichaErro) return j({ ok: false, error: e.message }, e.status);
        if (e instanceof LlmBloqueado) return j({ ok: false, codigo: e.codigo, error: e.message }, e.status);
        console.error("assistente ficha", e);
        return j({ ok: false, error: "não foi possível escrever os pontos de atenção agora" }, 502);
      }
    }

    if (inp.action === "avaliacao") {
      try {
        return j(await rodarAvaliacao(who.userId));
      } catch (e) {
        if (e instanceof AvaliacaoErro) return j({ ok: false, error: e.message }, e.status);
        if (e instanceof LlmBloqueado) return j({ ok: false, codigo: e.codigo, error: e.message }, e.status);
        console.error("assistente avaliacao", e);
        return j({ ok: false, error: "a avaliação não terminou; veja as últimas rodadas" }, 502);
      }
    }

    if (inp.action === "avaliacoes") {
      const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/ia_avaliacoes_listar`, {
        method: "POST",
        headers: { apikey: Deno.env.get("SUPABASE_ANON_KEY")!, Authorization: req.headers.get("authorization")!, "Content-Type": "application/json" },
        body: "{}",
      });
      return j(await r.json(), r.ok ? 200 : 403);
    }

    return j({ error: "action deve ser status, teste, ferramentas, ferramenta, pergunta, resumo, ficha, avaliacao ou avaliacoes" }, 400);
  } catch (e) {
    console.error("assistente", e);
    return j({ error: "erro interno" }, 500);
  }
});
