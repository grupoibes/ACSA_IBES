"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PERFIS_TELA, type PerfilTela } from "@/domain/demo";
import { atorDaConta, consultarSessao, gravarAtor, lerAtor, type RespostaSessao } from "@/components/sessao/api";

export function Entrada() {
  const router = useRouter();
  const [modo, setModo] = useState<RespostaSessao["modo"] | null>(null);

  useEffect(() => {
    let ativo = true;
    consultarSessao()
      .then((sessao) => {
        if (!ativo) return;
        if (sessao.modo === "autenticado" && sessao.conta) {
          gravarAtor(atorDaConta(sessao.conta));
          router.replace("/projetos");
          return;
        }
        setModo(sessao.modo);
      })
      .catch(() => {
        if (ativo) setModo("demonstracao");
      });
    return () => {
      ativo = false;
    };
  }, [router]);

  return (
    <div className="ent">
      <div className="ent-card">
        <img src="/brand/ibes-emblema.png" alt="GRUPO IBES" width={160} height={48} />
        <h1>ACSAS IBES MODERN</h1>
        {modo === null ? <p className="muted">Carregando…</p> : null}
        {modo === "autenticado" ? <EntradaComSenha /> : null}
        {modo === "demonstracao" ? <EntradaDemonstracao /> : null}
      </div>
    </div>
  );
}

function EntradaComSenha() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function entrar() {
    setErro("");
    setAviso("");
    setEnviando(true);
    try {
      const resposta = await fetch("/api/sessao", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, senha }),
      });
      const corpo = (await resposta.json()) as RespostaSessao & { erro?: string };
      if (!resposta.ok || !corpo.conta) {
        setErro(corpo.erro ?? "Não foi possível entrar.");
        return;
      }
      gravarAtor(atorDaConta(corpo.conta));
      router.push("/projetos");
    } catch {
      setErro("Não foi possível entrar. Verifique a conexão.");
    } finally {
      setEnviando(false);
    }
  }

  async function recuperar() {
    setErro("");
    setAviso("");
    if (!email.trim()) {
      setErro("Informe o e-mail para receber o link de nova senha.");
      return;
    }
    await fetch("/api/sessao/senha", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ acao: "recuperar", email }),
    }).catch(() => undefined);
    setAviso("Se o e-mail tiver cadastro, enviamos um link para definir uma nova senha.");
  }

  return (
    <>
      <p className="muted">Entre com o e-mail e a senha do seu cadastro no ACSAS.</p>
      <form
        className="ent-form"
        onSubmit={(evento) => {
          evento.preventDefault();
          void entrar();
        }}
      >
        <div className="field">
          <label htmlFor="entrada-email">E-mail</label>
          <input id="entrada-email" type="email" autoComplete="username" required value={email} onChange={(evento) => setEmail(evento.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="entrada-senha">Senha</label>
          <input id="entrada-senha" type="password" autoComplete="current-password" required value={senha} onChange={(evento) => setSenha(evento.target.value)} />
        </div>
        {erro ? <p className="err" role="alert">{erro}</p> : null}
        {aviso ? <p className="muted" role="status">{aviso}</p> : null}
        <button type="submit" className="btn pri" disabled={enviando}>
          {enviando ? "Entrando…" : "Entrar"}
        </button>
        <button type="button" className="btn link" onClick={() => void recuperar()}>
          Esqueci minha senha
        </button>
      </form>
    </>
  );
}

function EntradaDemonstracao() {
  const router = useRouter();
  const [perfil, setPerfil] = useState<PerfilTela>(PERFIS_TELA[4]);

  useEffect(() => {
    const atual = lerAtor();
    if (atual && !atual.autenticado) setPerfil(atual);
  }, []);

  return (
    <>
      <p className="muted">Homologação sem senha. Escolha o perfil da matriz para entrar.</p>
      <form
        className="ent-form"
        onSubmit={(evento) => {
          evento.preventDefault();
          gravarAtor(perfil);
          router.push("/projetos");
        }}
      >
        <label className="field" htmlFor="entrada-perfil">
          Perfil
          <select id="entrada-perfil" value={perfil.id} onChange={(evento) => setPerfil(PERFIS_TELA.find((item) => item.id === evento.target.value) ?? perfil)}>
            {PERFIS_TELA.map((item) => (
              <option key={item.id} value={item.id}>
                {item.grupo} · {item.rotulo}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn pri">
          Entrar
        </button>
      </form>
    </>
  );
}
