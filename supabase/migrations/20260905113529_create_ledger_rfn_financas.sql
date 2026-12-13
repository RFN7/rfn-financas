create table if not exists public.ledger (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at bigint,
  modified timestamptz default now()
);
alter table public.ledger enable row level security;
drop policy if exists "anon_all_ledger" on public.ledger;
create policy "anon_all_ledger" on public.ledger for all to anon using (true) with check (true);
grant select, insert, update on public.ledger to anon;
