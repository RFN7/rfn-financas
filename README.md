# RFN Finanças

Caderninho de **ganhos e gastos** do Romero, com dois cofres (**Casa** e **Pessoal**), contas fixas, parcelamentos, caixinhas de metas, leitura de fatura por IA e lançamento automático dos Pix do BTG.

> Marca **RFN**: tema escuro com vermelho neon, português do Brasil.

## Onde usar

| Página | Para quê |
|---|---|
| [`painel.html`](https://rfn7.github.io/rfn-financas/painel.html) | Painel completo (Casa e Pessoal, troca pelo ícone 🏠/👤) |
| [`pessoal.html`](https://rfn7.github.io/rfn-financas/pessoal.html) | Atalho que abre o painel já no cofre Pessoal |
| [`gasto.html`](https://rfn7.github.io/rfn-financas/gasto.html) | Lançar um gasto rápido (ícone "RFN Gasto" no iPhone) |

Login por **link mágico no e-mail** (só a conta do dono; cadastro novo está desligado).

## Como funciona (resumo)

```
iPhone / Mac (GitHub Pages) ──login──▶ Supabase Auth
        │ lê o cofre (RLS por membro)            ▲
        ├────────────────────────────▶ public.ledger (1 JSON por cofre)
        │ grava via funções                      ▲
        └──▶ Edge Functions (quickadd, analyze) ─┘── Gemini (leitura de fatura)
Gmail (e-mails do BTG) ──▶ Google Apps Script ──token──▶ btgingest ──▶ cofre Pessoal
```

Detalhes em **[DOCS.md](DOCS.md)**. Se algo quebrar: **[RUNBOOK.md](RUNBOOK.md)**. Regras para IA mexer no projeto: **[CLAUDE.md](CLAUDE.md)**.

## Estrutura

```
painel.html / pessoal.html / gasto.html / index.html   páginas (GitHub Pages, branch main)
rfn-auth.js                                             login (Supabase Auth via REST, sem dependências)
supabase/functions/                                     edge functions (Deno) + _shared/auth.ts
supabase/migrations/                                    histórico do banco (SQL aplicado)
supabase/legacy/                                        referência de tabelas antigas (não rodar)
scripts/                                                utilitários (deploy das funções)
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
