import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enviarRelatoriosDev, importarHistorico } from "./importar-historico-acsa.mjs";

const modulo = process.env.ACSA_PGLITE_MODULE || "@electric-sql/pglite";
const { PGlite } = await import(modulo);
const db = new PGlite();
const projeto="10000000-0000-4000-8000-000000000001";
const outro="10000000-0000-4000-8000-000000000002";
const manual="20000000-0000-4000-8000-000000000001";
const padrao="30000000-0000-4000-8000-000000000001";
const usuario="40000000-0000-4000-8000-000000000001";
const codigo="ES 9 01.01_00";

await db.exec(`
create schema app;
create schema storage;
create role app_sessao;
grant usage on schema app to app_sessao;
create table public.projetos(id uuid primary key,codigo text unique,manual_id uuid, etapa text default 'rascunho');
create table public.padroes(id uuid primary key,manual_id uuid,codigo text);
create table public.documentos(id uuid primary key default gen_random_uuid(),projeto_id uuid references projetos,nome text,id_origem_acsa text);
create table public.evidencias(id uuid primary key default gen_random_uuid(),projeto_id uuid references projetos,padrao_id uuid references padroes,
  descricao text, id_origem_acsa bigint, criada_em timestamptz default now(), etapa text default 'enviada');
create table public.padroes_nao_aplicaveis(projeto_id uuid,padrao_id uuid);
create function app.impede_apagar_evidencia() returns trigger language plpgsql as $$
begin raise exception 'evidências acumulam entre rodadas e não são apagadas' using errcode = '42501'; end;
$$;
create trigger evidencias_nao_apagam before delete on public.evidencias
for each row execute function app.impede_apagar_evidencia();
create table public.aprovacoes_evidencia(evidencia_id uuid references evidencias);
create table public.evidencias_arquivos(evidencia_id uuid references evidencias,documento_id uuid references documentos,primary key(evidencia_id,documento_id));
create table public.stg_relatorios(id_fichero_acsa bigint,idpry_acsa bigint,tamanho_bytes bigint);
create table storage.objects(bucket_id text,name text,metadata jsonb);
create table public.avisos(id int);
grant select, insert, update, delete on public.evidencias, public.evidencias_arquivos, public.aprovacoes_evidencia to app_sessao;
grant select on public.projetos,public.documentos to app_sessao;
create function app.usuario_atual() returns uuid language sql stable as $$
  select nullif(current_setting('app.usuario',true),'')::uuid
$$;
create function app.pode_ler_documento(id uuid) returns boolean language sql stable as $$
  select app.usuario_atual()='${usuario}'::uuid and id='${projeto}'::uuid
$$;
insert into projetos(id,codigo,manual_id) values ('${projeto}','2000/900','${manual}'),('${outro}','2000/901','${manual}');
insert into padroes values ('${padrao}','${manual}','${codigo}');
insert into documentos(projeto_id,nome,id_origem_acsa) values ('${projeto}','Modelo','11');
insert into evidencias(projeto_id,padrao_id,descricao,id_origem_acsa,etapa) values ('${projeto}','${padrao}','Preservar',51,'conferida');
insert into stg_relatorios values (80,10,4);
insert into storage.objects values ('acsa-migracao','2000-900/relatorios/80_teste.pdf','{"size":4}');
`);
const arquivo = (nome) => readFile(new URL(nome,import.meta.url),"utf8");
await db.exec(await arquivo("../supabase/migrations/20261228000001_historico_acsa.sql"));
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
assert.equal(await count("evidencias"),3);
assert.equal(await count("areas_melhoria_acsa"),3);
assert.equal(await count("descricoes_padrao_acsa"),1);
assert.equal(await count("avisos"),0);
assert.equal((await db.query("select etapa from projetos where codigo='2000/900'")).rows[0].etapa,"rascunho");
assert.deepEqual((await db.query("select descricao,etapa from evidencias where id_origem_acsa=51")).rows[0],{descricao:"Preservar",etapa:"conferida"});
assert.equal((await db.query("select (select count(*) from evidencias where id_origem_acsa=51) e,(select count(*) from areas_melhoria_acsa where id_origem_acsa=51) a")).rows[0].e,1);
assert.equal((await db.query("select descricao from areas_melhoria_acsa where id_origem_acsa=53")).rows[0].descricao,null);
assert.equal((await db.query("select descricao from areas_melhoria_acsa where id_origem_acsa=51")).rows[0].descricao,"Ação fictícia");
const segunda=await importarHistorico(db,lote);
assert.equal(segunda.storage.enviados,0);
assert.ok(Object.values(segunda.tabelas).every(x=>x.inserir===0 && x.completar===0));
await db.query("insert into ciclos_acsa(idaut_acsa,projeto_id) values (101,$1)",[outro]);
await db.exec(`begin; select set_config('app.usuario','${usuario}',true); set local role app_sessao;`);
assert.deepEqual((await db.query("select idaut_acsa from ciclos_acsa order by idaut_acsa")).rows,[{idaut_acsa:10}]);
assert.equal(await count("areas_acsa_documentos"),2);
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
  "insert into aprovacoes_evidencia select id from evidencias where id_origem_acsa=51",
]) {
  await db.exec("begin; set local role app_sessao;");
  await assert.rejects(db.query(comando),/somente leitura|não são apagadas/);
  await db.exec("rollback");
}
await db.query("delete from ciclos_acsa where idaut_acsa=101");
await assert.rejects(db.exec(await arquivo("../db/reversao/20261228000003_lotes_historico_acsa.sql")),/lotes ACSA ativos/);
await db.query("rollback");
await db.query("insert into aprovacoes_evidencia select id from evidencias where id_origem_acsa=52");
const comDependencia = await retrato();
await assert.rejects(db.query("select app.desfazer_carga_acsa($1,$2)", [primeira.lote,lote.codigo]),/vinculado a trabalho externo/);
assert.deepEqual(await retrato(),comDependencia);
await db.query("delete from aprovacoes_evidencia");
await db.query("select app.desfazer_carga_acsa($1,$2)", [primeira.lote,lote.codigo]);
assert.deepEqual(await retrato(),antes);
console.log("Carga e desfazimento: conteúdo e contagens iguais em 10 tabelas; dependência externa bloqueou o desfazimento.");
await db.exec(await arquivo("../db/reversao/20261228000003_lotes_historico_acsa.sql"));
await db.exec(await arquivo("../db/reversao/20261228000002_proteger_historico_acsa.sql"));
await db.exec(await arquivo("../db/reversao/20261228000001_historico_acsa.sql"));
assert.equal((await db.query("select to_regclass('public.ciclos_acsa') t")).rows[0].t,null);
assert.equal(await count("documentos"),1);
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
console.log("Histórico: simulação, rollback, retomada, idempotência, preservação, isolamento e reversão SQL verificados.");
await db.close();
