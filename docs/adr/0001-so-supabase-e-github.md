# ADR 0001: só Supabase + GitHub

- **Status:** aceita (13/12/2026, decisão do dono)
- **Substitui:** o Railway e o serviço FastAPI previstos no `RFN_MASTER_ARCHITECTURE.md` (§6, §11, Fase 3)

## Contexto
O app já funciona só com GitHub Pages (site) e Supabase (banco, login, funções). Havia um projeto antigo no Railway (`financas-rf-backend`) que nada usa; o endereço dele já responde "Application not found". O dono quer o menor número possível de serviços.

## Decisão
| Necessidade | Onde roda |
|---|---|
| Site | GitHub Pages, a partir do `main` |
| Banco, login, arquivos, busca semântica | Supabase (Postgres + RLS, Auth, Storage, `pgvector`) |
| Regras do app e chamadas de IA | Supabase Edge Functions (TypeScript/Deno) |
| Tarefas agendadas leves | Apps Script (já existe, para Gmail) ou `pg_cron` |
| Tarefas pesadas em Python (lote, PDFs, cálculos) | GitHub Actions agendado, com token de escopo restrito nos Secrets |
| Código, revisão, testes | GitHub (PR + 3 checagens obrigatórias) |

## Consequências
- Sem servidor ligado 24h e sem conta a mais para manter ou pagar.
- Edge Function tem limite de tempo por chamada: trabalhos longos rodam em etapas ou no GitHub Actions.
- Se um dia o front virar Next.js, ele é exportado como site estático e continua no Pages.
