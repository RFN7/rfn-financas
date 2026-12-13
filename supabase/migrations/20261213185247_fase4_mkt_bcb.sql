-- Fase 4.1/4.2: dados de mercado (schema mkt) e indicadores do Banco Central.
-- Coleta: o próprio Postgres busca a API pública do SGS/BCB (extensão http), 2x por dia pelo pg_cron.
-- Sem chave, sem token. Todo valor guarda a série, a data do dado e quando foi coletado (selo de fonte).
-- O painel lê só por public.indicadores_resumo() (security invoker, só authenticated).

create schema if not exists mkt;
revoke all on schema mkt from public, anon;
grant usage on schema mkt to authenticated;

create table mkt.series (
  codigo        text primary key check (codigo ~ '^[a-z0-9_]+$'),
  nome          text not null,
  unidade       text not null,
  periodicidade text not null check (periodicidade in ('diaria','mensal')),
  fonte         text not null,
  fonte_codigo  text not null,
  fonte_url     text not null,
  ativa         boolean not null default true
);

create table mkt.observacoes (
  serie        text not null references mkt.series(codigo) on delete cascade,
  data         date not null,
  valor        numeric(18,8) not null,
  data_fim     date,
  coletado_em  timestamptz not null default now(),
  primary key (serie, data)
);

create table mkt.coletas (
  id           bigint generated always as identity primary key,
  fonte        text not null,
  serie        text,
  feito_em     timestamptz not null default now(),
  ok           boolean not null,
  linhas       integer not null default 0,
  http_status  integer,
  erro         text
);

alter table mkt.series      enable row level security;
alter table mkt.observacoes enable row level security;
alter table mkt.coletas     enable row level security;
create policy series_ler on mkt.series      for select to authenticated using (true);
create policy obs_ler    on mkt.observacoes for select to authenticated using (true);
create policy coletas_ler on mkt.coletas    for select to authenticated using (true);
grant select on mkt.series, mkt.observacoes, mkt.coletas to authenticated;
revoke all on all tables in schema mkt from anon;

