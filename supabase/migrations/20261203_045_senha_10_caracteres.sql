-- Senha mais forte (mesma regra configurada no Supabase Auth): pelo menos 10 caracteres, com letras e números.
update modelos_email set corpo = replace(corpo, 'crie a sua senha, com pelo menos 8 caracteres.', 'crie a sua senha, com pelo menos 10 caracteres, usando letras e números.')
where tipo = 'acesso_portal' and corpo like '%crie a sua senha, com pelo menos 8 caracteres.%';
