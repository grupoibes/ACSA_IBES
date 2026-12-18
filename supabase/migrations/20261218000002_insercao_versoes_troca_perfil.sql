create policy documento_versoes_insercao_troca_perfil
on public.documento_versoes
for insert to app_sessao
with check (
  app.tem_liberacao_troca_perfil()
  and app.perfil_canonico() in ('responsavel_projeto', 'responsavel_upload')
  and enviado_por = app.usuario_atual()
  and exists (
    select 1 from public.documentos d
    where d.id = documento_versoes.documento_id
      and app.pode_ler_documento(d.projeto_id)
  )
);
