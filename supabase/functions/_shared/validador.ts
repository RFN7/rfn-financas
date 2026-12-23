// _shared/validador.ts · Fase 5.3: conferidor DETERMINÍSTICO (código, não IA) da resposta do assistente.
//
// Todo número e toda data que aparecem no texto precisam existir na saída das ferramentas (ou na própria
// pergunta). Desde a 5.4 isso inclui números e datas escritos dentro de trechos de documentos oficiais. Arredondamento é aceito (R$ 2.945,65 → "R$ 2.946" ou "R$ 2,9 mil"); conta nova não é.
// O que não confere volta na lista `naoConferidos`, e a resposta é refeita uma vez ou trocada pelos dados.

export type Conferencia = { ok: boolean; naoConferidos: string[] };

type Base = { numeros: number[]; datas: Set<string> };

function coletar(v: unknown, b: Base) {
  if (v == null) return;
  if (typeof v === "number" && Number.isFinite(v)) { b.numeros.push(v); return; }
  if (typeof v === "string") {
    const s = v.trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) { b.numeros.push(Number(s)); return; }
    const d = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (d) {
      const [, a, m, dia] = d;
      b.datas.add(`${m}/${a}`);
      if (dia) { b.datas.add(`${dia}/${m}/${a}`); b.datas.add(`${dia}/${m}`); }
    }
    // Fase 5.4: texto livre (trecho de documento oficial, título): números e datas escritos nele também valem
    if (s.length > 10 && /\d/.test(s)) {
      const t = juntarNumeros(s);
      for (const n of numerosDoTexto(t)) { b.numeros.push(n.valor); if (n.semMult !== n.valor) b.numeros.push(n.semMult); }
      for (const m of t.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) {
        const [dd, mm, aa] = [doisDig(m[1]), doisDig(m[2]), m[3]];
        b.datas.add(`${dd}/${mm}/${aa}`); b.datas.add(`${dd}/${mm}`); b.datas.add(`${mm}/${aa}`);
      }
      for (const m of t.matchAll(/\b(\d{1,2})º? de (janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro) de (\d{4})\b/gi)) {
        const mm = doisDig(String(MESES.indexOf(m[2].toLowerCase().replace("marco", "março")) + 1));
        const dd = doisDig(m[1]);
        b.datas.add(`${dd}/${mm}/${m[3]}`); b.datas.add(`${dd}/${mm}`); b.datas.add(`${mm}/${m[3]}`);
      }
    }
    return;
  }
  if (Array.isArray(v)) { for (const x of v) coletar(x, b); return; }
  if (typeof v === "object") for (const x of Object.values(v as Record<string, unknown>)) coletar(x, b);
}

const doisDig = (s: string) => s.padStart(2, "0");

/** Números que a extração do PDF separou com espaço ("R$ 0, 2317", "2 2 de fevereiro"); mesma regra da coleta. */
export function juntarNumeros(t: string): string {
  return t
    .replace(/(R\$ ?\d{1,3}) ?([.,]) (?=\d{2})/g, "$1$2")
    .replace(/(?<!\d)(\d{1,3}) ?([.,]) (?=\d{3,})/g, "$1$2")
    .replace(/(\d) ([.,])(?=\d)/g, "$1$2")
    .replace(/\b([0-3]) ([0-9])(?= de (?:janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b)/gi, "$1$2");
}
/** Decimal escrito no formato americano vira formato brasileiro, só para exibir (depois da conferência):
 * "52.2%" → "52,2%", "R$ 2945.65" → "R$ 2.945,65", "2,945.65" → "2.945,65". Não mexe em "1.234" (milhar), datas
 * ("17.12.2026"), número de item/versão ("item 4.1") nem em texto que já está no formato brasileiro. */
export function formatoBR(t: string): string {
  const milhar = (i: string) => i.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return t
    .replace(/(?<![\w.,/])(\d{1,3}(?:,\d{3})+)\.(\d{1,2})(?![\d.,]?\d)/g, (_m, i: string, d: string) => `${milhar(i.replace(/,/g, ""))},${d}`)
    .replace(
      /(?<!(?:item|itens|seção|art\.?|artigo|cláusula|versão|vers\.|fase|nota|anexo|capítulo|tabela|quadro|§) ?)(?<![\w.,/])(\d+)\.(\d{1,2})(?![\d.,]?\d)/gi,
      (_m, i: string, d: string) => `${milhar(i)},${d}`,
    );
}
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Números do texto em formato brasileiro, com a precisão com que foram escritos. */
function numerosDoTexto(t: string): { bruto: string; valor: number; tol: number; semMult: number }[] {
  const out: { bruto: string; valor: number; tol: number; semMult: number }[] = [];
  const re = /(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+,\d+|\d+\.\d{1,2}(?!\d)|\d+)(\s*(?:mil|milh[õo]es|milh[ãa]o|bilh[õo]es|bilh[ãa]o|bi|mi)\b)?/gi;
  for (const m of t.matchAll(re)) {
    let s = m[1];
    let dec = 0;
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) { s = s.replace(/\./g, ""); }
    if (s.includes(",")) { dec = s.split(",")[1].length; s = s.replace(",", "."); }
    else if (/^\d+\.\d{1,2}$/.test(s)) dec = s.split(".")[1].length;
    let valor = Number(s);
    const semMult = valor;
    let tol = 0.5 * Math.pow(10, -dec) + 1e-9;
    const suf = (m[2] || "").trim().toLowerCase();
    const mult = !suf ? 1 : /^(bilh|bi$)/.test(suf) ? 1e9 : /^(milh|mi$)/.test(suf) ? 1e6 : 1e3;
    valor *= mult; tol *= mult;
    out.push({ bruto: m[0].trim(), valor, tol, semMult });
  }
  return out;
}

