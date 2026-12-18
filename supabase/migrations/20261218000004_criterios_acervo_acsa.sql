alter table public.documentos
  add column if not exists criterios_legado jsonb not null default '[]'::jsonb;

create or replace function app.classificar_documentos_acsa()
returns bigint
language sql
set search_path = ''
as $$
  with criterios as (
    select distinct d.id, c.codigo, c.nome
    from public.stg_doc_vinculos v
    join public.stg_documentos s on s.id_fichero_acsa = v.id_fichero_acsa
    join public.stg_projetos sp on sp.idpry_acsa = s.idpry_acsa
    join public.projetos pr on pr.codigo = sp.codigo
    join public.documentos d on d.projeto_id = pr.id and d.id_origem_acsa = s.id_fichero_acsa::text
    join public.padroes p on p.manual_id = pr.manual_id and p.codigo = v.cod_estandar
    join public.criterios c on c.id = p.criterio_id
    where v.tipo_vinculo in ('evidencia', 'area_melhoria')
      and (v.idpry_acsa is null or v.idpry_acsa = s.idpry_acsa)
  ), grupos as (
    select id, jsonb_agg(jsonb_build_object('codigo', codigo, 'nome', nome) order by codigo, nome) as criterios
    from criterios
    group by id
  ), atualizados as (
    update public.documentos d
    set criterios_legado = g.criterios
    from grupos g
    where d.id = g.id and d.criterios_legado is distinct from g.criterios
    returning d.id
  )
  select count(*) from atualizados;
$$;

revoke all on function app.classificar_documentos_acsa() from public, app_sessao;
