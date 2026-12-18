// Testes da ficha (Fase 5.6) com dados sintéticos, nenhum dado real.
import { dadosParaIA, separarPontos } from "./ficha_util.ts";
import { conferir } from "./validador.ts";

const ficha = {
  ok: true, ticker: "TEST3",
  ativo: {
    ticker: "TEST3", fechamento: 38.91, var_dia_pct: -0.33, var_30d_pct: -11.61, quantidade: 120, posicao: 4669.2,
    fundamentos: { pl: 4.55, pvp: 1.21, roe_pct: 26.49, margem_liquida_pct: 22.23, dl_ebitda: 1.45, exercicio: "2025-12-31" },
  },
  balanco: { exercicio: "2025-12-31", lucro_controladora: 110129000000, receita: 497549000000 },
  documentos: [{ documento: "Fato Relevante: remuneração aos acionistas", categoria: "Fato Relevante", data_documento: "2026-12-10", link: "https://x", resumo_inicio: "pagamento de R$ 0,47 por ação" }],
};

function eq(a: unknown, b: unknown, msg: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}

Deno.test("a IA não recebe quantidade nem posição do usuário", () => {
  const d = dadosParaIA(ficha) as { ativo: Record<string, unknown> };
  eq("quantidade" in d.ativo, false, "quantidade");
  eq("posicao" in d.ativo, false, "posicao");
  eq(JSON.stringify(d).includes("4669"), false, "valor da posição");
  eq((ficha.ativo as Record<string, unknown>).quantidade, 120, "não altera o original");
});

Deno.test("separa os pontos em linhas com hífen, no máximo 4", () => {
  eq(separarPontos("Intro\n- um\n• dois\n* três\n- quatro\n- cinco"), ["um", "dois", "três", "quatro"], "pontos");
  eq(separarPontos("sem lista"), [], "vazio");
});

Deno.test("pontos com números dos dados passam; número inventado não", () => {
  const d = dadosParaIA(ficha);
  const bom = "- P/L de 4,55 e ROE de 26,5% no balanço de 2025.\n- Lucro de R$ 110 bi; queda de 11,61% em 30 dias.\n- Fato relevante de 10/12/2026 fala em R$ 0,47 por ação.";
  eq(conferir(bom, [d]).ok, true, "bom");
  const ruim = "- Preço-alvo de R$ 52,00 e dividend yield de 9,8%.";
  eq(conferir(ruim, [d]).naoConferidos, ["52,00", "9,8"], "ruim");
  eq(conferir("- A posição vale R$ 4.669,20.", [d]).ok, false, "posição não está nos dados da IA");
});
