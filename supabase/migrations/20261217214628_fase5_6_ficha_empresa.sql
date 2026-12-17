-- Fase 5.6: ficha da empresa (docs/fase5/plano.md). Só leitura, com a sessão de quem chama (security invoker):
-- reaproveita watchlist_listar (cotação, variações, múltiplos já calculados) e docs_recentes (documentos oficiais),
-- e acrescenta lucro, receita, patrimônio e dívida do último balanço anual. Só abre ativos da Watchlist do cofre.
create or replace function public.ficha_empresa(p_cofre text, p_ticker text)
returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare w jsonb; it jsonb; f record;
begin
  if p_ticker is null or p_ticker !~ '^[A-Z0-9]{4,12}$' then raise exception 'código inválido' using errcode = '22023'; end if;
  w := public.watchlist_listar(p_cofre);
  select x into it from jsonb_array_elements(w->'itens') x where x->>'ticker' = p_ticker;
  if it is null then raise exception 'ativo fora da watchlist deste cofre' using errcode = 'P0002'; end if;
  select fu.* into f
    from mkt.cvm_tickers t join lateral (select * from mkt.fundamentos x where x.cnpj = t.cnpj order by x.dt_refer desc, x.versao desc limit 1) fu on true
   where t.ticker = p_ticker limit 1;
  return jsonb_build_object('ok', true, 'cofre', p_cofre, 'ticker', p_ticker,
    'fonte_cotacao', w->'fonte', 'fonte_fundamentos', w->'fonte_fundamentos', 'ultimo_pregao', w->'ultimo_pregao',
    'ativo', it,
    'balanco', case when f.cnpj is null then null else jsonb_build_object(
       'exercicio', f.dt_refer, 'demonstracao', f.demonstracao,
       'lucro_controladora', f.lucro_controladora, 'receita', f.receita, 'patrimonio_liquido', f.pl_controladora,
       'divida_liquida', f.divida_liquida, 'ebitda', f.ebitda) end,
    'documentos', coalesce(public.docs_recentes(p_ticker, null, 5)->'documentos', '[]'::jsonb),
    'fonte_documentos', 'Documentos oficiais públicos (CVM, B3 Fundos.NET), últimos 6 meses');
end;
$$;
revoke all on function public.ficha_empresa(text, text) from public, anon;
grant execute on function public.ficha_empresa(text, text) to authenticated, service_role;
