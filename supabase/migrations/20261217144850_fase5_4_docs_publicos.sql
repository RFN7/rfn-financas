-- Fase 5.4: RAG de documentos PÚBLICOS (CVM, B3 Fundos.NET, atas do Copom).
-- Só documento oficial e público entra aqui; nada pessoal vira embedding.
-- Coleta semanal no GitHub Actions -> mktingest (token mktingest:*) -> docs_ingerir (service_role).
-- Leitura só logado (RLS), via docs_buscar (híbrida: vetor + palavra-chave, fusão RRF) e docs_recentes.

create schema if not exists docs;
revoke all on schema docs from public, anon;
grant usage on schema docs to authenticated, service_role;

create table docs.documentos (
  id             bigint generated always as identity primary key,
  fonte          text not null check (fonte in ('cvm', 'fnet', 'copom')),
  chave          text not null check (chave ~ '^[A-Za-z0-9._-]{1,80}$'),   -- protocolo CVM, id Fundos.NET, nº da reunião
  versao         integer not null default 1 check (versao between 1 and 999),
  ticker         text check (ticker ~ '^[A-Z0-9]{4,12}$'),                 -- null nas atas do Copom
  emissor        text not null check (length(emissor) between 1 and 120),
  categoria      text not null check (length(categoria) between 1 and 120),
  titulo         text not null check (length(titulo) between 1 and 300),
  data_doc       date not null,
  url            text not null check (url ~ '^https://(www\.rad\.cvm\.gov\.br|fnet\.bmfbovespa\.com\.br|www\.bcb\.gov\.br)/'),
  hash           text not null check (hash ~ '^[0-9a-f]{64}$'),
  paginas        integer,
  status         text not null default 'vigente' check (status in ('vigente', 'substituido')),
  substituido_em timestamptz,
  coletado_em    timestamptz not null default now(),
  unique (fonte, chave, versao)
);
create index documentos_ticker_data on docs.documentos (ticker, data_doc desc);
create index documentos_fonte_data on docs.documentos (fonte, data_doc desc);

create table docs.trechos (
  id           bigint generated always as identity primary key,
  documento_id bigint not null references docs.documentos(id) on delete cascade,
  ordem        integer not null,
  pagina       integer,
  texto        text not null check (length(texto) between 1 and 4000),
  tsv          tsvector generated always as (to_tsvector('portuguese', texto)) stored,
  embedding    extensions.vector(768) not null,
  unique (documento_id, ordem)
);
create index trechos_embedding on docs.trechos using hnsw (embedding extensions.vector_cosine_ops);
create index trechos_tsv on docs.trechos using gin (tsv);

alter table docs.documentos enable row level security;
alter table docs.trechos    enable row level security;
create policy documentos_ler on docs.documentos for select to authenticated using (true);
create policy trechos_ler    on docs.trechos    for select to authenticated using (true);
revoke all on docs.documentos, docs.trechos from public, anon;
grant select on docs.documentos, docs.trechos to authenticated;
grant all on docs.documentos, docs.trechos to service_role;

-- O que a coleta precisa saber: quais ativos acompanhar (Watchlist de todos os cofres, só o código) e o que já tem.
create or replace function public.docs_plano()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'alvos', coalesce((select jsonb_agg(jsonb_build_object('ticker', w.ticker, 'cnpj', t.cnpj) order by w.ticker)
                         from (select distinct ticker from fin.watchlist) w
                         left join mkt.cvm_tickers t on t.ticker = w.ticker), '[]'::jsonb),
    'conhecidos', coalesce((select jsonb_agg(d.fonte || ':' || d.chave || ':' || d.versao) from docs.documentos d), '[]'::jsonb),
    'fnet_vigentes', coalesce((select jsonb_agg(d.chave) from docs.documentos d where d.fonte = 'fnet' and d.status = 'vigente'), '[]'::jsonb))
