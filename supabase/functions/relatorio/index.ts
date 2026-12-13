import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorize, AuthError, corsHeaders } from "../_shared/auth.ts";
// relatorio · Fase 3.2 (13/12/2026). Só leitura. Contrato em docs/fase2/contratos.md.
// Regra de soma IDÊNTICA ao painel (render() em painel.html):
//   - o lançamento conta no mês da sua data (parcelado conta inteiro no mês da compra);
//   - type "in" é entrada, qualquer outro é saída;
//   - categoria vazia vira "Outros".

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ROWS: Record<string, string> = { casa: "rfn7-cofre-a7Fk29Lm4Qx8", pessoal: "rfn7-pessoal-Zx91Kd4mQ8v7" };

import { relatorio, ymNow, type Entry } from "./calc.ts";

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const J = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
  try {
    const inp = await req.json().catch(() => ({}));
    const cofre = inp.cofre === "pessoal" ? "pessoal" : "casa";
    try { await authorize(req, "relatorio", cofre, "read"); }
    catch (e) { if (e instanceof AuthError) return J({ error: e.message }, e.status); throw e; }
    const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(inp.mes || "") ? inp.mes : ymNow();
    const n = Math.max(1, Math.min(12, parseInt(inp.comparar_meses) || 3));
    const r = await fetch(`${SB_URL}/rest/v1/ledger?id=eq.${ROWS[cofre]}&select=data`, { headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` } });
    const a = await r.json();
    const data = Array.isArray(a) && a[0] ? a[0].data : null;
    if (!data) return J({ error: "cofre nao encontrado" }, 404);
    const ents: Entry[] = Array.isArray(data.entries) ? data.entries : [];
    return J({ ok: true, cofre, mes, comparar_meses: n, ...relatorio(ents, mes, n), fonte: "ledger (JSON), mesma regra do painel" });
  } catch (e) {
    return J({ error: String(e) }, 500);
  }
});
