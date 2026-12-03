//! Extração de metadados de um PDF (artigo, capítulo…) para acelerar o cadastro.
//!
//! 1. Lê os metadados embutidos (Info/XMP) e o texto das 2 primeiras páginas.
//! 2. Procura o DOI (metadados → 1ª página → 2ª página).
//! 3. Com DOI, consulta a Crossref (título, revista, ano, autores, tipo).
//! 4. Sem DOI ou sem internet, usa o que o PDF informa (título, ano mais citado na 1ª página).
//! 5. Sugere Qualis pelo histórico da mesma revista no banco e detecta duplicatas.

use crate::files::linker::{dice, trigrams};
use crate::migration::lattes_xml::normalize_title;
use pdf_extract::{Document, Object, PlainTextOutput};
use regex::Regex;
use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Duplicate {
    pub id: i64,
    pub titulo: String,
    pub motivo: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct PdfMetadata {
    pub doi: Option<String>,
    pub titulo: Option<String>,
    pub journal: Option<String>,
    pub ano: Option<i64>,
    pub autores: Vec<String>,
    pub volume: Option<String>,
    pub paginas: Option<String>,
    pub editora: Option<String>,
    pub issn: Vec<String>,
    /// tipo Crossref (journal-article, book-chapter…)
    pub crossref_type: Option<String>,
    /// tipo sugerido no vocabulário do app ("Artigos completos"…)
    pub tipo_sugerido: Option<String>,
    pub qualis_sugerido: Option<String>,
    /// "crossref" quando confirmado online; "pdf" quando só do arquivo
    pub fonte: String,
    pub duplicata: Option<Duplicate>,
    pub avisos: Vec<String>,
    pub paginas_pdf: usize,
    /// O PDF é um certificado/declaração (não um artigo): os dados vêm do texto do certificado.
    pub certificado: bool,
    /// Modalidade da apresentação no certificado ("pôster", "oral"...).
    pub modalidade: Option<String>,
}

fn doi_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r#"(?i)\b(10\.\d{4,9}/[^\s"<>{}|\\^`\[\]]+)"#).unwrap())
}

/// Limpa pontuação final e sufixos comuns grudados ao DOI no texto extraído.
pub fn clean_doi(raw: &str) -> String {
    let mut d = raw
        .trim()
        .trim_end_matches(['.', ',', ';', ':', ')', ']', '\'', '"'])
        .to_string();
    // parênteses desbalanceados no fim (ex.: "...(2020)" é válido, "...x)" não)
    while d.ends_with(')') && d.matches('(').count() < d.matches(')').count() {
        d.pop();
    }
    for suf in ["/abstract", "/full", "/pdf", "/epdf", "/meta"] {
        if d.to_lowercase().ends_with(suf) {
            d.truncate(d.len() - suf.len());
        }
    }
    d.to_lowercase()
}

/// Primeiro DOI de um texto (em ordem de aparição).
pub fn find_doi(text: &str) -> Option<String> {
    // junta quebras de linha dentro do DOI ("10.1016/j.cj.\n2026.05.010")
    let joined = text
        .replace("-\n", "-")
        .replace("/\n", "/")
        .replace(".\n", ".");
    doi_re()
        .captures_iter(&joined)
        .map(|c| clean_doi(&c[1]))
        .find(|d| d.len() > 8)
}

/// Ano mais frequente entre 1950 e o ano seguinte ao atual.
pub fn guess_year(text: &str) -> Option<i64> {
    static R: OnceLock<Regex> = OnceLock::new();
    let re = R.get_or_init(|| Regex::new(r"\b(19[5-9]\d|20\d\d)\b").unwrap());
    let max = chrono::Local::now()
        .format("%Y")
        .to_string()
        .parse::<i64>()
        .unwrap_or(2100)
        + 1;
    let mut c: HashMap<i64, usize> = HashMap::new();
    for m in re.captures_iter(text) {
        if let Ok(y) = m[1].parse::<i64>() {
            if y <= max {
                *c.entry(y).or_default() += 1;
            }
        }
    }
    // empate → ano mais recente (data de publicação costuma ser a mais recente da 1ª página)
    c.into_iter()
        .max_by(|a, b| a.1.cmp(&b.1).then(a.0.cmp(&b.0)))
        .map(|(y, _)| y)
}

/// Decodifica string PDF (UTF-16BE com BOM ou PDFDocEncoding≈Latin-1).
fn pdf_string(o: &Object) -> Option<String> {
    let bytes = match o {
        Object::String(b, _) => b.as_slice(),
        Object::Name(b) => b.as_slice(),
        _ => return None,
    };
    let s = if bytes.starts_with(&[0xFE, 0xFF]) {
        let u: Vec<u16> = bytes[2..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&c| u16::from_be_bytes(c))
            .collect();
        String::from_utf16_lossy(&u)
    } else if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        String::from_utf8_lossy(&bytes[3..]).to_string()
    } else {
        bytes.iter().map(|&b| b as char).collect()
    };
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    (!s.is_empty()).then_some(s)
}

fn info_dict(doc: &Document) -> HashMap<String, String> {
    let mut m = HashMap::new();
    let info = doc.trailer.get(b"Info").ok().and_then(|o| match o {
        Object::Reference(id) => doc.get_dictionary(*id).ok(),
        Object::Dictionary(d) => Some(d),
        _ => None,
    });
    if let Some(d) = info {
        for (k, v) in d.iter() {
            if let Some(s) = pdf_string(v) {
                m.insert(String::from_utf8_lossy(k).to_lowercase(), s);
            }
        }
    }
    m
}

/// Títulos de metadados que não são o título real ("Microsoft Word - x.docx", nomes de arquivo…).
fn plausible_title(t: &str) -> bool {
    let l = t.to_lowercase();
    t.chars().filter(|c| c.is_alphabetic()).count() >= 15
        && t.split_whitespace().count() >= 3
        && !l.starts_with("microsoft word")
        && !l.contains(".doc")
        && !l.contains(".pdf")
        && !l.contains(".tex")
        && !l.starts_with("untitled")
        && !l.starts_with("doi:")
        && !doi_re().is_match(t)
}

/// Texto das primeiras `n` páginas (protegido contra pânicos do extrator).
pub fn first_pages_text(doc: &Document, n: u32) -> Vec<String> {
    let mut out = Vec::new();
    for page in 1..=n {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut s = String::new();
            {
                let mut o = PlainTextOutput::new(&mut s);
                pdf_extract::output_doc_page(doc, &mut o, page).map(|_| ())
            }
            .map(|_| s)
        }));
        match r {
            Ok(Ok(s)) => out.push(s),
            _ => break,
        }
    }
    out
}

/// Extração local (sem rede).
pub fn extract_local(bytes: &[u8]) -> Result<PdfMetadata, String> {
    extract_local_with_text(bytes).map(|(md, _)| md)
}

/// Extração local + texto da 1ª página (usado na busca bibliográfica).
pub fn extract_local_with_text(bytes: &[u8]) -> Result<(PdfMetadata, String), String> {
    let mut doc = Document::load_mem(bytes).map_err(|e| format!("PDF ilegível: {}", e))?;
    if doc.is_encrypted() {
        let _ = doc.decrypt("");
    }
    let mut md = PdfMetadata {
        fonte: "pdf".into(),
        paginas_pdf: doc.get_pages().len(),
        ..Default::default()
    };
    let info = info_dict(&doc);
    let pages = first_pages_text(&doc, 2);
    let p1 = pages.first().cloned().unwrap_or_default();

    // XMP: procura DOI declarado (prism:doi, dc:identifier, pdfx:doi) no fluxo de metadados, se não comprimido
    let raw = String::from_utf8_lossy(bytes);
    let xmp_doi = ["prism:doi", "pdfx:doi", "dc:identifier", "crossmark:doi"]
        .iter()
        .find_map(|tag| {
            raw.find(tag)
                .and_then(|i| find_doi(&raw[i..(i + 300).min(raw.len())]))
        });

    md.doi = info
        .get("doi")
        .and_then(|d| find_doi(d))
        .or(xmp_doi)
        .or_else(|| info.get("subject").and_then(|s| find_doi(s)))
        .or_else(|| find_doi(&p1))
        .or_else(|| pages.get(1).and_then(|p| find_doi(p)));

    md.titulo = info.get("title").filter(|t| plausible_title(t)).cloned();
    if let Some(a) = info.get("author").filter(|a| a.len() > 2) {
        md.autores = a
            .split([';', ','])
            .map(|s| s.trim().to_string())
            .filter(|s| s.chars().filter(|c| c.is_alphabetic()).count() >= 3)
            .collect();
    }
    // "Subject" de editoras costuma ser "Revista, vol, páginas. doi:..."
    if let Some(sub) = info.get("subject") {
        let j = sub.split([',', '.']).next().unwrap_or("").trim();
        if j.chars().filter(|c| c.is_alphabetic()).count() >= 4
            && !doi_re().is_match(j)
            && j.len() < 120
        {
            md.journal = Some(j.to_string());
        }
    }
    md.ano = guess_year(&p1);
    if p1.trim().is_empty() {
        md.avisos.push("O PDF não tem texto selecionável (pode ser digitalizado); só os metadados embutidos foram lidos.".into());
    } else if texto_ilegivel(&p1) {
        md.avisos.push("O texto do PDF não pode ser lido (fonte sem mapeamento de caracteres); preencha os campos à mão.".into());
    }
    Ok((md, p1))
}

