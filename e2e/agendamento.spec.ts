import { expect, test } from "@playwright/test";
import { entrar, resetar } from "./apoio";

test("seleciona manutenção no primeiro agendamento e preserva o tipo ao reagendar", async ({ page }) => {
  await resetar(page);
  await entrar(page, "IBES · Backoffice IBES");
  await page.goto("/projetos/2026-014/avaliacao");
  await page.getByLabel("Tipo de avaliação").selectOption("manutencao");
  await page.getByLabel("Data da visita").fill("2027-04-15");
  await page.getByRole("button", { name: "Agendar visita" }).click();
  await expect(page.getByText("Tipo de avaliação: Manutenção")).toBeVisible();

  await page.getByLabel("Data da visita").fill("2027-05-20");
  const gravacao = page.waitForRequest((pedido) => pedido.method() === "POST" && pedido.url().endsWith("/segunda"));
  await page.getByRole("button", { name: "Agendar visita" }).click();
  expect((await gravacao).postDataJSON()).toEqual({ tipo: "agendar", dataVisita: "2027-05-20" });
  await expect(page.getByTestId("restricao")).toContainText("2027-05-20");
  await page.reload();
  await expect(page.getByText("Tipo de avaliação: Manutenção")).toBeVisible();
});

test("inicia o agendamento em certificação por padrão", async ({ page }) => {
  await resetar(page);
  await entrar(page, "IBES · Backoffice IBES");
  await page.goto("/projetos/2026-014/avaliacao");
  await expect(page.getByLabel("Tipo de avaliação")).toHaveValue("certificacao");
  await page.getByLabel("Data da visita").fill("2027-04-15");
  await page.getByRole("button", { name: "Agendar visita" }).click();
  await expect(page.getByText("Tipo de avaliação: Certificação")).toBeVisible();
});
