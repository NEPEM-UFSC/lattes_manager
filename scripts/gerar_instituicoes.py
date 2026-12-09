"""Gera ui/data/instituicoes.json: instituições de ensino e pesquisa do Brasil para a tela de
cadastro (campo Instituição).

Fontes (baixe e passe os caminhos):
  - Censo da Educação Superior (INEP), arquivo MICRODADOS_ED_SUP_IES_<ano>.CSV, que está em
    https://download.inep.gov.br/microdados/microdados_censo_da_educacao_superior_<ano>.zip
    (todas as instituições de ensino superior: universidades, centros universitários,
    faculdades, institutos federais e CEFETs).
  - ROR (Research Organization Registry), arquivo v*-ror-data.json do dump mais recente em
    https://zenodo.org/communities/ror-data (licença CC0). Traz os institutos de pesquisa,
    órgãos públicos, hospitais, fundações etc., que não estão no censo.

Uso:
  python scripts/gerar_instituicoes.py --censo MICRODADOS_ED_SUP_IES_2023.CSV \
      --ror v2.16-2026-11-19-ror-data.json --out ui/data/instituicoes.json

As instituições do censo que também estão no ROR são unidas (pelo nome ou pela sigla no mesmo
estado) e ganham o identificador do ROR. Formato da saída:
  {"fontes": {...}, "tipos": {código: rótulo},
   "lista": [[nome, sigla, uf, cidade, tipo, id, outros nomes (só para a busca)], ...]}
O id é "emec:<código>" ou "ror:<código>" (o do ROR tem preferência quando há os dois).
"""

import argparse
import csv
import json
import re
import unicodedata
from collections import defaultdict

TIPOS = {
    "U": "Universidade",
    "CU": "Centro universitário",
    "F": "Faculdade",
    "IF": "Instituto federal",
    "CEFET": "CEFET",
    "E": "Ensino",
    "P": "Instituto de pesquisa",
    "G": "Órgão público",
    "S": "Saúde / hospital",
    "O": "Organização sem fins lucrativos",
    "A": "Agência de fomento",
    "M": "Museu / arquivo",
    "C": "Empresa",
    "X": "Outra",
}
ORG_ACAD = {"1": "U", "2": "CU", "3": "F", "4": "IF", "5": "CEFET"}
# prioridade do tipo do ROR quando a organização tem vários
ROR_TIPOS = [
    ("education", "E"),
    ("facility", "P"),
    ("government", "G"),
    ("healthcare", "S"),
    ("nonprofit", "O"),
    ("funder", "A"),
    ("archive", "M"),
    ("company", "C"),
    ("other", "X"),
]

MINUSCULAS = {"de", "da", "do", "das", "dos", "e", "em", "para", "a", "o", "as", "os", "na",
              "no", "nas", "nos", "à", "ao", "aos", "às", "com", "sob", "por", "pelo", "pela"}
STOP = MINUSCULAS | {"-", "–"}


def fold(s):
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return s.lower().strip()


def chave(nome):
    """Nome normalizado para comparar fontes: sem acentos, pontuação e conectivos."""
    t = re.sub(r"[^a-z0-9 ]+", " ", fold(nome)).split()
    return " ".join(w for w in t if w not in STOP)


def titulo(nome, sigla=""):
    """Converte NOME EM CAIXA ALTA para Nome em Caixa de Título (conectivos em minúsculas;
    siglas e palavras sem vogais ficam em maiúsculas)."""
    siglas = {fold(sigla)} if sigla else set()
    out = []
    for i, w in enumerate(nome.split()):
        lw = w.lower()
        fw = fold(w)
        if i > 0 and lw in MINUSCULAS:
            out.append(lw)
        elif fw in siglas or (len(w) > 1 and not re.search(r"[aeiouyáéíóúâêôãõà]", lw)) \
                or re.fullmatch(r"[IVXL]+", w):
            out.append(w.upper())
        elif "-" in w:
            out.append("-".join(p[:1].upper() + p[1:].lower() for p in w.split("-")))
        else:
            out.append(w[:1].upper() + w[1:].lower())
    return " ".join(out)


def outros_nomes(nomes, nome, sigla):
    """Outros nomes e siglas (só para a busca), sem repetir o nome e a sigla exibidos."""
    vistos = {fold(nome), fold(sigla)}
    out = []
    for n in nomes:
        if fold(n) not in vistos:
            vistos.add(fold(n))
            out.append(n)
    return " | ".join(out)


