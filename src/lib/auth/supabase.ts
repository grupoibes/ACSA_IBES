import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { obterRepo } from "@/lib/persistencia/obter";
import { perfilDaSessao } from "@/domain/perfisSessao";
import type { Ator } from "@/lib/persistencia/tipos";

type Ambiente = Record<string, string | undefined>;

/**
 * Login real só quando há banco e Supabase configurados.
 * Sem isso (modo memória, testes e2e, demonstração), vale a escolha livre de perfil.
 */
export function autenticacaoAtiva(env: Ambiente = process.env): boolean {
  return Boolean(env.ACSAS_DATABASE_URL && env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export const COOKIE_PERFIL = "acsas-perfil-ativo";
export type ContaSessao = { usuarioId: string; perfil: string; nome: string; email: string; perfisDisponiveis: string[] };

/** Cliente do Supabase Auth ligado aos cookies do pedido. Só em route handlers. */
export async function clienteServidor() {
  const loja = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => loja.getAll(),
      setAll: (lista) => {
        for (const { name, value, options } of lista) loja.set(name, value, options);
      },
    },
  });
}

/** Cliente com a service role, para convites. Nunca vai ao navegador. */
export function clienteAdmin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Conta logada, com perfil lido de usuarios. Nula sem login, sem cadastro ou com usuário inativo. */
export async function contaDaSessao(): Promise<ContaSessao | null> {
  const supabase = await clienteServidor();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const repo = await obterRepo();
  const email = data.user.email ?? "";
  const usuario = (await repo.usuarioDaConta?.(data.user.id, email)) ?? null;
  if (!usuario || !usuario.ativo) return null;
  const escolha = (await cookies()).get(COOKIE_PERFIL)?.value;
  return { usuarioId: usuario.id, nome: usuario.nome, email, ...perfilDaSessao(usuario, escolha) };
}

/** Com login real, o ator vem da sessão. Sem conta válida, ator vazio: as regras de acesso recusam. */
export async function atorDaSessao(): Promise<Ator> {
  const conta = await contaDaSessao();
  return conta ? { perfil: conta.perfil, usuarioId: conta.usuarioId } : { perfil: "", usuarioId: null };
}

/** Endereço público do app para os links dos e-mails de convite e de nova senha. */
export function enderecoDoSite(pedido: Request): string {
  return (process.env.ACSAS_SITE_URL || new URL(pedido.url).origin).replace(/\/$/, "");
}
