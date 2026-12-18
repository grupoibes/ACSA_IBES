import { PERFIS_TELA, type PerfilTela } from "@/domain/demo";

export const CHAVE_ATOR = "acsas-ator";

/** Ator guardado na aba. Com login real, autenticado é true e o servidor ignora os cabeçalhos. */
export type AtorTela = PerfilTela & { autenticado?: boolean; perfisDisponiveis?: string[] };

export type ContaSessao = { usuarioId: string; perfil: string; nome: string; email: string; perfisDisponiveis?: string[] };
export type RespostaSessao = { modo: "autenticado" | "demonstracao"; conta: ContaSessao | null };

export function lerAtor(): AtorTela | null {
  if (typeof window === "undefined") return null;
  const bruto = sessionStorage.getItem(CHAVE_ATOR);
  if (!bruto) return null;
  return JSON.parse(bruto) as AtorTela;
}

export function gravarAtor(ator: AtorTela): void {
  sessionStorage.setItem(CHAVE_ATOR, JSON.stringify(ator));
}

export function sair(): void {
  sessionStorage.removeItem(CHAVE_ATOR);
}

/** Sai da aba e, com login real, encerra a sessão no servidor. */
export async function encerrarSessao(ator: AtorTela | null): Promise<void> {
  sair();
  if (ator?.autenticado) await fetch("/api/sessao", { method: "DELETE" }).catch(() => undefined);
}

export async function consultarSessao(): Promise<RespostaSessao> {
  const resposta = await fetch("/api/sessao", { cache: "no-store" });
  return (await resposta.json()) as RespostaSessao;
}

/** Ator da tela a partir da conta logada. O rótulo é o nome; o grupo vem do perfil. */
export function atorDaConta(conta: ContaSessao): AtorTela {
  const modelo = PERFIS_TELA.find((item) => item.canonico === conta.perfil);
  const grupo = modelo?.grupo ?? (/_ibes$|^membro_comite$|^educador$|^tutor_relatorio$|^avaliador_lider$/.test(conta.perfil) ? "IBES" : "Cliente");
  return {
    id: `conta:${conta.usuarioId}`,
    canonico: conta.perfil,
    rotulo: conta.nome,
    grupo,
    usuarioId: conta.usuarioId,
    autenticado: true,
    perfisDisponiveis: conta.perfisDisponiveis,
  };
}

export function cabecalhos(ator: PerfilTela, json = false): HeadersInit {
  return {
    "x-acsas-perfil": ator.canonico,
    "x-acsas-usuario": ator.usuarioId,
    ...(json ? { "content-type": "application/json" } : {}),
  };
}
