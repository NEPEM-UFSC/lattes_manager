"""Gera supabase/preencher_instituicao_por_email.sql, que sugere a instituição dos usuários já
cadastrados a partir do domínio do e-mail (ex.: fulano@grad.ufsc.br -> UFSC).

Os domínios vêm do ROR (campos "domains" e o site em "links"); nome, sigla e id vêm de
ui/data/instituicoes.json, para ficarem iguais aos que o app grava. Instituições que só estão
no censo do INEP (sem site no arquivo) não entram.

Uso:
  python scripts/gerar_sql_dominios.py --ror v2.16-2026-11-19-ror-data.json \
      --inst ui/data/instituicoes.json --out supabase/preencher_instituicao_por_email.sql
"""

import argparse
import json
import re
from collections import defaultdict
from urllib.parse import urlparse

# Prefixos de site que não fazem parte do domínio do e-mail.
PREFIXOS = ("www.", "portal.", "site.", "sites.", "home.", "web.", "novo.", "inicio.",
            "en.", "pt.", "es.", "english.", "ingles.")
# Hospedagens genéricas: o domínio não identifica a instituição.
GENERICOS = {
    "gov.br", "edu.br", "org.br", "com.br", "br", "google.com", "sites.google.com", "facebook.com",
    "instagram.com", "wixsite.com", "blogspot.com", "wordpress.com", "github.io", "linkedin.com",
    "youtube.com", "twitter.com", "x.com", "weebly.com", "webnode.com.br", "yolasite.com",
}


def host(valor):
    v = valor.strip().lower()
    if "//" not in v:
        v = "http://" + v
    h = urlparse(v).hostname or ""
    mudou = True
    while mudou:
        mudou = False
        primeiro = h.split(".", 1)[0]
        if h.count(".") >= 2 and (h.startswith(PREFIXOS) or re.fullmatch(r"www\d+", primeiro)):
            h, mudou = h.split(".", 1)[1], True
    return h


def sql_txt(s):
    return "'" + s.replace("'", "''") + "'"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ror", required=True)
    ap.add_argument("--inst", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    lista = json.load(open(a.inst, encoding="utf-8"))["lista"]
    por_id = {r[5]: r for r in lista}

    dom_ids = defaultdict(set)
    pais = defaultdict(set)  # id -> ids das instituições-mãe (relação "parent" do ROR)
    ensino = set()  # ids de tipo "education" no ROR
    for o in json.load(open(a.ror, encoding="utf-8")):
        iid = "ror:" + o["id"].rsplit("/", 1)[-1]
        if iid not in por_id:
            continue
        if "education" in (o.get("types") or []):
            ensino.add(iid)
        for rel in o.get("relationships") or []:
            if rel.get("type") == "parent":
                pais[iid].add("ror:" + rel["id"].rsplit("/", 1)[-1])
        hs = {host(d) for d in o.get("domains") or []}
        hs |= {host(l["value"]) for l in o.get("links") or [] if l.get("type") == "website"}
        for h in hs:
            if h and "." in h and h not in GENERICOS:
                dom_ids[h].add(iid)

    def ancestrais(i, vistos=None):
        vistos = set() if vistos is None else vistos
        for p in pais.get(i, ()):
            if p not in vistos:
                vistos.add(p)
                ancestrais(p, vistos)
        return vistos

    # Domínio de uma só instituição: dela. Domínio dividido entre uma instituição e as suas
    # unidades (embrapa.br, fiocruz.br...): da instituição-mãe, que é a que contém todas as outras;
    # senão, da única instituição de ensino entre elas.
    # Fora isso (ex.: hospitais diferentes no mesmo domínio), o domínio não decide e fica de fora.
    dominios, ambiguos = {}, []
    for d, ids in dom_ids.items():
        if len(ids) == 1:
            dominios[d] = next(iter(ids))
            continue
        raiz = [i for i in ids if all(i == j or i in ancestrais(j) for j in ids)]
        edu = [i for i in ids if i in ensino]
        if len(raiz) == 1:
            dominios[d] = raiz[0]
        elif len(edu) == 1:
            # Centros e laboratórios hospedados numa universidade (usp.br, ufrgs.br) sem a
            # relação de unidade no ROR: o domínio é da universidade.
            dominios[d] = edu[0]
        else:
            ambiguos.append(d)
    ambiguos.sort()

    linhas = []
    for d in sorted(dominios):
        r = por_id[dominios[d]]
        linhas.append(f"  ({sql_txt(d)}, {sql_txt(r[0])}, {sql_txt(r[1])}, {sql_txt(r[5])})")
    valores = ",\n".join(linhas)

    sql = f"""-- Preenche a instituição dos usuários já cadastrados a partir do domínio do e-mail.
-- Gerado por scripts/gerar_sql_dominios.py ({len(dominios)} domínios do ROR; {len(ambiguos)} ambíguos ignorados).
--
-- Este arquivo NÃO altera a tabela usuarios. Ele cria, num schema "interno" (que a API do
-- Supabase não expõe), a tabela de domínios e uma view com o que seria preenchido, e termina
-- mostrando essa prévia. Para gravar, rode depois a consulta curta do fim deste arquivo.
-- Pode rodar de novo (a lista de domínios é recriada).
--
-- Casa pelo sufixo do domínio, ficando com o mais longo: fulano@grad.ufsc.br casa com ufsc.br.
-- E-mails pessoais (gmail, hotmail...) não casam com nada. Só entra quem está sem instituição.
-- A categoria não dá para deduzir do e-mail: continua sendo pedida pelo app.

create schema if not exists interno;
revoke all on schema interno from public, anon, authenticated;

create table if not exists interno.dominios_instituicao (
  dominio text primary key,
  nome    text not null,
  sigla   text,
  id      text not null
);
delete from interno.dominios_instituicao;
insert into interno.dominios_instituicao (dominio, nome, sigla, id) values
{valores};

create or replace view interno.instituicao_por_email as
select distinct on (u.id_instalacao)
       u.id_instalacao, u.email, d.dominio, d.nome, nullif(d.sigla, '') as sigla, d.id
from public.usuarios u
join interno.dominios_instituicao d
  on lower(split_part(u.email, '@', 2)) = d.dominio
  or lower(split_part(u.email, '@', 2)) like '%.' || d.dominio
where coalesce(u.instituicao, '') = ''
order by u.id_instalacao, length(d.dominio) desc;

-- Prévia: quem seria preenchido, e com qual instituição.
select email, sigla, nome, dominio from interno.instituicao_por_email order by sigla, email;

-- ===== Depois de conferir a prévia, rode numa query nova: =====
--
-- update public.usuarios u
--    set instituicao = c.nome, instituicao_sigla = c.sigla, instituicao_id = c.id
--   from interno.instituicao_por_email c
--  where u.id_instalacao = c.id_instalacao;
--
-- E, para ver quem ficou sem instituição, por domínio:
--
-- select lower(split_part(email, '@', 2)) as dominio, count(*) as usuarios
-- from public.usuarios where coalesce(instituicao, '') = ''
-- group by 1 order by 2 desc;
"""
    open(a.out, "w", encoding="utf-8", newline="\n").write(sql)
    print(f"{len(dominios)} domínios, {len(ambiguos)} ambíguos -> {a.out}")
    for d in ambiguos[:15]:
        print("  ambíguo:", d, sorted(por_id[i][1] or por_id[i][0] for i in dom_ids[d]))


if __name__ == "__main__":
    main()
