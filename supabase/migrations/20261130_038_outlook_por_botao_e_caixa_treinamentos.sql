-- Convite no Outlook do instrutor: sai quando ele clica em "Inserir no meu Outlook", não mais sozinho na confirmação.
-- Depois de criado, o convite continua acompanhando a turma (data, horário, sala, instrutor, cancelamento).
-- Turma no Teams segue como antes: o convite com os participantes sai sozinho na formalização.
-- Os convites passam a sair da agenda da caixa compartilhada treinamentos@emais.com (parâmetro calendario_conta).

alter table turmas add column if not exists outlook_solicitado_em timestamptz;
alter table turmas add column if not exists outlook_conta text;
alter table calendario_eventos add column if not exists conta text;
-- Eventos que já existem foram criados na agenda da própria conta da credencial.
update turmas set outlook_conta = 'me' where outlook_evento_id is not null and outlook_conta is null;
-- Os três convites presenciais criados sozinhos hoje contam como pedidos: continuam atualizando.
update turmas set outlook_solicitado_em = now() where outlook_evento_id is not null and outlook_solicitado_em is null and not coalesce(outlook_online, false);

insert into public.parametros (chave, valor, descricao, rotulo, grupo, tipo, ordem)
values ('calendario_conta', '["treinamentos@emais.com"]',
  'Agenda de onde saem os convites do Outlook. Precisa ser uma caixa a que a conta do n8n tem acesso.',
  'Convites do Outlook saem de', null, 'lista', 900)
on conflict (chave) do nothing;

create or replace function app.sincronizar_calendario(p_turma uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t turmas; v_quer boolean; v_tem boolean;
begin
  select * into t from turmas where id = p_turma;
  if not found or t.status in ('realizada', 'encerrada') then return; end if;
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

-- Botão do instrutor (ou de Gente e Gestão) para colocar a turma no Outlook.
create or replace function public.inserir_no_outlook(p_turma uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t turmas;
begin
  select * into t from turmas where id = p_turma;
  if not found then raise exception 'Turma não encontrada'; end if;
  if not (app.eh_admin() or lower(t.instrutor_email) = lower(app.meu_email())) then raise exception 'Só o instrutor da turma pode inserir no Outlook' using errcode = '42501'; end if;
  if t.status not in ('agenda_confirmada', 'convite_enviado') or app.periodo_turma(t.id) is null then raise exception 'A turma precisa estar com a agenda confirmada'; end if;
  update turmas set outlook_solicitado_em = coalesce(outlook_solicitado_em, now()) where id = p_turma;
  perform app.sincronizar_calendario(p_turma);
end $$;
revoke all on function public.inserir_no_outlook(uuid) from public, anon;
grant execute on function public.inserir_no_outlook(uuid) to authenticated;

create or replace function public.calendario_para_processar(p_limite integer default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_conta text := coalesce(nullif(trim((select valor::jsonb ->> 0 from parametros where chave = 'calendario_conta')), ''), 'me');
begin
  update calendario_eventos set status = 'pendente' where status = 'processando' and processado_em < now() - interval '15 minutes';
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
    if e.acao = 'criar' then
      update turmas set outlook_evento_id = p_evento_id, link_reuniao = case when e.online then p_link end,
        outlook_online = coalesce(e.online, false), outlook_conta = coalesce(e.conta, 'me') where id = e.turma_id;
    elsif e.acao = 'atualizar' then update turmas set link_reuniao = case when outlook_online then coalesce(p_link, link_reuniao) end where id = e.turma_id;
    else
      -- Cancelado: se a turma voltar a ser confirmada, o instrutor pede de novo pelo botão.
      update turmas set outlook_evento_id = null, link_reuniao = null, outlook_online = null, outlook_conta = null,
        outlook_solicitado_em = case when exists (select 1 from calendario_eventos o where o.turma_id = e.turma_id and o.status = 'pendente' and o.acao = 'criar') then outlook_solicitado_em end
      where id = e.turma_id;
    end if;
    update calendario_eventos set status = 'feito', erro = null, processado_em = now() where id = p_id;
  else
    update calendario_eventos set tentativas = tentativas + 1, erro = left(p_erro, 500), processado_em = now(),
      status = case when tentativas + 1 >= 3 then 'erro' else 'pendente' end where id = p_id;
  end if;
end $$;
