# Relatório da Fase 4: dados de mercado

15/12/2026. Plano: [plano.md](plano.md). Detalhes técnicos: [CLAUDE.md](../../CLAUDE.md) §4 e §9, [DOCS.md](../../DOCS.md), [RUNBOOK.md](../../RUNBOOK.md) §10–15.

## Como era / como ficou

| | Antes da Fase 4 | Agora |
|---|---|---|
| Juros e inflação | Não apareciam | Selic, CDI, IPCA e poupança do Banco Central, 2x por dia, com selo de fonte e data (Ferramentas › Indicadores) |
| Investimentos | Só saldo digitado à mão | Preço e taxa de todos os títulos do Tesouro Direto; conta do tipo Tesouro no Patrimônio é avaliada pelo preço oficial |
| Comparação | Nenhuma | Patrimônio do mês comparado com CDI e IPCA do mesmo período |
| Ações e FIIs | Nada | Watchlist com cotação oficial da B3 (COTAHIST) e P/L, P/VP, ROE, margem e dívida líquida/EBITDA calculados do balanço oficial da CVM |
| Alertas | Contas a vencer e limites de gasto | + alertas fixos de mercado (queda/alta no dia, preço-alvo, taxa do Tesouro, Selic mudou) no e-mail das 8h |
| Coletas | — | Monitor: coleta que falhou ou atrasou aparece em Indicadores e no e-mail das 8h |

## Etapas

| Etapa | Entrega | PR |
|---|---|---|
| 4.1–4.3 | Schema `mkt`, coleta do Banco Central no próprio banco (`pg_cron`), Indicadores, patrimônio vs CDI/IPCA | #10 |
| 4.4 / 4.4b | Tesouro Direto (GitHub Actions → função `mktingest`) e conta Tesouro no Patrimônio | #11, #12 |
| 4.5 | Cotações da B3 e Watchlist | #13 |
| 4.6 | Fundamentos da CVM, com testes automáticos (Pytest) | #14 |
| 4.7 | Alertas de mercado no e-mail das 8h | #16 |
| 4.8 | Monitor de coletas, RUNBOOK §15, este relatório | #17 |

## Dados no banco hoje (15/12/2026)

- 7 séries do Banco Central, 1.663 observações.
- 15.983 preços/taxas do Tesouro Direto (desde 10/11/2025).
- 25.318 cotações da B3 (último pregão: 14/12/2026).
- Balanços de 724 empresas e 421 códigos de negociação ligados a elas.
- 93 coletas registradas, nenhuma com falha.

## Segurança (regras do PROMPT MESTRE mantidas)

- Tudo é **somente leitura** de fontes públicas oficiais (BCB, Tesouro, B3, CVM). Nenhuma ordem, compra, venda ou transferência.
- Dados de mercado e dados pessoais ficam em schemas fechados (`mkt`, `fin`); o app só lê por funções que exigem login. A checagem automática (CI) confirma todo dia que nada abre para anônimo.
- Coletores gravam com token de escopo restrito guardado nos Secrets do GitHub/Supabase, nunca no código.
- Sem número inventado: dado velho aparece com a data e não dispara alerta; coleta parada é avisada.
- Custo: R$ 0 (planos grátis).

## O que ficou de fora (de propósito)

- brapi: sem token só serve 4 ações; trocada pela B3 oficial.
- Ações/FIIs no Patrimônio (conta ligada a código + quantidade): etapa **4.5b**, concluída em 17/12/2026 (migration 20261217043901).
- RAG, agentes de análise e relatório completo: **Fase 5**, em cima destes dados, começando em modo somente leitura.

## Pendências do dono

1. Colar a versão nova de `docs/apps-script/avisos.gs` no Apps Script, autorizar e rodar `instalarGatilhoAvisos` (precisa do login Google do dono).
2. Criar os alertas desejados em Watchlist › Alertas.
3. Cadastrar as contas do Patrimônio (incluindo Tesouro).
