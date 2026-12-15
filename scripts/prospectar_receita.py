#!/usr/bin/env python3
"""
M14 CRM — Prospecção B2B com os Dados Abertos do CNPJ (Receita Federal). Gratuito.

O que faz: lê os arquivos oficiais (Estabelecimentos*.zip, Empresas*.zip, Municipios.zip e,
opcionalmente, Simples.zip) e gera um CSV com as empresas ATIVAS que batem com os filtros
(CNAE, UF, município, porte). O CSV é importado no M14 CRM em Prospecção > Importar CSV.

Onde baixar: portal de dados abertos da Receita Federal ("Cadastro Nacional da Pessoa Jurídica - CNPJ").
Baixe a pasta do mês mais recente. São vários GB; você só precisa dos arquivos citados acima.

Exemplo:
  python3 prospectar_receita.py --pasta ~/Downloads/cnpj-2026-11 \
      --cnae 5611201 5611203 --uf RJ --municipio "RIO DE JANEIRO" "NITEROI" \
      --porte ME EPP --sem-mei --saida restaurantes_rj.csv

  Rota por bairro (ex.: Zona Sul do Rio):
  python3 prospectar_receita.py --pasta ~/Downloads/cnpj-2026-11 --cnae 5611203 4721102 \
      --uf RJ --municipio "RIO DE JANEIRO" --bairro COPACABANA IPANEMA LEBLON --sem-mei --saida rota.csv

Limites honestos:
- Os dados são os que a empresa declarou à Receita; telefone e e-mail podem estar desatualizados
  ou ser do contador. Não traz faturamento, nº de funcionários nem nome do decisor.
- MEI e empresário individual podem expor dados pessoais: use --sem-mei se não precisar deles e
  respeite a LGPD (legítimo interesse, opção de descadastro, nada de spam).
- Só usa a biblioteca padrão do Python 3.8+. Leva alguns minutos por arquivo.
"""
import argparse
import csv
import io
import sys
import unicodedata
import zipfile
from pathlib import Path

PORTE = {"ME": "01", "EPP": "03", "DEMAIS": "05"}
PORTE_LABEL = {"00": "Não informado", "01": "ME", "03": "EPP", "05": "Demais"}


def norm(txt):
    t = unicodedata.normalize("NFKD", str(txt or "")).encode("ascii", "ignore").decode()
    return " ".join(t.upper().split())


def rows_from_zip(path):
    """Gera linhas de todos os CSVs dentro de um zip da Receita (separador ';', latin-1, sem cabeçalho)."""
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            with z.open(name) as fh:
                text = io.TextIOWrapper(fh, encoding="latin-1", newline="")
                for row in csv.reader(text, delimiter=";", quotechar='"'):
                    yield row


