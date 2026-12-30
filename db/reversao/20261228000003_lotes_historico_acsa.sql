begin;
set local lock_timeout = '3s';
lock table public.lotes_acsa in access exclusive mode;
do $$
begin
  if exists (select 1 from public.lotes_acsa where desfeito_em is null) then
    raise exception 'Existem lotes ACSA ativos';
  end if;
end;
$$;
drop trigger lote_acsa on public.projetos;
drop trigger lote_acsa on public.evidencias;
drop trigger lote_acsa on public.documentos;
drop trigger lote_acsa on public.ciclos_acsa;
drop trigger lote_acsa on public.estados_padrao_acsa;
drop trigger lote_acsa on public.areas_melhoria_acsa;
drop trigger lote_acsa on public.descricoes_padrao_acsa;
drop trigger lote_acsa on public.relatorios_acsa;
drop trigger lote_acsa on public.evidencias_arquivos;
drop trigger lote_acsa on public.areas_acsa_documentos;
drop function app.desfazer_carga_acsa(text, text);
drop function app.registrar_item_lote_acsa();
drop table public.lotes_acsa_itens, public.lotes_acsa;
commit;
