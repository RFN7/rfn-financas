// Testes do conferidor (dados sintéticos, nenhum dado real).
import { conferir } from "./validador.ts";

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
