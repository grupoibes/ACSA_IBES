import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;
const [base, codigo, modo, refInformada, numeroLote, csvPlano] = process.argv.slice(2);

async function lerLote(base, codigo) {
  const parser = fileURLToPath(new URL("ler-historico-acsa.py", import.meta.url));
  return new Promise((resolve, reject) => {
    const proc = spawn("python", ["-B", "-c",
      "import sys,runpy,json,pathlib; m=runpy.run_path(sys.argv[1]); print(json.dumps(next(m['lotes'](pathlib.Path(sys.argv[2]),{sys.argv[3]})),ensure_ascii=True))",
      parser, base, codigo], { stdio: ["ignore", "pipe", "ignore"] });
    let saida = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (parte) => { saida += parte; });
    proc.on("error", reject);
    proc.on("close", (status) => {
      if (status !== 0) return reject(new Error("Não foi possível ler os arquivos locais do projeto."));
      try { resolve(JSON.parse(saida)); } catch { reject(new Error("Lote local inválido.")); }
    });
  });
}

const RECORDS = {
  ciclos_acsa: ["idaut_acsa bigint", "projeto_id uuid", "tipo text", "inicio date", "fim date"],
  estados_padrao_acsa: ["idaut_acsa bigint", "padrao_codigo text", "estado text"],
  documentos: ["id_fichero_acsa bigint", "nome text", "situacao_arquivo_acsa text", "enviado_em_acsa timestamptz"],
  evidencias: ["id_origem_acsa bigint", "idaut_acsa bigint", "padrao_codigo text", "descricao text", "registrada_em date", "chave_texto_acsa text"],
  areas_melhoria_acsa: ["id_origem_acsa bigint", "idaut_acsa bigint", "padrao_codigo text", "titulo text", "descricao text", "registrada_em date", "chave_texto_acsa text"],
  descricoes_padrao_acsa: ["chave text", "idaut_acsa bigint", "padrao_codigo text", "descricao text", "registrada_em date"],
  relatorios_acsa: ["id_fichero_acsa bigint", "tipo text", "nome text", "situacao text", "caminho text"],
};

function fonte(tabela) {
  return `jsonb_to_recordset($1::jsonb) as s(${RECORDS[tabela].join(", ")})`;
}

function erro(codigo) { return new Error(codigo); }

