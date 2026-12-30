import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdir, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compararSimulacao, conferirPlano, desfazer, enviarRelatoriosDev, importarHistorico, transferir, validarPlano, validarSessao } from "./importar-historico-acsa.mjs";

const modulo = process.env.ACSA_PGLITE_MODULE || "@electric-sql/pglite";
const { PGlite } = await import(modulo);
const db = new PGlite();
const projeto="10000000-0000-4000-8000-000000000001";
const outro="10000000-0000-4000-8000-000000000002";
const padrao="30000000-0000-4000-8000-000000000001";
const usuario="40000000-0000-4000-8000-000000000001";
const codigo="ES 9 01.01_00";

const arquivo = (nome) => readFile(new URL(nome,import.meta.url),"utf8");
await db.exec(`
create schema storage;
create table storage.objects(bucket_id text,name text,metadata jsonb);
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint);
`);
const dir = "../supabase/migrations/";
const migrations = (await readdir(new URL(dir,import.meta.url))).filter(f=>f.endsWith(".sql")).sort();
assert.ok(migrations.length >= 29);
for (const file of migrations) {
  try { await db.exec(await arquivo(dir+file)); }
  catch (e) { throw new Error(file+" "+e.message); }
}
console.log(migrations.length,"migrações reais aplicadas");
const membro = randomUUID(), fora = randomUUID(), terceiro = randomUUID();
await db.exec(`
select set_config('app.perfil','admin_ibes',false);
insert into usuarios(id,nome,perfil) values ('${usuario}','Admin','admin_ibes'),
 ('${membro}','Cliente','responsavel_projeto'), ('${fora}','Externo','responsavel_projeto');
insert into projetos(id,codigo,manual_id,organizacao_id,nome)
select x.id::uuid,x.codigo,p.manual_id,p.organizacao_id,'Modelo' from projetos p
cross join (values ('${projeto}','2000/900'),('${outro}','2000/901'),('${terceiro}','2000/902')) x(id,codigo)
where p.codigo='2026/001';
insert into projeto_membros(usuario_id,projeto_id,perfil) values ('${membro}','${projeto}','responsavel_projeto');
insert into padroes(id,manual_id,codigo,titulo,grupo) select '${padrao}',manual_id,'${codigo}','Modelo','I' from projetos where id='${projeto}';
insert into documentos(projeto_id,nome,id_origem_acsa) values ('${projeto}','Modelo','11');
insert into evidencias(projeto_id,padrao_id,descricao,id_origem_acsa,etapa) values ('${projeto}','${padrao}','Preservar',51,'conferida');
insert into stg_relatorios(id_fichero_acsa,idpry_acsa,tamanho_bytes) values (80,10,4);
insert into storage.objects values ('acsa-migracao','2000-900/relatorios/80_teste.pdf','{"size":4}');
`);
const ref = {idaut_acsa:10,padrao_codigo:codigo};
const lote = {
  idpry_acsa:10,codigo:"2000/900", ciclos:[{idaut_acsa:10}],
  estados:[{...ref,estado:"nao_se_aplica"}],
  documentos:[{id_fichero_acsa:11,nome:"Modelo",situacao_arquivo_acsa:"disponivel"},{id_fichero_acsa:12,nome:"Indisponível",situacao_arquivo_acsa:"indisponivel_na_origem"}],
  evidencias:[{...ref,id_origem_acsa:51,descricao:"Não substituir",documentos:[11]},
    {...ref,id_origem_acsa:52,descricao:"Sem arquivo físico",documentos:[12]},
    {...ref,chave_texto_acsa:"ev:10:1",descricao:"Texto fictício",documentos:[]}],
  areas:[{...ref,id_origem_acsa:51,titulo:"Área e descrição",descricao:"Ação fictícia",registrada_em:"2020-01-01",documentos:[11]},
    {...ref,id_origem_acsa:53,titulo:"Área sem descrição",documentos:[12]},
    {...ref,chave_texto_acsa:"area:10:1",descricao:"Área só de texto",documentos:[]}],
  descricoes:[{...ref,chave:"desc:10:1",descricao:"Sem pareamento"}],
  relatorios:[{id_fichero_acsa:80,tipo:"relatorio",nome:"teste.pdf",situacao:"disponivel"},
    {id_fichero_acsa:81,tipo:"certificado",nome:"indisponível.pdf",situacao:"indisponivel_na_origem"}],
  ambiguas:[],
};
const count=async tabela=>Number((await db.query(`select count(*) n from ${tabela}`)).rows[0].n);
const tabelas = ["projetos","ciclos_acsa","estados_padrao_acsa","documentos","evidencias",
  "evidencias_arquivos","areas_melhoria_acsa","areas_acsa_documentos","descricoes_padrao_acsa","relatorios_acsa"];
