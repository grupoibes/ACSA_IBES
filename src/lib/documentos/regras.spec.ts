import { describe, expect, it, vi } from "vitest";
import { receberArquivo } from "./receber";
import { LIMITE_ARQUIVO_NOVO_BYTES, URL_ASSINADA_SEGUNDOS, arquivoNovoAceito, caminhoVersao } from "./regras";
import { caminhoAcsa, criarStorage, storageEmMemoria } from "./storage";

describe("biblioteca", () => {
  it("compõe a URL assinada da ACSA a partir do caminho relativo retornado pelo Storage", async () => {
    const arquivo = `2025-004/anexos/${"a".repeat(64)}.pdf`;
    const relativo = `/object/sign/acsa-migracao/${arquivo}?token=teste`;
    const assinar = vi.fn().mockResolvedValue(Response.json({ signedURL: relativo }));
    vi.stubGlobal("fetch", assinar);
    try {
      const storage = criarStorage({ url: "https://exemplo.supabase.co", chave: "teste" });
      const caminho = `projeto/11111111-1111-4111-8111-111111111111/documentos/acsa/${arquivo}`;
      expect(await storage.port.signedUrl(caminho)).toBe(`https://exemplo.supabase.co/storage/v1${relativo}`);
      expect(assinar).toHaveBeenCalledWith(
        `https://exemplo.supabase.co/storage/v1/object/sign/acsa-migracao/${arquivo}`,
        expect.objectContaining({ method: "POST" }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("interpreta só caminhos históricos no formato usado pelo acervo ACSA", () => {
    const prefixo = "projeto/11111111-1111-4111-8111-111111111111/documentos/acsa/";
    const arquivo = `${"a".repeat(64)}.pdf`;
    expect(caminhoAcsa(`${prefixo}2025-004/anexos/${arquivo}`)).toBe(`2025-004/anexos/${arquivo}`);
    expect(caminhoAcsa(`${prefixo}2025-004/anexos/../../${arquivo}`)).toBeNull();
    expect(caminhoAcsa(`${prefixo}2025-004/anexos/qualquer.pdf`)).toBeNull();
  });

  it("limita o arquivo novo a 25 MB e recusa zip", () => {
    expect(LIMITE_ARQUIVO_NOVO_BYTES).toBe(25 * 1024 * 1024);
    expect(arquivoNovoAceito(LIMITE_ARQUIVO_NOVO_BYTES + 1, "laudo.pdf")).toMatch(/25 MB/);
    expect(arquivoNovoAceito(0, "vazio.pdf")).toMatch(/vazio/);
    expect(arquivoNovoAceito(100, "pacote.zip")).toMatch(/não é aceito/);
    expect(arquivoNovoAceito(100, "laudo.pdf")).toBeNull();
  });

  it("monta o caminho da versão e assina por 120 segundos", async () => {
    const caminho = caminhoVersao("proj", "doc", 2, "laudo.pdf");
    expect(caminho).toBe("projeto/proj/documentos/doc/v2/laudo.pdf");
    const storage = storageEmMemoria();
    const url = await storage.signedUrl(caminho);
    expect(url).toContain("expira=120");
    expect(URL_ASSINADA_SEGUNDOS).toBe(120);
  });

  it("recusa duplicata nova e compartilha o objeto histórico", async () => {
    const storage = storageEmMemoria();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const primeiro = await receberArquivo({
      projetoId: "proj",
      documentoId: "doc",
      versao: 1,
      nome: "laudo.pdf",
      bytes,
      mime: "application/pdf",
      historico: true,
      jaNoProjeto: [],
      storage,
    });
    const deNovo = await receberArquivo({
      projetoId: "proj",
      documentoId: "doc-2",
      versao: 1,
      nome: "copia.pdf",
      bytes,
      mime: "application/pdf",
      historico: true,
      jaNoProjeto: [primeiro],
      storage,
    });
    expect(deNovo.compartilhado).toBe(true);
    expect(deNovo.caminho).toBe(primeiro.caminho);
    await expect(
      receberArquivo({
        projetoId: "proj",
        documentoId: "doc-3",
        versao: 1,
        nome: "laudo.pdf",
        bytes,
        mime: "application/pdf",
        historico: false,
        jaNoProjeto: [primeiro],
        storage,
      }),
    ).rejects.toThrow(/já está no projeto/);
  });

  it("usa memória sem credencial e o bucket quando as variáveis existem", async () => {
    const { reiniciarStorageMemoria } = await import("./storage");
    reiniciarStorageMemoria();
    const primeiro = criarStorage({});
    expect(primeiro.nome).toBe("memoria");
    await primeiro.port.put("projeto/a/documentos/d/v1/a.pdf", new Uint8Array([9]), "application/pdf");
    const segundo = criarStorage({});
    expect(segundo.port).toBe(primeiro.port);
    expect(await segundo.port.get("projeto/a/documentos/d/v1/a.pdf")).toEqual(new Uint8Array([9]));
    expect(criarStorage({ url: "https://exemplo.supabase.co", chave: "chave" }).nome).toBe("supabase");
    reiniciarStorageMemoria();
  });
});
