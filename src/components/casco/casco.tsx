"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { PERFIS_TELA } from "@/domain/demo";
import { slugParaCodigo } from "@/domain/slug";
import { atorDaConta, cabecalhos, consultarSessao, encerrarSessao, gravarAtor, lerAtor, sair, type AtorTela, type RespostaSessao } from "@/components/sessao/api";

type Contexto = { ator: AtorTela; versao: number };

const Sessao = createContext<Contexto | null>(null);

export function useSessao(): Contexto | null {
  return useContext(Sessao);
}

const TELAS: Record<string, string> = {
  ficha: "Ficha do projeto",
  biblioteca: "Biblioteca de documentos",
  historico: "Histórico da ACSA",
  diagnostico: "Diagnóstico e escopo",
  workflow: "Workflow e prazos",
  usuarios: "Usuários",
  indicadores: "Indicadores",
  log: "Painel de log",
  auto: "Painel da autoavaliação",
  padrao: "Ficha de autoavaliação",
  atribuicao: "Atribuição por critério",
  planos: "Planos de ação",
  relatorios: "Relatórios e listas",
  avaliacao: "Agendamento e relatório",
  comite: "Comitê de Certificação",
};

export function Casco({ children }: { children: ReactNode }) {
  const router = useRouter();
  const caminho = usePathname();
  const [ator, setAtor] = useState<AtorTela | null>(null);
  const [versao, setVersao] = useState(0);
  const [instituicao, setInstituicao] = useState("");
  const [menuAberto, setMenuAberto] = useState(false);
  const [trocandoPerfil, setTrocandoPerfil] = useState(false);
  const [erroPerfil, setErroPerfil] = useState("");
  const botaoMenu = useRef<HTMLButtonElement>(null);
  const botaoFecharMenu = useRef<HTMLButtonElement>(null);
  const partes = caminho.split("/").filter(Boolean);
  const slug = partes[0] === "projetos" && partes[1] ? partes[1] : null;
  const codigo = codigoDoSlug(slug);
  const dentro = Boolean(codigo);
  const tela = telaDoProjeto(partes);

  useEffect(() => {
    if (menuAberto) botaoFecharMenu.current?.focus();
  }, [menuAberto]);

  useEffect(() => {
    const atual = lerAtor();
    if (!atual) {
      router.replace("/");
      return;
    }
    setAtor(atual);
    if (!atual.autenticado) return;
    let ativo = true;
    consultarSessao()
      .then((sessao) => {
        if (!ativo) return;
        if (!sessao.conta) {
          sair();
          router.replace("/");
        } else {
          const atualizado = atorDaConta(sessao.conta);
          gravarAtor(atualizado);
          setAtor(atualizado);
        }
      })
      .catch(() => undefined);
    return () => {
      ativo = false;
    };
  }, [router, versao]);

  useEffect(() => {
    if (!ator || !slug || !codigo) return;
    let ativo = true;
    fetch(`/api/projetos/${encodeURIComponent(slug)}`, { headers: cabecalhos(ator) })
      .then((resposta) => (resposta.ok ? resposta.json() : null))
      .then((corpo: { projeto?: { instituicao: string } } | null) => {
        if (ativo) setInstituicao(corpo?.projeto?.instituicao ?? "");
      })
      .catch(() => {
        if (ativo) setInstituicao("");
      });
    return () => {
      ativo = false;
    };
  }, [ator, slug, codigo, versao]);

  function trocarPerfil(id: string) {
    const perfil = PERFIS_TELA.find((item) => item.id === id);
    if (!perfil) return;
    gravarAtor(perfil);
    setAtor(perfil);
    setVersao((valor) => valor + 1);
  }

  async function trocarPerfilAutenticado(perfil: string) {
    setTrocandoPerfil(true);
    setErroPerfil("");
    try {
      const resposta = await fetch("/api/sessao", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ perfil }),
      });
      const corpo = (await resposta.json()) as RespostaSessao & { erro?: string };
      if (!resposta.ok || !corpo.conta) throw new Error(corpo.erro ?? "Não foi possível trocar o perfil.");
      gravarAtor(atorDaConta(corpo.conta));
      // Remonta todas as telas com o perfil da nova sessão, inclusive dados já carregados.
      window.location.reload();
    } catch (erro) {
      setErroPerfil(erro instanceof Error ? erro.message : "Não foi possível trocar o perfil.");
      setTrocandoPerfil(false);
    }
  }

  if (!ator) return <p className="wrap muted">Carregando…</p>;

  function fecharMenu() {
    setMenuAberto(false);
    botaoMenu.current?.focus();
  }

  const item = (href: string, rotulo: string, atual: boolean) => (
    <Link href={href} aria-current={atual ? "page" : undefined} onNavigate={() => setMenuAberto(false)}>
      <span>{rotulo}</span>
    </Link>
  );

  return (
    <Sessao.Provider value={{ ator, versao }}>
      <header className="top">
        <div className="brand">
          <img className="logo-img" src="/brand/ibes-emblema.png" alt="GRUPO IBES · Gerando valor para a saúde desde 2012" />
          <div className="prod">
            ACSAS IBES <span>MODERN</span>
          </div>
        </div>
        <nav className="mainnav" aria-label="Menu principal">
          <Link href="/projetos" aria-current={caminho === "/projetos" ? "page" : undefined}>
            Início
          </Link>
          <Link href="/avaliacoes" aria-current={caminho === "/avaliacoes" ? "page" : undefined}>
            Avaliações
          </Link>
          <Link href="/em-breve?tela=Manutenção">Manutenção</Link>
          <Link href="/migracao">Migração ACSA</Link>
          <Link href="/em-breve?tela=Testes v0.5">Testes v0.5</Link>
        </nav>
        {ator.autenticado ? (
          <div className="who">
            <span>{ator.rotulo}</span>
            {(ator.perfisDisponiveis?.length ?? 0) > 1 ? (
              <select
                aria-label="Perfil ativo"
                value={ator.canonico}
                disabled={trocandoPerfil}
                onChange={(evento) => void trocarPerfilAutenticado(evento.target.value)}
              >
                {ator.perfisDisponiveis?.map((perfil) => (
                  <option key={perfil} value={perfil}>{rotuloPerfil(perfil)}</option>
                ))}
              </select>
            ) : <span className="muted">{rotuloPerfil(ator.canonico)}</span>}
            {erroPerfil && <p role="alert">{erroPerfil}</p>}
          </div>
        ) : (
        <div className="who">
          <span id="papel-rotulo">Perfil (demonstração)</span>
          <select id="papel" aria-labelledby="papel-rotulo" value={ator.id} onChange={(evento) => trocarPerfil(evento.target.value)}>
            <optgroup label="Cliente">
              {PERFIS_TELA.filter((item) => item.grupo === "Cliente").map((item) => (
                <option key={item.id} value={item.id}>
                  {item.rotulo}
                </option>
              ))}
            </optgroup>
            <optgroup label="IBES">
              {PERFIS_TELA.filter((item) => item.grupo === "IBES").map((item) => (
                <option key={item.id} value={item.id}>
                  {item.rotulo}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
        )}
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            void encerrarSessao(ator).then(() => router.replace("/"));
          }}
        >
          Sair
        </button>
      </header>
      <div className="ctx">
        <div className="crumb">
          {dentro ? (
            <>
              <button
                ref={botaoMenu}
                type="button"
                className="btn sm menu-btn"
                aria-controls="menu-do-projeto"
                aria-expanded={menuAberto}
                onClick={() => setMenuAberto(true)}
              >
                Menu do projeto
              </button>
              <Link href="/projetos">Projetos</Link>
              <span className="sep" aria-hidden="true">
                /
              </span>
              <span>Projeto {codigo}</span>
            </>
          ) : (
            <span>{caminho === "/projetos" ? "Índice de projetos" : "ACSAS IBES MODERN"}</span>
          )}
        </div>
        {dentro ? (
          <div className="ctx-r">
            <span className="mono">{codigo}</span>
            <span>{instituicao}</span>
          </div>
        ) : null}
      </div>
      <div className="body">
        {dentro && slug ? (
          <nav
            id="menu-do-projeto"
            className={menuAberto ? "pmenu open" : "pmenu"}
            aria-label="Menu do projeto"
            onKeyDown={(evento) => {
              if (menuAberto && evento.key === "Escape") fecharMenu();
            }}
          >
            <button ref={botaoFecharMenu} type="button" className="pmenu-fechar" onClick={fecharMenu}>
              Fechar menu
            </button>
            <h3>Projeto</h3>
            {item(`/projetos/${slug}`, "Ficha do projeto", tela === "ficha")}
            {item(`/projetos/${slug}/diagnostico`, "Diagnóstico e escopo", tela === "diagnostico")}
            {item(`/projetos/${slug}/workflow`, "Workflow e prazos", tela === "workflow")}
            {item(`/projetos/${slug}/perfis`, "Usuários", tela === "usuarios")}
            {item(`/projetos/${slug}/indicadores`, "Indicadores", tela === "indicadores")}
            {item(`/projetos/${slug}/log`, "Painel de log", tela === "log")}
            <h3>Autoavaliação</h3>
            {item(`/projetos/${slug}/autoavaliacao`, "Painel da autoavaliação", tela === "autoavaliacao")}
            {item(`/projetos/${slug}/padroes`, "Ficha de autoavaliação", tela === "padrao")}
            {item(`/projetos/${slug}/biblioteca`, "Biblioteca de documentos", tela === "biblioteca")}
            {item(`/projetos/${slug}/historico`, "Histórico da ACSA", tela === "historico")}
            {item(`/em-breve?tela=Atribuição por critério&slug=${slug}`, "Atribuição por critério", false)}
            {item(`/projetos/${slug}/melhorias`, "Planos de ação", tela === "planos")}
            <h3>Avaliação</h3>
            {item(`/projetos/${slug}/avaliacao`, "Agendamento e relatório", tela === "avaliacao")}
            {item(`/projetos/${slug}/relatorios`, "Relatório", tela === "relatorios")}
            {item(`/projetos/${slug}/comite`, "Comitê de Certificação", tela === "comite")}
          </nav>
        ) : null}
        <main className="main">
          <div className="wrap">{children}</div>
        </main>
      </div>
    </Sessao.Provider>
  );
}

function rotuloPerfil(perfil: string): string {
  if (perfil === "membro_comite") return "Membro do Comitê";
  return PERFIS_TELA.find((item) => item.canonico === perfil)?.rotulo ?? perfil;
}

function telaDoProjeto(partes: string[]): string {
  if (partes[0] !== "projetos" || !partes[1]) return "";
  if (partes[2] === "padroes") return "padrao";
  if (partes[2] === "melhorias") return "planos";
  if (partes[2] === "perfis") return "usuarios";
  return partes[2] ?? "ficha";
}

function codigoDoSlug(slug: string | null): string | null {
  if (!slug) return null;
  try {
    return slugParaCodigo(slug);
  } catch {
    return null;
  }
}

export function nomeTela(valor: string | null): string {
  if (!valor) return "Esta tela";
  return TELAS[valor] ?? valor;
}
