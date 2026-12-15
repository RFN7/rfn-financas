-- Fase 4.8: monitor das coletas automáticas (Banco Central, Tesouro, B3, CVM).
-- Uma coleta com problema aparece em Indicadores e no e-mail das 8h. Só leitura de mkt.coletas.

create or replace function fin.coletas_saude()
returns jsonb
language sql
stable
set search_path = ''
as $$
  with fontes(fonte, nome, limite_h, quando) as (values
    ('bcb_sgs',        'Juros e inflação (Banco Central)', 30,  'todo dia, 7h e 19h'),
    ('tesouro_direto', 'Tesouro Direto',                   80,  'dias úteis, 8h15 e 19h15'),
    ('b3_cotahist',    'Cotações da B3',                   80,  'dias úteis, 20h30 e 8h'),
    ('cvm_dfp',        'Balanços das empresas (CVM)',      198, 'toda segunda, 9h')
  ),
  st as (
    select f.*,
           (select max(c.feito_em) from mkt.coletas c where c.fonte = f.fonte) ultima,
           (select max(c.feito_em) from mkt.coletas c where c.fonte = f.fonte and c.ok) ultima_ok
      from fontes f
  ),
  st2 as (
    select s.*,
           (select bool_and(c.ok) from mkt.coletas c where c.fonte = s.fonte and c.feito_em = s.ultima) ultima_deu_certo,
           (select left(c.erro, 120) from mkt.coletas c where c.fonte = s.fonte and c.feito_em = s.ultima and not c.ok
             order by c.id desc limit 1) erro
      from st s
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'fonte', fonte, 'nome', nome, 'quando', quando, 'limite_h', limite_h,
           'ultima', ultima, 'ultima_ok', ultima_ok, 'erro', erro,
           'status', case when ultima_ok is null then 'nunca'
                          when not coalesce(ultima_deu_certo, true) then 'falhou'
                          when now() - ultima_ok > make_interval(hours => limite_h) then 'atrasada'
                          else 'ok' end)) order by fonte), '[]'::jsonb)
    from st2
$$;
revoke all on function fin.coletas_saude() from public, anon;
grant execute on function fin.coletas_saude() to authenticated, service_role;

-- Indicadores passa a devolver a saúde de todas as coletas ('saude'); o resto fica igual.
create or replace function public.indicadores_resumo()
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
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
  res := res || jsonb_build_object('saude', fin.coletas_saude());
  return jsonb_build_object('ok', true, 'hoje', hoje) || res;
end;
$function$;

