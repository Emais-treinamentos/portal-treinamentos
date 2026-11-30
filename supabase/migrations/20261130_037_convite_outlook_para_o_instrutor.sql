-- Convite no Outlook do instrutor assim que ele confirma a agenda, em toda turma (presencial ou Teams).
-- Presencial: só o instrutor, para travar a agenda dele. Teams: na formalização entram os participantes e o link, como antes.
-- O evento acompanha a turma: muda data, horário, sala ou instrutor, o convite é atualizado; cancelou ou voltou para replanejar, é cancelado.
-- Turma realizada ou encerrada mantém o evento, sem aviso nenhum.

alter table turmas add column if not exists outlook_online boolean;
update turmas set outlook_online = true where outlook_evento_id is not null and outlook_online is null;
alter table calendario_eventos add column if not exists online boolean;

create or replace function app.sincronizar_calendario(p_turma uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t turmas; v_quer boolean; v_tem boolean;
begin
  select * into t from turmas where id = p_turma;
  if not found or t.status in ('realizada', 'encerrada') then return; end if;
  v_quer := t.status in ('agenda_confirmada', 'convite_enviado') and t.instrutor_email is not null and app.periodo_turma(t.id) is not null;
  v_tem := t.outlook_evento_id is not null
    or exists (select 1 from calendario_eventos where turma_id = p_turma and acao = 'criar' and status = 'processando');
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
    -- Evento sendo refeito: o criar que já está na fila leva os dados atuais.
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

create or replace function app.gatilho_calendario_turma() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('agenda_confirmada', 'convite_enviado') or old.status in ('agenda_confirmada', 'convite_enviado') or new.outlook_evento_id is not null then
    perform app.sincronizar_calendario(new.id);
  end if;
  return null;
end $$;

-- Participantes só entram no convite da turma no Teams.
create or replace function app.gatilho_calendario_participante() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_turma uuid := coalesce(new.turma_id, old.turma_id);
begin
  if tg_op = 'UPDATE' and old.situacao is not distinct from new.situacao then return null; end if;
  if exists (select 1 from turmas where id = v_turma and status = 'convite_enviado' and app.eh_online(sala)) then
    perform app.sincronizar_calendario(v_turma);
  end if;
  return null;
end $$;

create or replace function public.calendario_para_processar(p_limite integer default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  update calendario_eventos set status = 'pendente' where status = 'processando' and processado_em < now() - interval '15 minutes';
  -- Cancelar o que nunca chegou ao Outlook não tem o que fazer.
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
      online = (select app.eh_online(t.sala) from turmas t where t.id = e.turma_id)
    where e.id in (select id from fila order by id limit p_limite) returning e.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'acao', e.acao, 'evento_id', t.outlook_evento_id,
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
            and p.turma_id = t.id and p.situacao = 'convocado' and c.email ~ '@' and lower(c.email) <> lower(coalesce(t.instrutor_email, ''))
        ) x)
    ) order by e.id), '[]') into v
  from escolhidos e join turmas t on t.id = e.turma_id join treinamentos tr on tr.id = t.treinamento_id;
  return v;
end $$;

create or replace function public.registrar_calendario(p_id bigint, p_ok boolean, p_erro text default null, p_evento_id text default null, p_link text default null) returns void
language plpgsql security definer set search_path = public as $$
declare e calendario_eventos;
begin
  select * into e from calendario_eventos where id = p_id for update;
  if not found then return; end if;
  if p_ok then
    if e.acao = 'criar' then update turmas set outlook_evento_id = p_evento_id, link_reuniao = case when e.online then p_link end, outlook_online = coalesce(e.online, false) where id = e.turma_id;
    elsif e.acao = 'atualizar' then update turmas set link_reuniao = case when outlook_online then coalesce(p_link, link_reuniao) end where id = e.turma_id;
    else update turmas set outlook_evento_id = null, link_reuniao = null, outlook_online = null where id = e.turma_id; end if;
    -- O que mudou durante o processamento já entrou na fila pelos gatilhos.
    update calendario_eventos set status = 'feito', erro = null, processado_em = now() where id = p_id;
  else
    update calendario_eventos set tentativas = tentativas + 1, erro = left(p_erro, 500), processado_em = now(),
      status = case when tentativas + 1 >= 3 then 'erro' else 'pendente' end where id = p_id;
  end if;
end $$;
