import { NextResponse } from "next/server";
import { hojeBrasil } from "@/domain/demo";
import { podeLerDocumento } from "@/domain/leituraDocumento";
import { autenticacaoAtiva, clienteAdmin, enderecoDoSite } from "@/lib/auth/supabase";
import { atorDoPedido } from "@/lib/documentos/ler";
import { responder } from "@/lib/http/responder";
import { obterRepo } from "@/lib/persistencia/obter";
import type { ComandoSegunda } from "@/lib/persistencia/segundaMemoria";
import { ErroHttp } from "@/lib/persistencia/tipos";

export const runtime = "nodejs";

async function projeto(repo: Awaited<ReturnType<typeof obterRepo>>, slug: string, perfil: string, usuarioId: string) {
  const encontrado = await repo.projetoPorSlug(slug);
  if (!encontrado) throw new ErroHttp("Projeto não encontrado.", 404);
  const membros = await repo.membros(encontrado.id);
  if (!podeLerDocumento({ perfil, usuarioId, projetoId: encontrado.id, membros })) {
    throw new ErroHttp("Acesso negado a este projeto.", 403);
  }
  return encontrado;
}

/** Cadastro feito: manda o convite do Supabase Auth. Devolve o aviso de falha, sem desfazer o cadastro. */
async function convidar(email: string, site: string): Promise<string | null> {
  const { error } = await clienteAdmin().auth.admin.inviteUserByEmail(email, { redirectTo: `${site}/definir-senha` });
  if (!error) return null;
  return `Usuário cadastrado, mas o convite por e-mail não foi enviado (${error.message}).`;
}

export async function GET(pedido: Request, contexto: { params: Promise<{ slug: string }> }) {
  const { slug } = await contexto.params;
  const repo = await obterRepo();
  const ator = await atorDoPedido(pedido);
  try {
    const atual = await projeto(repo, slug, ator.perfil, ator.usuarioId ?? "");
    return NextResponse.json(await repo.lerSegunda(atual.id, ator, hojeBrasil()));
  } catch (erro) {
    return responder(erro);
  }
}

export async function POST(pedido: Request, contexto: { params: Promise<{ slug: string }> }) {
  const { slug } = await contexto.params;
  const repo = await obterRepo();
  const ator = await atorDoPedido(pedido);
  try {
    const atual = await projeto(repo, slug, ator.perfil, ator.usuarioId ?? "");
    const comando = (await pedido.json()) as ComandoSegunda;
    const aviso = await repo.aplicarSegunda(atual.id, { ...comando, hoje: hojeBrasil() }, ator);
    if (comando.tipo === "usuario" && autenticacaoAtiva()) {
      const falha = await convidar(String(comando.email ?? "").trim(), enderecoDoSite(pedido));
      const avisos = [aviso, falha].filter(Boolean).join(" ");
      return NextResponse.json({ aviso: avisos || null });
    }
    return NextResponse.json({ aviso });
  } catch (erro) {
    return responder(erro);
  }
}
