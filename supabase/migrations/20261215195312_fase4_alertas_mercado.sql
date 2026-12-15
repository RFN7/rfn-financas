-- Fase 4.7: alertas de mercado determinísticos, no mesmo e-mail das 8h (avisos).
-- Regras fixas por cofre, sobre dados já coletados (B3, Tesouro Direto, Banco Central). Nada de IA, nada de recomendação:
-- o texto só descreve o fato e a regra. Variação do dia: no máximo 1 vez por pregão. Preço-alvo e taxa do Tesouro:
-- disparam 1 vez e se desligam (o dono reativa). Selic: 1 vez por mudança, só mudanças depois de criar a regra.
-- Quem registra o disparo é avisos_pendentes (Edge Function `avisos`, depois que o e-mail sai).

alter table fin.avisos_config add column mercado boolean not null default true;

create table fin.alertas (
  id           uuid primary key default gen_random_uuid(),
  vault_id     uuid not null references public.vaults(id) on delete cascade,
  tipo         text not null check (tipo in ('queda_dia','alta_dia','preco_abaixo','preco_acima','tesouro_taxa_acima','tesouro_taxa_abaixo','selic_mudou')),
  ticker       text check (ticker ~ '^[A-Z0-9]{4,12}$'),
  tesouro_tipo text check (tesouro_tipo ~ '^Tesouro .{1,60}$'),
  tesouro_venc date,
  valor        numeric(14,4),
  ativo        boolean not null default true,
  disparado_em date,
  criado_em    timestamptz not null default now(),
  criado_por   uuid default auth.uid(),
  constraint alertas_ok check (case
    when tipo in ('queda_dia','alta_dia') then ticker is not null and tesouro_tipo is null and tesouro_venc is null and valor > 0 and valor <= 50
    when tipo in ('preco_abaixo','preco_acima') then ticker is not null and tesouro_tipo is null and tesouro_venc is null and valor > 0 and valor < 1000000
    when tipo in ('tesouro_taxa_acima','tesouro_taxa_abaixo') then ticker is null and tesouro_tipo is not null and tesouro_venc is not null and valor > 0 and valor < 50
    else ticker is null and tesouro_tipo is null and tesouro_venc is null and valor is null end)
);
create index alertas_vault on fin.alertas (vault_id);

create table fin.alertas_disparos (
  id           bigint generated always as identity primary key,
  alerta_id    uuid not null references fin.alertas(id) on delete cascade,
  vault_id     uuid not null references public.vaults(id) on delete cascade,
  ref          text not null,
  texto        text not null,
  disparado_em timestamptz not null default now(),
  unique (alerta_id, ref)
);

alter table fin.alertas enable row level security;
alter table fin.alertas_disparos enable row level security;
create policy alertas_ler on fin.alertas for select to authenticated using (fin.pode(vault_id));
create policy alertas_gravar on fin.alertas for all to authenticated
  using (fin.pode(vault_id, 'member')) with check (fin.pode(vault_id, 'member'));
create policy alertas_disp_ler on fin.alertas_disparos for select to authenticated using (fin.pode(vault_id));
-- alertas_disparos só é gravado por avisos_pendentes (service role).
grant select, insert, update, delete on fin.alertas to authenticated;
grant select on fin.alertas_disparos to authenticated;
revoke all on fin.alertas, fin.alertas_disparos from anon;

-- 1234.5 → '1.234,50' (o lc_numeric do banco é en_US; o e-mail é em português).
create or replace function fin.num_br(v numeric, casas int default 2)
returns text language sql immutable set search_path = pg_catalog as $$
  select translate(to_char(round(v, casas), 'FM999,999,999,990' || case when casas > 0 then '.' || repeat('0', casas) else '' end), ',.', '.,')
$$;

