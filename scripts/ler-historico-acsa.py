"""Converte uma extração local em lote por projeto, sem modificar a fonte."""
import argparse
import collections
import csv
import hashlib
import html
import json
import re
from datetime import datetime
from pathlib import Path

csv.field_size_limit(2**31 - 1)
PADRAO = re.compile(r"ES \d+ \d\d\.\d\d_\d\d")
STATUS = {"Cumpre-se": "cumpre", "Pendente": "pendente", "Não se aplica": "nao_se_aplica"}


def texto(raw):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", raw or "")).split())


def normal(raw):
    return re.sub(r"\W+", "", html.unescape(re.sub(r"<[^>]+>", "", raw or "")).lower())


def data(raw, invalidas=None):
    raw = raw or ""
    hit = re.search(r"\b(\d{2})/(\d{2})/(\d{4}|\d{2})\b", raw)
    try:
        if hit:
            dia, mes, ano = hit.groups()
            return datetime(int(ano) + (2000 if len(ano) == 2 else 0), int(mes), int(dia)).date().isoformat()
        iso = re.search(r"\b\d{4}-\d{2}-\d{2}\b", raw)
        if iso:
            return datetime.strptime(iso[0], "%Y-%m-%d").date().isoformat()
    except ValueError:
        if invalidas is not None:
            invalidas.append(1)
    return None


def chave(tipo, ciclo, codigo, conteudo, ordem):
    digest = hashlib.sha256(normal(conteudo).encode()).hexdigest()
    return f"{tipo}:{ciclo}:{codigo}:{digest}:{ordem}"


def registros(arquivo):
    with arquivo.open(encoding="utf-8-sig", newline="") as entrada:
        yield from csv.DictReader(entrada)


def paginas(pasta):
    estados, evidencias, areas = [], collections.defaultdict(list), collections.defaultdict(list)
    ciclos, datas_invalidas = {}, []
    for page in sorted((pasta / "paginas").glob("autoevaluaciones.manual.2_idaut*.html")):
        ciclo = int(re.search(r"idaut(\d+)", page.name)[1])
        ciclos[ciclo] = {"idaut_acsa": ciclo}
        content = page.read_text(encoding="utf-8", errors="replace")
        for bloco in content.split("<!-- FILA ESTÁNDAR -->")[1:]:
            codigo = PADRAO.search(bloco)[0]
            estado = html.unescape(re.search(r"mejora-boton-estatico[^>]*>\s*([^<]*?)\s*</button", bloco)[1])
            estados.append(dict(idaut_acsa=ciclo, padrao_codigo=codigo, estado=STATUS[estado]))
            for label, col, dest in (("POSITIVAS", "10", evidencias), ("MEJORAS", "11", areas)):
                pattern = rf'(?s)<!-- FILA {label} -->(.*?)<div class="col-xs-{col}">(.*?)<!-- FIN FILA {label} -->'
                for cab, corpo in re.findall(pattern, bloco):
                    dest[ciclo, codigo].append((corpo, data(texto(cab), datas_invalidas if label == "MEJORAS" else None)))
    return ciclos, estados, evidencias, areas, len(datas_invalidas)