-- E-mail das 8h: coletas com problema entram como itens 'coleta' (uma vez por dia, enquanto durar),
-- para quem tem avisos e "Alertas de mercado" ligados em algum cofre.
create or replace function public.avisos_pendentes(p_user uuid, p_registrar boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare hoje date := fin.hoje(); itens jsonb := '[]'; r record; vids uuid[]; f jsonb;
begin
  for r in
    with cofres as (
      select v.id vid, v.slug, l.data, c.dias_antes, c.contas_fixas, c.metas
        from fin.avisos_config c
        join public.vaults v on v.id = c.vault_id
        join public.household_members m on m.household_id = v.household_id and m.user_id = p_user
        join public.ledger l on l.id = v.ledger_row_id
       where c.ligado
    ),
    meses as (select date_trunc('month', hoje)::date m0 union select (date_trunc('month', hoje) + interval '1 month')::date),
    contas as (
      select cf.vid, cf.slug, 'conta_fixa'::text tipo, b->>'id' ref_id, to_char(ms.m0, 'YYYY-MM') ref_mes,
             b->>'name' nome, (b->>'amount')::numeric valor,
             make_date(extract(year from ms.m0)::int, extract(month from ms.m0)::int,
                       least((b->>'dueDay')::int, extract(day from (ms.m0 + interval '1 month - 1 day'))::int)) vence,
             null::int pct, cf.data
        from cofres cf
        cross join meses ms
        cross join lateral jsonb_array_elements(case when jsonb_typeof(cf.data->'bills') = 'array' then cf.data->'bills' else '[]' end) b
       where cf.contas_fixas
         and coalesce(b->>'id', '') <> ''
         and (b->>'dueDay') ~ '^\d{1,2}$' and (b->>'dueDay')::int between 1 and 31
         and (b->>'amount') ~ '^-?\d+(\.\d+)?$'
    ),
    contas_ok as (
      select vid, slug, tipo, ref_id, ref_mes, nome, valor, vence, pct
        from contas
       where vence between hoje and hoje + (select dias_antes from cofres where cofres.vid = contas.vid)
         and not coalesce(data->'billsPaid'->ref_mes ? ref_id, false)
    ),
    gastos as (
      select l.vault_id vid, l.categoria, sum(l.valor) total
        from fin.v_lancamentos l
       where l.tipo = 'out' and l.data >= date_trunc('month', hoje)::date and l.data <= hoje
       group by 1, 2
    ),
    metas_ok as (
      select cf.vid, cf.slug, 'meta'::text tipo, mc.categoria ref_id, to_char(hoje, 'YYYY-MM') ref_mes,
             mc.categoria nome, round(g.total, 2) valor, null::date vence,
             floor(g.total / mc.limite * 100)::int pct
        from cofres cf
        join fin.metas_categoria mc on mc.vault_id = cf.vid and mc.ativa
        join gastos g on g.vid = cf.vid and g.categoria = mc.categoria
       where cf.metas and g.total >= mc.limite * mc.aviso_pct / 100.0
    )
    select x.* from (select * from contas_ok union all select * from metas_ok) x
     where not exists (select 1 from fin.avisos_enviados e
                        where e.vault_id = x.vid and e.tipo = x.tipo and e.ref_id = x.ref_id and e.ref_mes = x.ref_mes)
     order by x.vence nulls last, x.slug, x.nome
  loop
    itens := itens || jsonb_strip_nulls(jsonb_build_object(
      'cofre', r.slug, 'tipo', case when r.tipo = 'conta_fixa' then 'conta' else r.tipo end, 'nome', r.nome,
      'valor', r.valor, 'vence', r.vence, 'dias', r.vence - hoje, 'pct', r.pct));
    if p_registrar then
      insert into fin.avisos_enviados (vault_id, tipo, ref_id, ref_mes) values (r.vid, r.tipo, r.ref_id, r.ref_mes)
      on conflict do nothing;
    end if;
  end loop;

  -- Fase 4.7: alertas de mercado dos cofres com avisos e "mercado" ligados.
  select array_agg(v.id) into vids
    from fin.avisos_config c
    join public.vaults v on v.id = c.vault_id
    join public.household_members m on m.household_id = v.household_id and m.user_id = p_user
   where c.ligado and c.mercado;
  if vids is not null then
    for r in
      select a.id, a.tipo, a.vault_id, v.slug, ev.ref, ev.texto,
             coalesce(a.ticker, case when a.tesouro_tipo is not null then a.tesouro_tipo || ' ' || extract(year from a.tesouro_venc) end, 'Selic') nome
        from fin.alertas_avaliar(vids) ev
        join fin.alertas a on a.id = ev.alerta_id
        join public.vaults v on v.id = a.vault_id
       where a.ativo and ev.atendido
         and not exists (select 1 from fin.alertas_disparos d where d.alerta_id = a.id and d.ref = ev.ref)
       order by v.slug, a.criado_em
    loop
      itens := itens || jsonb_build_object('cofre', r.slug, 'tipo', 'mercado', 'nome', r.nome, 'texto', r.texto);
      if p_registrar then
        insert into fin.alertas_disparos (alerta_id, vault_id, ref, texto) values (r.id, r.vault_id, r.ref, r.texto)
        on conflict do nothing;
        if r.tipo not in ('queda_dia','alta_dia','selic_mudou') then
          update fin.alertas set ativo = false, disparado_em = hoje where id = r.id;
        end if;
      end if;
    end loop;

    -- Fase 4.8: coletas com problema (não registra nada: repete a cada dia até a coleta voltar).
    for f in select x from jsonb_array_elements(fin.coletas_saude()) x where x->>'status' <> 'ok' loop
      itens := itens || jsonb_build_object('tipo', 'coleta', 'nome', f->>'nome', 'texto',
        f->>'nome' || ': ' ||
        case f->>'status'
          when 'nunca' then 'ainda não houve coleta com sucesso.'
          when 'falhou' then 'a última tentativa falhou em ' || to_char((f->>'ultima')::timestamptz at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI') || '.'
          else 'sem coleta desde ' || to_char((f->>'ultima_ok')::timestamptz at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI') || ' (deveria rodar ' || (f->>'quando') || ').'
        end ||
        case when f->>'status' = 'falhou' and f ? 'ultima_ok'
             then ' Última com sucesso: ' || to_char((f->>'ultima_ok')::timestamptz at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI') || '.' else '' end ||
        ' Enquanto isso, os números dessa fonte ficam parados na última data mostrada.');
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'data', hoje, 'itens', itens);
end;
$function$;
