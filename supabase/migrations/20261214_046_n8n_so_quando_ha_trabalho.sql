-- O n8n deixa de olhar a fila de tempos em tempos. O banco avisa o n8n quando entra
-- e-mail ou pedido de Outlook na fila, e o fluxo roda só nessa hora.
--
-- Peças:
--   1. app.avisar_n8n(fluxo): chama o webhook do fluxo pelo pg_net, com chave secreta.
--      Um aviso por fluxo em cada transação, mesmo que entrem 30 e-mails de uma vez.
--   2. Gatilhos em notificacoes e calendario_eventos: avisam quando algo fica pendente.
--   3. app.verificar_filas(): roda a cada 10 minutos no pg_cron, dentro do banco, sem gastar
--      execução do n8n. Gera os lembretes por horário e só avisa o n8n se houver trabalho.
--   4. A fila de e-mails passa a reservar o que entregou ao n8n (reservado_em), para duas
--      execuções ao mesmo tempo não mandarem o mesmo e-mail duas vezes.
--
-- Os endereços dos webhooks e a chave ficam no Vault do Supabase, fora do repositório:
--   n8n_url_emails, n8n_url_calendario, n8n_chave_aviso

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
end $$;

-- 1. Aviso ao n8n
create or replace function app.avisar_n8n(p_fluxo text) returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_chave text;
begin
  if coalesce(current_setting('app.avisou_' || p_fluxo, true), '') = '1' then return; end if;
  perform set_config('app.avisou_' || p_fluxo, '1', true);
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'n8n_url_' || p_fluxo;
  select decrypted_secret into v_chave from vault.decrypted_secrets where name = 'n8n_chave_aviso';
  if coalesce(v_url, '') = '' then return; end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('fluxo', p_fluxo),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-portal-chave', coalesce(v_chave, '')),
    timeout_milliseconds := 5000);
exception when others then
  -- O aviso nunca pode travar o portal. Se falhar, a verificação de 10 em 10 minutos cobre.
  raise warning 'aviso ao n8n (%) falhou: %', p_fluxo, sqlerrm;
end $$;
revoke all on function app.avisar_n8n(text) from public, anon, authenticated;

-- 2. Gatilhos
create or replace function app.gatilho_aviso_emails() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from novos where status = 'pendente') then perform app.avisar_n8n('emails'); end if;
  elsif exists (select 1 from novos n join antigos o on o.id = n.id where n.status = 'pendente' and o.status <> 'pendente') then
    perform app.avisar_n8n('emails');
  end if;
  return null;
end $$;

create or replace function app.gatilho_aviso_calendario() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from novos where status = 'pendente') then perform app.avisar_n8n('calendario'); end if;
  elsif exists (select 1 from novos n join antigos o on o.id = n.id where n.status = 'pendente' and o.status <> 'pendente') then
    perform app.avisar_n8n('calendario');
  end if;
  return null;
end $$;
revoke all on function app.gatilho_aviso_emails() from public, anon, authenticated;
revoke all on function app.gatilho_aviso_calendario() from public, anon, authenticated;

drop trigger if exists aviso_n8n_inclui on public.notificacoes;
drop trigger if exists aviso_n8n_altera on public.notificacoes;
create trigger aviso_n8n_inclui after insert on public.notificacoes referencing new table as novos
  for each statement execute function app.gatilho_aviso_emails();
create trigger aviso_n8n_altera after update on public.notificacoes referencing new table as novos old table as antigos
  for each statement execute function app.gatilho_aviso_emails();

drop trigger if exists aviso_n8n_inclui on public.calendario_eventos;
drop trigger if exists aviso_n8n_altera on public.calendario_eventos;
create trigger aviso_n8n_inclui after insert on public.calendario_eventos referencing new table as novos
  for each statement execute function app.gatilho_aviso_calendario();
create trigger aviso_n8n_altera after update on public.calendario_eventos referencing new table as novos old table as antigos
  for each statement execute function app.gatilho_aviso_calendario();

-- 4. Reserva na fila de e-mails
alter table public.notificacoes add column if not exists reservado_em timestamptz;

