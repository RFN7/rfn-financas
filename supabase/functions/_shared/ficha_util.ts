// _shared/ficha_util.ts · Fase 5.6: partes puras da ficha (sem rede nem ambiente), testadas em ficha_test.ts.

export const TICKER_RE = /^[A-Z0-9]{4,12}$/;

/** Só o que a IA precisa: nada de quantidade/posição do usuário. */
export function dadosParaIA(f: Record<string, unknown>) {
  const a = { ...(f.ativo as Record<string, unknown> ?? {}) };
  delete a.quantidade; delete a.posicao;
  if (a.var_30d_pct != null) a.var_30d_janela_dias = 30; // a IA escreve "em 30 dias": o número precisa estar nos dados
  const docs = Array.isArray(f.documentos) ? f.documentos as Record<string, unknown>[] : [];
  return {
    ticker: f.ticker, ativo: a, balanco: f.balanco ?? null,
    documentos: docs.map((d) => ({ documento: d.documento, categoria: d.categoria, data_documento: d.data_documento, resumo_inicio: d.resumo_inicio })),
  };
}

export function separarPontos(texto: string): string[] {
  return texto.split("\n").map((l) => l.trim()).filter((l) => /^[-•*]\s+/.test(l)).map((l) => l.replace(/^[-•*]\s+/, "")).slice(0, 4);
}
