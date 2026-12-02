-- Dashboard: quantas remarcações os instrutores fizeram e quem mais remarca.
-- Conta a remarcação feita pelo instrutor dentro do prazo e o pedido de outro horário enviado a Gente e Gestão.
create or replace function public.indicador_remarcacoes(p_dias integer default 365) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_desde timestamptz := now() - make_interval(days => greatest(coalesce(p_dias, 365), 1));
begin
  perform app.exigir_admin();
  return (
    with r as (
      select s.*, coalesce(u.nome, u.email, 'Não identificado') as instrutor, lower(coalesce(u.email, '')) as email
      from turma_solicitacoes s left join usuarios u on u.id = s.solicitado_por
      where s.tipo = 'alteracao' and s.solicitado_em >= v_desde
    ), por as (
      select r.instrutor, r.email, count(*) as remarcacoes, max(r.solicitado_em) as ultima,
        (select count(*) from turmas t where lower(t.instrutor_email) = r.email and t.status <> 'pendente' and t.criado_em >= v_desde) as turmas
      from r group by r.instrutor, r.email
    )
    select jsonb_build_object(
      'dias', greatest(coalesce(p_dias, 365), 1),
      'total', (select count(*) from r),
      'dentro_prazo', (select count(*) from r where status = 'aprovada' and resposta like 'Remarcado pelo instrutor%'),
      'aprovadas', (select count(*) from r where status = 'aprovada' and coalesce(resposta, '') not like 'Remarcado pelo instrutor%'),
      'recusadas', (select count(*) from r where status = 'recusada'),
      'em_analise', (select count(*) from r where status = 'aberta'),
      'ranking', coalesce((select jsonb_agg(jsonb_build_object('instrutor', p.instrutor, 'remarcacoes', p.remarcacoes, 'turmas', greatest(p.turmas, p.remarcacoes), 'ultima', p.ultima) order by p.remarcacoes desc, p.ultima desc)
                           from (select * from por order by remarcacoes desc, ultima desc limit 5) p), '[]'::jsonb)
    )
  );
end $$;
revoke all on function public.indicador_remarcacoes(integer) from public, anon;
grant execute on function public.indicador_remarcacoes(integer) to authenticated;
