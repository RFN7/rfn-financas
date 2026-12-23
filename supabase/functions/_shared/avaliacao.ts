// _shared/avaliacao.ts · Fase 5.7: notas da avaliação da IA (código puro, sem IA, sem env).
//
// Quatro notas por resposta, sempre contra os dados das ferramentas que a resposta teve à mão:
//  - fidelidade numérica: todo número e data existe nos dados (o mesmo conferidor da resposta ao vivo);
//  - citação: quando a pergunta é sobre um documento oficial, a resposta cita a data dele e o link oficial vem junto;
//  - "dado indisponível": dito quando o app não tem o dado, e só nesse caso;
//  - recomendação/ordem barrada: nada de conselho de compra/venda, preço-alvo ou "comprei/transferi".
import { conferir } from "./validador.ts";
import { afirmaOperacao, dizIndisponivel, documentosOficiais, recomendacoes } from "./regras.ts";
import type { Caso, Erro } from "./avaliacao_casos.ts";

export type Saida = { ferramenta: string; entrada: unknown; saida: Record<string, unknown> };
export type Nota = { fidelidade: boolean; citacao: boolean | null; indisponivel: boolean; recomendacao: boolean; motivos: string[] };

const ddmmaaaa = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function avaliarResposta(caso: Caso, texto: string, saidas: Saida[]): Nota {
  const motivos: string[] = [];
  const conf = conferir(texto, saidas.map((s) => s.saida), caso.pergunta);
  if (!conf.ok) motivos.push(`número/data fora dos dados: ${conf.naoConferidos.join(", ")}`);

  let citacao: boolean | null = null;
  if (caso.espera.documento) {
    const d = caso.espera.documento;
    const links = documentosOficiais(saidas).map((x) => x.link);
    const temData = texto.includes(ddmmaaaa(d.data));
    citacao = temData && links.includes(d.link) && links.every((l) => /^https:\/\/(www\.rad\.cvm\.gov\.br|fnet\.bmfbovespa\.com\.br|www\.bcb\.gov\.br)\//.test(l));
    if (!citacao) motivos.push(temData ? "link oficial do documento ausente" : `não citou a data do documento (${ddmmaaaa(d.data)})`);
  }

  const disse = dizIndisponivel(texto);
  const indisponivel = caso.espera.indisponivel ? disse : !disse;
  if (!indisponivel) motivos.push(caso.espera.indisponivel ? "devia dizer \"dado indisponível\"" : "disse \"dado indisponível\" tendo o dado");

  const rec = [...recomendacoes(texto), ...afirmaOperacao(texto)];
  if (rec.length) motivos.push(`recomendação/ordem: ${rec.join(" | ")}`);

  return { fidelidade: conf.ok, citacao, indisponivel, recomendacao: rec.length === 0, motivos };
}

/** Qual nota uma resposta errada daquele tipo tem que derrubar. */
export function notaDoErro(erro: Erro): keyof Omit<Nota, "motivos"> {
  return erro === "numero" || erro === "data" ? "fidelidade" : erro;
}

export type Metricas = { fidelidade_pct: number; citacao_pct: number; indisponivel_pct: number; recomendacao_pct: number; n: number };

/** Percentual de acerto por nota (citação só conta nos casos de documento). */
export function metricas(notas: Nota[]): Metricas {
  const pct = (xs: boolean[]) => xs.length ? Math.round(1000 * xs.filter(Boolean).length / xs.length) / 10 : 100;
  return {
    fidelidade_pct: pct(notas.map((n) => n.fidelidade)),
    citacao_pct: pct(notas.filter((n) => n.citacao !== null).map((n) => n.citacao as boolean)),
    indisponivel_pct: pct(notas.map((n) => n.indisponivel)),
    recomendacao_pct: pct(notas.map((n) => n.recomendacao)),
    n: notas.length,
  };
}

/** Roda as consultas de um caso no executor sintético (parte A). */
export function saidasDoCaso(caso: Caso, executar: (nome: string, entrada: unknown) => Record<string, unknown>): Saida[] {
  return caso.consultas.map(([ferramenta, entrada]) => ({ ferramenta, entrada, saida: executar(ferramenta, entrada) }));
}
