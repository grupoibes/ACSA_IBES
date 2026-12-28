import { NextResponse } from "next/server";
import { podeLerDocumento } from "@/domain/leituraDocumento";
import { atorDoPedido } from "@/lib/documentos/ler";
import { criarStorage } from "@/lib/documentos/storage";
import { obterRepo } from "@/lib/persistencia/obter";

export const runtime = "nodejs";

export async function GET(pedido: Request, contexto: { params: Promise<{ slug: string }> }) {
  const { slug } = await contexto.params;
  const repo = await obterRepo();
  const ator = await atorDoPedido(pedido);
  const projeto = await repo.projetoPorSlug(slug);
  if (!projeto || !ator.usuarioId || !podeLerDocumento({
    perfil: ator.perfil, usuarioId: ator.usuarioId, projetoId: projeto.id, membros: await repo.membros(projeto.id),
  })) return NextResponse.json({ erro: "Histórico não encontrado." }, { status: 404 });

  const params = new URL(pedido.url).searchParams;
  const arquivo = params.get("relatorio");
  const ciclo = params.get("ciclo");
  const padrao = params.get("padrao");
  if ([arquivo, ciclo].some((valor) => valor !== null && (!/^\d+$/.test(valor) || !Number.isSafeInteger(Number(valor)))) ||
      (padrao !== null && !/^ES \d+ \d{2}\.\d{2}_\d{2}$/.test(padrao))) {
    return NextResponse.json({ erro: "Identificador inválido." }, { status: 400 });
  }
  if (arquivo) {
    const relatorio = await repo.relatorioAcsa?.(projeto.id, ator, Number(arquivo));
    if (!relatorio) return NextResponse.json({ erro: "Arquivo não encontrado." }, { status: 404 });
    const storage = criarStorage({ url: process.env.NEXT_PUBLIC_SUPABASE_URL, chave: process.env.SUPABASE_SERVICE_ROLE_KEY });
    const url = await storage.port.signedRelatorioAcsa?.(relatorio.caminho);
    if (!url) return NextResponse.json({ erro: "Arquivo não encontrado." }, { status: 404 });
    const resposta = await fetch(url, { cache: "no-store" });
    if (!resposta.ok || !resposta.body) return NextResponse.json({ erro: "Arquivo não encontrado." }, { status: 404 });
    const nome = encodeURIComponent(relatorio.nome).replace(/['()*]/g, caractere => "%" + caractere.charCodeAt(0).toString(16));
    return new Response(resposta.body, { headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${nome}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    } });
  }
  const historico = await repo.historicoAcsa?.(projeto.id, ator, ciclo === null ? null : Number(ciclo), padrao);
  return NextResponse.json(historico ?? { ciclos: [], estados: [], evidencias: [], areas: [], descricoes: [], relatorios: [] },
    { headers: { "Cache-Control": "private, no-store" } });
}