/// Texto numa linha só: junta as quebras de linha (e as hifenizações) do texto extraído.
fn uma_linha(t: &str) -> String {
    t.replace("-\n", "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// O documento é um certificado/declaração (de apresentação, participação...)?
pub fn eh_certificado(page1: &str) -> bool {
    // numa linha só: "CERTIFICADO\nDE APRESENTAÇÃO" também conta
    let f = crate::db::fold(&uma_linha(&page1.chars().take(3000).collect::<String>()));
    let inicio: String = f.chars().take(400).collect();
    inicio.contains("certificado")
        || inicio.contains("certificate")
        || inicio.contains("declaracao")
        || [
            "certificamos",
            "certifico",
            "certificado de",
            "presente certificado",
            "confere o certificado",
            "declaramos",
            "declaro que",
            "atestamos",
            "certificate of",
            "this is to certify",
            "we certify",
        ]
        .iter()
        .any(|k| f.contains(k))
}

/// "MAICON ISMAEL CECCONELLO" → "Maicon Ismael Cecconello" (nomes em maiúsculas).
fn nome_proprio(n: &str) -> String {
    // quase tudo em maiúsculas (o extrator às vezes rebaixa as acentuadas: "FLáVIO JOSé")
    let letras: Vec<char> = n.chars().filter(|c| c.is_alphabetic()).collect();
    let maius = letras.iter().filter(|c| c.is_uppercase()).count();
    if letras.len() >= 4 && maius * 10 >= letras.len() * 7 {
        title_case_pt(n)
    } else {
        n.to_string()
    }
}

/// Palavras que não aparecem em nomes de pessoas (revistas, instituições, seções, editoras).
const NAO_NOME: &[&str] = &[
    "journal",
    "revista",
    "research",
    "review",
    "editor",
    "editora",
    "editorial",
    "academic",
    "program",
    "programa",
    "graduate",
    "group",
    "grupo",
    "university",
    "universidade",
    "department",
    "departamento",
    "institute",
    "instituto",
    "faculty",
    "faculdade",
    "school",
    "college",
    "center",
    "centre",
    "centro",
    "laboratory",
    "laboratorio",
    "society",
    "sociedade",
    "association",
    "associacao",
    "article",
    "artigo",
    "biotechnology",
    "breeding",
    "science",
    "sciences",
    "ciencia",
    "ciencias",
    "rural",
    "agricultural",
    "agriculture",
    "agronomy",
    "agronomia",
    "llc",
    "inc",
    "ltd",
    "ltda",
    "press",
    "publisher",
    "congress",
    "congresso",
    "simposio",
    "symposium",
    "reuniao",
    "meeting",
    "anais",
    "proceedings",
    "abstract",
    "resumo",
    "keywords",
    "received",
    "accepted",
    "published",
    "copyright",
    "license",
    "licenca",
    "open",
    "access",
    "volume",
    "issue",
    "pages",
];

/// Tira palavras em MAIÚSCULAS do começo de um nome escrito em caixa normal (resto do título
/// grudado: "PEPINEIRO Tiago Olivoto" → "Tiago Olivoto").
fn sem_cauda_maiuscula(n: &str) -> String {
    let w: Vec<&str> = n.split_whitespace().collect();
    let caixa_alta =
        |x: &str| x.chars().filter(|c| c.is_alphabetic()).count() >= 2 && maiusculas_ou_curta(x);
    let mistas = w
        .iter()
        .filter(|x| !caixa_alta(x) && !PARTICULAS.contains(&crate::db::fold(x).as_str()))
        .count();
    if mistas < 2 {
        return n.to_string();
    }
    let k = w.iter().take_while(|x| caixa_alta(x)).count();
    w[k..].join(" ")
}

/// Nome de pessoa plausível: 2 a 8 palavras com inicial maiúscula (partículas à parte), sem
/// iniciais soltas ("K N") e sem terminar em partícula.
fn parece_nome(n: &str, max: usize) -> bool {
    if n.contains(':')
        || n.split_whitespace()
            .any(|x| NAO_NOME.contains(&norm_palavra(x).as_str()))
    {
        return false;
    }
    let w: Vec<&str> = n.split_whitespace().collect();
    let ult = w.last().map(|x| crate::db::fold(x)).unwrap_or_default();
    let grandes: Vec<&&str> = w
        .iter()
        .filter(|x| !PARTICULAS.contains(&crate::db::fold(x).as_str()))
        .collect();
    (2..=max).contains(&w.len())
        && !PARTICULAS.contains(&ult.as_str())
        && grandes.len() >= 2
        && grandes
            .iter()
            .all(|x| x.chars().next().is_some_and(char::is_uppercase))
        && grandes
            .iter()
            .filter(|x| x.chars().filter(|c| c.is_alphabetic()).count() >= 3)
            .count()
            >= 2
}

/// Texto que o extrator não conseguiu decodificar (fonte sem mapeamento de caracteres):
/// a maioria das "palavras" tem um caractere só.
pub fn texto_ilegivel(t: &str) -> bool {
    let toks: Vec<&str> = t.split_whitespace().take(400).collect();
    toks.len() >= 40
        && toks.iter().filter(|w| w.chars().count() == 1).count() * 10 >= toks.len() * 5
}

/// Dados de um certificado de apresentação de trabalho: título, autores, evento, modalidade.
#[derive(Debug, Default, PartialEq)]
pub struct Certificado {
    pub titulo: Option<String>,
    pub autores: Vec<String>,
    pub evento: Option<String>,
    pub modalidade: Option<String>,
    pub ano: Option<i64>,
}

fn limpa_frase(s: &str) -> String {
    s.trim()
        .trim_matches(|c: char| c == ',' || c == ';' || c == ':' || c.is_whitespace())
        .trim_matches(|c| matches!(c, '“' | '”' | '"' | '«' | '»' | '\''))
        .trim()
        .to_string()
}

pub fn ler_certificado(texto: &str) -> Certificado {
    static R: OnceLock<[Regex; 5]> = OnceLock::new();
    let r = R.get_or_init(|| {
        [
            // título: "o trabalho [intitulado] X, de autoria de..." / "...X, foi apresentado"
            Regex::new(r#"(?i)\b(?:trabalho|p[ôo]ster|resumo|artigo|palestra|comunica[çc][ãa]o)\s+(?:intitulad[oa]\s+|denominad[oa]\s+|com\s+o\s+t[íi]tulo\s+|sob\s+o\s+t[íi]tulo\s+|entitled\s+|titled\s+)?:?\s*[“"«]?\s*(.{12,400}?)\s*[”"»]?\s*,?\s+(?:de\s+autoria|dos\s+autores|das\s+autoras|cujos?\s+autor|tendo\s+como\s+autor|by\s+|authored|foi\s+apresentad|was\s+presented|apresentad[oa]\s)"#).unwrap(),
            // autores
            Regex::new(r"(?i)(?:de\s+autoria\s+de|de\s+autoria\s+d[oa]s?|dos\s+autores|das\s+autoras|autores\s*:|autoria\s*:|authored\s+by|\bby)\s*(.{3,700}?)\s*,?\s+(?:foi|was|e\s+apresentad|apresentad)").unwrap(),
            // evento (com a modalidade opcional antes: "na categoria pôster na 69ª Reunião...")
            Regex::new(r"(?i)(?:apresentad[oa]s?|presented)\s+(?:(?:na|em|in\s+the)\s+(?:categoria|modalidade|forma|category|format)\s+(?:de\s+)?([\wÀ-ÿ]+(?:\s+oral)?)\s+)?(?:na|no|nas|nos|durante\s+(?:a|o)|at\s+the|in\s+the)\s+(.{8,400}?)(?:,\s*|\s+)(?:realizad|ocorrid|held|que\s+ocorreu|na\s+forma\s+de|sob\s+a\s+forma|na\s+modalidade|no\s+per[íi]odo|nos\s+dias|de\s+\d{1,2}\s+a\s+\d|em\s+\d{1,2}\s+de\s|em\s+\p{Lu}[\wÀ-ÿ]+\s*[/-]\s*\p{Lu}{2}\b)").unwrap(),
            // modalidade em qualquer lugar
            Regex::new(r"(?i)\b(p[ôo]ster|painel|banner|apresenta[çc][ãa]o\s+oral|comunica[çc][ãa]o\s+oral|oral\s+presentation|forma\s+oral|modalidade\s+oral)\b").unwrap(),
            // título entre aspas (alternativa)
            Regex::new(r#"[“"«]([^”"»]{12,300})[”"»]"#).unwrap(),
        ]
    });
    let t = uma_linha(texto);
    let mut c = Certificado {
        titulo: r[0]
            .captures(&t)
            .map(|m| limpa_frase(&m[1]))
            .or_else(|| r[4].captures(&t).map(|m| limpa_frase(&m[1])))
            .filter(|x| x.split_whitespace().count() >= 3),
        ..Default::default()
    };
    if let Some(m) = r[1].captures(&t) {
        c.autores = m[1]
            .split([',', ';'])
            .flat_map(|p| p.split(" e ").map(str::to_string).collect::<Vec<_>>())
            .flat_map(|p| p.split(" and ").map(str::to_string).collect::<Vec<_>>())
            .map(|n| limpa_frase(&n))
            .filter(|n| parece_nome(n, 8))
            .map(|n| nome_proprio(&n))
            .collect();
    }
    if let Some(m) = r[2].captures(&t) {
        c.evento = Some(limpa_frase(&m[2]))
            .filter(|e| e.chars().filter(|x| x.is_alphabetic()).count() >= 6);
        c.modalidade = m.get(1).map(|x| x.as_str().to_lowercase());
    }
    if c.modalidade.is_none() {
        c.modalidade = r[3].captures(&t).map(|m| {
            let x = crate::db::fold(&m[1]);
            if x.contains("oral") {
                "oral".to_string()
            } else {
                "pôster".to_string()
            }
        });
    } else if let Some(mo) = &c.modalidade {
        if crate::db::fold(mo).starts_with("poster") || mo == "banner" || mo == "painel" {
            c.modalidade = Some("pôster".into());
        }
    }
    // ano da atividade ("no período de 4 a 8 de agosto de 2025"), não o da emissão
    c.ano = crate::classify::extract_fields(&t).ano;
    c
}

/// Tipo do app para um certificado: apresentação de trabalho (ou curso ministrado).
fn tipo_certificado(texto: &str, options: &[String]) -> Option<String> {
    let f = crate::db::fold(texto);
    let pats: &[&str] = if f.contains("ministr") && (f.contains("curso") || f.contains("minicurso"))
    {
        &["curso"]
    } else {
        &["trabalho", "palestra", "apresenta"]
    };
    pats.iter().find_map(|p| {
        options
            .iter()
            .find(|o| crate::db::fold(o).contains(p))
            .cloned()
    })
}

// ---------------------------------------------------------------------------
// Inferência pelo texto da 1ª página (PDF sem DOI e fora da Crossref)
// ---------------------------------------------------------------------------

/// Partículas que podem aparecer em minúsculas dentro de nomes próprios e de títulos.
const PARTICULAS: &[&str] = &[
    "de", "da", "do", "dos", "das", "e", "del", "van", "von", "der", "di", "du", "la", "le", "of",
    "and", "the", "in", "on", "for", "em", "na", "no", "para", "a", "o", "y",
];

/// Termos que indicam que a linha não é o título (afiliação, cabeçalho, seção, licença...).
const NAO_TITULO: &[&str] = &[
    "universi",
    "departament",
    "department",
    "faculdade",
    "faculty",
    "institut",
    "school of",
    "college",
    "centro de",
    "center",
    "centre",
    "laborator",
    "embrapa",
    "@",
    "http",
    "www.",
    "e-mail",
    "email",
    "copyright",
    "©",
    "received",
    "accepted",
    "recebido",
    "aceito",
    "publicado",
    "published",
    "keywords",
    "key words",
    "palavras-chave",
    "abstract",
    "resumo",
    "issn",
    "doi",
    "available online",
    "corresponding",
    "autor correspondente",
    "citation",
    "como citar",
    "article history",
    "article info",
    "journal",
    "revista",
    "vol.",
    "volume",
    "issue",
    "brazil",
    "brasil",
    "licen",
    "creative commons",
    "review article",
    "research article",
    "original article",
    "artigo original",
    "artigo cientifico",
    "introduction",
    "introducao",
    "et al",
    "pp.",
    "páginas",
];

fn palavras_alfa(l: &str) -> Vec<&str> {
    l.split_whitespace()
        .filter(|w| w.chars().any(char::is_alphabetic))
        .collect()
}

/// Linha "de corpo de texto" (justificada, com espaços duplos entre as palavras).
fn eh_corpo(l: &str) -> bool {
    l.trim().matches("  ").count() >= 3
}

fn maiusculas(l: &str) -> bool {
    let letras: Vec<char> = l.chars().filter(|c| c.is_alphabetic()).collect();
    letras.len() >= 8 && letras.iter().filter(|c| c.is_uppercase()).count() * 10 >= letras.len() * 9
}

/// Título provável: a linha (ou duas seguidas) com cara de título, de preferência em
/// maiúsculas e antes do resumo. Linhas cortadas pelo extrator ("...OF PRE") cedem lugar à
/// versão completa que aparece adiante.
pub fn inferir_titulo(p1: &str) -> Option<String> {
    let linhas: Vec<&str> = p1.lines().map(str::trim).collect();
    let fim_cabecalho = linhas
        .iter()
        .position(|l| {
            let f = crate::db::fold(l);
            f.starts_with("abstract")
                || f.starts_with("resumo")
                || f.contains("article info")
                || f.starts_with("introduc")
        })
        .unwrap_or(linhas.len());
    // linha de autores sem vírgulas: vários nomes com o número da afiliação grudado
    // ("Daniel Fumio Hada Júnior1 Carlos Eduardo Assoni2")
    let com_afiliacoes = |l: &str| {
        l.split_whitespace()
            .filter(|w| {
                let mut c = w.chars().rev();
                c.next()
                    .is_some_and(|x| x.is_ascii_digit() || "¹²³⁴⁵⁶⁷⁸⁹*".contains(x))
                    && w.chars().any(char::is_alphabetic)
            })
            .count()
            >= 2
    };
    // `min`: palavras mínimas (a continuação de um título pode ter uma palavra só)
    let aceita = |l: &str, min: usize, letras: usize| {
        let f = crate::db::fold(l);
        let w = palavras_alfa(l).len();
        (min..=35).contains(&w)
            && l.chars().filter(|c| c.is_alphabetic()).count() >= letras
            && !NAO_TITULO.iter().any(|k| f.contains(k))
            && !eh_corpo(l)
            && !com_afiliacoes(l)
            && !l.starts_with(|c: char| c.is_ascii_digit() || c == '*' || c == '¹' || c == '²')
            && l.matches(',').count() < 2
            && !l.ends_with(',')
    };
    let ok = |l: &str| aceita(l, 3, 15);
    // (texto, posição da 1ª aparição, maiúsculas)
    let mut cands: Vec<(String, usize, bool)> = Vec::new();
    let mut i = 0;
    while i < linhas.len() {
        let l = linhas[i];
        if !ok(l) {
            i += 1;
            continue;
        }
        let mut t = l.to_string();
        let caps = maiusculas(l);
        // título em duas linhas: a seguinte no mesmo estilo; com uma linha em branco no meio,
        // só se a continuação começa em minúscula ("…variância em" + "genótipos de…")
        // (até 4 linhas no total)
        let inicio = i;
        for _ in 0..3 {
            let Some(k) = (i + 1..linhas.len().min(i + 3)).find(|&k| !linhas[k].is_empty()) else {
                break;
            };
            let n = linhas[k];
            // linha em branco no meio: só se a continuação começa em minúscula ou se a linha
            // termina em preposição/artigo ("…HÁBITO DE"), que não fecha um título
            let termina_aberta = t
                .split_whitespace()
                .last()
                .is_some_and(|w| PARTICULAS.contains(&crate::db::fold(w).as_str()));
            let continua =
                k == i + 1 || termina_aberta || n.chars().next().is_some_and(char::is_lowercase);
            if continua
                && aceita(n, 1, 3)
                && (maiusculas(n) == caps || (caps && maiusculas_ou_curta(n)))
                && (caps || !t.ends_with('.'))
                && palavras_alfa(&t).len() + palavras_alfa(n).len() <= 35
            {
                t = format!("{} {}", t, n);
                i = k;
            } else {
                break;
            }
        }
        cands.push((t, inicio, caps));
        i += 1;
    }
    // versão cortada → completa (mantém a posição da primeira)
    let norm: Vec<String> = cands.iter().map(|c| normalize_title(&c.0)).collect();
    let mut melhores: Vec<(String, usize, bool)> = Vec::new();
    for (k, c) in cands.iter().enumerate() {
        if norm.iter().enumerate().any(|(j, n)| {
            j != k && n.len() > norm[k].len() && n.starts_with(&norm[k]) && norm[k].len() >= 10
        }) {
            continue;
        }
        let pos = cands
            .iter()
            .enumerate()
            .filter(|(j, _)| norm[k].starts_with(&norm[*j]) && norm[*j].len() >= 10)
            .map(|(_, x)| x.1)
            .min()
            .unwrap_or(c.1);
        if !melhores.iter().any(|m| normalize_title(&m.0) == norm[k]) {
            melhores.push((c.0.clone(), pos, c.2));
        }
    }
    melhores
        .into_iter()
        // depois do resumo, só um título repetido em maiúsculas (o texto corrido não conta)
        .filter(|(_, pos, caps)| *pos < fim_cabecalho || *caps)
        .map(|(t, pos, caps)| {
            let w = palavras_alfa(&t).len() as f64;
            // o título fica no alto da página: cada linha abaixo pesa contra (o texto corrido
            // tem frases longas, mas vem depois do título e dos autores)
            let nota = w.min(16.0)
                + if caps { 6.0 } else { 0.0 }
                + if pos < fim_cabecalho { 5.0 } else { 0.0 }
                - pos as f64 * 0.4;
            (t, nota)
        })
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(t, _)| {
            let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
            // número de nota de rodapé grudado no fim ("…DETERMINADO1")
            static NOTA: OnceLock<Regex> = OnceLock::new();
            NOTA.get_or_init(|| Regex::new(r"(\p{L})[0-9¹²³*]{1,2}$").unwrap())
                .replace(&t, "$1")
                .to_string()
        })
}

/// Continuação em maiúsculas de um título em maiúsculas, mesmo curta ("DETERMINADO1").
fn maiusculas_ou_curta(l: &str) -> bool {
    let letras: Vec<char> = l.chars().filter(|c| c.is_alphabetic()).collect();
    !letras.is_empty() && letras.iter().all(|c| c.is_uppercase())
}

/// Nome de revista com cara de nome próprio (palavras com inicial maiúscula).
fn parece_revista(s: &str) -> bool {
    let w = palavras_alfa(s);
    if !(2..=12).contains(&w.len()) {
        return false;
    }
    let f = crate::db::fold(s);
    if f.contains("http") || f.contains("www") || f.contains('@') {
        return false;
    }
    let grandes: Vec<&&str> = w
        .iter()
        .filter(|x| !PARTICULAS.contains(&crate::db::fold(x).as_str()))
        .collect();
    !grandes.is_empty()
        && grandes
            .iter()
            .filter(|x| x.chars().next().is_some_and(char::is_uppercase))
            .count()
            * 10
            >= grandes.len() * 8
}

/// Revista: a da citação sugerida ("...título”, Revista, v...") ou o nome com "Journal",
/// "Revista", "Annals"... que mais aparece na página.
pub fn inferir_revista(p1: &str) -> Option<String> {
    static R: OnceLock<[Regex; 2]> = OnceLock::new();
    let r = R.get_or_init(|| {
        [
            Regex::new(r#"[”"]\s*[,.]\s*([^,\n;]{5,100}?)\s*(?:,|\bv\.|\bvol\b|\n)"#).unwrap(),
            Regex::new(r"(?i)\b((?:(?:international|brazilian|american|european|african|asian|indian|australian|canadian|chilean|mexican|argentinian|colombian|global|world)\s+)?(?:journal|revista|annals|anais|acta|archives|arquivos|bulletin|boletim|cadernos|semina|ci[êe]ncia|pesquisa|scientia|agronomy|crop|plant|euphytica|genetics|proceedings)\b[^\n,.;:“”\x22()\d]{3,90})").unwrap(),
        ]
    });
    let t = p1.replace("\r", "");
    if let Some(c) = r[0].captures(&t) {
        let j = c[1].trim().to_string();
        if parece_revista(&j) && !eh_corpo(&j) {
            return Some(j);
        }
    }
    let mut cont: Vec<(String, String, usize)> = Vec::new();
    for c in r[1].captures_iter(&t) {
        let j = c[1].split_whitespace().collect::<Vec<_>>().join(" ");
        if !parece_revista(&j) {
            continue;
        }
        let k = crate::db::fold(&j);
        match cont.iter_mut().find(|x| x.0 == k) {
            Some(x) => {
                x.2 += 1;
                // prefere a forma com iniciais maiúsculas à toda em maiúsculas
                if maiusculas(&x.1) && !maiusculas(&j) {
                    x.1 = j;
                }
            }
            None => cont.push((k, j, 1)),
        }
    }
    cont.into_iter().max_by_key(|x| x.2).map(|x| {
        if maiusculas(&x.1) {
            title_case_pt(&x.1)
        } else {
            x.1
        }
    })
}

/// "INTERNATIONAL JOURNAL OF CURRENT RESEARCH" → "International Journal of Current Research".
fn title_case_pt(s: &str) -> String {
    s.split_whitespace()
        .enumerate()
        .map(|(i, w)| {
            let l = w.to_lowercase();
            if i > 0 && PARTICULAS.contains(&crate::db::fold(&l).as_str()) {
                l
            } else {
                let mut c = l.chars();
                c.next()
                    .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                    .unwrap_or_default()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Palavra normalizada para comparar o título com o texto (sem acento, só letras e números).
fn norm_palavra(w: &str) -> String {
    crate::db::fold(w)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Começo de palavra que encerra o bloco de autores (resumo, afiliação, e-mail...).
const FIM_AUTORES: &[&str] = &[
    "resumo",
    "abstract",
    "summary",
    "resumen",
    "introduc",
    "palavraschave",
    "keywords",
    "department",
    "departamento",
    "universidade",
    "university",
    "universidad",
    "faculdade",
    "faculty",
    "instituto",
    "institute",
    "programa",
    "laborator",
    "embrapa",
    "discente",
    "docente",
    "professor",
    "doutorand",
    "mestrand",
    "graduand",
    "posdoutorand",
    "pesquisador",
    "researcher",
    "student",
    "email",
    "correspond",
    "copyright",
    "received",
    "recebido",
    "citation",
    "articleinfo",
    "articlehistory",
];

/// Autores: o trecho logo depois do título (localizado palavra a palavra, sem depender das
/// quebras de linha), até o resumo ou a primeira afiliação, separado nos nomes e sem os
/// números das afiliações ("Tiago Olivoto 1*, Carlos Eduardo Assoni 2" → dois nomes).
/// Também lê depois de um título cortado pelo extrator ("REML / BLUP IN ANALYSIS OF PRE").
pub fn inferir_autores(p1: &str, titulo: &str) -> Vec<String> {
    static SEP: OnceLock<Regex> = OnceLock::new();
    let sep = SEP.get_or_init(|| {
        Regex::new(r"[,;*†‡§¹²³⁴⁵⁶⁷⁸⁹⁰0-9()\[\]]+|\s+and\s+|\s+e\s+|\s+&\s+").unwrap()
    });
    // palavras do texto (originais) e normalizadas, sem as vazias ("/", "–")
    let toks: Vec<(&str, String)> = p1
        .split_whitespace()
        .map(|w| (w, norm_palavra(w)))
        .filter(|(_, n)| !n.is_empty())
        .collect();
    let tit: Vec<String> = titulo
        .split_whitespace()
        .map(norm_palavra)
        .filter(|n| !n.is_empty())
        .collect();
    if tit.len() < 3 || toks.is_empty() {
        return Vec::new();
    }
    let minimo = tit.len().min(5);
    // onde o título termina: cada aparição do começo do título (inteiro ou cortado)
    let mut fins: Vec<usize> = Vec::new();
    for i in 0..toks.len() {
        let k = tit
            .iter()
            .zip(&toks[i..])
            .take_while(|(a, b)| *a == &b.1)
            .count();
        if k >= minimo {
            fins.push(i + k);
        }
    }
    // título digitado diferente no começo: procura o fim dele (as últimas palavras)
    if fins.is_empty() {
        for n in (3..=tit.len().min(6)).rev() {
            let suf = &tit[tit.len() - n..];
            for i in 0..toks.len().saturating_sub(n - 1) {
                if toks[i..i + n].iter().map(|t| &t.1).eq(suf.iter()) {
                    fins.push(i + n);
                }
            }
            if !fins.is_empty() {
                break;
            }
        }
    }
    static ABNT: OnceLock<Regex> = OnceLock::new();
    let abnt = ABNT.get_or_init(|| {
        Regex::new(r"\b(\p{Lu}[\p{Lu}'´’\-]+(?:\s+\p{Lu}[\p{Lu}'´’\-]+)*),\s*(\p{Lu}\p{Ll}[\p{L}'´’\-]*(?:\s+(?:(?:d[aeo]s?|e)\s+)?\p{Lu}\p{Ll}[\p{L}'´’\-]*)*)").unwrap()
    });
    let mut out: Vec<String> = Vec::new();
    for fim in fins {
        let mut bloco: Vec<&str> = Vec::new();
        // texto corrido começou: várias palavras seguidas em minúsculas (fora as partículas)
        let mut minusculas = 0;
        for (w, n) in toks.iter().skip(fim).take(160) {
            let sem_num: String = n
                .trim_start_matches(|c: char| c.is_ascii_digit())
                .to_string();
            if w.contains('@') || FIM_AUTORES.iter().any(|k| sem_num.starts_with(k)) {
                break;
            }
            if w.chars().next().is_some_and(char::is_lowercase)
                && !PARTICULAS.contains(&crate::db::fold(w).as_str())
            {
                minusculas += 1;
                if minusculas >= 4 {
                    // tira as palavras do começo da frase que já entraram
                    bloco.truncate(bloco.len().saturating_sub(minusculas + 3));
                    break;
                }
            } else if w.chars().next().is_some_and(char::is_uppercase) {
                minusculas = 0;
            }
            bloco.push(w);
        }
        // formato ABNT "SOBRENOME, Nome Meio¹" → "Nome Meio Sobrenome;"
        let texto = abnt
            .replace_all(&bloco.join(" "), |c: &regex::Captures| {
                // o sobrenome vai para o fim: "DA SILVA" → "da Silva"
                let sob = title_case_pt(&format!("x {}", &c[1]));
                format!("; {} {};", &c[2], &sob[2..])
            })
            .to_string();
        for nome in sep.split(&texto) {
            let nome = sem_cauda_maiuscula(nome.trim().trim_matches(|c: char| !c.is_alphabetic()));
            let nome = nome.as_str();
            if parece_nome(nome, 6)
                && out.len() < 60
                && !out
                    .iter()
                    .any(|o| crate::db::fold(o) == crate::db::fold(nome))
            {
                out.push(nome_proprio(nome));
            }
        }
    }
    out
}

/// ISSN, volume, número e páginas declarados no texto.
fn inferir_publicacao(p1: &str, md: &mut PdfMetadata) {
    static R: OnceLock<[Regex; 4]> = OnceLock::new();
    let r = R.get_or_init(|| {
        [
            Regex::new(r"(?i)\b(?:e-?|p-?|online\s+|print\s+)?ISSN\s*(?:\(\w+\))?\s*[:\-–]?\s*(\d{4}\s*-?\s*\d{3}[\dXx])").unwrap(),
            Regex::new(r"(?i)\b(?:vol(?:ume)?\.?|v\.)\s*(\d{1,4})\b").unwrap(),
            Regex::new(r"(?i)\b(?:issue|n[º°o]?\.|num(?:ber|ero|\.)?|fasc\.?)\s*,?\s*(\d{1,3})\b").unwrap(),
            Regex::new(r"(?i)\b(?:pp?\.|p[áa]ginas?|pages?)\s*(\d{1,5})\s*[-–]\s*(\d{1,5})\b").unwrap(),
        ]
    });
    if md.issn.is_empty() {
        for c in r[0].captures_iter(p1) {
            if let Some(i) = crate::qualis::normalize_issn(&c[1]) {
                if !md.issn.contains(&i) {
                    md.issn.push(i);
                }
            }
        }
    }
    if md.volume.is_none() {
        md.volume = r[1].captures(p1).map(|c| match r[2].captures(p1) {
            Some(n) => format!("{}({})", &c[1], &n[1]),
            None => c[1].to_string(),
        });
    }
    if md.paginas.is_none() {
        md.paginas = r[3].captures(p1).map(|c| format!("{}-{}", &c[1], &c[2]));
    }
}

/// Preenche (só o que falta) título, revista, autores, ISSN e volume a partir do texto.
/// Devolve os campos inferidos, para o aviso.
pub fn inferir_do_texto(md: &mut PdfMetadata, p1: &str) -> Vec<&'static str> {
    let mut feitos = Vec::new();
    if p1.trim().is_empty() || texto_ilegivel(p1) {
        return feitos;
    }
    if md.titulo.is_none() {
        md.titulo = inferir_titulo(p1);
        if md.titulo.is_some() {
            feitos.push("título");
        }
    }
    if md.journal.is_none() {
        md.journal = inferir_revista(p1);
        if md.journal.is_some() {
            feitos.push("revista");
        }
    }
    if md.autores.is_empty() {
        if let Some(t) = md.titulo.clone() {
            md.autores = inferir_autores(p1, &t);
            if !md.autores.is_empty() {
                feitos.push("autores");
            }
        }
    }
    let antes = md.issn.len();
    inferir_publicacao(p1, md);
    if md.issn.len() > antes {
        feitos.push("ISSN");
    }
    feitos
}

/// Autores de uma produção já cadastrada, lidos do comprovante: pela Crossref quando há DOI
/// (do registro ou do PDF), do texto do certificado, ou das linhas abaixo do título na 1ª
/// página (com o título do registro, que é mais confiável que o inferido).
/// Devolve (autores, fonte, aviso).
pub fn autores_do_comprovante(
    bytes: Option<&[u8]>,
    titulo: Option<&str>,
    doi: Option<&str>,
    online: bool,
) -> (Vec<String>, &'static str, Option<String>) {
    let local = bytes.map(extract_local_with_text);
    let (md, p1) = match &local {
        Some(Ok((md, p1))) => (Some(md), p1.as_str()),
        _ => (None, ""),
    };
    let mut aviso = match &local {
        Some(Err(e)) => Some(e.clone()),
        _ => None,
    };
    // 1) Crossref pelo DOI
    let doi = doi
        .map(clean_doi)
        .filter(|d| d.starts_with("10."))
        .or_else(|| md.and_then(|m| m.doi.clone()));
    if let (Some(d), true) = (doi.as_deref(), online) {
        match crossref(d) {
            Ok(m) => {
                let mut tmp = PdfMetadata::default();
                merge_crossref(&mut tmp, &m);
                if !tmp.autores.is_empty() {
                    return (tmp.autores, "crossref", None);
                }
            }
            Err(e) => aviso = Some(e),
        }
    }
    if p1.trim().is_empty() {
        if bytes.is_some() && aviso.is_none() {
            aviso = Some("o PDF não tem texto selecionável".into());
        }
        return (
            Vec::new(),
            "",
            aviso.or(Some("sem comprovante PDF nem DOI".into())),
        );
    }
    if texto_ilegivel(p1) {
        return (
            Vec::new(),
            "",
            Some("o texto do PDF não pode ser lido (fonte sem mapeamento de caracteres); digite os autores".into()),
        );
    }
    // 2) certificado
    if eh_certificado(p1) {
        let c = ler_certificado(p1);
        if !c.autores.is_empty() {
            return (c.autores, "certificado", None);
        }
    }
    // 3) linhas abaixo do título
    let t = titulo
        .filter(|t| t.trim().len() >= 10)
        .map(str::to_string)
        .or_else(|| inferir_titulo(p1));
    let mut autores = t
        .as_deref()
        .map(|t| inferir_autores(p1, t))
        .unwrap_or_default();
    if autores.is_empty() {
        if let Some(t2) = inferir_titulo(p1) {
            autores = inferir_autores(p1, &t2);
        }
    }
    if autores.is_empty() {
        return (
            Vec::new(),
            "",
            Some(aviso.unwrap_or_else(|| "autores não encontrados no texto do PDF".into())),
        );
    }
    (autores, "pdf", None)
}

/// Tipo pelo formato do documento, quando a Crossref não informa: com revista ou com 5 páginas
/// ou mais, artigo completo; 2 a 4 páginas, resumo expandido; 1 página, resumo simples.
fn inferir_tipo(md: &PdfMetadata, p1: &str, options: &[String]) -> Option<(String, String)> {
    let f = crate::db::fold(p1);
    let n = md.paginas_pdf;
    let tem_revista = md.journal.is_some() || !md.issn.is_empty();
    let estrutura = (f.contains("abstract") || f.contains("resumo"))
        && (f.contains("introduc") || f.contains("keywords") || f.contains("palavras-chave"));
    let (pats, motivo): (&[&str], String) =
        if (tem_revista && n >= 3) || (n >= 5 && estrutura) || n >= 8 {
            (
                &["artigos completos", "artigo"],
                format!(
                    "{} páginas{}",
                    n,
                    if tem_revista { ", em periódico" } else { "" }
                ),
            )
        } else if (2..=4).contains(&n) {
            (&["resumos expandidos", "resumo"], format!("{} páginas", n))
        } else if n == 1 {
            (&["resumos simples", "resumo"], "1 página".into())
        } else {
            return None;
        };
    pats.iter()
        .find_map(|p| {
            options
                .iter()
                .find(|o| crate::db::fold(o).contains(p))
                .cloned()
        })
        .map(|t| (t, motivo))
}

/// Sem DOI: busca bibliográfica na Crossref com o título (ou o começo da 1ª página).
/// Só aceita um resultado cujo título esteja de fato no PDF — evita casar com o artigo errado.
pub fn crossref_search(
    titulo: Option<&str>,
    page1: &str,
    ano: Option<i64>,
) -> Result<Option<Value>, String> {
    let head: String = page1
        .split_whitespace()
        .take(60)
        .collect::<Vec<_>>()
        .join(" ");
    let query = titulo.map(String::from).unwrap_or(head);
    if query.chars().filter(|c| c.is_alphabetic()).count() < 15 {
        return Ok(None);
    }
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(8))
        .build();
    let v = agent
        .get("https://api.crossref.org/works")
        .query("query.bibliographic", &query)
        .query("rows", "5")
        .query("select", "DOI,title,subtitle,container-title,issued,published-print,published-online,author,type,volume,page,publisher,ISSN")
        .set("User-Agent", concat!("LattesManager/", env!("CARGO_PKG_VERSION")));
    let v = call_json(v)?;
    let p1n = normalize_title(page1);
    let p1f = crate::db::fold(page1);
    let tt = titulo.map(trigrams);
    let hits: Vec<&Value> = v["message"]["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|it| {
            let Some(t) = first_str(&it["title"]) else {
                return false;
            };
            let tn = normalize_title(&t);
            let titulo_ok = tn.len() >= 20
                && (p1n.contains(&tn)
                    || tt
                        .as_ref()
                        .map(|x| dice(x, &trigrams(&t)) >= 0.85)
                        .unwrap_or(false));
            titulo_ok && autores_no_pdf(it, &p1f) && ano_compativel(it, ano)
        })
        .collect();
    // mesmo título como preprint e como artigo: fica com a versão publicada
    let hit = hits
        .iter()
        .find(|it| it["type"].as_str() != Some("posted-content"))
        .or(hits.first());
    Ok(hit.map(|v| (*v).clone()))
}

/// Com o texto do PDF, pelo menos um sobrenome dos autores do resultado precisa aparecer nele
/// (um título genérico, como o nome de um evento, casa com registros de outra coisa).
fn autores_no_pdf(it: &Value, p1f: &str) -> bool {
    if p1f.trim().is_empty() {
        return true;
    }
    let fams: Vec<String> = it["author"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| a["family"].as_str())
        .map(crate::db::fold)
        .filter(|f| f.chars().filter(|c| c.is_alphabetic()).count() >= 3)
        .collect();
    !fams.is_empty() && fams.iter().any(|f| p1f.contains(f.as_str()))
}

/// O ano do resultado não pode estar longe do ano lido no PDF.
fn ano_compativel(it: &Value, ano: Option<i64>) -> bool {
    let Some(a) = ano else { return true };
    let y = ["published-print", "published-online", "issued"]
        .iter()
        .find_map(|k| it[*k]["date-parts"][0][0].as_i64());
    y.is_none_or(|y| (y - a).abs() <= 2)
}

/// Consulta a Crossref para um DOI (timeout curto; sem dados pessoais na requisição).
pub fn crossref(doi: &str) -> Result<Value, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(8))
        .build();
    let url = format!("https://api.crossref.org/works/{}", urlencode(doi));
    let v = call_json(agent.get(&url).set(
        "User-Agent",
        concat!("LattesManager/", env!("CARGO_PKG_VERSION")),
    ))?;
    Ok(v["message"].clone())
}

/// Executa a requisição; repete uma vez se a Crossref pedir para esperar (429/503).
fn call_json(req: ureq::Request) -> Result<Value, String> {
    let mut tries = 0;
    loop {
        tries += 1;
        match req.clone().call() {
            Ok(r) => {
                return r
                    .into_json()
                    .map_err(|e| format!("Resposta inválida da Crossref ({})", e))
            }
            Err(ureq::Error::Status(code @ (429 | 503), _)) if tries < 3 => {
                let _ = code;
                std::thread::sleep(Duration::from_millis(1500 * tries));
            }
            Err(ureq::Error::Status(404, _)) => return Err("DOI não encontrado na Crossref".into()),
            Err(ureq::Error::Status(429, _)) => {
                return Err("Crossref ocupada no momento — tente de novo em instantes".into())
            }
            Err(ureq::Error::Status(code, _)) => {
                return Err(format!("Crossref respondeu com erro {}", code))
            }
            Err(ureq::Error::Transport(_)) => {
                return Err("sem conexão com a Crossref (internet indisponível?)".into())
            }
        }
    }
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z'
            | b'a'..=b'z'
            | b'0'..=b'9'
            | b'-'
            | b'_'
            | b'.'
            | b'~'
            | b'/'
            | b'('
            | b')'
            | b';'
            | b':' => (b as char).to_string(),
            _ => format!("%{:02X}", b),
        })
        .collect()
}

fn first_str(v: &Value) -> Option<String> {
    let s = match v {
        Value::Array(a) => a.first()?.as_str()?.to_string(),
        Value::String(s) => s.clone(),
        _ => return None,
    };
    let s = crate::migration::lattes_xml::clean_text(&s);
    (!s.is_empty()).then_some(s)
}

/// Aplica a resposta da Crossref sobre os metadados locais.
pub fn merge_crossref(md: &mut PdfMetadata, m: &Value) {
    if let Some(t) = first_str(&m["title"]) {
        md.titulo = Some(match first_str(&m["subtitle"]) {
            Some(sub) if !t.contains(&sub) => format!("{}: {}", t, sub),
            _ => t,
        });
    }
    md.journal = first_str(&m["container-title"]).or(md.journal.take());
    for k in [
        "published-print",
        "published-online",
        "issued",
        "published",
        "created",
    ] {
        if let Some(y) = m[k]["date-parts"][0][0].as_i64() {
            md.ano = Some(y);
            break;
        }
    }
    if let Some(a) = m["author"].as_array() {
        let names: Vec<String> = a
            .iter()
            .filter_map(|p| {
                let fam = p["family"].as_str().or(p["name"].as_str())?;
                Some(match p["given"].as_str() {
                    Some(g) => format!("{} {}", g, fam),
                    None => fam.to_string(),
                })
            })
            .collect();
        if !names.is_empty() {
            md.autores = names;
        }
    }
    md.volume = m["volume"].as_str().map(String::from);
    md.paginas = m["page"].as_str().map(String::from);
    md.editora = m["publisher"].as_str().map(String::from);
    md.issn = m["ISSN"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    md.crossref_type = m["type"].as_str().map(String::from);
    md.fonte = "crossref".into();
}

/// Tipo do app a partir do tipo Crossref, escolhendo entre as opções cadastradas.
pub fn suggest_tipo(crossref_type: Option<&str>, options: &[String]) -> Option<String> {
    let pats: &[&str] = match crossref_type? {
        "journal-article" => &["artigos completos", "artigo"],
        "book-chapter" | "book-section" | "book-part" => &["capítulo", "capitulo"],
        "book" | "monograph" | "edited-book" | "reference-book" => &["livro"],
        "proceedings-article" => &["resumos completos", "trabalhos completos", "resumo"],
        "posted-content" => &["artigos aceitos", "artigo"],
        _ => return None,
    };
    pats.iter().find_map(|p| {
        options
            .iter()
            .find(|o| o.to_lowercase().contains(p))
            .cloned()
    })
}

/// Qualis mais recente já atribuído à mesma revista no banco.
pub fn suggest_qualis(conn: &Connection, journal: &str) -> Option<String> {
    let key = normalize_title(journal);
    if key.len() < 4 {
        return None;
    }
    let mut st = conn
        .prepare("SELECT journal, qualis FROM producoes WHERE qualis IS NOT NULL AND TRIM(qualis) <> '' AND journal IS NOT NULL ORDER BY ano DESC, id DESC")
        .ok()?;
    let rows = st
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .ok()?;
    let found = rows
        .flatten()
        .find(|(j, _)| normalize_title(j) == key)
        .map(|(_, q)| q.trim().to_uppercase());
    found
}

/// Produção já cadastrada com o mesmo DOI ou título quase idêntico.
pub fn find_duplicate(
    conn: &Connection,
    doi: Option<&str>,
    titulo: Option<&str>,
) -> Option<Duplicate> {
    let mut st = conn
        .prepare("SELECT id, COALESCE(titulo, ''), COALESCE(identifier, '') FROM producoes")
        .ok()?;
    let rows: Vec<(i64, String, String)> = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .ok()?
        .flatten()
        .collect();
    if let Some(d) = doi {
        if let Some((id, t, _)) = rows
            .iter()
            .find(|(_, _, ident)| ident.to_lowercase().contains(d))
        {
            return Some(Duplicate {
                id: *id,
                titulo: t.clone(),
                motivo: "mesmo DOI".into(),
            });
        }
    }
    let t = titulo?;
    let tt = trigrams(t);
    if tt.len() < 12 {
        return None;
    }
    rows.iter()
        .map(|(id, ti, _)| (id, ti, dice(&tt, &trigrams(ti))))
        .filter(|(_, _, s)| *s >= 0.9)
        .max_by(|a, b| a.2.total_cmp(&b.2))
        .map(|(id, ti, s)| Duplicate {
            id: *id,
            titulo: ti.clone(),
            motivo: format!("título {}% igual", (s * 100.0).round()),
        })
}

/// Fluxo completo: PDF → (Crossref) → sugestões do banco.
pub fn extract(
    bytes: &[u8],
    conn: &Connection,
    tipo_options: &[String],
    online: bool,
) -> Result<PdfMetadata, String> {
    let mut md = extract_remote(bytes, tipo_options, online)?;
    enrich_from_db(conn, &mut md);
    Ok(md)
}

/// Sugestões que dependem do banco (Qualis da revista, duplicatas). Rápido; feito com o banco travado.
pub fn enrich_from_db(conn: &Connection, md: &mut PdfMetadata) {
    // Qualis oficial da CAPES (tabela importada) tem prioridade sobre o histórico do banco;
    // num certificado, o "periódico" é o nome do evento, que não tem Qualis
    md.qualis_sugerido = if md.certificado {
        None
    } else {
        crate::qualis::lookup(conn, &md.issn, md.journal.as_deref())
            .map(|e| e.estrato)
            .or_else(|| md.journal.as_deref().and_then(|j| suggest_qualis(conn, j)))
    };
    md.duplicata = find_duplicate(conn, md.doi.as_deref(), md.titulo.as_deref());
}

/// PDF + Crossref, sem tocar no banco (pode levar alguns segundos com rede).
pub fn extract_remote(
    bytes: &[u8],
    tipo_options: &[String],
    online: bool,
) -> Result<PdfMetadata, String> {
    let (mut md, p1) = extract_local_with_text(bytes)?;
    // certificado (de apresentação de trabalho, participação...): não tem DOI e não está na
    // Crossref; os dados vêm do texto do próprio certificado
    if md.doi.is_none() && eh_certificado(&p1) {
        let c = ler_certificado(&p1);
        md.certificado = true;
        if c.titulo.is_some() {
            md.titulo = c.titulo;
        }
        if !c.autores.is_empty() {
            md.autores = c.autores;
        }
        md.journal = c.evento.or(md.journal.take());
        md.ano = c.ano.or(md.ano);
        md.modalidade = c.modalidade;
        md.tipo_sugerido = tipo_certificado(&p1, tipo_options);
        md.avisos.push(
            "O PDF é um certificado: título, autores, evento e ano foram lidos do texto dele (sem consultar a Crossref) — confira."
                .into(),
        );
        return Ok(md);
    }
    // sem DOI: o que der para tirar do texto (ajuda também a busca na Crossref pelo título)
    let inferidos = if md.doi.is_none() {
        inferir_do_texto(&mut md, &p1)
    } else {
        Vec::new()
    };
    match (md.doi.clone(), online) {
        (Some(doi), true) => match crossref(&doi) {
            Ok(m) => merge_crossref(&mut md, &m),
            Err(e) => md
                .avisos
                .push(format!("{} — usando apenas os dados do PDF.", e)),
        },
        (None, true) => {
            match crossref_search(md.titulo.as_deref(), &p1, md.ano) {
                Ok(Some(m)) => {
                    md.doi = m["DOI"].as_str().map(|d| d.to_lowercase());
                    merge_crossref(&mut md, &m);
                    md.avisos.push("O DOI não estava no PDF; foi encontrado na Crossref pelo título — confira.".into());
                }
                Ok(None) => md.avisos.push(
                    "DOI não encontrado no PDF nem na Crossref; preencha os campos que faltarem."
                        .into(),
                ),
                Err(e) => md.avisos.push(format!("DOI não encontrado no PDF; {}.", e)),
            }
        }
        (None, false) => md
            .avisos
            .push("DOI não encontrado no PDF; preencha os campos que faltarem.".into()),
        (Some(_), false) => {}
    }
    md.tipo_sugerido = suggest_tipo(md.crossref_type.as_deref(), tipo_options);
    if md.fonte != "crossref" {
        if !inferidos.is_empty() {
            md.avisos.push(format!(
                "Sem DOI: {} inferido(s) pelo texto da 1ª página — confira.",
                inferidos.join(", ")
            ));
        }
        if md.tipo_sugerido.is_none() {
            if let Some((t, motivo)) = inferir_tipo(&md, &p1, tipo_options) {
                md.avisos.push(format!(
                    "Tipo “{}” sugerido pelo formato do documento ({}).",
                    t, motivo
                ));
                md.tipo_sugerido = Some(t);
            }
        }
    }
    Ok(md)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_and_cleans_dois() {
        assert_eq!(
            find_doi("Available: https://doi.org/10.1016/j.cj.2026.05.010."),
            Some("10.1016/j.cj.2026.05.010".into())
        );
        assert_eq!(
            find_doi("doi:10.1111/jph.70414)"),
            Some("10.1111/jph.70414".into())
        );
        assert_eq!(
            find_doi("DOI 10.1007/s10681-025-03513-8\nnext"),
            Some("10.1007/s10681-025-03513-8".into())
        );
        assert_eq!(
            find_doi("10.1590/0103-8478cr20190123/abstract"),
            Some("10.1590/0103-8478cr20190123".into())
        );
        assert_eq!(find_doi("sem doi aqui"), None);
    }

    #[test]
    fn le_certificado_de_apresentacao() {
        let t = "CERTIFICADO DE APRESENTAÇÃO\nCertificamos que o trabalho Protocolo para contagem automatizada de cápsulas de linhaça utilizando o\npacote R pliman, de autoria de Lalesca Dadam Gomes, Carlos Eduardo Forcelini Assoni, Kenji da Cruz\nKonno, Luiz Paulo da Silva, Matheus Lopes Machado, Leonardo Talavera Campos, Tiago Olivoto, foi\napresentado na categoria pôster na 69ª Reunião Anual da Região Brasileira da Sociedade Internacional\nde Biometria (RBras) e no 21° Simpósio de Estatística Aplicada à Experimentação Agronômica\n(SEAGRO), realizados em Vitória/ES, no período de 4 a 8 de agosto de 2025.\nVitória/ES, 08 de agosto de 2025\nCódigo de autenticação:ICNSKWBuqwEQjS0KB3m4BdqEiQ5Xes";
        assert!(eh_certificado(t));
        let c = ler_certificado(t);
        assert_eq!(
            c.titulo.as_deref(),
            Some("Protocolo para contagem automatizada de cápsulas de linhaça utilizando o pacote R pliman")
        );
        assert_eq!(c.autores.len(), 7, "{:?}", c.autores);
        assert_eq!(c.autores[0], "Lalesca Dadam Gomes");
        assert_eq!(c.autores[2], "Kenji da Cruz Konno");
        assert_eq!(c.autores[6], "Tiago Olivoto");
        assert_eq!(
            c.evento.as_deref(),
            Some("69ª Reunião Anual da Região Brasileira da Sociedade Internacional de Biometria (RBras) e no 21° Simpósio de Estatística Aplicada à Experimentação Agronômica (SEAGRO)")
        );
        assert_eq!(c.modalidade.as_deref(), Some("pôster"));
        assert_eq!(c.ano, Some(2025));
        let opts: Vec<String> = [
            "Artigos completos",
            "Resumos simples",
            "Trabalhos/palestras",
            "Cursos",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            tipo_certificado(t, &opts).as_deref(),
            Some("Trabalhos/palestras")
        );
        assert!(!eh_certificado(
            "Abstract. We propose a protocol for counting capsules"
        ));
    }

    #[test]
    fn autores_em_formatos_reais() {
        // título em duas linhas com linha em branco no meio; números de afiliação em linhas soltas
        let p1 = "\n\n  Dissimilaridade genética e componentes de variância em \n\ngenótipos de linhaça dourada e marrom \n\nTiago Olivoto\n1*, Carlos Eduardo Forcelini Assoni\n2 , Lalesca Dadam Gomes2, Luiz Paulo \nda Silva\n2, Matheus Lopes Machado2, Kenji da Cruz Konno2, Isabela Martins Ghizoni\n2, \nMaria Laura Faustino Monteiro\n2, Kamilly Vitória Siqueira Tonet2, Leonardo Talavera \nCampos3, Analu Mantovani\n4 \n\n \nResumo \n \nA  linhaça  (Linum usitatissimum L.) é uma cultura de crescente interesse agronômico e \n2 Discente do curso de Agronomia, Universidade Federal de Santa Catarina.";
        assert_eq!(
            inferir_titulo(p1).as_deref(),
            Some("Dissimilaridade genética e componentes de variância em genótipos de linhaça dourada e marrom")
        );
        let a = inferir_autores(p1, "Dissimilaridade genética e componentes de variância em genótipos de linhaça dourada e marrom");
        assert_eq!(a.len(), 11, "{a:?}");
        assert_eq!(a[3], "Luiz Paulo da Silva");
        assert_eq!(a[9], "Leonardo Talavera Campos");
        assert_eq!(a[10], "Analu Mantovani");

        // ABNT "SOBRENOME, Nome¹", um por linha, até o RESUMO
        let p2 = "CENTRO UNIVERSITÁRIO IDEAU \nCULTIVO DE RÚCULA COM APLICAÇÃO DE PENERGETIC® \n  BARRIQUELO, Anderson1* \nCECCONELLO, Maicon Ismael¹ \nDA SILVA, Joel Rodrigues² \nOLIVOTO, Tiago² \nRESUMO:  Com  a  crescente  demanda  de  produtos";
        let a = inferir_autores(p2, "Cultivo de rúcula com aplicação de Penergetic");
        assert_eq!(
            a,
            vec![
                "Anderson Barriquelo",
                "Maicon Ismael Cecconello",
                "Joel Rodrigues da Silva",
                "Tiago Olivoto"
            ]
        );

        // título em maiúsculas com a última linha curta e nota de rodapé; autores com ";"
        let p3 = "  1\n\nQUALIDADE FISIOLÓGICA DE SEMENTES DE SOJA COM HÁBITO DE \n\nCRESCIMENTO DETERMINADO1 \n\nAntonio David Bortoluzi Silva2; Tiago Olivoto3; Ivan Ricardo Carvalho4; \nAlexsander Rigatti5, Andrei Lunkes6; Maicon Nardino7; Mauricio Horbach \nBarbosa8; Velci Queiróz de Souza9 \n\nRESUMO \nA  qualidade  fisiológica";
        assert_eq!(
            inferir_titulo(p3).as_deref(),
            Some("QUALIDADE FISIOLÓGICA DE SEMENTES DE SOJA COM HÁBITO DE CRESCIMENTO DETERMINADO")
        );
        let a = inferir_autores(p3, &inferir_titulo(p3).unwrap());
        assert_eq!(a.len(), 8, "{a:?}");
        assert_eq!(a[6], "Mauricio Horbach Barbosa");

        // autores sem vírgulas, só com os números das afiliações (não é o título)
        let p4 = " A paleta genética da linhaça: um mergulho na diversidade de cor auxiliado por métodos \nmultivariados \nDaniel Fumio Hada Júnior1 Carlos Eduardo Forcelini Assoni2 Felipe Rosauro de Matheus Bustamante3 \nKamilly Siqueira Tonet4 José Eduardo Pimentel e Silva5 Matheus Lopes Machado6 Tiago Olivoto7 \nResumo \nA  quantificação";
        let t = inferir_titulo(p4).unwrap();
        assert!(
            t.starts_with("A paleta genética") && t.ends_with("multivariados"),
            "{t}"
        );
        let a = inferir_autores(p4, &t);
        assert_eq!(
            a.first().map(String::as_str),
            Some("Daniel Fumio Hada Júnior")
        );
        assert!(a.iter().any(|x| x == "Tiago Olivoto"));

        // nada de revista/instituição como autor, nem iniciais soltas
        assert!(!parece_nome("American Journal of Agricultural Research", 8));
        assert!(!parece_nome("Academic Editor: Walter Chitarra", 8));
        assert!(!parece_nome("K N", 8));
        assert_eq!(
            sem_cauda_maiuscula("PEPINEIRO Tiago Olivoto"),
            "Tiago Olivoto"
        );
        assert_eq!(sem_cauda_maiuscula("Maria Inês DIEL"), "Maria Inês DIEL");
        assert_eq!(nome_proprio("FLáVIO JOSé NOSKOSKI"), "Flávio José Noskoski");

        // texto de fonte sem mapeamento de caracteres
        assert!(texto_ilegivel(
            &"˘ ˇ ˆ ˙ ˝ ˛ ˚ ! # $ % & ' ( ) * + , - . / 0 1 2 3 ".repeat(4)
        ));
        assert!(!texto_ilegivel(p1));
    }

    #[test]
    fn autores_do_comprovante_sem_rede() {
        let (a, f, aviso) =
            autores_do_comprovante(None, Some("Título qualquer de teste"), None, false);
        assert!(a.is_empty() && f.is_empty() && aviso.is_some());
        // PDF real do usuário, se estiver na máquina
        let p = r"C:\Users\tiago\Documents\artigos\testtas.pdf";
        if let Ok(bytes) = std::fs::read(p) {
            let (a, f, _) = autores_do_comprovante(
                Some(&bytes),
                Some("REML / BLUP in analysis of pre-commercial simple maize hybrid"),
                None,
                false,
            );
            assert_eq!(f, "pdf");
            assert!(a.iter().any(|x| x == "Tiago Olivoto"), "{a:?}");
        }
    }

    #[test]
    fn infere_artigo_sem_doi_pelo_texto() {
        // texto como o extrator devolve um PDF impresso pelo Foxit: linhas cortadas e repetidas
        let p1 = "\n\nREML / BLUP IN ANALYSIS OF PRE\n\n*1Maicon Nardino,2Diego Baretta,\nPelegrin, 2Mauricio Ferrari,4Vinicius Jardel Szareski,\nCaron,3Denise Schmidt,\n\n1Department of Mathematics and Statistics, Federal University of Pelotas, Capã\n\nARTICLE INFO                                          ABSTRACT\n\nAdoption of mixed models that estimate genetic parameters and predicted genotypic values correctly \nare  important  in  increasing  the  efficiency  of  breeding  programs,  as  decision\nINTRODUCTION \nISSN: 0975-833X \nCitation: Maicon Nardino, Diego Baretta, Ivan Ricardo Carvalho,\ncommercial simple maize hybrid”, International Journal of Current Research\n\nREVIEW ARTICLE \n \nREML / BLUP IN ANALYSIS OF PRE-COMMERCIAL SIMPLE MAIZE HYBRID\n \nDiego Baretta,2Ivan Ricardo Carvalho,3Tiago Olivoto,\nVinicius Jardel Szareski,5Valmor Antonio Konflaz,\nDenise Schmidt,1Willian Silva Barros,6Velci Queiróz de Souza\n \nDepartment of Mathematics and Statistics, Federal University of Pelotas, Capã\nInternational Journal of Current Research\nVol. 8, Issue, 07, pp.xxxxx, July, 2016";
        let mut md = PdfMetadata {
            paginas_pdf: 6,
            ..Default::default()
        };
        let feitos = inferir_do_texto(&mut md, p1);
        assert_eq!(
            md.titulo.as_deref(),
            Some("REML / BLUP IN ANALYSIS OF PRE-COMMERCIAL SIMPLE MAIZE HYBRID")
        );
        assert_eq!(
            md.journal.as_deref(),
            Some("International Journal of Current Research")
        );
        assert_eq!(md.issn, vec!["0975-833X".to_string()]);
        assert_eq!(md.volume.as_deref(), Some("8(07)"));
        for a in [
            "Maicon Nardino",
            "Tiago Olivoto",
            "Velci Queiróz de Souza",
            "Ivan Ricardo Carvalho",
        ] {
            assert!(md.autores.iter().any(|x| x == a), "{a} em {:?}", md.autores);
        }
        assert!(!md
            .autores
            .iter()
            .any(|x| x.contains("Pelegrin") || x.contains("Department")));
        assert_eq!(feitos, vec!["título", "revista", "autores", "ISSN"]);
        let opts: Vec<String> = ["Artigos completos", "Resumos expandidos", "Resumos simples"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            inferir_tipo(&md, p1, &opts).map(|x| x.0).as_deref(),
            Some("Artigos completos")
        );
        md.journal = None;
        md.issn.clear();
        md.paginas_pdf = 3;
        assert_eq!(
            inferir_tipo(&md, p1, &opts).map(|x| x.0).as_deref(),
            Some("Resumos expandidos")
        );
        md.paginas_pdf = 1;
        assert_eq!(
            inferir_tipo(&md, p1, &opts).map(|x| x.0).as_deref(),
            Some("Resumos simples")
        );
    }

    #[test]
    fn crossref_rejeita_resultado_sem_autor_no_pdf_ou_de_outro_ano() {
        let it = serde_json::json!({
            "title": ["Reunião Anual da Região Brasileira da Sociedade Internacional de Biometria (RBras)"],
            "author": [{ "family": "Agricultura", "given": "Revista De" }],
            "issued": { "date-parts": [[2020]] }
        });
        let p1 = crate::db::fold("Certificamos que o trabalho X de Tiago Olivoto foi apresentado na Reunião Anual da Região Brasileira da Sociedade Internacional de Biometria (RBras) em 2025");
        assert!(!autores_no_pdf(&it, &p1));
        assert!(!ano_compativel(&it, Some(2025)));
        assert!(ano_compativel(&it, Some(2021)));
        let ok = serde_json::json!({ "author": [{ "family": "Olivoto" }] });
        assert!(autores_no_pdf(&ok, &p1));
        assert!(
            autores_no_pdf(&ok, ""),
            "sem texto do PDF (busca pelo título digitado), não filtra"
        );
    }

    #[test]
    fn guesses_year_and_titles() {
        assert_eq!(
            guess_year("Received 2025, accepted 2026, published 2026"),
            Some(2026)
        );
        assert!(plausible_title("Pixel size and spatial scale in phenomics"));
        assert!(!plausible_title("Microsoft Word - artigo_final.docx"));
        assert!(!plausible_title("10.1016/j.cj.2026.05.010"));
    }

    #[test]
    fn maps_crossref_types() {
        let opts: Vec<String> = [
            "Artigos completos",
            "Capítulos de livros",
            "Livros",
            "Resumos completos",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            suggest_tipo(Some("journal-article"), &opts).as_deref(),
            Some("Artigos completos")
        );
        assert_eq!(
            suggest_tipo(Some("book-chapter"), &opts).as_deref(),
            Some("Capítulos de livros")
        );
        assert_eq!(suggest_tipo(Some("dataset"), &opts), None);
    }

    #[test]
    fn merges_crossref_json() {
        let m: Value = serde_json::json!({
            "title": ["MGIDI: toward an effective multivariate selection in biological experiments"],
            "container-title": ["Bioinformatics"],
            "issued": {"date-parts": [[2021, 4]]},
            "author": [{"given": "Tiago", "family": "Olivoto"}, {"given": "Maicon", "family": "Nardino"}],
            "type": "journal-article", "volume": "37", "page": "1383-1389", "publisher": "Oxford University Press"
        });
        let mut md = PdfMetadata::default();
        merge_crossref(&mut md, &m);
        assert_eq!(md.journal.as_deref(), Some("Bioinformatics"));
        assert_eq!(md.ano, Some(2021));
        assert_eq!(md.autores, vec!["Tiago Olivoto", "Maicon Nardino"]);
        assert_eq!(md.fonte, "crossref");
    }

    /// Fluxo completo com rede (Crossref). Rode com: LATTES_ONLINE=1 cargo test online -- --nocapture
    #[test]
    fn online_full_flow_if_enabled() {
        if std::env::var("LATTES_ONLINE").is_err() {
            return;
        }
        let dir = std::path::Path::new(r"d:\Desktop\UFSC\lattes\5_producoes\artigos_completos");
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE producoes (id INTEGER, titulo TEXT, identifier TEXT, journal TEXT, qualis TEXT, ano INTEGER);").unwrap();
        let opts: Vec<String> = ["Artigos completos", "Capítulos de livros"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        for name in [
            "137_Artigo linho_Dose de N_Follmann_2024 (1).pdf",
            "117_Klein et al. - 2023 - Selection of superior black oat lines using the MG.pdf",
            "143_1-s2.0-S2214514126001510-main.pdf",
            "101_UFSMFW 2101.pdf",
        ] {
            let f = dir.join(name);
            if !f.exists() {
                continue;
            }
            let md = extract(&std::fs::read(&f).unwrap(), &conn, &opts, true).unwrap();
            println!(
                "{}\n  fonte={} doi={:?} ano={:?} tipo={:?}\n  titulo={:?}\n  revista={:?} autores={}\n  avisos={:?}",
                name, md.fonte, md.doi, md.ano, md.tipo_sugerido, md.titulo, md.journal, md.autores.len(), md.avisos
            );
        }
    }

    /// Lê PDFs reais da pasta do usuário (sem rede) e imprime o que foi extraído.
    #[test]
    fn extracts_from_real_pdfs_if_present() {
        let dir = [
            r"d:\Desktop\UFSC\lattes\tt\5_producoes\artigos_completos",
            r"d:\Desktop\UFSC\lattes\5_producoes\artigos_completos",
        ]
        .into_iter()
        .map(std::path::Path::new)
        .find(|p| p.is_dir());
        let Some(dir) = dir else { return };
        let mut files: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().map(|e| e == "pdf").unwrap_or(false))
            .collect();
        files.sort();
        let (mut n, mut with_doi) = (0, 0);
        for f in files.iter().rev().take(25) {
            let bytes = std::fs::read(f).unwrap();
            let t0 = std::time::Instant::now();
            match extract_local(&bytes) {
                Ok(md) => {
                    n += 1;
                    if md.doi.is_some() {
                        with_doi += 1;
                    }
                    println!(
                        "{:>5}ms {:?} | doi={:?} ano={:?} | {}",
                        t0.elapsed().as_millis(),
                        f.file_name().unwrap(),
                        md.doi,
                        md.ano,
                        md.titulo
                            .unwrap_or_default()
                            .chars()
                            .take(50)
                            .collect::<String>()
                    );
                }
                Err(e) => println!("ERRO {:?}: {}", f.file_name().unwrap(), e),
            }
        }
        println!("{} lidos, {} com DOI", n, with_doi);
        assert!(n > 0);
    }
}