export async function importarHistorico(db, lote, { dryRun = false, falharDepoisDosDocumentos = false, numeroLote = randomUUID(), contagensAprovadas } = {}) {
  const query = (sql, params) => db.query(sql, params);
  await query(dryRun ? "begin transaction read only" : "begin");
  try {
    if (!dryRun) await query("select pg_advisory_xact_lock(78188923)");
    const { rows } = await query("select id,manual_id,idpry_acsa from public.projetos where codigo=$1", [lote.codigo]);
    if (rows.length !== 1) throw erro("Projeto inexistente ou ambíguo.");
    const projeto = rows[0];
    if (projeto.idpry_acsa != null && Number(projeto.idpry_acsa) !== lote.idpry_acsa) throw erro("ID de projeto divergente.");
    const catalogo = new Map((await query("select codigo,id from public.padroes where manual_id=$1", [projeto.manual_id])).rows.map(p => [p.codigo,p.id]));
    if ([...lote.estados,...lote.evidencias,...lote.areas,...lote.descricoes].some(p => !catalogo.has(p.padrao_codigo))) {
      throw erro("O lote contém padrões ausentes do catálogo.");
    }
    const resumo = {};
    function conta(tabela, inserir, completar, pular) {
      resumo[tabela] = { inserir, completar, pular };
    }
    async function apply(tabela, linhas, sql, params = []) {
      if (!dryRun && linhas.length) {
        const result = await query(sql, [JSON.stringify(linhas),...params]);
        if (result.rowCount !== linhas.length) throw erro(`Conflito de identidade em ${tabela}.`);
      }
    }
    if (!dryRun) {
      await query("insert into public.lotes_acsa(lote, projeto_id) values ($1, $2)", [numeroLote, projeto.id]);
      await query("select set_config('app.acsa_lote',$1,true), set_config('app.acsa_projeto',$2,true)", [numeroLote, projeto.id]);
    }
    conta("projetos",0,Number(projeto.idpry_acsa==null),Number(projeto.idpry_acsa!=null));
    if (!dryRun && projeto.idpry_acsa==null) await query("update public.projetos set idpry_acsa=$1 where id=$2 and idpry_acsa is null",[lote.idpry_acsa,projeto.id]);

    const existentesCiclos = new Map((await query("select * from public.ciclos_acsa where idaut_acsa=any($1::bigint[])",[lote.ciclos.map(c=>c.idaut_acsa)])).rows.map(c=>[Number(c.idaut_acsa),c]));
    if ([...existentesCiclos.values()].some(c=>c.projeto_id!==projeto.id)) throw erro("Ciclo pertence a outro projeto.");
    const ciclos = lote.ciclos.filter(c=>!existentesCiclos.has(c.idaut_acsa)).map(c=>({...c,projeto_id:projeto.id}));
    conta("ciclos_acsa",ciclos.length,0,lote.ciclos.length-ciclos.length);
    await apply("ciclos_acsa", ciclos, `insert into public.ciclos_acsa(idaut_acsa,projeto_id,tipo,inicio,fim) select s.* from ${fonte("ciclos_acsa")} on conflict do nothing`);

    const idsCiclos = lote.ciclos.map(c=>c.idaut_acsa);
    const estadosAtuais = new Map((await query("select * from public.estados_padrao_acsa where idaut_acsa=any($1::bigint[])",[idsCiclos])).rows.map(s=>[`${s.idaut_acsa}:${s.padrao_codigo}`,s.estado]));
    const estados = lote.estados.filter(s=>{
      const existente = estadosAtuais.get(`${s.idaut_acsa}:${s.padrao_codigo}`);
      if (existente && existente!==s.estado) throw erro("Estado histórico divergente.");
      return !existente;
    });
    conta("estados_padrao_acsa",estados.length,0,lote.estados.length-estados.length);
    await apply("estados_padrao_acsa",estados,`insert into public.estados_padrao_acsa select s.* from ${fonte("estados_padrao_acsa")} on conflict do nothing`);

    const docsAtuais = new Map((await query("select id,id_origem_acsa,situacao_arquivo_acsa from public.documentos where projeto_id=$1",[projeto.id])).rows.filter(d=>d.id_origem_acsa).map(d=>[Number(d.id_origem_acsa),d]));
    const docs = lote.documentos.filter(d=>!docsAtuais.has(d.id_fichero_acsa));
    if (docs.some(d=>d.situacao_arquivo_acsa==="disponivel")) throw erro("Documento válido ausente. Não recarregue automaticamente.");
    conta("documentos",docs.length,0,lote.documentos.length-docs.length);
    await apply("documentos",docs,`insert into public.documentos(projeto_id,nome,id_origem_acsa,situacao_arquivo_acsa,enviado_em_acsa) select $2,s.nome,s.id_fichero_acsa::text,s.situacao_arquivo_acsa,s.enviado_em_acsa from ${fonte("documentos")} on conflict do nothing`,[projeto.id]);
    if (falharDepoisDosDocumentos) throw erro("Falha simulada de teste.");

    const idAcsa = (r)=>r.id_origem_acsa==null ? r.chave_texto_acsa : String(r.id_origem_acsa);
    const evAtuais = new Map((await query("select id,id_origem_acsa,idaut_acsa,chave_texto_acsa,padrao_id from public.evidencias where projeto_id=$1 and (id_origem_acsa is not null or chave_texto_acsa is not null)",[projeto.id])).rows.map(v=>[idAcsa(v),v]));
    const evNovas=[], evCompletar=[];
    for (const ev of lote.evidencias) {
      const existente = evAtuais.get(idAcsa(ev));
      if (!existente) evNovas.push(ev);
      else if (existente.padrao_id!==catalogo.get(ev.padrao_codigo) || (existente.idaut_acsa!=null && Number(existente.idaut_acsa)!==ev.idaut_acsa)) throw erro("Evidência existente divergente.");
      else if (existente.idaut_acsa==null) evCompletar.push(ev);
    }
    conta("evidencias",evNovas.length,evCompletar.length,lote.evidencias.length-evNovas.length-evCompletar.length);
    await apply("evidencias",evNovas,`insert into public.evidencias(projeto_id,padrao_id,descricao,id_origem_acsa,idaut_acsa,chave_texto_acsa,criada_em)
      select $2,p.id,s.descricao,s.id_origem_acsa,s.idaut_acsa,s.chave_texto_acsa,coalesce(s.registrada_em::timestamptz,now())
      from ${fonte("evidencias")} join public.padroes p on p.manual_id=$3 and p.codigo=s.padrao_codigo on conflict do nothing`,[projeto.id,projeto.manual_id]);
    await apply("evidencias",evCompletar,`update public.evidencias e set idaut_acsa=s.idaut_acsa from ${fonte("evidencias")}
      where e.projeto_id=$2 and e.id_origem_acsa=s.id_origem_acsa and e.idaut_acsa is null`,[projeto.id]);

    const arAtuais = new Map((await query("select * from public.areas_melhoria_acsa where idaut_acsa=any($1::bigint[])",[idsCiclos])).rows.map(v=>[idAcsa(v),v]));
    const arNovas = lote.areas.filter(area=>{
      const atual=arAtuais.get(idAcsa(area));
      if(atual && (Number(atual.idaut_acsa)!==area.idaut_acsa || atual.padrao_codigo!==area.padrao_codigo)) throw erro("Área existente divergente.");
      return !atual;
    });
    conta("areas_melhoria_acsa",arNovas.length,0,lote.areas.length-arNovas.length);
    await apply("areas_melhoria_acsa",arNovas,`insert into public.areas_melhoria_acsa(id_origem_acsa,idaut_acsa,padrao_codigo,titulo,descricao,registrada_em,chave_texto_acsa)
      select s.* from ${fonte("areas_melhoria_acsa")} on conflict do nothing`);
    const descrAtuais = new Set((await query("select chave from public.descricoes_padrao_acsa where idaut_acsa=any($1::bigint[])",[idsCiclos])).rows.map(v=>v.chave));
    const descricoes = lote.descricoes.filter(d=>!descrAtuais.has(d.chave));
    conta("descricoes_padrao_acsa",descricoes.length,0,lote.descricoes.length-descricoes.length);
    await apply("descricoes_padrao_acsa",descricoes,`insert into public.descricoes_padrao_acsa select s.* from ${fonte("descricoes_padrao_acsa")} on conflict do nothing`);

    for (const [chave, tabela, entidade, fk] of [
      ["evidencias","evidencias_arquivos","evidencias","evidencia_id"],
      ["areas","areas_acsa_documentos","areas_melhoria_acsa","area_id"],
    ]) {
      const atuais = new Set((await query(`select x.id_origem_acsa,d.id_origem_acsa doc from public.${tabela} v
        join public.${entidade} x on x.id=v.${fk} join public.documentos d on d.id=v.documento_id
        where d.projeto_id=$1`,[projeto.id])).rows.map(v=>`${v.id_origem_acsa}:${v.doc}`));
      const pares = lote[chave].flatMap(v=>v.documentos.map(doc=>({ origem:v.id_origem_acsa,doc })));
      const novos=pares.filter(v=>!atuais.has(`${v.origem}:${v.doc}`));
      conta(tabela,novos.length,0,pares.length-novos.length);
      await apply(tabela,novos,`insert into public.${tabela}(${fk},documento_id)
        select x.id,d.id from jsonb_to_recordset($1::jsonb) s(origem bigint,doc text)
        join public.${entidade} x on x.id_origem_acsa=s.origem
        join public.ciclos_acsa c on c.idaut_acsa=x.idaut_acsa and c.projeto_id=$2
        join public.documentos d on d.projeto_id=c.projeto_id and d.id_origem_acsa=s.doc on conflict do nothing`,[projeto.id]);
    }

    const relAtuais = new Set((await query("select id_fichero_acsa from public.relatorios_acsa where projeto_id=$1",[projeto.id])).rows.map(v=>Number(v.id_fichero_acsa)));
    const caminhoRel = new Map((await query(`select s.id_fichero_acsa,o.name from public.stg_relatorios s join storage.objects o
      on o.bucket_id='acsa-migracao' and split_part(o.name,'/',1)=replace($1,'/','-') and split_part(o.name,'/',2)='relatorios'
      and substring(split_part(o.name,'/',3) from '^([0-9]+)[_. -]')=s.id_fichero_acsa::text
      and o.metadata->>'size'=s.tamanho_bytes::text where s.idpry_acsa=$2`,[lote.codigo,lote.idpry_acsa])).rows.map(v=>[Number(v.id_fichero_acsa),v.name]));
    const relNovos = lote.relatorios.filter(v=>!relAtuais.has(v.id_fichero_acsa)).map(v=>({...v,caminho:v.situacao==="disponivel"?caminhoRel.get(v.id_fichero_acsa):null}));
    const faltam = relNovos.filter(v=>v.situacao==="disponivel" && !v.caminho);
    conta("relatorios_acsa",relNovos.length,0,lote.relatorios.length-relNovos.length);
    if (!dryRun && faltam.length) throw erro("Relatórios precisam da transferência verificada antes da transação.");
    await apply("relatorios_acsa",relNovos,`insert into public.relatorios_acsa(id_fichero_acsa,projeto_id,tipo,nome,situacao,caminho)
      select s.id_fichero_acsa,$2,s.tipo,s.nome,s.situacao,s.caminho from ${fonte("relatorios_acsa")} on conflict do nothing`,[projeto.id]);
    if (!dryRun && contagensAprovadas && !isDeepStrictEqual(resumo, contagensAprovadas)) {
      throw erro("As contagens do banco mudaram após a simulação. Transação cancelada.");
    }
    if (!dryRun) {
      await query(`delete from public.lotes_acsa l where l.lote=$1 and l.projeto_id=$2
        and not exists (select 1 from public.lotes_acsa_itens i where i.lote=l.lote and i.projeto_id=l.projeto_id)`,
      [numeroLote, projeto.id]);
    }
    await query(dryRun ? "rollback" : "commit");
    return { codigo:lote.codigo,lote:dryRun ? null : numeroLote,tabelas:resumo,storage:{ enviar: faltam.length, enviados:0 }, ambiguas:lote.ambiguas };
  } catch (err) {
    await query("rollback");
    throw err;
  }
}

