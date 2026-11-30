-- Lista de Presença, aba "Prontas para assinar": quem já concluiu a grade (ou tem dispensa confirmada) e ainda não recebeu o documento.
-- Gente e Gestão marca as pessoas e envia todas de uma vez.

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
  where c.ativo and x.tipo is not null and not app.documento_ja_tratado(c.id, x.tipo)
  order by c.nome;
end $$;

-- Envio em lote. Cada pessoa é tratada sozinha: se uma não puder ir, as outras seguem e o motivo volta para a tela.
create or replace function public.enviar_assinaturas(p_colaboradores uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_tipo text; v_r jsonb; v_enviados integer := 0; v_sem_email integer := 0; v_falhas jsonb := '[]'::jsonb;
begin
  perform app.exigir_admin();
  if coalesce(cardinality(p_colaboradores), 0) = 0 then raise exception 'Escolha ao menos um colaborador'; end if;
  foreach v_id in array p_colaboradores loop
    begin
      v_tipo := case when coalesce((app.decisao_vigente(v_id)).acao_final::text, '') = 'dispensa' then 'termo_dispensa' else 'lista_presenca' end;
      v_r := solicitar_assinatura(v_id, v_tipo);
      v_enviados := v_enviados + 1;
      if not coalesce((v_r->>'tem_email')::boolean, false) then v_sem_email := v_sem_email + 1; end if;
    exception when others then
      v_falhas := v_falhas || jsonb_build_object('nome', (select nome from colaboradores where id = v_id), 'motivo', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('enviados', v_enviados, 'sem_email', v_sem_email, 'falhas', v_falhas);
end $$;

revoke all on function public.listas_prontas_para_assinatura() from public, anon;
revoke all on function public.enviar_assinaturas(uuid[]) from public, anon;
grant execute on function public.listas_prontas_para_assinatura() to authenticated;
grant execute on function public.enviar_assinaturas(uuid[]) to authenticated;
