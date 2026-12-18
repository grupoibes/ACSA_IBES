import { podeLerDocumento, projetoDoCaminho, type MembroProjeto } from "@/domain/leituraDocumento";
import { atorDaSessao, autenticacaoAtiva } from "@/lib/auth/supabase";

export function mimePorNome(nome: string): string {
  const ext = nome.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  return "application/octet-stream";
}

export function dispoeInline(mime: string): boolean {
  return mime === "application/pdf" || mime.startsWith("image/");
}

/** Só no modo sem banco: o perfil escolhido na entrada chega pelos cabeçalhos. */
export function atorDosCabecalhos(pedido: Request): { perfil: string; usuarioId: string | null } {
  const usuario = pedido.headers.get("x-acsas-usuario");
  return { perfil: pedido.headers.get("x-acsas-perfil") ?? "", usuarioId: usuario || null };
}

/** Com login real, ignora os cabeçalhos e lê a sessão do Supabase Auth. */
export async function atorDoPedido(pedido: Request): Promise<{ perfil: string; usuarioId: string | null }> {
  if (!autenticacaoAtiva()) return atorDosCabecalhos(pedido);
  return atorDaSessao();
}

export async function responderLeitura(
  pedido: Request,
  deps: {
    autorizar: (projetoId: string, perfil: string, usuarioId: string | null) => Promise<boolean>;
    ler: (caminho: string) => Promise<Uint8Array | null>;
    redirecionar?: (projetoId: string, caminho: string) => Promise<Response | null>;
  },
): Promise<Response> {
  const caminho = new URL(pedido.url).searchParams.get("caminho") ?? "";
  const projetoId = projetoDoCaminho(caminho);
  if (!projetoId) {
    return Response.json({ erro: "Informe o caminho do arquivo." }, { status: 400 });
  }
  const ator = await atorDoPedido(pedido);
  const liberado = await deps.autorizar(projetoId, ator.perfil, ator.usuarioId);
  if (!liberado) {
    return Response.json({ erro: "Acesso negado a este arquivo." }, { status: 403 });
  }
  const redirecionamento = await deps.redirecionar?.(projetoId, caminho);
  if (redirecionamento) return redirecionamento;
  const bytes = await deps.ler(caminho);
  if (!bytes) return Response.json({ erro: "Arquivo não encontrado." }, { status: 404 });
  const mime = mimePorNome(caminho);
  const nome = caminho.split("/").pop() ?? "arquivo";
  return new Response(Buffer.from(bytes), {
    headers: {
      "content-type": mime,
      "content-disposition": `${dispoeInline(mime) ? "inline" : "attachment"}; filename="${nome}"`,
    },
  });
}

export async function autorizarComMembros(
  projetoId: string,
  perfil: string,
  usuarioId: string | null,
  membrosDe: (id: string) => Promise<readonly MembroProjeto[]>,
): Promise<boolean> {
  return podeLerDocumento({ perfil, usuarioId, projetoId, membros: await membrosDe(projetoId) });
}
