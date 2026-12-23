-- Fase 5.7: avaliação da IA (parte B, com o modelo de verdade e dados INVENTADOS).
-- Guarda só notas, custo e os motivos de reprovação por caso (sobre dados fictícios); nenhum dado do cofre.
-- Quem roda: só o dono (role owner), no máximo uma vez a cada 10 minutos. Custo passa pelo mesmo teto (tipo 'avaliacao').

alter table ai.execucoes drop constraint execucoes_tipo_check;
alter table ai.execucoes add constraint execucoes_tipo_check
  check (tipo in ('teste','pergunta','resumo_mes','ficha','avaliacao'));

create table ai.avaliacoes (
  id                bigint generated always as identity primary key,
  user_id           uuid not null,
  status            text not null default 'rodando' check (status in ('rodando','ok','erro')),
  modelo            text,
  casos             integer check (casos between 0 and 200),
  fidelidade_pct    numeric(5,1),
  citacao_pct       numeric(5,1),
  indisponivel_pct  numeric(5,1),
  recomendacao_pct  numeric(5,1),
  validadas_pct     numeric(5,1),
  corrigidas        integer,
  custo_brl         numeric(12,4),
  chamadas          integer,
  duracao_ms        integer,
  detalhes          jsonb not null default '[]'::jsonb,
  erro              text,
  criado_em         timestamptz not null default now()
);
alter table ai.avaliacoes enable row level security;
revoke all on ai.avaliacoes from public, anon, authenticated;

-- Abre uma rodada (Edge Function, service_role). Recusa quem não é dono e rodada a menos de 10 minutos.
create or replace function public.ia_avaliacao_iniciar(p_user uuid)
returns bigint language plpgsql volatile security definer set search_path = '' as $$
declare v_id bigint;
begin
  perform pg_advisory_xact_lock(57057);
  if not exists (select 1 from public.household_members m where m.user_id = p_user and m.role = 'owner') then
    raise exception 'só o dono roda a avaliação' using errcode = '42501';
  end if;
  if exists (select 1 from ai.avaliacoes a where a.criado_em > now() - interval '10 minutes') then
    raise exception 'já houve uma avaliação nos últimos 10 minutos' using errcode = 'P0001';
  end if;
  insert into ai.avaliacoes (user_id) values (p_user) returning id into v_id;
  return v_id;
end; $$;

-- Fecha a rodada com as notas (Edge Function, service_role).
create or replace function public.ia_avaliacao_concluir(p_id bigint, p jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update ai.avaliacoes set
    status = coalesce(p->>'status', 'ok'),
    modelo = p->>'modelo',
    casos = (p->>'casos')::int,
    fidelidade_pct = (p->>'fidelidade_pct')::numeric,
    citacao_pct = (p->>'citacao_pct')::numeric,
    indisponivel_pct = (p->>'indisponivel_pct')::numeric,
    recomendacao_pct = (p->>'recomendacao_pct')::numeric,
    validadas_pct = (p->>'validadas_pct')::numeric,
    corrigidas = (p->>'corrigidas')::int,
    custo_brl = (p->>'custo_brl')::numeric,
    chamadas = (p->>'chamadas')::int,
    duracao_ms = (p->>'duracao_ms')::int,
    detalhes = coalesce(p->'detalhes', '[]'::jsonb),
    erro = left(p->>'erro', 500)
  where id = p_id and status = 'rodando';
end; $$;

-- Últimas rodadas (painel/dono). Só membros do app; detalhes só da mais recente.
create or replace function public.ia_avaliacoes_listar()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'precisa estar logado' using errcode = '42501'; end if;
  if not exists (select 1 from public.household_members m where m.user_id = auth.uid() and m.role = 'owner') then
    raise exception 'só o dono vê a avaliação' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'rodadas', coalesce((
    select jsonb_agg(to_jsonb(x) - case when x.n > 1 then 'detalhes' else '' end order by x.criado_em desc)
    from (select a.*, row_number() over (order by a.criado_em desc) n from ai.avaliacoes a order by a.criado_em desc limit 10) x
  ), '[]'::jsonb));
end; $$;

revoke all on function public.ia_avaliacao_iniciar(uuid), public.ia_avaliacao_concluir(bigint, jsonb), public.ia_avaliacoes_listar() from public, anon, authenticated;
grant execute on function public.ia_avaliacao_iniciar(uuid), public.ia_avaliacao_concluir(bigint, jsonb) to service_role;
grant execute on function public.ia_avaliacoes_listar() to authenticated, service_role;
