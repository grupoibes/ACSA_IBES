-- Staging da extração do ACSA, no formato gerado pelo converter.py (_supabase/, fora do git).
-- Acerta as tabelas stg_* para receber stg_projetos/documentos/doc_vinculos/relatorios.csv
-- e cria o bucket privado acsa-migracao, para onde vão os arquivos (1 objeto por sha256).

-- stg_documentos: colunas que o converter.py gera e status "vazio" (arquivo de 0 bytes).
alter table stg_documentos add column if not exists tamanho_indice_bytes bigint;
alter table stg_documentos add column if not exists tamanho_origem text;
alter table stg_documentos add column if not exists extensao_detectada text;
alter table stg_documentos add column if not exists qtd_arquivos_locais integer;
alter table stg_documentos add column if not exists storage_path_sugerido text;
alter table stg_documentos add column if not exists qtd_mesmo_conteudo integer;
alter table stg_documentos add column if not exists idauts_acsa text;

alter table stg_documentos drop constraint if exists stg_documentos_status_check;
alter table stg_documentos add constraint stg_documentos_status_check
  check (status in ('ok', 'ausente', 'html_erro', 'nome_alterado', 'vazio'));

comment on column stg_documentos.tamanho_indice_bytes is
  'Tamanho informado pelo índice da ACSA. tamanho_bytes é o tamanho real no disco.';
comment on column stg_documentos.tamanho_origem is
  'bytes, kb_convertido (valor com vírgula no índice) ou ausente_no_indice.';
comment on column stg_documentos.storage_path_sugerido is
  'acsa-migracao/<2 primeiros do sha>/<sha><ext>: um objeto por conteúdo.';
comment on column stg_documentos.idauts_acsa is
  'Todas as autoavaliações em que o documento aparece, separadas por ponto e vírgula.';

create index if not exists stg_documentos_sha on stg_documentos (sha256);
create index if not exists stg_documentos_proj on stg_documentos (idpry_acsa);

-- stg_doc_vinculos: tipo do vínculo e de onde ele veio.
alter table stg_doc_vinculos add column if not exists tipo_vinculo text;
alter table stg_doc_vinculos add column if not exists idpry_acsa integer;
alter table stg_doc_vinculos add column if not exists idaut_acsa integer;

comment on column stg_doc_vinculos.tipo_vinculo is
  'evidencia, area_melhoria ou sem_texto.';

create index if not exists stg_doc_vinculos_fichero on stg_doc_vinculos (id_fichero_acsa);
create index if not exists stg_doc_vinculos_padrao on stg_doc_vinculos (idpry_acsa, cod_estandar);

-- stg_relatorios: relatórios e certificados da ACSA.
create table if not exists stg_relatorios (
  id_fichero_acsa bigint primary key,
  idpry_acsa integer,
  codigo text,
  nome text,
  tipo text,
  tamanho_bytes bigint,
  sha256 text,
  mime_detectado text,
  arquivo_local text,
  storage_path_sugerido text
);

comment on table stg_relatorios is
  'Relatórios e certificados da ACSA. tipo: certificado, relatorio, relatorio_proposta, relatorio_exportado ou outro.';

grant select, insert, update, delete on stg_relatorios to app_sessao;

-- Bucket privado dos arquivos da ACSA. Em um Postgres sem o schema storage, não faz nada.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage')
     and to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('acsa-migracao', 'acsa-migracao', false, 500 * 1024 * 1024)
    on conflict (id) do update
      set public = false,
          file_size_limit = excluded.file_size_limit;
  end if;
end;
$$;
