-- Número de pendências ao lado de cada aba do menu, conforme o perfil que está em uso.
-- Gente e Gestão vê as abas de gestão; o instrutor vê as dele. Cada número segue o mesmo critério da própria tela.

create or replace function public.contar_pendencias_menu(p_perfil text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb := '{}'::jsonb; v_email text := app.meu_email();
begin
  if app.eh_admin() and coalesce(p_perfil, 'admin') = 'admin' then
    v := jsonb_build_object(
      -- Treinamentos com gente esperando turma.
      'planejar', (select count(*) from a_planejar()),
      -- Turmas esperando a confirmação do instrutor ou prontas para formalizar.
      'formalizar', (select count(*) from turmas t where app.etapa_turma(t.status, app.periodo_turma(t.id)) in ('aguardando_instrutor', 'formalizar')),
      -- Turmas que já aconteceram e ainda estão sem presença registrada.
      'acompanhar', (select count(*) from turmas t where app.etapa_turma(t.status, app.periodo_turma(t.id)) = 'presenca'),
      -- Listas de presença e termos enviados e ainda não assinados.
      'lista_presenca', (select count(*) from documentos_assinatura d join colaboradores c on c.id = d.colaborador_id where d.status = 'pendente' and c.ativo),
      -- Avaliações de eficácia já liberadas e não feitas.
      'eficacia', (select count(*) from eficacia_painel() e where e.situacao = 'a_avaliar'),
      -- Mudanças de cargo sem classificação.
      'reciclagem', (select count(*) from colaboradores c where c.ativo and app.precisa_classificar(c.id))
    );
  end if;
  if v_email is not null and coalesce(p_perfil, '') <> 'admin' then
    v := v || jsonb_build_object(
      'agenda', (select count(*) from turmas t where t.instrutor_email = v_email and t.status = 'aguardando_instrutor'),
      'presenca', (select count(*) from turmas t where t.instrutor_email = v_email and app.etapa_turma(t.status, app.periodo_turma(t.id)) = 'presenca')
    );
  end if;
  return v;
end $$;

revoke all on function public.contar_pendencias_menu(text) from public, anon;
grant execute on function public.contar_pendencias_menu(text) to authenticated;
