import type { Candidatura } from "@/domain/candidatura";
import {
  hojeBrasil,
  linhaDoProjeto,
  type DocumentoRegistro,
  type LinhaAuditoria,
  type OrigemCriacao,
  type ProjetoRegistro,
  type VersaoDocumento,
} from "@/domain/demo";
import type { PadraoCatalogo } from "@/domain/catalogo";
import { cicloValido, etapaFluxoValida, fluxoDoEstado, ROTULO_ETAPA, type Ciclo, type EtapaFluxo } from "@/domain/rodada";
import { prazoAutoavaliacao } from "@/lib/regras/prazos";
import { ErroHttp, type Ator, type DadosRodada, type Repo } from "@/lib/persistencia/tipos";

type Linha = Record<string, unknown>;

export type Consulta = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Linha[]; rowCount?: number | null }>;
};

export type Banco = {
  transacao: <T>(fn: (query: Consulta["query"]) => Promise<T>) => Promise<T>;
};

export const SQL_CRIAR =
  "select app.criar_projeto($1, $2, $3, $4, $5, $6::uuid, $7::date, $8) as id";
export const SQL_VALIDAR = "select app.validar_candidatura($1::uuid)";
export const SQL_DEVOLVER = "select app.devolver_candidatura($1::uuid, $2)";
export const SQL_CONVERTER = "select app.converter_candidatura($1::uuid, $2::uuid)";
export const SQL_DOCUMENTO =
  "insert into documentos (id, projeto_id, nome, classificacao, created_by) values ($1::uuid, $2::uuid, $3, $4, $5::uuid)";
export const SQL_VERSAO =
  "insert into documento_versoes (documento_id, versao, arquivo_path, sha256, tamanho_bytes, mime, enviado_por) values ($1::uuid, $2, $3, $4, $5, $6, $7::uuid)";
export const SQL_RECLASSIFICAR = "update documentos set classificacao = $2 where id = $1::uuid";
export const SQL_DADOS = "select app.ler_rodada($1::uuid) as dados";
export const SQL_PADROES =
  "select p.id, p.codigo, p.titulo, p.grupo, p.obrigatorio, p.nao_se_aplica_manual, coalesce(c.codigo, '01') as criterio from padroes p join projetos pr on pr.manual_id = p.manual_id left join criterios c on c.id = p.criterio_id where pr.id = $1::uuid and p.anexo_id is null order by p.codigo";
export const SQL_DIAGNOSTICO = "select app.salvar_diagnostico($1::uuid, $2::uuid, $3::date, $4, $5)";
export const SQL_NA = "select app.definir_nao_aplicavel($1::uuid, $2::uuid, $3)";
export const SQL_RESPOSTA = "select app.salvar_resposta($1::uuid, $2::uuid, $3, $4, $5)";
export const SQL_EVIDENCIA = "select app.enviar_evidencia($1::uuid, $2::uuid, $3::uuid, $4)";
export const SQL_VINCULO = "select app.vincular_evidencia($1::uuid, $2::uuid)";
export const SQL_TRANSITAR_EVIDENCIA = "select app.transitar_evidencia($1::uuid, $2)";
export const SQL_CUMPRE = "select app.marcar_cumpre($1::uuid, $2::uuid, $3)";
export const SQL_CRIAR_AREA = "select app.criar_area($1::uuid, $2::uuid, $3::uuid, $4)";
export const SQL_AREA = "select app.transitar_area($1::uuid, $2)";
export const SQL_AVANCAR = "select app.avancar_etapa($1::uuid)";
export const SQL_COMPLEMENTAR = "select app.abrir_complementar($1::uuid) as id";
export const SQL_VISITA = "select data_visita::text as data from avaliacoes where projeto_id = $1::uuid order by rodada desc limit 1";
export const SQL_SEMANAS =
  "select chave, valor from app_config where chave in ('restricao_semanas_antes', 'restricao_semanas_depois')";
export const SQL_LER_SEGUNDA = "select app.ler_segunda($1::uuid, $2::date) as dados";
export const SQL_APLICAR_SEGUNDA = "select app.aplicar_segunda($1::uuid, $2::jsonb) as aviso";

const ETAPA: Record<string, string> = {
  rascunho: "Rascunho",
  diagnostico: "Diagnóstico",
  autoavaliacao: "Autoavaliação",
  avaliacao: "Avaliação",
  comite: "Comitê",
  certificado: "Certificação",
  recusado: "Recusado",
  abandonado: "Abandonado",
};