export async function enviarRelatoriosDev(base, lote, storage) {
  const prefixo = `${lote.codigo.replace("/", "-")}/relatorios`;
  const raiz = await realpath(resolve(base,"projetos"));
  const existentes = await storage.listar(prefixo);
  let enviados = 0;
  for (const rel of lote.relatorios) {
    if (rel.situacao !== "disponivel") continue;
    const associados = existentes.filter(item=>item.nome.match(/^([0-9]+)[_. -]/)?.[1]===String(rel.id_fichero_acsa));
    if (associados.length === 1 && associados[0].bytes === rel.tamanho_bytes) {
      const caminho = `${prefixo}/${associados[0].nome}`;
      if (createHash("sha256").update(await storage.ler(caminho)).digest("hex") !== rel.sha256) {
        throw erro("SHA-256 do relatório existente diverge.");
      }
      continue;
    }
    if (associados.length) throw erro("Objeto de relatório divergente.");
    const arquivo = await realpath(resolve(raiz,rel.arquivo_local.replaceAll("\\","/")));
    const relpath = relative(raiz,arquivo);
    if (isAbsolute(relpath) || relpath.split(/[\\/]/)[0]==="..") throw erro("Caminho fora da extração.");
    const nomeLocal = basename(arquivo);
    if (!nomeLocal.startsWith(`${rel.id_fichero_acsa}_`)) throw erro("ID do arquivo de relatório divergente.");
    const extensao = nomeLocal.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
    if (!extensao) throw erro("Extensão do relatório inválida.");
    const destino = `${rel.id_fichero_acsa}.${extensao}`;
    const bytes = await readFile(arquivo);
    if (bytes.length !== rel.tamanho_bytes || createHash("sha256").update(bytes).digest("hex") !== rel.sha256) {
      throw erro("Conteúdo do relatório divergente.");
    }
    await storage.enviar(`${prefixo}/${destino}`,bytes,rel.mime || "application/octet-stream");
    enviados++;
  }
  return enviados;
}

