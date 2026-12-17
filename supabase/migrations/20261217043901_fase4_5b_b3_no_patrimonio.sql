-- Fase 4.5b: ações, FIIs e ETFs no Patrimônio.
-- Uma conta de investimento pode ser ligada a um código da B3 + quantidade; o saldo vira quantidade × fechamento
-- do último pregão coletado (mkt.b3_cotacoes). Mesmo modelo do Tesouro (4.4b). Nada compra nem vende.

alter table fin.contas add column b3_ticker text, add column b3_qtd numeric;
alter table fin.contas add constraint contas_b3_ok check (
  (b3_ticker is null and b3_qtd is null)
  or (b3_ticker ~ '^[A-Z0-9]{4,12}$' and b3_qtd > 0 and b3_qtd <= 1000000000
      and tipo = 'investimento' and origem_auto is null and tesouro_tipo is null));

create or replace function public.conta_salvar(p_cofre text, p_conta jsonb)
 returns uuid
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare vid uuid; cid uuid;
        v_nome text := btrim(p_conta->>'nome');
        v_tipo text := p_conta->>'tipo';
        v_banco text := nullif(btrim(p_conta->>'banco'), '');
        v_emoji text := nullif(p_conta->>'emoji', '');
        v_btg text := case when coalesce((p_conta->>'btg')::boolean, false) then 'btg' else null end;
        v_tt text; v_tv date; v_tq numeric;
        v_bt text; v_bq numeric;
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
  if jsonb_typeof(p_conta->'b3') = 'object' then
    v_bt := upper(btrim(p_conta->'b3'->>'ticker'));
    v_bq := (p_conta->'b3'->>'quantidade')::numeric;
    if v_tipo <> 'investimento' or v_btg is not null or v_tt is not null then
      raise exception 'ativo da B3 so em conta de investimento' using errcode = '22023';
    end if;
    if v_bq is null or v_bq <= 0 or v_bq > 1000000000 then raise exception 'quantidade do ativo invalida' using errcode = '22023'; end if;
    if not exists (select 1 from mkt.b3_cotacoes c where c.ticker = v_bt) then
      raise exception 'codigo nao encontrado na B3' using errcode = '22023';
    end if;
  end if;
  if nullif(p_conta->>'id', '') is not null then
    update fin.contas c set nome = v_nome, tipo = v_tipo, banco = v_banco, emoji = v_emoji, origem_auto = v_btg,
           tesouro_tipo = v_tt, tesouro_venc = v_tv, tesouro_qtd = v_tq, b3_ticker = v_bt, b3_qtd = v_bq
     where c.id = (p_conta->>'id')::uuid and c.vault_id = vid
    returning c.id into cid;
    if cid is null then raise exception 'conta nao encontrada' using errcode = 'P0002'; end if;
  else
    insert into fin.contas (vault_id, nome, tipo, banco, emoji, origem_auto, tesouro_tipo, tesouro_venc, tesouro_qtd, b3_ticker, b3_qtd)
    values (vid, v_nome, v_tipo, v_banco, v_emoji, v_btg, v_tt, v_tv, v_tq, v_bt, v_bq)
    returning id into cid;
  end if;
  -- o ativo da carteira passa a aparecer na Watchlist (card "Minhas ações"), se ainda não estiver
  if v_bt is not null and (select count(*) from fin.watchlist where vault_id = vid) < 50 then
    insert into fin.watchlist (vault_id, ticker) values (vid, v_bt) on conflict (vault_id, ticker) do nothing;
  end if;
  return cid;
end;
$function$;

