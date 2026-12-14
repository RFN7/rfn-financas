-- Fase 4.5: cotações de ações, FIIs e ETFs da B3 e a watchlist de cada cofre.
-- Fonte: arquivo oficial diário COTAHIST da B3 (fechamento do pregão; sem token). Quem baixa é o GitHub Actions
-- (scripts/b3_coleta.py), que envia para a edge function mktingest (fonte "b3", mesmo token mktingest:*).
-- Só mercado à vista em lote padrão (BDI 02 ações, 12 FIIs, 14 ETFs/fundos de índice).

create table mkt.b3_cotacoes (
  ticker      text not null check (ticker ~ '^[A-Z0-9]{4,12}$'),
  data        date not null,
  nome        text,
  bdi         text not null check (bdi in ('02','12','14')),
  abertura    numeric(14,2),
  maxima      numeric(14,2),
  minima      numeric(14,2),
  fechamento  numeric(14,2) not null,
  negocios    integer,
  volume      numeric(20,2),
  coletado_em timestamptz not null default now(),
  primary key (ticker, data)
);
create index b3_cotacoes_data_idx on mkt.b3_cotacoes (data);
alter table mkt.b3_cotacoes enable row level security;
create policy b3_ler on mkt.b3_cotacoes for select to authenticated using (true);
grant select on mkt.b3_cotacoes to authenticated;
revoke all on mkt.b3_cotacoes from anon;

create or replace function public.b3_ingerir(p_linhas jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; total integer;
begin
  if jsonb_typeof(p_linhas) <> 'array' then raise exception 'p_linhas precisa ser uma lista' using errcode = '22023'; end if;
  total := jsonb_array_length(p_linhas);
  if total > 20000 then raise exception 'lote grande demais (%)', total using errcode = '22023'; end if;
  insert into mkt.b3_cotacoes (ticker, data, nome, bdi, abertura, maxima, minima, fechamento, negocios, volume)
  select e->>'ticker', (e->>'data')::date, left(e->>'nome', 40), e->>'bdi',
         nullif(e->>'abertura','')::numeric, nullif(e->>'maxima','')::numeric, nullif(e->>'minima','')::numeric,
         (e->>'fechamento')::numeric, nullif(e->>'negocios','')::integer, nullif(e->>'volume','')::numeric
    from jsonb_array_elements(p_linhas) e
   where (e->>'data')::date between date '2000-01-01' and fin.hoje()
  on conflict (ticker, data) do update
    set nome = excluded.nome, bdi = excluded.bdi, abertura = excluded.abertura, maxima = excluded.maxima, minima = excluded.minima,
        fechamento = excluded.fechamento, negocios = excluded.negocios, volume = excluded.volume, coletado_em = now()
    where (mkt.b3_cotacoes.fechamento, mkt.b3_cotacoes.negocios, mkt.b3_cotacoes.volume)
          is distinct from (excluded.fechamento, excluded.negocios, excluded.volume);
  get diagnostics n = row_count;
  insert into mkt.coletas (fonte, serie, ok, linhas) values ('b3_cotahist', null, true, n);
  return jsonb_build_object('ok', true, 'recebidas', total, 'gravadas', n);
end;
$$;
revoke all on function public.b3_ingerir(jsonb) from public, anon, authenticated;
grant execute on function public.b3_ingerir(jsonb) to service_role;

-- Watchlist: ativos que o cofre quer acompanhar (só acompanhar; o app nunca compra nem vende).
create table fin.watchlist (
  id        uuid primary key default gen_random_uuid(),
  vault_id  uuid not null references public.vaults(id) on delete cascade,
  ticker    text not null check (ticker ~ '^[A-Z0-9]{4,12}$'),
  criado_em timestamptz not null default now(),
  criado_por uuid default auth.uid(),
  unique (vault_id, ticker)
);
alter table fin.watchlist enable row level security;
create policy watchlist_ler on fin.watchlist for select to authenticated using (fin.pode(vault_id));
create policy watchlist_gravar on fin.watchlist for all to authenticated
  using (fin.pode(vault_id, 'member')) with check (fin.pode(vault_id, 'member'));
grant select, insert, delete on fin.watchlist to authenticated;
revoke all on fin.watchlist from anon;

-- Lista com o último fechamento, variação sobre o pregão anterior e sobre ~30 dias antes.
create or replace function public.watchlist_listar(p_cofre text)
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare vid uuid;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true, 'cofre', p_cofre,
    'fonte', 'B3 (COTAHIST, fechamento do pregão)',
    'ultimo_pregao', (select max(data) from mkt.b3_cotacoes),
    'pode_editar', fin.pode(vid, 'member'),
    'itens', coalesce((select jsonb_agg(x order by x->>'ticker') from (
      select jsonb_build_object('ticker', w.ticker, 'nome', u.nome, 'bdi', u.bdi, 'data', u.data, 'fechamento', u.fechamento,
               'minima', u.minima, 'maxima', u.maxima,
               'var_dia_pct', case when a.fechamento > 0 then round((u.fechamento / a.fechamento - 1) * 100, 2) end,
               'data_anterior', a.data,
               'var_30d_pct', case when m.fechamento > 0 then round((u.fechamento / m.fechamento - 1) * 100, 2) end,
               'data_30d', m.data) x
        from fin.watchlist w
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker order by c.data desc limit 1) u on true
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker and c.data < u.data order by c.data desc limit 1) a on true
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker and c.data <= u.data - 30 order by c.data desc limit 1) m on true
       where w.vault_id = vid) s), '[]'::jsonb));
end;
$$;

create or replace function public.watchlist_adicionar(p_cofre text, p_ticker text)
returns boolean
language plpgsql security invoker set search_path = public, pg_temp as $$
declare vid uuid; t text := upper(btrim(p_ticker));
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid, 'member') then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  if not exists (select 1 from mkt.b3_cotacoes c where c.ticker = t) then
    raise exception 'codigo nao encontrado na B3' using errcode = '22023';
  end if;
  if (select count(*) from fin.watchlist where vault_id = vid) >= 50 then
    raise exception 'limite de 50 ativos na watchlist' using errcode = '22023';
  end if;
  insert into fin.watchlist (vault_id, ticker) values (vid, t) on conflict (vault_id, ticker) do nothing;
  return true;
end;
$$;

create or replace function public.watchlist_remover(p_cofre text, p_ticker text)
returns boolean
language plpgsql security invoker set search_path = public, pg_temp as $$
declare vid uuid;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid, 'member') then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  delete from fin.watchlist where vault_id = vid and ticker = upper(btrim(p_ticker));
  return true;
end;
$$;

revoke all on function public.watchlist_listar(text) from public, anon;
revoke all on function public.watchlist_adicionar(text, text) from public, anon;
revoke all on function public.watchlist_remover(text, text) from public, anon;
grant execute on function public.watchlist_listar(text) to authenticated;
grant execute on function public.watchlist_adicionar(text, text) to authenticated;
grant execute on function public.watchlist_remover(text, text) to authenticated;