def ler_censo(caminho):
    for enc in ("latin1", "utf-8-sig"):
        try:
            with open(caminho, encoding=enc, newline="") as f:
                linhas = list(csv.DictReader(f, delimiter=";"))
            break
        except UnicodeDecodeError:
            continue
    out = []
    for r in linhas:
        sigla = (r.get("SG_IES") or "").strip()
        nome = titulo(re.sub(r"\s+", " ", r["NO_IES"]).strip(), sigla)
        out.append({
            "nome": nome,
            "sigla": sigla,
            "uf": (r.get("SG_UF_IES") or "").strip(),
            "cidade": (r.get("NO_MUNICIPIO_IES") or "").strip(),
            "tipo": ORG_ACAD.get((r.get("TP_ORGANIZACAO_ACADEMICA") or "").strip(), "F"),
            "id": "emec:" + r["CO_IES"].strip(),
            "ano": r.get("NU_ANO_CENSO", ""),
        })
    return out


def ler_ror(caminho):
    with open(caminho, encoding="utf-8") as f:
        dados = json.load(f)
    out = []
    for o in dados:
        if o.get("status") != "active":
            continue
        loc = next((l["geonames_details"] for l in o.get("locations", [])
                    if l["geonames_details"].get("country_code") == "BR"), None)
        if loc is None:
            continue
        nomes = o.get("names", [])
        pt = [n["value"] for n in nomes if n.get("lang") == "pt" and "acronym" not in n["types"]]
        disp = [n["value"] for n in nomes if "ror_display" in n["types"]]
        siglas = [n["value"] for n in nomes if "acronym" in n["types"]]
        tipos = set(o.get("types", []))
        tipo = next((c for t, c in ROR_TIPOS if t in tipos), "X")
        out.append({
            "nome": (pt or disp or [nomes[0]["value"]])[0],
            "sigla": siglas[0] if siglas else "",
            "uf": loc.get("country_subdivision_code") or "",
            "cidade": loc.get("name") or "",
            "tipo": tipo,
            "id": "ror:" + o["id"].rsplit("/", 1)[-1],
            "chaves": {chave(n["value"]) for n in nomes if "acronym" not in n["types"]},
            "outros": [n["value"] for n in nomes],
            "siglas": {fold(s) for s in siglas},
        })
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--censo", required=True)
    ap.add_argument("--ror", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    censo = ler_censo(a.censo)
    ror = ler_ror(a.ror)

    por_chave = defaultdict(list)
    por_sigla_uf = defaultdict(list)
    for r in ror:
        for k in r["chaves"]:
            por_chave[k].append(r)
        for s in r["siglas"]:
            por_sigla_uf[(s, r["uf"])].append(r)

    usados = set()
    lista = []
    n_unidos = 0
    for c in censo:
        m = por_chave.get(chave(c["nome"]), [])
        if len(m) != 1 and c["sigla"]:
            cand = por_sigla_uf.get((fold(c["sigla"]), c["uf"]), [])
            # sigla igual no mesmo estado só vale se for também instituição de ensino
            cand = [r for r in cand if r["tipo"] == "E"]
            m = cand if len(cand) == 1 else m
        rid = None
        if len(m) == 1 and m[0]["id"] not in usados:
            rid = m[0]["id"]
            usados.add(rid)
            n_unidos += 1
        outros = m[0]["outros"] if rid else []
        lista.append([c["nome"], c["sigla"], c["uf"], c["cidade"], c["tipo"], rid or c["id"],
                      outros_nomes(outros, c["nome"], c["sigla"])])
    for r in ror:
        if r["id"] in usados:
            continue
        lista.append([r["nome"], r["sigla"], r["uf"], r["cidade"], r["tipo"], r["id"],
                      outros_nomes(r["outros"], r["nome"], r["sigla"])])

    lista.sort(key=lambda x: fold(x[0]))
    ano = censo[0]["ano"] if censo else ""
    saida = {
        "fontes": {
            "censo": f"Censo da Educação Superior {ano} (INEP)",
            "ror": "Research Organization Registry (ROR), CC0",
        },
        "tipos": TIPOS,
        "lista": lista,
    }
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(saida, f, ensure_ascii=False, separators=(",", ":"))
    print(f"censo: {len(censo)}  ror (Brasil, ativas): {len(ror)}  unidas: {n_unidos}  "
          f"total: {len(lista)}")


if __name__ == "__main__":
    main()