const REF_PRODUCAO = "rkrjmsenzgyjeplsebxb";
const PILOTOS = new Set(["2017/001", "2025/004", "2025/005_R1"]);

async function compararSimulacao(caminho, plano, lote) {
  const [cabecalho, ...linhas] = (await readFile(caminho, "utf8")).replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  if (cabecalho !== "projeto;tabela;inserir;completar;pular;enviar;com_data;sem_data;datas_invalidas") {
    throw erro("CSV sem o cabeçalho da simulação corrigida.");
  }
  const esperado = new Map(Object.entries(plano.tabelas).map(([tabela, contagem]) =>
    [tabela, [contagem.inserir, contagem.completar, contagem.pular, 0, 0, 0, 0]]));
  esperado.set("storage_relatorios", [0, 0, 0, plano.storage.enviar, 0, 0, 0]);
  esperado.set("storage_anexos", [0, 0, lote.documentos.filter(d => d.situacao_arquivo_acsa === "disponivel").length, 0, 0, 0, 0]);
  const areasComData = lote.areas.filter(area => area.registrada_em).length;
  const descricoesComData = lote.descricoes.filter(item => item.registrada_em).length;
  esperado.get("areas_melhoria_acsa").splice(4, 3, areasComData, lote.areas.length - areasComData, lote.datas_invalidas);
  esperado.get("descricoes_padrao_acsa").splice(4, 2, descricoesComData, lote.descricoes.length - descricoesComData);
  for (const linha of linhas) {
    const [projeto, tabela, ...valores] = linha.split(";");
    if (projeto !== plano.codigo) continue;
    if (!valores.every(valor => /^\d+$/.test(valor)) || !isDeepStrictEqual(valores.map(Number), esperado.get(tabela))) {
      throw erro("Plano atual diverge da simulação aprovada. Gravação cancelada.");
    }
    esperado.delete(tabela);
  }
  if (esperado.size) throw erro("CSV incompleto para o projeto. Gravação cancelada.");
}

