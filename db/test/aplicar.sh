#!/bin/sh
set -eu
dropdb --if-exists certificacao_ibes
createdb certificacao_ibes
for arquivo in supabase/migrations/*.sql; do
  psql -v ON_ERROR_STOP=1 -d certificacao_ibes -f "$arquivo"
done
psql -v ON_ERROR_STOP=1 -d certificacao_ibes -f db/test/decisoes.sql
psql -v ON_ERROR_STOP=1 -d certificacao_ibes -f db/test/v051.sql
psql -v ON_ERROR_STOP=1 -d certificacao_ibes -f db/test/v052.sql
psql -v ON_ERROR_STOP=1 -d certificacao_ibes -f db/test/v053.sql
psql -v ON_ERROR_STOP=1 -d certificacao_ibes -f db/test/v054.sql
psql -v ON_ERROR_STOP=1 -d certificacao_ibes -f db/test/v055.sql
echo "migrações e decisões de 26/10, 27/10, 02/11 e 09/11 ok"
