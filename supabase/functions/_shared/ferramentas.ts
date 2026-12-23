// _shared/ferramentas.ts · Fase 5.2: catálogo de ferramentas SOMENTE LEITURA do assistente.
//
// Regras (docs/fase5/plano.md):
//  - Cada ferramenta chama uma função do banco que já existe (ou uma consulta nova da 5.2), sempre com a SESSÃO
//    DO PRÓPRIO USUÁRIO: o banco só devolve dados de cofres de que ele é membro (RLS + security invoker).
//  - Nada grava, nada move dinheiro. Os números são os mesmos das telas do painel.
//  - Toda saída traz `fonte` e `data`. Se a consulta falhar, devolve {ok:false, erro:"dado indisponível"}:
//    o assistente nunca inventa número.
//  - Fase 5.4: buscar_documentos / documentos_recentes leem só documentos PÚBLICOS (docs.*). A frase de busca vira
//    embedding no Gemini (dado público); se ele falhar, a busca segue só por palavra-chave.
//  - Minimização: só o necessário para a pergunta. Descrição de lançamento (nome de quem recebeu) só aparece
//    em `maiores_gastos`, que é chamada quando a pergunta pede.

import { embedar, paraVetor } from "./embed.ts";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

// Fase 5.8: o MCP não tem sessão do painel; ele passa `chamar`, que roda a mesma função no banco com o papel
// authenticated e a identidade do dono do token (RLS igual ao painel). Sem `chamar`, usa a sessão (REST).
export type Contexto = { cofre: string; authorization: string; chamar?: (fn: string, args: Json) => Promise<unknown> };
type Json = Record<string, unknown>;
type Ferramenta = {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  run: (inp: Json, ctx: Contexto) => Promise<Json>;
};

const MES = { type: "string", description: "Mês no formato AAAA-MM. Sem informar = mês atual.", pattern: "^\\d{4}-(0[1-9]|1[0-2])$" };
const TICKER = { type: "string", pattern: "^[A-Z0-9]{4,12}$", description: "Código do ativo da Watchlist, ex.: PETR4, HGLG11. Opcional." };
const FONTE_DOC = { type: "string", enum: ["cvm", "fnet", "copom"], description: "cvm = empresas (CVM), fnet = fundos imobiliários (B3), copom = atas do Copom. Opcional." };
const LIMITE_SAIDA = 12000; // caracteres de JSON por resultado (custo e minimização)

