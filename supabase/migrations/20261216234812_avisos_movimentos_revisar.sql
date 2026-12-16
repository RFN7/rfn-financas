-- 16/12/2026: o e-mail das 8h passa a trazer o resumo das movimentações de ontem e os lançamentos a revisar
-- (saídas "Outros" de R$ 100 ou mais e possíveis duplicatas ainda não conferidas no painel). Só leitura do ledger.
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
  -- 16/12/2026: resumo das movimentações de ontem e lançamentos a revisar (repetem todo dia; não registram nada).
  for r in
    select v.slug,
           count(*) filter (where coalesce(e->>'type','out') = 'out') n_out,
           coalesce(sum((e->>'amount')::numeric) filter (where coalesce(e->>'type','out') = 'out'), 0) v_out,
           count(*) filter (where e->>'type' = 'in') n_in,
           coalesce(sum((e->>'amount')::numeric) filter (where e->>'type' = 'in'), 0) v_in
      from fin.avisos_config c
      join public.vaults v on v.id = c.vault_id
      join public.household_members m on m.household_id = v.household_id and m.user_id = p_user
      join public.ledger l on l.id = v.ledger_row_id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(l.data->'entries') = 'array' then l.data->'entries' else '[]' end) e
     where c.ligado and e->>'date' = to_char(hoje - 1, 'YYYY-MM-DD') and (e->>'amount') ~ '^\d+(\.\d+)?$'
     group by v.slug order by v.slug
  loop
    itens := itens || jsonb_build_object('cofre', r.slug, 'tipo', 'movimentos', 'texto',
      'Ontem (' || to_char(hoje - 1, 'DD/MM') || '): ' ||
      r.n_out || case when r.n_out = 1 then ' saída' else ' saídas' end || ' (R$ ' || translate(to_char(r.v_out, 'FM999,999,990.00'), ',.', '.,') || ') e ' ||
      r.n_in || case when r.n_in = 1 then ' entrada' else ' entradas' end || ' (R$ ' || translate(to_char(r.v_in, 'FM999,999,990.00'), ',.', '.,') || ').');
  end loop;

  for r in
    select v.slug, count(*) n, sum((e->>'amount')::numeric) tot,
           count(*) filter (where e->'dupSusp' = 'true'::jsonb) n_dup
      from fin.avisos_config c
      join public.vaults v on v.id = c.vault_id
      join public.household_members m on m.household_id = v.household_id and m.user_id = p_user
      join public.ledger l on l.id = v.ledger_row_id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(l.data->'entries') = 'array' then l.data->'entries' else '[]' end) e
     where c.ligado
       and e->>'date' ~ '^\d{4}-\d{2}-\d{2}$' and (e->>'amount') ~ '^\d+(\.\d+)?$'
       and (e->>'date')::date >= (date_trunc('month', hoje) - interval '1 month')::date
       and coalesce(e->'rev', 'false'::jsonb) <> 'true'::jsonb
       and (e->'dupSusp' = 'true'::jsonb
            or (coalesce(e->>'type', 'out') = 'out' and coalesce(nullif(e->>'cat', ''), 'Outros') = 'Outros' and (e->>'amount')::numeric >= 100))
     group by v.slug order by v.slug
  loop
    itens := itens || jsonb_build_object('cofre', r.slug, 'tipo', 'revisar', 'texto',
      r.n || case when r.n = 1 then ' lançamento a revisar' else ' lançamentos a revisar' end ||
      ' (R$ ' || translate(to_char(r.tot, 'FM999,999,990.00'), ',.', '.,') || ')' ||
      case when r.n_dup > 0 then ', ' || r.n_dup || ' com possível duplicata' else '' end ||
      '. Abra o painel › Pix a revisar.');
  end loop;

  return jsonb_build_object('ok', true, 'data', hoje, 'itens', itens);
end;
$function$;