async function comAtor(banco: Banco, ator: Ator, sql: string, params: unknown[] = []) {
  return banco.transacao(async (query) => {
    await query("select app.definir_perfil($1)", [ator.perfil]);
    await query("select app.definir_usuario($1::uuid)", [ator.usuarioId]);
    await query("set local role app_sessao");
    return query(sql, params);
  });
}

async function comEvidenciaOperacional(banco: Banco, ator: Ator, sql: string, params: unknown[]) {
  const resultado = await comAtor(banco, ator,
    `select op.* from (select id from evidencias where id=$1::uuid and id_origem_acsa is null
       and to_jsonb(evidencias)->>'chave_texto_acsa' is null) ativa
       cross join lateral (${sql.replace("$1::uuid", "ativa.id")}) op`, params);
  if (!resultado.rows.length) throw new ErroHttp("Evidência indisponível para alteração no fluxo atual.", 409);
}

function texto(valor: unknown): string | null {
  if (valor == null) return null;
  return String(valor);
}

/** date chega como texto (ver criarRepoBancoDeUrl); timestamptz chega como Date e vira a data de Brasília. */
function dataIso(valor: unknown): string {
  if (valor instanceof Date) return hojeBrasil(valor);
  return String(valor).slice(0, 10);
}

function seloDaLinha(linha: Linha): string {
  if (linha.tipo === "complementar" && linha.origem_codigo) return `Complementar de ${linha.origem_codigo}`;
  if (linha.origem_criacao === "zero" || linha.origem_criacao === "candidatura") return "Criado do zero";
  if (linha.vencimento) return "IBES";
  return "—";
}

function registroDaLinha(linha: Linha): ProjetoRegistro {
  const abertura = dataIso(linha.abertura);
  const estado = String(linha.estado) as ProjetoRegistro["estado"];
  const fluxoBruto = texto(linha.etapa_fluxo);
  const etapaFluxo: EtapaFluxo = fluxoBruto && etapaFluxoValida(fluxoBruto) ? fluxoBruto : fluxoDoEstado(estado);
  const cicloBruto = texto(linha.ciclo);
  const ciclo: Ciclo = cicloBruto && cicloValido(cicloBruto) ? cicloBruto : "inicial";
  return {
    id: String(linha.id),
    codigo: String(linha.codigo),
    instituicao: String(linha.instituicao),
    unidade: String(linha.unidade ?? linha.instituicao),
    tipoUnidade: texto(linha.tipo_unidade),
    grupo: texto(linha.grupo),
    manualId: String(linha.manual_id),
    manual: String(linha.manual),
    abertura,
    origem: (texto(linha.origem_criacao) as OrigemCriacao) ?? null,
    estado,
    etapa: fluxoBruto && etapaFluxoValida(fluxoBruto) ? ROTULO_ETAPA[etapaFluxo] : (ETAPA[estado] ?? estado),
    etapaFluxo,
    ciclo,
    prazoEtapa: prazoAutoavaliacao(abertura),
    vencimento: linha.vencimento ? dataIso(linha.vencimento) : null,
    abre: true,
    tipo: linha.tipo === "complementar" ? "complementar" : "inicial",
    origemCodigo: texto(linha.origem_codigo),
    origemId: texto(linha.projeto_origem_id),
    selo: seloDaLinha(linha),
  };
}

function versaoDaLinha(linha: Linha): VersaoDocumento {
  const caminho = String(linha.arquivo_path);
  return {
    versao: Number(linha.versao),
    caminho,
    sha256: String(linha.sha256),
    tamanho: Number(linha.tamanho_bytes),
    mime: String(linha.mime),
    nomeArquivo: caminho.split("/").pop() || "arquivo",
  };
}

function candidaturaDaLinha(linha: Linha): Candidatura {
  return {
    id: String(linha.id),
    codigo: String(linha.codigo),
    instituicao: String(linha.instituicao),
    situacao: String(linha.situacao) as Candidatura["situacao"],
    motivoDevolucao: texto(linha.motivo_devolucao),
    avaliadaPor: texto(linha.avaliada_por),
    avaliadaEm: linha.avaliada_em ? String(linha.avaliada_em) : null,
    projetoId: texto(linha.projeto_id),
    recebidaEm: dataIso(linha.created_at),
  };
}

