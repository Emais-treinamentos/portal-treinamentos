-- Dashboard com filtro de mês: o consolidado continua como antes; ao escolher um mês, os números de período
-- (hora-homem, turmas e presenças realizadas, remarcações e recusas) passam a ser só daquele mês.
-- Os números de situação (conformidade, pendências, colaboradores ativos) são sempre a posição de hoje.

-- Hora-homem, turmas e presenças: consolidado (tudo) ou só o mês escolhido, pela data da turma.
create or replace function public.indicadores_periodo(p_mes date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_ini date := date_trunc('month', p_mes)::date; v_fim date := (date_trunc('month', p_mes) + interval '1 month')::date;
begin
  if not app.le_tudo() then raise exception 'Sem acesso' using errcode = '42501'; end if;
  return (
    with x as (
      select t.id, tr.carga_minutos, tp.situacao from turmas t join turma_participantes tp on tp.turma_id = t.id join treinamentos tr on tr.id = t.treinamento_id
      where t.status in ('realizada', 'encerrada') and (p_mes is null or (t.data >= v_ini and t.data < v_fim))
    )
    select jsonb_build_object(
      'mes', p_mes,
      'horas_homem', coalesce((select sum(carga_minutos) from x where situacao = 'presente'), 0) / 60.0,
      'turmas', (select count(distinct id) from x),
      'presencas', (select count(*) from x where situacao = 'presente'),
      'ausencias', (select count(*) from x where situacao = 'ausente')
    )
  );
end $$;
revoke all on function public.indicadores_periodo(date) from public, anon;
grant execute on function public.indicadores_periodo(date) to authenticated;

drop function if exists public.indicador_remarcacoes(integer);
create or replace function public.indicador_remarcacoes(p_dias integer default 365, p_mes date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_desde timestamptz := case when p_mes is null then now() - make_interval(days => greatest(coalesce(p_dias, 365), 1))
                              else (date_trunc('month', p_mes)::date)::timestamp at time zone 'America/Sao_Paulo' end;
  v_ate timestamptz := case when p_mes is null then 'infinity'::timestamptz
                            else ((date_trunc('month', p_mes) + interval '1 month')::date)::timestamp at time zone 'America/Sao_Paulo' end;
begin
  perform app.exigir_admin();
  return (
    with mov as (
      select 'remarcacao' as tipo, lower(coalesce(u.email, '')) as email, s.solicitado_em as quando, s.status, s.resposta
      from turma_solicitacoes s left join usuarios u on u.id = s.solicitado_por
      where s.tipo in ('alteracao', 'nova_agenda') and s.solicitado_em >= v_desde and s.solicitado_em < v_ate and not s.fora_indicador
      union all
      select 'cancelamento', lower(t.instrutor_email), s.solicitado_em, s.status, s.resposta
      from turma_solicitacoes s join turmas t on t.id = s.turma_id join usuarios u on u.id = s.solicitado_por
      where s.tipo = 'cancelamento' and lower(u.email) = lower(t.instrutor_email) and s.solicitado_em >= v_desde and s.solicitado_em < v_ate and not s.fora_indicador
      union all
      select 'recusa', lower(e.depois->>'instrutor_email'), e.quando, null, null
      from eventos e
      where e.tabela = 'turmas' and e.acao = 'update' and e.quando >= v_desde and e.quando < v_ate
        and e.antes->>'status' = 'aguardando_instrutor' and e.depois->>'status' = 'precisa_replanejar'
        and e.depois->>'motivo_replanejamento' like 'Recusada pelo instrutor%'
    ), por as (
      select m.email,
        coalesce((select nome from usuarios u where lower(u.email) = m.email limit 1), nullif(m.email, ''), 'Não identificado') as instrutor,
        count(*) filter (where m.tipo = 'remarcacao') as remarcacoes,
        count(*) filter (where m.tipo = 'recusa') as recusas,
        count(*) filter (where m.tipo = 'cancelamento') as cancelamentos,
        count(*) as total, max(m.quando) as ultima,
        (select count(*) from turmas t where lower(t.instrutor_email) = m.email and t.status <> 'pendente' and coalesce(t.data::timestamp at time zone 'America/Sao_Paulo', t.criado_em) >= v_desde and coalesce(t.data::timestamp at time zone 'America/Sao_Paulo', t.criado_em) < v_ate) as turmas
      from mov m group by m.email
    )
    select jsonb_build_object(
      'dias', greatest(coalesce(p_dias, 365), 1),
      'mes', p_mes,
      'total', (select count(*) from mov),
      'remarcacoes', (select count(*) from mov where tipo = 'remarcacao'),
      'recusas', (select count(*) from mov where tipo = 'recusa'),
      'cancelamentos', (select count(*) from mov where tipo = 'cancelamento'),
      'dentro_prazo', (select count(*) from mov where tipo = 'remarcacao' and status = 'aprovada' and resposta like 'Remarcado pelo instrutor%'),
      'aprovadas', (select count(*) from mov where tipo = 'remarcacao' and status = 'aprovada' and coalesce(resposta, '') not like 'Remarcado pelo instrutor%'),
      'recusadas', (select count(*) from mov where tipo = 'remarcacao' and status = 'recusada'),
      'em_analise', (select count(*) from mov where tipo in ('remarcacao', 'cancelamento') and status = 'aberta'),
      'ranking', coalesce((select jsonb_agg(jsonb_build_object('instrutor', p.instrutor, 'remarcacoes', p.remarcacoes, 'recusas', p.recusas, 'cancelamentos', p.cancelamentos,
                             'total', p.total, 'turmas', greatest(p.turmas, p.total), 'ultima', p.ultima) order by p.total desc, p.ultima desc)
                           from (select * from por order by total desc, ultima desc limit 5) p), '[]'::jsonb)
    )
  );
end $$;

revoke all on function public.indicador_remarcacoes(integer, date) from public, anon;
grant execute on function public.indicador_remarcacoes(integer, date) to authenticated;
