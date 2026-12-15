-- Fase 4.6: fundamentos das empresas a partir das demonstrações anuais (DFP) da CVM.
-- Calculado em scripts/cvm_fundamentos.py (GitHub Actions, testes em tests/py) e enviado pela edge function
-- mktingest (fonte "cvm"). Aqui ficam as contas, os indicadores que não dependem do preço e o código → empresa.
-- P/L e P/VP saem na leitura (watchlist_listar) com o fechamento mais recente da B3.

create table mkt.cvm_tickers (
  ticker text primary key check (ticker ~ '^[A-Z0-9]{4}[3-8]$'),
  cnpj   text not null check (cnpj ~ '^\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}$'),
  atualizado_em timestamptz not null default now()
);

create table mkt.fundamentos (
  cnpj              text not null check (cnpj ~ '^\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}$'),
  dt_refer          date not null,
  versao            integer not null,
  nome              text not null,
  demonstracao      text not null check (demonstracao in ('consolidado','individual')),
  receita           numeric(22,2),
  ebit              numeric(22,2),
  lucro             numeric(22,2),
  lucro_controladora numeric(22,2),
  pl                numeric(22,2),
  pl_controladora   numeric(22,2),
  ativo_total       numeric(22,2),
  caixa             numeric(22,2),
  divida_bruta      numeric(22,2),
  da                numeric(22,2),
  ebitda            numeric(22,2),
  divida_liquida    numeric(22,2),
  acoes             bigint,
  acoes_informadas  bigint,
  acoes_conferidas  boolean not null default false,
  lpa               numeric(20,6),
  vpa               numeric(20,6),
  roe               numeric(14,6),
  margem_liquida    numeric(14,6),
  dl_ebitda         numeric(14,6),
  coletado_em       timestamptz not null default now(),
  primary key (cnpj, dt_refer)
);
alter table mkt.cvm_tickers enable row level security;
alter table mkt.fundamentos enable row level security;
create policy cvm_tickers_ler on mkt.cvm_tickers for select to authenticated using (true);
create policy fundamentos_ler on mkt.fundamentos for select to authenticated using (true);
grant select on mkt.cvm_tickers, mkt.fundamentos to authenticated;
revoke all on mkt.cvm_tickers, mkt.fundamentos from anon;

