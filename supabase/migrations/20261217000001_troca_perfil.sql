-- Somente o operador do banco concede a troca de perfil. As contas do app
-- podem atuar com o perfil selecionado, mas não podem conceder essa capacidade.
create table app.troca_perfil_liberacoes (
  usuario_id uuid primary key references public.usuarios(id) on delete cascade
);

revoke all on app.troca_perfil_liberacoes from public, app_sessao;
alter table app.troca_perfil_liberacoes enable row level security;

-- A filiação automática permite que os perfis de cliente usem as mesmas
-- verificações de projeto dos demais clientes. A revogação remove só estes vínculos.
alter table public.projeto_membros
  add column liberacao_troca_perfil uuid
    references app.troca_perfil_liberacoes(usuario_id) on delete cascade,
  add constraint projeto_membros_liberacao_da_conta
    check (liberacao_troca_perfil is null or liberacao_troca_perfil = usuario_id);

create function app.vincular_projetos_liberados()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261217, 1);
  if tg_table_schema = 'app' then
    insert into public.projeto_membros (usuario_id, projeto_id, perfil, liberacao_troca_perfil)
    select new.usuario_id, p.id, 'avaliador_ibes', new.usuario_id
    from public.projetos p
    on conflict (usuario_id, projeto_id) do nothing;
  else
    insert into public.projeto_membros (usuario_id, projeto_id, perfil, liberacao_troca_perfil)
    select l.usuario_id, new.id, 'avaliador_ibes', l.usuario_id
    from app.troca_perfil_liberacoes l
    on conflict (usuario_id, projeto_id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function app.vincular_projetos_liberados() from public, app_sessao;

do $$
declare
  papel text;
begin
  for papel in select rolname from pg_roles where rolname in ('anon', 'authenticated') loop
    execute format('revoke all on app.troca_perfil_liberacoes from %I', papel);
    execute format('revoke all on function app.vincular_projetos_liberados() from %I', papel);
  end loop;
end;
$$;

create trigger troca_perfil_vincular_projetos
after insert on app.troca_perfil_liberacoes
for each row execute function app.vincular_projetos_liberados();

create trigger projetos_vincular_troca_perfil
after insert on public.projetos
for each row execute function app.vincular_projetos_liberados();