def main():
    ap = argparse.ArgumentParser(description="Filtra empresas ativas dos Dados Abertos do CNPJ para o M14 CRM.")
    ap.add_argument("--pasta", required=True, help="Pasta com os .zip da Receita")
    ap.add_argument("--cnae", nargs="+", required=True, help="CNAEs (7 dígitos, com ou sem pontuação). Ex.: 5611201 ou 5611-2/01")
    ap.add_argument("--uf", nargs="*", default=[], help="UFs. Ex.: RJ SP")
    ap.add_argument("--municipio", nargs="*", default=[], help="Nomes de município como na Receita. Ex.: \"RIO DE JANEIRO\"")
    ap.add_argument("--bairro", nargs="*", default=[], help="Bairros como na Receita (sem acento). Ex.: COPACABANA IPANEMA \"JARDIM BOTANICO\"")
    ap.add_argument("--porte", nargs="*", default=[], choices=list(PORTE.keys()), help="ME, EPP, DEMAIS")
    ap.add_argument("--secundario", action="store_true", help="Também aceita o CNAE como atividade secundária")
    ap.add_argument("--sem-mei", action="store_true", help="Exclui MEIs (precisa do Simples.zip)")
    ap.add_argument("--socios", action="store_true", help="Inclui o quadro societário público (nome e qualificação, sem CPF). Precisa de Socios*.zip e Qualificacoes.zip")
    ap.add_argument("--limite", type=int, default=0, help="Para depois de N resultados (0 = sem limite)")
    ap.add_argument("--saida", default="prospects_m14.csv")
    a = ap.parse_args()

    pasta = Path(a.pasta).expanduser()
    cnaes = {"".join(ch for ch in c if ch.isdigit()) for c in a.cnae}
    bad = [c for c in cnaes if len(c) != 7]
    if bad:
        sys.exit("CNAE inválido (precisa de 7 dígitos): " + ", ".join(bad))
    ufs = {u.upper() for u in a.uf}
    portes = {PORTE[p] for p in a.porte}

    mun_names = {}
    mun_zip = next(iter(pasta.glob("Municipios*.zip")), None)
    if mun_zip:
        for r in rows_from_zip(mun_zip):
            if len(r) >= 2:
                mun_names[r[0]] = r[1]
    wanted_mun = {norm(m) for m in a.municipio}
    wanted_bairro = {norm(b) for b in a.bairro}
    if wanted_mun and not mun_names:
        sys.exit("Para filtrar por município, coloque o Municipios.zip na pasta.")

    est_files = sorted(pasta.glob("Estabelecimentos*.zip"))
    if not est_files:
        sys.exit("Nenhum Estabelecimentos*.zip encontrado em " + str(pasta))

    # 1ª passada: estabelecimentos que batem com CNAE/UF/município e estão ativos (situação 02)
    found = {}
    for f in est_files:
        print("Lendo", f.name, "…", file=sys.stderr)
        for r in rows_from_zip(f):
            if len(r) < 28 or r[5] != "02":
                continue
            principal = r[11]
            ok = principal in cnaes or (a.secundario and any(c in cnaes for c in r[12].split(",")))
            if not ok:
                continue
            if ufs and r[19].upper() not in ufs:
                continue
            municipio = mun_names.get(r[20], r[20])
            if wanted_mun and norm(municipio) not in wanted_mun:
                continue
            if wanted_bairro and norm(r[17]) not in wanted_bairro:
                continue
            cnpj = r[0] + r[1] + r[2]
            tel = ("(" + r[21] + ") " + r[22]) if r[22] else ""
            found[cnpj] = {
                "cnpj": cnpj, "razao_social": "", "nome_fantasia": r[4], "cnae": principal,
                "municipio": municipio, "uf": r[19], "bairro": r[17],
                "endereco": " ".join(x for x in [r[13], r[14], r[15], r[16]] if x).strip(),
                "cep": r[18], "telefone": tel, "email": r[27].lower(), "porte": "",
                "inicio_atividade": r[10], "_basico": r[0],
            }
            if a.limite and len(found) >= a.limite * 3:
                break
    print(len(found), "estabelecimentos ativos no filtro. Cruzando com Empresas…", file=sys.stderr)

    basicos = {v["_basico"] for v in found.values()}
    emp = {}
    for f in sorted(pasta.glob("Empresas*.zip")):
        print("Lendo", f.name, "…", file=sys.stderr)
        for r in rows_from_zip(f):
            if len(r) >= 6 and r[0] in basicos:
                emp[r[0]] = (r[1], r[5])

    mei = set()
    if a.sem_mei:
        simples = next(iter(pasta.glob("Simples*.zip")), None)
        if not simples:
            sys.exit("--sem-mei precisa do Simples.zip na pasta.")
        for r in rows_from_zip(simples):
            if len(r) >= 5 and r[0] in basicos and r[4] == "S":
                mei.add(r[0])

    socios = {}
    if a.socios:
        quals = {}
        qz = next(iter(pasta.glob("Qualificacoes*.zip")), None)
        if qz:
            for r in rows_from_zip(qz):
                if len(r) >= 2:
                    quals[r[0]] = r[1].strip()
        arqs = sorted(pasta.glob("Socios*.zip"))
        if not arqs:
            sys.exit("--socios precisa dos arquivos Socios*.zip na pasta.")
        for f in arqs:
            print("Lendo", f.name, "…", file=sys.stderr)
            for r in rows_from_zip(f):
                # Layout oficial: básico; identificador; nome; CPF/CNPJ (mascarado, NÃO é exportado); qualificação; data de entrada; …
                if len(r) >= 6 and r[0] in basicos and r[2].strip():
                    q = quals.get(r[4], r[4])
                    socios.setdefault(r[0], []).append(r[2].strip().title() + (" (" + q + ")" if q else ""))

    out = []
    for v in found.values():
        razao, porte = emp.get(v["_basico"], ("", "00"))
        if portes and porte not in portes:
            continue
        if v["_basico"] in mei:
            continue
        v["razao_social"] = razao
        v["porte"] = PORTE_LABEL.get(porte, porte)
        if a.socios:
            v["socios"] = "; ".join(socios.get(v["_basico"], [])[:6])
        v.pop("_basico")
        out.append(v)
        if a.limite and len(out) >= a.limite:
            break

    cols = ["cnpj", "razao_social", "nome_fantasia", "cnae", "municipio", "uf", "bairro", "endereco", "cep", "telefone", "email", "porte", "inicio_atividade"] + (["socios"] if a.socios else [])
    with open(a.saida, "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=cols, delimiter=";")
        w.writeheader()
        w.writerows(out)
    print("Pronto:", len(out), "empresas em", a.saida, file=sys.stderr)


if __name__ == "__main__":
    main()