def montar(pasta, projeto, vinculos, documentos, relatorios):
    ciclos, estados, linhas_ev, linhas_am, datas_invalidas = paginas(pasta)
    fases = json.loads(projeto.get("payload") or "{}").get("fases", [])
    for fase in fases:
        if fase["chave"] != "idaut" or fase["id"] not in ciclos:
            continue
        ciclo = ciclos[fase["id"]]
        tipo = normal(fase["rotulo"])
        if "acompanhamento" in tipo:
            ciclo["tipo"] = "acompanhamento"
        elif "autoavalia" in tipo:
            ciclo["tipo"] = "autoavaliacao"
        for origem, destino in (("inicio", "inicio"), ("fim", "fim")):
            valor = data(fase.get(origem))
            if valor and ciclo.get(destino) not in (None, valor):
                raise ValueError("Datas divergentes para o mesmo ciclo")
            if valor:
                ciclo[destino] = valor
    for ciclo_id, ciclo in ciclos.items():
        ficha = pasta / "paginas" / f"autoevaluaciones.ficha_idaut{ciclo_id}.html"
        if not ficha.is_file():
            continue
        conteudo = ficha.read_text(encoding="utf-8", errors="replace")
        for linha in re.findall(r"<li\b[^>]*>(.*?)</li>", conteudo, re.I | re.S):
            campo = texto(linha)
            if re.match(r"^(?:[oa] )?autoavaliação começou em\b", campo, re.I):
                inicio = data(campo)
                if inicio:
                    ciclo.setdefault("tipo", "autoavaliacao")
                    ciclo.setdefault("inicio", inicio)
    grupos = {"evidencia": {}, "area_melhoria": {}}
    for v in vinculos:
        tipo, id_v = v["tipo_vinculo"], v["id_evidencia_acsa"]
        if tipo not in grupos or not id_v:
            continue
        ciclo, codigo = int(v["idaut_acsa"]), v["cod_estandar"].strip()
        grupo = grupos[tipo].setdefault(int(id_v), dict(id_origem_acsa=int(id_v), idaut_acsa=ciclo, padrao_codigo=codigo,
            origem=v["descricao_evidencia" if tipo == "evidencia" else "descricao_area_melhoria"], documentos=[]))
        if (grupo["idaut_acsa"], grupo["padrao_codigo"]) != (ciclo, codigo):
            raise ValueError("ID com mais de uma origem")
        grupo["documentos"].append(int(v["id_fichero_acsa"]))
    if any(g["idaut_acsa"] not in ciclos for itens in grupos.values() for g in itens.values()):
        raise ValueError("Vínculo sem página de ciclo")
    evidencias = list(grupos["evidencia"].values())
    por_texto = collections.defaultdict(list)
    for ev in evidencias:
        por_texto[ev["padrao_codigo"], normal(ev["origem"])].append(ev)
        ev["descricao"] = texto(ev["origem"])
    ambiguas, usados, recuperados = [], set(), []
    for (ciclo, codigo), items in linhas_ev.items():
        for ordem, (raw, dia) in enumerate(items, 1):
            cand = por_texto[codigo, normal(raw)]
            mesmos = [v for v in cand if v["idaut_acsa"] == ciclo]
            disponiveis = [v for v in mesmos if v["id_origem_acsa"] not in usados]
            if disponiveis:
                ev = disponiveis[0]
                usados.add(ev["id_origem_acsa"])
                ev["registrada_em"] = dia
            else:
                recuperados.append((ciclo, codigo, ordem, raw, dia, bool(mesmos), cand))
    for ciclo, codigo, ordem, raw, dia, repetida, cand in recuperados:
        outros = [ev for ev in cand if ev["idaut_acsa"] != ciclo and ev["id_origem_acsa"] not in usados]
        if repetida:
            ambiguas.append(dict(idaut_acsa=ciclo, padrao_codigo=codigo, ordem=ordem))
        elif outros:
            ev = outros[0]
            usados.add(ev["id_origem_acsa"])
            ev["registrada_em"] = dia
            ev["idaut_pagina"] = ciclo
        else:
            evidencias.append(dict(idaut_acsa=ciclo, padrao_codigo=codigo, descricao=texto(raw), registrada_em=dia,
                                  chave_texto_acsa=chave("ev", ciclo, codigo, raw, ordem), documentos=[]))
    areas = list(grupos["area_melhoria"].values())
    por_padrao = collections.defaultdict(list)
    for area in areas:
        area["titulo"] = texto(area["origem"])
        por_padrao[area["idaut_acsa"], area["padrao_codigo"]].append(area)
    descricoes = []
    for (ciclo, codigo), linhas in linhas_am.items():
        existentes = por_padrao[ciclo, codigo]
        if len(existentes) == len(linhas) == 1:
            raw, dia = linhas[0]
            existentes[0].update(descricao=texto(raw), registrada_em=dia)
            continue
        for ordem, (raw, dia) in enumerate(linhas, 1):
            item = dict(idaut_acsa=ciclo, padrao_codigo=codigo, descricao=texto(raw), registrada_em=dia)
            if existentes:
                descricoes.append(dict(item, chave=chave("descricao", ciclo, codigo, raw, ordem)))
            else:
                areas.append(dict(item, chave_texto_acsa=chave("area", ciclo, codigo, raw, ordem), documentos=[]))
    for item in evidencias + areas:
        item.pop("origem", None)
        item["documentos"] = sorted(set(item["documentos"]))
    docs = [dict(id_fichero_acsa=int(d["id_fichero_acsa"]), nome=d["nome"], enviado_em_acsa=d["enviado_em"] or None,
                 situacao_arquivo_acsa="disponivel" if d["status"] in ("ok", "nome_alterado")
                 else "indisponivel_na_origem") for d in documentos]
    reports = [dict(id_fichero_acsa=int(r["id_fichero_acsa"]), tipo=r["tipo"], nome=r["nome"],
                    sha256=r["sha256"], tamanho_bytes=int(r["tamanho_bytes"]),
                    arquivo_local=r["arquivo_local"], mime=r["mime_detectado"],
                    situacao="indisponivel_na_origem" if r["id_fichero_acsa"] == "13287" else "disponivel")
               for r in relatorios]
    return dict(codigo=projeto["codigo"], idpry_acsa=int(projeto["idpry_acsa"]), ciclos=list(ciclos.values()),
                estados=estados,evidencias=evidencias,areas=areas,descricoes=descricoes,documentos=docs,
                relatorios=reports, ambiguas=ambiguas, datas_invalidas=datas_invalidas)


