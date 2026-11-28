import { describe, expect, it } from "vitest";
import { atorDoPedido } from "@/lib/documentos/ler";
import { autenticacaoAtiva } from "@/lib/auth/supabase";

const COMPLETO = {
  ACSAS_DATABASE_URL: "postgresql://x",
  NEXT_PUBLIC_SUPABASE_URL: "https://exemplo.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
};

describe("autenticacaoAtiva", () => {
  it("liga só com banco, URL e chave pública", () => {
    expect(autenticacaoAtiva(COMPLETO)).toBe(true);
  });

  it("fica desligada se faltar qualquer variável", () => {
    for (const chave of Object.keys(COMPLETO)) {
      expect(autenticacaoAtiva({ ...COMPLETO, [chave]: undefined })).toBe(false);
    }
    expect(autenticacaoAtiva({})).toBe(false);
  });
});

describe("atorDoPedido sem login real", () => {
  it("usa os cabeçalhos da demonstração", async () => {
    const pedido = new Request("http://local/api", {
      headers: { "x-acsas-perfil": "admin_ibes", "x-acsas-usuario": "66666666-6666-4666-8666-666666666674" },
    });
    expect(await atorDoPedido(pedido)).toEqual({ perfil: "admin_ibes", usuarioId: "66666666-6666-4666-8666-666666666674" });
  });

  it("sem cabeçalhos, o ator fica vazio", async () => {
    expect(await atorDoPedido(new Request("http://local/api"))).toEqual({ perfil: "", usuarioId: null });
  });
});
