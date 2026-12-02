-- Correção: marcar presença numa turma do Teams tirava a pessoa do convite do Outlook (ela recebia "Cancelado").
-- 1) Marcar presença ou ausência não mexe no convite: só entrar ou sair da turma conta.
-- 2) Turma que já começou não gera mais nenhuma atualização no Outlook.
-- 3) No convite, quem já tem presença ou ausência marcada continua como participante.

create or replace function app.gatilho_calendario_participante() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_turma uuid := coalesce(new.turma_id, old.turma_id); v_antes boolean; v_depois boolean;
begin
  v_antes := tg_op <> 'INSERT' and old.situacao in ('convocado', 'a_validar', 'presente', 'ausente');
  v_depois := tg_op <> 'DELETE' and new.situacao in ('convocado', 'a_validar', 'presente', 'ausente');
  if v_antes = v_depois then return null; end if;
  if exists (select 1 from turmas where id = v_turma and status = 'convite_enviado' and app.eh_online(sala)) then
    perform app.sincronizar_calendario(v_turma);
  end if;
  return null;
end $$;

create or replace function app.sincronizar_calendario(p_turma uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t turmas; v_quer boolean; v_tem boolean;
begin
  select * into t from turmas where id = p_turma;
  if not found or t.status in ('realizada', 'encerrada') then return; end if;
  -- Turma que já começou não mexe mais no Outlook: presença, conclusão e ajustes depois do horário não geram aviso.
  if lower(app.periodo_turma(t.id)) <= now() then return; end if;
  v_tem := t.outlook_evento_id is not null
    or exists (select 1 from calendario_eventos where turma_id = p_turma and acao = 'criar' and status = 'processando');
  v_quer := t.status in ('agenda_confirmada', 'convite_enviado') and t.instrutor_email is not null and app.periodo_turma(t.id) is not null
    and ((t.status = 'convite_enviado' and app.eh_online(t.sala)) or t.outlook_solicitado_em is not null or v_tem);
  if v_quer then
    -- Trocou entre presencial e Teams: o evento é refeito, para entrar ou sair o link da reunião.
    if t.outlook_evento_id is not null and coalesce(t.outlook_online, false) <> app.eh_online(t.sala) then
      update calendario_eventos set status = 'descartado', processado_em = now() where turma_id = p_turma and status = 'pendente' and acao in ('criar', 'atualizar');
      if not exists (select 1 from calendario_eventos where turma_id = p_turma and status = 'pendente' and acao = 'cancelar') then
        insert into calendario_eventos (turma_id, acao) values (p_turma, 'cancelar');
      end if;
      insert into calendario_eventos (turma_id, acao) values (p_turma, 'criar');
      return;
    end if;
    if exists (select 1 from calendario_eventos where turma_id = p_turma and status = 'pendente' and acao = 'cancelar')
       and exists (select 1 from calendario_eventos where turma_id = p_turma and status = 'pendente' and acao = 'criar') then
      return;
    end if;
    update calendario_eventos set status = 'descartado', processado_em = now() where turma_id = p_turma and status = 'pendente' and acao = 'cancelar';
    if not exists (select 1 from calendario_eventos where turma_id = p_turma and status = 'pendente') then
      insert into calendario_eventos (turma_id, acao) values (p_turma, case when v_tem then 'atualizar' else 'criar' end);
    end if;
  else
    update calendario_eventos set status = 'descartado', processado_em = now() where turma_id = p_turma and status = 'pendente' and acao in ('criar', 'atualizar');
    if v_tem and not exists (select 1 from calendario_eventos where turma_id = p_turma and status = 'pendente' and acao = 'cancelar') then
      insert into calendario_eventos (turma_id, acao) values (p_turma, 'cancelar');
    end if;
  end if;
end $$;

create or replace function public.calendario_para_processar(p_limite integer default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_conta text := coalesce(nullif(trim((select valor::jsonb ->> 0 from parametros where chave = 'calendario_conta')), ''), 'me');
begin
  update calendario_eventos set status = 'pendente' where status = 'processando' and processado_em < now() - interval '15 minutes';
  -- Atualização de turma que já começou não sai mais (evita aviso depois do treinamento).
  update calendario_eventos e set status = 'descartado', processado_em = now() where e.status = 'pendente' and e.acao in ('criar', 'atualizar')
    and exists (select 1 from turmas t where t.id = e.turma_id and (t.status in ('realizada', 'encerrada') or lower(app.periodo_turma(t.id)) <= now()));
  update calendario_eventos e set status = 'descartado', processado_em = now() where e.status = 'pendente' and e.acao = 'cancelar'
    and not exists (select 1 from turmas t where t.id = e.turma_id and t.outlook_evento_id is not null)
    and not exists (select 1 from calendario_eventos o where o.turma_id = e.turma_id and o.status = 'processando');
  with fila as (
    select distinct on (e.turma_id) e.id from calendario_eventos e join turmas t on t.id = e.turma_id
    where e.status = 'pendente'
      and not exists (select 1 from calendario_eventos o where o.turma_id = e.turma_id and o.status = 'processando')
      and (e.acao = 'criar' or t.outlook_evento_id is not null)
    order by e.turma_id, e.criado_em, e.id
  ), escolhidos as (
    update calendario_eventos e set status = 'processando', processado_em = now(),
      online = (select app.eh_online(t.sala) from turmas t where t.id = e.turma_id),
      conta = case when e.acao = 'criar' then v_conta else (select coalesce(t.outlook_conta, 'me') from turmas t where t.id = e.turma_id) end
    where e.id in (select id from fila order by id limit p_limite) returning e.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'acao', e.acao, 'evento_id', t.outlook_evento_id,
      'conta', e.conta,
      'caminho', case when e.conta = 'me' then 'me' else 'users/' || e.conta end,
      'online', e.online,
      'local', case when e.online then 'Microsoft Teams' else coalesce(nullif(trim(t.sala), ''), 'Sala a definir') end,
      'assunto', 'Treinamento: ' || tr.nome,
      'inicio', to_char(lower(app.periodo_turma(t.id)) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS'),
      'fim', to_char(upper(app.periodo_turma(t.id)) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS'),
      'fuso', 'America/Sao_Paulo',
      'corpo_html', case when e.online then
          '<p>Treinamento <b>' || app.escapar_html(tr.nome) || '</b>, online pelo Microsoft Teams.</p><p>Instrutor: '
          || app.escapar_html(coalesce((select nome from usuarios u where lower(u.email) = lower(t.instrutor_email)), t.instrutor_email, ''))
          || '<br>Carga horária: ' || tr.carga_minutos || ' minutos</p><p>Use o link do Teams deste convite para entrar no horário marcado.</p>'
        else
          '<p>Treinamento <b>' || app.escapar_html(tr.nome) || '</b>, presencial.</p><p>Sala: '
          || app.escapar_html(coalesce(nullif(trim(t.sala), ''), 'a definir. O convite é atualizado quando a sala for escolhida'))
          || '<br>Carga horária: ' || tr.carga_minutos || ' minutos</p><p>Você é o instrutor desta turma. Este evento reserva a sua agenda e é atualizado sozinho se a turma mudar.</p>'
        end,
      'participantes', (
        select coalesce(jsonb_agg(jsonb_build_object('email', x.email, 'nome', x.nome, 'tipo', x.tipo) order by x.tipo, x.nome), '[]') from (
          select lower(t.instrutor_email) email, coalesce((select nome from usuarios u where lower(u.email) = lower(t.instrutor_email)), t.instrutor_email) nome, 'required' tipo
          where t.instrutor_email is not null
          union
          select lower(c.email), c.nome, 'required' from turma_participantes p join colaboradores c on c.id = p.colaborador_id
          where e.online and t.status = 'convite_enviado'
            and p.turma_id = t.id and p.situacao in ('convocado', 'a_validar', 'presente', 'ausente') and c.email ~ '@' and lower(c.email) <> lower(coalesce(t.instrutor_email, ''))
        ) x)
    ) order by e.id), '[]') into v
  from escolhidos e join turmas t on t.id = e.turma_id join treinamentos tr on tr.id = t.treinamento_id;
  return v;
end $$;