create or replace function public.patrimonio_resumo(p_cofre text)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
declare
  vid uuid; hoje date := fin.hoje(); c record; bdata date; bvalor numeric; delta numeric; sal numeric; tipo_sal text;
  pu numeric; pu_data date; tes jsonb; b3 jsonb;
  contas jsonb := '[]'; avisos jsonb := '[]'; ativos numeric := 0; faturas numeric := 0; dividas numeric := 0;
  incompleto boolean := false; serie jsonb;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;

  for c in select * from fin.contas where vault_id = vid and ativa order by tipo = 'cartao', criado_em loop
    bdata := null; bvalor := null; sal := null; tipo_sal := null; tes := null; b3 := null;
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
    elsif c.b3_ticker is not null then
      -- Ação/FII/ETF: quantidade × fechamento do último pregão coletado (4.5b)
      pu := null; pu_data := null;
      select q.fechamento, q.data into pu, pu_data from mkt.b3_cotacoes q
       where q.ticker = c.b3_ticker and q.data <= hoje and q.fechamento is not null
       order by q.data desc limit 1;
      b3 := jsonb_build_object('ticker', c.b3_ticker, 'quantidade', c.b3_qtd, 'preco', pu, 'preco_data', pu_data);
      if pu is null then
        incompleto := true;
        avisos := avisos || to_jsonb('Sem cotação de ' || c.b3_ticker || ' para ' || c.nome);
      else
        sal := c.b3_qtd * pu; tipo_sal := 'b3'; bdata := pu_data; bvalor := null;
        if hoje - pu_data > 7 then
          avisos := avisos || to_jsonb('Cotação de ' || c.b3_ticker || ' sem atualização há ' || (hoje - pu_data) || ' dias');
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
      'base_valor', bvalor, 'dias_desde_base', case when bdata is null then null else hoje - bdata end, 'tesouro', tes, 'b3', b3);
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
$function$;

-- Watchlist: quantidade que o cofre tem de cada ativo (soma das contas ativas ligadas ao código) e o valor da posição.
create or replace function public.watchlist_listar(p_cofre text)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
declare vid uuid;
begin
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true, 'cofre', p_cofre,
    'fonte', 'B3 (COTAHIST, fechamento do pregão)',
    'fonte_fundamentos', 'CVM (demonstrações anuais, DFP)',
    'ultimo_pregao', (select max(data) from mkt.b3_cotacoes),
    'pode_editar', fin.pode(vid, 'member'),
    'itens', coalesce((select jsonb_agg(x order by x->>'ticker') from (
      select jsonb_build_object('ticker', w.ticker, 'nome', u.nome, 'bdi', u.bdi, 'data', u.data, 'fechamento', u.fechamento,
               'minima', u.minima, 'maxima', u.maxima,
               'var_dia_pct', case when a.fechamento > 0 then round((u.fechamento / a.fechamento - 1) * 100, 2) end,
               'data_anterior', a.data,
               'var_30d_pct', case when m.fechamento > 0 then round((u.fechamento / m.fechamento - 1) * 100, 2) end,
               'data_30d', m.data,
               'quantidade', p.qtd,
               'posicao', case when p.qtd is not null and u.fechamento is not null then round(p.qtd * u.fechamento, 2) end,
               'fundamentos', case when f.cnpj is null then null else jsonb_build_object(
                  'empresa', f.nome, 'exercicio', f.dt_refer, 'demonstracao', f.demonstracao,
                  'acoes_conferidas', f.acoes_conferidas,
                  'pl', case when f.acoes_conferidas and f.lpa > 0 and u.fechamento > 0 then round(u.fechamento / f.lpa, 2) end,
                  'lucro_negativo', coalesce(f.lucro_controladora < 0, false),
                  'pvp', case when f.acoes_conferidas and f.vpa > 0 and u.fechamento > 0 then round(u.fechamento / f.vpa, 2) end,
                  'lpa', case when f.acoes_conferidas then round(f.lpa, 4) end,
                  'vpa', case when f.acoes_conferidas then round(f.vpa, 4) end,
                  'roe_pct', round(f.roe * 100, 2), 'margem_liquida_pct', round(f.margem_liquida * 100, 2),
                  'dl_ebitda', round(f.dl_ebitda, 2)) end) x
        from fin.watchlist w
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker order by c.data desc limit 1) u on true
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker and c.data < u.data order by c.data desc limit 1) a on true
        left join lateral (select * from mkt.b3_cotacoes c where c.ticker = w.ticker and c.data <= u.data - 30 order by c.data desc limit 1) m on true
        left join lateral (select sum(k.b3_qtd) qtd from fin.contas k where k.vault_id = vid and k.ativa and k.b3_ticker = w.ticker having count(*) > 0) p on true
        left join mkt.cvm_tickers t on t.ticker = w.ticker
        left join lateral (select * from mkt.fundamentos fu where fu.cnpj = t.cnpj order by fu.dt_refer desc limit 1) f on true
       where w.vault_id = vid) s), '[]'::jsonb));
end;
$function$;
