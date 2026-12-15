# Fase 4: Inteligência financeira (plano aprovado)

**Andamento (15/12/2026):** 4.1–4.3 PR #10 · 4.4 PR #11 · 4.4b (conta Tesouro no Patrimônio) PR #12 · 4.5 PR #13 (cotações pela B3 COTAHIST em vez da brapi, que sem token só serve 4 ações) · 4.6 PR #14 · 4.7 PR #16 (alertas na Watchlist, enviados no e-mail das 8h) · 4.8 PR #17 (monitor de coletas) · **Fase 4 concluída** ([relatório](relatorio.md)). Dúvidas abaixo já respondidas: começar por juros e inflação; acompanhar Tesouro, ações, FIIs e CDB/poupança; tokens do Apps Script trocados em 13/12.

13/12/2026. Base: §13 do RFN_MASTER_ARCHITECTURE.md, adaptado à decisão "só Supabase + GitHub" (ADR 0001).

## Como é hoje / como fica

| | Hoje | Depois da Fase 4 |
|---|---|---|
| Juros e inflação | Não aparecem no app | Selic, CDI, IPCA e poupança atualizados todo dia, com **selo de fonte e data** |
| Investimentos | Só um saldo informado à mão (Patrimônio) | Preço do Tesouro Direto e cotação das ações que você acompanha, com a fonte |
| Comparação | Nenhuma | "Seu patrimônio rendeu X% no mês; CDI rendeu Y%; IPCA foi Z%" |
| Ações | Nenhuma análise | Lista de acompanhamento (watchlist) com múltiplos calculados de dados oficiais da CVM |
| Alertas | Contas e limites (Fase 3) | + alertas **determinísticos** de mercado (ex.: "PETR4 caiu 5% no dia"), no mesmo e-mail das 8h |

Nada de compra, venda ou ordem: tudo **somente leitura**. Nenhum número sem fonte.

## Fontes conferidas hoje (responderam com dados reais)

| Fonte | Dado | Chave? | Onde roda |
|---|---|---|---|
| Banco Central (SGS) | Selic meta e diária, CDI, IPCA, poupança | Não | Edge Function + `pg_cron` diário |
| Tesouro Transparente | Preço e taxa de todos os títulos (CSV, ~15 MB) | Não | GitHub Actions diário (arquivo grande) |
| CVM dados abertos | DFP/ITR das empresas (balanços) | Não | GitHub Actions semanal (Python) |
| brapi | Cotação de ações/FIIs B3 | Grátis com limite; token recomendado | Edge Function + `pg_cron` |
| IBGE, FRED, SEC, FMP | Previstos no plano mestre | FRED/FMP pedem chave | **Fora desta fase** (entram se você quiser) |

## Etapas (um PR cada, CI verde e sua conferência)

| Etapa | O que entra | Teste |
|---|---|---|
| 4.1 Base `mkt` | Schema `mkt` (séries, observações, coletas com status/erro), mesmas regras do `fin` (fechado para anônimo, leitura por função do banco) | CI anônimo; coleta registra fonte, URL e hora |
| 4.2 Indicadores BCB | Coleta diária Selic/CDI/IPCA/poupança; card "Indicadores" no painel com selo de fonte | Valor do app = valor do site do BCB no mesmo dia |
| 4.3 Seu patrimônio vs CDI/IPCA | No Patrimônio: rendimento do mês comparado a CDI e IPCA | Conta conferida à mão com os seus saldos |
| 4.4 Tesouro Direto | Coleta diária (GitHub Actions); no Patrimônio, conta "investimento" pode apontar para um título e ter valor estimado | Preço = site do Tesouro |
| 4.5 Ações + watchlist | Cotações (brapi) das ações escolhidas; tela Watchlist | Preço = B3/brapi com hora |
| 4.6 Fundamentos CVM + cálculo | Python (Pytest) no GitHub Actions: P/L, P/VP, ROE, margem, dívida/EBITDA a partir de DFP/ITR | Testes de cálculo com balanços reais conhecidos |
| 4.7 Alertas de mercado | Regras fixas (queda/alta %, preço-alvo, Selic mudou) no e-mail das 8h | Regra dispara uma vez; nunca sugere compra/venda |
| 4.8 Fechamento | Monitor de coletas (falhou ontem? aparece no painel e no e-mail), RUNBOOK, relatório | — |

RAG, agentes e relatório de 20 seções ficam para a **Fase 5**, em cima destes dados.

## Segurança e custos

- Coletores gravam com token de escopo restrito (Secrets do Supabase/GitHub), nunca no código.
- Custo esperado: R$ 0 (planos grátis do Supabase, GitHub Actions público e fontes abertas). brapi tem limite grátis; se acabar, a cotação mostra "desatualizada" com a data, nunca um número inventado.
- O repositório é público: tickers da watchlist e valores ficam só no banco, não no código.

## Dúvidas para você decidir

1. Por onde começar (4.1–4.3 macro e comparação, ou a fatia completa de uma ação).
2. Que investimentos você acompanha (Tesouro, ações, FIIs, CDB, exterior).
3. brapi: criar conta grátis para ter token (você cria; eu guardo só no Secret).
4. Trocar agora os dois tokens do Apps Script, que apareceram na conversa da Fase 3.
