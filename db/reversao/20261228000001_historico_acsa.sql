begin;
drop table public.areas_acsa_documentos, public.descricoes_padrao_acsa, public.areas_melhoria_acsa,
  public.estados_padrao_acsa, public.relatorios_acsa;
alter table public.evidencias drop column chave_texto_acsa, drop column idaut_acsa;
drop index public.evidencias_id_acsa_global;
drop table public.ciclos_acsa;
drop function app.pode_ler_historico_acsa(uuid);
drop index public.documentos_id_acsa_global;
alter table public.documentos drop column situacao_arquivo_acsa, drop column enviado_em_acsa, drop column recuperado_de;
alter table public.projetos drop column idpry_acsa;
commit;
