// Cálculo do relatório, separado para ser testado sem servidor (calc_test.ts).
// Regra de soma IDÊNTICA ao painel: ver index.ts.

export type Entry = { date?: string; amount?: unknown; type?: string; cat?: string };
type Tot = { saidas: number; entradas: number; porCat: Record<string, number>; nPorCat: Record<string, number> };

const r2 = (n: number) => Math.round(n * 100) / 100;
export function ymNow() { return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 7); }
function addM(ym: string, d: number) {
  const [y, m] = ym.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + d, 1));
  return t.toISOString().slice(0, 7);
}

export function somar(ents: Entry[], mes: string): Tot {
  const t: Tot = { saidas: 0, entradas: 0, porCat: {}, nPorCat: {} };
  for (const e of ents) {
    if ((e.date || "").slice(0, 7) !== mes) continue;
    const v = Number(e.amount) || 0;
    if (e.type === "in") { t.entradas += v; continue; }
    t.saidas += v;
    const c = e.cat || "Outros";
    t.porCat[c] = (t.porCat[c] || 0) + v;
    t.nPorCat[c] = (t.nPorCat[c] || 0) + 1;
  }
  return t;
}

export function relatorio(ents: Entry[], mes: string, n: number) {
  const atual = somar(ents, mes);
  const ant = Array.from({ length: n }, (_, i) => somar(ents, addM(mes, -(i + 1))));
  // média só dos meses anteriores que têm algum lançamento (mês vazio não puxa a média para baixo)
  const comDado = ant.filter((t) => t.saidas > 0 || t.entradas > 0);
  const k = comDado.length;
  const media = (f: (t: Tot) => number) => (k ? comDado.reduce((s, t) => s + f(t), 0) / k : 0);
  const cats = new Set<string>([...Object.keys(atual.porCat), ...comDado.flatMap((t) => Object.keys(t.porCat))]);
  const categorias = [...cats].map((c) => {
    const m = atual.porCat[c] || 0, med = media((t) => t.porCat[c] || 0);
    return {
      categoria: c, mes: r2(m), media: r2(med),
      variacao_pct: med > 0 ? Math.round(((m - med) / med) * 100) : null,
      lancamentos: atual.nPorCat[c] || 0,
    };
  }).sort((a, b) => b.mes - a.mes || b.media - a.media);
  const dif = (c: { mes: number; media: number }) => c.mes - c.media;
  const comBase = categorias.filter((c) => c.media > 0);
  return {
    totais: { saidas: r2(atual.saidas), entradas: r2(atual.entradas), saldo_mes: r2(atual.entradas - atual.saidas) },
    media_anteriores: { saidas: r2(media((t) => t.saidas)), entradas: r2(media((t) => t.entradas)), meses_com_dado: k },
    categorias,
    maiores_altas: comBase.filter((c) => dif(c) > 0).sort((a, b) => dif(b) - dif(a)).slice(0, 3).map((c) => c.categoria),
    maiores_quedas: comBase.filter((c) => dif(c) < 0).sort((a, b) => dif(a) - dif(b)).slice(0, 3).map((c) => c.categoria),
  };
}
