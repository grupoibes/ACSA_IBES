"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Casco, useSessao } from "@/components/casco/casco";
import { cabecalhos } from "@/components/sessao/api";
import { codigoParaSlug } from "@/domain/slug";

type Avaliacao = { codigo: string; cliente: string; manual: string; etapa: string };
type Resposta = { avaliacoes: Avaliacao[] } | { erro: string };

function Fila() {
  const sessao = useSessao();
  const ator = sessao?.ator;
  const [resultado, setResultado] = useState<{ ator: typeof ator; resposta: Resposta } | null>(null);
  const resposta = resultado && resultado.ator === ator ? resultado.resposta : null;

  useEffect(() => {
    if (!ator) return;
    const controle = new AbortController();
    fetch("/api/avaliacoes", { headers: cabecalhos(ator), signal: controle.signal })
      .then(async (retorno) => {
        if (!retorno.ok) throw new Error();
        return retorno.json() as Promise<Resposta>;
      })
      .then((dados) => {
        if (!controle.signal.aborted) setResultado({ ator, resposta: dados });
      })
      .catch(() => {
        if (!controle.signal.aborted) {
          setResultado({ ator, resposta: { erro: "Não foi possível carregar as avaliações." } });
        }
      });
    return () => controle.abort();
  }, [ator, sessao?.versao]);

  return (
    <section>
      <h1>Minhas avaliações</h1>
      {!resposta && <p role="status">Carregando avaliações…</p>}
      {resposta && "erro" in resposta && <p role="alert">{resposta.erro}</p>}
      {resposta && "avaliacoes" in resposta && (
        resposta.avaliacoes.length === 0 ? <p>Você não tem avaliações atribuídas.</p> : (
          <div className="tbl">
            <table>
              <thead><tr><th>Projeto</th><th>Instituição</th><th>Manual</th><th>Etapa do projeto</th></tr></thead>
              <tbody>
                {resposta.avaliacoes.map((item) => (
                  <tr key={item.codigo}>
                    <td><Link href={`/projetos/${codigoParaSlug(item.codigo)}/avaliacao`}>{item.codigo}</Link></td>
                    <td>{item.cliente}</td><td>{item.manual}</td><td>{item.etapa}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}

export default function Page() {
  return <Casco><Fila /></Casco>;
}
