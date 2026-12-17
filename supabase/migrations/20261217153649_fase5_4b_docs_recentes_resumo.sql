-- Fase 5.4b: o "começo do texto" de docs_recentes passa a sair de onde o título aparece no documento
-- (muitos PDFs abrem com aviso legal ou cabeçalho). Sem o título no texto, fica o começo, como antes.

create or replace function public.docs_recentes(p_ticker text default null, p_fonte text default null, p_limite integer default 8)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limite, 8), 1), 20);
begin
  if p_ticker is not null and p_ticker !~ '^[A-Z0-9]{4,12}$' then raise exception 'código inválido' using errcode = '22023'; end if;
  if p_fonte is not null and p_fonte not in ('cvm', 'fnet', 'copom') then raise exception 'fonte inválida' using errcode = '22023'; end if;
  return jsonb_build_object('ok', true,
    'fonte', 'Documentos oficiais públicos (CVM, B3 Fundos.NET, Banco Central)',
    'data', (select max(coletado_em)::date from docs.documentos),
    'documentos', coalesce((select jsonb_agg(q.x order by q.dd desc, q.sid desc) from (
       select jsonb_build_object('documento', s.titulo, 'categoria', s.categoria, 'data_documento', s.data_doc,
                'emissor', s.emissor, 'ticker', s.ticker, 'fonte_documento', s.fonte, 'link', s.url,
                'resumo_inicio', left(case when length(s.tit) >= 12 and strpos(lower(s.c), lower(left(s.tit, 30))) > 0
                                           then substr(s.c, strpos(lower(s.c), lower(left(s.tit, 30))))
                                           else s.c end, 600)) x, s.data_doc dd, s.id sid
         from (
           select d.*, trim(regexp_replace(d.titulo, '^[^:]*:\s*', '')) tit,
                  (select string_agg(t.texto, ' ' order by t.ordem)
                     from (select texto, ordem from docs.trechos where documento_id = d.id order by ordem limit 4) t) c
             from docs.documentos d
            where d.status = 'vigente' and (p_ticker is null or d.ticker = p_ticker) and (p_fonte is null or d.fonte = p_fonte)
            order by d.data_doc desc, d.id desc limit lim) s) q), '[]'::jsonb));
end;
$$;
revoke all on function public.docs_recentes(text, text, integer) from public, anon;
grant execute on function public.docs_recentes(text, text, integer) to authenticated, service_role;
