-- Fase 5.1: base do assistente de IA (schema ai) e teto de gasto mensal.
-- Decisões do dono (16/12/2026): Claude Opus 5.5, teto R$ 60/mês, custo convertido pela PTAX do dia.
-- Nada aqui chama IA: só guarda configuração, preços, cada chamada (tokens/custo) e decide se pode gastar.
-- Gravação só pelo servidor (service_role, via edge function); o painel só lê o próprio uso.

-- 1) Dólar PTAX entra na coleta diária do Banco Central que já existe (mkt.coletar_bcb lê mkt.series).
insert into mkt.series (codigo, nome, unidade, periodicidade, fonte, fonte_codigo, fonte_url) values
  ('dolar_ptax', 'Dólar PTAX (venda)', 'R$', 'diaria', 'Banco Central (SGS)', '1',
   'https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados')
on conflict (codigo) do nothing;

-- 2) Schema ai: fechado para anônimo, não exposto na API (acesso por funções em public).
create schema if not exists ai;
revoke all on schema ai from public, anon;
grant usage on schema ai to authenticated, service_role;

-- Configuração única (uma chave de API = um teto para o app inteiro).
create table ai.config (
  id               boolean primary key default true check (id),
  ativo            boolean not null default true,
  modelo           text not null default 'claude-opus-5-5',
  teto_mensal_brl  numeric(10,2) not null default 60 check (teto_mensal_brl >= 0 and teto_mensal_brl <= 1000),
  atualizado_em    timestamptz not null default now()
);
insert into ai.config default values;

-- Preço em US$ por milhão de tokens (tabela da Anthropic conferida em 16/12/2026).
-- Escrita no cache = 1,25 × entrada (cache de 5 min).
create table ai.precos (
  modelo         text primary key,
  entrada        numeric(10,4) not null,
  saida          numeric(10,4) not null,
  cache_leitura  numeric(10,4) not null,
  cache_escrita  numeric(10,4) not null,
  conferido_em   date not null
);
insert into ai.precos values
  ('claude-opus-5-5',   4.00, 20.00, 0.20, 5.00, '2026-12-16'),
  ('claude-opus-5',     5.00, 25.00, 0.50, 6.25, '2026-12-16'),
  ('claude-opus-4-8',   5.00, 25.00, 0.50, 6.25, '2026-12-16'),
  ('claude-sonnet-5-5', 2.00, 10.00, 0.10, 2.50, '2026-12-16'),
  ('claude-haiku-5-5',  0.10,  0.50, 0.01, 0.125, '2026-12-16');

-- Cada chamada (ou tentativa bloqueada) fica registrada. Não guarda o texto da pergunta nem da resposta.
create table ai.execucoes (
  id                   bigint generated always as identity primary key,
  user_id              uuid not null,
  tipo                 text not null check (tipo in ('teste','pergunta','resumo_mes','ficha')),
  modelo               text,
  status               text not null check (status in ('ok','erro','teto','recusa','desligado','sem_chave')),
  tokens_entrada       integer not null default 0 check (tokens_entrada >= 0),
  tokens_saida         integer not null default 0 check (tokens_saida >= 0),
  tokens_cache_leitura integer not null default 0 check (tokens_cache_leitura >= 0),
  tokens_cache_escrita integer not null default 0 check (tokens_cache_escrita >= 0),
  preco_estimado       boolean not null default false,
  custo_usd            numeric(12,6) not null default 0,
  ptax                 numeric(10,4),
  ptax_data            date,
  custo_brl            numeric(12,4) not null default 0,
  duracao_ms           integer,
  erro                 text,
  criado_em            timestamptz not null default now()
);
create index execucoes_mes on ai.execucoes (criado_em);

alter table ai.config    enable row level security;
alter table ai.precos    enable row level security;
alter table ai.execucoes enable row level security;
create policy execucoes_ler_proprias on ai.execucoes for select to authenticated using (user_id = auth.uid());
grant select on ai.execucoes to authenticated;
revoke all on all tables in schema ai from anon;

-- 3) Funções internas
-- Início do mês corrente em Brasília.
create or replace function ai.inicio_mes()
returns timestamptz language sql stable set search_path = '' as $$
  select (date_trunc('month', now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo'
$$;

-- Última PTAX de até 10 dias (sem cotação recente → null: não chuta câmbio).
create or replace function ai.ptax()
returns table (valor numeric, data date) language sql stable security definer set search_path = '' as $$
  select o.valor, o.data from mkt.observacoes o
   where o.serie = 'dolar_ptax' and o.data <= fin.hoje() and o.data >= fin.hoje() - 10
   order by o.data desc limit 1
$$;

create or replace function ai.gasto_mes_brl()
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(e.custo_brl), 0) from ai.execucoes e where e.criado_em >= ai.inicio_mes()
$$;

revoke all on function ai.inicio_mes(), ai.ptax(), ai.gasto_mes_brl() from public, anon;
grant execute on function ai.inicio_mes(), ai.ptax(), ai.gasto_mes_brl() to authenticated, service_role;

-- 4) Só servidor: pode gastar agora?
create or replace function public.ia_teto_verificar()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c ai.config; g numeric; px record;
begin
  select * into c from ai.config where id;
  g := ai.gasto_mes_brl();
  select * into px from ai.ptax();
  if not c.ativo then
    return jsonb_build_object('liberado', false, 'status', 'desligado', 'motivo', 'assistente desligado', 'gasto_brl', g, 'teto_brl', c.teto_mensal_brl);
  end if;
  if px.valor is null then
    return jsonb_build_object('liberado', false, 'status', 'erro', 'motivo', 'sem cotação do dólar dos últimos 10 dias (coleta do Banco Central)', 'gasto_brl', g, 'teto_brl', c.teto_mensal_brl);
  end if;
  if g >= c.teto_mensal_brl then
    return jsonb_build_object('liberado', false, 'status', 'teto', 'motivo', 'limite do mês atingido', 'gasto_brl', g, 'teto_brl', c.teto_mensal_brl);
  end if;
  return jsonb_build_object('liberado', true, 'modelo', c.modelo, 'gasto_brl', g, 'teto_brl', c.teto_mensal_brl,
                            'ptax', px.valor, 'ptax_data', px.data);
