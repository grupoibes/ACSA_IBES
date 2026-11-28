-- Bucket privado dos documentos dos projetos (src/lib/documentos/storage.ts).
-- O app acessa só pelo servidor, com a service role, e entrega URL assinada de 120 s.
-- file_size_limit segue LIMITE_BUCKET_BYTES (500 MB, provisório). O limite de 25 MB por
-- arquivo novo e a lista de extensões ficam na aplicação (src/lib/documentos/regras.ts).
-- Em um Postgres sem o schema storage (db/test/aplicar.sh), o bloco não faz nada.

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage')
     and to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('documentos', 'documentos', false, 500 * 1024 * 1024)
    on conflict (id) do update
      set public = false,
          file_size_limit = excluded.file_size_limit;
  end if;
end;
$$;
