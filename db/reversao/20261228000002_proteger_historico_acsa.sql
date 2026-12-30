begin;
set local lock_timeout = '3s';
create or replace function app.impede_apagar_evidencia()
returns trigger language plpgsql
as $$
begin
  raise exception 'evidências acumulam entre rodadas e não são apagadas' using errcode = '42501';
end;
$$;
drop trigger proteger_aprovacao_evidencia_acsa on public.aprovacoes_evidencia;
drop trigger proteger_vinculo_evidencia_acsa on public.evidencias_arquivos;
drop trigger proteger_evidencia_acsa on public.evidencias;
drop function app.proteger_vinculo_evidencia_acsa();
drop function app.proteger_evidencia_acsa();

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
            where e.projeto_id = v_projeto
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
            where e.projeto_id = v_projeto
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
            where e.projeto_id = v_projeto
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
      where projeto_id = p_projeto and padrao_id = p_padrao
    ) then 'ausente'
    when exists (
      select 1 from evidencias
      where projeto_id = p_projeto and padrao_id = p_padrao and etapa = 'chancelada'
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
      where e.projeto_id = p_projeto and e.padrao_id = p_padrao and e.etapa = 'chancelada'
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
          where e.projeto_id = pr.id and e.padrao_id = p.id and e.etapa = 'chancelada'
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
commit;
