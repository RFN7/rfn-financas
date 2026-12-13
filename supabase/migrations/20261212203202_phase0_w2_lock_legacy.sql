-- Fase 0 · W2 · trancar tabelas legadas e bucket público (nenhum dado apagado)
alter table public.rfn_work     enable row level security;
alter table public.rfn_stage    enable row level security;
alter table public.pluggy_items enable row level security;
revoke all on public.rfn_work, public.rfn_stage, public.pluggy_items from anon, authenticated;
update storage.buckets set public = false where id = 'web';
-- rollback:
-- alter table public.rfn_work disable row level security; (idem rfn_stage, pluggy_items)
-- grant select, insert, update, delete on public.rfn_work, public.rfn_stage, public.pluggy_items to anon, authenticated;
-- update storage.buckets set public = true where id = 'web';
