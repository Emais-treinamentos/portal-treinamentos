-- O n8n roda só quando cai envio ou pedido na fila do Supabase.
-- A conferência de 10 em 10 minutos (pg_cron, dentro do banco) só gera os lembretes por horário.
-- Lembrete gerado entra na fila e o gatilho chama o n8n na hora.
-- Sobras (erro para tentar de novo, item travado) saem junto no próximo envio.
-- Uma rodada por dia, às 8h, chama o n8n só se ainda sobrar algo na fila.

create or replace function app.verificar_filas() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform rotina_diaria();
  perform app.gerar_avisos_por_horario();
  return jsonb_build_object('emails', false, 'calendario', false);
end $$;
revoke all on function app.verificar_filas() from public, anon, authenticated;

create or replace function app.insistir_filas() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emails boolean; v_cal boolean;
begin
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
revoke all on function app.insistir_filas() from public, anon, authenticated;

drop function if exists app.pode_insistir(text);

-- 11h UTC = 8h em Brasília
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('portal-sobras-8h', '0 11 * * *', 'select app.insistir_filas()');
  end if;
end $$;