end;
$$;

-- Só servidor: registra uma chamada e calcula o custo pela tabela de preços e pela PTAX.
-- Modelo fora da tabela → usa o preço mais alto da tabela e marca preco_estimado (nunca subestima).
create or replace function public.ia_registrar(p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare pr ai.precos; est boolean := false; px record; ti int; tout int; tcr int; tcw int; usd numeric; id_ bigint; brl numeric;
begin
  if (p->>'user_id') is null or (p->>'tipo') is null or (p->>'status') is null then
    raise exception 'user_id, tipo e status são obrigatórios';
  end if;
  ti   := greatest(coalesce((p->>'tokens_entrada')::int, 0), 0);
  tout := greatest(coalesce((p->>'tokens_saida')::int, 0), 0);
  tcr  := greatest(coalesce((p->>'tokens_cache_leitura')::int, 0), 0);
  tcw  := greatest(coalesce((p->>'tokens_cache_escrita')::int, 0), 0);
  select * into pr from ai.precos where modelo = p->>'modelo';
  if pr.modelo is null or coalesce((p->>'fallback')::boolean, false) then
    select null, max(entrada), max(saida), max(cache_leitura), max(cache_escrita), null into pr from ai.precos;
    est := (ti + tout + tcr + tcw) > 0;
  end if;
  usd := (ti * pr.entrada + tout * pr.saida + tcr * pr.cache_leitura + tcw * pr.cache_escrita) / 1000000.0;
  select * into px from ai.ptax();
  if usd > 0 and px.valor is null then
    -- sem câmbio recente: usa a última PTAX conhecida e marca como estimado (o gasto nunca fica sem registro)
    select o.valor, o.data into px from mkt.observacoes o where o.serie = 'dolar_ptax' order by o.data desc limit 1;
    est := true;
  end if;
  brl := round(usd * coalesce(px.valor, 0), 4);
  insert into ai.execucoes (user_id, tipo, modelo, status, tokens_entrada, tokens_saida, tokens_cache_leitura, tokens_cache_escrita,
                            preco_estimado, custo_usd, ptax, ptax_data, custo_brl, duracao_ms, erro)
  values ((p->>'user_id')::uuid, p->>'tipo', p->>'modelo', p->>'status', ti, tout, tcr, tcw,
          est, round(usd, 6), px.valor, px.data, brl, (p->>'duracao_ms')::int, left(p->>'erro', 300))
  returning id into id_;
  return jsonb_build_object('id', id_, 'custo_usd', round(usd, 6), 'custo_brl', brl, 'ptax', px.valor, 'preco_estimado', est);
end;
$$;

revoke all on function public.ia_teto_verificar(), public.ia_registrar(jsonb) from public, anon, authenticated;
grant execute on function public.ia_teto_verificar(), public.ia_registrar(jsonb) to service_role;

-- 5) Painel: quanto já gastou no mês (só quem é membro de algum cofre).
create or replace function public.ia_uso_resumo()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c ai.config; px record;
begin
  if auth.uid() is null then raise exception 'precisa estar logado' using errcode = '42501'; end if;
  if not exists (select 1 from public.household_members m where m.user_id = auth.uid()) then
    raise exception 'sem acesso' using errcode = '42501';
  end if;
  select * into c from ai.config where id;
  select * into px from ai.ptax();
  return jsonb_build_object(
    'ativo', c.ativo, 'modelo', c.modelo, 'teto_brl', c.teto_mensal_brl,
    'gasto_brl', round(ai.gasto_mes_brl(), 2),
    'chamadas_mes', (select count(*) from ai.execucoes e where e.criado_em >= ai.inicio_mes() and e.status in ('ok','recusa')),
    'ptax', px.valor, 'ptax_data', px.data,
    'ultimas', coalesce((select jsonb_agg(x order by x.criado_em desc) from (
        select e.criado_em, e.tipo, e.status, e.modelo, e.tokens_entrada, e.tokens_saida, e.custo_brl, e.preco_estimado
          from ai.execucoes e where e.user_id = auth.uid() order by e.criado_em desc limit 10) x), '[]'::jsonb));
end;
$$;

-- Dono do cofre muda teto ou liga/desliga.
create or replace function public.ia_config_salvar(p_teto numeric, p_ativo boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'precisa estar logado' using errcode = '42501'; end if;
  if not exists (select 1 from public.household_members m where m.user_id = auth.uid() and m.role = 'owner') then
    raise exception 'só o dono pode mudar o teto' using errcode = '42501';
  end if;
  if p_teto is null or p_teto < 0 or p_teto > 1000 then raise exception 'teto deve ficar entre 0 e 1000 reais'; end if;
  update ai.config set teto_mensal_brl = round(p_teto, 2), ativo = coalesce(p_ativo, ativo), atualizado_em = now() where id;
  return public.ia_uso_resumo();
end;
$$;

revoke all on function public.ia_uso_resumo(), public.ia_config_salvar(numeric, boolean) from public, anon;
grant execute on function public.ia_uso_resumo(), public.ia_config_salvar(numeric, boolean) to authenticated;
