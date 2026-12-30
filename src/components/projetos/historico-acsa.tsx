"use client";

import { useEffect, useState } from "react";
import { useSessao } from "@/components/casco/casco";
import { cabecalhos } from "@/components/sessao/api";

type Arquivo = { id: string; nome: string; situacao: string | null };
type Registro = { id?: string; chave?: string; padrao_codigo: string; descricao?: string; titulo?: string; documentos?: Arquivo[] };
function dataExibida(data: string) {
  const [ano, mes, dia] = data.split("-");
  return `${dia}/${mes}/${ano}`;
}

function areaVisivel(area: Registro) {
  return Boolean(area.titulo?.trim() || area.descricao?.trim() || area.documentos?.length);
}

type Historico = {
  ciclo: number | null;
  ciclos: { id: number; tipo: string | null; inicio: string | null; fim: string | null }[];
  estados: { padrao_codigo: string; estado: string }[];
  evidencias: Registro[];
  areas: Registro[];
  descricoes: Registro[];
  relatorios: { id: number; nome: string; situacao: string }[];
};
const ESTADOS: Record<string, string> = { cumpre: "Cumpre", pendente: "Pendente", nao_se_aplica: "Não se aplica" };

function ArquivosHistoricos({ arquivos, slug }: { arquivos?: Arquivo[]; slug: string }) {
  if (!arquivos?.length) return null;
  return <ul>{arquivos.map(arquivo => <li key={arquivo.id}>
    {arquivo.situacao === "indisponivel_na_origem"
      ? <>{arquivo.nome} · Arquivo indisponível na plataforma de origem</>
      : <a href={`/projetos/${encodeURIComponent(slug)}/biblioteca#documento-${arquivo.id}`}>{arquivo.nome}</a>}
  </li>)}</ul>;
}

export function HistoricoAcsa({ slug }: { slug: string }) {
  const sessao = useSessao();
  const [ciclo, setCiclo] = useState("");
  const [padrao, setPadrao] = useState("");
  const [dados, setDados] = useState<Historico | null>(null);
  const [erro, setErro] = useState("");
  const base = `/api/projetos/${encodeURIComponent(slug)}/historico`;
  const ator = sessao?.ator;

  useEffect(() => {
    if (!ator) return;
    const controller = new AbortController();
    setErro("");
    const params = new URLSearchParams();
    if (ciclo) params.set("ciclo", ciclo);
    if (padrao) params.set("padrao", padrao);
    fetch(params.size ? `${base}?${params}` : base, { headers: cabecalhos(ator), signal: controller.signal })
      .then(async (resposta) => {
        if (!resposta.ok) throw new Error();
        const historico = await resposta.json() as Historico;
        if (!controller.signal.aborted) setDados(historico);
      })
      .catch(() => { if (!controller.signal.aborted) setErro("Não foi possível ler o histórico."); });
    return () => controller.abort();
  }, [ator, base, ciclo, padrao]);

  async function baixar(relatorio: Historico["relatorios"][number]) {
    if (!ator) return;
    try {
      const resposta = await fetch(`${base}?relatorio=${relatorio.id}`, { headers: cabecalhos(ator) });
      if (!resposta.ok) throw new Error();
      const url = URL.createObjectURL(await resposta.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = relatorio.nome;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setErro("Não foi possível baixar o relatório.");
    }
  }

  return <>
    <h1>Histórico da ACSA</h1>
    {erro ? <p role="alert">{erro}</p> : null}
    {!dados && !erro ? <p>Carregando histórico…</p> : null}
    {dados?.ciclos.length ? <>
      <label>Ciclo <select value={ciclo || String(dados.ciclo)} onChange={evento => { setDados(null); setCiclo(evento.target.value); setPadrao(""); }}>
        {dados.ciclos.map(({ id, tipo, inicio, fim }) => {
          const rotulo = tipo === "autoavaliacao" ? "Autoavaliação"
            : tipo === "acompanhamento" ? "Acompanhamento" : "tipo não informado";
          const datas = inicio && fim ? `${dataExibida(inicio)} a ${dataExibida(fim)}`
            : inicio ? `início ${dataExibida(inicio)}` : fim ? `fim ${dataExibida(fim)}` : null;
          return <option key={id} value={id}>{[`Ciclo ${id}`, rotulo, datas].filter(Boolean).join(" · ")}</option>;
        })}
      </select></label>
      <label>Padrão <select value={padrao} onChange={evento => { setDados(null); setPadrao(evento.target.value); }}>
        <option value="">Selecione um padrão</option>
        {dados.estados.map(estado => <option key={estado.padrao_codigo}>{estado.padrao_codigo}</option>)}
      </select></label>
      {padrao ? <>
        <p>Estado na origem: {ESTADOS[dados.estados.find(e => e.padrao_codigo === padrao)?.estado ?? ""] ?? "Não disponível na migração"}</p>
        <h2>Evidências</h2>
        <ul>{dados.evidencias.filter(e => e.padrao_codigo === padrao).map(e => <li key={e.id}>{e.descricao}
          <ArquivosHistoricos arquivos={e.documentos} slug={slug} /></li>)}</ul>
        <h2>Áreas de melhoria</h2>
        <ul>{dados.areas.filter(e => e.padrao_codigo === padrao && areaVisivel(e)).map(e => <li key={e.id}>{[e.titulo, e.descricao].filter(Boolean).join(" — ")}
          <ArquivosHistoricos arquivos={e.documentos} slug={slug} /></li>)}</ul>
        {dados.descricoes.some(e => e.padrao_codigo === padrao && e.descricao?.trim()) ? <>
          <h3>Descrição registrada na ACSA</h3>
          <p>A origem não informa a qual área esta descrição pertence.</p>
          <ul>{dados.descricoes.filter(e => e.padrao_codigo === padrao && e.descricao?.trim()).map(e => <li key={e.chave}>{e.descricao}</li>)}</ul>
        </> : null}
      </> : null}
    </> : dados ? <p>Nenhum ciclo histórico registrado.</p> : null}
    {dados?.relatorios.length ? <>
      <h2>Relatórios e certificados</h2>
      <ul>{dados.relatorios.map(relatorio => <li key={relatorio.id}>{relatorio.nome}{" "}
        {relatorio.situacao === "disponivel" ? <button type="button" onClick={() => void baixar(relatorio)}>Baixar</button>
          : <span>Arquivo indisponível na plataforma de origem</span>}
      </li>)}</ul>
    </> : null}
  </>;
}
