-- REFERÊNCIA, NÃO É MIGRATION. Não rodar.
--
-- Tabelas criadas antes das migrations existirem (versões antigas do app, 2026).
-- Estão VAZIAS e FECHADAS: RLS ligado e nenhuma política, ou seja, ninguém acessa pela API.
-- O app atual não usa nenhuma delas: tudo vive em public.ledger (um JSON por cofre).
-- Estrutura lida do banco em 13/12/2026, para documentar o que existe.

create table public.users (
  id uuid primary key,
  name varchar not null,
  pin_hash varchar not null,
  created_at timestamptz default now(),
  failed_attempts integer not null default 0,
  locked_until timestamptz
);

create table public.contas (
  id uuid primary key,
  user_id uuid not null references public.users(id),
  nome varchar not null,
  tipo varchar not null,
  categoria varchar,
  valor numeric not null,
  total_parcelas integer,
  parcelas_pagas integer,
  created_at timestamptz default now()
);

create table public.pagamentos (
  id uuid primary key,
  user_id uuid not null references public.users(id),
  conta_id uuid not null references public.contas(id),
  mes_ref varchar not null,
  status varchar,
  created_at timestamptz default now(),
  unique (user_id, conta_id, mes_ref)
);

create table public.ganhos (
  id uuid primary key,
  user_id uuid not null references public.users(id),
  nome varchar not null,
  tipo varchar,
  valor numeric not null,
  data date,
  mes_ref varchar not null,
  created_at timestamptz default now()
);

create table public.lazer (
  id uuid primary key,
  user_id uuid not null references public.users(id),
  nome varchar not null,
  valor numeric not null,
  data date,
  mes_ref varchar not null,
  created_at timestamptz default now()
);

create table public.investimentos (
  id uuid primary key,
  user_id uuid not null unique references public.users(id),
  atual numeric,
  meta numeric,
  mensal numeric,
  updated_at timestamptz default now()
);

create table public.inv_categorias (
  id uuid primary key,
  investimento_id uuid not null references public.investimentos(id),
  nome varchar not null,
  valor numeric
);

create table public.aportes (
  id uuid primary key,
  investimento_id uuid not null references public.investimentos(id),
  valor numeric not null,
  descricao varchar,
  mes_ref varchar,
  data date,
  created_at timestamptz default now()
);

create table public.viagem (
  id uuid primary key,
  user_id uuid not null unique references public.users(id),
  destino varchar,
  atual numeric,
  meta numeric,
  data_prevista date,
  updated_at timestamptz default now()
);

create table public.viagem_itens (
  id uuid primary key,
  viagem_id uuid not null references public.viagem(id),
  nome varchar not null,
  valor numeric not null
);

create table public.viagem_depositos (
  id uuid primary key,
  viagem_id uuid not null references public.viagem(id),
  valor numeric not null,
  descricao varchar,
  data date,
  created_at timestamptz default now()
);

-- Usadas por versões antigas (área de trabalho, staging e Pluggy). Trancadas na Fase 0 (W2).
create table public.rfn_work  (k text primary key, v text);
create table public.rfn_stage (id text primary key, v text);
create table public.pluggy_items (
  item_id text primary key,
  label text,
  connector text,
  created_at timestamptz default now(),
  last_sync bigint default 0
);

-- Também existem (fora do public):
--   schema rfn_backup: cópias de segurança tiradas na Fase 0 (12/12/2026), fechadas.
--   schema private:    funções de autorização (is_vault_member, is_household_member) e gatilhos.
--   storage bucket 'web': tornado privado na Fase 0.