create or replace function public.cvm_ingerir(p_tickers jsonb, p_fundamentos jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare nt integer; nf integer;
begin
  if jsonb_typeof(p_tickers) <> 'array' or jsonb_typeof(p_fundamentos) <> 'array' then
    raise exception 'listas esperadas' using errcode = '22023';
  end if;
  if jsonb_array_length(p_tickers) > 5000 or jsonb_array_length(p_fundamentos) > 5000 then
    raise exception 'lote grande demais' using errcode = '22023';
  end if;
  -- o FCA é a lista completa e atual: código que sumiu sai
  if jsonb_array_length(p_tickers) > 0 then
    delete from mkt.cvm_tickers t where not exists (select 1 from jsonb_array_elements(p_tickers) e where e->>'ticker' = t.ticker);
    insert into mkt.cvm_tickers (ticker, cnpj)
    select distinct on (e->>'ticker') e->>'ticker', e->>'cnpj' from jsonb_array_elements(p_tickers) e
    on conflict (ticker) do update set cnpj = excluded.cnpj, atualizado_em = now() where mkt.cvm_tickers.cnpj <> excluded.cnpj;
  end if;
  get diagnostics nt = row_count;
  insert into mkt.fundamentos (cnpj, dt_refer, versao, nome, demonstracao, receita, ebit, lucro, lucro_controladora, pl, pl_controladora,
         ativo_total, caixa, divida_bruta, da, ebitda, divida_liquida, acoes, acoes_informadas, acoes_conferidas, lpa, vpa, roe, margem_liquida, dl_ebitda)
  select e->>'cnpj', (e->>'dt_refer')::date, (e->>'versao')::int, left(e->>'nome', 80), e->>'demonstracao',
         (e->>'receita')::numeric, (e->>'ebit')::numeric, (e->>'lucro')::numeric, (e->>'lucro_controladora')::numeric,
         (e->>'pl')::numeric, (e->>'pl_controladora')::numeric, (e->>'ativo_total')::numeric, (e->>'caixa')::numeric,
         (e->>'divida_bruta')::numeric, (e->>'da')::numeric, (e->>'ebitda')::numeric, (e->>'divida_liquida')::numeric,
         round((e->>'acoes')::numeric)::bigint, round((e->>'acoes_informadas')::numeric)::bigint, coalesce((e->>'acoes_conferidas')::boolean, false),
         (e->>'lpa')::numeric, (e->>'vpa')::numeric, (e->>'roe')::numeric, (e->>'margem_liquida')::numeric, (e->>'dl_ebitda')::numeric
    from jsonb_array_elements(p_fundamentos) e
   where (e->>'dt_refer')::date <= fin.hoje()
  on conflict (cnpj, dt_refer) do update set
    versao = excluded.versao, nome = excluded.nome, demonstracao = excluded.demonstracao, receita = excluded.receita, ebit = excluded.ebit,
    lucro = excluded.lucro, lucro_controladora = excluded.lucro_controladora, pl = excluded.pl, pl_controladora = excluded.pl_controladora,
    ativo_total = excluded.ativo_total, caixa = excluded.caixa, divida_bruta = excluded.divida_bruta, da = excluded.da, ebitda = excluded.ebitda,
    divida_liquida = excluded.divida_liquida, acoes = excluded.acoes, acoes_informadas = excluded.acoes_informadas,
    acoes_conferidas = excluded.acoes_conferidas, lpa = excluded.lpa, vpa = excluded.vpa, roe = excluded.roe,
    margem_liquida = excluded.margem_liquida, dl_ebitda = excluded.dl_ebitda, coletado_em = now()
  where (mkt.fundamentos.versao, mkt.fundamentos.lucro, mkt.fundamentos.pl, mkt.fundamentos.acoes, mkt.fundamentos.acoes_conferidas)
        is distinct from (excluded.versao, excluded.lucro, excluded.pl, excluded.acoes, excluded.acoes_conferidas);
  get diagnostics nf = row_count;
  insert into mkt.coletas (fonte, serie, ok, linhas) values ('cvm_dfp', null, true, nf);
  return jsonb_build_object('ok', true, 'tickers', jsonb_array_length(p_tickers), 'fundamentos_gravados', nf);
end;
$$;
revoke all on function public.cvm_ingerir(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.cvm_ingerir(jsonb, jsonb) to service_role;

-- Watchlist agora traz os fundamentos da empresa (só ações; FII e ETF não têm DFP).
create or replace function public.watchlist_listar(p_cofre text)
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare vid uuid;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true, 'cofre', p_cofre,
    'fonte', 'B3 (COTAHIST, fechamento do pregão)',
    'fonte_fundamentos', 'CVM (demonstrações anuais, DFP)',
    'ultimo_pregao', (select max(data) from mkt.b3_cotacoes),
    'pode_editar', fin.pode(vid, 'member'),
    'itens', coalesce((select jsonb_agg(x order by x->>'ticker') from (
      select jsonb_build_object('ticker', w.ticker, 'nome', u.nome, 'bdi', u.bdi, 'data', u.data, 'fechamento', u.fechamento,
               'minima', u.minima, 'maxima', u.maxima,
               'var_dia_pct', case when a.fechamento > 0 then round((u.fechamento / a.fechamento - 1) * 100, 2) end,
               'data_anterior', a.data,
               'var_30d_pct', case when m.fechamento > 0 then round((u.fechamento / m.fechamento - 1) * 100, 2) end,
               'data_30d', m.data,
               'fundamentos', case when f.cnpj is null then null else jsonb_build_object(
                  'empresa', f.nome, 'exercicio', f.dt_refer, 'demonstracao', f.demonstracao,
                  'acoes_conferidas', f.acoes_conferidas,
                  'pl', case when f.acoes_conferidas and f.lpa > 0 and u.fechamento > 0 then round(u.fechamento / f.lpa, 2) end,
                  'lucro_negativo', coalesce(f.lucro_controladora < 0, false),
                  'pvp', case when f.acoes_conferidas and f.vpa > 0 and u.fechamento > 0 then round(u.fechamento / f.vpa, 2) end,
                  'lpa', case when f.acoes_conferidas then round(f.lpa, 4) end,
                  'vpa', case when f.acoes_conferidas then round(f.vpa, 4) end,
                  'roe_pct', round(f.roe * 100, 2), 'margem_liquida_pct', round(f.margem_liquida * 100, 2),
                  'dl_ebitda', round(f.dl_ebitda, 2)) end) x
        from fin.watchlist w
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker order by c.data desc limit 1) u on true
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker and c.data < u.data order by c.data desc limit 1) a on true
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker and c.data <= u.data - 30 order by c.data desc limit 1) m on true
        left join mkt.cvm_tickers t on t.ticker = w.ticker
        left join lateral (select * from mkt.fundamentos fu where fu.cnpj = t.cnpj order by fu.dt_refer desc limit 1) f on true
       where w.vault_id = vid) s), '[]'::jsonb));
end;
$$;