insert into mkt.series (codigo, nome, unidade, periodicidade, fonte, fonte_codigo, fonte_url) values
  ('selic_meta', 'Selic meta (Copom)',                       '% a.a.',      'diaria', 'Banco Central (SGS)', '432',   'https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados'),
  ('selic',      'Selic efetiva (anualizada, base 252)',     '% a.a.',      'diaria', 'Banco Central (SGS)', '1178',  'https://api.bcb.gov.br/dados/serie/bcdata.sgs.1178/dados'),
  ('cdi',        'CDI (taxa do dia)',                        '% a.d.',      'diaria', 'Banco Central (SGS)', '12',    'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados'),
  ('cdi_anual',  'CDI anualizado (base 252)',                '% a.a.',      'diaria', 'Banco Central (SGS)', '4389',  'https://api.bcb.gov.br/dados/serie/bcdata.sgs.4389/dados'),
  ('ipca',       'IPCA (variação no mês)',                   '% a.m.',      'mensal', 'Banco Central (SGS)', '433',   'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados'),
  ('ipca_12m',   'IPCA acumulado em 12 meses',               '% 12 meses',  'mensal', 'Banco Central (SGS)', '13522', 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.13522/dados'),
  ('poupanca',   'Poupança (rendimento de 1 mês, por aniversário)', '% no período', 'diaria', 'Banco Central (SGS)', '195', 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.195/dados');

-- Coleta do SGS. Sem p_desde: busca a partir de 10 dias antes do último dado (ou 400 dias na primeira vez).
-- Erro numa série não para as outras; tudo fica em mkt.coletas.
create or replace function mkt.coletar_bcb(p_desde date default null)
returns integer
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s record; d0 date; hoje date := fin.hoje(); r extensions.http_response; n integer; total integer := 0; url text;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '30');
  for s in select * from mkt.series where ativa and fonte = 'Banco Central (SGS)' order by codigo loop
    begin
      d0 := coalesce(p_desde,
                     (select case when max(o.data) is null then null else least(max(o.data), hoje) - 10 end
                        from mkt.observacoes o where o.serie = s.codigo),
                     hoje - 400);
      url := s.fonte_url || '?formato=json&dataInicial=' || to_char(d0, 'DD/MM/YYYY')
             || '&dataFinal=' || to_char(hoje + 120, 'DD/MM/YYYY');
      r := extensions.http_get(url);
      if r.status <> 200 then
        insert into mkt.coletas (fonte, serie, ok, http_status, erro) values ('bcb_sgs', s.codigo, false, r.status, left(r.content, 300));
        continue;
      end if;
      insert into mkt.observacoes (serie, data, valor, data_fim)
      select s.codigo, to_date(e->>'data', 'DD/MM/YYYY'), replace(e->>'valor', ',', '.')::numeric,
             to_date(nullif(e->>'dataFim', ''), 'DD/MM/YYYY')
        from jsonb_array_elements(r.content::jsonb) e
       where coalesce(e->>'valor', '') ~ '^-?\d+([.,]\d+)?$'
      on conflict (serie, data) do update
        set valor = excluded.valor, data_fim = excluded.data_fim, coletado_em = now()
        where mkt.observacoes.valor is distinct from excluded.valor or mkt.observacoes.data_fim is distinct from excluded.data_fim;
      get diagnostics n = row_count;
      insert into mkt.coletas (fonte, serie, ok, linhas, http_status) values ('bcb_sgs', s.codigo, true, n, r.status);
      total := total + n;
    exception when others then
      insert into mkt.coletas (fonte, serie, ok, erro) values ('bcb_sgs', s.codigo, false, left(sqlerrm, 300));
    end;
  end loop;
  return total;
end;
$$;
revoke all on function mkt.coletar_bcb(date) from public, anon, authenticated;

-- Resumo para o painel. Taxas compostas: CDI do mês e de 12 meses = Π(1 + taxa diária) − 1.
create or replace function public.indicadores_resumo()
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare hoje date := fin.hoje(); res jsonb := '{}'; s record; ult record; v numeric; d1 date; d2 date; n int;
begin
  if auth.uid() is null then raise exception 'precisa estar logado' using errcode = '42501'; end if;
  for s in select * from mkt.series where ativa loop
    select o.data, o.valor, o.data_fim, o.coletado_em into ult
      from mkt.observacoes o where o.serie = s.codigo and o.data <= hoje order by o.data desc limit 1;
    if ult.data is not null then
      res := res || jsonb_build_object(s.codigo, jsonb_build_object(
        'nome', s.nome, 'unidade', s.unidade, 'valor', ult.valor, 'data', ult.data, 'data_fim', ult.data_fim,
        'coletado_em', ult.coletado_em, 'fonte', s.fonte, 'fonte_codigo', s.fonte_codigo));
    end if;
  end loop;

  select exp(sum(ln(1 + valor / 100))) - 1, min(data), max(data), count(*) into v, d1, d2, n
    from mkt.observacoes where serie = 'cdi' and data >= date_trunc('month', hoje)::date and data <= hoje;
  if n > 0 then res := res || jsonb_build_object('cdi_mes', jsonb_build_object('pct', round(v * 100, 4), 'de', d1, 'ate', d2, 'dias_uteis', n)); end if;

  select exp(sum(ln(1 + valor / 100))) - 1, min(data), max(data), count(*) into v, d1, d2, n
    from mkt.observacoes where serie = 'cdi' and data > (hoje - interval '12 months')::date and data <= hoje;
  if n >= 240 then res := res || jsonb_build_object('cdi_12m', jsonb_build_object('pct', round(v * 100, 4), 'de', d1, 'ate', d2, 'dias_uteis', n)); end if;

  select exp(sum(ln(1 + o.valor / 100))) - 1, min(o.data), max(o.data), count(*) into v, d1, d2, n
    from mkt.observacoes o
   where o.serie = 'ipca'
     and date_trunc('year', o.data) = (select date_trunc('year', max(data)) from mkt.observacoes where serie = 'ipca');
  if n > 0 then res := res || jsonb_build_object('ipca_ano', jsonb_build_object('pct', round(v * 100, 4), 'de', d1, 'ate', d2, 'meses', n)); end if;

  res := res || jsonb_build_object('coleta', (
    select jsonb_build_object('ultima', max(feito_em), 'ultima_ok', max(feito_em) filter (where ok),
                              'falhas_24h', count(*) filter (where not ok and feito_em > now() - interval '24 hours'))
      from mkt.coletas where fonte = 'bcb_sgs'));
  return jsonb_build_object('ok', true, 'hoje', hoje) || res;
end;
$$;
revoke all on function public.indicadores_resumo() from public, anon;
grant execute on function public.indicadores_resumo() to authenticated;

select cron.schedule('rfn-mercado-bcb', '0 10,22 * * *', 'select mkt.coletar_bcb()');  -- 07h e 19h em Brasília
