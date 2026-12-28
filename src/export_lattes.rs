//! Exporta registros do app para um XML que o "Importar" da Plataforma Lattes aceita.
//!
//! O Importar do Lattes não substitui o currículo: ele lista os itens do arquivo, a pessoa
//! marca os que quer incluir e os que já existem (mesmo título) ficam bloqueados. Ele só lê
//! produções, orientações, eventos e bancas; o resto do XML é ignorado. O arquivo é validado
//! pelo DTD de 2004 (LMPLCurriculo.DTD) e recusado inteiro por qualquer violação, por isso
//! aqui só saem elementos e atributos declarados lá, na ordem do DTD.

use std::collections::HashSet;
use std::path::Path;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::arte;
use crate::db::fold;
use crate::db::models::RecordDto;
use crate::db::queries;

/// Categorias do app que têm correspondência no Importar do Lattes.
pub const CATEGORIAS: &[&str] = &["producoes", "patentes", "orientacoes", "bancas", "eventos"];

/// Filtros da exportação.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Filtro {
    #[serde(default)]
    pub categorias: Vec<String>,
    #[serde(default)]
    pub ano_de: Option<i64>,
    #[serde(default)]
    pub ano_ate: Option<i64>,
    /// Só registros criados ou alterados a partir desta data (AAAA-MM-DD).
    #[serde(default)]
    pub desde: Option<String>,
    /// Só o que não está no XML do Lattes (conferência banco × XML).
    #[serde(default)]
    pub so_ausentes: bool,
    /// XML do Lattes usado na conferência e na numeração; vazio = o da pasta do currículo.
    #[serde(default)]
    pub xml_path: Option<String>,
}

/// Um registro que pode ir para o XML.
#[derive(Debug, Clone, Serialize)]
pub struct Candidato {
    pub category: String,
    pub id: i64,
    pub tipo: String,
    pub ano: Option<i64>,
    pub titulo: String,
    /// Onde o item aparece no Importar do Lattes ("Artigos completos publicados", "Bancas"…).
    pub destino: Option<String>,
    /// Alterado em (coluna `log`).
    pub alterado: Option<String>,
    /// Por que o item não pode ser exportado, ou o que conferir depois de importar.
    pub aviso: Option<String>,
}

/// Quem é o dono do currículo (vai como autor, participante da banca ou do evento).
#[derive(Debug, Clone, Default)]
pub struct Pessoa {
    pub nome: String,
    pub citacao: String,
    pub lattes_id: String,
    /// Obrigatórios no DADOS-GERAIS pelo DTD; copiados do XML do próprio currículo.
    pub nacionalidade: String,
    pub sexo: String,
    pub permissao: String,
}

// ---------------------------------------------------------------- destino de cada registro

/// Lugar do item no XML: contêineres a partir de CURRICULO-VITAE e o elemento do item.
/// `ORDEM` dá a ordem do documento (o DTD exige as sequências nessa ordem).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Lugar {
    TrabalhoEvento,
    Artigo,
    Livro,
    Capitulo,
    Texto,
    OutraBibliografica,
    ArtigoAceito,
    Software,
    TrabalhoTecnico,
    Apresentacao,
    Curso,
    MaterialDidatico,
    OrganizacaoEvento,
    RadioTv,
    MidiaSocial,
    OutraTecnica,
    OutraArtistica,
    ArtesCenicas,
    ArtesVisuais,
    Musica,
    OrientMestrado,
    OrientDoutorado,
    OrientPosDoc,
    OrientOutras,
    BancaMestrado,
    BancaDoutorado,
    BancaQualificacao,
    BancaEspecializacao,
    BancaGraduacao,
    BancaOutras,
    JulgadoraConcurso,
    JulgadoraOutras,
    EventoCongresso,
    EventoSeminario,
    EventoSimposio,
    EventoOficina,
    EventoEncontro,
    EventoOutros,
    AndamentoMestrado,
    AndamentoDoutorado,
    AndamentoPosDoc,
    AndamentoEspecializacao,
    AndamentoGraduacao,
    AndamentoIc,
    AndamentoOutras,
}

impl Lugar {
    fn caminho(self) -> &'static [&'static str] {
        use Lugar::*;
        const PB: &str = "PRODUCAO-BIBLIOGRAFICA";
        const PT: &str = "PRODUCAO-TECNICA";
        const DC: &str = "DADOS-COMPLEMENTARES";
        match self {
            TrabalhoEvento => &[PB, "TRABALHOS-EM-EVENTOS"],
            Artigo => &[PB, "ARTIGOS-PUBLICADOS"],
            Livro => &[PB, "LIVROS-E-CAPITULOS", "LIVROS-PUBLICADOS-OU-ORGANIZADOS"],
            Capitulo => &[PB, "LIVROS-E-CAPITULOS", "CAPITULOS-DE-LIVROS-PUBLICADOS"],
            Texto => &[PB, "TEXTOS-EM-JORNAIS-OU-REVISTAS"],
            OutraBibliografica => &[PB, "DEMAIS-TIPOS-DE-PRODUCAO-BIBLIOGRAFICA"],
            ArtigoAceito => &[PB, "ARTIGOS-ACEITOS-PARA-PUBLICACAO"],
            Software | TrabalhoTecnico => &[PT],
            Apresentacao | Curso | MaterialDidatico | OrganizacaoEvento | RadioTv | MidiaSocial
            | OutraTecnica => &[PT, "DEMAIS-TIPOS-DE-PRODUCAO-TECNICA"],
            OutraArtistica | ArtesCenicas | ArtesVisuais | Musica => {
                &["OUTRA-PRODUCAO", "PRODUCAO-ARTISTICA-CULTURAL"]
            }
            OrientMestrado | OrientDoutorado | OrientPosDoc | OrientOutras => {
                &["OUTRA-PRODUCAO", "ORIENTACOES-CONCLUIDAS"]
            }
            BancaMestrado | BancaDoutorado | BancaQualificacao | BancaEspecializacao
            | BancaGraduacao | BancaOutras => &[DC, "PARTICIPACAO-EM-BANCA-TRABALHOS-CONCLUSAO"],
            JulgadoraConcurso | JulgadoraOutras => &[DC, "PARTICIPACAO-EM-BANCA-JULGADORA"],
            EventoCongresso | EventoSeminario | EventoSimposio | EventoOficina | EventoEncontro
            | EventoOutros => &[DC, "PARTICIPACAO-EM-EVENTOS-CONGRESSOS"],
            AndamentoMestrado
            | AndamentoDoutorado
            | AndamentoPosDoc
            | AndamentoEspecializacao
            | AndamentoGraduacao
            | AndamentoIc
            | AndamentoOutras => &[DC, "ORIENTACOES-EM-ANDAMENTO"],
        }
    }

    /// Nome do módulo no passo 2 do Importar do Lattes.
    fn modulo(self) -> &'static str {
        use Lugar::*;
        match self {
            TrabalhoEvento => "Trabalhos publicados em anais de eventos",
            Artigo => "Artigos completos publicados",
            Livro | Capitulo => "Livros e capítulos",
            Texto => "Texto em jornal ou revista",
            OutraBibliografica => "Outras produções bibliográficas",
            ArtigoAceito => "Artigos aceitos para publicação",
            Software => "Softwares",
            TrabalhoTecnico => "Trabalhos técnicos",
            Apresentacao => "Apresentação de Trabalho",
            Curso | MaterialDidatico | OrganizacaoEvento | RadioTv | MidiaSocial | OutraTecnica => {
                "Outras produções técnicas"
            }
            OutraArtistica | ArtesCenicas | ArtesVisuais | Musica => "Produção artística/cultural",
            OrientMestrado
            | OrientDoutorado
            | OrientPosDoc
            | OrientOutras
            | AndamentoMestrado
            | AndamentoDoutorado
            | AndamentoPosDoc
            | AndamentoEspecializacao
            | AndamentoGraduacao
            | AndamentoIc
            | AndamentoOutras => "Orientações e Supervisões",
            BancaMestrado | BancaDoutorado | BancaQualificacao | BancaEspecializacao
            | BancaGraduacao | BancaOutras | JulgadoraConcurso | JulgadoraOutras => "Bancas",
            EventoCongresso | EventoSeminario | EventoSimposio | EventoOficina | EventoEncontro
            | EventoOutros => "Eventos",
        }
    }
}

