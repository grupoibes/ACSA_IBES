-- Fecha o schema public para a Data API do Supabase (PostgREST e GraphQL).
-- O app acessa o banco só pelo servidor, com pg, e troca para app_sessao em cada transação.
-- Os papéis anon e authenticated, usados pela chave pública, não precisam de nenhum acesso.
-- Em um Postgres sem esses papéis (db/test/aplicar.sh), o bloco não faz nada.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon')
     and exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on all tables in schema public from anon, authenticated;
    revoke all on all sequences in schema public from anon, authenticated;
    revoke all on all functions in schema public from anon, authenticated;
    revoke execute on all functions in schema public from public;

    -- Objetos criados depois por esta mesma role (postgres) também nascem fechados.
    alter default privileges in schema public revoke all on tables from anon, authenticated;
    alter default privileges in schema public revoke all on sequences from anon, authenticated;
    alter default privileges in schema public revoke all on functions from anon, authenticated;
    alter default privileges in schema public revoke execute on functions from public;

    revoke usage on schema public from anon, authenticated;
  end if;
end;
$$;
