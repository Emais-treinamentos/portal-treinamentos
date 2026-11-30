-- Depois de classificar a reciclagem (total ou parcial), Gente e Gestão vê as turmas abertas que já atendem os treinamentos exigidos
-- e inclui a pessoa nelas de uma vez. Só o que não tem turma fica para Planejar Treinamentos.

create or replace function public.turmas_para_reciclagem(p_colaborador uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d reciclagem_decisoes; v jsonb;
begin
  perform app.exigir_admin();
  d := app.decisao_vigente(p_colaborador);
  if d.id is null or d.acao_final = 'dispensa' then
    return jsonb_build_object('turmas', '[]'::jsonb, 'sem_turma', '[]'::jsonb, 'ja_incluido', '[]'::jsonb);
  end if;
  with exig as (
    select tr.id, tr.nome from treinamentos tr where tr.ativo and app.exigido_por_decisao(p_colaborador, tr.id)
  ), minhas as (
    select o.id, o.treinamento_id, app.periodo_turma(o.id) as periodo, o.data, coalesce(o.hora_inicio, o.hora_opcao_1) as hora
    from turma_participantes p join turmas o on o.id = p.turma_id
    where p.colaborador_id = p_colaborador and p.situacao in ('convocado', 'a_validar')
      and o.status in ('pendente', 'aguardando_instrutor', 'agenda_confirmada', 'precisa_replanejar', 'convite_enviado')
  ), abertas as (
    select t.id, t.treinamento_id, e.nome, t.data, coalesce(t.hora_inicio, t.hora_opcao_1) as hora, t.status, t.sala, t.instrutor_email,
      app.periodo_turma(t.id) as periodo
    from exig e join turmas t on t.treinamento_id = e.id
    where t.status in ('aguardando_instrutor', 'agenda_confirmada', 'precisa_replanejar', 'convite_enviado')
      and t.data >= app.hoje()
      and coalesce(lower(app.periodo_turma(t.id)) > now(), true)
      and not exists (select 1 from minhas m where m.treinamento_id = e.id)
  )
  select jsonb_build_object(
    'turmas', coalesce((select jsonb_agg(jsonb_build_object(
        'turma_id', a.id, 'treinamento_id', a.treinamento_id, 'treinamento', a.nome, 'data', a.data, 'hora', a.hora,
        'status', a.status, 'sala', a.sala, 'instrutor_email', a.instrutor_email,
        'primeira', a.id = (select a2.id from abertas a2 where a2.treinamento_id = a.treinamento_id order by a2.data, a2.hora nulls last, a2.id limit 1),
        'conflito', (select string_agg(tr.nome || ' às ' || to_char(m.hora, 'HH24:MI'), ', ') from minhas m join turmas o on o.id = m.id join treinamentos tr on tr.id = o.treinamento_id
                     where a.periodo is not null and m.periodo is not null and a.periodo && m.periodo)
      ) order by a.data, a.hora nulls last, a.nome) from abertas a), '[]'::jsonb),
    'sem_turma', coalesce((select jsonb_agg(e.nome order by e.nome) from exig e
       where not exists (select 1 from abertas a where a.treinamento_id = e.id)
         and not exists (select 1 from minhas m where m.treinamento_id = e.id)), '[]'::jsonb),
    'ja_incluido', coalesce((select jsonb_agg(jsonb_build_object('treinamento', e.nome, 'data', m.data, 'hora', m.hora) order by m.data, m.hora nulls last)
       from exig e join minhas m on m.treinamento_id = e.id), '[]'::jsonb)
  ) into v;
  return v;
end $$;

-- Inclusão em lote, com as mesmas regras de "Incluir pessoa": só a pessoa recebe a convocação, o instrutor não é avisado.
create or replace function public.incluir_em_turmas(p_colaborador uuid, p_turmas uuid[]) returns integer
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_n integer := 0;
begin
  perform app.exigir_admin();
  if coalesce(cardinality(p_turmas), 0) = 0 then raise exception 'Escolha ao menos uma turma'; end if;
  if exists (select 1 from turmas t where t.id = any(p_turmas) group by t.treinamento_id having count(*) > 1) then
    raise exception 'Escolha só uma turma por treinamento';
  end if;
  foreach v_id in array p_turmas loop
    perform ajustar_participante(v_id, p_colaborador, true);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function public.turmas_para_reciclagem(uuid) from public, anon;
revoke all on function public.incluir_em_turmas(uuid, uuid[]) from public, anon;
grant execute on function public.turmas_para_reciclagem(uuid) to authenticated;
grant execute on function public.incluir_em_turmas(uuid, uuid[]) to authenticated;