fn tem(t: &str, ks: &[&str]) -> bool {
    ks.iter().any(|k| t.contains(k))
}

/// Para onde vai o registro no XML; None = o Importar do Lattes não tem esse tipo.
fn lugar(cat: &str, r: &RecordDto) -> Option<Lugar> {
    use Lugar::*;
    let t = fold(r.tipo.as_deref().unwrap_or(""));
    match cat {
        "producoes" => Some(if let Some(a) = arte::do_tipo(&t) {
            match a.elemento {
                "ARTES-CENICAS" => ArtesCenicas,
                "ARTES-VISUAIS" => ArtesVisuais,
                "MUSICA" => Musica,
                _ => OutraArtistica,
            }
        } else if tem(&t, &["artigos aceitos", "artigo aceito"]) {
            ArtigoAceito
        } else if t.starts_with("artigo") {
            Artigo
        } else if tem(
            &t,
            &[
                "resumo",
                "trabalhos completos",
                "trabalho completo",
                "anais",
            ],
        ) {
            TrabalhoEvento
        } else if t.starts_with("capitulo") {
            Capitulo
        } else if t.starts_with("livro") {
            Livro
        } else if tem(&t, &["jornais", "jornal", "revista"]) {
            Texto
        } else if tem(&t, &["palestra", "apresentacao"]) {
            Apresentacao
        } else if t.starts_with("trabalhos tecnicos") || t.starts_with("trabalho tecnico") {
            TrabalhoTecnico
        } else if t.starts_with("curso") {
            Curso
        } else if t.contains("material didatico") {
            MaterialDidatico
        } else if tem(&t, &["radio", "tv"]) {
            RadioTv
        } else if tem(&t, &["midia", "blog", "site"]) {
            MidiaSocial
        } else if t.contains("outras producoes bibliograficas") {
            OutraBibliografica
        } else if t.contains("outras producoes tecnicas") {
            OutraTecnica
        } else {
            return None;
        }),
        "patentes" => (t.contains("programa") || t.contains("software")).then_some(Software),
        "orientacoes" => {
            let andamento = fold(r.situacao.as_deref().unwrap_or("")).contains("andamento");
            let nivel = if tem(&t, &["mestrado", "dissertacao"]) {
                0
            } else if tem(&t, &["pos-doutorado", "pos doutorado", "pos-doc"]) {
                2
            } else if tem(&t, &["doutorado", "tese"]) {
                1
            } else if tem(&t, &["especializacao", "aperfeicoamento"]) {
                3
            } else if tem(&t, &["conclusao de curso", "tcc", "graduacao"]) {
                4
            } else if tem(&t, &["iniciacao"]) {
                5
            } else {
                6
            };
            Some(match (andamento, nivel) {
                (false, 0) => OrientMestrado,
                (false, 1) => OrientDoutorado,
                (false, 2) => OrientPosDoc,
                (false, _) => OrientOutras,
                (true, 0) => AndamentoMestrado,
                (true, 1) => AndamentoDoutorado,
                (true, 2) => AndamentoPosDoc,
                (true, 3) => AndamentoEspecializacao,
                (true, 4) => AndamentoGraduacao,
                (true, 5) => AndamentoIc,
                (true, _) => AndamentoOutras,
            })
        }
        "bancas" => Some(if t.contains("qualifica") {
            BancaQualificacao
        } else if t.contains("concurso") {
            JulgadoraConcurso
        } else if tem(
            &t,
            &[
                "julgadora",
                "livre-docencia",
                "livre docencia",
                "professor titular",
            ],
        ) {
            JulgadoraOutras
        } else if t.contains("doutorado") {
            BancaDoutorado
        } else if t.contains("mestrado") {
            BancaMestrado
        } else if tem(&t, &["especializacao", "aperfeicoamento"]) {
            BancaEspecializacao
        } else if tem(&t, &["graduacao", "tcc", "conclusao de curso"]) {
            BancaGraduacao
        } else {
            BancaOutras
        }),
        "eventos" => {
            if t.contains("organiza") {
                return Some(OrganizacaoEvento);
            }
            if !t.contains("particip") {
                return None;
            }
            let nome = titulo_de(r);
            let n = fold(evento_e_trabalho(&nome).0);
            Some(if n.contains("congresso") {
                EventoCongresso
            } else if n.contains("seminario") {
                EventoSeminario
            } else if n.contains("simposio") {
                EventoSimposio
            } else if tem(&n, &["oficina", "workshop"]) {
                EventoOficina
            } else if tem(&n, &["encontro", "reuniao"]) {
                EventoEncontro
            } else {
                EventoOutros
            })
        }
        _ => None,
    }
}

/// "Congresso X — Trabalho" → ("Congresso X", "Trabalho"); sem trabalho, o segundo vem vazio.
fn evento_e_trabalho(t: &str) -> (&str, &str) {
    t.split_once(crate::migration::lattes_xml::SEP)
        .unwrap_or((t, ""))
}

fn titulo_de(r: &RecordDto) -> String {
    r.titulo
        .as_deref()
        .or(r.descricao.as_deref())
        .unwrap_or("")
        .trim()
        .to_string()
}

// ---------------------------------------------------------------- filtros

