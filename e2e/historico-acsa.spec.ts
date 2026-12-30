import { expect, test } from "@playwright/test";
import { entrar } from "./apoio";

test("exibe o histórico de um padrão sem controles de edição", async ({ page }) => {
  await entrar(page, "Cliente · Responsável pelo upload");
  await page.route(/\/api\/projetos\/2025-009\/historico(?:\?|$)/, route => route.fulfill({ json: {
    ciclo: 10, ciclos: [{ id: 10, tipo: null, inicio: null, fim: null }], estados: [{ padrao_codigo: "ES 9 01.01_00", estado: "pendente" }],
    evidencias: [{ id: "e1", padrao_codigo: "ES 9 01.01_00", descricao: "Evidência fictícia" }],
    areas: [{ id: "a1", padrao_codigo: "ES 9 01.01_00", titulo: "Área fictícia",
      documentos: [{ id: "d1", nome: "Arquivo fictício", situacao: "indisponivel_na_origem" }] }],
    descricoes: [{ chave: "d1", padrao_codigo: "ES 9 01.01_00", descricao: "Descrição fictícia sem pareamento" }],
    relatorios: [{ id: 81, nome: "Certificado fictício", situacao: "indisponivel_na_origem" }],
  } }));
  await page.goto("/projetos/2025-009/historico");
  await page.getByLabel("Padrão").selectOption("ES 9 01.01_00");
  await expect(page.getByText("Estado na origem: Pendente")).toBeVisible();
  await expect(page.getByText("Evidência fictícia")).toBeVisible();
  await expect(page.getByText("A origem não informa a qual área esta descrição pertence.")).toBeVisible();
  await expect(page.getByText(/Arquivo indisponível na plataforma de origem/)).toHaveCount(2);
  await expect(page.getByRole("button", { name: /editar|baixar|chancelar/i })).toHaveCount(0);
});
