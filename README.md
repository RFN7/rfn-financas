# RFN Finanças

Caderninho de **ganhos e gastos** do Romero, com dois cofres (**Casa** e **Pessoal**), contas fixas, parcelamentos, caixinhas de metas, leitura de fatura por IA e lançamento automático dos Pix do BTG.

> Marca **RFN**: tema escuro com vermelho neon, português do Brasil.

## Onde usar

| Página | Para quê |
|---|---|
| [`painel.html`](https://rfn7.github.io/rfn-financas/painel.html) | Painel completo (Casa e Pessoal, troca pelo ícone 🏠/👤) |
| [`pessoal.html`](https://rfn7.github.io/rfn-financas/pessoal.html) | Atalho que abre o painel já no cofre Pessoal (`painel.html?cofre=pessoal`) |
| [`gasto.html`](https://rfn7.github.io/rfn-financas/gasto.html) | Lançar um gasto rápido (ícone "RFN Gasto" no iPhone) |

Login por **link mágico no e-mail** (só a conta do dono; cadastro novo está desligado).

No painel, **Ferramentas** reúne: Orçamento (limites por categoria, salvos no servidor), Comparativo (mês anterior ou média de 3 meses), Contas a vencer (com avisos por e-mail), Pode gastar hoje, Buscar, Relatório, Aporte automático, **Patrimônio** (contas, saldos, evolução e títulos do Tesouro), **Indicadores** (Selic, CDI, IPCA, poupança e Tesouro Direto) e **Watchlist** (cotações da B3 e fundamentos das empresas pela CVM). Dados de mercado são só acompanhamento, nunca recomendação.

## Como funciona (resumo)

```
iPhone / Mac (GitHub Pages) ──login──▶ Supabase Auth
        │ lê o cofre (RLS por membro)            ▲
        ├────────────────────────────▶ public.ledger (1 JSON por cofre)
        │ grava via funções                      ▲
        ├──▶ Edge Functions (quickadd, analyze) ─┘── Gemini (leitura de fatura)
        └──▶ funções do banco (rpc) ──▶ schema fin (contas, saldos, metas, avisos)
Gmail (e-mails do BTG) ──▶ Google Apps Script ──token──▶ btgingest ──▶ cofre Pessoal
Google Apps Script (8h) ──token──▶ avisos ──▶ e-mail para o dono (MailApp)
pg_cron (23h55) ──▶ foto mensal do patrimônio (fin.patrimonio_mensal)
pg_cron (7h, 19h) ──▶ Banco Central (Selic, CDI, IPCA) ──▶ schema mkt
GitHub Actions ──token──▶ mktingest ──▶ Tesouro Direto, B3 (COTAHIST), CVM (balanços) ──▶ schema mkt
```

Detalhes em **[DOCS.md](DOCS.md)**. Se algo quebrar: **[RUNBOOK.md](RUNBOOK.md)**. Regras para IA mexer no projeto: **[CLAUDE.md](CLAUDE.md)**.

## Estrutura

```
painel.html / pessoal.html / gasto.html / index.html   páginas (GitHub Pages, branch main)
rfn-auth.js                                             login (Supabase Auth via REST, sem dependências)
js/                                                     telas novas em arquivo próprio (patrimonio, avisos, indicadores, watchlist)
supabase/functions/                                     edge functions (Deno) + _shared/auth.ts
supabase/migrations/                                    histórico do banco (SQL aplicado)
supabase/legacy/                                        referência de tabelas antigas (não rodar)
scripts/                                                deploy, checagens do CI e coletores de mercado (Python)
tests/                                                  teste das páginas (Playwright) e dos cálculos (tests/py, Pytest)
.github/workflows/                                      CI e coletas (tesouro, b3, cvm)
docs/adr/                                               decisões de arquitetura (ADR 0001–0005)
docs/fase2/, docs/fase4/                                planos, contratos e desenho dos schemas fin e mkt
docs/apps-script/                                       código do Apps Script dos avisos (sem segredos)
PRD.md                                                  requisitos originais do produto (set/2026)
```

## Rodar localmente

```bash
python3 -m http.server 8080   # depois abra http://localhost:8080/painel.html
```

O login funciona em `localhost:8080` (está na lista de origens permitidas das funções). Os dados são os reais: cuidado ao testar gravação.

## Publicar

- **Páginas:** merge na `main` → GitHub Pages publica sozinho em ~1 min.
- **Funções:** `scripts/deploy-functions.sh [nome]` (precisa do Supabase CLI logado).
- **Banco:** nova migration em `supabase/migrations/` (nunca editar uma já aplicada).
- Toda mudança vai por **pull request** e só entra com a checagem automática verde.
