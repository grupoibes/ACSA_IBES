-- Liga cada linha de usuarios a uma conta do Supabase Auth (auth.users).
-- O cadastro continua em usuarios (app.cadastrar_usuario). O IBES convida por e-mail e,
-- no primeiro login, o servidor liga a conta ao usuário pelo e-mail.
-- O perfil vem sempre de usuarios.perfil, nunca do navegador.

alter table usuarios add column if not exists auth_id uuid;

create unique index if not exists usuarios_auth_id_unico on usuarios (auth_id) where auth_id is not null;
create unique index if not exists usuarios_email_unico on usuarios (lower(btrim(email))) where email is not null;

comment on column usuarios.auth_id is
  'Conta do Supabase Auth. Preenchida no primeiro login pelo e-mail. Nula na amostra e no modo sem banco.';

-- No Supabase, a conta apagada em auth.users solta o vínculo. Sem o schema auth (db/test), não há FK.
do $$
begin
  if to_regclass('auth.users') is not null
     and not exists (select 1 from pg_constraint where conname = 'usuarios_auth_id_fk') then
    alter table usuarios
      add constraint usuarios_auth_id_fk foreign key (auth_id) references auth.users (id) on delete set null;
  end if;
end;
$$;

-- Usada só pelo servidor (papel postgres), antes de trocar para app_sessao.
create or replace function app.usuario_da_conta(p_auth uuid, p_email text)
returns table (id uuid, nome text, perfil text, ativo boolean)
language plpgsql
security definer
set search_path = public, app
as $$
begin
  if p_auth is null then
    return;
  end if;

  if not exists (select 1 from usuarios u where u.auth_id = p_auth)
     and length(btrim(coalesce(p_email, ''))) > 0 then
    update usuarios u
    set auth_id = p_auth
    where u.auth_id is null
      and lower(btrim(u.email)) = lower(btrim(p_email));
  end if;

  return query
  select u.id, u.nome, u.perfil, u.ativo
  from usuarios u
  where u.auth_id = p_auth;
end;
$$;

revoke all on function app.usuario_da_conta(uuid, text) from public;