const SQL_PROJETOS = `select p.id, p.codigo, o.nome as instituicao, p.unidade, p.tipo_unidade, p.grupo,
  p.manual_id, m.codigo as manual, p.abertura, p.origem_criacao, p.estado, p.tipo,
  p.etapa_fluxo, p.ciclo, p.projeto_origem_id,
  origem.codigo as origem_codigo, c.validade as vencimento
  from projetos p
  join organizacoes o on o.id = p.organizacao_id
  join manuais m on m.id = p.manual_id
  left join projetos origem on origem.id = p.projeto_origem_id
  left join certificados c on c.projeto_id = p.id`;

export function criarRepoBanco(banco: Banco): Repo {
  return {
    modo: "banco",
    async codigosProjeto() {
      const resultado = await banco.transacao((query) => query("select codigo from projetos"));
      return resultado.rows.map((linha) => String(linha.codigo));
    },
    async codigosOcupados() {
      const resultado = await banco.transacao((query) =>
        query(`select codigo from projetos
          union
          select codigo from candidaturas where situacao <> 'convertida'`),
      );
      return resultado.rows.map((linha) => String(linha.codigo));
    },
    async linhas(hoje) {
      const resultado = await banco.transacao((query) => query(SQL_PROJETOS));
      return resultado.rows.map((linha) => linhaDoProjeto(registroDaLinha(linha), hoje));
    },
    async projetoPorSlug(slug) {
      const { slugParaCodigo } = await import("@/domain/slug");
      const codigo = slugParaCodigo(slug);
      if (!codigo) return null;
      const resultado = await banco.transacao((query) => query(`${SQL_PROJETOS} where p.codigo = $1`, [codigo]));
      const linha = resultado.rows[0];
      return linha ? registroDaLinha(linha) : null;
    },
    async projetoPorId(id) {
      const resultado = await banco.transacao((query) => query(`${SQL_PROJETOS} where p.id = $1::uuid`, [id]));
      const linha = resultado.rows[0];
      return linha ? registroDaLinha(linha) : null;
    },
    async inserirProjeto(registro, ator) {
      const resultado = await comAtor(banco, ator, SQL_CRIAR, [
        registro.codigo,
        registro.instituicao,
        registro.unidade,
        registro.tipoUnidade,
        registro.grupo,
        registro.manualId,
        registro.abertura,
        registro.origem ?? "zero",
      ]);
      const id = texto(resultado.rows[0]?.id);
      if (!id) throw new Error("O banco não devolveu o projeto.");
      return id;
    },
    async candidaturas() {
      const resultado = await banco.transacao((query) =>
        query(`select id, codigo, instituicao, situacao, motivo_devolucao, avaliada_por, avaliada_em, projeto_id, created_at
          from candidaturas order by created_at`),
      );
      return resultado.rows.map(candidaturaDaLinha);
    },
    async obterCandidatura(id) {
      const resultado = await banco.transacao((query) =>
        query(
          `select id, codigo, instituicao, situacao, motivo_devolucao, avaliada_por, avaliada_em, projeto_id, created_at
           from candidaturas where id = $1::uuid`,
          [id],
        ),
      );
      const linha = resultado.rows[0];
      return linha ? candidaturaDaLinha(linha) : null;
    },
    async salvarCandidatura(candidatura, ator) {
      if (candidatura.situacao === "validada") {
        await comAtor(banco, ator, SQL_VALIDAR, [candidatura.id]);
        return;
      }
      if (candidatura.situacao === "devolvida") {
        await comAtor(banco, ator, SQL_DEVOLVER, [candidatura.id, candidatura.motivoDevolucao]);
        return;
      }
      if (candidatura.situacao === "convertida") {
        await comAtor(banco, ator, SQL_CONVERTER, [candidatura.id, candidatura.projetoId]);
      }
    },
    async membros(projetoId) {
      const resultado = await banco.transacao((query) =>
        query("select usuario_id, projeto_id from projeto_membros where projeto_id = $1::uuid", [projetoId]),
      );
      return resultado.rows.map((linha) => ({ usuarioId: String(linha.usuario_id), projetoId: String(linha.projeto_id) }));
    },
    async projetosDoUsuario(usuarioId) {
      if (!usuarioId) return [];
      const resultado = await banco.transacao((query) =>
        query("select projeto_id from projeto_membros where usuario_id = $1::uuid", [usuarioId]),
      );
      return resultado.rows.map((linha) => String(linha.projeto_id));
    },
    async projetosComAvaliacaoAtribuida(usuarioId) {
      const resultado = await banco.transacao((query) =>
        query(
          `select atual.projeto_id
           from (
             select distinct on (projeto_id) projeto_id, lider_id
             from avaliacoes
             order by projeto_id, rodada desc
           ) atual
           where atual.lider_id = $1::uuid or exists (
             select 1 from projeto_membros membro
             where membro.projeto_id = atual.projeto_id
               and membro.usuario_id = $1::uuid
               and membro.perfil in ('avaliador_ibes', 'avaliador_lider')
           )`,
          [usuarioId],
        ),
      );
      return resultado.rows.map((linha) => String(linha.projeto_id));
    },
    async documentos(projetoId) {
      const resultado = await banco.transacao(async (query) => {
        const esquema = await query("select to_regclass('public.areas_acsa_documentos') is not null as historico");
        const incluirAreas = esquema.rows[0]?.historico === true;
        return query(
          `with criterios_documento as (
             select distinct ea.documento_id, c.codigo, c.nome
             from evidencias e
             join evidencias_arquivos ea on ea.evidencia_id = e.id
             join padroes p on p.id = e.padrao_id
             join criterios c on c.id = p.criterio_id
             where e.projeto_id = $1::uuid
             ${incluirAreas ? `union
             select ad.documento_id, c.codigo, c.nome
             from areas_acsa_documentos ad
             join areas_melhoria_acsa a on a.id=ad.area_id
             join ciclos_acsa ci on ci.idaut_acsa=a.idaut_acsa
             join projetos pr on pr.id=ci.projeto_id
             join padroes p on p.manual_id=pr.manual_id and p.codigo=a.padrao_codigo
             join criterios c on c.id=p.criterio_id
             where ci.projeto_id=$1::uuid` : ""}
             union
             select d.id, c.codigo, c.nome
             from documentos d
             cross join lateral jsonb_to_recordset(d.criterios_legado) as c(codigo text, nome text)
             where d.projeto_id = $1::uuid
           ), criterios_agrupados as (
             select documento_id, jsonb_agg(jsonb_build_object('codigo', codigo, 'nome', nome) order by codigo, nome) as criterios
             from criterios_documento
             group by documento_id
           )
           select d.id, d.projeto_id, d.nome, d.classificacao, to_jsonb(d)->>'situacao_arquivo_acsa' as situacao_arquivo_acsa,
             coalesce(to_jsonb(d)->>'enviado_em_acsa',v.enviado_em::text) as data_origem, v.versao, v.arquivo_path, v.sha256, v.tamanho_bytes, v.mime, c.criterios
           from documentos d
           left join documentos copia on copia.projeto_id=d.projeto_id and copia.id_origem_acsa=(to_jsonb(d)->>'recuperado_de')
           left join documento_versoes v on v.documento_id = coalesce(copia.id,d.id)
           left join criterios_agrupados c on c.documento_id = d.id
           where d.projeto_id = $1::uuid
           order by d.created_at, v.versao`,
          [projetoId],
        );
      });
      const mapa = new Map<string, DocumentoRegistro>();
      for (const linha of resultado.rows) {
        const id = String(linha.id);
        const documento: DocumentoRegistro = mapa.get(id) ?? {
          id,
          projetoId: String(linha.projeto_id),
          nome: String(linha.nome),
          classificacao: String(linha.classificacao ?? "Procedimento"),
          versoes: [],
          criterios: Array.isArray(linha.criterios) ? linha.criterios : [],
          situacaoAcsa: texto(linha.situacao_arquivo_acsa) ?? undefined,
          dataOrigemAcsa: texto(linha.data_origem) ?? undefined,
        };
        if (linha.versao != null) {
          documento.versoes.push(versaoDaLinha(linha));
        }
        mapa.set(id, documento);
      }
      return [...mapa.values()];
    },
    async historicoAcsa(projetoId, ator, ciclo, padrao) {
      const esquema = await comAtor(banco, ator, "select to_regclass('public.ciclos_acsa') is not null as historico");
      if (!esquema.rows[0]?.historico) {
        return { ciclo: null, ciclos: [], estados: [], evidencias: [], areas: [], descricoes: [], relatorios: [] };
      }
      const resultado = await comAtor(banco, ator, `
        with escolhido as (
          select idaut_acsa from ciclos_acsa where projeto_id=$1
            and ($2::bigint is null or idaut_acsa=$2) order by idaut_acsa desc limit 1
        )
        select (select idaut_acsa from escolhido) ciclo,
          (select coalesce(jsonb_agg(jsonb_build_object('id',idaut_acsa,'tipo',tipo,'inicio',inicio,'fim',fim) order by idaut_acsa desc),'[]') from ciclos_acsa where projeto_id=$1) ciclos,
          (select coalesce(jsonb_agg(to_jsonb(h) order by h.padrao_codigo),'[]') from estados_padrao_acsa h join escolhido using(idaut_acsa)) estados,
          (select coalesce(jsonb_agg(jsonb_build_object('id',ev.id,'padrao_codigo',p.codigo,'descricao',ev.descricao,'data',ev.criada_em,
             'documentos',(select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'nome',d.nome,'situacao',d.situacao_arquivo_acsa) order by d.nome,d.id),'[]')
                           from evidencias_arquivos ea join documentos d on d.id=ea.documento_id and d.projeto_id=ev.projeto_id where ea.evidencia_id=ev.id))
                       order by p.codigo,ev.criada_em,ev.id),'[]')
             from evidencias ev join escolhido using(idaut_acsa) join padroes p on p.id=ev.padrao_id where p.codigo=$3) evidencias,
          (select coalesce(jsonb_agg(to_jsonb(h) || jsonb_build_object('documentos',
             (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'nome',d.nome,'situacao',d.situacao_arquivo_acsa) order by d.nome,d.id),'[]')
              from areas_acsa_documentos ad join documentos d on d.id=ad.documento_id and d.projeto_id=$1 where ad.area_id=h.id))
             order by h.padrao_codigo,h.id),'[]') from areas_melhoria_acsa h join escolhido using(idaut_acsa) where h.padrao_codigo=$3) areas,
          (select coalesce(jsonb_agg(to_jsonb(h) order by h.padrao_codigo,h.chave),'[]') from descricoes_padrao_acsa h join escolhido using(idaut_acsa) where h.padrao_codigo=$3) descricoes,
          (select coalesce(jsonb_agg(jsonb_build_object('id',id_fichero_acsa,'nome',nome,'tipo',tipo,'situacao',situacao)
                       order by id_fichero_acsa),'[]') from relatorios_acsa where projeto_id=$1) relatorios
      `, [projetoId, ciclo, padrao]);
      return resultado.rows[0];
    },
    async relatorioAcsa(projetoId, ator, relatorio) {
      const esquema = await comAtor(banco, ator, "select to_regclass('public.relatorios_acsa') is not null as historico");
      if (!esquema.rows[0]?.historico) return null;
      const resultado = await comAtor(banco, ator,
        "select caminho,nome from relatorios_acsa where projeto_id=$1 and id_fichero_acsa=$2 and situacao='disponivel'",
        [projetoId, relatorio]);
      const linha = resultado.rows[0];
      return linha ? { caminho: String(linha.caminho), nome: String(linha.nome) } : null;
    },
    async hashes(projetoId) {
      const resultado = await banco.transacao((query) =>
        query(
          `select v.sha256, v.arquivo_path as caminho
           from documento_versoes v
           join documentos d on d.id = v.documento_id
           where d.projeto_id = $1::uuid`,
          [projetoId],
        ),
      );
      return resultado.rows.map((linha) => ({ sha256: String(linha.sha256), caminho: String(linha.caminho) }));
    },
    async inserirDocumento(documento, ator) {
      await comAtor(banco, ator, SQL_DOCUMENTO, [
        documento.id,
        documento.projetoId,
        documento.nome,
        documento.classificacao,
        ator.usuarioId,
      ]);
      const versao = documento.versoes[0];
      if (versao) await gravarVersao(banco, ator, documento.id, versao);
    },
    async acrescentarVersao(documentoId, versao, ator) {
      await gravarVersao(banco, ator, documentoId, versao);
    },
    async reclassificar(documentoId, classificacao, ator) {
      const resultado = await comAtor(banco, ator, SQL_RECLASSIFICAR, [documentoId, classificacao]);
      if (!resultado.rowCount) throw new Error("Documento não encontrado.");
    },
    async auditoria() {
      const resultado = await banco.transacao((query) =>
        query("select tipo, acao, objeto from auditoria order by em desc"),
      );
      return resultado.rows.map((linha) => ({
        tipo: String(linha.tipo),
        acao: String(linha.acao) as LinhaAuditoria["acao"],
        objeto: String(linha.objeto ?? ""),
      }));
    },
    async dadosRodada(projetoId) {
      const resultado = await banco.transacao(async (query) => {
        const dados = await query(SQL_DADOS, [projetoId]);
        const padroes = await query(SQL_PADROES, [projetoId]);
        const historicas = await query(
          `select id, padrao_id, descricao from evidencias e where projeto_id=$1
           and (id_origem_acsa is not null or to_jsonb(e)->>'chave_texto_acsa' is not null)
           order by id`, [projetoId],
        );
        const ids = new Set(historicas.rows.map(linha => String(linha.id)));
        const rodada = dadosDoJson(dados.rows[0]?.dados, padroes.rows);
        return {
          ...rodada,
          evidencias: rodada.evidencias.filter(evidencia => !ids.has(evidencia.id)),
          evidenciasHistoricas: historicas.rows.map(linha => ({
            id: String(linha.id), padraoId: String(linha.padrao_id), descricao: String(linha.descricao ?? ""),
          })),
        };
      });
      return resultado;
    },
    async salvarDiagnostico(registro, ator) {
      await comAtor(banco, ator, SQL_DIAGNOSTICO, [
        registro.projetoId,
        registro.avaliadorId,
        registro.realizadoEm,
        registro.anexoNome,
        registro.anexoCaminho,
      ]);
    },
    async definirNaoAplicavel(projetoId, padraoId, marcado, ator) {
      await comAtor(banco, ator, SQL_NA, [projetoId, padraoId, marcado]);
    },
    async salvarResposta(resposta, ator) {
      await comAtor(banco, ator, SQL_RESPOSTA, [
        resposta.projetoId,
        resposta.padraoId,
        resposta.ciclo,
        resposta.atende,
        resposta.texto,
      ]);
    },
    async enviarEvidencia(evidencia, ator) {
      await comAtor(banco, ator, SQL_EVIDENCIA, [evidencia.id, evidencia.projetoId, evidencia.padraoId, evidencia.descricao]);
    },
    async vincularEvidencia(evidenciaId, documentoId, ator) {
      await comEvidenciaOperacional(banco, ator, SQL_VINCULO, [evidenciaId, documentoId]);
    },
    async transitarEvidencia(evidenciaId, etapa, ator) {
      await comEvidenciaOperacional(banco, ator, SQL_TRANSITAR_EVIDENCIA, [evidenciaId, etapa]);
    },
    async marcarCumpre(projetoId, padraoId, ciclo, ator) {
      await comAtor(banco, ator, SQL_CUMPRE, [projetoId, padraoId, ciclo]);
    },
    async criarArea(area, ator) {
      await comAtor(banco, ator, SQL_CRIAR_AREA, [area.id, area.projetoId, area.padraoId, area.texto]);
    },
    async transitarArea(areaId, acao, ator) {
      await comAtor(banco, ator, SQL_AREA, [areaId, acao]);
    },
    async avancarEtapa(projetoId, ator) {
      await comAtor(banco, ator, SQL_AVANCAR, [projetoId]);
    },
    async abrirComplementar(origemId, ator) {
      const resultado = await comAtor(banco, ator, SQL_COMPLEMENTAR, [origemId]);
      const id = texto(resultado.rows[0]?.id);
      if (!id) throw new Error("O banco não devolveu o complementar.");
      return id;
    },
    async dataVisita(projetoId) {
      const resultado = await banco.transacao((query) => query(SQL_VISITA, [projetoId]));
      return texto(resultado.rows[0]?.data) || null;
    },
    async semanasRestricao() {
      const resultado = await banco.transacao((query) => query(SQL_SEMANAS));
      const mapa = new Map(resultado.rows.map((linha) => [texto(linha.chave), Number(linha.valor)]));
      return { antes: mapa.get("restricao_semanas_antes") ?? 5, depois: mapa.get("restricao_semanas_depois") ?? 0 };
    },
    async lerSegunda(projetoId, ator, hoje) {
      const resultado = await comAtor(banco, ator, SQL_LER_SEGUNDA, [projetoId, hoje]);
      const bruto = resultado.rows[0]?.dados;
      return (typeof bruto === "string" ? JSON.parse(bruto) : bruto) as import("@/lib/persistencia/segundaMemoria").PainelSegunda;
    },
    async aplicarSegunda(projetoId, comando, ator) {
      const resultado = await comAtor(banco, ator, SQL_APLICAR_SEGUNDA, [projetoId, JSON.stringify(comando)]);
      const aviso = resultado.rows[0]?.aviso;
      return aviso == null || aviso === "" ? null : String(aviso);
    },
    async usuarioDaConta(authId, email) {
      const resultado = await banco.transacao((query) => query(SQL_USUARIO_DA_CONTA, [authId, email]));
      const linha = resultado.rows[0];
      if (!linha) return null;
      return {
        id: String(linha.id), nome: String(linha.nome), perfil: String(linha.perfil),
        ativo: linha.ativo === true, trocaPerfil: linha.troca_perfil === true,
      };
    },
  };
}

