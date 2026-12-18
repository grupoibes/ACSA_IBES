create function app.tem_liberacao_troca_perfil()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.troca_perfil_liberacoes l
    where l.usuario_id = app.usuario_atual()
  );
$$;

revoke all on function app.tem_liberacao_troca_perfil() from public;
grant execute on function app.tem_liberacao_troca_perfil() to app_sessao;

create policy projeto_membros_leitura_troca_perfil
on public.projeto_membros
for select to app_sessao
using (usuario_id = app.usuario_atual() and app.tem_liberacao_troca_perfil());
