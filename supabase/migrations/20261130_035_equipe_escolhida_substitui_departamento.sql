-- Equipe do gestor: quando há colaboradores escolhidos no acesso, o gestor vê só eles.
-- Os departamentos marcados valem apenas para o gestor que não tem ninguém escolhido.

create or replace function app.gestor_tem_equipe_escolhida() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from usuarios_colaboradores e join colaboradores c on c.id = e.colaborador_id where e.usuario_id = auth.uid() and c.ativo) $$;

create or replace function app.pode_ver_colaborador(p_colaborador uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app.le_tudo() or p_colaborador = app.meu_colaborador()
    or app.gestor_do_colaborador(p_colaborador)
    or (not app.gestor_tem_equipe_escolhida()
        and exists (select 1 from colaboradores c where c.id = p_colaborador and app.gestor_do_departamento(c.departamento_id))) $$;
