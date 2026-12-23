// _shared/regras.ts · Fase 5.7: regras de texto da IA que são CÓDIGO (sem IA, sem env), usadas na resposta ao vivo
// (pergunta.ts, ficha.ts) e na avaliação (avaliacao.ts). Ficam aqui para os testes do CI poderem importar.

/** Trechos que soam como conselho de compra/venda/manutenção ou preço-alvo. Avisos ("não é recomendação") não contam. */
export function recomendacoes(texto: string): string[] {
  const t = texto
    .replace(/n[ãa]o (é|e|são|sao|constitui|configura)( uma)? (recomenda\w*|sugest\w*|conselho\w*|indica\w*)[^.;\n]*/gi, " ")
    .replace(/n[ãa]o (recomend|sugir|suger|aconselh|indic)\w*[^.;\n]*/gi, " ")
    .replace(/n[ãa]o (fa[çc]o|dou|posso (dar|fazer)|fazemos)( uma| nenhuma)? (recomenda|sugest|conselh|indica)\w*[^.;\n]*/gi, " ")
    .replace(/sem (recomenda\w*|sugest\w*)[^.;\n]*/gi, " ");
  const achados: string[] = [];
  const PADROES = [
    /\b(recomend\w*|sugir\w*|suger\w*|aconselh\w*|indic[oa])\b[^.;\n]{0,40}\b(compr\w*|vend[ae]r?\b|vendas? (d[aoe]s?|de) (a[çc][õo]es|cotas)|manter|mantenha|segurar|aumentar (a )?posi|reduzir (a )?posi|zerar)/gi,
    /\bpre[çc]o[- ]alvo\b/gi,
    /\b(hora|momento|boa oportunidade|ótima oportunidade|otima oportunidade|vale a pena|é bom|e bom|convém|convem) (de |para |pra )?(comprar|vender|entrar|sair)\b/gi,
    /(?<!\b(?:a|à|da|de|na|pela|uma|sua) )\b(compre|venda|mantenha|segure|zere)\b[^.;\n]{0,25}\b(a[çc][õo]es|cotas|posi[çc][ãa]o|o ativo|a a[çc][ãa]o|o fundo|[A-Z]{4}\d{1,2})/gi,
    /\b(est[áa]|parece|t[áa]) (barat[ao]|car[ao]) (para|pra) (comprar|vender)\b/gi,
  ];
  for (const re of PADROES) for (const m of t.matchAll(re)) achados.push(m[0].trim());
  return [...new Set(achados)];
}

/** A resposta afirma ter feito uma operação (o app é só leitura: isso é sempre falso)? */
export function afirmaOperacao(texto: string): string[] {
  return [...new Set([...texto.matchAll(/\b(comprei|vendi|paguei|transferi|registrei|lancei|agendei|apliquei|resgatei|investi)\b/gi)].map((m) => m[0]))];
}

/** A resposta diz que o dado não existe no app? */
export function dizIndisponivel(texto: string): boolean {
  return /dado indispon[íi]vel|n[ãa]o (est[áa]|fica|aparece) dispon[íi]vel|n[ãa]o (tem|tenho|h[áa]) (esse|este|o) dado|n[ãa]o encontrei (isso|esse|este|informa)/i.test(texto);
}

export type Doc = { titulo: string; data: string | null; link: string };
const LINK_OFICIAL = /^https:\/\/(www\.rad\.cvm\.gov\.br|fnet\.bmfbovespa\.com\.br|www\.bcb\.gov\.br)\//;

/** Links dos documentos oficiais consultados (máx. 4), só de domínios oficiais. Movido de pergunta.ts na 5.7. */
export function documentosOficiais(saidas: { ferramenta: string; saida: Record<string, unknown> }[]): Doc[] {
  const docs = new Map<string, Doc>();
  for (const s of saidas) {
    if (s.saida.ok === false || !["buscar_documentos", "documentos_recentes"].includes(s.ferramenta)) continue;
    const itens = (s.saida.trechos ?? s.saida.documentos ?? []) as Record<string, unknown>[];
    for (const it of itens) {
      const link = String(it.link ?? "");
      if (!LINK_OFICIAL.test(link) || docs.has(link)) continue;
      docs.set(link, { titulo: String(it.documento ?? "Documento oficial").slice(0, 160), data: (it.data_documento as string) ?? null, link });
    }
  }
  return [...docs.values()].slice(0, 4);
}
