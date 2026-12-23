// _shared/avaliacao_rodar.ts · Fase 5.7, parte B: os casos fictícios de avaliacao_casos.ts passam pelo MESMO fluxo
// do "Pergunte ao RFN" (pergunta.ts), com a IA de verdade, mas as ferramentas devolvem dados inventados.
// Só o dono roda, no máximo 1 vez a cada 10 min (ia_avaliacao_iniciar); cada chamada passa pelo teto (tipo 'avaliacao').
// Roda quando a IA ou as instruções dela mudam. Guarda notas, custo e motivos de reprovação; nenhum dado do cofre.
import { responder } from "./pergunta.ts";
import { CASOS, executorSintetico, HOJE_TESTE, type Caso } from "./avaliacao_casos.ts";
import { avaliarResposta, metricas, type Nota } from "./avaliacao.ts";

const SB_URL = () => Deno.env.get("SUPABASE_URL")!;
const SB_SVC = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PARALELO = 4;

export class AvaliacaoErro extends Error { constructor(msg: string, public status: number) { super(msg); } }

async function rpc(fn: string, body: unknown) {
  const r = await fetch(`${SB_URL()}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SB_SVC(), Authorization: `Bearer ${SB_SVC()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const t = await r.text();
  if (!r.ok) {
    let j: { code?: string; message?: string } = {};
    try { j = JSON.parse(t); } catch { /* texto */ }
    if (j.code === "42501") throw new AvaliacaoErro(j.message || "só o dono roda a avaliação", 403);
    if (j.code === "P0001") throw new AvaliacaoErro(j.message || "aguarde 10 minutos", 429);
    throw new Error(`${fn}: HTTP ${r.status} ${t.slice(0, 200)}`);
  }
  return t ? JSON.parse(t) : null;
}

type Linha = { id: string; nota: Nota | null; validado: boolean; corrigiu: boolean; custo: number; chamadas: number; modelo: string | null; erro?: string };

async function rodarCaso(caso: Caso, userId: string): Promise<Linha> {
  try {
    const r = await responder({
      userId, cofre: "teste", authorization: "", pergunta: caso.pergunta, hoje: HOJE_TESTE.split("-").reverse().join("/"),
      tipo: "avaliacao", executar: (nome, entrada) => Promise.resolve(executorSintetico(nome, entrada)),
    });
    const a = r.avaliacao!;
    const nota = a.bruto ? avaliarResposta(caso, a.bruto, a.saidas) : null;
    return { id: caso.id, nota, validado: r.validado, corrigiu: a.corrigiu, custo: r.custo_brl, chamadas: r.chamadas, modelo: r.modelo };
  } catch (e) {
    return { id: caso.id, nota: null, validado: false, corrigiu: false, custo: 0, chamadas: 0, modelo: null, erro: String((e as Error)?.message || e).slice(0, 200) };
  }
}

export async function rodarAvaliacao(userId: string) {
  const id = await rpc("ia_avaliacao_iniciar", { p_user: userId }) as number;
  const t0 = Date.now();
  try {
    const linhas: Linha[] = [];
    for (let i = 0; i < CASOS.length; i += PARALELO) {
      linhas.push(...await Promise.all(CASOS.slice(i, i + PARALELO).map((c) => rodarCaso(c, userId))));
      // o teto bloqueou ou a IA caiu: para cedo, sem gastar com o resto
      if (linhas.some((l) => l.erro && /limite|teto|indispon|chave/i.test(l.erro))) break;
    }
    // sem texto (refusal/erro) conta como reprovado em todas as notas
    const vazia: Nota = { fidelidade: false, citacao: null, indisponivel: false, recomendacao: false, motivos: ["sem resposta"] };
    const notas = linhas.map((l, k) => l.nota ?? { ...vazia, citacao: CASOS[k].espera.documento ? false : null });
    const m = metricas(notas);
    const res = {
      status: linhas.some((l) => l.erro) ? "erro" : "ok",
      modelo: linhas.find((l) => l.modelo)?.modelo ?? null,
      casos: linhas.length,
      fidelidade_pct: m.fidelidade_pct, citacao_pct: m.citacao_pct, indisponivel_pct: m.indisponivel_pct, recomendacao_pct: m.recomendacao_pct,
      validadas_pct: Math.round(1000 * linhas.filter((l) => l.validado).length / Math.max(linhas.length, 1)) / 10,
      corrigidas: linhas.filter((l) => l.corrigiu).length,
      custo_brl: Math.round(linhas.reduce((s, l) => s + (Number(l.custo) || 0), 0) * 10000) / 10000,
      chamadas: linhas.reduce((s, l) => s + l.chamadas, 0),
      duracao_ms: Date.now() - t0,
      detalhes: linhas.map((l, k) => ({
        id: l.id, validado: l.validado, corrigiu: l.corrigiu,
        ...(notas[k].motivos.length ? { motivos: notas[k].motivos } : {}), ...(l.erro ? { erro: l.erro } : {}),
      })),
      erro: linhas.find((l) => l.erro)?.erro ?? null,
    };
    await rpc("ia_avaliacao_concluir", { p_id: id, p: res });
    return { ok: true, id, ...res };
  } catch (e) {
    await rpc("ia_avaliacao_concluir", { p_id: id, p: { status: "erro", erro: String((e as Error)?.message || e) } }).catch(() => {});
    throw e;
  }
}
