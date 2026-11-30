-- A assinatura pelo portal começa na integração de 01/12/2026. Quem tem admissão ou movimentação antes dessa data assinou em papel.
-- A data fica em Acessos > Regras, para Gente e Gestão ajustar.

insert into public.parametros (chave, valor, descricao, rotulo, grupo, tipo, ordem)
values ('assinatura_portal_desde', '2026-12-01',
  'Só quem tem admissão ou movimentação a partir dessa data assina a lista ou o termo pelo portal. Antes dela, a assinatura foi feita em papel.',
  'Assinar no portal a partir de', 'Lista de Presença', 'data', 20)
on conflict (chave) do nothing;

create or replace function app.assina_no_portal(p_colaborador uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.data_referencia(p_colaborador) >= (select valor::date from parametros where chave = 'assinatura_portal_desde'), false)
$$;

-- Aba "Prontas para assinar": só quem entra na assinatura pelo portal.
create or replace function public.listas_prontas_para_assinatura() returns table (
  colaborador_id uuid, nome text, cargo text, departamento text, data_referencia date, tipo text, realizados bigint, tem_email boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform app.exigir_admin();
  return query
  select c.id, c.nome, cg.nome, d.nome, app.data_referencia(c.id), x.tipo,
    (select count(*) from app.situacao_base(c.id) s where s.situacao = 'realizado'),
    trim(coalesce(c.email, '')) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  from colaboradores c left join cargos cg on cg.id = c.cargo_id left join departamentos d on d.id = c.departamento_id
  cross join lateral (select case when coalesce((app.decisao_vigente(c.id)).acao_final::text, '') = 'dispensa' then 'termo_dispensa'
                                  when app.grade_concluida(c.id) then 'lista_presenca' end as tipo) x
  where c.ativo and x.tipo is not null and app.assina_no_portal(c.id) and not app.documento_ja_tratado(c.id, x.tipo)
  order by c.nome;
end $$;

-- Envio automático ao concluir a grade: também só a partir da data base.
create or replace function app.solicitar_lista_se_concluida(p_colaborador uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app.assina_no_portal(p_colaborador) and app.grade_concluida(p_colaborador) and not app.documento_ja_tratado(p_colaborador, 'lista_presenca') then
    perform app.criar_documento_assinatura(p_colaborador, 'lista_presenca');
  end if;
end $$;
