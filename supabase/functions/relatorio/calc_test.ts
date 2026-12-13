import { assertEquals } from "jsr:@std/assert@1";
import { relatorio, somar } from "./calc.ts";

// Dados criados só para o teste (nunca dados reais).
const E = [
  { date: "2026-12-02", amount: 100, type: "out", cat: "Mercado" },
  { date: "2026-12-05", amount: "50", type: "out", cat: "" },          // categoria vazia vira Outros
  { date: "2026-12-06", amount: 1200, type: "out", cat: "Compras" },   // parcelado conta inteiro no mês
  { date: "2026-12-10", amount: 3000, type: "in", cat: "Salário" },
  { date: "2026-11-02", amount: 80, type: "out", cat: "Mercado" },
  { date: "2026-10-02", amount: 120, type: "out", cat: "Mercado" },
  { date: "2026-10-03", amount: 40, type: "out", cat: "Lazer" },
  // setembro sem nada: não entra na média
];

Deno.test("soma igual ao painel", () => {
  const t = somar(E, "2026-12");
  assertEquals(t.saidas, 1350);
  assertEquals(t.entradas, 3000);
  assertEquals(t.porCat["Outros"], 50);
});

Deno.test("média só dos meses com dado e variação", () => {
  const r = relatorio(E, "2026-12", 3);
  assertEquals(r.media_anteriores.meses_com_dado, 2);
  assertEquals(r.media_anteriores.saidas, 120);          // (80 + 160) / 2
  const merc = r.categorias.find((c) => c.categoria === "Mercado")!;
  assertEquals(merc.media, 100);
  assertEquals(merc.variacao_pct, 0);
  const comp = r.categorias.find((c) => c.categoria === "Compras")!;
  assertEquals(comp.variacao_pct, null);                 // sem base: não inventa percentual
  assertEquals(r.maiores_quedas, ["Lazer"]);
  assertEquals(r.totais.saldo_mes, 1650);
});

Deno.test("mês sem nada", () => {
  const r = relatorio([], "2026-12", 3);
  assertEquals(r.totais.saidas, 0);
  assertEquals(r.categorias.length, 0);
  assertEquals(r.media_anteriores.meses_com_dado, 0);
});
