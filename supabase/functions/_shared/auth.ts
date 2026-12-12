// _shared/auth.ts: autorização das edge functions do RFN (Fase 0).
//
// Aceita, nesta ordem:
//  1. Sessão do usuário (painel/gasto.html): Authorization: Bearer <JWT do Supabase Auth>.
//     O JWT é validado no /auth/v1/user e o acesso ao cofre vem de vaults + household_members.
//  2. Token de dispositivo (Atalho do iPhone, n8n): header x-rfn-device: <token>.
//     Só o SHA-256 fica em public.device_tokens; o escopo precisa cobrir "<função>:<cofre>".
//  3. Chave fixa antiga (x-rfn-key), SOMENTE enquanto o secret RFN_LEGACY_KEYS = "on".
//     Serve para a transição; desligar assim que painel, Atalho e n8n migrarem.

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const LEGACY_ON = (Deno.env.get("RFN_LEGACY_KEYS") || "off") === "on";

export type Need = "read" | "write";
export type Who = { kind: "user" | "device" | "legacy"; userId: string | null; label: string };
export class AuthError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const svc = { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` };

async function sha256hex(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function userFromJwt(jwt: string): Promise<string | null> {
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_ANON, Authorization: `Bearer ${jwt}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u.id : null;
}

// Papel do usuário no household dono do cofre (casa/pessoal), ou null.
async function roleInCofre(userId: string, cofre: string): Promise<string | null> {
  const v = await fetch(`${SB_URL}/rest/v1/vaults?slug=eq.${encodeURIComponent(cofre)}&select=household_id`, { headers: svc });
  const vs = await v.json();
  if (!Array.isArray(vs) || !vs[0]) return null;
  const m = await fetch(
    `${SB_URL}/rest/v1/household_members?household_id=eq.${vs[0].household_id}&user_id=eq.${userId}&select=role`,
    { headers: svc },
  );
  const ms = await m.json();
  return Array.isArray(ms) && ms[0] ? ms[0].role : null;
}

async function anyMembership(userId: string): Promise<boolean> {
  const m = await fetch(`${SB_URL}/rest/v1/household_members?user_id=eq.${userId}&select=role&limit=1`, { headers: svc });
  const ms = await m.json();
  return Array.isArray(ms) && ms.length > 0;
}

function roleAllows(role: string | null, need: Need) {
  if (!role) return false;
  return need === "read" ? true : role === "owner" || role === "member";
}

/**
 * Autoriza a chamada. `fn` = nome da função (escopo do token de dispositivo);
 * `cofre` = "casa" | "pessoal" | null (null = basta ser membro de algum cofre, ex.: analyze).
 */
export async function authorize(req: Request, fn: string, cofre: string | null, need: Need, legacyKeys: string[] = []): Promise<Who> {
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";

  // 1) sessão do usuário (ignora a chave anon, que também chega como Bearer)
  if (bearer && bearer !== SB_ANON) {
    const uid = await userFromJwt(bearer);
    if (!uid) throw new AuthError(401, "sessao invalida ou expirada");
    const ok = cofre ? roleAllows(await roleInCofre(uid, cofre), need) : await anyMembership(uid);
    if (!ok) throw new AuthError(403, "sem acesso a este cofre");
    return { kind: "user", userId: uid, label: "user" };
  }

  // 2) token de dispositivo
  const dev = req.headers.get("x-rfn-device") || "";
  if (dev) {
    const h = await sha256hex(dev);
    const r = await fetch(`${SB_URL}/rest/v1/device_tokens?token_hash=eq.${h}&revoked_at=is.null&select=id,user_id,label,scopes`, { headers: svc });
    const rows = await r.json();
    const t = Array.isArray(rows) ? rows[0] : null;
    if (!t) throw new AuthError(401, "token de dispositivo invalido ou revogado");
    const scopes: string[] = t.scopes || [];
    const want = [`${fn}:*`, `${fn}:${cofre ?? "*"}`];
    if (!scopes.some((s) => want.includes(s))) throw new AuthError(403, `token sem escopo ${fn}:${cofre ?? "*"}`);
    const ok = cofre ? roleAllows(await roleInCofre(t.user_id, cofre), need) : await anyMembership(t.user_id);
    if (!ok) throw new AuthError(403, "dono do token sem acesso a este cofre");
    // registra uso (não bloqueia a resposta se falhar)
    fetch(`${SB_URL}/rest/v1/device_tokens?id=eq.${t.id}`, {
      method: "PATCH", headers: { ...svc, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ last_used_at: new Date().toISOString() }),
    }).catch(() => {});
    return { kind: "device", userId: t.user_id, label: t.label };
  }

  // 3) chave fixa antiga (transição)
  const legacy = req.headers.get("x-rfn-key") || "";
  if (LEGACY_ON && legacy && legacyKeys.includes(legacy)) {
    console.warn(`[auth] ${fn}: chamada com chave LEGADA (cofre=${cofre}). Migrar para sessao/token.`);
    return { kind: "legacy", userId: null, label: "legacy" };
  }

  throw new AuthError(401, "nao autorizado");
}

export const CORS_ORIGINS = ["https://rfn7.github.io", "http://localhost:8080", "http://127.0.0.1:8080"];

export function corsHeaders(req: Request) {
  const origin = req.headers.get("origin") || "";
  return {
    // Atalho e n8n não mandam Origin (não são navegador); navegador só de origens conhecidas.
    "Access-Control-Allow-Origin": CORS_ORIGINS.includes(origin) ? origin : CORS_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-rfn-key, x-rfn-device",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
