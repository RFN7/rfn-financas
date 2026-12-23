// Fase 5.8 · partes puras do MCP (sem rede, sem dados reais).
import { ferramentasMcp, inicializar, montarChamada } from "./mcp_util.ts";

function igual(a: unknown, b: unknown, msg: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}
function lanca(f: () => unknown, msg: string) {
  try { f(); } catch { return; }
  throw new Error(`deveria recusar: ${msg}`);
}

Deno.test("chamada ao banco é parametrizada e só aceita a lista fechada", () => {
  igual(montarChamada("resumo_mes", { p_cofre: "teste", p_mes: null }),
    { texto: "select public.resumo_mes(p_cofre => $1::text, p_mes => $2::text) as r", valores: ["teste", null] }, "resumo");
  igual(montarChamada("indicadores_resumo", {}).texto, "select public.indicadores_resumo() as r", "sem parâmetro");
  igual(montarChamada("docs_recentes", { p_ticker: "TSTE3", p_fonte: null, p_limite: 5 }).valores, ["TSTE3", null, 5], "valores");
  lanca(() => montarChamada("ia_config_salvar", {}), "função fora da lista");
  lanca(() => montarChamada("resumo_mes", { "p_cofre => 'x'); drop table x; --": "a" }), "nome de parâmetro injetado");
  lanca(() => montarChamada("resumo_mes", { p_cofre: 1 }), "tipo errado");
  const inj = montarChamada("resumo_mes", { p_cofre: "x'); delete from fin.lancamentos; --" });
  if (inj.texto.includes("delete")) throw new Error("valor entrou no texto do SQL");
});

Deno.test("ferramentas MCP exigem cofre e são marcadas como só leitura", () => {
  const t = ferramentasMcp([{ name: "caixinhas", description: "Caixinhas.", input_schema: { properties: {} } }], ["casa", "teste"]);
  igual(t[0].inputSchema.required, ["cofre"], "required");
  igual((t[0].inputSchema.properties.cofre as { enum: string[] }).enum, ["casa", "teste"], "enum");
  igual(t[0].annotations.readOnlyHint, true, "readOnly");
});

Deno.test("initialize devolve a versão pedida quando conhecida", () => {
  igual((inicializar(1, { protocolVersion: "2025-06-18" }).result as { protocolVersion: string }).protocolVersion, "2025-06-18", "conhecida");
  igual((inicializar(1, { protocolVersion: "1999-01-01" }).result as { protocolVersion: string }).protocolVersion, "2025-11-25", "desconhecida");
});