-- Avalia as regras dos cofres pedidos com o dado mais recente (security invoker: o painel só enxerga os seus cofres).
-- ref = data do dado que disparou (pregão, dia do Tesouro, início da nova Selic). Dado velho não dispara.
create or replace function fin.alertas_avaliar(p_vaults uuid[])
returns table (alerta_id uuid, vault_id uuid, ref text, atendido boolean, texto text, data_dado date)
language sql stable security invoker set search_path = public, pg_temp as $$
  with al as (select * from fin.alertas a where a.vault_id = any(p_vaults)),
  b3 as (
    select a.id, a.vault_id, a.tipo, a.ticker, a.valor, u.data, u.fechamento,
           case when p.fechamento > 0 then round((u.fechamento / p.fechamento - 1) * 100, 2) end var
      from al a
      join lateral (select c.data, c.fechamento from mkt.b3_cotacoes c
                     where c.ticker = a.ticker and c.data >= fin.hoje() - 5 order by c.data desc limit 1) u on true
      left join lateral (select c.fechamento from mkt.b3_cotacoes c
                          where c.ticker = a.ticker and c.data < u.data order by c.data desc limit 1) p on true
     where a.tipo in ('queda_dia','alta_dia','preco_abaixo','preco_acima')
  ),
  tes as (
    select a.id, a.vault_id, a.tipo, a.tesouro_tipo, a.tesouro_venc, a.valor, t.data, coalesce(t.taxa_compra, t.taxa_venda) taxa,
           case when a.tesouro_tipo ~* 'IPCA|Renda\+|Educa\+' then 'IPCA + ' when a.tesouro_tipo ~* 'Selic' then 'Selic + '
                when a.tesouro_tipo ~* 'IGPM' then 'IGP-M + ' else '' end idx
      from al a
      join lateral (select x.data, x.taxa_compra, x.taxa_venda from mkt.tesouro x
                     where x.tipo = a.tesouro_tipo and x.vencimento = a.tesouro_venc and x.data >= fin.hoje() - 7
                     order by x.data desc limit 1) t on true
     where a.tipo in ('tesouro_taxa_acima','tesouro_taxa_abaixo')
  ),
  selic as (
    select s.data, s.valor, s.ant from (
      select o.data, o.valor, lag(o.valor) over (order by o.data) ant
        from mkt.observacoes o where o.serie = 'selic_meta' and o.data <= fin.hoje()) s
     where s.ant is not null and s.ant <> s.valor order by s.data desc limit 1
  )
  select b.id, b.vault_id, b.data::text,
         coalesce(case b.tipo when 'queda_dia' then b.var <= -b.valor when 'alta_dia' then b.var >= b.valor
                              when 'preco_abaixo' then b.fechamento <= b.valor else b.fechamento >= b.valor end, false),
         b.ticker || case when b.var is null then ' fechou a R$ ' || fin.num_br(b.fechamento) || ' no pregão de ' || to_char(b.data, 'DD/MM')
                          when b.var < 0 then ' caiu ' || fin.num_br(abs(b.var)) || '% no pregão de ' || to_char(b.data, 'DD/MM') || ' (fechou a R$ ' || fin.num_br(b.fechamento) || ')'
                          when b.var > 0 then ' subiu ' || fin.num_br(b.var) || '% no pregão de ' || to_char(b.data, 'DD/MM') || ' (fechou a R$ ' || fin.num_br(b.fechamento) || ')'
                          else ' ficou estável no pregão de ' || to_char(b.data, 'DD/MM') || ' (fechou a R$ ' || fin.num_br(b.fechamento) || ')' end ||
         case b.tipo when 'queda_dia' then '. Sua regra: queda de ' || fin.num_br(b.valor) || '% ou mais no dia.'
                     when 'alta_dia' then '. Sua regra: alta de ' || fin.num_br(b.valor) || '% ou mais no dia.'
                     when 'preco_abaixo' then '. Sua regra: fechar a R$ ' || fin.num_br(b.valor) || ' ou menos.'
                     else '. Sua regra: fechar a R$ ' || fin.num_br(b.valor) || ' ou mais.' end,
         b.data
    from b3 b
  union all
  select t.id, t.vault_id, t.data::text,
         coalesce(case t.tipo when 'tesouro_taxa_acima' then t.taxa >= t.valor else t.taxa <= t.valor end, false),
         t.tesouro_tipo || ' ' || extract(year from t.tesouro_venc) || ' está em ' || t.idx || fin.num_br(t.taxa) || '% ao ano (' ||
           to_char(t.data, 'DD/MM') || '). Sua regra: ' || t.idx || fin.num_br(t.valor) || '% ' ||
           case when t.tipo = 'tesouro_taxa_acima' then 'ou mais.' else 'ou menos.' end,
         t.data
    from tes t
  union all
  select a.id, a.vault_id, s.data::text,
         s.data >= (a.criado_em at time zone 'America/Sao_Paulo')::date and s.data >= fin.hoje() - 10,
         'A Selic mudou de ' || fin.num_br(s.ant) || '% para ' || fin.num_br(s.valor) || '% ao ano (vale desde ' || to_char(s.data, 'DD/MM/YYYY') || ').',
         s.data
    from al a cross join selic s
   where a.tipo = 'selic_mudou'
$$;

revoke all on function fin.num_br(numeric, int) from public, anon;
grant execute on function fin.num_br(numeric, int) to authenticated, service_role;
revoke all on function fin.alertas_avaliar(uuid[]) from public, anon;
grant execute on function fin.alertas_avaliar(uuid[]) to authenticated, service_role;

-- Tela: regras do cofre, com o estado de agora e o último disparo.
create or replace function public.alertas_listar(p_cofre text)
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare vid uuid; c fin.avisos_config;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid) then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  select * into c from fin.avisos_config where vault_id = vid;
  return jsonb_build_object('ok', true, 'cofre', p_cofre, 'pode_editar', fin.pode(vid, 'member'), 'max', 30,
    'email_ligado', coalesce(c.ligado and c.mercado, false),
    'itens', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', a.id, 'tipo', a.tipo, 'ticker', a.ticker, 'tesouro_tipo', a.tesouro_tipo, 'tesouro_venc', a.tesouro_venc,
        'valor', a.valor, 'ativo', a.ativo, 'disparado_em', a.disparado_em,
        'agora', case when v.alerta_id is not null then jsonb_build_object('atendido', v.atendido, 'texto', v.texto, 'data', v.data_dado) end,
        'ultimo_disparo', (select jsonb_build_object('em', d.disparado_em, 'texto', d.texto) from fin.alertas_disparos d
                            where d.alerta_id = a.id order by d.disparado_em desc limit 1)))
        order by a.criado_em)
      from fin.alertas a left join fin.alertas_avaliar(array[vid]) v on v.alerta_id = a.id
     where a.vault_id = vid), '[]'::jsonb));
