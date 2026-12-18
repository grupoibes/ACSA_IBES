export const PERFIS_ALTERNAVEIS = [
  "admin_ibes", "backoffice_ibes", "educador", "tutor_relatorio", "membro_comite",
  "avaliador_lider", "avaliador_ibes", "responsavel_projeto", "responsavel_upload",
  "conferente", "autorizador",
] as const;

export function perfilDaSessao(
  usuario: { id: string; perfil: string; trocaPerfil?: boolean },
  escolha?: string,
): { perfil: string; perfisDisponiveis: string[] } {
  if (!usuario.trocaPerfil) return { perfil: usuario.perfil, perfisDisponiveis: [usuario.perfil] };
  const perfisDisponiveis = [...new Set([usuario.perfil, ...PERFIS_ALTERNAVEIS])];
  const perfil = perfisDisponiveis.find((item) => escolha === `${usuario.id}:${item}`) ?? usuario.perfil;
  return { perfil, perfisDisponiveis };
}