export const SQL_USUARIO_DA_CONTA = `
  select c.id, c.nome, c.perfil, c.ativo,
         (liberacao.usuario_id is not null) as troca_perfil
  from app.usuario_da_conta($1::uuid, $2) c
  left join app.troca_perfil_liberacoes liberacao on liberacao.usuario_id = c.id
`;

function dadosDoJson(bruto: unknown, padroes: Linha[]): DadosRodada {
  const json = (typeof bruto === "string" ? JSON.parse(bruto) : bruto ?? {}) as Record<string, unknown>;
  const lista = (valor: unknown) => (Array.isArray(valor) ? valor : []);
  return {
    padroes: padroes.map(padraoDaLinha),
    diagnostico: json.diagnostico ? (json.diagnostico as DadosRodada["diagnostico"]) : null,
    naoAplicaveis: lista(json.naoAplicaveis).map(String),
    respostas: lista(json.respostas) as DadosRodada["respostas"],
    evidencias: lista(json.evidencias) as DadosRodada["evidencias"],
    areas: lista(json.areas) as DadosRodada["areas"],
    emails: lista(json.emails) as DadosRodada["emails"],
    auditoria: lista(json.auditoria) as DadosRodada["auditoria"],
    origem: (json.origem as DadosRodada["origem"]) ?? null,
  };
}

