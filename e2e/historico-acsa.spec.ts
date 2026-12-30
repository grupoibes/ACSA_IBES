import { expect, test } from "@playwright/test";
import { entrar } from "./apoio";

test("exibe o histórico de um padrão sem controles de edição", async ({ page }) => {
  await entrar(page, "Cliente · Responsável pelo upload");
  await page.route(/\/api\/projetos\/2025-009\/historico(?:\?|$)/, route => route.fulfill({ json: {
    ciclo: 10, ciclos: [
      { id: 10, tipo: null, inicio: null, fim: null },
      { id: 11, tipo: "autoavaliacao", inicio: "2025-06-05", fim: "2025-11-18" },
    ], estados: [{ padrao_codigo: "ES 9 01.01_00", estado: "pendente" }],
    evidencias: [{ id: "e1", padrao_codigo: "ES 9 01.01_00", descricao: "Evidência fictícia" }],
    areas: [{ id: "a1", padrao_codigo: "ES 9 01.01_00", titulo: "Área fictícia",
      documentos: [{ id: "d1", nome: "Arquivo fictício", situacao: "indisponivel_na_origem" }] }],
    descricoes: [{ chave: "d1", padrao_codigo: "ES 9 01.01_00", descricao: "Descrição fictícia sem pareamento" }],
    relatorios: [{ id: 81, nome: "Certificado fictício", situacao: "indisponivel_na_origem" }],
  } }));
  await page.goto("/projetos/2025-009/historico");
  await expect(page.getByRole("option", { name: "Ciclo 10 · tipo não informado" })).toHaveCount(1);
  await expect(page.getByRole("option", { name: "Ciclo 11 · Autoavaliação · 05/06/2025 a 18/11/2025" })).toHaveCount(1);
  await page.getByLabel("Padrão").selectOption("ES 9 01.01_00");
  await expect(page.getByText("Estado na origem: Pendente")).toBeVisible();
  await expect(page.getByText("Evidência fictícia")).toBeVisible();
  await expect(page.getByText("A origem não informa a qual área esta descrição pertence.")).toBeVisible();
  await expect(page.getByText(/Arquivo indisponível na plataforma de origem/)).toHaveCount(2);
  await expect(page.getByRole("button", { name: /editar|baixar|chancelar/i })).toHaveCount(0);
});

test("abre projeto antes da primeira carga", async ({ page }) => {
  await entrar(page, "Cliente · Responsável pelo upload");
  await page.goto("/projetos/2025-009/historico");
  await expect(page.getByText("Nenhum ciclo histórico registrado.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Baixar" })).toHaveCount(0);
});
