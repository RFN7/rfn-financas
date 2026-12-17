import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorize, AuthError, corsHeaders } from "../_shared/auth.ts";
import { gerarResumo, LlmBloqueado, mesesSP } from "../_shared/resumo.ts";
// avisos · Fase 3.5 (ADR 0003): lista o que vence nos próximos dias e as metas estouradas.
// Só lê. Nunca paga, marca conta ou altera lançamento; nunca envia e-mail (quem envia é o Apps Script).
//   action "pendentes": Apps Script, 1×/dia, token de dispositivo com escopo avisos:*.
//                       Devolve a lista e registra em fin.avisos_enviados (cada item sai uma vez por mês).
//   action "previa":    sessão do painel ou token; mesma lista, sem registrar.
//   action "resumo_mensal": Fase 5.5. Resumo escrito do mês ANTERIOR de cada cofre do dono, para o e-mail do dia 1º.
//                       A IA escreve; o conferidor checa cada número (_shared/resumo.ts). Não grava nada.

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

Deno.serve(async (req) => {
  const CORS = corsHeaders(req);
  const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return j({ error: "use POST" }, 405);
  try {
    let who;
    try { who = await authorize(req, "avisos", null, "read"); }
    catch (e) { if (e instanceof AuthError) return j({ error: e.message }, e.status); throw e; }
    const inp = await req.json().catch(() => ({}));
    if (inp.action === "resumo_mensal") {
      if (!who.userId) return j({ error: "sem usuario" }, 403);
      try {
        return j(await gerarResumo({ userId: who.userId, mes: mesesSP().anterior, cofre: null }));
      } catch (e) {
        if (e instanceof LlmBloqueado) return j({ ok: false, codigo: e.codigo, error: e.message }, e.status);
        console.error("avisos resumo_mensal", e);
        return j({ ok: false, error: "não foi possível escrever o resumo agora" }, 502);
      }
    }
    const action = inp.action === "pendentes" ? "pendentes" : inp.action === "previa" ? "previa" : null;
    if (!action) return j({ error: "action deve ser pendentes, previa ou resumo_mensal" }, 400);
    if (action === "pendentes" && who.kind !== "device") return j({ error: "pendentes é só para a automação diária" }, 403);
    if (!who.userId) return j({ error: "sem usuario" }, 403);
    const r = await fetch(`${SB_URL}/rest/v1/rpc/avisos_pendentes`, {
      method: "POST",
      headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_user: who.userId, p_registrar: action === "pendentes" }),
    });
    if (!r.ok) { console.error("avisos_pendentes", r.status, await r.text()); return j({ error: "falha ao montar a lista" }, 502); }
    return j(await r.json());
  } catch (e) {
    console.error("avisos", e);
    return j({ error: "erro interno" }, 500);
  }
});
