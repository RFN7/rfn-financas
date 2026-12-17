// _shared/embed.ts · Fase 5.4: embeddings (vetores de sentido) para a busca em documentos PÚBLICOS.
//
// Usa o Gemini (gemini-embedding-001, 768 dimensões), com a chave só no Secret GEMINI_API_KEY.
// Decisão do dono (plano da Fase 5): Gemini grátis só para dado público. Aqui entram apenas trechos de
// documentos oficiais e a frase de busca que a IA monta sobre esses documentos; nunca lançamentos do cofre.

const MODELO = "gemini-embedding-001";
export const DIM = 768;
const LOTE = 100; // máximo do batchEmbedContents

export type TipoEmbedding = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export class EmbedErro extends Error {
  constructor(msg: string, public status = 502) { super(msg); }
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Um vetor por texto, na mesma ordem. Lança EmbedErro se o Gemini falhar (sem chave, cota, rede). */
export async function embedar(textos: string[], tipo: TipoEmbedding, tentativas = 3): Promise<number[][]> {
  const chave = Deno.env.get("GEMINI_API_KEY") || "";
  if (!chave) throw new EmbedErro("GEMINI_API_KEY não configurada", 500);
  const out: number[][] = [];
  for (let i = 0; i < textos.length; i += LOTE) {
    const lote = textos.slice(i, i + LOTE);
    const body = JSON.stringify({
      requests: lote.map((t) => ({
        model: `models/${MODELO}`, content: { parts: [{ text: t }] }, taskType: tipo, outputDimensionality: DIM,
      })),
    });
    let r: Response | null = null;
    for (let k = 0; k < tentativas; k++) {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELO}:batchEmbedContents`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": chave }, body,
      });
      if (r.status !== 429 && r.status < 500) break;
      await espera(2000 * (k + 1) * (r.status === 429 ? 5 : 1)); // cota por minuto: espera mais
    }
    if (!r || !r.ok) {
      const det = r ? (await r.text()).slice(0, 200) : "sem resposta";
      throw new EmbedErro(`Gemini ${r?.status ?? "?"}: ${det}`, r?.status === 429 ? 429 : 502);
    }
    const j = await r.json();
    const embs = j?.embeddings;
    if (!Array.isArray(embs) || embs.length !== lote.length) throw new EmbedErro("resposta do Gemini sem os vetores");
    for (const e of embs) {
      const v = e?.values;
      if (!Array.isArray(v) || v.length !== DIM || !v.every((x: unknown) => typeof x === "number" && Number.isFinite(x))) {
        throw new EmbedErro("vetor do Gemini inválido");
      }
      out.push(v);
    }
  }
  return out;
}

/** Formato de texto do pgvector: "[0.1,0.2,...]". */
export const paraVetor = (v: number[]) => `[${v.join(",")}]`;