async function main() {
  if (modo === "--aplicar-producao") {
    if (!base || refInformada !== REF_PRODUCAO || !PILOTOS.has(codigo)
      || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(numeroLote ?? "") || !csvPlano || !process.stdin.isTTY) {
      throw erro("Informe projeto piloto, project ref, número do lote e CSV aprovado em um terminal interativo.");
    }
    const url = new URL(process.env.ACSA_HISTORICO_PROD_URL ?? "postgres://invalid");
    const endpoint = new URL(process.env.ACSA_HISTORICO_STORAGE_PROD_URL ?? "https://invalid");
    const direta = url.hostname === `db.${REF_PRODUCAO}.supabase.co`;
    const pooler = url.hostname.endsWith(".pooler.supabase.com") && url.username.endsWith(`.${REF_PRODUCAO}`);
    if ((!direta && !pooler) || !["postgres:", "postgresql:"].includes(url.protocol)
      || url.searchParams.get("sslmode") !== "verify-full" || endpoint.origin !== `https://${REF_PRODUCAO}.supabase.co`
      || !process.env.ACSA_HISTORICO_STORAGE_PROD_KEY) {
      throw erro("Configure as credenciais dedicadas e os endpoints do projeto aprovado.");
    }
    const terminal = createInterface({input:process.stdin,output:process.stdout});
    const frase = `APLICAR ${codigo} ${numeroLote}`;
    try {
      if (await terminal.question(`Digite ${frase} para confirmar: `) !== frase) throw erro("Confirmação incorreta.");
    } finally { terminal.close(); }
    await executar(base,codigo,url,{endpoint, chave:process.env.ACSA_HISTORICO_STORAGE_PROD_KEY, numeroLote, csvPlano});
    return;
  }
  if (modo === "--desfazer-carga") {
    const url = new URL(process.env.ACSA_HISTORICO_DEV_URL ?? "postgres://invalid");
    validarDev(url);
    if (!codigo || !refInformada) throw erro("Informe projeto e número do lote local.");
    const db = new Client({connectionString:url.href});
    await db.connect();
    try {
      const { rows } = await db.query("select app.desfazer_carga_acsa($1,$2) as alteracoes", [refInformada,codigo]);
      console.log(JSON.stringify({codigo,lote:refInformada,...rows[0]}));
    } finally { await db.end(); }
    return;
  }
  if (!base || !codigo || !["--dry-run","--aplicar-dev"].includes(modo)) throw erro("Uso: node scripts/importar-historico-acsa.mjs <extração> <projeto> --dry-run|--aplicar-dev");
  const url = new URL(process.env.ACSA_HISTORICO_DEV_URL ?? "postgres://invalid");
  validarDev(url);
  await executar(base,codigo,url);
}