create or replace function public.notificacoes_para_envio(p_limite integer default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_ids uuid[]; v_acessos integer := coalesce(app.param_int('acessos_por_rodada'), 20);
begin
  perform rotina_diaria();
  perform app.gerar_avisos_por_horario();
  update notificacoes n set status = 'cancelada', erro = 'Modelo de e-mail desligado'
    where n.status in ('pendente', 'erro') and not exists (select 1 from modelos_email m where m.tipo = n.tipo and m.ativo);
  update notificacoes n set status = 'cancelada', erro = 'O treinamento já começou'
    where n.tipo in ('lembrete_1h', 'lembrete_1h_colaborador', 'convocacao_colaborador', 'alteracao_colaborador') and n.status in ('pendente', 'erro') and lower(app.periodo_turma(n.turma_id)) <= now();
  update notificacoes n set status = 'cancelada', erro = 'Acesso desativado antes do envio'
    where n.tipo = 'acesso_portal' and n.status in ('pendente', 'erro') and not exists (select 1 from usuarios u where lower(u.email) = n.destinatario and u.ativo);
  with fila as (
    select n.id, n.tipo, n.criado_em,
           row_number() over (partition by n.tipo = 'acesso_portal' order by n.criado_em) as pos
    from notificacoes n
    where (n.status = 'pendente' or (n.status = 'erro' and n.tentativas < 3))
      and (n.reservado_em is null or n.reservado_em < now() - interval '15 minutes')
  )
  select array_agg(y.id order by y.grupo, y.criado_em) into v_ids from (
    select * from (
      select f.id, f.criado_em, 0 as grupo from fila f where f.tipo <> 'acesso_portal'
      union all
      select f.id, f.criado_em, 1 from fila f where f.tipo = 'acesso_portal' and f.pos <= v_acessos
    ) z order by z.grupo, z.criado_em limit p_limite) y;
  if v_ids is null then return '[]'; end if;
  update notificacoes set reservado_em = now() where id = any(v_ids);
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'tipo', x.tipo, 'destinatario', x.destinatario, 'tentativas', x.tentativas)
           || case when x.tipo = 'acesso_portal' then app.montar_email_acesso(x.destinatario) else app.montar_email(x.tipo, x.turma_id) end
           order by o.ord), '[]') into v
  from unnest(v_ids) with ordinality o(id, ord) join notificacoes x on x.id = o.id;
  return v;
end $$;
revoke all on function public.notificacoes_para_envio(integer) from public, anon, authenticated;
grant execute on function public.notificacoes_para_envio(integer) to service_role;

create or replace function public.registrar_envio(p_notificacao uuid, p_ok boolean, p_erro text default null, p_evento_id text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  update notificacoes set status = case when p_ok then 'enviada'::status_notificacao else 'erro'::status_notificacao end,
    tentativas = tentativas + 1, erro = p_erro, enviado_em = case when p_ok then now() end, reservado_em = null
  where id = p_notificacao;
  if p_evento_id is not null then update turmas set outlook_evento_id = p_evento_id where id = (select turma_id from notificacoes where id = p_notificacao); end if;
end $$;

-- 3. Verificação de 10 em 10 minutos, dentro do banco
create or replace function app.verificar_filas() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emails boolean; v_cal boolean;
begin
  perform rotina_diaria();
  perform app.gerar_avisos_por_horario();
  select exists (select 1 from notificacoes n
    where (n.status = 'pendente' or (n.status = 'erro' and n.tentativas < 3))
      and (n.reservado_em is null or n.reservado_em < now() - interval '15 minutes')) into v_emails;
  select exists (select 1 from calendario_eventos e join turmas t on t.id = e.turma_id
    where (e.status = 'pendente' and (e.acao = 'criar' or t.outlook_evento_id is not null or e.acao = 'cancelar'))
       or (e.status = 'processando' and e.processado_em < now() - interval '15 minutes')) into v_cal;
  if v_emails then perform app.avisar_n8n('emails'); end if;
  if v_cal then perform app.avisar_n8n('calendario'); end if;
  return jsonb_build_object('emails', v_emails, 'calendario', v_cal);
end $$;
revoke all on function app.verificar_filas() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('portal-verificar-filas', '*/10 * * * *', 'select app.verificar_filas()');
  end if;
end $$;
