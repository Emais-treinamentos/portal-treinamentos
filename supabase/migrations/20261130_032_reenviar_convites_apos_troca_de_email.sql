-- Troca de e-mail no cadastro: Gente e Gestão escolhe se os convites das turmas já agendadas saem de novo para o e-mail novo.
-- Nada é reenviado sem essa confirmação.

-- Turmas formalizadas e futuras em que a pessoa está convocada: são as que têm convite a reenviar.
create or replace function app.turmas_com_convite(p_colaborador uuid) returns table (turma_id uuid, treinamento text, data date, hora time, sala text)
language sql stable security definer set search_path = public as $$
  select t.id, tr.nome, t.data, coalesce(t.hora_inicio, t.hora_opcao_1), t.sala
  from turma_participantes p join turmas t on t.id = p.turma_id join treinamentos tr on tr.id = t.treinamento_id
  where p.colaborador_id = p_colaborador and p.situacao = 'convocado' and t.status = 'convite_enviado'
    and coalesce(lower(app.periodo_turma(t.id)) > now(), t.data >= app.hoje())
  order by t.data, 4 nulls last
$$;

create or replace function public.convites_para_reenviar(p_colaborador uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.exigir_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('turma_id', x.turma_id, 'treinamento', x.treinamento, 'data', x.data, 'hora', x.hora, 'sala', x.sala))
                   from app.turmas_com_convite(p_colaborador) x), '[]'::jsonb);
end $$;

-- Reenvia as convocações para o e-mail atual do cadastro. Avisos ainda na fila para o e-mail anterior deixam de sair.
create or replace function public.reenviar_convites(p_colaborador uuid, p_email_anterior text default null) returns integer
language plpgsql security definer set search_path = public as $$
declare v_email text; v_antigo text := nullif(lower(trim(p_email_anterior)), ''); r record; v_n integer := 0;
begin
  perform app.exigir_admin();
  select lower(trim(email)) into v_email from colaboradores where id = p_colaborador and ativo and trim(email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  if v_email is null then raise exception 'O cadastro não tem um e-mail válido para receber os convites'; end if;
  for r in select * from app.turmas_com_convite(p_colaborador) loop
    if v_antigo is not null and v_antigo <> v_email then
      update notificacoes set status = 'cancelada', erro = 'E-mail do colaborador alterado'
      where turma_id = r.turma_id and destinatario = v_antigo and status in ('pendente', 'erro')
        and tipo in ('convocacao_colaborador', 'lembrete_1h_colaborador', 'alteracao_colaborador');
    end if;
    if not exists (select 1 from notificacoes n where n.turma_id = r.turma_id and n.tipo = 'convocacao_colaborador' and n.destinatario = v_email and n.status = 'pendente') then
      perform app.notificar('convocacao_colaborador', r.turma_id, v_email);
      v_n := v_n + 1;
    end if;
    -- Turma no Teams: o convite do Outlook passa a ter o e-mail novo.
    if app.eh_online(r.sala) then perform app.sincronizar_calendario(r.turma_id); end if;
  end loop;
  return v_n;
end $$;

revoke all on function public.convites_para_reenviar(uuid) from public, anon;
revoke all on function public.reenviar_convites(uuid, text) from public, anon;
grant execute on function public.convites_para_reenviar(uuid) to authenticated;
grant execute on function public.reenviar_convites(uuid, text) to authenticated;
