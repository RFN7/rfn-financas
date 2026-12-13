-- W3b · tira as funções de autorização do schema exposto pela API (alerta 0029 do Supabase)
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
alter function public.is_vault_member(text, text) set schema private;
alter function public.is_household_member(uuid) set schema private;
alter function public.ledger_snapshot() set schema private;
alter function public.accept_household_invites() set schema private;
alter function private.is_vault_member(text, text) set search_path = public, pg_temp;
alter function private.is_household_member(uuid) set search_path = public, pg_temp;
-- rollback: alter function private.<fn> set schema public;
