import { NextResponse } from "next/server";
import { autenticacaoAtiva, clienteServidor, contaDaSessao } from "@/lib/auth/supabase";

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
  const conta = await contaDaSessao();
  if (!conta) {
    await supabase.auth.signOut();
    return NextResponse.json({ erro: "Esta conta não tem cadastro ativo no ACSAS. Fale com o IBES." }, { status: 403 });
  }
  return NextResponse.json({ modo: "autenticado", conta });
}

/** Sair. */
export async function DELETE() {
  if (autenticacaoAtiva()) await (await clienteServidor()).auth.signOut();
  return NextResponse.json({ ok: true });
}