const retrato = () => Promise.all(tabelas.map(async tabela =>
  (await db.query(`select to_jsonb(t) as dado from ${tabela} t order by to_jsonb(t)::text`)).rows));
const antes = await retrato();
const ensaio=await importarHistorico(db,lote,{dryRun:true});
assert.equal(ensaio.tabelas.evidencias.inserir,2);
assert.equal(await count("ciclos_acsa"),0);
await assert.rejects(importarHistorico(db,lote,{falharDepoisDosDocumentos:true}),/Falha simulada/);
assert.equal(await count("documentos"),1);
assert.equal(await count("ciclos_acsa"),0);
const primeira=await importarHistorico(db,lote);
assert.equal(primeira.tabelas.evidencias.completar,1);
assert.equal(await count("evidencias where id_origem_acsa in (51,52) or chave_texto_acsa is not null"),3);
assert.equal(await count("areas_melhoria_acsa"),3);
assert.equal(await count("descricoes_padrao_acsa"),1);
assert.deepEqual((await retrato())[0].map(x=>x.dado.estado),antes[0].map(x=>x.dado.estado));
assert.deepEqual((await db.query("select descricao,etapa from evidencias where id_origem_acsa=51")).rows[0],{descricao:"Preservar",etapa:"conferida"});
assert.equal((await db.query("select (select count(*) from evidencias where id_origem_acsa=51) e,(select count(*) from areas_melhoria_acsa where id_origem_acsa=51) a")).rows[0].e,1);
assert.equal((await db.query("select descricao from areas_melhoria_acsa where id_origem_acsa=53")).rows[0].descricao,null);
assert.equal((await db.query("select descricao from areas_melhoria_acsa where id_origem_acsa=51")).rows[0].descricao,"Ação fictícia");
const segunda=await importarHistorico(db,lote);
assert.equal(segunda.storage.enviados,0);
assert.ok(Object.values(segunda.tabelas).every(x=>x.inserir===0 && x.completar===0));
await db.exec("begin");
for (const [id, ciclo] of [[outro,101],[terceiro,102]]) {
  await db.exec(`
    insert into ciclos_acsa(idaut_acsa,projeto_id) values (${ciclo},'${id}');
    insert into estados_padrao_acsa values (${ciclo},'${codigo}','pendente');
    insert into descricoes_padrao_acsa values ('d${ciclo}',${ciclo},'${codigo}','Modelo');
    insert into relatorios_acsa values (${ciclo},'${id}','relatorio','Modelo',null,'indisponivel_na_origem');
    with a as (insert into areas_melhoria_acsa(idaut_acsa,padrao_codigo,id_origem_acsa)
      values (${ciclo},'${codigo}',${ciclo}) returning id),
    d as (insert into documentos(projeto_id,nome) values ('${id}','Modelo') returning id)
    insert into areas_acsa_documentos select a.id,d.id from a,d;
  `);
}
const sessao = (id,perfil) => db.exec(`set local role app_sessao;
  select set_config('app.usuario','${id}',true),set_config('app.perfil','${perfil}',true)`);
const historico = ['ciclos_acsa','estados_padrao_acsa','areas_melhoria_acsa','areas_acsa_documentos','descricoes_padrao_acsa','relatorios_acsa'];
console.log(historico.join(' | '));
for (const [nome,id,perfil,esperado] of [
  ['IBES',usuario,'admin_ibes',[3,3,5,4,3,4]],
  ['Cliente membro',membro,'responsavel_projeto',[1,1,3,2,1,2]],
  ['Cliente externo',fora,'responsavel_projeto',[0,0,0,0,0,0]],
]) {
  await sessao(id,perfil);
  const totais = await Promise.all(historico.map(count));
  assert.deepEqual(totais,esperado);
  if (id===membro) assert.deepEqual((await db.query("select projeto_id from ciclos_acsa")).rows,[{projeto_id:projeto}]);
  console.log('app_sessao',nome,totais.join(' | '));
}
await assert.rejects(db.query("select * from public.lotes_acsa_itens"),/permission denied/);
await db.exec(`rollback; begin; select set_config('app.usuario','${usuario}',true); set local role app_sessao;`);
await assert.rejects(db.query("insert into ciclos_acsa values (999,gen_random_uuid())"),/permission denied/);
await db.query("rollback");
assert.equal((await db.query("select app.estado_evidencia($1,$2) estado",[projeto,padrao])).rows[0].estado,"ausente");
for (const comando of [
  "update evidencias set etapa='chancelada' where id_origem_acsa=51",
  "update evidencias set descricao='Alterada' where chave_texto_acsa is not null",
  "delete from evidencias where id_origem_acsa=52",
  "delete from evidencias_arquivos",
  "insert into aprovacoes_evidencia(evidencia_id,acao,usuario_id) select id,'envio','40000000-0000-4000-8000-000000000001' from evidencias where id_origem_acsa=51",
]) {
  await db.exec("begin");
  await sessao(usuario,"admin_ibes");
  try {
    const result = await db.query(comando);
    assert.equal(result.affectedRows,0,comando);
  } catch (e) {
    assert.match(e.message,/somente leitura|não são apagadas|permission denied|row-level security/);
  }
  await db.exec("rollback");
}

