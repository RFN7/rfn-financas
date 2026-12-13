-- =====================================================================
-- DESENHO DA FASE 2. Já aplicado (13/12/2026) como
-- supabase/migrations/20261213134842_fase3_fin_schema.sql: a migration é a fonte da verdade.
-- Desenho do schema `fin` para as 4 novidades (ADR 0002, 0003, 0005).
-- Na Fase 3 vira migration em supabase/migrations/, depois de aprovado,
-- e é testado no CI antes de ir para o banco.
-- =====================================================================

create schema if not exists fin;
revoke all on schema fin from public, anon;
grant usage on schema fin to authenticated;

-- Papel do usuário logado num cofre, pelo id do cofre (public.vaults.id).
-- Mesma regra de public.is_vault_member: viewer lê, member/owner escreve.
create or replace function fin.pode(p_vault uuid, p_min_role text default 'viewer')
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from vaults v
    join household_members m on m.household_id = v.household_id
    where v.id = p_vault
      and m.user_id = auth.uid()
      and case p_min_role
            when 'viewer' then true
            when 'member' then m.role in ('owner','member')
            when 'owner'  then m.role = 'owner'
            else false end
  );
$$;
revoke all on function fin.pode(uuid, text) from public, anon;
grant execute on function fin.pode(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Contas bancárias, cartões e carteiras
-- ---------------------------------------------------------------------
create table fin.contas (
  id          uuid primary key default gen_random_uuid(),
  vault_id    uuid not null references public.vaults(id) on delete cascade,
  nome        text not null check (length(nome) between 1 and 40),
  tipo        text not null check (tipo in ('corrente','poupanca','investimento','cartao','carteira','outro')),
  banco       text check (length(banco) <= 40),
  emoji       text check (length(emoji) <= 8),
  origem_auto text check (origem_auto in ('btg')),   -- conta alimentada pelo BTG automático (ADR 0005)
  ativa       boolean not null default true,
  criado_em   timestamptz not null default now()
);
create unique index contas_uma_btg_por_cofre on fin.contas (vault_id) where origem_auto = 'btg';

-- Saldos informados (cada linha é "em tal data, o saldo era X")
create table fin.saldos (
  id          bigint generated always as identity primary key,
  conta_id    uuid not null references fin.contas(id) on delete cascade,
  data        date not null,
  valor       numeric(14,2) not null,       -- cartão: fatura em aberto como valor positivo
  origem      text not null default 'manual' check (origem in ('manual')),
  criado_por  uuid default auth.uid(),
  criado_em   timestamptz not null default now(),
  unique (conta_id, data)
);

-- Foto do patrimônio no fim de cada mês (para o gráfico de evolução)
create table fin.patrimonio_mensal (
  vault_id    uuid not null references public.vaults(id) on delete cascade,
  mes         date not null check (extract(day from mes) = 1),   -- primeiro dia do mês
  ativos      numeric(14,2) not null,
  faturas     numeric(14,2) not null,
  dividas     numeric(14,2) not null,
  liquido     numeric(14,2) generated always as (ativos - faturas - dividas) stored,
  calculado_em timestamptz not null default now(),
  primary key (vault_id, mes)
);

-- ---------------------------------------------------------------------
-- Metas por categoria
-- ---------------------------------------------------------------------
create table fin.metas_categoria (
  vault_id    uuid not null references public.vaults(id) on delete cascade,
  categoria   text not null check (length(categoria) between 1 and 40),  -- mesmo texto do lançamento
  limite      numeric(12,2) not null check (limite > 0),
  aviso_pct   smallint not null default 80 check (aviso_pct between 50 and 100),
  ativa       boolean not null default true,
  atualizado_em timestamptz not null default now(),
  primary key (vault_id, categoria)
);

-- ---------------------------------------------------------------------
-- Avisos de vencimento (ADR 0003)
-- ---------------------------------------------------------------------
create table fin.avisos_config (
  vault_id    uuid primary key references public.vaults(id) on delete cascade,
  ligado      boolean not null default false,
  dias_antes  smallint not null default 3 check (dias_antes between 0 and 15),
  contas_fixas boolean not null default true,
  parcelas    boolean not null default true,
  metas       boolean not null default true,    -- aviso quando uma meta passa do aviso_pct
  atualizado_em timestamptz not null default now()
);

create table fin.avisos_enviados (
  id          bigint generated always as identity primary key,
  vault_id    uuid not null references public.vaults(id) on delete cascade,
  tipo        text not null check (tipo in ('conta_fixa','parcela','meta')),
  ref_id      text not null,      -- id da conta fixa / dívida no JSON, ou a categoria
  ref_mes     text not null check (ref_mes ~ '^\d{4}-\d{2}$'),
  enviado_em  timestamptz not null default now(),
  unique (vault_id, tipo, ref_id, ref_mes)   -- nunca avisa duas vezes a mesma coisa no mês
);

-- ---------------------------------------------------------------------
-- Lançamentos lidos do JSON atual (ADR 0002). Não copia dados.
-- security_invoker: quem consulta só vê os cofres que o RLS do ledger libera.
-- ---------------------------------------------------------------------
create view fin.v_lancamentos with (security_invoker = true) as
select
  v.id                                   as vault_id,
  v.slug                                 as cofre,
  e->>'id'                               as id,
  (e->>'date')::date                     as data,
  e->>'desc'                             as descricao,
  coalesce(nullif(e->>'cat',''),'Outros') as categoria,
  (e->>'amount')::numeric(14,2)          as valor,
  coalesce(e->>'type','out')             as tipo,          -- 'in' | 'out'
  greatest(coalesce((e->>'parc')::int,1),1) as parcelas,
  coalesce((e->>'fixed')::boolean,false) as fixo,
  e->>'src'                              as origem         -- 'btg' ou null
from public.ledger l
join public.vaults v on v.ledger_row_id = l.id
cross join lateral jsonb_array_elements(coalesce(l.data->'entries','[]'::jsonb)) as e
where e->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
  and (e->>'amount') ~ '^-?\d+(\.\d+)?$';

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table fin.contas            enable row level security;
alter table fin.saldos            enable row level security;
alter table fin.patrimonio_mensal enable row level security;
alter table fin.metas_categoria   enable row level security;
alter table fin.avisos_config     enable row level security;
alter table fin.avisos_enviados   enable row level security;

create policy contas_ler     on fin.contas for select to authenticated using (fin.pode(vault_id));
create policy contas_gravar  on fin.contas for all    to authenticated
  using (fin.pode(vault_id,'member')) with check (fin.pode(vault_id,'member'));

create policy saldos_ler     on fin.saldos for select to authenticated
  using (exists (select 1 from fin.contas c where c.id = conta_id and fin.pode(c.vault_id)));
create policy saldos_gravar  on fin.saldos for all to authenticated
  using      (exists (select 1 from fin.contas c where c.id = conta_id and fin.pode(c.vault_id,'member')))
  with check (exists (select 1 from fin.contas c where c.id = conta_id and fin.pode(c.vault_id,'member')));

create policy patrimonio_ler on fin.patrimonio_mensal for select to authenticated using (fin.pode(vault_id));
-- patrimonio_mensal só é gravado pela função (service role), nunca pelo navegador.

create policy metas_ler      on fin.metas_categoria for select to authenticated using (fin.pode(vault_id));
create policy metas_gravar   on fin.metas_categoria for all to authenticated
  using (fin.pode(vault_id,'member')) with check (fin.pode(vault_id,'member'));

create policy avisos_cfg_ler    on fin.avisos_config for select to authenticated using (fin.pode(vault_id));
create policy avisos_cfg_gravar on fin.avisos_config for all to authenticated
  using (fin.pode(vault_id,'owner')) with check (fin.pode(vault_id,'owner'));

create policy avisos_env_ler on fin.avisos_enviados for select to authenticated using (fin.pode(vault_id));
-- avisos_enviados só é gravado pela função `avisos` (service role).

grant select on all tables in schema fin to authenticated;
grant insert, update, delete on fin.contas, fin.saldos, fin.metas_categoria, fin.avisos_config to authenticated;
-- anon não recebe nada: o CI ("Banco fechado para anônimos") passa a testar também o schema fin.