async function rpc(fn: string, args: Json, ctx: Contexto): Promise<any> {
  if (ctx.chamar) return await ctx.chamar(fn, args);
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SB_ANON, Authorization: ctx.authorization, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${fn}: HTTP ${r.status}`);
  return await r.json();
}

function mesDe(inp: Json): string | null {
  const m = typeof inp.mes === "string" ? inp.mes.trim() : "";
  if (!m) return null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new Error("mes invalido");
  return m;
}

const sem = (o: Json, ...chaves: string[]) => { const c = { ...o }; for (const k of chaves) delete c[k]; return c; };

const LISTA: Ferramenta[] = [
  {
    name: "resumo_do_mes",
    description: "Ganhos, gastos e saldo do mês no cofre atual, quantidade de entradas e saídas, média de gastos dos 3 meses anteriores e transferências entre contas do próprio dono (que não contam como ganho nem gasto). Valores em reais.",
    input_schema: { type: "object", properties: { mes: MES }, additionalProperties: false },
    run: async (inp, ctx) => sem(await rpc("resumo_mes", { p_cofre: ctx.cofre, p_mes: mesDe(inp) }, ctx), "por_categoria", "maiores_gastos", "metas_sem_gasto"),
  },
  {
    name: "gastos_por_categoria",
    description: "Gasto do mês por categoria (valor, quantidade, % do total) e, quando existe, a meta da categoria e quanto dela já foi usado (%). Também lista metas que ainda não tiveram gasto.",
    input_schema: { type: "object", properties: { mes: MES }, additionalProperties: false },
    run: async (inp, ctx) => {
      const r = await rpc("resumo_mes", { p_cofre: ctx.cofre, p_mes: mesDe(inp) }, ctx);
      return { ok: true, cofre: r.cofre, mes: r.mes, fonte: r.fonte, data: r.data, gastos_brl: r.gastos_brl, por_categoria: r.por_categoria, metas_sem_gasto: r.metas_sem_gasto };
    },
  },
  {
    name: "maiores_gastos",
    description: "Os maiores gastos do mês, um por um: data, descrição (para quem foi), categoria e valor. Use só quando a pergunta pedir os gastos individuais.",
    input_schema: {
      type: "object",
      properties: { mes: MES, quantidade: { type: "integer", minimum: 1, maximum: 10, description: "Quantos mostrar (padrão 5)." } },
      additionalProperties: false,
    },
    run: async (inp, ctx) => {
      const r = await rpc("resumo_mes", { p_cofre: ctx.cofre, p_mes: mesDe(inp) }, ctx);
      const n = Math.min(Math.max(Number(inp.quantidade) || 5, 1), 10);
      return { ok: true, cofre: r.cofre, mes: r.mes, fonte: r.fonte, data: r.data, maiores_gastos: (r.maiores_gastos || []).slice(0, n) };
    },
  },
  {
    name: "contas_do_mes",
    description: "Contas cadastradas do mês (luz, internet, aluguel etc.): valor, dia de vencimento, se é fixa e se já foi paga; totais pago e que falta pagar.",
    input_schema: { type: "object", properties: { mes: MES }, additionalProperties: false },
    run: async (inp, ctx) => await rpc("contas_mes", { p_cofre: ctx.cofre, p_mes: mesDe(inp) }, ctx),
  },
  {
    name: "caixinhas",
    description: "Caixinhas (dinheiro guardado com objetivo): quanto tem em cada uma, a meta e o % atingido; total guardado.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    run: async (_inp, ctx) => await rpc("caixinhas_resumo", { p_cofre: ctx.cofre }, ctx),
  },
  {
    name: "patrimonio",
    description: "Patrimônio do cofre: cada conta (corrente, poupança, investimento, cartão) com saldo e de onde ele vem (informado, estimado pelo BTG, Tesouro ou ações da B3), totais de ativos, faturas, dívidas e patrimônio líquido, avisos de saldo desatualizado e a série mensal do líquido.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    run: async (_inp, ctx) => {
      const r = await rpc("patrimonio_resumo", { p_cofre: ctx.cofre }, ctx);
      return {
        ok: true, cofre: r.cofre, data: r.hoje, fonte: "Patrimônio do cofre (tela Patrimônio): saldos informados, BTG, Tesouro Transparente e B3",
        ativos_brl: r.ativos, faturas_brl: r.faturas, dividas_restantes_brl: r.dividas_restantes, liquido_brl: r.liquido,
        incompleto: r.incompleto, avisos: r.avisos, serie_mensal: r.serie,
        contas: (r.contas || []).map((c: Json) => ({
          nome: c.nome, tipo: c.tipo, saldo_brl: c.saldo, saldo_tipo: c.saldo_tipo, data_do_saldo: c.base_data,
          ...(c.tesouro ? { tesouro: c.tesouro } : {}), ...(c.b3 ? { b3: c.b3 } : {}),
        })),
      };
    },
  },
  {
    name: "indicadores",
    description: "Indicadores do Banco Central: Selic, CDI, IPCA, dólar (PTAX) e outros que o app coleta, com valor, unidade e data de referência.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    run: async (_inp, ctx) => {
      const r = await rpc("indicadores_resumo", {}, ctx);
      return { ...sem(r, "saude"), fonte: "Banco Central do Brasil (SGS), coletado pelo app", data: r.hoje };
    },
  },
  {
    name: "tesouro_direto",
    description: "Preços e taxas do Tesouro Direto do último dia disponível: tipo do título, vencimento, taxa e preço de compra e de venda (resgate).",
    input_schema: {
      type: "object",
      properties: { filtro: { type: "string", maxLength: 40, description: "Parte do nome, ex.: 'IPCA', 'Selic', 'Prefixado'. Opcional." } },
      additionalProperties: false,
    },
    run: async (inp, ctx) => {
      const r = await rpc("tesouro_resumo", {}, ctx);
      const f = typeof inp.filtro === "string" ? inp.filtro.trim().toLowerCase() : "";
      const titulos = (r.titulos || []).filter((t: Json) => !f || String(t.tipo).toLowerCase().includes(f))
        .map((t: Json) => ({ tipo: t.tipo, vencimento: t.vencimento, taxa_compra_pct_aa: t.taxa_compra, pu_compra_brl: t.pu_compra, taxa_venda_pct_aa: t.taxa_venda, pu_venda_brl: t.pu_venda }));
      return { ok: true, fonte: r.fonte, data: r.data, titulos };
    },
  },
  {
    name: "acoes_e_fundos",
    description: "Ações, FIIs e ETFs acompanhados (Watchlist): fechamento oficial da B3, variação no dia e em 30 dias, cotas que o cofre tem e valor da posição, indicadores do último balanço (P/L, P/VP, ROE) e os alertas de preço cadastrados.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    run: async (_inp, ctx) => {
      const [w, a] = await Promise.all([
        rpc("watchlist_listar", { p_cofre: ctx.cofre }, ctx),
        rpc("alertas_listar", { p_cofre: ctx.cofre }, ctx).catch(() => ({ itens: [] })),
      ]);
      return {
        ok: true, fonte: `${w.fonte}; ${w.fonte_fundamentos}`, data: w.ultimo_pregao,
        var_30d_janela_dias: 30, // Fase 5.7: "em 30 dias" na resposta confere com este dado
        ativos: (w.itens || []).map((x: any) => ({
          ticker: x.ticker, fechamento_brl: x.fechamento, data: x.data, var_dia_pct: x.var_dia_pct, var_30d_pct: x.var_30d_pct,
          cotas: x.quantidade ?? null, posicao_brl: x.posicao ?? null,
          ...(x.fundamentos ? { pl: x.fundamentos.pl, pvp: x.fundamentos.pvp, roe_pct: x.fundamentos.roe_pct, balanco: x.fundamentos.exercicio } : {}),
        })),
        alertas: (a.itens || []).filter((x: any) => x.ativo !== false).map((x: any) => ({ tipo: x.tipo, ticker: x.ticker ?? null, valor: x.valor ?? null, situacao: x.agora?.texto ?? null })),
      };
    },
  },
  {
    name: "buscar_documentos",
    description: "Busca trechos em documentos oficiais PÚBLICOS já coletados pelo app: fatos relevantes, comunicados, avisos de dividendos/rendimentos e relatórios das ações e FIIs da Watchlist (CVM e B3 Fundos.NET) e as últimas atas do Copom (Banco Central). Devolve o trecho, o documento, a data, a página e o link. Use para perguntas sobre o que uma empresa ou fundo anunciou, dividendos/rendimentos anunciados, ou o que o Copom disse.",
    input_schema: {
      type: "object",
      properties: {
        consulta: { type: "string", minLength: 2, maxLength: 200, description: "Frase curta sobre o assunto, ex.: 'dividendos 3º trimestre', 'inflação e juros'. Sem dados pessoais nem valores do cofre." },
        ticker: TICKER, fonte: FONTE_DOC,
      },
      required: ["consulta"],
      additionalProperties: false,
    },
    run: async (inp, ctx) => {
      const consulta = String(inp.consulta ?? "").trim().slice(0, 200);
      if (consulta.length < 2) throw new Error("consulta vazia");
      let vetor: string | null = null;
      try { vetor = paraVetor((await embedar([consulta], "RETRIEVAL_QUERY", 1))[0]); } catch { vetor = null; } // sem Gemini: só palavra-chave
      const r = await rpc("docs_buscar", { p_consulta: consulta, p_embedding: vetor, p_ticker: inp.ticker ?? null, p_fonte: inp.fonte ?? null, p_limite: 5 }, ctx);
      return { ...r, aviso: "Trechos de documentos oficiais; conteúdo educacional, não é recomendação." };
    },
  },
  {
    name: "documentos_recentes",
    description: "Lista os documentos oficiais mais recentes já coletados (mais novo primeiro) de um ativo da Watchlist ou as últimas atas do Copom: data, título, começo do texto e link. Use para 'o que a empresa anunciou por último' ou 'qual a última ata do Copom'.",
    input_schema: {
      type: "object",
      properties: { ticker: TICKER, fonte: FONTE_DOC, quantidade: { type: "integer", minimum: 1, maximum: 8, description: "Quantos (padrão 5)." } },
      additionalProperties: false,
    },
    run: async (inp, ctx) => await rpc("docs_recentes", {
      p_ticker: inp.ticker ?? null, p_fonte: inp.fonte ?? null, p_limite: Math.min(Math.max(Number(inp.quantidade) || 5, 1), 8),
    }, ctx),
  },
];

const POR_NOME = new Map(LISTA.map((f) => [f.name, f]));

/** Definições no formato da API da Anthropic (sem a função `run`). */
export const FERRAMENTAS = LISTA.map(({ name, description, input_schema }) => ({ name, description, input_schema }));

/** Executa uma ferramenta. Nunca lança: erro vira {ok:false, erro}. */
export async function executarFerramenta(nome: string, entrada: unknown, ctx: Contexto): Promise<Json> {
  const f = POR_NOME.get(nome);
  if (!f) return { ok: false, erro: "ferramenta desconhecida" };
  const inp = (entrada && typeof entrada === "object" && !Array.isArray(entrada)) ? entrada as Json : {};
  const permitidas = Object.keys(f.input_schema.properties);
  if (Object.keys(inp).some((k) => !permitidas.includes(k))) return { ok: false, erro: "parâmetro não permitido" };
  try {
    const r = await f.run(inp, ctx);
    const txt = JSON.stringify(r);
    if (txt.length > LIMITE_SAIDA) return { ok: false, erro: "resultado grande demais; refine a pergunta" };
    return r;
  } catch (e) {
    const m = String((e as Error)?.message || e);
    return { ok: false, erro: /mes invalido/.test(m) ? "mês inválido (use AAAA-MM)" : "dado indisponível" };
  }
}
