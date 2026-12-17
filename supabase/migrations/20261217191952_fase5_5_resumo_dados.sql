-- Fase 5.5: dados do resumo escrito do mês (docs/fase5/plano.md).
-- Junta, para um usuário, os mesmos números das telas (resumo_mes, contas_mes, caixinhas_resumo) de cada cofre
-- de que ele é membro. Só o servidor chama (service_role): a função do assistente (sessão do painel) e a
-- função avisos (token do Apps Script, e-mail do dia 1º). Não traz descrição de lançamento (minimização).

create or replace function public.resumo_dados(p_user uuid, p_mes text, p_cofre text default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare out jsonb := '[]'; v record; r jsonb;
begin
  if p_user is null then raise exception 'usuário obrigatório' using errcode = '22023'; end if;
  if p_mes !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'mes invalido (use AAAA-MM)' using errcode = '22023'; end if;
  if p_cofre is not null and p_cofre !~ '^[a-z0-9-]{1,40}$' then raise exception 'cofre inválido' using errcode = '22023'; end if;
  for v in
    select vt.slug
      from public.vaults vt
      join public.household_members m on m.household_id = vt.household_id and m.user_id = p_user
     where p_cofre is null or vt.slug = p_cofre
     order by vt.slug
  loop
    r := public.resumo_mes(v.slug, p_mes) - 'maiores_gastos';
    out := out || jsonb_build_array(jsonb_build_object(
      'cofre', v.slug,
      'resumo', r,
      'contas', public.contas_mes(v.slug, p_mes),
      'caixinhas', public.caixinhas_resumo(v.slug)));
  end loop;
  if p_cofre is not null and jsonb_array_length(out) = 0 then raise exception 'sem acesso a este cofre' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true, 'mes', p_mes, 'cofres', out);
end;
$$;
revoke all on function public.resumo_dados(uuid, text, text) from public, anon, authenticated;
grant execute on function public.resumo_dados(uuid, text, text) to service_role;
