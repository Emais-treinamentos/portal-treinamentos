-- Reforço de segurança (auditoria de 03/12/2026). Nada muda para quem usa o portal logado.
-- 1) Visitante sem login não executa nenhuma função do portal. Hoje todas já recusavam por dentro;
--    agora o banco nem deixa chamar.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as assinatura from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
             and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('revoke execute on function %s from public, anon', f.assinatura);
    execute format('grant execute on function %s to authenticated, service_role', f.assinatura);
  end loop;
end $$;

-- 2) Visitante sem login não tem permissão em nenhuma tabela (RLS já bloqueava as linhas).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
-- Tabelas e funções criadas no futuro também nascem fechadas para visitante.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon;

-- 3) Funções auxiliares com caminho de busca fixo (aviso do verificador do Supabase).
alter function app.validar_parametro set search_path = public;
alter function app.escapar_html set search_path = public;
alter function app.validar_modelo_email set search_path = public;
alter function app.eh_online set search_path = public;
alter function app.sala_sem_conflito set search_path = public;
