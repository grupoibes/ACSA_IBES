begin;
set local lock_timeout = '3s';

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
returns boolean language sql stable set search_path = pg_catalog, public as $$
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




create or replace function app.impede_apagar_evidencia()
returns trigger language plpgsql set search_path = pg_catalog, public
as $$
begin
  if current_setting('role', true) = 'none' and current_user = session_user
    and current_setting('app.acsa_desfazendo', true) = 'sim'
    and (old.id_origem_acsa is not null or old.chave_texto_acsa is not null)
  then return old; end if;
  raise exception 'evidências acumulam entre rodadas e não são apagadas' using errcode = '42501';
end;
$$;

create function app.proteger_evidencia_acsa() returns trigger
language plpgsql set search_path = pg_catalog, public
as $$
begin
  if tg_op <> 'INSERT' and (old.id_origem_acsa is not null or old.chave_texto_acsa is not null) then
    if tg_op = 'UPDATE'
      and current_setting('role', true) = 'none'
      and current_user = session_user
      and (nullif(current_setting('app.acsa_lote', true), '') is not null
        or current_setting('app.acsa_desfazendo', true) = 'sim')
      and (to_jsonb(new) - 'idaut_acsa') = (to_jsonb(old) - 'idaut_acsa')
    then
      return new;
    end if;
    if tg_op = 'DELETE'
      and current_setting('role', true) = 'none'
      and current_user = session_user
      and current_setting('app.acsa_desfazendo', true) = 'sim'
    then
      return old;
    end if;
    raise exception 'Histórico ACSA é somente leitura' using errcode = '42501';
  end if;
  if tg_op <> 'DELETE' and (new.id_origem_acsa is not null or new.chave_texto_acsa is not null)
    and (current_setting('role', true) <> 'none' or current_user <> session_user)
  then
    raise exception 'Histórico ACSA é somente leitura' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger proteger_evidencia_acsa
before insert or update or delete on public.evidencias
for each row execute function app.proteger_evidencia_acsa();

create function app.proteger_vinculo_evidencia_acsa() returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  anterior uuid;
  posterior uuid;
begin
  if tg_op <> 'INSERT' then anterior := old.evidencia_id; end if;
  if tg_op <> 'DELETE' then posterior := new.evidencia_id; end if;
  if (current_setting('role', true) <> 'none' or session_user <> current_user
    or (tg_table_name = 'evidencias_arquivos'
      and nullif(current_setting('app.acsa_lote', true), '') is null
      and current_setting('app.acsa_desfazendo', true) is distinct from 'sim'))
    and exists (
      select 1 from public.evidencias e
      where e.id in (anterior, posterior)
        and (e.id_origem_acsa is not null or e.chave_texto_acsa is not null)
    )
  then
    raise exception 'Vínculo do histórico ACSA é somente leitura' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger proteger_vinculo_evidencia_acsa
