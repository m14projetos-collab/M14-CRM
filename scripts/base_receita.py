#!/usr/bin/env python3
"""
M14 CRM — Base da Receita para achar CNPJ automaticamente (gratuito, dados abertos oficiais).

Baixa os arquivos oficiais do CNPJ (Receita Federal, dados abertos, atualizados todo mês), separa os
estabelecimentos ATIVOS de alimentação, bebidas, hospedagem e academias de uma ou mais UFs e grava um
arquivo JSON compacto por município em <saida>/<UF>/<municipio>.json, mais um <saida>/index.json.

O M14 CRM usa esses arquivos na tela Captar leads: compara nome, endereço, número e telefone do
estabelecimento do mapa com a base e, quando o casamento é seguro, confere o CNPJ na Receita (BrasilAPI).

Roda sozinho no GitHub Actions (workflow "Base da Receita", todo mês). Também roda no seu computador:
  python3 scripts/base_receita.py --uf RJ --saida data/receita
  python3 scripts/base_receita.py --uf RJ --pasta ~/Downloads/cnpj-2026-11   (usa zips já baixados)

Privacidade (LGPD, minimização):
- Não grava CPF. Razão social de empresário individual/MEI (que é o nome da pessoa e às vezes traz o CPF)
  não é gravada; telefone de empresário individual também não.
- Não grava e-mail nem quadro societário (os sócios vêm da BrasilAPI só quando o CNPJ é conferido).
Só usa a biblioteca padrão do Python 3.8+.
"""
import argparse
import base64
import csv
import io
import json
import os
import re
import sys
import tempfile
import time
import unicodedata
import urllib.request
import zipfile
from pathlib import Path

WEBDAV = "https://arquivos.receitafederal.gov.br/public.php/webdav/"
SHARE_TOKEN = "YggdBLfdninEJX9"   # compartilhamento público oficial dos dados abertos do CNPJ
LEGACY = "https://arquivos.receitafederal.gov.br/dados/cnpj/dados_abertos_cnpj/"

# CNAE (7 dígitos) dos tipos de estabelecimento da Captação de leads.
GRUPOS = {
    "alimentacao": [
        "5611201", "5611203", "5611204", "5611205", "5612100", "5620104",   # restaurantes, lanchonetes, bares, ambulantes, marmitas
        "4721102", "1091102", "4721103", "4721104", "4729699", "4724500",   # padarias, frios, doces, empórios, hortifruti
        "4712100", "4711302", "4711301", "4723700",                         # mercados e bebidas
        "5510801", "5510802", "5590699", "5590603",                         # hotéis, apart-hotéis, pousadas, pensões
        "9313100",                                                           # academias
    ],
}
INDIVIDUAL = {"2135", "4014", "4081", "4090", "4120"}  # empresário individual e figuras de pessoa física
SPLIT_ABOVE = 4000   # municípios maiores que isso viram um arquivo por bairro
COLS = ["cnpj", "fantasia", "razao", "logradouro", "numero", "bairro", "cep", "cnae", "tel"]


def norm(txt):
    t = unicodedata.normalize("NFKD", str(txt or "")).encode("ascii", "ignore").decode()
    return " ".join(t.upper().split())


def slug(txt):
    return re.sub(r"[^a-z0-9]+", "-", norm(txt).lower()).strip("-")


def auth_header():
    return "Basic " + base64.b64encode((SHARE_TOKEN + ":").encode()).decode()


def req(url, method="GET", headers=None):
    h = {"User-Agent": "m14-crm-base-receita/1.0"}
    h.update(headers or {})
    if url.startswith(WEBDAV):
        h["Authorization"] = auth_header()
    return urllib.request.Request(url, method=method, headers=h)


def list_months():
    """Lista as pastas AAAA-MM do compartilhamento oficial (WebDAV) ou do endereço antigo."""
    try:
        with urllib.request.urlopen(req(WEBDAV, "PROPFIND", {"Depth": "1"}), timeout=60) as r:
            body = r.read().decode("utf-8", "ignore")
        ms = sorted(set(re.findall(r"/(\d{4}-\d{2})/", body)))
        if ms:
            return WEBDAV, ms
    except Exception as e:  # noqa: BLE001
        print("WebDAV indisponível:", e, file=sys.stderr)
    with urllib.request.urlopen(req(LEGACY), timeout=60) as r:
        body = r.read().decode("utf-8", "ignore")
    return LEGACY, sorted(set(re.findall(r'href="(\d{4}-\d{2})/"', body)))


def download(url, dest, tries=4):
    for t in range(tries):
        try:
            with urllib.request.urlopen(req(url), timeout=300) as r, open(dest, "wb") as fh:
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    fh.write(b)
            return dest
        except Exception as e:  # noqa: BLE001
            print(f"Falha ao baixar {url} ({e}); tentativa {t + 1}", file=sys.stderr)
            time.sleep(10 * (t + 1))
    raise SystemExit("Não foi possível baixar " + url)


def rows_from_zip(path):
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            with z.open(name) as fh:
                text = io.TextIOWrapper(fh, encoding="latin-1", newline="")
                for row in csv.reader(text, delimiter=";", quotechar='"'):
                    yield row


class Source:
    """Arquivos de um mês: pasta local (se informada) ou download um por vez (baixa, lê e apaga)."""

    def __init__(self, pasta, base, mes):
        self.pasta, self.base, self.mes = (Path(pasta).expanduser() if pasta else None), base, mes
        self.tmp = Path(tempfile.mkdtemp(prefix="m14rf_"))

    def files(self, prefix, n=10):
        if self.pasta:
            for f in sorted(self.pasta.glob(prefix + "*.zip")):
                yield f
            return
        names = [prefix + ".zip"] if n == 1 else [f"{prefix}{i}.zip" for i in range(n)]
        for nm in names:
            dest = self.tmp / nm
            print("Baixando", nm, "…", file=sys.stderr)
            download(self.base + self.mes + "/" + nm, dest)
            try:
                yield dest
            finally:
                dest.unlink(missing_ok=True)


