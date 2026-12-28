alter table public.projetos add column idpry_acsa bigint unique;

create table public.ciclos_acsa (
  idaut_acsa bigint primary key,
  projeto_id uuid not null references public.projetos(id),
  tipo text,
  inicio date,
  fim date,
  unique (idaut_acsa, projeto_id)
);

create table public.estados_padrao_acsa (
  idaut_acsa bigint not null references public.ciclos_acsa(idaut_acsa),
  padrao_codigo text not null,
  estado text not null check (estado in ('cumpre','pendente','nao_se_aplica')),
  primary key (idaut_acsa, padrao_codigo)
);

alter table public.evidencias
  add column idaut_acsa bigint,
  add column chave_texto_acsa text unique,
  add constraint evidencias_ciclo_acsa_fk foreign key (idaut_acsa, projeto_id)
    references public.ciclos_acsa(idaut_acsa, projeto_id);

create unique index evidencias_id_acsa_global on public.evidencias(id_origem_acsa)
  where id_origem_acsa is not null;

create table public.areas_melhoria_acsa (
  id uuid primary key default gen_random_uuid(),
  idaut_acsa bigint not null references public.ciclos_acsa(idaut_acsa),
  padrao_codigo text not null,
  id_origem_acsa bigint unique,
  chave_texto_acsa text unique,
  titulo text,
  descricao text,
  registrada_em date,
  check ((id_origem_acsa is null) <> (chave_texto_acsa is null))
);

create table public.descricoes_padrao_acsa (
  chave text primary key,
  idaut_acsa bigint not null references public.ciclos_acsa(idaut_acsa),
  padrao_codigo text not null,
  descricao text not null,
  registrada_em date
);

create table public.areas_acsa_documentos (
  area_id uuid not null references public.areas_melhoria_acsa(id),
  documento_id uuid not null references public.documentos(id),
  primary key (area_id, documento_id)
);

alter table public.documentos
  add column situacao_arquivo_acsa text check (situacao_arquivo_acsa in ('disponivel','copia_equivalente','indisponivel_na_origem')),
  add column enviado_em_acsa timestamptz,
  add column recuperado_de bigint;
create unique index documentos_id_acsa_global on public.documentos(id_origem_acsa)
  where id_origem_acsa is not null;

create table public.relatorios_acsa (
  id_fichero_acsa bigint primary key,
  projeto_id uuid not null references public.projetos(id),
  tipo text not null,
  nome text not null,
  caminho text,
  situacao text not null check (situacao in ('disponivel','indisponivel_na_origem')),
  check ((situacao = 'disponivel') = (caminho is not null))
);

create function app.pode_ler_historico_acsa(alvo uuid)
returns boolean language sql stable set search_path = '' as $$
  select app.usuario_atual() is not null and exists (
    select 1 from public.projetos p where p.id=alvo and app.pode_ler_documento(p.id)
  )
$$;
revoke all on function app.pode_ler_historico_acsa(uuid) from public;
grant execute on function app.pode_ler_historico_acsa(uuid) to app_sessao;

alter table public.ciclos_acsa enable row level security;
alter table public.estados_padrao_acsa enable row level security;
alter table public.areas_melhoria_acsa enable row level security;
alter table public.descricoes_padrao_acsa enable row level security;
alter table public.areas_acsa_documentos enable row level security;
alter table public.relatorios_acsa enable row level security;

create policy ciclos_acsa_leitura on public.ciclos_acsa for select to app_sessao
  using (app.pode_ler_historico_acsa(projeto_id));
create policy estados_acsa_leitura on public.estados_padrao_acsa for select to app_sessao
  using (exists(select 1 from public.ciclos_acsa c where c.idaut_acsa=estados_padrao_acsa.idaut_acsa));
create policy areas_acsa_leitura on public.areas_melhoria_acsa for select to app_sessao
  using (exists(select 1 from public.ciclos_acsa c where c.idaut_acsa=areas_melhoria_acsa.idaut_acsa));
create policy descricoes_acsa_leitura on public.descricoes_padrao_acsa for select to app_sessao
  using (exists(select 1 from public.ciclos_acsa c where c.idaut_acsa=descricoes_padrao_acsa.idaut_acsa));
create policy areas_acsa_documentos_leitura on public.areas_acsa_documentos for select to app_sessao
  using (exists(select 1 from public.areas_melhoria_acsa a join public.ciclos_acsa c using(idaut_acsa)
                join public.documentos d on d.id=areas_acsa_documentos.documento_id and d.projeto_id=c.projeto_id
                where a.id=areas_acsa_documentos.area_id));
create policy relatorios_acsa_leitura on public.relatorios_acsa for select to app_sessao
  using (app.pode_ler_historico_acsa(projeto_id));

grant select on public.ciclos_acsa, public.estados_padrao_acsa, public.areas_melhoria_acsa,
  public.descricoes_padrao_acsa, public.areas_acsa_documentos, public.relatorios_acsa to app_sessao;
