-- Fase 3.5: avisos de vencimento por e-mail (ADR 0003).
-- Configuração: o painel chama avisos_config_ler / avisos_config_salvar com a sessão do usuário (security invoker).
-- Lista do dia: avisos_pendentes só é executada pela Edge Function `avisos` (service_role);
-- ela nunca paga, marca ou altera lançamento: só lê e registra o que já foi avisado.

create or replace function public.avisos_config_ler(p_cofre text)
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare vid uuid; c fin.avisos_config;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid) then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  select * into c from fin.avisos_config where vault_id = vid;
  return jsonb_build_object(
    'ligado', coalesce(c.ligado, false), 'dias_antes', coalesce(c.dias_antes, 3),
    'contas', coalesce(c.contas_fixas, true), 'metas', coalesce(c.metas, true),
    'pode_editar', fin.pode(vid, 'owner'));
end;
$$;

create or replace function public.avisos_config_salvar(p_cofre text, p_cfg jsonb)
returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare vid uuid; d int := coalesce((p_cfg->>'dias_antes')::int, 3);
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid, 'owner') then raise exception 'so o dono do cofre configura os avisos' using errcode = '42501'; end if;
  if d < 0 or d > 15 then raise exception 'dias_antes deve ficar entre 0 e 15' using errcode = '22023'; end if;
  insert into fin.avisos_config (vault_id, ligado, dias_antes, contas_fixas, metas)
  values (vid, coalesce((p_cfg->>'ligado')::boolean, false), d,
          coalesce((p_cfg->>'contas')::boolean, true), coalesce((p_cfg->>'metas')::boolean, true))
  on conflict (vault_id) do update
    set ligado = excluded.ligado, dias_antes = excluded.dias_antes, contas_fixas = excluded.contas_fixas,
        metas = excluded.metas, atualizado_em = now();
  return public.avisos_config_ler(p_cofre);
end;
$$;

-- O que avisar hoje para os cofres de p_user com avisos ligados.
--  * conta do mês (bills, fixa ou não): vence de hoje até hoje + dias_antes e não está paga no mês dela;
--    dia 31 em mês de 30 dias vira o último dia do mês; perto da virada já olha o mês seguinte.
--  * meta por categoria: gasto do mês chegou a aviso_pct % do limite.
--  Cada item sai uma vez por mês. p_registrar = false só mostra (prévia), sem registrar.
create or replace function public.avisos_pendentes(p_user uuid, p_registrar boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare hoje date := fin.hoje(); itens jsonb := '[]'; r record;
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
  return jsonb_build_object('ok', true, 'data', hoje, 'itens', itens);
end;
$$;

revoke all on function public.avisos_config_ler(text) from public, anon;
revoke all on function public.avisos_config_salvar(text, jsonb) from public, anon;
grant execute on function public.avisos_config_ler(text) to authenticated;
grant execute on function public.avisos_config_salvar(text, jsonb) to authenticated;
revoke all on function public.avisos_pendentes(uuid, boolean) from public, anon, authenticated;
grant execute on function public.avisos_pendentes(uuid, boolean) to service_role;
