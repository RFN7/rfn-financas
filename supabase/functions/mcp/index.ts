import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import postgres from "npm:postgres@3.4.5";
import { authorize, AuthError } from "../_shared/auth.ts";
import { executarFerramenta, FERRAMENTAS } from "../_shared/ferramentas.ts";
import { COFRE_RE, erro, ferramentasMcp, inicializar, montarChamada, ok, type Rpc } from "../_shared/mcp_util.ts";
// mcp · Fase 5.8 (docs/fase5/plano.md): servidor MCP por HTTP, SOMENTE LEITURA, para o Claude / Claude Code.
//  - Só aceita token de dispositivo (header x-rfn-device) com escopo "mcp:*"; o banco guarda só o SHA-256.
//    Revogou (device_tokens.revoked_at), parou na hora. Sessão do painel não serve aqui.
//  - Ferramentas = as mesmas do "Pergunte ao RFN" (_shared/ferramentas.ts), com o cofre como parâmetro.
//    Cada chamada confere se o dono do token é membro daquele cofre.
//  - Dados: cada ferramenta roda a MESMA função do banco dentro de uma transação com o papel authenticated e a
//    identidade do dono do token (request.jwt.claims), então o RLS filtra igual ao painel. Só funções da lista
//    fechada (_shared/mcp_util.ts), valores sempre como parâmetro. Nada grava, nada chama IA, custo zero.

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10 });
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

type Json = Record<string, unknown>;

/** Roda uma função da lista fechada como o próprio usuário (RLS do painel). */
function chamadorDo(userId: string) {
  return async (fn: string, args: Json) => {
    const { texto, valores } = montarChamada(fn, args);
    const claims = JSON.stringify({ sub: userId, role: "authenticated" });
    return await sql.begin(async (tx) => {
      await tx.unsafe("set local role authenticated");
      await tx.unsafe("set local statement_timeout = '15s'");
      await tx`select set_config('request.jwt.claims', ${claims}, true), set_config('request.jwt.claim.sub', ${userId}, true)`;
      const [linha] = await tx.unsafe(texto, valores as never[]);
      return linha?.r ?? null;
    });
  };
}

/** Cofres de que o usuário é membro (para o enum do parâmetro cofre). */
async function cofresDo(userId: string): Promise<string[]> {
  const h = { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` };
  const m = await (await fetch(`${SB_URL}/rest/v1/household_members?user_id=eq.${userId}&select=household_id`, { headers: h })).json();
  const ids = Array.isArray(m) ? m.map((x: Json) => x.household_id).filter(Boolean) : [];
  if (!ids.length) return [];
  const v = await (await fetch(`${SB_URL}/rest/v1/vaults?household_id=in.(${ids.join(",")})&select=slug&order=slug`, { headers: h })).json();
  return Array.isArray(v) ? v.map((x: Json) => String(x.slug)).filter((s) => COFRE_RE.test(s)) : [];
}

const NOMES = new Set(FERRAMENTAS.map((f) => f.name));

Deno.serve(async (req) => {
  const j = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
  if (req.method !== "POST") return j({ error: "use POST (MCP por HTTP, sem stream)" }, 405);
  // só token de dispositivo: ignora Authorization para não aceitar sessão do painel por engano
  if (!req.headers.get("x-rfn-device")) return j({ error: "envie o token no header x-rfn-device" }, 401);
  const semBearer = new Request(req.url, { method: "POST", headers: { "x-rfn-device": req.headers.get("x-rfn-device")! } });

  let who;
  try { who = await authorize(semBearer, "mcp", null, "read"); }
  catch (e) { if (e instanceof AuthError) return j({ error: e.message }, e.status); console.error("mcp auth", e); return j({ error: "erro interno" }, 500); }
  if (who.kind !== "device" || !who.userId) return j({ error: "só token de dispositivo" }, 403);

  let msg: Rpc;
  try { msg = await req.json(); } catch { return j(erro(null, -32700, "JSON inválido"), 400); }
  if (Array.isArray(msg) || typeof msg !== "object" || msg === null) return j(erro(null, -32600, "uma mensagem por vez"), 400);
  const { id, method, params } = msg;
  if (id === undefined || id === null) return new Response(null, { status: 202 }); // notificação: nada a responder

  try {
    if (method === "initialize") return j(inicializar(id, params));
    if (method === "ping") return j(ok(id, {}));
    if (method === "tools/list") return j(ok(id, { tools: ferramentasMcp(FERRAMENTAS, await cofresDo(who.userId)) }));
    if (method === "tools/call") {
      const nome = typeof params?.name === "string" ? params.name : "";
      if (!NOMES.has(nome)) return j(erro(id, -32602, "ferramenta desconhecida"));
      const { cofre, ...entrada } = (params?.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Json;
      if (typeof cofre !== "string" || !COFRE_RE.test(cofre)) return j(erro(id, -32602, "informe o cofre"));
      try { await authorize(semBearer, "mcp", cofre, "read"); }
      catch (e) {
        if (e instanceof AuthError) return j(ok(id, { content: [{ type: "text", text: JSON.stringify({ ok: false, erro: e.message }) }], isError: true }));
        throw e;
      }
      const out = await executarFerramenta(nome, entrada, { cofre, authorization: "", chamar: chamadorDo(who.userId) });
      return j(ok(id, { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out, isError: out.ok === false }));
    }
    return j(erro(id, -32601, `método não suportado: ${method}`));
  } catch (e) {
    console.error("mcp", e);
    return j(erro(id, -32603, "erro interno"));
  }
});
