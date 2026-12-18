import assert from "node:assert/strict";
import test from "node:test";
import { perfilDaSessao } from "@/domain/perfisSessao";

test("uma conta sem liberação mantém o perfil original mesmo com cookie adulterado", () => {
  assert.deepEqual(perfilDaSessao({ id: "u1", perfil: "conferente" }, "u1:admin_ibes"), {
    perfil: "conferente",
    perfisDisponiveis: ["conferente"],
  });
});

test("a troca exige um perfil válido e uma escolha da própria conta", () => {
  const usuario = { id: "u1", perfil: "admin_ibes", trocaPerfil: true };
  assert.equal(perfilDaSessao(usuario, "u1:responsavel_upload").perfil, "responsavel_upload");
  assert.equal(perfilDaSessao(usuario, "u2:responsavel_upload").perfil, "admin_ibes");
  assert.equal(perfilDaSessao(usuario, "u1:desconhecido").perfil, "admin_ibes");
});
