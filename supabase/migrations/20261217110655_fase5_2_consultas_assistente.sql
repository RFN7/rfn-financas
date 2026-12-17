-- Fase 5.2: consultas somente leitura que o assistente usa como ferramentas.
-- Mesmas contas do painel (painel.html): ganho = lançamentos type "in"; gasto = todo o resto do mês;
-- transferências entre contas (data.transfers) aparecem à parte e não somam. Security invoker: só membro do cofre lê.

create or replace function public.resumo_mes(p_cofre text, p_mes text default null)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
declare
  vid uuid; lid text; mes text := coalesce(nullif(p_mes, ''), to_char(fin.hoje(), 'YYYY-MM'));
  ini date; fim date; r jsonb;
begin
  if mes !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'mes invalido (use AAAA-MM)' using errcode = '22023'; end if;
  select id, ledger_row_id into vid, lid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  ini := (mes || '-01')::date; fim := (ini + interval '1 month')::date;

  with m as (
    select * from fin.v_lancamentos where vault_id = vid and data >= ini and data < fim
  ), cat as (
    select categoria, sum(valor) valor, count(*) n from m where tipo <> 'in' group by categoria
  ), metas as (
    select mc.categoria, mc.limite from fin.metas_categoria mc where mc.vault_id = vid and mc.ativa
  ), hist as (   -- gasto dos 3 meses anteriores, como no Comparativo do painel
    select to_char(data, 'YYYY-MM') k, sum(valor) v from fin.v_lancamentos
     where vault_id = vid and tipo <> 'in' and data >= (ini - interval '3 months')::date and data < ini group by 1
  ), tr as (
    select count(*) n, coalesce(sum((t->>'amount')::numeric), 0) v
      from public.ledger l, jsonb_array_elements(coalesce(l.data->'transfers', '[]'::jsonb)) t
     where l.id = lid and (t->>'date') ~ '^\d{4}-\d{2}-\d{2}$' and (t->>'amount') ~ '^-?\d+(\.\d+)?$'
       and (t->>'date')::date >= ini and (t->>'date')::date < fim
  )
  select jsonb_build_object(
    'ok', true, 'cofre', p_cofre, 'mes', mes,
    'fonte', 'Lançamentos do cofre (mesma conta das telas do painel)', 'data', fin.hoje(),
    'ganhos_brl', coalesce((select sum(valor) from m where tipo = 'in'), 0),
    'gastos_brl', coalesce((select sum(valor) from m where tipo <> 'in'), 0),
    'saldo_brl', coalesce((select sum(case when tipo = 'in' then valor else -valor end) from m), 0),
    'n_entradas', (select count(*) from m where tipo = 'in'),
    'n_saidas', (select count(*) from m where tipo <> 'in'),
    'gastos_media_3m_brl', (select round(sum(v) / 3, 2) from hist having count(*) = 3),
    'meses_na_media', (select count(*) from hist),
    'transferencias', (select jsonb_build_object('n', n, 'total_brl', v, 'obs', 'entre contas do próprio dono; não somam em ganho nem gasto') from tr),
    'por_categoria', coalesce((select jsonb_agg(jsonb_build_object(
        'categoria', c.categoria, 'gasto_brl', c.valor, 'n', c.n,
        'pct_do_total', case when t.tot > 0 then round(c.valor / t.tot * 100, 1) end,
        'meta_brl', mt.limite,
        'pct_da_meta', case when mt.limite > 0 then round(c.valor / mt.limite * 100, 1) end)
        order by c.valor desc)
       from cat c cross join (select sum(valor) tot from cat) t left join metas mt on mt.categoria = c.categoria), '[]'::jsonb),
    'metas_sem_gasto', coalesce((select jsonb_agg(jsonb_build_object('categoria', mt.categoria, 'meta_brl', mt.limite))
       from metas mt where not exists (select 1 from cat c where c.categoria = mt.categoria)), '[]'::jsonb),
    'maiores_gastos', coalesce((select jsonb_agg(x) from (
        select jsonb_build_object('data', data, 'descricao', descricao, 'categoria', categoria, 'valor_brl', valor) x
          from m where tipo <> 'in' order by valor desc, data desc limit 10) s), '[]'::jsonb)
  ) into r;
  return r;
end;
$function$;

create or replace function public.contas_mes(p_cofre text, p_mes text default null)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
declare
  vid uuid; lid text; mes text := coalesce(nullif(p_mes, ''), to_char(fin.hoje(), 'YYYY-MM')); d jsonb;
begin
  if mes !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'mes invalido (use AAAA-MM)' using errcode = '22023'; end if;
  select id, ledger_row_id into vid, lid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  select l.data into d from public.ledger l where l.id = lid;
  return (
    with b as (
      select x->>'id' id, x->>'name' nome,
             case when (x->>'amount') ~ '^-?\d+(\.\d+)?$' then (x->>'amount')::numeric else 0 end valor,
             case when (x->>'dueDay') ~ '^\d{1,2}$' then (x->>'dueDay')::int end dia,
             coalesce((x->>'fixed')::boolean, false) fixa,
             coalesce(d->'billsPaid'->mes, '[]'::jsonb) ? (x->>'id') paga
        from jsonb_array_elements(case when jsonb_typeof(d->'bills') = 'array' then d->'bills' else '[]'::jsonb end) x
    )
    select jsonb_build_object(
      'ok', true, 'cofre', p_cofre, 'mes', mes, 'hoje', fin.hoje(),
      'fonte', 'Contas do mês cadastradas no cofre (tela Contas do mês)',
      'total_brl', coalesce(sum(valor), 0),
      'pago_brl', coalesce(sum(valor) filter (where paga), 0),
      'falta_brl', coalesce(sum(valor) filter (where not paga), 0),
      'n_faltam', count(*) filter (where not paga),
      'contas', coalesce(jsonb_agg(jsonb_build_object('nome', nome, 'valor_brl', valor, 'dia_vencimento', dia, 'fixa', fixa, 'paga', paga)
                  order by paga, dia nulls last, nome), '[]'::jsonb))
    from b);
end;
$function$;

create or replace function public.caixinhas_resumo(p_cofre text)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
declare vid uuid; lid text; d jsonb;
begin
  select id, ledger_row_id into vid, lid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  select l.data into d from public.ledger l where l.id = lid;
  return (
    with b as (
      select x->>'name' nome,
             case when (x->>'saved') ~ '^-?\d+(\.\d+)?$' then (x->>'saved')::numeric else 0 end guardado,
             case when (x->>'target') ~ '^\d+(\.\d+)?$' then (x->>'target')::numeric end meta
        from jsonb_array_elements(case when jsonb_typeof(d->'boxes') = 'array' then d->'boxes' else '[]'::jsonb end) x
    )
    select jsonb_build_object(
      'ok', true, 'cofre', p_cofre, 'data', fin.hoje(), 'fonte', 'Caixinhas do cofre (tela Caixinhas)',
      'guardado_brl', coalesce(sum(guardado), 0), 'metas_brl', coalesce(sum(meta), 0),
      'caixinhas', coalesce(jsonb_agg(jsonb_build_object('nome', nome, 'guardado_brl', guardado, 'meta_brl', meta,
                     'pct', case when meta > 0 then round(guardado / meta * 100, 1) end) order by guardado desc), '[]'::jsonb))
    from b);
end;
$function$;

revoke all on function public.resumo_mes(text, text), public.contas_mes(text, text), public.caixinhas_resumo(text) from public, anon;
grant execute on function public.resumo_mes(text, text), public.contas_mes(text, text), public.caixinhas_resumo(text) to authenticated, service_role;
