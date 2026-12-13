-- Fase 3.4: Patrimônio e saldos (ADR 0005).
-- O painel chama estas funções pela API (rpc) com a sessão do usuário.
-- security invoker: valem o RLS de fin.* e do ledger; anon não executa.

-- Hoje no horário de Brasília
create or replace function fin.hoje() returns date
language sql stable set search_path = pg_temp as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

-- Resumo do cofre: contas com saldo, totais, dívidas restantes e a série mensal.
-- Conta com origem_auto = 'btg': saldo estimado = último saldo informado
--   + entradas − saídas do BTG automático com data DEPOIS da data do saldo informado.
create or replace function public.patrimonio_resumo(p_cofre text)
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare
  vid uuid; hoje date := fin.hoje(); c record; base record; delta numeric; sal numeric; tipo_sal text;
  contas jsonb := '[]'; avisos jsonb := '[]'; ativos numeric := 0; faturas numeric := 0; dividas numeric := 0;
  incompleto boolean := false; serie jsonb;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;

  for c in select * from fin.contas where vault_id = vid and ativa order by tipo = 'cartao', criado_em loop
    select s.valor, s.data into base from fin.saldos s where s.conta_id = c.id order by s.data desc limit 1;
    if base.data is null then
      sal := null; tipo_sal := null; incompleto := true;
      avisos := avisos || to_jsonb('Informe o saldo de ' || c.nome);
    else
      sal := base.valor; tipo_sal := 'informado';
      if c.origem_auto = 'btg' then
        select coalesce(sum(case when l.tipo = 'in' then l.valor else -l.valor end), 0) into delta
          from fin.v_lancamentos l where l.vault_id = vid and l.origem = 'btg' and l.data > base.data;
        sal := base.valor + delta; tipo_sal := 'estimado';
      end if;
      if hoje - base.data > 30 then
        avisos := avisos || to_jsonb('Saldo de ' || c.nome || ' sem atualização há ' || (hoje - base.data) || ' dias');
      end if;
      if c.tipo = 'cartao' then faturas := faturas + sal; else ativos := ativos + sal; end if;
    end if;
    contas := contas || jsonb_build_object(
      'id', c.id, 'nome', c.nome, 'tipo', c.tipo, 'banco', c.banco, 'emoji', c.emoji, 'origem_auto', c.origem_auto,
      'saldo', round(sal, 2), 'saldo_tipo', tipo_sal, 'base_data', base.data,
      'base_valor', base.valor, 'dias_desde_base', case when base.data is null then null else hoje - base.data end);
  end loop;

  -- dívidas parceladas do JSON do cofre: parcela × parcelas que faltam
  select coalesce(sum(
           case when (d->>'amount') ~ '^\d+(\.\d+)?$' and (d->>'parcelas') ~ '^\d+$'
                then (d->>'amount')::numeric * greatest((d->>'parcelas')::int
                       - case when jsonb_typeof(d->'paid') = 'array' then jsonb_array_length(d->'paid') else 0 end, 0)
                else 0 end), 0)
    into dividas
    from public.ledger l, jsonb_array_elements(coalesce(l.data->'debts', '[]'::jsonb)) d
   where l.id = (select ledger_row_id from public.vaults where id = vid);

  select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(mes, 'YYYY-MM'), 'liquido', liquido) order by mes), '[]')
    into serie
    from (select mes, liquido from fin.patrimonio_mensal where vault_id = vid order by mes desc limit 12) x;

  return jsonb_build_object(
    'ok', true, 'cofre', p_cofre, 'hoje', hoje, 'contas', contas,
    'ativos', round(ativos, 2), 'faturas', round(faturas, 2), 'dividas_restantes', round(dividas, 2),
    'liquido', round(ativos - faturas - dividas, 2), 'incompleto', incompleto, 'avisos', avisos, 'serie', serie);
end;
$$;

