-- Fase 3.3: Orçamento por categoria salvo no servidor (fin.metas_categoria).
-- O painel chama estas funções pela API (rpc) com a sessão do usuário.
-- security invoker: valem o RLS e os grants de quem chama; anon não executa.

create or replace function public.metas_listar(p_cofre text)
returns table (categoria text, limite numeric, aviso_pct smallint)
language sql stable security invoker set search_path = public, pg_temp as $$
  select m.categoria, m.limite, m.aviso_pct
  from fin.metas_categoria m
  join public.vaults v on v.id = m.vault_id
  where v.slug = p_cofre and m.ativa
  order by m.categoria;
$$;

-- Substitui o conjunto de limites do cofre: o que vier em p_metas ({"Mercado": 1200, ...}) fica ativo,
-- o que não vier é desligado (ativa = false, sem apagar histórico).
create or replace function public.metas_salvar(p_cofre text, p_metas jsonb)
returns integer
language plpgsql security invoker set search_path = public, pg_temp as $$
declare vid uuid; n integer := 0; k text; v text; lim numeric;
begin
  if jsonb_typeof(p_metas) is distinct from 'object' then raise exception 'p_metas deve ser um objeto' using errcode = '22023'; end if;
  if (select count(*) from jsonb_object_keys(p_metas)) > 60 then raise exception 'limites demais' using errcode = '22023'; end if;
  select id into vid from public.vaults where slug = p_cofre;
  if vid is null or not fin.pode(vid, 'member') then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;

  update fin.metas_categoria set ativa = false, atualizado_em = now()
   where vault_id = vid and ativa and not (p_metas ? categoria);

  for k, v in select * from jsonb_each_text(p_metas) loop
    if length(k) not between 1 and 40 then raise exception 'categoria invalida' using errcode = '22023'; end if;
    begin lim := round(v::numeric, 2); exception when others then raise exception 'limite invalido: %', k using errcode = '22023'; end;
    if lim <= 0 or lim >= 10000000 then raise exception 'limite fora do intervalo: %', k using errcode = '22023'; end if;
    insert into fin.metas_categoria (vault_id, categoria, limite, ativa, atualizado_em)
    values (vid, k, lim, true, now())
    on conflict (vault_id, categoria) do update set limite = excluded.limite, ativa = true, atualizado_em = now();
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.metas_listar(text) from public, anon;
revoke all on function public.metas_salvar(text, jsonb) from public, anon;
grant execute on function public.metas_listar(text) to authenticated;
grant execute on function public.metas_salvar(text, jsonb) to authenticated;