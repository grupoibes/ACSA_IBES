import { describe, expect, it } from "vitest";
import { ID_2023_014, ID_2025_009, PERFIS_TELA, criarEstadoDemo } from "@/domain/demo";
import { listarAvaliacoesAtribuidas } from "@/lib/persistencia/servico";
import { criarRepoSessao } from "@/lib/persistencia/sessao";

const lider = PERFIS_TELA.find(({ id }) => id === "lider")!;
const avaliador = PERFIS_TELA.find(({ id }) => id === "aval")!;
const hoje = "2026-11-30";

describe("fila de avaliações", () => {
  it("lista a rodada atual do líder e ignora projetos sem avaliação", async () => {
    const estado = criarEstadoDemo();
    estado.membros.push({ usuarioId: lider.usuarioId, projetoId: ID_2023_014 });
    const repo = criarRepoSessao(estado);
    const ator = { perfil: lider.canonico, usuarioId: lider.usuarioId };
    expect((await listarAvaliacoesAtribuidas(repo, ator, hoje)).map(({ codigo }) => codigo)).toEqual(["2025/009"]);

    estado.avaliacoes.push({ ...estado.avaliacoes[0], rodada: 2, liderId: avaliador.usuarioId });
    expect(await listarAvaliacoesAtribuidas(repo, ator, hoje)).toEqual([]);
  });

  it("exige vínculo para o avaliador e exclui perfis de cliente", async () => {
    const estado = criarEstadoDemo();
    const repo = criarRepoSessao(estado);
    const ator = { perfil: avaliador.canonico, usuarioId: avaliador.usuarioId };
    expect(await listarAvaliacoesAtribuidas(repo, ator, hoje)).toEqual([]);

    estado.membros.push({ usuarioId: avaliador.usuarioId, projetoId: ID_2025_009 });
    expect((await listarAvaliacoesAtribuidas(repo, ator, hoje)).map(({ codigo }) => codigo)).toEqual(["2025/009"]);
    expect(await listarAvaliacoesAtribuidas(repo, { ...ator, perfil: "responsavel_projeto" }, hoje)).toEqual([]);
  });
});
