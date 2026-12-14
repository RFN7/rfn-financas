-- Fase 4.2 (ajuste): em 14/12/2026 às 07h a coleta do BCB passou do limite de 2 min por comando
-- (resposta lenta da API) e foi cancelada inteira, sem deixar registro em mkt.coletas.
-- Agora: no máximo 20 s por série (10 s para conectar) e o job roda com limite de 6 min.

-- Coleta do SGS. Sem p_desde: busca a partir de 10 dias antes do último dado (ou 400 dias na primeira vez).
-- Erro numa série não para as outras; tudo fica em mkt.coletas.
create or replace function mkt.coletar_bcb(p_desde date default null)
returns integer
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s record; d0 date; hoje date := fin.hoje(); r extensions.http_response; n integer; total integer := 0; url text;
begin
  perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT', '10');
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '20');
  for s in select * from mkt.series where ativa and fonte = 'Banco Central (SGS)' order by codigo loop
    begin
      d0 := coalesce(p_desde,
                     (select case when max(o.data) is null then null else least(max(o.data), hoje) - 10 end
                        from mkt.observacoes o where o.serie = s.codigo),
                     hoje - 400);
      url := s.fonte_url || '?formato=json&dataInicial=' || to_char(d0, 'DD/MM/YYYY')
             || '&dataFinal=' || to_char(hoje + 120, 'DD/MM/YYYY');
      r := extensions.http_get(url);
      if r.status <> 200 then
        insert into mkt.coletas (fonte, serie, ok, http_status, erro) values ('bcb_sgs', s.codigo, false, r.status, left(r.content, 300));
        continue;
      end if;
      insert into mkt.observacoes (serie, data, valor, data_fim)
      select s.codigo, to_date(e->>'data', 'DD/MM/YYYY'), replace(e->>'valor', ',', '.')::numeric,
             to_date(nullif(e->>'dataFim', ''), 'DD/MM/YYYY')
        from jsonb_array_elements(r.content::jsonb) e
       where coalesce(e->>'valor', '') ~ '^-?\d+([.,]\d+)?$'
      on conflict (serie, data) do update
        set valor = excluded.valor, data_fim = excluded.data_fim, coletado_em = now()
        where mkt.observacoes.valor is distinct from excluded.valor or mkt.observacoes.data_fim is distinct from excluded.data_fim;
      get diagnostics n = row_count;
      insert into mkt.coletas (fonte, serie, ok, linhas, http_status) values ('bcb_sgs', s.codigo, true, n, r.status);
      total := total + n;
    exception when others then
      insert into mkt.coletas (fonte, serie, ok, erro) values ('bcb_sgs', s.codigo, false, left(sqlerrm, 300));
    end;
  end loop;
  return total;
end;
$$;
revoke all on function mkt.coletar_bcb(date) from public, anon, authenticated;

select cron.schedule('rfn-mercado-bcb', '0 10,22 * * *', $$set statement_timeout = '6min'; select mkt.coletar_bcb()$$);
