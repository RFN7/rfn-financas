// _shared/llm.ts · Fase 5.1: única porta de saída para o Claude (API da Anthropic).
//
// Regras (docs/fase5/plano.md):
//  - Antes de chamar, pergunta ao banco se pode gastar (public.ia_teto_verificar: ligado, câmbio recente,
//    gasto do mês abaixo do teto). Bloqueado → não chama e registra a tentativa (custo zero).
//  - Depois de chamar, registra tokens e custo (public.ia_registrar calcula US$ e R$ pela tabela ai.precos
//    e pela PTAX). Se a chamada falhar, registra o erro.
//  - A chave fica só no Secret ANTHROPIC_API_KEY do Supabase. Nunca no código.
//  - Não guarda o texto da pergunta nem da resposta; quem chama decide o que mostrar.
import Anthropic from "npm:@anthropic-ai/sdk@1.21.0";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

export type Tipo = "teste" | "pergunta" | "resumo_mes" | "ficha" | "avaliacao";

export class LlmBloqueado extends Error {
  constructor(public status: number, public codigo: string, msg: string) { super(msg); }
}

export type Custo = { id: number; custo_usd: number; custo_brl: number; ptax: number | null; preco_estimado: boolean };

async function rpc(fn: string, body: unknown) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${fn}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return await r.json();
}

export function registrar(p: Record<string, unknown>): Promise<Custo> {
  return rpc("ia_registrar", { p });
}

export async function verificarTeto() {
  return await rpc("ia_teto_verificar", {}) as {
    liberado: boolean; status?: string; motivo?: string; modelo?: string; gasto_brl: number; teto_brl: number;
  };
}

export type Chamada = {
  userId: string;
  tipo: Tipo;
  system: string;
  messages: Anthropic.Beta.Messages.BetaMessageParam[];
  tools?: Anthropic.Beta.Messages.BetaToolUnion[];
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
};

/** Uma chamada ao Claude com teto e registro de custo. Lança LlmBloqueado quando não pode gastar. */
export async function chamarClaude(c: Chamada): Promise<{ resposta: Anthropic.Beta.Messages.BetaMessage; custo: Custo }> {
  const teto = await verificarTeto();
  if (!teto.liberado) {
    const st = teto.status === "teto" || teto.status === "desligado" ? teto.status : "erro";
    await registrar({ user_id: c.userId, tipo: c.tipo, status: st, erro: teto.motivo });
    throw new LlmBloqueado(st === "teto" ? 429 : 503, st, teto.motivo || "assistente indisponível");
  }
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) {
    await registrar({ user_id: c.userId, tipo: c.tipo, status: "sem_chave" });
    throw new LlmBloqueado(503, "sem_chave", "chave da IA ainda não configurada");
  }
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120_000 });
  const modelo = teto.modelo || "claude-opus-5-5";
  const t0 = Date.now();
  // fallbacks "default": se o modelo recusar por política, a própria API tenta outro modelo na mesma chamada.
  // O Haiku 5.5 não tem esse recurso: nele a recusa volta como stop_reason "refusal" e vira status "recusa".
  const comFallback = /^claude-(opus|sonnet|fable)-/.test(modelo);
  const params = {
    model: modelo,
    max_tokens: c.maxTokens ?? 16000,
    system: c.system,
    messages: c.messages,
    ...(c.tools ? { tools: c.tools } : {}),
    output_config: { effort: c.effort ?? "low" },
    ...(comFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
  } as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
  let resposta: Anthropic.Beta.Messages.BetaMessage;
  try {
    resposta = await client.beta.messages.create(params);
  } catch (e) {
    const msg = e instanceof Anthropic.APIError ? `HTTP ${e.status}: ${e.message}` : String(e);
    await registrar({ user_id: c.userId, tipo: c.tipo, status: "erro", modelo, erro: msg, duracao_ms: Date.now() - t0 }).catch(() => {});
    throw e;
  }
  const u = resposta.usage as unknown as Record<string, unknown>;
  const its = Array.isArray(u.iterations) ? u.iterations as Array<{ type?: string }> : [];
  const custo = await registrar({
    user_id: c.userId,
    tipo: c.tipo,
    status: resposta.stop_reason === "refusal" ? "recusa" : "ok",
    modelo: resposta.model,
    // se outro modelo assumiu, o banco cobra pelo preço mais alto da tabela (nunca subestima)
    fallback: its.some((i) => i.type === "fallback_message"),
    tokens_entrada: Number(u.input_tokens ?? 0),
    tokens_saida: Number(u.output_tokens ?? 0),
    tokens_cache_leitura: Number(u.cache_read_input_tokens ?? 0),
    tokens_cache_escrita: Number(u.cache_creation_input_tokens ?? 0),
    duracao_ms: Date.now() - t0,
  });
  return { resposta, custo };
}

/** Junta os blocos de texto da resposta. */
export function textoDe(r: Anthropic.Beta.Messages.BetaMessage): string {
  return r.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
}
