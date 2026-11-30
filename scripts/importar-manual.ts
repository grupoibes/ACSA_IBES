// Importa um manual (planilha .xlsx no formato da tela /importar-manual) para o Postgres.
// Usa a mesma leitura e a mesma conferência de totais da tela (src/lib/importacao/manual.ts).
//
// Uso (na raiz do repositório, com ACSAS_DATABASE_URL no .env):
//   npx tsx scripts/importar-manual.ts --arquivo <planilha.xlsx> --totais <totais.txt> --titulo "<título>"
//     [--limiares 70,100,40,100,70] [--prazo-meses 12] [--confirmar]
//
// Sem --confirmar é um ensaio: grava tudo dentro de uma transação, confere as restrições do
// banco e desfaz no fim. Com --confirmar, a mesma transação é gravada.
// totais.txt: uma linha por critério, "01 12" (código do critério e quantidade de padrões).
// limiares: I avançado, I superior, II ótimo, II excelente, III excelente (padrão da amostra ME 5).

import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { lerPlanilha, lerTotaisInformados, resumir, validarTotais, type PlanilhaManual } from "../src/lib/importacao/manual";

const AMBITOS = ["I", "II", "III", "IV", "V"];
const NUCLEO = new Set(["", "núcleo", "nucleo"]);

type Opcoes = {
  arquivo: string;
  totais: string;
  titulo: string;
  limiares: number[];
  prazoMeses: number;
  confirmar: boolean;
};

