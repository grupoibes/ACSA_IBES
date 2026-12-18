alter table public.evidencias add column id_origem_acsa bigint;

create unique index evidencias_origem_acsa_unica
on public.evidencias (projeto_id, id_origem_acsa);

create unique index documentos_origem_acsa_unica
on public.documentos (projeto_id, id_origem_acsa);

create function app.importar_acervo_acsa(p_codigo text)
returns table (documentos integer, arquivos integer, evidencias integer, vinculos integer)
language plpgsql
set search_path = ''
as $$
declare
  projeto uuid;
  manual uuid;
  projeto_acsa integer;
  prefixo text;
begin
  if p_codigo is null or p_codigo !~ '^[0-9]{4}/[0-9]{3}(_[A-Z0-9]{1,3})?(-C)?$' then
    raise exception 'Informe um código de projeto válido';
  end if;

  select p.id, p.manual_id, s.idpry_acsa into strict projeto, manual, projeto_acsa
  from public.projetos p join public.stg_projetos s on s.codigo = p.codigo
  where p.codigo = p_codigo
  for update of p;

  prefixo := replace(p_codigo, '/', '-') || '/anexos/';

  with objetos as (
    select lower(substring(o.name from '([a-fA-F0-9]{64})\.[a-zA-Z0-9]{1,10}$')) as sha,
           min(o.name) as caminho
    from storage.objects o
    where o.bucket_id = 'acsa-migracao'
      and starts_with(o.name, prefixo)
      and substring(o.name from length(prefixo) + 1) ~ '^[a-fA-F0-9]{64}\.[a-zA-Z0-9]{1,10}$'
    group by 1
    having count(*) = 1
  ), lote as materialized (
    select s.*, o.caminho
    from public.stg_documentos s
    join objetos o on o.sha = lower(s.sha256)
    where s.idpry_acsa = projeto_acsa and s.status in ('ok', 'nome_alterado')
      and s.tamanho_bytes > 0 and length(btrim(s.nome)) > 0
  ), novos_docs as (
    insert into public.documentos (projeto_id, nome, id_origem_acsa)
    select projeto, l.nome, l.id_fichero_acsa::text from lote l
    on conflict (projeto_id, id_origem_acsa) do nothing
    returning id, id_origem_acsa
  ), docs as (
    select id, id_origem_acsa from novos_docs
    union all
    select d.id, d.id_origem_acsa from public.documentos d
    join lote l on l.id_fichero_acsa::text = d.id_origem_acsa
    where d.projeto_id = projeto
  ), novas_versoes as (
    insert into public.documento_versoes
      (documento_id, versao, arquivo_path, sha256, tamanho_bytes, mime, enviado_em)
    select d.id, 1, 'projeto/' || projeto::text || '/documentos/acsa/' || l.caminho,
      lower(l.sha256), l.tamanho_bytes, coalesce(nullif(l.mime_detectado, ''), 'application/octet-stream'),
      coalesce(l.enviado_em, now())
    from docs d join lote l on l.id_fichero_acsa::text = d.id_origem_acsa
    on conflict (documento_id, versao) do nothing
    returning documento_id
  )
  select count(*)::integer, (select count(*)::integer from novas_versoes)
  into documentos, arquivos from novos_docs;

  with padroes_unicos as (
    select p.codigo, (array_agg(p.id))[1] as id
    from public.padroes p where p.manual_id = manual
    group by p.codigo having count(*) = 1
  ), origem as (
    select v.id_evidencia_acsa, min(v.cod_estandar) as codigo,
           min(nullif(btrim(v.descricao_evidencia), '')) as descricao
    from public.stg_doc_vinculos v
    join public.stg_documentos s using (id_fichero_acsa)
    where s.idpry_acsa = projeto_acsa
      and v.tipo_vinculo = 'evidencia' and v.id_evidencia_acsa is not null
    group by v.id_evidencia_acsa
    having count(distinct v.cod_estandar) = 1
       and count(distinct nullif(btrim(v.descricao_evidencia), '')) = 1
  ), novos as (
    insert into public.evidencias (projeto_id, padrao_id, descricao, id_origem_acsa)
    select projeto, p.id, o.descricao, o.id_evidencia_acsa
    from origem o join padroes_unicos p on p.codigo = o.codigo
    where length(o.descricao) > 0
      and exists (
        select 1 from public.stg_doc_vinculos v join public.documentos d
          on d.projeto_id = projeto and d.id_origem_acsa = v.id_fichero_acsa::text
        join public.documento_versoes dv on dv.documento_id = d.id
        where v.id_evidencia_acsa = o.id_evidencia_acsa
          and v.tipo_vinculo = 'evidencia' and v.cod_estandar = o.codigo
      )
    on conflict (projeto_id, id_origem_acsa) do nothing
    returning id
  )
  select count(*)::integer into evidencias from novos;

  insert into public.evidencias_arquivos (evidencia_id, documento_id)
  select distinct e.id, d.id
  from public.evidencias e
  join public.padroes p on p.id = e.padrao_id
  join public.stg_doc_vinculos v on v.id_evidencia_acsa = e.id_origem_acsa
    and v.tipo_vinculo = 'evidencia' and v.cod_estandar = p.codigo
  join public.stg_documentos s on s.id_fichero_acsa = v.id_fichero_acsa
    and s.idpry_acsa = projeto_acsa
  join public.documentos d on d.projeto_id = projeto and d.id_origem_acsa = s.id_fichero_acsa::text
  where e.projeto_id = projeto
    and exists (select 1 from public.documento_versoes dv where dv.documento_id = d.id)
  on conflict (evidencia_id, documento_id) do nothing;
  get diagnostics vinculos = row_count;
  return next;
end;
$$;

revoke all on function app.importar_acervo_acsa(text) from public, app_sessao;
