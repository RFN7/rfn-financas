# ADR 0002: dados novos em tabelas, lançamentos continuam no JSON

- **Status:** aceita (13/12/2026, decisão do dono)

## Contexto
Hoje cada cofre (Casa, Pessoal) é uma linha de `public.ledger` com um JSON que guarda lançamentos, contas fixas, pagamentos do mês, caixinhas, dívidas e a meta do mês. O painel, o `quickadd` e o `btgingest` leem e gravam esse JSON. As 4 novidades da Fase 2 (relatório, metas por categoria, patrimônio, avisos) precisam de consultas por mês e de dados que hoje não existem (contas bancárias, saldos).

## Opções
1. **Híbrido:** novidades em tabelas no schema `fin`; lançamentos ficam no JSON e são lidos por uma visão SQL.
2. Migrar tudo para tabelas agora.
3. Guardar tudo no JSON.

## Decisão
Opção 1.
- Tabelas novas: `fin.contas`, `fin.saldos`, `fin.patrimonio_mensal`, `fin.metas_categoria`, `fin.avisos_config`, `fin.avisos_enviados` (desenho em `docs/fase2/schema_fin.sql`).
- Visão `fin.v_lancamentos` expande `ledger.data->'entries'` em linhas, com `security_invoker` para valer o RLS do `ledger`.
- Tudo amarrado ao cofre por `vault_id` (`public.vaults.id`), com RLS pela mesma regra de papéis do `ledger` (viewer lê, member/owner escreve).

## Consequências
- Nada do que funciona hoje muda: painel, `quickadd` e BTG continuam iguais.
- Relatórios saem em SQL desde já.
- A migração completa dos lançamentos para tabela fica para uma fase futura, quando houver motivo (ex.: carteira de investimentos ligada a lançamentos).
- A visão depende do formato do JSON: o CI ganha um teste que falha se o formato mudar sem a visão acompanhar.
