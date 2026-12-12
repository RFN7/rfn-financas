-- Fase 0 / W4 (12/12/2026): fecha o acesso anônimo ao ledger.
-- Leitura: só membros autenticados (ledger_select_members). Escrita: membros (ledger_update_members)
-- ou edge functions (service role). Aplicada no projeto via MCP em 12/12/2026.
drop policy if exists anon_all_ledger on public.ledger;
revoke insert, update, delete, truncate on public.ledger from anon;