end;
$$;

-- Cria ou altera uma regra. Confere que o código existe na B3 / o título existe no Tesouro. Reativar limpa o disparo.
create or replace function public.alerta_salvar(p_cofre text, p_alerta jsonb)
returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare vid uuid; aid uuid := nullif(p_alerta->>'id', '')::uuid; t text := p_alerta->>'tipo';
        tk text := upper(nullif(trim(p_alerta->>'ticker'), '')); tt text := nullif(p_alerta->>'tesouro_tipo', '');
        tv date := nullif(p_alerta->>'tesouro_venc', '')::date; v numeric := nullif(p_alerta->>'valor', '')::numeric;
        at boolean := coalesce((p_alerta->>'ativo')::boolean, true);
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid, 'member') then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  if t in ('queda_dia','alta_dia','preco_abaixo','preco_acima') then
    tt := null; tv := null;
    if tk is null or not exists (select 1 from mkt.b3_cotacoes where ticker = tk and data >= fin.hoje() - 30) then
      raise exception 'codigo nao encontrado na B3' using errcode = '22023'; end if;
  elsif t in ('tesouro_taxa_acima','tesouro_taxa_abaixo') then
    tk := null;
    if not exists (select 1 from mkt.tesouro where tipo = tt and vencimento = tv and data >= fin.hoje() - 30) then
      raise exception 'titulo nao encontrado no Tesouro' using errcode = '22023'; end if;
  elsif t = 'selic_mudou' then tk := null; tt := null; tv := null; v := null;
  else raise exception 'tipo de alerta invalido' using errcode = '22023';
  end if;
  if aid is null then
    if (select count(*) from fin.alertas where vault_id = vid) >= 30 then raise exception 'limite de 30 alertas' using errcode = '22023'; end if;
    insert into fin.alertas (vault_id, tipo, ticker, tesouro_tipo, tesouro_venc, valor, ativo)
    values (vid, t, tk, tt, tv, v, at) returning id into aid;
  else
    update fin.alertas set tipo = t, ticker = tk, tesouro_tipo = tt, tesouro_venc = tv, valor = v, ativo = at,
           disparado_em = case when at then null else disparado_em end
     where id = aid and vault_id = vid;
    if not found then raise exception 'alerta nao encontrado' using errcode = '22023'; end if;
  end if;
  return jsonb_build_object('ok', true, 'id', aid);
exception when check_violation then
  raise exception 'valor invalido para este alerta' using errcode = '22023';
end;
$$;

create or replace function public.alerta_remover(p_alerta uuid)
returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  delete from fin.alertas a where a.id = p_alerta and fin.pode(a.vault_id, 'member');
  if not found then raise exception 'sem acesso a este alerta' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.alertas_listar(text) from public, anon;
revoke all on function public.alerta_salvar(text, jsonb) from public, anon;
revoke all on function public.alerta_remover(uuid) from public, anon;
grant execute on function public.alertas_listar(text) to authenticated;
grant execute on function public.alerta_salvar(text, jsonb) to authenticated;
grant execute on function public.alerta_remover(uuid) to authenticated;

-- Avisos: nova opção "mercado".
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
    'contas', coalesce(c.contas_fixas, true), 'metas', coalesce(c.metas, true), 'mercado', coalesce(c.mercado, true),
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
  insert into fin.avisos_config (vault_id, ligado, dias_antes, contas_fixas, metas, mercado)
  values (vid, coalesce((p_cfg->>'ligado')::boolean, false), d,
          coalesce((p_cfg->>'contas')::boolean, true), coalesce((p_cfg->>'metas')::boolean, true), coalesce((p_cfg->>'mercado')::boolean, true))
  on conflict (vault_id) do update
    set ligado = excluded.ligado, dias_antes = excluded.dias_antes, contas_fixas = excluded.contas_fixas,
        metas = excluded.metas, mercado = excluded.mercado, atualizado_em = now();
  return public.avisos_config_ler(p_cofre);
end;
$$;

-- Lista do dia: o que já existia (contas e metas, sem mudança) + alertas de mercado atendidos e ainda não enviados.
create or replace function public.avisos_pendentes(p_user uuid, p_registrar boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare hoje date := fin.hoje(); itens jsonb := '[]'; r record; vids uuid[];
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
  end if;
  return jsonb_build_object('ok', true, 'data', hoje, 'itens', itens);
end;
$$;
revoke all on function public.avisos_pendentes(uuid, boolean) from public, anon, authenticated;
grant execute on function public.avisos_pendentes(uuid, boolean) to service_role;
