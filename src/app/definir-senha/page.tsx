"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { atorDaConta, gravarAtor, type RespostaSessao } from "@/components/sessao/api";

type Estado = "abrindo" | "pronto" | "invalido";

/**
 * Destino dos e-mails de convite e de nova senha.
 * O convite chega com #access_token e #refresh_token; a nova senha chega com ?code.
 */
export default function DefinirSenha() {
  const router = useRouter();
  const [estado, setEstado] = useState<Estado>("abrindo");
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const aberto = useRef(false);

  useEffect(() => {
    if (aberto.current) return;
    aberto.current = true;
    const busca = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (hash.get("error") || busca.get("error")) {
      setErro(hash.get("error_description") ?? busca.get("error_description") ?? "Link inválido ou expirado.");
      setEstado("invalido");
      return;
    }
    const corpo = {
      acao: "abrir",
      code: busca.get("code") ?? undefined,
      access_token: hash.get("access_token") ?? undefined,
      refresh_token: hash.get("refresh_token") ?? undefined,
    };
    window.history.replaceState(null, "", window.location.pathname);
    fetch("/api/sessao/senha", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) })
      .then(async (resposta) => {
        if (resposta.ok) {
          setEstado("pronto");
          return;
        }
        const falha = (await resposta.json().catch(() => ({}))) as { erro?: string };
        setErro(falha.erro ?? "Link inválido ou expirado.");
        setEstado("invalido");
      })
      .catch(() => {
        setErro("Não foi possível abrir o link. Verifique a conexão.");
        setEstado("invalido");
      });
  }, []);

  async function gravar() {
    setErro("");
    if (senha !== confirmacao) {
      setErro("As senhas não conferem.");
      return;
    }
    setEnviando(true);
    try {
      const resposta = await fetch("/api/sessao/senha", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ acao: "definir", senha }),
      });
      const corpo = (await resposta.json()) as RespostaSessao & { erro?: string };
      if (!resposta.ok || !corpo.conta) {
        setErro(corpo.erro ?? "Não foi possível gravar a senha.");
        return;
      }
      gravarAtor(atorDaConta(corpo.conta));
      router.replace("/projetos");
    } catch {
      setErro("Não foi possível gravar a senha. Verifique a conexão.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="ent">
      <div className="ent-card">
        <img src="/brand/ibes-emblema.png" alt="GRUPO IBES" width={160} height={48} />
        <h1>Definir senha</h1>
        {estado === "abrindo" ? <p className="muted">Conferindo o link…</p> : null}
        {estado === "invalido" ? (
          <>
            <p className="err" role="alert">{erro}</p>
            <button type="button" className="btn" onClick={() => router.replace("/")}>
              Voltar à entrada
            </button>
          </>
        ) : null}
        {estado === "pronto" ? (
          <form
            className="ent-form"
            onSubmit={(evento) => {
              evento.preventDefault();
              void gravar();
            }}
          >
            <p className="muted">Escolha uma senha com ao menos 8 caracteres.</p>
            <div className="field">
              <label htmlFor="nova-senha">Nova senha</label>
              <input id="nova-senha" type="password" autoComplete="new-password" minLength={8} required value={senha} onChange={(evento) => setSenha(evento.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="confirmar-senha">Confirme a senha</label>
              <input id="confirmar-senha" type="password" autoComplete="new-password" minLength={8} required value={confirmacao} onChange={(evento) => setConfirmacao(evento.target.value)} />
            </div>
            {erro ? <p className="err" role="alert">{erro}</p> : null}
            <button type="submit" className="btn pri" disabled={enviando}>
              {enviando ? "Gravando…" : "Gravar senha e entrar"}
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