def write_json(path, obj):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))


def main():
    ap = argparse.ArgumentParser(description="Gera a base de CNPJ por município para o M14 CRM.")
    ap.add_argument("--uf", nargs="+", default=["RJ"])
    ap.add_argument("--grupo", default="alimentacao", choices=list(GRUPOS))
    ap.add_argument("--mes", default="", help="AAAA-MM (padrão: o mais recente publicado)")
    ap.add_argument("--pasta", default="", help="Pasta com os zips já baixados (pula o download)")
    ap.add_argument("--saida", default="data/receita")
    a = ap.parse_args()

    ufs = {u.upper() for u in a.uf}
    cnaes = set(GRUPOS[a.grupo])
    mes, base = a.mes, ""
    if not a.pasta:
        base, months = list_months()
        if not months:
            raise SystemExit("Nenhum mês publicado encontrado.")
        mes = mes or months[-1]
        print("Mês da base:", mes, "· fonte:", base, file=sys.stderr)
    src = Source(a.pasta, base, mes)

    muni = {}
    for f in src.files("Municipios", 1):
        for r in rows_from_zip(f):
            if len(r) >= 2:
                muni[r[0]] = r[1].strip()

    found = {}
    for f in src.files("Estabelecimentos"):
        n0 = len(found)
        for r in rows_from_zip(f):
            if len(r) < 23 or r[19] not in ufs or r[5] != "02":
                continue
            if r[11] not in cnaes:   # só atividade principal (a secundária multiplicava a base sem ajudar a achar)
                continue
            cnpj = (r[0] + r[1] + r[2]).upper()
            tel = re.sub(r"\D", "", r[21] + r[22])
            found[cnpj] = {
                "_b": r[0], "uf": r[19], "mun": muni.get(r[20], r[20]),
                "fantasia": norm(r[4]), "logradouro": norm(r[13] + " " + r[14]), "numero": norm(r[15]),
                "bairro": norm(r[17]), "cep": re.sub(r"\D", "", r[18]), "cnae": r[11],
                "tel": tel if len(tel) >= 10 else "",
            }
        print(f"{f.name}: +{len(found) - n0} (total {len(found)})", file=sys.stderr)

    basicos = {v["_b"] for v in found.values()}
    emp = {}
    for f in src.files("Empresas"):
        for r in rows_from_zip(f):
            if len(r) >= 3 and r[0] in basicos:
                emp[r[0]] = (r[1], r[2])

    print(f"::notice title=Estabelecimentos::{len(found)} ativos com CNAE principal do grupo")
    by_mun = {}
    for cnpj, v in found.items():
        razao, nat = emp.get(v["_b"], ("", ""))
        indiv = nat in INDIVIDUAL
        razao = "" if indiv else re.sub(r"\b\d{11}\b", "", norm(razao)).strip()
        tel = "" if indiv else v["tel"]
        if not v["fantasia"] and not razao:
            continue  # sem nome nenhum (empresário individual sem nome fantasia): não há como casar com o mapa
        row = [cnpj, v["fantasia"], razao, v["logradouro"], v["numero"], v["bairro"], v["cep"], v["cnae"], tel]
        by_mun.setdefault((v["uf"], v["mun"]), []).append(row)

    out = Path(a.saida)
    index = {"v": 1, "mes": mes, "grupo": a.grupo, "gerado_em": time.strftime("%Y-%m-%d"), "cols": COLS, "municipios": []}
    total = 0
    for (uf, mun), rows in sorted(by_mun.items()):
        rows.sort(key=lambda x: (x[5], x[3], x[0]))
        d = out / uf
        d.mkdir(parents=True, exist_ok=True)
        entry = {"uf": uf, "municipio": mun, "n": len(rows)}
        if len(rows) <= SPLIT_ABOVE:
            fn = slug(mun) + ".json"
            write_json(d / fn, {"v": 1, "mes": mes, "uf": uf, "municipio": mun, "cols": COLS, "rows": rows})
            entry["arquivo"] = uf + "/" + fn
        else:  # cidade grande: um arquivo por bairro (o app baixa só o bairro do lead)
            sub = d / slug(mun)
            sub.mkdir(parents=True, exist_ok=True)
            groups = {}
            for row in rows:
                groups.setdefault(row[5] or "SEM BAIRRO", []).append(row)
            entry["bairros"] = []
            for b, brows in sorted(groups.items()):
                fn = (slug(b) or "sem-bairro") + ".json"
                write_json(sub / fn, {"v": 1, "mes": mes, "uf": uf, "municipio": mun, "bairro": b, "cols": COLS, "rows": brows})
                entry["bairros"].append({"bairro": b, "arquivo": uf + "/" + slug(mun) + "/" + fn, "n": len(brows)})
        index["municipios"].append(entry)
        total += len(rows)
    with open(out / "index.json", "w", encoding="utf-8") as fh:
        json.dump(index, fh, ensure_ascii=False, separators=(",", ":"))
    size = sum(p.stat().st_size for p in out.rglob("*.json"))
    print(f"::notice title=Base da Receita::{total} estabelecimentos ativos em {len(by_mun)} municípios ({', '.join(sorted(ufs))}), mês {mes}, {size // 1024} KB")
    for m in sorted(index["municipios"], key=lambda x: -x["n"])[:5]:
        print(f"::notice title=Município::{m['municipio']}/{m['uf']}: {m['n']} estabelecimentos")


if __name__ == "__main__":
    main()
