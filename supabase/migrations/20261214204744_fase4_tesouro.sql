-- Fase 4.4: preços e taxas do Tesouro Direto (fonte: Tesouro Transparente, arquivo PrecoTaxaTesouroDireto.csv).
-- O arquivo tem ~15 MB e o Postgres não consegue baixá-lo; quem baixa é o GitHub Actions (scripts/tesouro_coleta.py),
-- que manda só as linhas recentes para a edge function mktingest (token de dispositivo com escopo mktingest:*).
-- Gravação: public.tesouro_ingerir (security definer, só service_role). Leitura: public.tesouro_resumo (só authenticated).

create table mkt.tesouro (
  tipo         text not null check (tipo ~ '^Tesouro '),
  vencimento   date not null,
  data         date not null,
  taxa_compra  numeric(8,4),
  taxa_venda   numeric(8,4),
  pu_compra    numeric(14,2),
  pu_venda     numeric(14,2),
  pu_base      numeric(14,2),
  coletado_em  timestamptz not null default now(),
  primary key (tipo, vencimento, data)
);
create index tesouro_data_idx on mkt.tesouro (data);
alter table mkt.tesouro enable row level security;
create policy tesouro_ler on mkt.tesouro for select to authenticated using (true);
grant select on mkt.tesouro to authenticated;
revoke all on mkt.tesouro from anon;

-- p_linhas: [{"tipo","vencimento":"AAAA-MM-DD","data":"AAAA-MM-DD","taxa_compra","taxa_venda","pu_compra","pu_venda","pu_base"}]
create or replace function public.tesouro_ingerir(p_linhas jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; total integer;
begin
  if jsonb_typeof(p_linhas) <> 'array' then raise exception 'p_linhas precisa ser uma lista' using errcode = '22023'; end if;
  total := jsonb_array_length(p_linhas);
  if total > 20000 then raise exception 'lote grande demais (%)', total using errcode = '22023'; end if;
  insert into mkt.tesouro (tipo, vencimento, data, taxa_compra, taxa_venda, pu_compra, pu_venda, pu_base)
  select e->>'tipo', (e->>'vencimento')::date, (e->>'data')::date,
         nullif(e->>'taxa_compra','')::numeric, nullif(e->>'taxa_venda','')::numeric,
         nullif(e->>'pu_compra','')::numeric, nullif(e->>'pu_venda','')::numeric, nullif(e->>'pu_base','')::numeric
    from jsonb_array_elements(p_linhas) e
   where (e->>'data')::date between date '2002-01-01' and fin.hoje()
  on conflict (tipo, vencimento, data) do update
    set taxa_compra = excluded.taxa_compra, taxa_venda = excluded.taxa_venda, pu_compra = excluded.pu_compra,
        pu_venda = excluded.pu_venda, pu_base = excluded.pu_base, coletado_em = now()
    where (mkt.tesouro.taxa_compra, mkt.tesouro.taxa_venda, mkt.tesouro.pu_compra, mkt.tesouro.pu_venda, mkt.tesouro.pu_base)
          is distinct from (excluded.taxa_compra, excluded.taxa_venda, excluded.pu_compra, excluded.pu_venda, excluded.pu_base);
  get diagnostics n = row_count;
  insert into mkt.coletas (fonte, serie, ok, linhas) values ('tesouro_direto', null, true, n);
  return jsonb_build_object('ok', true, 'recebidas', total, 'gravadas', n);
end;
$$;
revoke all on function public.tesouro_ingerir(jsonb) from public, anon, authenticated;
grant execute on function public.tesouro_ingerir(jsonb) to service_role;

-- Títulos do último dia disponível, com a variação do preço de venda (resgate) sobre o dia anterior.
create or replace function public.tesouro_resumo()
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare ult date; ant date;
begin
  if auth.uid() is null then raise exception 'precisa estar logado' using errcode = '42501'; end if;
  select max(data) into ult from mkt.tesouro;
  if ult is null then return jsonb_build_object('ok', true, 'data', null, 'titulos', '[]'::jsonb); end if;
  select max(data) into ant from mkt.tesouro where data < ult;
  return jsonb_build_object('ok', true, 'data', ult, 'data_anterior', ant,
    'fonte', 'Tesouro Transparente (PrecoTaxaTesouroDireto)',
    'coletado_em', (select max(coletado_em) from mkt.tesouro where data = ult),
    'titulos', coalesce((select jsonb_agg(jsonb_build_object(
        'tipo', t.tipo, 'vencimento', t.vencimento, 'taxa_compra', t.taxa_compra, 'taxa_venda', t.taxa_venda,
        'pu_compra', t.pu_compra, 'pu_venda', t.pu_venda,
        'var_dia_pct', case when a.pu_venda > 0 then round((t.pu_venda / a.pu_venda - 1) * 100, 4) end)
        order by t.tipo, t.vencimento)
      from mkt.tesouro t left join mkt.tesouro a on a.tipo = t.tipo and a.vencimento = t.vencimento and a.data = ant
     where t.data = ult), '[]'::jsonb));
end;
$$;
revoke all on function public.tesouro_resumo() from public, anon;
grant execute on function public.tesouro_resumo() to authenticated;
