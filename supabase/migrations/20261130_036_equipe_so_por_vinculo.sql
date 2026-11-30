-- Equipe do gestor segue o organograma: ele vê só quem foi vinculado a ele no acesso.
-- Departamento marcado não dá mais visão da equipe. Sem vínculo, o gestor não vê ninguém além de si.
create or replace function app.pode_ver_colaborador(p_colaborador uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app.le_tudo() or p_colaborador = app.meu_colaborador() or app.gestor_do_colaborador(p_colaborador) $$;

-- Assinatura pelo portal a partir das admissões de 09/11/2026.
update public.parametros set valor = '2026-11-09' where chave = 'assinatura_portal_desde';
