// Testes do conferidor (dados sintéticos, nenhum dado real).
import { conferir, formatoBR } from "./validador.ts";

const saida = [{
  ok: true, mes: "2026-12", data: "2026-12-17", ganhos_brl: 1781, gastos_brl: 2945.65, saldo_brl: -1164.65,
  por_categoria: [{ categoria: "Outros", gasto_brl: 1537.99, pct_do_total: 52.2 }],
  ativos: [{ ticker: "PETR4", fechamento_brl: "38.91" }], indicadores: { selic: { valor: 13.65 } },
}];

function eq(a: unknown, b: unknown, msg: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}

Deno.test("números das ferramentas passam, inclusive arredondados", () => {
  const r = conferir("Em 12/2026 você ganhou R$ 1.781 e gastou R$ 2.945,65 (cerca de R$ 2,9 mil). Saldo: -R$ 1.164,65. Outros: 52% (R$ 1.538). PETR4 fechou a R$ 38,91 em 17/12/2026. Selic 13,65%.", saida);
  eq(r, { ok: true, naoConferidos: [] }, "deveria passar");
});

Deno.test("conta nova e número inventado são barrados", () => {
  const r = conferir("Somando tudo dá R$ 4.726,65 e a Selic está em 14,25%.", saida);
  eq(r.ok, false, "deveria reprovar");
  eq(r.naoConferidos, ["4.726,65", "14,25"], "lista");
});

Deno.test("data que não veio das ferramentas é barrada", () => {
  eq(conferir("Atualizado em 15/12/2026.", saida).naoConferidos, ["15/12/2026"], "data");
});

Deno.test("número citado na pergunta e contagens pequenas são aceitos", () => {
  eq(conferir("Seus 5 maiores gastos: nenhum acima de R$ 2.000 em 2026; 1 conta.", saida, "quais os 5 maiores acima de 2000?").ok, true, "pergunta");
});

Deno.test("formato com ponto decimal também é conferido", () => {
  eq(conferir("Gastou 2945.65 reais.", saida).ok, true, "ponto decimal");
  eq(conferir("Gastou 2999.10 reais.", saida).ok, false, "ponto decimal errado");
});

// Fase 5.4: trecho de documento oficial (texto livre) também é fonte de números e datas.
const doc = {
  ok: true, fonte: "Documentos oficiais públicos", data: "2026-12-17",
  trechos: [{
    documento: "Fato Relevante: remuneração aos acionistas 3T26", data_documento: "2026-12-10",
    texto: "Rio de Janeiro, 10 de dezembro de 2026 – A companhia aprovou remuneração de R$ 15,30 bilhões, equivalente a R$ 1,1873277 por ação, paga em 20/02/2027.",
  }],
};

Deno.test("números e datas escritos no trecho do documento são aceitos", () => {
  const r = conferir("O fato relevante de 10/12/2026 informa R$ 15,3 bilhões (R$ 1,19 por ação), com pagamento em 20/02/2027, referente ao 3T26.", [doc]);
  eq(r, { ok: true, naoConferidos: [] }, "deveria passar");
});

Deno.test("número que não está no trecho continua barrado", () => {
  const r = conferir("A companhia vai pagar R$ 2,50 por ação em 21/02/2027.", [doc]);
  eq(r.naoConferidos, ["21/02/2027", "2,50"], "lista");
});

Deno.test("número quebrado pela extração do PDF é reconhecido", () => {
  const quebrado = { ok: true, trechos: [{ texto: "A segunda parcela será paga em 2 2 de março de 2027, sendo R$ 0, 23172427 em JCP." }] };
  eq(conferir("Será paga em 22/03/2027, com R$ 0,23172427 em JCP.", [quebrado]).ok, true, "deveria passar");
});

Deno.test("quantidade por extenso também é conferida", () => {
  const dados = { ok: true, n_faltam: 9, falta_brl: 2480 };
  eq(conferir("Nove contas, somando R$ 2.480, ficaram sem pagar.", [dados]).ok, true, "nove = 9 deveria passar");
  eq(conferir("Doze contas ficaram sem pagar.", [dados]).naoConferidos, ["12"], "doze não está nos dados");
  eq(conferir("Fevereiro teve sete dias úteis a menos? Não: setembro e dezembro.", [{ n: 7 }]).ok, true, "palavras parecidas não contam");
});

Deno.test("formatoBR troca só decimal no formato americano", () => {
  eq(formatoBR("Outros foi 52.2% do total e a Selic 13.75% a.a."), "Outros foi 52,2% do total e a Selic 13,75% a.a.", "percentual");
  eq(formatoBR("Gastou R$ 2945.65 e o P/L é 8.5."), "Gastou R$ 2.945,65 e o P/L é 8,5.", "dinheiro e razão");
  eq(formatoBR("Total de 1,234,567.89 reais."), "Total de 1.234.567,89 reais.", "milhar com vírgula");
  eq(formatoBR("Ganhou R$ 1.781 e gastou R$ 2.945,65 (52,2%)."), "Ganhou R$ 1.781 e gastou R$ 2.945,65 (52,2%).", "já brasileiro");
  eq(formatoBR("Em 17.12.2026, conforme o item 4.1 e a seção 2.3."), "Em 17.12.2026, conforme o item 4.1 e a seção 2.3.", "data e item");
  eq(formatoBR("PETR4 e HGLG11 subiram 4.8% em 30 dias."), "PETR4 e HGLG11 subiram 4,8% em 30 dias.", "ticker intacto");
});
