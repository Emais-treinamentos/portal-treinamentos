-- A conferência de 10 em 10 minutos chamava o n8n toda vez que a fila tinha algo parado.
-- Com o n8n sem cota, a fila nunca esvazia e o n8n era chamado a cada 10 minutos.
-- Agora a conferência só volta a chamar por uma fila parada depois de 1 hora do último aviso.
-- Item novo na fila continua avisando na hora, pelos gatilhos.

create table if not exists app.avisos_n8n (
  fluxo text primary key,
  ultimo_em timestamptz not null
);
revoke all on app.avisos_n8n from public, anon, authenticated;

create or replace function app.avisar_n8n(p_fluxo text) returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_chave text;
begin
  if coalesce(current_setting('app.avisou_' || p_fluxo, true), '') = '1' then return; end if;
  perform set_config('app.avisou_' || p_fluxo, '1', true);
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'n8n_url_' || p_fluxo;
  select decrypted_secret into v_chave from vault.decrypted_secrets where name = 'n8n_chave_aviso';
  if coalesce(v_url, '') = '' then return; end if;
  insert into app.avisos_n8n (fluxo, ultimo_em) values (p_fluxo, now())
    on conflict (fluxo) do update set ultimo_em = excluded.ultimo_em;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('fluxo', p_fluxo),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-portal-chave', coalesce(v_chave, '')),
    timeout_milliseconds := 5000);
exception when others then
  raise warning 'aviso ao n8n (%) falhou: %', p_fluxo, sqlerrm;
end $$;
revoke all on function app.avisar_n8n(text) from public, anon, authenticated;

create or replace function app.pode_insistir(p_fluxo text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from app.avisos_n8n where fluxo = p_fluxo and ultimo_em > now() - interval '1 hour')
$$;
revoke all on function app.pode_insistir(text) from public, anon, authenticated;

create or replace function app.verificar_filas() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emails boolean; v_cal boolean;
  -- Lido antes da rotina: aviso que a própria rotina disparar não conta como insistência.
  v_pode_emails boolean := app.pode_insistir('emails');
  v_pode_cal boolean := app.pode_insistir('calendario');
begin
  perform rotina_diaria();
  perform app.gerar_avisos_por_horario();
  select exists (select 1 from notificacoes n
    where (n.status = 'pendente' or (n.status = 'erro' and n.tentativas < 3))
      and (n.reservado_em is null or n.reservado_em < now() - interval '15 minutes')) into v_emails;
  select exists (select 1 from calendario_eventos e join turmas t on t.id = e.turma_id
    where (e.status = 'pendente' and (e.acao = 'criar' or t.outlook_evento_id is not null or e.acao = 'cancelar'))
       or (e.status = 'processando' and e.processado_em < now() - interval '15 minutes')) into v_cal;
  v_emails := v_emails and v_pode_emails;
  v_cal := v_cal and v_pode_cal;
  if v_emails then perform app.avisar_n8n('emails'); end if;
  if v_cal then perform app.avisar_n8n('calendario'); end if;
  return jsonb_build_object('emails', v_emails, 'calendario', v_cal);
end $$;
revoke all on function app.verificar_filas() from public, anon, authenticated;

-- Os avisos de hoje já contam: a próxima insistência só sai 1 hora depois do último.
insert into app.avisos_n8n (fluxo, ultimo_em)
select x.fluxo, now() from (values ('emails'), ('calendario')) x(fluxo)
on conflict (fluxo) do update set ultimo_em = excluded.ultimo_em;
