-- Fase 4.4b: conta de investimento ligada a um título do Tesouro Direto.
-- Valor estimado = quantidade × preço de resgate (PU venda) do último dia em mkt.tesouro: valor bruto, antes do IR e da custódia.
-- Campos novos e opcionais em fin.contas; contas existentes não mudam.

alter table fin.contas
  add column tesouro_tipo text,
  add column tesouro_venc date,
  add column tesouro_qtd  numeric(14,4),
  add constraint contas_tesouro_ok check (
    (tesouro_tipo is null and tesouro_venc is null and tesouro_qtd is null)
    or (tesouro_tipo ~ '^Tesouro ' and tesouro_venc is not null and tesouro_qtd > 0 and tesouro_qtd <= 1000000
        and tipo = 'investimento' and origem_auto is null));

create or replace function public.patrimonio_resumo(p_cofre text)
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare
  vid uuid; hoje date := fin.hoje(); c record; bdata date; bvalor numeric; delta numeric; sal numeric; tipo_sal text;
  pu numeric; pu_data date; tes jsonb;
  contas jsonb := '[]'; avisos jsonb := '[]'; ativos numeric := 0; faturas numeric := 0; dividas numeric := 0;
  incompleto boolean := false; serie jsonb;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;

  for c in select * from fin.contas where vault_id = vid and ativa order by tipo = 'cartao', criado_em loop
    bdata := null; bvalor := null; sal := null; tipo_sal := null; tes := null;
    select s.valor, s.data into bvalor, bdata from fin.saldos s where s.conta_id = c.id order by s.data desc limit 1;
    if c.tesouro_tipo is not null then
      -- Tesouro Direto: quantidade × preço de resgate do último dia disponível
      pu := null; pu_data := null;
      select t.pu_venda, t.data into pu, pu_data from mkt.tesouro t
       where t.tipo = c.tesouro_tipo and t.vencimento = c.tesouro_venc and t.data <= hoje and t.pu_venda is not null
       order by t.data desc limit 1;
      tes := jsonb_build_object('tipo', c.tesouro_tipo, 'vencimento', c.tesouro_venc, 'quantidade', c.tesouro_qtd, 'pu', pu, 'pu_data', pu_data);
      if pu is null then
        incompleto := true;
        avisos := avisos || to_jsonb('Sem preço do ' || c.tesouro_tipo || ' ' || extract(year from c.tesouro_venc) || ' para ' || c.nome);
      else
        sal := c.tesouro_qtd * pu; tipo_sal := 'tesouro'; bdata := pu_data; bvalor := null;
        if hoje - pu_data > 7 then
          avisos := avisos || to_jsonb('Preço do Tesouro de ' || c.nome || ' sem atualização há ' || (hoje - pu_data) || ' dias');
        end if;
        ativos := ativos + sal;
      end if;
    elsif bdata is null then
      incompleto := true;
      avisos := avisos || to_jsonb('Informe o saldo de ' || c.nome);
    else
      sal := bvalor; tipo_sal := 'informado';
      if c.origem_auto = 'btg' then
        select coalesce(sum(case when l.tipo = 'in' then l.valor else -l.valor end), 0) into delta
          from fin.v_lancamentos l where l.vault_id = vid and l.origem = 'btg' and l.data > bdata;
        sal := bvalor + delta; tipo_sal := 'estimado';
      end if;
      if hoje - bdata > 30 then
        avisos := avisos || to_jsonb('Saldo de ' || c.nome || ' sem atualização há ' || (hoje - bdata) || ' dias');
      end if;
      if c.tipo = 'cartao' then faturas := faturas + sal; else ativos := ativos + sal; end if;
    end if;
    contas := contas || jsonb_build_object(
      'id', c.id, 'nome', c.nome, 'tipo', c.tipo, 'banco', c.banco, 'emoji', c.emoji, 'origem_auto', c.origem_auto,
      'saldo', round(sal, 2), 'saldo_tipo', tipo_sal, 'base_data', bdata,
      'base_valor', bvalor, 'dias_desde_base', case when bdata is null then null else hoje - bdata end, 'tesouro', tes);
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

-- Criar ou editar conta. p_conta.tesouro = {"tipo","vencimento","quantidade"} liga a conta a um título (só investimento).
create or replace function public.conta_salvar(p_cofre text, p_conta jsonb)
returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare vid uuid; cid uuid;
        v_nome text := btrim(p_conta->>'nome');
        v_tipo text := p_conta->>'tipo';
        v_banco text := nullif(btrim(p_conta->>'banco'), '');
        v_emoji text := nullif(p_conta->>'emoji', '');
        v_btg text := case when coalesce((p_conta->>'btg')::boolean, false) then 'btg' else null end;
        v_tt text; v_tv date; v_tq numeric;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid, 'member') then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  if v_btg = 'btg' and v_tipo = 'cartao' then raise exception 'cartao nao pode ser a conta do BTG automatico' using errcode = '22023'; end if;
  if jsonb_typeof(p_conta->'tesouro') = 'object' then
    v_tt := p_conta->'tesouro'->>'tipo';
    v_tv := (p_conta->'tesouro'->>'vencimento')::date;
    v_tq := (p_conta->'tesouro'->>'quantidade')::numeric;
    if v_tipo <> 'investimento' or v_btg is not null then raise exception 'titulo do tesouro so em conta de investimento' using errcode = '22023'; end if;
    if v_tq is null or v_tq <= 0 or v_tq > 1000000 then raise exception 'quantidade do titulo invalida' using errcode = '22023'; end if;
    if not exists (select 1 from mkt.tesouro t where t.tipo = v_tt and t.vencimento = v_tv) then
      raise exception 'titulo do tesouro nao encontrado' using errcode = '22023';
    end if;
  end if;
  if nullif(p_conta->>'id', '') is not null then
    update fin.contas c set nome = v_nome, tipo = v_tipo, banco = v_banco, emoji = v_emoji, origem_auto = v_btg,
           tesouro_tipo = v_tt, tesouro_venc = v_tv, tesouro_qtd = v_tq
     where c.id = (p_conta->>'id')::uuid and c.vault_id = vid
    returning c.id into cid;
    if cid is null then raise exception 'conta nao encontrada' using errcode = 'P0002'; end if;
  else
    insert into fin.contas (vault_id, nome, tipo, banco, emoji, origem_auto, tesouro_tipo, tesouro_venc, tesouro_qtd)
    values (vid, v_nome, v_tipo, v_banco, v_emoji, v_btg, v_tt, v_tv, v_tq)
    returning id into cid;
  end if;
  return cid;
end;
$$;
