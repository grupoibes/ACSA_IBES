import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { autenticacaoAtiva, clienteServidor, contaDaSessao, COOKIE_PERFIL } from "@/lib/auth/supabase";

export const runtime = "nodejs";

/** Diz à tela se há login real e, havendo, quem está logado. */
export async function GET() {
  if (!autenticacaoAtiva()) return NextResponse.json({ modo: "demonstracao", conta: null });
  return NextResponse.json({ modo: "autenticado", conta: await contaDaSessao() });
}

/** Login com e-mail e senha. */
export async function POST(pedido: Request) {
  if (!autenticacaoAtiva()) return NextResponse.json({ erro: "Login real desligado neste ambiente." }, { status: 409 });
  const corpo = (await pedido.json().catch(() => ({}))) as { email?: string; senha?: string };
  const email = String(corpo.email ?? "").trim();
  const senha = String(corpo.senha ?? "");
  if (!email || !senha) return NextResponse.json({ erro: "Informe e-mail e senha." }, { status: 400 });
  const supabase = await clienteServidor();
  const { error } = await supabase.auth.signInWithPassword({ email, password: senha });
  if (error) return NextResponse.json({ erro: "E-mail ou senha inválidos." }, { status: 401 });
  (await cookies()).delete(COOKIE_PERFIL);
  const conta = await contaDaSessao();
  if (!conta) {
    await supabase.auth.signOut();
    return NextResponse.json({ erro: "Esta conta não tem cadastro ativo no ACSAS. Fale com o IBES." }, { status: 403 });
  }
  return NextResponse.json({ modo: "autenticado", conta });
}

export async function PATCH(pedido: Request) {
  if (!autenticacaoAtiva()) return NextResponse.json({ erro: "Login real desligado." }, { status: 409 });
  const conta = await contaDaSessao();
  if (!conta) return NextResponse.json({ erro: "Entre novamente para trocar de perfil." }, { status: 401 });
  const corpo = (await pedido.json().catch(() => null)) as { perfil?: string } | null;
  const perfil = corpo?.perfil;
  if (typeof perfil !== "string" || !conta.perfisDisponiveis.includes(perfil)) {
    return NextResponse.json({ erro: "Perfil não autorizado para esta conta." }, { status: 403 });
  }
  (await cookies()).set(COOKIE_PERFIL, `${conta.usuarioId}:${perfil}`, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/",
  });
  return NextResponse.json({ modo: "autenticado", conta: { ...conta, perfil } });
}

/** Sair. */
export async function DELETE() {
  if (autenticacaoAtiva()) await (await clienteServidor()).auth.signOut();
  (await cookies()).delete(COOKIE_PERFIL);
  return NextResponse.json({ ok: true });
}
