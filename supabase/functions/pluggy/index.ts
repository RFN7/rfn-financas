// pluggy — DESATIVADA na Fase 0 · W2 (12/12/2026). Integração abandonada; segredos removidos do código.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
Deno.serve(() => new Response(JSON.stringify({ error: "gone", detail: "funcao pluggy desativada (RFN Fase 0)" }), { status: 410, headers: { "Content-Type": "application/json" } }));