/// Registros das categorias pedidas que passam nos filtros, com o destino no Lattes.
pub fn listar(conn: &Connection, root: &Path, f: &Filtro) -> Result<Vec<Candidato>, String> {
    let cats: Vec<&str> = CATEGORIAS
        .iter()
        .copied()
        .filter(|c| f.categorias.is_empty() || f.categorias.iter().any(|x| x == c))
        .collect();
    let ausentes: Option<HashSet<(String, i64)>> = if f.so_ausentes {
        let xml = crate::commands::resolve_xml_path(root, f.xml_path.as_deref());
        if !xml.is_file() {
            return Err(
                "Para exportar só o que falta no Lattes, escolha o XML (ou .zip) mais recente baixado da Plataforma Lattes."
                    .into(),
            );
        }
        let cc = crate::diff::cross_check_db_vs_xml(conn, &xml)?;
        Some(
            cc.items
                .into_iter()
                .filter(|i| i.status == "only_db")
                .filter_map(|i| i.db_id.map(|id| (i.category, id)))
                .collect(),
        )
    } else {
        None
    };
    let desde = f.desde.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let mut out = Vec::new();
    for cat in cats {
        for r in queries::get_records(conn, cat, None, None, None).map_err(|e| e.to_string())? {
            if f.ano_de.is_some_and(|a| r.ano.is_none_or(|x| x < a))
                || f.ano_ate.is_some_and(|a| r.ano.is_none_or(|x| x > a))
            {
                continue;
            }
            if desde.is_some_and(|d| r.log.as_deref().is_none_or(|l| l < d)) {
                continue;
            }
            if ausentes
                .as_ref()
                .is_some_and(|s| !s.contains(&(cat.to_string(), r.id)))
            {
                continue;
            }
            let destino = lugar(cat, &r);
            let titulo = titulo_de(&r);
            let aviso = match destino {
                None => Some("O Importar do Lattes não recebe este tipo: cadastre direto no Lattes.".into()),
                Some(_) if titulo.is_empty() => Some("Sem título: o Lattes não teria como conferir duplicatas.".into()),
                Some(_) if r.tipo.as_deref().is_some_and(|t| fold(t) == fold(arte::TIPO_ANTIGO)) => {
                    Some("Vai como \"Outra produção artística/cultural\". Se for artes cênicas, artes visuais ou música, troque o tipo do registro antes de exportar.".into())
                }
                Some(Lugar::TrabalhoTecnico) => {
                    Some("Vai com a natureza \"Outra\": ajuste no Lattes (assessoria, consultoria, elaboração de projeto…) depois de importar.".into())
                }
                Some(l) if matches!(l.modulo(), "Eventos") => {
                    Some("Confira o tipo de evento e a forma de participação no Lattes depois de importar.".into())
                }
                Some(l) if l.modulo() == "Orientações e Supervisões" || l.modulo() == "Bancas" => {
                    Some("Instituição e curso ficam em branco: complete no Lattes depois de importar.".into())
                }
                _ => None,
            };
            out.push(Candidato {
                category: cat.to_string(),
                id: r.id,
                tipo: r.tipo.clone().unwrap_or_default(),
                ano: r.ano,
                titulo,
                destino: destino.map(|l| l.modulo().to_string()),
                alterado: r.log.clone(),
                aviso,
            });
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------- escrita do XML

/// Valor de atributo XML: sem quebras nem caracteres de controle, com os escapes.
fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    let mut espaco = false;
    for c in s.trim().chars() {
        let c = if c.is_control() { ' ' } else { c };
        if c == ' ' {
            if !espaco {
                o.push(' ');
            }
            espaco = true;
            continue;
        }
        espaco = false;
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            _ => o.push(c),
        }
    }
    o
}

/// `<NOME A="v" B="v"/>` com os atributos na ordem dada.
fn vazio(nome: &str, attrs: &[(&str, &str)]) -> String {
    let mut s = format!("<{nome}");
    for (k, v) in attrs {
        s.push_str(&format!(" {k}=\"{}\"", esc(v)));
    }
    s.push_str("/>");
    s
}

/// "Maria Clara de Souza" → "SOUZA, M. C."
fn citacao_de(nome: &str) -> String {
    const PART: &[&str] = &["de", "da", "do", "das", "dos", "e", "del", "van", "von"];
    let ws: Vec<&str> = nome.split_whitespace().collect();
    let Some((ult, resto)) = ws.split_last() else {
        return String::new();
    };
    let iniciais: Vec<String> = resto
        .iter()
        .filter(|w| !PART.contains(&w.to_lowercase().as_str()))
        .filter_map(|w| w.chars().next())
        .map(|c| format!("{}.", c.to_uppercase()))
        .collect();
    if iniciais.is_empty() {
        ult.to_uppercase()
    } else {
        format!("{}, {}", ult.to_uppercase(), iniciais.join(" "))
    }
}

#[derive(Deserialize)]
struct AutorJson {
    #[serde(default)]
    nome: String,
    #[serde(default)]
    citacao: Option<String>,
    #[serde(default)]
    lattes_id: Option<String>,
}

/// AUTORES da produção; a pessoa do currículo entra com o ID Lattes (e no fim, se faltar).
fn autores(r: &RecordDto, p: &Pessoa, avisos: &mut Vec<String>) -> String {
    let lista: Vec<AutorJson> = r
        .autores
        .as_deref()
        .and_then(|j| serde_json::from_str(j).ok())
        .unwrap_or_default();
    let mut lista: Vec<(String, String, String)> = lista
        .into_iter()
        .filter(|a| !a.nome.trim().is_empty())
        .map(|a| {
            let cit = a
                .citacao
                .filter(|c| !c.trim().is_empty())
                .unwrap_or_else(|| citacao_de(&a.nome));
            (a.nome, cit, a.lattes_id.unwrap_or_default())
        })
        .collect();
    let eu = lista.iter().position(|(n, c, _)| {
        crate::classify::mentions_person(&format!("{n} {c}"), &p.nome, &p.citacao)
    });
    match eu {
        Some(i) => lista[i].2 = p.lattes_id.clone(),
        None => {
            if !lista.is_empty() {
                avisos.push(format!(
                    "\"{}\": você não aparece entre os autores; entrou como último autor.",
                    titulo_de(r)
                ));
            }
            lista.push((p.nome.clone(), cit_pessoa(p), p.lattes_id.clone()));
        }
    }
    lista
        .iter()
        .enumerate()
        .map(|(i, (n, c, id))| {
            vazio(
                "AUTORES",
                &[
                    ("NOME-COMPLETO-DO-AUTOR", n),
                    ("NOME-PARA-CITACAO", c),
                    ("ORDEM-DE-AUTORIA", &(i + 1).to_string()),
                    ("NRO-ID-CNPQ", id),
                ],
            )
        })
        .collect()
}

fn cit_pessoa(p: &Pessoa) -> String {
    if p.citacao.trim().is_empty() {
        citacao_de(&p.nome)
    } else {
        p.citacao.clone()
    }
}

fn participante_banca(p: &Pessoa) -> String {
    vazio(
        "PARTICIPANTE-BANCA",
        &[
            ("NOME-COMPLETO-DO-PARTICIPANTE-DA-BANCA", &p.nome),
            ("NOME-PARA-CITACAO-DO-PARTICIPANTE-DA-BANCA", &cit_pessoa(p)),
            ("ORDEM-PARTICIPANTE", "1"),
            ("NRO-ID-CNPQ", &p.lattes_id),
        ],
    )
}

fn participante_evento(p: &Pessoa) -> String {
    vazio(
        "PARTICIPANTE-DE-EVENTOS-CONGRESSOS",
        &[
            (
                "NOME-COMPLETO-DO-PARTICIPANTE-DE-EVENTOS-CONGRESSOS",
                &p.nome,
            ),
            (
                "NOME-PARA-CITACAO-DO-PARTICIPANTE-DE-EVENTOS-CONGRESSOS",
                &cit_pessoa(p),
            ),
            ("ORDEM-PARTICIPANTE", "1"),
            ("NRO-ID-CNPQ", &p.lattes_id),
        ],
    )
}

/// DOI do registro: no identificador ("10.…") ou no link (doi.org/…).
fn doi_de(r: &RecordDto) -> String {
    let cands = [r.identifier.as_deref(), r.url.as_deref()];
    for c in cands.into_iter().flatten() {
        let c = c.trim();
        let low = c.to_lowercase();
        if let Some(i) = low.find("10.") {
            if i == 0 || low[..i].ends_with("doi.org/") || low[..i].ends_with("doi:") {
                return c[i..].trim().to_string();
            }
        }
    }
    String::new()
}

fn url_de(r: &RecordDto) -> String {
    r.url
        .as_deref()
        .map(str::trim)
        .filter(|u| u.starts_with("http"))
        .unwrap_or("")
        .to_string()
}

/// O elemento completo de um registro.
fn elemento(l: Lugar, r: &RecordDto, p: &Pessoa, seq: u64, avisos: &mut Vec<String>) -> String {
    use Lugar::*;
    let titulo = titulo_de(r);
    let ano = r.ano.map(|a| a.to_string()).unwrap_or_default();
    let veiculo = r.journal.clone().unwrap_or_default();
    let doi = doi_de(r);
    let url = url_de(r);
    let issn = r.issn.clone().unwrap_or_default().replace('-', "");
    let aluno = r.aluno.clone().unwrap_or_default();
    let seq = seq.to_string();
    let t = fold(r.tipo.as_deref().unwrap_or(""));
    let co = fold(r.papel.as_deref().unwrap_or("")).contains("coorient");
    let tipo_orient = if co {
        "CO_ORIENTADOR"
    } else {
        "ORIENTADOR_PRINCIPAL"
    };
    let item = |nome: &str, filhos: String| {
        format!("<{nome} SEQUENCIA-PRODUCAO=\"{seq}\">{filhos}</{nome}>")
    };
    match l {
        Artigo | ArtigoAceito => {
            let nome = if l == Artigo {
                "ARTIGO-PUBLICADO"
            } else {
                "ARTIGO-ACEITO-PARA-PUBLICACAO"
            };
            item(
                nome,
                vazio(
                    "DADOS-BASICOS-DO-ARTIGO",
                    &[
                        ("NATUREZA", "COMPLETO"),
                        ("TITULO-DO-ARTIGO", &titulo),
                        ("ANO-DO-ARTIGO", &ano),
                        ("HOME-PAGE-DO-TRABALHO", &url),
                        ("DOI", &doi),
                    ],
                ) + &vazio(
                    "DETALHAMENTO-DO-ARTIGO",
                    &[
                        ("TITULO-DO-PERIODICO-OU-REVISTA", &veiculo),
                        ("ISSN", &issn),
                    ],
                ) + &autores(r, p, avisos),
            )
        }
        TrabalhoEvento => {
            let natureza = if t.contains("expandido") {
                "RESUMO_EXPANDIDO"
            } else if t.contains("simples") || t == "resumos" {
                "RESUMO"
            } else {
                "COMPLETO"
            };
            item(
                "TRABALHO-EM-EVENTOS",
                vazio(
                    "DADOS-BASICOS-DO-TRABALHO",
                    &[
                        ("NATUREZA", natureza),
                        ("TITULO-DO-TRABALHO", &titulo),
                        ("ANO-DO-TRABALHO", &ano),
                        ("HOME-PAGE-DO-TRABALHO", &url),
                        ("DOI", &doi),
                    ],
                ) + &vazio(
                    "DETALHAMENTO-DO-TRABALHO",
                    &[("NOME-DO-EVENTO", &veiculo), ("ANO-DE-REALIZACAO", &ano)],
                ) + &autores(r, p, avisos),
            )
        }
        Livro => item(
            "LIVRO-PUBLICADO-OU-ORGANIZADO",
            vazio(
                "DADOS-BASICOS-DO-LIVRO",
                &[
                    ("TIPO", "LIVRO_PUBLICADO"),
                    ("TITULO-DO-LIVRO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio("DETALHAMENTO-DO-LIVRO", &[("NOME-DA-EDITORA", &veiculo)])
                + &autores(r, p, avisos),
        ),
        Capitulo => item(
            "CAPITULO-DE-LIVRO-PUBLICADO",
            vazio(
                "DADOS-BASICOS-DO-CAPITULO",
                &[
                    ("TIPO", "Capítulo de livro publicado"),
                    ("TITULO-DO-CAPITULO-DO-LIVRO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio("DETALHAMENTO-DO-CAPITULO", &[("TITULO-DO-LIVRO", &veiculo)])
                + &autores(r, p, avisos),
        ),
        Texto => item(
            "TEXTO-EM-JORNAL-OU-REVISTA",
            vazio(
                "DADOS-BASICOS-DO-TEXTO",
                &[
                    (
                        "NATUREZA",
                        if t.contains("jornal") {
                            "JORNAL_DE_NOTICIAS"
                        } else {
                            "REVISTA_MAGAZINE"
                        },
                    ),
                    ("TITULO-DO-TEXTO", &titulo),
                    ("ANO-DO-TEXTO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio(
                "DETALHAMENTO-DO-TEXTO",
                &[("TITULO-DO-JORNAL-OU-REVISTA", &veiculo)],
            ) + &autores(r, p, avisos),
        ),
        OutraBibliografica => item(
            "OUTRA-PRODUCAO-BIBLIOGRAFICA",
            vazio(
                "DADOS-BASICOS-DE-OUTRA-PRODUCAO",
                &[
                    ("NATUREZA", "Outra"),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio("DETALHAMENTO-DE-OUTRA-PRODUCAO", &[("EDITORA", &veiculo)])
                + &autores(r, p, avisos),
        ),
        Software => item(
            "SOFTWARE",
            vazio(
                "DADOS-BASICOS-DO-SOFTWARE",
                &[
                    ("NATUREZA", "COMPUTACIONAL"),
                    ("TITULO-DO-SOFTWARE", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio("DETALHAMENTO-DO-SOFTWARE", &[])
                + &autores(r, p, avisos),
        ),
        TrabalhoTecnico => item(
            "TRABALHO-TECNICO",
            vazio(
                "DADOS-BASICOS-DO-TRABALHO-TECNICO",
                &[
                    ("NATUREZA", "OUTRA"),
                    ("TITULO-DO-TRABALHO-TECNICO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio(
                "DETALHAMENTO-DO-TRABALHO-TECNICO",
                &[("INSTITUICAO-FINANCIADORA", &veiculo)],
            ) + &autores(r, p, avisos),
        ),
        OutraArtistica | ArtesCenicas | ArtesVisuais | Musica => {
            let a = match l {
                ArtesCenicas => &arte::CENICAS,
                ArtesVisuais => &arte::VISUAIS,
                Musica => &arte::MUSICA,
                _ => &arte::OUTRA,
            };
            let campos = arte::ler(r.arte.as_deref());
            let (mut basicos, mut detalhes) = arte::atributos(a, &campos, &titulo, avisos);
            basicos.push(("TITULO", titulo.clone()));
            basicos.push(("ANO", ano.clone()));
            basicos.push(("HOME-PAGE", url.clone()));
            detalhes.push((arte::PROMOTORA, veiculo.clone()));
            let refs = |v: &[(&'static str, String)]| -> String {
                v.iter()
                    .filter(|(_, v)| !v.is_empty())
                    .map(|(k, v)| format!(" {k}=\"{}\"", esc(v)))
                    .collect()
            };
            item(
                a.elemento,
                format!(
                    "<{}{}/><{}{}/>",
                    a.basicos,
                    refs(&basicos),
                    a.detalhamento,
                    refs(&detalhes)
                ) + &autores(r, p, avisos),
            )
        }
        Apresentacao => {
            let natureza = if tem(&fold(&titulo), &["palestra", "conferencia"]) {
                "CONFERENCIA"
            } else {
                "COMUNICACAO"
            };
            item(
                "APRESENTACAO-DE-TRABALHO",
                vazio(
                    "DADOS-BASICOS-DA-APRESENTACAO-DE-TRABALHO",
                    &[
                        ("NATUREZA", natureza),
                        ("TITULO", &titulo),
                        ("ANO", &ano),
                        ("DOI", &doi),
                    ],
                ) + &vazio(
                    "DETALHAMENTO-DA-APRESENTACAO-DE-TRABALHO",
                    &[("NOME-DO-EVENTO", &veiculo)],
                ) + &autores(r, p, avisos),
            )
        }
        Curso => item(
            "CURSO-DE-CURTA-DURACAO-MINISTRADO",
            vazio(
                "DADOS-BASICOS-DE-CURSOS-CURTA-DURACAO-MINISTRADO",
                &[
                    ("NIVEL-DO-CURSO", "EXTENSAO"),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio(
                "DETALHAMENTO-DE-CURSOS-CURTA-DURACAO-MINISTRADO",
                &[
                    ("PARTICIPACAO-DOS-AUTORES", "DOCENTE"),
                    ("INSTITUICAO-PROMOTORA-DO-CURSO", &veiculo),
                    (
                        "DURACAO",
                        &r.horas.map(|h| h.to_string()).unwrap_or_default(),
                    ),
                    ("UNIDADE", if r.horas.is_some() { "horas" } else { "" }),
                ],
            ) + &autores(r, p, avisos),
        ),
        MaterialDidatico => item(
            "DESENVOLVIMENTO-DE-MATERIAL-DIDATICO-OU-INSTRUCIONAL",
            vazio(
                "DADOS-BASICOS-DO-MATERIAL-DIDATICO-OU-INSTRUCIONAL",
                &[
                    ("NATUREZA", "Material didático"),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio("DETALHAMENTO-DO-MATERIAL-DIDATICO-OU-INSTRUCIONAL", &[])
                + &autores(r, p, avisos),
        ),
        OrganizacaoEvento => item(
            "ORGANIZACAO-DE-EVENTO",
            vazio(
                "DADOS-BASICOS-DA-ORGANIZACAO-DE-EVENTO",
                &[
                    (
                        "TIPO",
                        if fold(&titulo).contains("congresso") {
                            "CONGRESSO"
                        } else {
                            "OUTRO"
                        },
                    ),
                    ("NATUREZA", "ORGANIZACAO"),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                ],
            ) + &vazio("DETALHAMENTO-DA-ORGANIZACAO-DE-EVENTO", &[])
                + &autores(r, p, avisos),
        ),
        RadioTv => item(
            "PROGRAMA-DE-RADIO-OU-TV",
            vazio(
                "DADOS-BASICOS-DO-PROGRAMA-DE-RADIO-OU-TV",
                &[
                    (
                        "NATUREZA",
                        if fold(&titulo).contains("entrevista") {
                            "ENTREVISTA"
                        } else {
                            "OUTRA"
                        },
                    ),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE", &url),
                ],
            ) + &vazio(
                "DETALHAMENTO-DO-PROGRAMA-DE-RADIO-OU-TV",
                &[("EMISSORA", &veiculo)],
            ) + &autores(r, p, avisos),
        ),
        MidiaSocial => item(
            "MIDIA-SOCIAL-WEBSITE-BLOG",
            vazio(
                "DADOS-BASICOS-DA-MIDIA-SOCIAL-WEBSITE-BLOG",
                &[
                    ("NATUREZA", if t.contains("blog") { "BLOG" } else { "SITE" }),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE", &url),
                ],
            ) + &vazio("DETALHAMENTO-DA-MIDIA-SOCIAL-WEBSITE-BLOG", &[])
                + &autores(r, p, avisos),
        ),
        OutraTecnica => item(
            "OUTRA-PRODUCAO-TECNICA",
            vazio(
                "DADOS-BASICOS-DE-OUTRA-PRODUCAO-TECNICA",
                &[
                    ("NATUREZA", "Outra"),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE-DO-TRABALHO", &url),
                    ("DOI", &doi),
                ],
            ) + &vazio("DETALHAMENTO-DE-OUTRA-PRODUCAO-TECNICA", &[])
                + &autores(r, p, avisos),
        ),
        OrientMestrado | OrientDoutorado | OrientPosDoc => {
            let (nome, sufixo, natureza) = match l {
                OrientMestrado => (
                    "ORIENTACOES-CONCLUIDAS-PARA-MESTRADO",
                    "MESTRADO",
                    "Dissertação de mestrado",
                ),
                OrientDoutorado => (
                    "ORIENTACOES-CONCLUIDAS-PARA-DOUTORADO",
                    "DOUTORADO",
                    "Tese de doutorado",
                ),
                _ => (
                    "ORIENTACOES-CONCLUIDAS-PARA-POS-DOUTORADO",
                    "POS-DOUTORADO",
                    "Supervisão de pós-doutorado",
                ),
            };
            item(
                nome,
                vazio(
                    &format!("DADOS-BASICOS-DE-ORIENTACOES-CONCLUIDAS-PARA-{sufixo}"),
                    &[("NATUREZA", natureza), ("TITULO", &titulo), ("ANO", &ano)],
                ) + &vazio(
                    &format!("DETALHAMENTO-DE-ORIENTACOES-CONCLUIDAS-PARA-{sufixo}"),
                    &[
                        ("TIPO-DE-ORIENTACAO", tipo_orient),
                        ("NOME-DO-ORIENTADO", &aluno),
                    ],
                ),
            )
        }
        OrientOutras => {
            let natureza = if tem(&t, &["conclusao de curso", "tcc", "graduacao"]) {
                "TRABALHO_DE_CONCLUSAO_DE_CURSO_GRADUACAO"
            } else if t.contains("iniciacao") {
                "INICIACAO_CIENTIFICA"
            } else if tem(&t, &["especializacao", "aperfeicoamento"]) {
                "MONOGRAFIA_DE_CONCLUSAO_DE_CURSO_APERFEICOAMENTO_E_ESPECIALIZACAO"
            } else {
                "ORIENTACAO-DE-OUTRA-NATUREZA"
            };
            let tipo = if natureza == "ORIENTACAO-DE-OUTRA-NATUREZA" {
                r.tipo.clone().unwrap_or_default()
            } else {
                String::new()
            };
            item(
                "OUTRAS-ORIENTACOES-CONCLUIDAS",
                vazio(
                    "DADOS-BASICOS-DE-OUTRAS-ORIENTACOES-CONCLUIDAS",
                    &[
                        ("NATUREZA", natureza),
                        ("TIPO", &tipo),
                        ("TITULO", &titulo),
                        ("ANO", &ano),
                    ],
                ) + &vazio(
                    "DETALHAMENTO-DE-OUTRAS-ORIENTACOES-CONCLUIDAS",
                    &[("NOME-DO-ORIENTADO", &aluno)],
                ),
            )
        }
        AndamentoMestrado
        | AndamentoDoutorado
        | AndamentoPosDoc
        | AndamentoEspecializacao
        | AndamentoGraduacao
        | AndamentoIc => {
            let (sufixo, natureza, com_tipo) = match l {
                AndamentoMestrado => ("MESTRADO", "Dissertação de mestrado", true),
                AndamentoDoutorado => ("DOUTORADO", "Tese de doutorado", true),
                AndamentoPosDoc => ("POS-DOUTORADO", "Supervisão de pós-doutorado", true),
                AndamentoEspecializacao => (
                    "APERFEICOAMENTO-ESPECIALIZACAO",
                    "Monografia de conclusão de curso de aperfeiçoamento/especialização",
                    false,
                ),
                AndamentoGraduacao => (
                    "GRADUACAO",
                    "Trabalho de conclusão de curso de graduação",
                    false,
                ),
                _ => ("INICIACAO-CIENTIFICA", "Iniciação científica", false),
            };
            let mut det = vec![("NOME-DO-ORIENTANDO", aluno.as_str())];
            if com_tipo {
                det.insert(0, ("TIPO-DE-ORIENTACAO", tipo_orient));
            }
            item(
                &format!("ORIENTACAO-EM-ANDAMENTO-DE-{sufixo}"),
                vazio(
                    &format!("DADOS-BASICOS-DA-ORIENTACAO-EM-ANDAMENTO-DE-{sufixo}"),
                    &[
                        ("NATUREZA", natureza),
                        ("TITULO-DO-TRABALHO", &titulo),
                        ("ANO", &ano),
                    ],
                ) + &vazio(
                    &format!("DETALHAMENTO-DA-ORIENTACAO-EM-ANDAMENTO-DE-{sufixo}"),
                    &det,
                ),
            )
        }
        AndamentoOutras => item(
            "OUTRAS-ORIENTACOES-EM-ANDAMENTO",
            vazio(
                "DADOS-BASICOS-DE-OUTRAS-ORIENTACOES-EM-ANDAMENTO",
                &[
                    (
                        "NATUREZA",
                        r.tipo.as_deref().unwrap_or("Orientação de outra natureza"),
                    ),
                    ("TITULO-DO-TRABALHO", &titulo),
                    ("ANO", &ano),
                ],
            ) + &vazio(
                "DETALHAMENTO-DE-OUTRAS-ORIENTACOES-EM-ANDAMENTO",
                &[("NOME-DO-ORIENTANDO", &aluno)],
            ),
        ),
        BancaMestrado | BancaDoutorado | BancaQualificacao | BancaEspecializacao
        | BancaGraduacao => {
            let (sufixo, natureza) = match l {
                BancaMestrado => ("MESTRADO", "Mestrado".to_string()),
                BancaDoutorado => ("DOUTORADO", "Doutorado".to_string()),
                BancaQualificacao => (
                    "EXAME-QUALIFICACAO",
                    if t.contains("mestrado") {
                        "Exame de qualificação de mestrado".to_string()
                    } else {
                        "Exame de qualificação de doutorado".to_string()
                    },
                ),
                BancaEspecializacao => (
                    "APERFEICOAMENTO-ESPECIALIZACAO",
                    "Aperfeiçoamento/Especialização".to_string(),
                ),
                _ => ("GRADUACAO", "Graduação".to_string()),
            };
            item(
                &format!("PARTICIPACAO-EM-BANCA-DE-{sufixo}"),
                vazio(
                    &format!("DADOS-BASICOS-DA-PARTICIPACAO-EM-BANCA-DE-{sufixo}"),
                    &[
                        ("NATUREZA", &natureza),
                        ("TITULO", &titulo),
                        ("ANO", &ano),
                        ("HOME-PAGE", &url),
                    ],
                ) + &vazio(
                    &format!("DETALHAMENTO-DA-PARTICIPACAO-EM-BANCA-DE-{sufixo}"),
                    &[("NOME-DO-CANDIDATO", &aluno)],
                ) + &participante_banca(p),
            )
        }
        BancaOutras => item(
            "OUTRAS-PARTICIPACOES-EM-BANCA",
            vazio(
                "DADOS-BASICOS-DE-OUTRAS-PARTICIPACOES-EM-BANCA",
                &[
                    ("NATUREZA", "Outra"),
                    ("TIPO", r.tipo.as_deref().unwrap_or("")),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE", &url),
                ],
            ) + &vazio(
                "DETALHAMENTO-DE-OUTRAS-PARTICIPACOES-EM-BANCA",
                &[("NOME-DO-CANDIDATO", &aluno)],
            ) + &participante_banca(p),
        ),
        JulgadoraConcurso => item(
            "BANCA-JULGADORA-PARA-CONCURSO-PUBLICO",
            vazio(
                "DADOS-BASICOS-DA-BANCA-JULGADORA-PARA-CONCURSO-PUBLICO",
                &[
                    ("NATUREZA", "Concurso público"),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE", &url),
                ],
            ) + &vazio("DETALHAMENTO-DA-BANCA-JULGADORA-PARA-CONCURSO-PUBLICO", &[])
                + &participante_banca(p),
        ),
        JulgadoraOutras => item(
            "OUTRAS-BANCAS-JULGADORAS",
            vazio(
                "DADOS-BASICOS-DE-OUTRAS-BANCAS-JULGADORAS",
                &[
                    ("TIPO", r.tipo.as_deref().unwrap_or("")),
                    ("NATUREZA", "Outra"),
                    ("TITULO", &titulo),
                    ("ANO", &ano),
                    ("HOME-PAGE", &url),
                ],
            ) + &vazio("DETALHAMENTO-DE-OUTRAS-BANCAS-JULGADORAS", &[])
                + &participante_banca(p),
        ),
        EventoCongresso | EventoSeminario | EventoSimposio | EventoOficina | EventoEncontro
        | EventoOutros => {
            let (nome, natureza) = match l {
                EventoCongresso => ("PARTICIPACAO-EM-CONGRESSO", "Congresso"),
                EventoSeminario => ("PARTICIPACAO-EM-SEMINARIO", "Seminário"),
                EventoSimposio => ("PARTICIPACAO-EM-SIMPOSIO", "Simpósio"),
                EventoOficina => ("PARTICIPACAO-EM-OFICINA", "Oficina"),
                EventoEncontro => ("PARTICIPACAO-EM-ENCONTRO", "Encontro"),
                _ => ("OUTRAS-PARTICIPACOES-EM-EVENTOS-CONGRESSOS", "Outra"),
            };
            // o título é o do trabalho apresentado (nenhum, como ouvinte) e o nome do evento vai
            // no detalhamento
            let (evento, trabalho) = evento_e_trabalho(&titulo);
            let (db, det) = if nome.starts_with("OUTRAS") {
                (
                    "DADOS-BASICOS-DE-OUTRAS-PARTICIPACOES-EM-EVENTOS-CONGRESSOS",
                    "DETALHAMENTO-DE-OUTRAS-PARTICIPACOES-EM-EVENTOS-CONGRESSOS".to_string(),
                )
            } else {
                let base = nome.trim_start_matches("PARTICIPACAO-EM-");
                (
                    match base {
                        "CONGRESSO" => "DADOS-BASICOS-DA-PARTICIPACAO-EM-CONGRESSO",
                        "SEMINARIO" => "DADOS-BASICOS-DA-PARTICIPACAO-EM-SEMINARIO",
                        "SIMPOSIO" => "DADOS-BASICOS-DA-PARTICIPACAO-EM-SIMPOSIO",
                        "OFICINA" => "DADOS-BASICOS-DA-PARTICIPACAO-EM-OFICINA",
                        _ => "DADOS-BASICOS-DA-PARTICIPACAO-EM-ENCONTRO",
                    },
                    format!("DETALHAMENTO-DA-PARTICIPACAO-EM-{base}"),
                )
            };
            item(
                nome,
                vazio(
                    db,
                    &[
                        ("NATUREZA", natureza),
                        ("TITULO", trabalho),
                        ("ANO", &ano),
                        ("HOME-PAGE-DO-TRABALHO", &url),
                        ("FORMA-PARTICIPACAO", "Participante"),
                    ],
                ) + &vazio(&det, &[("NOME-DO-EVENTO", evento)])
                    + &participante_evento(p),
            )
        }
    }
}

/// Maior SEQUENCIA-PRODUCAO de um XML do Lattes (os itens novos precisam vir acima dela).
fn maior_sequencia(xml: &[u8]) -> u64 {
    let t = String::from_utf8_lossy(xml);
    let mut m = 0;
    for (i, _) in t.match_indices("SEQUENCIA-PRODUCAO=\"") {
        let resto = &t[i + 20..];
        let n: String = resto.chars().take_while(char::is_ascii_digit).collect();
        m = m.max(n.parse().unwrap_or(0));
    }
    m
}

/// Texto → ISO-8859-1 (o Lattes lê e grava nessa codificação); o que não cabe vira &#N;.
fn latin1(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len());
    for c in s.chars() {
        let n = c as u32;
        if n <= 0xFF {
            out.push(n as u8);
        } else {
            out.extend_from_slice(format!("&#{n};").as_bytes());
        }
    }
    out
}

/// Resultado da geração.
#[derive(Debug, Clone, Serialize)]
pub struct Gerado {
    pub itens: usize,
    pub ignorados: usize,
    pub avisos: Vec<String>,
    pub primeira_sequencia: u64,
}

/// Monta o XML com os registros escolhidos (categoria, id).
/// `base_seq` = maior SEQUENCIA-PRODUCAO do currículo atual no Lattes.
pub fn montar(
    conn: &Connection,
    escolhidos: &[(String, i64)],
    p: &Pessoa,
    base_seq: u64,
) -> Result<(Vec<u8>, Gerado), String> {
    if p.nome.trim().is_empty() {
        return Err(
            "Preencha o seu nome em Perfil (ou importe o XML do Lattes) antes de exportar.".into(),
        );
    }
    if p.sexo.is_empty() {
        return Err(
            "Escolha o XML (ou .zip) atual do seu currículo baixado da Plataforma Lattes: ele é necessário para montar o arquivo de importação."
                .into(),
        );
    }
    let pedidos: HashSet<(&str, i64)> = escolhidos.iter().map(|(c, i)| (c.as_str(), *i)).collect();
    let mut itens: Vec<(Lugar, String, i64, RecordDto)> = Vec::new();
    let mut ignorados = 0;
    for cat in CATEGORIAS {
        if !pedidos.iter().any(|(c, _)| c == cat) {
            continue;
        }
        for r in queries::get_records(conn, cat, None, None, None).map_err(|e| e.to_string())? {
            if !pedidos.contains(&(cat, r.id)) {
                continue;
            }
            match lugar(cat, &r) {
                Some(l) if !titulo_de(&r).is_empty() => itens.push((l, cat.to_string(), r.id, r)),
                _ => ignorados += 1,
            }
        }
    }
    // ordem do documento; dentro de cada tipo, por ano e id
    itens.sort_by_key(|a| (a.0, a.3.ano, a.2));
    let primeira = base_seq + 1;
    let mut avisos = Vec::new();
    let agora = chrono::Local::now();
    let mut x = String::from("<?xml version=\"1.0\" encoding=\"ISO-8859-1\" standalone=\"no\"?>");
    x.push_str(&format!(
        "<CURRICULO-VITAE SISTEMA-ORIGEM-XML=\"LATTES_OFFLINE\" NUMERO-IDENTIFICADOR=\"{}\" DATA-ATUALIZACAO=\"{}\" HORA-ATUALIZACAO=\"{}\">",
        esc(&p.lattes_id),
        agora.format("%d%m%Y"),
        agora.format("%H%M%S")
    ));
    x.push_str(&vazio(
        "DADOS-GERAIS",
        &[
            ("NOME-COMPLETO", &p.nome),
            ("NOME-EM-CITACOES-BIBLIOGRAFICAS", &cit_pessoa(p)),
            ("NACIONALIDADE", &p.nacionalidade),
            ("SEXO", &p.sexo),
            ("PERMISSAO-DE-DIVULGACAO", &p.permissao),
        ],
    ));
    // os itens já estão na ordem do DTD: abre e fecha contêineres conforme o caminho muda
    let mut aberto: Vec<&str> = Vec::new();
    for (i, (l, _, _, r)) in itens.iter().enumerate() {
        let caminho = l.caminho();
        let comum = aberto
            .iter()
            .zip(caminho.iter())
            .take_while(|(a, b)| a == b)
            .count();
        while aberto.len() > comum {
            x.push_str(&format!("</{}>", aberto.pop().unwrap_or_default()));
        }
        for c in &caminho[comum..] {
            x.push_str(&format!("<{c}>"));
            aberto.push(c);
        }
        x.push_str(&elemento(*l, r, p, primeira + i as u64, &mut avisos));
    }
    while let Some(c) = aberto.pop() {
        x.push_str(&format!("</{c}>"));
    }
    x.push_str("</CURRICULO-VITAE>");
    Ok((
        latin1(&x),
        Gerado {
            itens: itens.len(),
            ignorados,
            avisos,
            primeira_sequencia: primeira,
        },
    ))
}

/// Dados da pessoa: perfil do app e, no que faltar, o XML do Lattes.
pub fn pessoa(conn: &Connection, xml_path: &Path) -> Pessoa {
    let prof = crate::migration::lattes_xml::parse_profile(xml_path).ok();
    let xml = prof.as_ref();
    let dg = crate::migration::lattes_xml::dados_gerais_attrs(xml_path).unwrap_or_default();
    let dg = |k: &str| dg.get(k).map(|s| s.trim().to_string()).unwrap_or_default();
    let sexo = dg("SEXO");
    let perfil: Option<serde_json::Value> = conn
        .query_row(
            "SELECT value FROM app_metadata WHERE key = 'settings.profile'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok());
    let get = |k: &str| {
        perfil
            .as_ref()
            .and_then(|v| v.pointer(&format!("/values/{k}")))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    let id_perfil = ["lattes", "lattes_url", "lattes_id"]
        .iter()
        .filter_map(|k| get(k))
        .find_map(|s| {
            let d: String = s.chars().filter(char::is_ascii_digit).collect();
            (d.len() == 16).then_some(d)
        });
    Pessoa {
        nome: get("nome")
            .or_else(|| xml.map(|x| x.nome.clone()))
            .unwrap_or_default(),
        citacao: get("nome_citacoes")
            .or_else(|| xml.map(|x| x.nome_citacoes.clone()))
            .unwrap_or_default(),
        lattes_id: xml
            .map(|x| x.lattes_id.clone())
            .filter(|s| !s.is_empty())
            .or(id_perfil)
            .unwrap_or_default(),
        nacionalidade: dg("NACIONALIDADE"),
        // o DTD só aceita esses dois valores
        sexo: if sexo == "MASCULINO" || sexo == "FEMININO" {
            sexo
        } else {
            String::new()
        },
        permissao: if dg("PERMISSAO-DE-DIVULGACAO") == "SIM" {
            "SIM".into()
        } else {
            "NAO".into()
        },
    }
}

/// Maior SEQUENCIA-PRODUCAO do XML do Lattes em `xml` (0 se não houver arquivo).
pub fn sequencia_do_xml(xml: &Path) -> u64 {
    crate::migration::lattes_xml::read_xml_bytes(xml)
        .map(|b| maior_sequencia(&b))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(cat: &str, tipo: &str, titulo: &str) -> RecordDto {
        RecordDto {
            id: 1,
            category: cat.into(),
            ano: Some(2025),
            tipo: Some(tipo.into()),
            titulo: Some(titulo.into()),
            ..Default::default()
        }
    }

    #[test]
    fn destino_de_cada_tipo() {
        let l = |c: &str, t: &str| lugar(c, &rec(c, t, "x"));
        assert_eq!(l("producoes", "Artigos completos"), Some(Lugar::Artigo));
        assert_eq!(
            l("producoes", "Resumos expandidos"),
            Some(Lugar::TrabalhoEvento)
        );
        assert_eq!(l("producoes", "Capítulos de livros"), Some(Lugar::Capitulo));
        assert_eq!(
            l("producoes", "Trabalhos/palestras"),
            Some(Lugar::Apresentacao)
        );
        assert_eq!(l("producoes", "Cartas, mapas ou similares"), None);
        assert_eq!(
            l("producoes", "Trabalhos técnicos"),
            Some(Lugar::TrabalhoTecnico)
        );
        assert_eq!(
            l("patentes", "Programas de computador"),
            Some(Lugar::Software)
        );
        assert_eq!(l("patentes", "Patentes"), None);
        assert_eq!(
            l("bancas", "Qualificação de mestrado"),
            Some(Lugar::BancaQualificacao)
        );
        assert_eq!(l("bancas", "Doutorado"), Some(Lugar::BancaDoutorado));
        assert_eq!(l("bancas", "Estágio"), Some(Lugar::BancaOutras));
        assert_eq!(
            l("orientacoes", "Trabalho de conclusão de curso"),
            Some(Lugar::OrientOutras)
        );
        let mut r = rec("orientacoes", "Dissertação de mestrado", "x");
        r.situacao = Some("Em andamento".into());
        assert_eq!(lugar("orientacoes", &r), Some(Lugar::AndamentoMestrado));
    }

    /// Registro artístico → XML → registro: os campos da obra voltam iguais.
    #[test]
    fn producao_artistica_vai_e_volta() {
        let mut conn = crate::db::open_in_memory().unwrap();
        let obras = [
            serde_json::json!({
                "ano": 2024, "tipo": "Artes cênicas", "titulo": "Peça & Cia", "journal": "Grupo X",
                "autores": "Fulana de Teste; Beltrano Silva",
                "arte_natureza": "Teatral", "arte_atividade": "Cenografia",
                "arte_data_estreia": "2024-07-05", "arte_duracao": "70",
                "arte_cidade": "São Paulo", "arte_itinerante": "Sim", "arte_pais": "Brasil"
            }),
            serde_json::json!({
                "ano": 2023, "tipo": "Artes visuais", "titulo": "Instalação Y",
                "arte_natureza": "Instalação", "arte_local": "Galeria"
            }),
            serde_json::json!({
                "ano": 2022, "tipo": "Música", "titulo": "Trilha Z", "arte_natureza": "Trilha sonora"
            }),
            serde_json::json!({
                "ano": 2021, "tipo": "Outra produção artística/cultural", "titulo": "Automação W",
                "arte_natureza": "Automação cênica"
            }),
        ];
        for o in &obras {
            queries::insert_record(&conn, "producoes", o, None, None).unwrap();
        }
        let p = Pessoa {
            nome: "Fulana de Teste".into(),
            sexo: "FEMININO".into(),
            permissao: "NAO".into(),
            ..Default::default()
        };
        let todos = listar(&conn, Path::new("."), &Filtro::default()).unwrap();
        assert!(todos
            .iter()
            .all(|c| c.destino.as_deref() == Some("Produção artística/cultural")));
        let sel: Vec<(String, i64)> = todos.iter().map(|c| (c.category.clone(), c.id)).collect();
        let (xml, g) = montar(&conn, &sel, &p, 10).unwrap();
        assert_eq!((g.itens, g.avisos.len()), (4, 0), "{:?}", g.avisos);
        let texto: String = xml.iter().map(|b| *b as char).collect();
        assert!(texto.contains(r#"<DADOS-BASICOS-DE-ARTES-CENICAS NATUREZA="TEATRAL" PAIS="Brasil" TITULO="Peça &amp; Cia" ANO="2024"/>"#));
        assert!(texto.contains(r#"DATA-ESTREIA="05072024" DURACAO="70""#));

        let dir = std::env::temp_dir().join(format!("lattes_arte_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let arq = dir.join("arte.xml");
        std::fs::write(&arq, &xml).unwrap();
        let lidos = crate::migration::lattes_xml::parse_lattes_xml(&arq).unwrap();
        conn.execute("DELETE FROM producoes", []).unwrap();
        crate::migration::lattes_xml::import_items(&mut conn, &dir, &lidos, false).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let volta = queries::get_records(&conn, "producoes", None, None, None).unwrap();
        assert_eq!(volta.len(), 4);
        for o in &obras {
            let r = volta
                .iter()
                .find(|r| r.titulo.as_deref() == o["titulo"].as_str())
                .unwrap();
            assert_eq!(r.tipo.as_deref(), o["tipo"].as_str());
            assert_eq!(r.journal.as_deref(), o["journal"].as_str());
            assert_eq!(r.arte, arte::aplicar(o, None));
        }
    }

    #[test]
    fn citacao_e_escape() {
        assert_eq!(citacao_de("Maria Clara de Souza"), "SOUZA, M. C.");
        assert_eq!(
            esc("  A & B <c>\n\"d\"  "),
            "A &amp; B &lt;c&gt; &quot;d&quot;"
        );
        assert_eq!(latin1("ção€"), b"\xe7\xe3o&#8364;".to_vec());
        assert_eq!(
            maior_sequencia(br#"<A SEQUENCIA-PRODUCAO="12"/><B SEQUENCIA-PRODUCAO="7"/>"#),
            12
        );
    }

    #[test]
    fn autor_do_curriculo_recebe_o_id() {
        let p = Pessoa {
            nome: "Fulana de Teste".into(),
            citacao: "TESTE, F.".into(),
            lattes_id: "0000000000000001".into(),
            ..Default::default()
        };
        let mut r = rec("producoes", "Artigos completos", "Um artigo de teste");
        r.autores = Some(
            r#"[{"nome":"Beltrano Silva"},{"nome":"Fulana de Teste","citacao":"TESTE, F."}]"#
                .into(),
        );
        let mut av = Vec::new();
        let a = autores(&r, &p, &mut av);
        assert!(a.contains(r#"NOME-COMPLETO-DO-AUTOR="Fulana de Teste" NOME-PARA-CITACAO="TESTE, F." ORDEM-DE-AUTORIA="2" NRO-ID-CNPQ="0000000000000001""#));
        assert!(a.contains(r#"NOME-PARA-CITACAO="SILVA, B." ORDEM-DE-AUTORIA="1""#));
        assert!(av.is_empty());
        // fora da lista: entra no fim, com aviso
        r.autores = Some(r#"[{"nome":"Beltrano Silva"}]"#.into());
        let a = autores(&r, &p, &mut av);
        assert!(a.contains(r#"ORDEM-DE-AUTORIA="2" NRO-ID-CNPQ="0000000000000001""#));
        assert_eq!(av.len(), 1);
    }
}

/// Gera o XML com todos os registros de uma pasta real, para validar contra o DTD:
/// LATTES_REAL_DIR=… LATTES_EXPORT_OUT=saida.xml cargo test --lib exporta_dados_reais
#[cfg(test)]
mod real {
    #[test]
    fn exporta_dados_reais() {
        let (Ok(dir), Ok(out)) = (
            std::env::var("LATTES_REAL_DIR"),
            std::env::var("LATTES_EXPORT_OUT"),
        ) else {
            return;
        };
        let root = std::path::Path::new(&dir);
        let conn = rusqlite::Connection::open_with_flags(
            root.join("lattes.db"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap();
        let xml = crate::commands::resolve_xml_path(root, None);
        let p = super::pessoa(&conn, &xml);
        let todos = super::listar(&conn, root, &super::Filtro::default()).unwrap();
        let sel: Vec<(String, i64)> = todos.iter().map(|c| (c.category.clone(), c.id)).collect();
        let (bytes, g) = super::montar(&conn, &sel, &p, super::sequencia_do_xml(&xml)).unwrap();
        std::fs::write(&out, bytes).unwrap();
        // o importador do próprio app relê o arquivo e encontra os mesmos títulos
        let lidos =
            crate::migration::lattes_xml::parse_lattes_xml(std::path::Path::new(&out)).unwrap();
        let norm = crate::migration::lattes_xml::normalize_title;
        let lidos: std::collections::HashSet<String> =
            lidos.iter().map(|x| norm(&x.titulo)).collect();
        let faltam: Vec<&super::Candidato> = todos
            .iter()
            .filter(|c| !lidos.contains(&norm(&c.titulo)))
            .collect();
        eprintln!(
            "RELIDOS {} titulos; nao encontrados {}",
            lidos.len(),
            faltam.len()
        );
        for c in faltam.iter().take(10) {
            eprintln!(
                "  falta {} {} {:?}",
                c.category,
                c.tipo,
                c.titulo.chars().take(50).collect::<String>()
            );
        }
        eprintln!(
            "EXPORT itens={} ignorados={} seq={} avisos={}",
            g.itens,
            g.ignorados,
            g.primeira_sequencia,
            g.avisos.len()
        );
        let ausentes = super::listar(
            &conn,
            root,
            &super::Filtro {
                so_ausentes: true,
                ..Default::default()
            },
        )
        .unwrap();
        eprintln!("AUSENTES {} de {}", ausentes.len(), todos.len());
        for c in ausentes.iter().take(15) {
            eprintln!("  {} {:?} {} | {:?}", c.category, c.ano, c.tipo, c.destino);
        }
    }
}