def lotes(base, codigos):
    sup = base / "_supabase"
    projs = {p["idpry_acsa"]:p for p in registros(sup / "stg_projetos.csv") if p["codigo"] in codigos}
    if len(projs) != len(codigos):
        raise ValueError("Código fora da extração")
    dados = []
    for nome in ("stg_doc_vinculos","stg_documentos","stg_relatorios"):
        agrupado = collections.defaultdict(list)
        for linha in registros(sup / (nome + ".csv")):
            if linha["idpry_acsa"] in projs:
                agrupado[linha["idpry_acsa"]].append(linha)
        dados.append(agrupado)
    for pid, pr in projs.items():
        pasta = next((base / "projetos").glob(f"*_idpry{pid}"))
        yield montar(pasta, pr, *(d[pid] for d in dados))


def resumo(lote):
    ev = lote["evidencias"]
    am = lote["areas"]
    return dict(codigo=lote["codigo"],idpry_acsa=lote["idpry_acsa"],
                ciclos=len(lote["ciclos"]),estados=len(lote["estados"]),
                areas_com_data=sum(bool(a.get("registrada_em")) for a in am),
                areas_sem_data=sum(not a.get("registrada_em") for a in am),
                descricoes_com_data=sum(bool(d.get("registrada_em")) for d in lote["descricoes"]),
                datas_invalidas=lote["datas_invalidas"],
                evidencias_id=sum("id_origem_acsa" in e for e in ev),
                evidencias_texto=sum("chave_texto_acsa" in e for e in ev),
                vinculos_evidencia=sum(len(e["documentos"]) for e in ev),
                areas_id=sum("id_origem_acsa" in a for a in am),
                areas_texto=sum("chave_texto_acsa" in a for a in am),
                vinculos_area=sum(len(a["documentos"]) for a in am), descricoes=len(lote["descricoes"]),
                documentos=len(lote["documentos"]),
                documentos_sem_arquivo=sum(d["situacao_arquivo_acsa"]!="disponivel" for d in lote["documentos"]),
                relatorios=len(lote["relatorios"]), ambiguas=lote["ambiguas"])


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("base",type=Path)
    parser.add_argument("codigos",nargs="+")
    args=parser.parse_args()
    codigos=set(args.codigos)
    if codigos=={"todos"}:
        codigos={p["codigo"] for p in registros(args.base / "_supabase/stg_projetos.csv")}
    print(json.dumps([resumo(l) for l in lotes(args.base,codigos)],ensure_ascii=True))


if __name__=="__main__":
    main()