$$;
revoke all on function public.docs_plano() from public, anon, authenticated;
grant execute on function public.docs_plano() to service_role;

-- Grava UM documento com seus trechos (embeddings já calculados pela mktingest).
-- Versão nova de um protocolo marca as anteriores como "substituído".
create or replace function public.docs_ingerir(p_doc jsonb, p_trechos jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare did bigint; n integer; nsub integer;
begin
  if jsonb_typeof(p_doc) <> 'object' or jsonb_typeof(p_trechos) <> 'array' then
    raise exception 'documento/trechos inválidos' using errcode = '22023';
  end if;
  if jsonb_array_length(p_trechos) not between 1 and 200 then
    raise exception 'de 1 a 200 trechos' using errcode = '22023';
  end if;
  insert into docs.documentos (fonte, chave, versao, ticker, emissor, categoria, titulo, data_doc, url, hash, paginas)
  values (p_doc->>'fonte', p_doc->>'chave', coalesce((p_doc->>'versao')::int, 1), nullif(p_doc->>'ticker', ''),
          left(p_doc->>'emissor', 120), left(p_doc->>'categoria', 120), left(p_doc->>'titulo', 300),
          (p_doc->>'data_doc')::date, p_doc->>'url', p_doc->>'hash', (p_doc->>'paginas')::int)
  on conflict (fonte, chave, versao) do nothing
  returning id into did;
  if did is null then return jsonb_build_object('ok', true, 'ja_existia', true); end if;

  insert into docs.trechos (documento_id, ordem, pagina, texto, embedding)
  select did, (e->>'ordem')::int, (e->>'pagina')::int, e->>'texto', (e->>'embedding')::extensions.vector(768)
    from jsonb_array_elements(p_trechos) e;
  get diagnostics n = row_count;

  update docs.documentos set status = 'substituido', substituido_em = now()
   where fonte = p_doc->>'fonte' and chave = p_doc->>'chave' and versao < coalesce((p_doc->>'versao')::int, 1)
     and status = 'vigente';
  get diagnostics nsub = row_count;
  return jsonb_build_object('ok', true, 'documento_id', did, 'trechos', n, 'substituidos', nsub);
end;
$$;
revoke all on function public.docs_ingerir(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.docs_ingerir(jsonb, jsonb) to service_role;

-- Fim da coleta: Fundos.NET reapresentado (antigo ficou inativo lá) vira "substituído" aqui; registra a saúde.
create or replace function public.docs_fim(p_ok boolean, p_gravados integer, p_fnet_inativos jsonb, p_erro text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare nsub integer := 0;
begin
  if jsonb_typeof(coalesce(p_fnet_inativos, '[]'::jsonb)) <> 'array' then
    raise exception 'lista esperada' using errcode = '22023';
  end if;
  update docs.documentos d set status = 'substituido', substituido_em = now()
   where d.fonte = 'fnet' and d.status = 'vigente'
     and d.chave in (select jsonb_array_elements_text(coalesce(p_fnet_inativos, '[]'::jsonb)));
  get diagnostics nsub = row_count;
  insert into mkt.coletas (fonte, serie, ok, linhas, erro)
  values ('docs_publicos', null, p_ok, greatest(coalesce(p_gravados, 0), 0), left(p_erro, 500));
  return jsonb_build_object('ok', true, 'substituidos', nsub);
end;
$$;
revoke all on function public.docs_fim(boolean, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.docs_fim(boolean, integer, jsonb, text) to service_role;

-- Busca híbrida: semelhança de sentido (vetor) + palavra exata (português), fusão RRF (k = 60).
-- Sem embedding (Gemini fora do ar), cai só na palavra-chave. Só documentos vigentes.
create or replace function public.docs_buscar(p_consulta text, p_embedding text default null, p_ticker text default null,
                                              p_fonte text default null, p_limite integer default 6)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare q extensions.vector(768); lim integer := least(greatest(coalesce(p_limite, 6), 1), 10); tq tsquery;
begin
  if p_consulta is null or length(trim(p_consulta)) not between 2 and 300 then
    raise exception 'consulta de 2 a 300 caracteres' using errcode = '22023';
  end if;
  if p_ticker is not null and p_ticker !~ '^[A-Z0-9]{4,12}$' then raise exception 'código inválido' using errcode = '22023'; end if;
  if p_fonte is not null and p_fonte not in ('cvm', 'fnet', 'copom') then raise exception 'fonte inválida' using errcode = '22023'; end if;
  if p_embedding is not null then q := p_embedding::extensions.vector(768); end if;
  tq := websearch_to_tsquery('portuguese', p_consulta);

  return jsonb_build_object('ok', true,
    'fonte', 'Documentos oficiais públicos (CVM, B3 Fundos.NET, Banco Central)',
    'data', (select max(coletado_em)::date from docs.documentos),
    'busca', case when q is null then 'palavra-chave' else 'híbrida' end,
    'trechos', coalesce((
      with base as (
        select t.id, t.texto, t.pagina, t.embedding, t.tsv, d.titulo, d.categoria, d.data_doc, d.url, d.emissor, d.ticker, d.fonte
          from docs.trechos t join docs.documentos d on d.id = t.documento_id
         where d.status = 'vigente'
           and (p_ticker is null or d.ticker = p_ticker)
           and (p_fonte is null or d.fonte = p_fonte)
      ),
      sem as (
        select id, row_number() over (order by embedding operator(extensions.<=>) q) r
          from base where q is not null
         order by embedding operator(extensions.<=>) q limit 40
      ),
      kw as (
        select id, row_number() over (order by ts_rank_cd(tsv, tq) desc) r
          from base where tsv @@ tq
         order by ts_rank_cd(tsv, tq) desc limit 40
      ),
      rrf as (
        select id, sum(1.0 / (60 + r)) score from (select * from sem union all select * from kw) x group by id
      )
      select jsonb_agg(jsonb_build_object(
               'texto', b.texto, 'pagina', b.pagina, 'documento', b.titulo, 'categoria', b.categoria,
               'data_documento', b.data_doc, 'emissor', b.emissor, 'ticker', b.ticker, 'fonte_documento', b.fonte,
               'link', b.url) order by r.score desc)
        from (select * from rrf order by score desc limit lim) r join base b on b.id = r.id
    ), '[]'::jsonb));
end;
$$;
revoke all on function public.docs_buscar(text, text, text, text, integer) from public, anon;
grant execute on function public.docs_buscar(text, text, text, text, integer) to authenticated, service_role;

-- Últimos documentos (lista por data), para "o que a Petrobras anunciou?" e "qual a última ata do Copom?".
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
    'documentos', coalesce((select jsonb_agg(x) from (
       select jsonb_build_object('documento', d.titulo, 'categoria', d.categoria, 'data_documento', d.data_doc,
                'emissor', d.emissor, 'ticker', d.ticker, 'fonte_documento', d.fonte, 'link', d.url,
                'resumo_inicio', (select left(t.texto, 400) from docs.trechos t where t.documento_id = d.id order by t.ordem limit 1)) x
         from docs.documentos d
        where d.status = 'vigente' and (p_ticker is null or d.ticker = p_ticker) and (p_fonte is null or d.fonte = p_fonte)
        order by d.data_doc desc, d.id desc limit lim) s), '[]'::jsonb));
end;
$$;
revoke all on function public.docs_recentes(text, text, integer) from public, anon;
grant execute on function public.docs_recentes(text, text, integer) to authenticated, service_role;

-- Monitor de coletas ganha a coleta de documentos (toda terça; limite 8 dias + folga).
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
    ('cvm_dfp',        'Balanços das empresas (CVM)',      198, 'toda segunda, 9h'),
    ('docs_publicos',  'Documentos oficiais (CVM, B3, Copom)', 198, 'toda terça, 9h')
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
