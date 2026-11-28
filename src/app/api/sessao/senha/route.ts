import { NextResponse } from "next/server";
import { autenticacaoAtiva, clienteServidor, contaDaSessao, enderecoDoSite } from "@/lib/auth/supabase";

export const runtime = "nodejs";

type Corpo =
  | { acao: "recuperar"; email?: string }
  | { acao: "abrir"; code?: string; access_token?: string; refresh_token?: string }
  | { acao: "definir"; senha?: string };

const SENHA_MINIMA = 8;

/**
 * recuperar: manda o e-mail de nova senha (sempre responde ok, para não revelar quem tem conta).
 * abrir: troca o link do e-mail (convite ou nova senha) por uma sessão.
 * definir: grava a senha da sessão aberta.
 */
export async function POST(pedido: Request) {
  if (!autenticacaoAtiva()) return NextResponse.json({ erro: "Login real desligado neste ambiente." }, { status: 409 });
  const corpo = (await pedido.json().catch(() => ({}))) as Corpo;
  const supabase = await clienteServidor();

  if (corpo.acao === "recuperar") {
    const email = String(corpo.email ?? "").trim();
    if (!email) return NextResponse.json({ erro: "Informe o e-mail." }, { status: 400 });
    await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${enderecoDoSite(pedido)}/definir-senha` });
    return NextResponse.json({ ok: true });
  }

  if (corpo.acao === "abrir") {
    const { error } = corpo.code
      ? await supabase.auth.exchangeCodeForSession(corpo.code)
      : corpo.access_token && corpo.refresh_token
        ? await supabase.auth.setSession({ access_token: corpo.access_token, refresh_token: corpo.refresh_token })
        : { error: new Error("Link incompleto.") };
    if (error) return NextResponse.json({ erro: "Link inválido ou expirado. Peça um novo." }, { status: 401 });
    return NextResponse.json({ ok: true });
  }

  if (corpo.acao === "definir") {
    const senha = String(corpo.senha ?? "");
    if (senha.length < SENHA_MINIMA) {
      return NextResponse.json({ erro: `A senha precisa de ao menos ${SENHA_MINIMA} caracteres.` }, { status: 400 });
    }
    const { data } = await supabase.auth.getUser();
    if (!data.user) return NextResponse.json({ erro: "Sessão expirada. Abra de novo o link do e-mail." }, { status: 401 });
    const { error } = await supabase.auth.updateUser({ password: senha });
    if (error) return NextResponse.json({ erro: `Não foi possível gravar a senha (${error.message}).` }, { status: 400 });
    const conta = await contaDaSessao();
    if (!conta) {
      await supabase.auth.signOut();
      return NextResponse.json({ erro: "Senha gravada, mas esta conta não tem cadastro ativo no ACSAS. Fale com o IBES." }, { status: 403 });
    }
    return NextResponse.json({ modo: "autenticado", conta });
  }

  return NextResponse.json({ erro: "Ação desconhecida." }, { status: 400 });
}
