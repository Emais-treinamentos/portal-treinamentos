-- Pedidos feitos em teste ficam no histórico da turma, mas não contam no indicador de remarcações e recusas.
alter table turma_solicitacoes add column if not exists fora_indicador boolean not null default false;
-- Teste de 11/11/2026 (pedido de cancelamento do KIT de Mapeamento de 16/09), confirmado por Gente e Gestão em 02/12.
update turma_solicitacoes set fora_indicador = true where id = 'bff0041a-848c-40be-a326-65df307d0963';

create or replace function public.indicador_remarcacoes(p_dias integer default 365) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_desde timestamptz := now() - make_interval(days => greatest(coalesce(p_dias, 365), 1));
begin
  perform app.exigir_admin();
  return (
    with mov as (
      select 'remarcacao' as tipo, lower(coalesce(u.email, '')) as email, s.solicitado_em as quando, s.status, s.resposta
      from turma_solicitacoes s left join usuarios u on u.id = s.solicitado_por
      where s.tipo in ('alteracao', 'nova_agenda') and s.solicitado_em >= v_desde and not s.fora_indicador
      union all
      select 'cancelamento', lower(t.instrutor_email), s.solicitado_em, s.status, s.resposta
      from turma_solicitacoes s join turmas t on t.id = s.turma_id join usuarios u on u.id = s.solicitado_por
      where s.tipo = 'cancelamento' and lower(u.email) = lower(t.instrutor_email) and s.solicitado_em >= v_desde and not s.fora_indicador
      union all
      select 'recusa', lower(e.depois->>'instrutor_email'), e.quando, null, null
      from eventos e
      where e.tabela = 'turmas' and e.acao = 'update' and e.quando >= v_desde
        and e.antes->>'status' = 'aguardando_instrutor' and e.depois->>'status' = 'precisa_replanejar'
        and e.depois->>'motivo_replanejamento' like 'Recusada pelo instrutor%'
    ), por as (
      select m.email,
        coalesce((select nome from usuarios u where lower(u.email) = m.email limit 1), nullif(m.email, ''), 'Não identificado') as instrutor,
        count(*) filter (where m.tipo = 'remarcacao') as remarcacoes,
        count(*) filter (where m.tipo = 'recusa') as recusas,
        count(*) filter (where m.tipo = 'cancelamento') as cancelamentos,
        count(*) as total, max(m.quando) as ultima,
        (select count(*) from turmas t where lower(t.instrutor_email) = m.email and t.status <> 'pendente' and t.criado_em >= v_desde) as turmas
      from mov m group by m.email
    )
    select jsonb_build_object(
      'dias', greatest(coalesce(p_dias, 365), 1),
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