function validarDev(url) {
  if (!["localhost","127.0.0.1","[::1]"].includes(url.hostname) || !/^\/acsa_(dev|test)(_|$)/.test(url.pathname)) {
    throw erro("Use apenas o Postgres local de desenvolvimento acsa_dev ou acsa_test.");
  }
}

async function executar(base,codigo,url,producao) {
  const db = new Client({connectionString:url.href});
  const lote = await lerLote(base,codigo);
  await db.connect();
  try {
    const plano = await importarHistorico(db,lote,{dryRun:true});
    if (modo === "--dry-run") { console.log(JSON.stringify(plano)); return; }
    if (producao) {
      await compararSimulacao(producao.csvPlano, plano, lote);
      await db.query("begin transaction read only");
      try {
        const anterior = await db.query(`select 1 from public.lotes_acsa l
          join public.projetos p on p.id=l.projeto_id
          where p.codigo=$1 and l.lote=$2`,[codigo,producao.numeroLote]);
        if (anterior.rowCount) throw erro("O número de lote já foi usado neste projeto.");
      } finally { await db.query("rollback"); }
    }
    let enviados = 0;
    if (plano.storage.enviar) {
      const endpoint = producao?.endpoint ?? new URL(process.env.ACSA_HISTORICO_STORAGE_DEV_URL ?? "http://invalid");
      const chave = producao?.chave ?? process.env.ACSA_HISTORICO_STORAGE_DEV_KEY;
      if (!producao && (!["localhost","127.0.0.1","[::1]"].includes(endpoint.hostname) || !chave)) {
        throw erro("Configure somente o Storage local de desenvolvimento.");
      }
      const { createClient } = await import("@supabase/supabase-js");
      const bucket = createClient(endpoint.origin,chave,
        {auth:{persistSession:false,autoRefreshToken:false}}).storage.from("acsa-migracao");
      enviados = await enviarRelatoriosDev(base,lote,{
        async listar(prefixo) {
          const {data,error}=await bucket.list(prefixo,{limit:1000});
          if(error || data.length===1000) throw erro("Não foi possível listar o lote de relatórios.");
          return data.map(item=>({nome:item.name,bytes:Number(item.metadata?.size)}));
        },
        async enviar(path,bytes,contentType) {
          const {error}=await bucket.upload(path,bytes,{contentType,upsert:false});
          if(error) throw erro("Falha no envio verificado do relatório.");
        },
        async ler(path) {
          const {data,error}=await bucket.download(path);
          if(error) throw erro("Não foi possível verificar o relatório existente.");
          return Buffer.from(await data.arrayBuffer());
        },
      });
    }
    const resultado = await importarHistorico(db,lote,{
      numeroLote:producao?.numeroLote,
      contagensAprovadas:producao ? plano.tabelas : undefined,
    });
    resultado.storage.enviados = enviados;
    console.log(JSON.stringify(resultado));
  }
  finally { await db.end(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase()===process.argv[1].toLowerCase()) {
  main().catch(err=>{ console.error(err.code ? `Falha no importador (${err.code}).` : err.message); process.exitCode=1; });
}