function padraoDaLinha(linha: Linha): PadraoCatalogo {
  const grupo = String(linha.grupo);
  return {
    id: String(linha.id),
    codigo: String(linha.codigo),
    titulo: String(linha.titulo),
    grupo: grupo === "II" || grupo === "III" ? grupo : "I",
    criterio: String(linha.criterio ?? "01"),
    obrigatorio: Boolean(linha.obrigatorio),
    naoSeAplicaManual: Boolean(linha.nao_se_aplica_manual),
  };
}

async function gravarVersao(banco: Banco, ator: Ator, documentoId: string, versao: VersaoDocumento) {
  await comAtor(banco, ator, SQL_VERSAO, [
    documentoId,
    versao.versao,
    versao.caminho,
    versao.sha256,
    versao.tamanho,
    versao.mime,
    ator.usuarioId,
  ]);
}

export async function criarRepoBancoDeUrl(url: string): Promise<Repo> {
  const { Pool, types } = await import("pg");
  // Colunas date (OID 1082) ficam como "AAAA-MM-DD". O padrão do pg vira Date à meia-noite local e quebra as datas.
  const pool = new Pool({
    connectionString: url,
    types: {
      getTypeParser: ((oid: number, formato?: "text" | "binary") =>
        oid === 1082 ? (valor: string) => valor : types.getTypeParser(oid, formato)) as typeof types.getTypeParser,
    },
  });
  return criarRepoBanco({
    async transacao(fn) {
      const cliente = await pool.connect();
      try {
        await cliente.query("begin");
        const resultado = await fn((sql, params) => cliente.query(sql, params));
        await cliente.query("commit");
        return resultado;
      } catch (erro) {
        await cliente.query("rollback");
        throw erro;
      } finally {
        await cliente.query("reset role");
        await cliente.query("select set_config('app.perfil', '', false)");
        await cliente.query("select set_config('app.usuario', '', false)");
        cliente.release();
      }
    },
  });
}
