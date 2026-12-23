// _shared/mcp_util.ts · Fase 5.8: partes puras do servidor MCP (sem rede nem ambiente), testadas em mcp_test.ts.

type Json = Record<string, unknown>;

/** Funções do banco que o MCP pode chamar, com o tipo de cada parâmetro. Nada fora desta lista roda. */
export const ASSINATURAS: Record<string, Record<string, "text" | "integer">> = {
  resumo_mes: { p_cofre: "text", p_mes: "text" },
  contas_mes: { p_cofre: "text", p_mes: "text" },
  caixinhas_resumo: { p_cofre: "text" },
  patrimonio_resumo: { p_cofre: "text" },
  indicadores_resumo: {},
  tesouro_resumo: {},
  watchlist_listar: { p_cofre: "text" },
  alertas_listar: { p_cofre: "text" },
  docs_buscar: { p_consulta: "text", p_embedding: "text", p_ticker: "text", p_fonte: "text", p_limite: "integer" },
  docs_recentes: { p_ticker: "text", p_fonte: "text", p_limite: "integer" },
};

/** SQL parametrizado da chamada: nome e parâmetros vêm da lista acima; valores só como $n (nunca no texto). */
export function montarChamada(fn: string, args: Json): { texto: string; valores: (string | number | null)[] } {
  const sig = ASSINATURAS[fn];
  if (!sig) throw new Error(`função não permitida: ${fn}`);
  const partes: string[] = [];
  const valores: (string | number | null)[] = [];
  for (const [nome, valor] of Object.entries(args)) {
    const tipo = sig[nome];
    if (!tipo) throw new Error(`parâmetro não permitido: ${nome}`);
    if (valor != null && typeof valor !== (tipo === "integer" ? "number" : "string")) throw new Error(`tipo errado: ${nome}`);
    valores.push(valor == null ? null : valor as string | number);
    partes.push(`${nome} => $${valores.length}::${tipo}`);
  }
  return { texto: `select public.${fn}(${partes.join(", ")}) as r`, valores };
}

export const COFRE_RE = /^[a-z0-9-]{1,40}$/;

type Def = { name: string; description: string; input_schema: { properties: Record<string, unknown>; required?: string[] } };

/** Ferramentas no formato MCP: as mesmas do "Pergunte ao RFN", com o cofre como parâmetro obrigatório. */
export function ferramentasMcp(defs: Def[], cofres: string[]) {
  return defs.map((f) => ({
    name: f.name,
    description: `${f.description} Somente leitura.`,
    inputSchema: {
      type: "object",
      properties: {
        cofre: { type: "string", enum: cofres, description: `Cofre a consultar: ${cofres.join(" ou ")}.` },
        ...f.input_schema.properties,
      },
      required: ["cofre", ...(f.input_schema.required ?? [])],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }));
}

export const VERSOES = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Json };

export const ok = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
export const erro = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Resposta do initialize: devolve a versão pedida se for conhecida; senão a mais nova. */
export function inicializar(id: Rpc["id"], params: Json | undefined) {
  const pedida = typeof params?.protocolVersion === "string" ? params.protocolVersion : "";
  return ok(id, {
    protocolVersion: VERSOES.includes(pedida) ? pedida : VERSOES[0],
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: "rfn-financas", version: "5.8.0" },
    instructions: "Dados do app RFN Finanças, somente leitura. Use só os números que as ferramentas devolvem, com fonte e data; não faça contas novas e não recomende compra ou venda. Se uma ferramenta devolver ok:false, o dado não está disponível.",
  });
}