function opcoes(argv: string[]): Opcoes {
  const valor = (nome: string) => {
    const i = argv.indexOf(nome);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const arquivo = valor("--arquivo");
  const totais = valor("--totais");
  const titulo = valor("--titulo")?.trim();
  if (!arquivo || !totais || !titulo) {
    throw new Error('Informe --arquivo <planilha.xlsx>, --totais <totais.txt> e --titulo "<título do manual>".');
  }
  const limiares = (valor("--limiares") ?? "70,100,40,100,70").split(",").map(Number);
  if (limiares.length !== 5 || limiares.some((n) => !Number.isInteger(n) || n < 0 || n > 100)) {
    throw new Error("--limiares precisa de 5 inteiros entre 0 e 100.");
  }
  const prazoMeses = Number(valor("--prazo-meses") ?? 12);
  if (!Number.isInteger(prazoMeses) || prazoMeses <= 0) throw new Error("--prazo-meses precisa ser inteiro positivo.");
  return { arquivo, totais, titulo, limiares, prazoMeses, confirmar: argv.includes("--confirmar") };
}

function urlDoBanco(): string {
  if (process.env.ACSAS_DATABASE_URL) return process.env.ACSAS_DATABASE_URL;
  const env = path.resolve(".env");
  if (fs.existsSync(env)) {
    for (const linha of fs.readFileSync(env, "utf8").split(/\r?\n/)) {
      const casado = linha.match(/^ACSAS_DATABASE_URL=(.*)$/);
      if (casado) return casado[1].trim().replace(/^"|"$/g, "");
    }
  }
  throw new Error("ACSAS_DATABASE_URL não está no ambiente nem no .env.");
}

/** Confere a coerência interna da planilha antes de tocar no banco. */
function conferir(planilha: PlanilhaManual): string {
  const manuais = new Set([
    ...planilha.padroes.map((p) => p.manual),
    ...planilha.elementos.map((e) => e.manual),
    ...planilha.requisitos.map((r) => r.manual),
    ...planilha.provas.map((p) => p.manual),
  ]);
  if (manuais.size !== 1) throw new Error(`A planilha precisa ter um só manual; tem: ${[...manuais].join(", ") || "nenhum"}.`);
  const erros: string[] = [];
  const codigos = new Set<string>();
  const nomesCriterio = new Map<string, string>();
  for (const p of planilha.padroes) {
    if (!p.codigo) erros.push("padrão sem código");
    if (codigos.has(p.codigo)) erros.push(`padrão repetido: ${p.codigo}`);
    codigos.add(p.codigo);
    if (!AMBITOS.includes(p.ambito)) erros.push(`${p.codigo}: âmbito inválido "${p.ambito}"`);
    if (!/^(0[1-9]|1[01])$/.test(p.criterio)) erros.push(`${p.codigo}: critério inválido "${p.criterio}"`);
    if (!p.titulo) erros.push(`${p.codigo}: sem título`);
    if (p.obrigatorio && p.grupo !== "I") erros.push(`${p.codigo}: obrigatório fora do grupo I`);
    const chave = `${p.ambito}/${p.criterio}`;
    const nome = nomesCriterio.get(chave);
    if (nome !== undefined && nome !== p.criterioNome) erros.push(`critério ${chave} com nomes diferentes`);
    nomesCriterio.set(chave, p.criterioNome);
  }
  const ordens = new Set<string>();
  for (const [aba, linhas] of [["Elementos", planilha.elementos], ["Requisitos_avaliacao", planilha.requisitos]] as const) {
    for (const l of linhas) {
      if (!codigos.has(l.codigoPadrao)) erros.push(`${aba}: padrão inexistente ${l.codigoPadrao}`);
      if (!Number.isInteger(l.ordem) || l.ordem <= 0) erros.push(`${aba}: ordem inválida em ${l.codigoPadrao}`);
      const chave = `${aba}|${l.codigoPadrao}|${l.ordem}`;
      if (ordens.has(chave)) erros.push(`${aba}: ordem ${l.ordem} repetida em ${l.codigoPadrao}`);
      ordens.add(chave);
    }
  }
  const provas = new Set(planilha.provas.map((p) => p.codigoProva));
  for (const r of planilha.requisitos) {
    for (const prova of r.provas) if (!provas.has(prova.codigo)) erros.push(`requisito ${r.codigoPadrao}/${r.ordem}: prova ${prova.codigo} não está na aba Provas`);
  }
  if (erros.length) throw new Error(`A planilha tem ${erros.length} problema(s):\n- ${erros.slice(0, 30).join("\n- ")}`);
  return [...manuais][0];
}

async function gravar(c: Client, planilha: PlanilhaManual, codigoManual: string, o: Opcoes) {
  const existente = await c.query<{ id: string; padroes: number }>(
    "select m.id, (select count(*)::int from padroes p where p.manual_id = m.id) padroes from manuais m where m.codigo = $1",
    [codigoManual],
  );
  let manualId: string;
  if (existente.rows[0]) {
    if (existente.rows[0].padroes > 0) {
      throw new Error(`O manual ${codigoManual} já existe com ${existente.rows[0].padroes} padrões. Nada foi gravado.`);
    }
    manualId = existente.rows[0].id;
    await c.query(
      `update manuais set titulo = $2, catalogo_oficial = true, limiar_i_avancado = $3, limiar_i_superior = $4,
         limiar_ii_otimo = $5, limiar_ii_excelente = $6, limiar_iii_excelente = $7, prazo_autoavaliacao_meses = $8
       where id = $1`,
      [manualId, o.titulo, ...o.limiares, o.prazoMeses],
    );
  } else {
    manualId = (await c.query<{ id: string }>(
      `insert into manuais (id, codigo, titulo, catalogo_oficial, limiar_i_avancado, limiar_i_superior,
         limiar_ii_otimo, limiar_ii_excelente, limiar_iii_excelente, prazo_autoavaliacao_meses)
       values (gen_random_uuid(), $1, $2, true, $3, $4, $5, $6, $7, $8) returning id`,
      [codigoManual, o.titulo, ...o.limiares, o.prazoMeses],
    )).rows[0].id;
  }

  const ambitos = new Map<string, string>();
  for (const codigo of AMBITOS) {
    const padrao = planilha.padroes.find((p) => p.ambito === codigo);
    if (!padrao) continue;
    const r = await c.query<{ id: string }>(
      "insert into ambitos (manual_id, codigo, nome, ordem) values ($1, $2, $3, $4) returning id",
      [manualId, codigo, padrao.ambitoNome || codigo, AMBITOS.indexOf(codigo) + 1],
    );
    ambitos.set(codigo, r.rows[0].id);
  }

  const criterios = new Map<string, string>();
  for (const p of planilha.padroes) {
    const chave = `${p.ambito}/${p.criterio}`;
    if (criterios.has(chave)) continue;
    const r = await c.query<{ id: string }>(
      "insert into criterios (ambito_id, codigo, nome, ordem) values ($1, $2, $3, $4) returning id",
      [ambitos.get(p.ambito), p.criterio, p.criterioNome || p.criterio, Number(p.criterio)],
    );
    criterios.set(chave, r.rows[0].id);
  }

  const anexos = new Map<string, string>();
  for (const p of planilha.padroes) {
    if (NUCLEO.has(p.anexo.toLocaleLowerCase("pt-BR")) || anexos.has(p.anexo)) continue;
    const r = await c.query<{ id: string }>(
      "insert into anexos_manual (manual_id, nome, ordem) values ($1, $2, $3) returning id",
      [manualId, p.anexo, anexos.size + 1],
    );
    anexos.set(p.anexo, r.rows[0].id);
  }

  const padroes = new Map<string, string>();
  for (const p of planilha.padroes) {
    const r = await c.query<{ id: string }>(
      `insert into padroes (manual_id, codigo, titulo, grupo, obrigatorio, criterio_id, anexo_id, nao_se_aplica_manual)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [manualId, p.codigo, p.titulo, p.grupo, p.obrigatorio, criterios.get(`${p.ambito}/${p.criterio}`), anexos.get(p.anexo) ?? null, p.naoSeAplicaManual],
    );
    padroes.set(p.codigo, r.rows[0].id);
  }

  for (const e of planilha.elementos) {
    await c.query(
      "insert into elementos_avaliaveis (padrao_id, ordem, texto, id_origem_acsa) values ($1, $2, $3, $4)",
      [padroes.get(e.codigoPadrao), e.ordem, e.elementoAvaliavel, e.idSistema || null],
    );
  }

  const provas = new Map<string, string>();
  for (const p of planilha.provas) {
    const r = await c.query<{ id: string }>(
      "insert into provas (manual_id, codigo, nome) values ($1, $2, $3) returning id",
      [manualId, p.codigoProva, p.prova],
    );
    provas.set(p.codigoProva, r.rows[0].id);
  }

  let ligacoes = 0;
  for (const req of planilha.requisitos) {
    const r = await c.query<{ id: string }>(
      "insert into requisitos_avaliacao (padrao_id, ordem, texto, id_origem_acsa) values ($1, $2, $3, $4) returning id",
      [padroes.get(req.codigoPadrao), req.ordem, req.requisitoAvaliacao, req.idSistema || null],
    );
    for (const codigo of new Set(req.provas.map((p) => p.codigo))) {
      await c.query("insert into requisitos_provas (requisito_id, prova_id) values ($1, $2)", [r.rows[0].id, provas.get(codigo)]);
      ligacoes++;
    }
  }

  return { manualId, ambitos: ambitos.size, criterios: criterios.size, anexos: anexos.size, ligacoes };
}

async function main() {
  const o = opcoes(process.argv.slice(2));
  const planilha = await lerPlanilha(fs.readFileSync(o.arquivo));
  const divergencias = validarTotais(planilha, lerTotaisInformados(fs.readFileSync(o.totais, "utf8")));
  if (divergencias.length) {
    console.error("Os totais por critério não batem. Nada foi gravado.");
    console.table(divergencias);
    process.exitCode = 1;
    return;
  }
  const codigoManual = conferir(planilha);

  const c = new Client({ connectionString: urlDoBanco() });
  await c.connect();
  try {
    await c.query("begin");
    const gravado = await gravar(c, planilha, codigoManual, o);
    await c.query(o.confirmar ? "commit" : "rollback");
    console.log(o.confirmar ? `Manual ${codigoManual} gravado.` : `Ensaio do manual ${codigoManual}: tudo coube no banco e foi desfeito. Use --confirmar para gravar.`);
    console.log({ ...resumir(planilha), ...gravado, titulo: o.titulo, limiares: o.limiares.join(","), prazoMeses: o.prazoMeses });
  } catch (erro) {
    await c.query("rollback").catch(() => undefined);
    throw erro;
  } finally {
    await c.end();
  }
}

main().catch((erro) => {
  console.error("ERRO:", erro instanceof Error ? erro.message.replace(/postgres(ql)?:\/\/\S+/g, "<url>") : erro);
  process.exitCode = 1;
});