// Fase 5.5: quantidade escrita por extenso ("nove contas") também é conferida. Até "dois" segue livre (regra abaixo).
const POR_EXTENSO: Record<string, number> = {
  "três": 3, "tres": 3, "quatro": 4, "cinco": 5, "seis": 6, "sete": 7, "oito": 8, "nove": 9, "dez": 10, "onze": 11,
  "doze": 12, "treze": 13, "catorze": 14, "quatorze": 14, "quinze": 15, "dezesseis": 16, "dezessete": 17,
  "dezoito": 18, "dezenove": 19, "vinte": 20, "trinta": 30, "quarenta": 40, "cinquenta": 50, "sessenta": 60,
  "setenta": 70, "oitenta": 80, "noventa": 90, "cem": 100,
};
const EXTENSO_RE = new RegExp(`(?<![\\p{L}])(${Object.keys(POR_EXTENSO).join("|")})(?![\\p{L}])`, "giu");

/** "nove contas" → "9 contas" (só para conferir; o texto mostrado não muda). */
export function extensoParaDigitos(t: string): string {
  return t.replace(EXTENSO_RE, (w) => String(POR_EXTENSO[w.toLowerCase()]));
}

export function conferir(texto: string, saidas: unknown[], pergunta = ""): Conferencia {
  texto = extensoParaDigitos(texto);
  const b: Base = { numeros: [], datas: new Set() };
  for (const s of saidas) coletar(s, b);
  const naPergunta = numerosDoTexto(pergunta).map((n) => n.valor);
  const nao: string[] = [];

  // 1) datas dd/mm[/aaaa] e mm/aaaa
  let resto = texto.replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/g, (bruto, d, m, a) => {
    const k = a ? `${doisDig(d)}/${doisDig(m)}/${a}` : `${doisDig(d)}/${doisDig(m)}`;
    if (!b.datas.has(k)) nao.push(bruto);
    return " ";
  });
  resto = resto.replace(/\b(\d{1,2})\/(\d{4})\b/g, (bruto, m, a) => { if (!b.datas.has(`${doisDig(m)}/${a}`)) nao.push(bruto); return " "; });
  // códigos de ativos (PETR4, HGLG11) e "AAAA-MM" não são números a conferir
  resto = resto.replace(/\b[A-Z]{4}\d{1,2}\b/g, " ").replace(/\b\d{4}-\d{2}(-\d{2})?\b/g, " ");

  // 2) números
  for (const n of numerosDoTexto(resto)) {
    const v = Math.abs(n.valor);
    if (Number.isInteger(n.valor) && n.valor >= 1990 && n.valor <= 2100 && !/[.,]/.test(n.bruto)) continue; // ano
    if (Number.isInteger(v) && v <= 2) continue;                                                           // "1 conta", "2 meses"
    if (naPergunta.some((q) => Math.abs(q - v) <= n.tol)) continue;
    if (b.numeros.some((x) => Math.abs(Math.abs(x) - v) <= n.tol)) continue;
    nao.push(n.bruto);
  }
  return { ok: nao.length === 0, naoConferidos: [...new Set(nao)] };
}