-- Criar (sem p_conta.id) ou editar conta.
create or replace function public.conta_salvar(p_cofre text, p_conta jsonb)
returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare vid uuid; cid uuid;
        v_nome text := btrim(p_conta->>'nome');
        v_tipo text := p_conta->>'tipo';
        v_banco text := nullif(btrim(p_conta->>'banco'), '');
        v_emoji text := nullif(p_conta->>'emoji', '');
        v_btg text := case when coalesce((p_conta->>'btg')::boolean, false) then 'btg' else null end;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid, 'member') then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  if v_btg = 'btg' and v_tipo = 'cartao' then raise exception 'cartao nao pode ser a conta do BTG automatico' using errcode = '22023'; end if;
  if nullif(p_conta->>'id', '') is not null then
    update fin.contas c set nome = v_nome, tipo = v_tipo, banco = v_banco, emoji = v_emoji, origem_auto = v_btg
     where c.id = (p_conta->>'id')::uuid and c.vault_id = vid
    returning c.id into cid;
    if cid is null then raise exception 'conta nao encontrada' using errcode = 'P0002'; end if;
  else
    insert into fin.contas (vault_id, nome, tipo, banco, emoji, origem_auto)
    values (vid, v_nome, v_tipo, v_banco, v_emoji, v_btg)
    returning id into cid;
  end if;
  return cid;
end;
$$;

-- Arquivar (some da lista e do total; o histórico de saldos fica).
create or replace function public.conta_arquivar(p_conta uuid)
returns boolean
language sql security invoker set search_path = public, pg_temp as $$
  update fin.contas set ativa = false, origem_auto = null where id = p_conta returning true;
$$;

-- Informar saldo (um por dia por conta; informar de novo no mesmo dia substitui).
create or replace function public.saldo_informar(p_conta uuid, p_valor numeric, p_data date default null)
returns boolean
language plpgsql security invoker set search_path = public, pg_temp as $$
declare d date := coalesce(p_data, fin.hoje());
begin
  if abs(p_valor) >= 1000000000 then raise exception 'valor fora do intervalo' using errcode = '22023'; end if;
  if d > fin.hoje() then raise exception 'data no futuro' using errcode = '22023'; end if;
  insert into fin.saldos (conta_id, data, valor) values (p_conta, d, round(p_valor, 2))
  on conflict (conta_id, data) do update set valor = excluded.valor, criado_em = now(), criado_por = auth.uid();
  return true;
end;
$$;

revoke all on function fin.hoje() from public, anon;
grant execute on function fin.hoje() to authenticated;
revoke all on function public.patrimonio_resumo(text) from public, anon;
revoke all on function public.conta_salvar(text, jsonb) from public, anon;
revoke all on function public.conta_arquivar(uuid) from public, anon;
revoke all on function public.saldo_informar(uuid, numeric, date) from public, anon;
grant execute on function public.patrimonio_resumo(text) to authenticated;
grant execute on function public.conta_salvar(text, jsonb) to authenticated;
grant execute on function public.conta_arquivar(uuid) to authenticated;
grant execute on function public.saldo_informar(uuid, numeric, date) to authenticated;

-- Foto diária do patrimônio de cada cofre no mês corrente (a última do mês fica como fechamento).
-- security definer: roda pelo pg_cron, sem usuário logado; só grava em fin.patrimonio_mensal.
create or replace function fin.registrar_patrimonio()
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v record; r jsonb; n integer := 0;
begin
  for v in select slug, id from public.vaults loop
    r := public.patrimonio_resumo(v.slug);
    if jsonb_array_length(r->'contas') = 0 then continue; end if;   -- cofre sem contas: não registra
    insert into fin.patrimonio_mensal (vault_id, mes, ativos, faturas, dividas)
    values (v.id, date_trunc('month', fin.hoje())::date, (r->>'ativos')::numeric, (r->>'faturas')::numeric, (r->>'dividas_restantes')::numeric)
    on conflict (vault_id, mes) do update
      set ativos = excluded.ativos, faturas = excluded.faturas, dividas = excluded.dividas, calculado_em = now();
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function fin.registrar_patrimonio() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.schedule('rfn-patrimonio-diario', '55 2 * * *', 'select fin.registrar_patrimonio()');  -- 23:55 em Brasília
