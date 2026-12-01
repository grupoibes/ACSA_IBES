import { NextResponse } from "next/server";
import { hojeBrasil } from "@/domain/demo";
import { autenticacaoAtiva } from "@/lib/auth/supabase";
import { atorDoPedido } from "@/lib/documentos/ler";
import { responder } from "@/lib/http/responder";
import { obterRepo } from "@/lib/persistencia/obter";
import { listarAvaliacoesAtribuidas } from "@/lib/persistencia/servico";

export const runtime = "nodejs";

export async function GET(pedido: Request) {
  try {
    const repo = await obterRepo();
    if (repo.modo === "banco" && !autenticacaoAtiva()) {
      return NextResponse.json({ erro: "Autenticação indisponível." }, { status: 503 });
    }
    const ator = await atorDoPedido(pedido);
    const avaliacoes = await listarAvaliacoesAtribuidas(repo, ator, hojeBrasil());
    return NextResponse.json({ avaliacoes }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (erro) {
    return responder(erro);
  }
}