before insert or update or delete on public.evidencias_arquivos
for each row execute function app.proteger_vinculo_evidencia_acsa();
create trigger proteger_aprovacao_evidencia_acsa
before insert or update or delete on public.aprovacoes_evidencia
for each row execute function app.proteger_vinculo_evidencia_acsa();
create or replace function app.calcular_nivel(p_avaliacao_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, app
as $$
declare
  v_manual text;
  v_manual_id uuid;
  v_oficial boolean;
  v_tipo text;
  v_projeto uuid;
  v_limiar_i integer;
  v_limiar_i_sup integer;
  v_limiar_ii integer;
  v_limiar_ii_exc integer;
  v_limiar_iii integer;
  v_grupos jsonb := '[]'::jsonb;
  v_grupo text;
  v_escopo boolean;
  v_total integer;
  v_excluidos integer;
  v_aplicavel integer;
  v_cumpridos integer;
  v_obr_a integer;
  v_obr_c integer;
  v_imp_a integer;
  v_imp_c integer;
  v_pct integer;
  v_ocultar boolean;
  v_i jsonb;
  v_ii jsonb;
  v_iii jsonb;
  v_avancado boolean;
  v_otimo boolean;
  v_excelente boolean;
  v_nivel text;
begin
  select m.codigo, m.id, m.catalogo_oficial, a.tipo, a.projeto_id
    into v_manual, v_manual_id, v_oficial, v_tipo, v_projeto
  from avaliacoes a
  join projetos p on p.id = a.projeto_id
  join manuais m on m.id = p.manual_id
  where a.id = p_avaliacao_id;

  if v_manual is null then
    raise exception 'avaliação inexistente';
  end if;

  select percentual into v_limiar_i
  from regras_nivel
  where manual_id = v_manual_id and nivel = 'avancado' and grupo = 'I';

  select percentual into v_limiar_i_sup
  from regras_nivel
  where manual_id = v_manual_id and nivel = 'otimo' and grupo = 'I';

  select percentual into v_limiar_ii
  from regras_nivel
  where manual_id = v_manual_id and nivel = 'otimo' and grupo = 'II';

  select percentual into v_limiar_ii_exc
  from regras_nivel
  where manual_id = v_manual_id and nivel = 'excelente' and grupo = 'II';

  select percentual into v_limiar_iii
  from regras_nivel
  where manual_id = v_manual_id and nivel = 'excelente' and grupo = 'III';

  if v_limiar_i is null or v_limiar_i_sup is null or v_limiar_ii is null
     or v_limiar_ii_exc is null or v_limiar_iii is null then
    raise exception 'regras_nivel incompleta para o manual %', v_manual;
  end if;

  v_ocultar := coalesce(app.eh_perfil_instituicao(), false);

  foreach v_grupo in array array['I', 'II', 'III']
  loop
    v_escopo := v_tipo <> 'manutencao' or v_grupo <> 'III';
    v_pct := case v_grupo
      when 'I' then v_limiar_i
      when 'II' then v_limiar_ii
      else v_limiar_iii
    end;

    select
      count(*)::integer,
      count(*) filter (where na.padrao_id is not null)::integer,
      count(*) filter (where na.padrao_id is null)::integer,
      count(*) filter (
        where na.padrao_id is null
          and r.resultado in ('cumpre', 'mantem')
          and exists (
            select 1
            from evidencias e
            where e.id_origem_acsa is null and e.chave_texto_acsa is null and e.projeto_id = v_projeto
              and e.padrao_id = pad.id
              and e.etapa = 'chancelada'
          )
      )::integer,
      count(*) filter (where pad.obrigatorio and na.padrao_id is null)::integer,
      count(*) filter (
        where pad.obrigatorio
          and na.padrao_id is null
          and r.resultado in ('cumpre', 'mantem')
          and exists (
            select 1
            from evidencias e
            where e.id_origem_acsa is null and e.chave_texto_acsa is null and e.projeto_id = v_projeto
              and e.padrao_id = pad.id
              and e.etapa = 'chancelada'
          )
      )::integer,
      count(*) filter (where pad.imprescindivel and na.padrao_id is null)::integer,
      count(*) filter (
        where pad.imprescindivel
          and na.padrao_id is null
          and r.resultado in ('cumpre', 'mantem')
          and exists (
            select 1
            from evidencias e
            where e.id_origem_acsa is null and e.chave_texto_acsa is null and e.projeto_id = v_projeto
              and e.padrao_id = pad.id
              and e.etapa = 'chancelada'
          )
      )::integer
    into v_total, v_excluidos, v_aplicavel, v_cumpridos, v_obr_a, v_obr_c, v_imp_a, v_imp_c
    from padroes pad
    left join padroes_nao_aplicaveis na
      on na.projeto_id = v_projeto and na.padrao_id = pad.id
    left join resultados_padrao r
      on r.avaliacao_id = p_avaliacao_id and r.padrao_id = pad.id
    where pad.manual_id = v_manual_id
      and pad.grupo = v_grupo;

    v_grupos := v_grupos || jsonb_build_array(jsonb_build_object(
      'grupo', v_grupo,
      'no_escopo', v_escopo,
      'total_manual', case when v_ocultar then 'null'::jsonb else to_jsonb(v_total) end,
      'excluidos_nao_aplicaveis', case when v_ocultar then 'null'::jsonb else to_jsonb(v_excluidos) end,
      'total_aplicavel', v_aplicavel,
      'cumpridos', v_cumpridos,
      'minimo_percentual', case when v_escopo then to_jsonb(v_pct) else 'null'::jsonb end,
      'minimo_cumpridos', case
        when v_escopo then to_jsonb(app.minimo_cumpridos(v_aplicavel, v_pct))
        else 'null'::jsonb
      end,
      'obrigatorios_aplicaveis', v_obr_a,
      'obrigatorios_cumpridos', v_obr_c,
      'imprescindiveis_aplicaveis', v_imp_a,
      'imprescindiveis_cumpridos', v_imp_c
    ));
  end loop;

  select elemento into v_i from jsonb_array_elements(v_grupos) elemento where elemento->>'grupo' = 'I';
  select elemento into v_ii from jsonb_array_elements(v_grupos) elemento where elemento->>'grupo' = 'II';
  select elemento into v_iii from jsonb_array_elements(v_grupos) elemento where elemento->>'grupo' = 'III';

  v_avancado :=
    (v_i->>'no_escopo')::boolean
    and (v_i->>'cumpridos')::integer >= app.minimo_cumpridos((v_i->>'total_aplicavel')::integer, v_limiar_i)
    and (v_i->>'obrigatorios_cumpridos')::integer = (v_i->>'obrigatorios_aplicaveis')::integer;

  v_otimo :=
    (v_i->>'no_escopo')::boolean
    and (v_ii->>'no_escopo')::boolean
    and (v_i->>'cumpridos')::integer >= app.minimo_cumpridos((v_i->>'total_aplicavel')::integer, v_limiar_i_sup)
    and (v_ii->>'cumpridos')::integer >= app.minimo_cumpridos((v_ii->>'total_aplicavel')::integer, v_limiar_ii)
    and (v_i->>'obrigatorios_cumpridos')::integer = (v_i->>'obrigatorios_aplicaveis')::integer
    and (v_ii->>'imprescindiveis_cumpridos')::integer = (v_ii->>'imprescindiveis_aplicaveis')::integer;

  v_excelente :=
    v_tipo <> 'manutencao'
    and (v_iii->>'no_escopo')::boolean
    and (v_i->>'cumpridos')::integer >= app.minimo_cumpridos((v_i->>'total_aplicavel')::integer, v_limiar_i_sup)
    and (v_ii->>'cumpridos')::integer >= app.minimo_cumpridos((v_ii->>'total_aplicavel')::integer, v_limiar_ii_exc)
    and (v_iii->>'cumpridos')::integer >= app.minimo_cumpridos((v_iii->>'total_aplicavel')::integer, v_limiar_iii)
    and (v_i->>'obrigatorios_cumpridos')::integer = (v_i->>'obrigatorios_aplicaveis')::integer
    and (v_ii->>'imprescindiveis_cumpridos')::integer = (v_ii->>'imprescindiveis_aplicaveis')::integer;

  v_nivel := case
    when v_excelente then 'excelente'
    when v_otimo then 'otimo'
    when v_avancado then 'avancado'
    else null
  end;

  return jsonb_build_object(
    'manual', v_manual,
    'tipo', v_tipo,
    'nivel', case when v_nivel is null then 'null'::jsonb else to_jsonb(v_nivel) end,
    'grupos', v_grupos,
    'catalogo_contado', (select count(*) from padroes where manual_id = v_manual_id),
    'catalogo_oficial', v_oficial,
    'referencia_estrutura', (
      select jsonb_build_object('manual', manual, 'padroes', padroes_citados, 'uso', uso)
      from referencias_estrutura
      where manual = 'ME 2 1_05'
    )
  );
end;
$$;

create or replace function app.estado_evidencia(p_projeto uuid, p_padrao uuid)
returns text
language sql
stable
as $$
  select case
    when exists (
      select 1 from padroes_nao_aplicaveis
      where projeto_id = p_projeto and padrao_id = p_padrao
    ) then 'nao_aplicavel'
    when not exists (
      select 1 from evidencias
      where id_origem_acsa is null and chave_texto_acsa is null and projeto_id = p_projeto and padrao_id = p_padrao
    ) then 'ausente'
    when exists (
      select 1 from evidencias
      where id_origem_acsa is null and chave_texto_acsa is null and projeto_id = p_projeto and padrao_id = p_padrao and etapa = 'chancelada'
    ) then 'chancelada'
    else 'pendente'
  end
$$;

create or replace function app.marcar_cumpre(p_projeto uuid, p_padrao uuid, p_ciclo text)
returns void
language plpgsql
security definer
set search_path = public, app
as $$
begin
  if app.perfil_canonico() not in ('responsavel_projeto', 'autorizador') then
    raise exception 'somente o responsável do projeto ou o autorizador marcam Cumpre'
      using errcode = '42501';
  end if;
  if not exists (
    select 1 from respostas_padrao r
    where r.projeto_id = p_projeto and r.padrao_id = p_padrao and r.ciclo = p_ciclo and r.atende is true
  ) then
    raise exception 'Cumpre exige a resposta Sim neste ciclo'
      using errcode = '23514';
  end if;
  if not (
    exists (
      select 1 from evidencias e
      where e.id_origem_acsa is null and e.chave_texto_acsa is null and e.projeto_id = p_projeto and e.padrao_id = p_padrao and e.etapa = 'chancelada'
    )
    or exists (
      select 1 from areas_melhoria a
      where a.projeto_id = p_projeto and a.padrao_id = p_padrao and a.fase = 'concluida'
    )
  ) then
    raise exception 'Cumpre exige evidência chancelada ou área concluída e chancelada'
      using errcode = '23514';
  end if;
  update respostas_padrao
     set cumpre = true
   where projeto_id = p_projeto and padrao_id = p_padrao and ciclo = p_ciclo;
end;
$$;

create or replace function app.avancar_etapa(p_projeto uuid)
returns void
language plpgsql
security definer
set search_path = public, app
as $$
declare
  fluxo text;
  proxima text;
  codigo text;
  faltam integer;
begin
  if app.perfil_canonico() not in ('admin_ibes', 'backoffice_ibes') then
    raise exception 'somente backoffice e administrador avançam a etapa'
      using errcode = '42501';
  end if;
  select etapa_fluxo, projetos.codigo into fluxo, codigo from projetos where id = p_projeto;
  proxima := case fluxo
    when 'diagnostico' then 'solicitacao'
    when 'solicitacao' then 'autoavaliacao'
    when 'autoavaliacao' then 'avaliacao'
    when 'avaliacao' then 'certificacao'
    else null
  end;
  if proxima is null then
    raise exception 'não há próxima etapa'
      using errcode = '23514';
  end if;
  if fluxo = 'autoavaliacao' then
    select count(*) into faltam
    from padroes p
    join projetos pr on pr.id = p_projeto and pr.manual_id = p.manual_id
    where p.obrigatorio
      and p.anexo_id is null
      and not p.nao_se_aplica_manual
      and not exists (
        select 1 from padroes_nao_aplicaveis n
        where n.projeto_id = pr.id and n.padrao_id = p.id
      )
      and not (
        exists (
          select 1 from respostas_padrao r
          where r.projeto_id = pr.id
            and r.padrao_id = p.id
            and r.ciclo = pr.ciclo
            and r.cumpre
        )
        and exists (
          select 1 from evidencias e
          where e.id_origem_acsa is null and e.chave_texto_acsa is null and e.projeto_id = pr.id and e.padrao_id = p.id and e.etapa = 'chancelada'
        )
      );
    if faltam > 0 then
      raise exception 'a saída da autoavaliação exige Cumpre e evidência chancelada em todo obrigatório aplicável'
        using errcode = '23514';
    end if;
  end if;
  update projetos
     set etapa_fluxo = proxima,
         estado = case proxima
           when 'autoavaliacao' then 'autoavaliacao'
           when 'avaliacao' then 'avaliacao'
           when 'certificacao' then 'certificado'
           else 'diagnostico'
         end
   where id = p_projeto;
  insert into emails_enviados (projeto_id, destinatario, assunto, corpo)
  values (
    p_projeto,
    'Responsável do projeto',
    format('Projeto %s avançou para %s', codigo, proxima),
    'Aviso registrado nesta base. O envio por SMTP não está ligado.'
  );
end;
$$;


create table public.lotes_acsa (
  lote text not null,
  projeto_id uuid not null references public.projetos(id),
  criado_em timestamptz not null default now(),
  desfeito_em timestamptz,
  primary key (lote, projeto_id)
);

create table public.lotes_acsa_itens (
  ordem bigint generated always as identity primary key,
  lote text not null,
  projeto_id uuid not null,
  tabela text not null,
  chave jsonb not null,
  anterior jsonb,
  posterior jsonb not null,
  foreign key (lote, projeto_id) references public.lotes_acsa(lote, projeto_id)
);

alter table public.lotes_acsa enable row level security;
alter table public.lotes_acsa_itens enable row level security;
revoke all on public.lotes_acsa, public.lotes_acsa_itens from public, app_sessao;
do $$
declare
  papel name;
begin
  for papel in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('revoke all on public.lotes_acsa, public.lotes_acsa_itens from %I', papel);
  end loop;
end;
$$;

create function app.registrar_item_lote_acsa() returns trigger
language plpgsql set search_path = pg_catalog, public
as $$
declare
  numero text := nullif(current_setting('app.acsa_lote', true), '');
  projeto uuid := nullif(current_setting('app.acsa_projeto', true), '')::uuid;
  dados jsonb := to_jsonb(new);
  identidade jsonb;
begin
  if numero is null or current_setting('app.acsa_desfazendo', true) = 'sim' then
    return new;
  end if;
  select jsonb_object_agg(campo, dados->campo) into identidade from unnest(tg_argv) campo;
  insert into public.lotes_acsa_itens(lote, projeto_id, tabela, chave, anterior, posterior)
  values (numero, projeto, tg_table_name, identidade,
    case when tg_op = 'UPDATE' then to_jsonb(old) end, dados);
  return new;
end;
$$;

create trigger lote_acsa after update of idpry_acsa on public.projetos
for each row execute function app.registrar_item_lote_acsa('id');
create trigger lote_acsa after insert or update of idaut_acsa on public.evidencias
for each row execute function app.registrar_item_lote_acsa('id');
create trigger lote_acsa after insert on public.documentos
for each row execute function app.registrar_item_lote_acsa('id');
create trigger lote_acsa after insert on public.ciclos_acsa
for each row execute function app.registrar_item_lote_acsa('idaut_acsa');
create trigger lote_acsa after insert on public.estados_padrao_acsa
for each row execute function app.registrar_item_lote_acsa('idaut_acsa', 'padrao_codigo');
create trigger lote_acsa after insert on public.areas_melhoria_acsa
for each row execute function app.registrar_item_lote_acsa('id');
create trigger lote_acsa after insert on public.descricoes_padrao_acsa
for each row execute function app.registrar_item_lote_acsa('chave');
create trigger lote_acsa after insert on public.relatorios_acsa
for each row execute function app.registrar_item_lote_acsa('id_fichero_acsa');
create trigger lote_acsa after insert on public.evidencias_arquivos
for each row execute function app.registrar_item_lote_acsa('evidencia_id', 'documento_id');
create trigger lote_acsa after insert on public.areas_acsa_documentos
for each row execute function app.registrar_item_lote_acsa('area_id', 'documento_id');

create function app.desfazer_carga_acsa(numero text, codigo_projeto text) returns bigint
language plpgsql set search_path = pg_catalog, public
as $$
declare
  alvo uuid;
  item record;
  campo text;
  atual jsonb;
  total bigint := 0;
begin
  if current_setting('role', true) <> 'none' or current_user <> session_user then
    raise exception 'Operação restrita ao executor' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(78188923);
  select p.id into strict alvo from public.projetos p join public.lotes_acsa l on l.projeto_id = p.id
  where p.codigo = codigo_projeto and l.lote = numero and l.desfeito_em is null for update of l;
  perform set_config('app.acsa_desfazendo', 'sim', true);

  for item in select * from public.lotes_acsa_itens where lote = numero and projeto_id = alvo order by ordem desc loop
    -- A identidade usa os tipos e índices da chave original.
    execute format(
      'select to_jsonb(t) from public.%1$I t where (%2$s) for update',
      item.tabela,
      (select string_agg(format('t.%1$I = (jsonb_populate_record(null::public.%2$I, $1)).%1$I', k, item.tabela), ' and ')
       from jsonb_object_keys(item.chave) k)
    ) into atual using item.chave;
    if atual is distinct from item.posterior then
      raise exception 'Registro alterado ou ausente em %: %', item.tabela, item.chave;
    end if;

    begin
      if item.anterior is null then
        execute format('delete from public.%1$I t where %2$s', item.tabela,
          (select string_agg(format('t.%1$I = (jsonb_populate_record(null::public.%2$I, $1)).%1$I', k, item.tabela), ' and ')
           from jsonb_object_keys(item.chave) k))
        using item.chave;
      else
        campo := case item.tabela when 'projetos' then 'idpry_acsa' when 'evidencias' then 'idaut_acsa' end;
        if campo is null then raise exception 'Tabela de complemento inesperada: %', item.tabela; end if;
        execute format('update public.%1$I set %2$I = (jsonb_populate_record(null::public.%1$I, $1)).%2$I
          where id = ($2->>''id'')::uuid', item.tabela, campo)
        using item.anterior, item.chave;
      end if;
    exception when foreign_key_violation then
      raise exception 'Registro vinculado a trabalho externo em %: %', item.tabela, item.chave;
    end;
    total := total + 1;
  end loop;

  update public.lotes_acsa set desfeito_em = now() where lote = numero and projeto_id = alvo;
  perform set_config('app.acsa_desfazendo', '', true);
  return total;
end;
$$;
revoke all on function app.desfazer_carga_acsa(text, text) from public, app_sessao;

commit;
