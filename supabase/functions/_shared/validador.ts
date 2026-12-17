// _shared/validador.ts · Fase 5.3: conferidor DETERMINÍSTICO (código, não IA) da resposta do assistente.
//
// Todo número e toda data que aparecem no texto precisam existir na saída das ferramentas (ou na própria
// pergunta). Arredondamento é aceito (R$ 2.945,65 → "R$ 2.946" ou "R$ 2,9 mil"); conta nova não é.
// O que não confere volta na lista `naoConferidos`, e a resposta é refeita uma vez ou trocada pelos dados.

export type Conferencia = { ok: boolean; naoConferidos: string[] };

type Base = { numeros: number[]; datas: Set<string> };

function coletar(v: unknown, b: Base) {
  if (v == null) return;
  if (typeof v === "number" && Number.isFinite(v)) { b.numeros.push(v); return; }
  if (typeof v === "string") {
    const s = v.trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) b.numeros.push(Number(s));
    const d = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (d) {
      const [, a, m, dia] = d;
      b.datas.add(`${m}/${a}`);
      if (dia) { b.datas.add(`${dia}/${m}/${a}`); b.datas.add(`${dia}/${m}`); }
    }
    return;
  }
  if (Array.isArray(v)) { for (const x of v) coletar(x, b); return; }
  if (typeof v === "object") for (const x of Object.values(v as Record<string, unknown>)) coletar(x, b);
}

const doisDig = (s: string) => s.padStart(2, "0");

/** Números do texto em formato brasileiro, com a precisão com que foram escritos. */
function numerosDoTexto(t: string): { bruto: string; valor: number; tol: number }[] {
  const out: { bruto: string; valor: number; tol: number }[] = [];
  const re = /(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+,\d+|\d+\.\d{1,2}(?!\d)|\d+)(\s*(?:mil|milh[õo]es|milh[ãa]o)\b)?/gi;
  for (const m of t.matchAll(re)) {
    let s = m[1];
    let dec = 0;
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) { s = s.replace(/\./g, ""); }
    if (s.includes(",")) { dec = s.split(",")[1].length; s = s.replace(",", "."); }
    else if (/^\d+\.\d{1,2}$/.test(s)) dec = s.split(".")[1].length;
    let valor = Number(s);
    let tol = 0.5 * Math.pow(10, -dec) + 1e-9;
    const mult = m[2] ? (/mil\b/i.test(m[2]) && !/milh/i.test(m[2]) ? 1e3 : 1e6) : 1;
    valor *= mult; tol *= mult;
    out.push({ bruto: m[0].trim(), valor, tol });
  }
  return out;
}

export function conferir(texto: string, saidas: unknown[], pergunta = ""): Conferencia {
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