await assert.rejects(db.exec(await arquivo("../db/reversao/20261228000003_lotes_historico_acsa.sql")),/lotes ACSA ativos/);
await db.query("rollback");
await db.query("insert into aprovacoes_evidencia(evidencia_id,acao,usuario_id) select id,'envio','40000000-0000-4000-8000-000000000001' from evidencias where id_origem_acsa=52");
const comDependencia = await retrato();
await assert.rejects(db.query("select app.desfazer_carga_acsa($1,$2)", [primeira.lote,lote.codigo]),/vinculado a trabalho externo/);
assert.deepEqual(await retrato(),comDependencia);
await db.query("delete from aprovacoes_evidencia where evidencia_id in (select id from evidencias where id_origem_acsa=52)");
await db.query("select app.desfazer_carga_acsa($1,$2)", [primeira.lote,lote.codigo]);
assert.deepEqual(await retrato(),antes);
console.log("Carga e desfazimento: conteúdo e contagens iguais em 10 tabelas; dependência externa bloqueou o desfazimento.");
const pasta = await mkdtemp(join(tmpdir(),"acsa-historico-teste-"));
try {
  await mkdir(join(pasta,"projetos","dados"),{recursive:true});
  const bytes = Buffer.from("teste");
  await writeFile(join(pasta,"projetos","dados","80_Relatório de avaliação (ação).pdf"),bytes);
  const objetos = new Map();
  const loteStorage = {codigo:"2000/900",relatorios:[{
    id_fichero_acsa:80,arquivo_local:"dados/80_Relatório de avaliação (ação).pdf",situacao:"disponivel",
    tamanho_bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex"),
  }]};
  const fake = {
    listar:async()=>[...objetos.entries()].map(([c,b])=>({nome:c.split("/").at(-1),bytes:b.length})),
    enviar:async(c,b)=>{ assert.equal(objetos.has(c),false); objetos.set(c,b); },
    ler:async(c)=>objetos.get(c),
  };
  assert.equal(await enviarRelatoriosDev(pasta,loteStorage,fake),1);
  assert.equal(await enviarRelatoriosDev(pasta,loteStorage,fake),0);
  objetos.set("2000-900/relatorios/80.pdf",Buffer.from("outro"));
  await assert.rejects(enviarRelatoriosDev(pasta,loteStorage,fake),/SHA-256/);
  await validarSessao(db);
  await db.exec("set role app_sessao");
  await assert.rejects(validarSessao(db),/postgres/);
  await db.exec("reset role");
  objetos.clear();
  const relatorios = [];
  for (let id=201; id<=205; id++) {
    const arquivo_local = `dados/${id}_Modelo.pdf`;
    const conteudo = Buffer.from(String(id));
    await writeFile(join(pasta,"projetos",arquivo_local),conteudo);
    relatorios.push({id_fichero_acsa:id,arquivo_local,nome:"Modelo.pdf",tipo:"relatorio",
      situacao:"disponivel",tamanho_bytes:3,sha256:createHash("sha256").update(conteudo).digest("hex")});
    await db.query("insert into stg_relatorios(id_fichero_acsa,idpry_acsa,tamanho_bytes) values ($1,10,3)",[id]);
  }
  const piloto = {...lote,relatorios,datas_invalidas:0};
  const storage = {...fake,async enviar(c,b) {
    await fake.enviar(c,b);
    await db.query("insert into storage.objects values ('acsa-migracao',$1,$2)",[c,JSON.stringify({size:b.length})]);
  }};
  const csv = join(pasta,"aprovado.csv");
  const simular = ()=>importarHistorico(db,piloto,{dryRun:true});
  const inicial = await simular();
  await writeFile(csv,[
    "projeto;tabela;inserir;completar;pular;enviar;com_data;sem_data;datas_invalidas",
    ...Object.entries(inicial.tabelas).map(([t,c])=>
      `2000/900;${t};${c.inserir};${c.completar};${c.pular};0;${t==="areas_melhoria_acsa"?"1;2":t==="descricoes_padrao_acsa"?"0;1":"0;0"};0`),
    "2000/900;storage_relatorios;0;0;0;5;0;0;0","2000/900;storage_anexos;0;0;1;0;0;0;0",
  ].join("\n"));
  assert.deepEqual(await compararSimulacao(csv,inicial,piloto),[]);
  assert.throws(()=>conferirPlano(inicial),/pendentes/);
  assert.equal(await transferir(pasta,piloto,storage,inicial),5);
  const opcoes = {numeroLote:"retomada",contagensAprovadas:inicial.tabelas};
  await assert.rejects(importarHistorico(db,piloto,{...opcoes,falharDepoisDosDocumentos:true}),/Falha simulada/);
  assert.deepEqual(await retrato(),antes);
  assert.equal(objetos.size,5);
  const tentativa = await simular();
  const delta = await compararSimulacao(csv,tentativa,piloto);
  assert.deepEqual(delta.map(d=>[d.tabela,d.aprovado[3],d.atual[3]]),[["storage_relatorios",5,0]]);
  validarPlano(delta,piloto);
  assert.throws(()=>validarPlano([{...delta[0],tabela:"documentos"}],piloto),/diverge/);
  const caminho = "2000-900/relatorios/201.pdf";
  objetos.set(caminho,Buffer.from("000"));
  await assert.rejects(transferir(pasta,piloto,storage,tentativa),/SHA-256/);
  objetos.set(caminho,Buffer.from("201"));
  assert.equal(await transferir(pasta,piloto,storage,tentativa),0);
  await importarHistorico(db,piloto,opcoes);
  const final = await simular();
  conferirPlano(final);
  await transferir(pasta,piloto,storage,final,true);
  assert.equal(await count("relatorios_acsa"),5);
  console.log("Retomada: 5 enviados, rollback SQL, SHA-256 divergente bloqueado, 0 reenvios, 5 registrados. Conferência: 0 inserir, 0 completar, 0 enviar.");
  const desfeito = await desfazer(db,piloto.codigo,opcoes.numeroLote);
  assert.equal(Number(desfeito.alteracoes),desfeito.porTabela.reduce((n,t)=>n+Number(t.alteracoes),0));
  assert.deepEqual(await retrato(),antes);
  if (process.argv.includes("--storage-real")) {
    const endpoint = new URL(process.env.ACSA_HISTORICO_STORAGE_DEV_URL ?? "http://invalid");
    assert.ok(["localhost","127.0.0.1","[::1]"].includes(endpoint.hostname), "Storage precisa ser local.");
    assert.ok(process.env.ACSA_HISTORICO_STORAGE_DEV_KEY, "Informe a credencial local no ambiente.");
    const { createClient } = await import("@supabase/supabase-js");
    const supabase = createClient(endpoint.origin, process.env.ACSA_HISTORICO_STORAGE_DEV_KEY,
      {auth:{persistSession:false,autoRefreshToken:false}});
    const nome = `acsa-teste-${randomUUID()}`;
    const criado = await supabase.storage.createBucket(nome, {public:false});
    assert.ifError(criado.error);
    const bucket = supabase.storage.from(nome);
    try {
      const adapter = {
        async listar(prefixo) {
          const {data,error} = await bucket.list(prefixo);
          assert.ifError(error);
          return data.map(item => ({nome:item.name,bytes:Number(item.metadata?.size)}));
        },
        async enviar(caminho, conteudo, tipo) {
          const {error} = await bucket.upload(caminho, conteudo, {contentType:tipo,upsert:false});
          assert.ifError(error);
        },
        async ler(caminho) {
          const {data,error} = await bucket.download(caminho);
          assert.ifError(error);
          return Buffer.from(await data.arrayBuffer());
        },
      };
      assert.equal(await enviarRelatoriosDev(pasta,loteStorage,adapter),1);
      assert.equal(await enviarRelatoriosDev(pasta,loteStorage,adapter),0);
      assert.deepEqual(await adapter.ler("2000-900/relatorios/80.pdf"),bytes);
      console.log("Storage local real: chave ASCII, leitura, SHA-256 e idempotência verificados.");
    } finally {
      assert.ifError((await supabase.storage.emptyBucket(nome)).error);
      assert.ifError((await supabase.storage.deleteBucket(nome)).error);
    }
  }

} finally {
  await rm(pasta,{recursive:true});
}
await db.exec(await arquivo("../db/reversao/20261228000003_lotes_historico_acsa.sql"));
await db.exec(await arquivo("../db/reversao/20261228000002_proteger_historico_acsa.sql"));
await db.exec(await arquivo("../db/reversao/20261228000001_historico_acsa.sql"));
assert.equal((await db.query("select to_regclass('public.ciclos_acsa') t")).rows[0].t,null);
assert.equal(await count("documentos"),1);
console.log("Histórico: simulação, rollback, retomada, idempotência, preservação, isolamento e reversão SQL verificados.");
await db.close();

