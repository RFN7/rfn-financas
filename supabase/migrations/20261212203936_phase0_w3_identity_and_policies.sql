-- Fase 0 · W3 · identidade, cofres, convites, histórico e políticas por membro
-- Aditivo: não altera dados do ledger nem remove a política aberta (isso é a W6).

create extension if not exists citext with schema extensions;
create extension if not exists vector with schema extensions;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('shared','personal')),
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','member','viewer')),
  created_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table public.vaults (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id),
  slug text not null unique check (slug in ('casa','pessoal')),
  ledger_row_id text not null unique references public.ledger(id)
);

-- convites por e-mail: o vínculo só nasce quando a pessoa cria a conta (nenhum UUID presumido)
create table public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  email extensions.citext not null,
  role text not null check (role in ('owner','member','viewer')),
  accepted_by uuid references auth.users(id),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (household_id, email)
);

create table public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  token_hash text not null unique,
  scopes text[] not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table public.ledger_history (
  hist_id bigserial primary key,
  ledger_id text not null,
  op text not null,
  data jsonb not null,
  updated_at bigint,
  changed_by uuid,
  changed_role text,
  changed_at timestamptz not null default now()
);
create index ledger_history_ledger_idx on public.ledger_history (ledger_id, changed_at desc);

-- RLS em tudo
alter table public.households        enable row level security;
alter table public.household_members enable row level security;
alter table public.vaults            enable row level security;
alter table public.household_invites enable row level security;
alter table public.device_tokens     enable row level security;
alter table public.ledger_history    enable row level security;
revoke all on public.households, public.household_members, public.vaults,
              public.household_invites, public.device_tokens, public.ledger_history from anon;
revoke all on public.household_invites, public.device_tokens, public.ledger_history from authenticated;
grant select on public.households, public.household_members, public.vaults to authenticated;

-- função de autorização (SECURITY DEFINER, search_path fixo, sem acesso anônimo)
create or replace function public.is_vault_member(p_ledger_id text, p_min_role text default 'viewer')
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from vaults v
    join household_members m on m.household_id = v.household_id
    where v.ledger_row_id = p_ledger_id
      and m.user_id = auth.uid()
      and case p_min_role
            when 'viewer' then true
            when 'member' then m.role in ('owner','member')
            when 'owner'  then m.role = 'owner'
            else false end
  );
$$;
revoke all on function public.is_vault_member(text, text) from public, anon;
grant execute on function public.is_vault_member(text, text) to authenticated;

create or replace function public.is_household_member(p_household uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from household_members where household_id = p_household and user_id = auth.uid());
$$;
revoke all on function public.is_household_member(uuid) from public, anon;
grant execute on function public.is_household_member(uuid) to authenticated;

-- políticas novas (convivem com anon_all_ledger até a W6)
create policy ledger_select_members on public.ledger
  for select to authenticated using (public.is_vault_member(id, 'viewer'));
create policy ledger_update_members on public.ledger
  for update to authenticated
  using (public.is_vault_member(id, 'member'))
  with check (public.is_vault_member(id, 'member'));
grant select, update on public.ledger to authenticated;
revoke insert, delete, truncate, references, trigger on public.ledger from authenticated;

create policy households_read on public.households
  for select to authenticated using (public.is_household_member(id));
create policy members_read on public.household_members
  for select to authenticated using (public.is_household_member(household_id));
create policy vaults_read on public.vaults
  for select to authenticated using (public.is_household_member(household_id));

-- histórico de toda alteração/exclusão do ledger
create or replace function public.ledger_snapshot() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into ledger_history (ledger_id, op, data, updated_at, changed_by, changed_role)
  values (old.id, tg_op, old.data, old.updated_at, auth.uid(), current_user);
  return null;
end $$;
revoke all on function public.ledger_snapshot() from public, anon, authenticated;
create trigger trg_ledger_snapshot after update or delete on public.ledger
  for each row execute function public.ledger_snapshot();

-- ao criar conta, aceita convites pendentes do mesmo e-mail
create or replace function public.accept_household_invites() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into household_members (household_id, user_id, role)
  select i.household_id, new.id, i.role from household_invites i
  where i.email = new.email and i.accepted_by is null
  on conflict do nothing;
  update household_invites set accepted_by = new.id, accepted_at = now()
  where email = new.email and accepted_by is null;
  return new;
end $$;
revoke all on function public.accept_household_invites() from public, anon, authenticated;
create trigger trg_accept_household_invites after insert on auth.users
  for each row execute function public.accept_household_invites();

-- dados de estrutura (sem dados financeiros): duas famílias, dois cofres, convite do Romero
with h as (
  insert into public.households (name, kind) values ('Casa RFN','shared'), ('Pessoal Romero','personal')
  returning id, kind
)
insert into public.vaults (household_id, slug, ledger_row_id)
select id, case kind when 'shared' then 'casa' else 'pessoal' end,
       case kind when 'shared' then 'rfn7-cofre-a7Fk29Lm4Qx8' else 'rfn7-pessoal-Zx91Kd4mQ8v7' end
from h;

-- O e-mail real do dono foi aplicado no banco; no repositório (público) fica um marcador.
-- Para recriar o projeto do zero, troque :owner_email pelo e-mail do dono antes de rodar.
insert into public.household_invites (household_id, email, role)
select id, ':owner_email', 'owner' from public.households;

-- rollback (down):
-- drop trigger trg_accept_household_invites on auth.users; drop trigger trg_ledger_snapshot on public.ledger;
-- drop policy ledger_select_members on public.ledger; drop policy ledger_update_members on public.ledger;
-- drop function public.accept_household_invites(), public.ledger_snapshot(), public.is_household_member(uuid), public.is_vault_member(text,text);
-- drop table public.ledger_history, public.device_tokens, public.household_invites, public.vaults, public.household_members, public.households;
-- revoke select, update on public.ledger from authenticated;
