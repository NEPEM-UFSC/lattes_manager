//! "Que comprovante é este?" — classifica um PDF/imagem na categoria e no tipo mais
//! prováveis, aprendendo com os comprovantes que o próprio usuário já vinculou.
//!
//! - Índice: texto (1ª–2ª página) de cada comprovante vinculado, guardado em `doc_index`
//!   e atualizado só quando o arquivo muda.
//! - Modelo: Naive Bayes multinomial sobre palavras (sem acentos, sem stopwords),
//!   com classes "categoria|tipo" + pistas fortes (DOI, INPI, portaria, banca…).
//! - Extração: ano, carga horária, aluno, título, evento/curso, disciplina.
//! - Registros existentes sem comprovante que combinam com o texto.

use crate::db::queries;
use crate::files::naming::fold;
use pdf_extract::Document;
use regex::Regex;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

pub const SCHEMA_SQL: &str = "CREATE TABLE IF NOT EXISTS doc_index (path TEXT PRIMARY KEY, size INTEGER, mtime INTEGER, tokens TEXT NOT NULL DEFAULT '', chars INTEGER DEFAULT 0);";

const STOP: &[&str] = &[
    "the", "and", "for", "with", "from", "that", "this", "are", "was", "were", "has", "have",
    "been", "its", "not", "but", "can", "which", "into", "between", "por", "para", "com", "que",
    "uma", "dos", "das", "nos", "nas", "pelo", "pela", "pelos", "pelas", "como", "mais", "foi",
    "sao", "ser", "seu", "sua", "seus", "suas", "este", "esta", "isso", "entre", "sobre", "sem",
    "tem", "ate", "apos", "nao", "sim", "ele", "ela", "eles", "elas", "aos", "num", "numa", "www",
    "http", "https", "html", "pdf",
];

/// Texto → palavras normalizadas (minúsculas, sem acento, ≥3 letras, sem números).
pub fn tokens(text: &str) -> Vec<String> {
    let stop: &HashSet<&str> = {
        static S: OnceLock<HashSet<&'static str>> = OnceLock::new();
        S.get_or_init(|| STOP.iter().copied().collect())
    };
    let mut flat = String::with_capacity(text.len());
    for c in text.chars() {
        if let Some(f) = fold(c) {
            flat.push_str(f);
        } else if c.is_ascii_alphanumeric() {
            flat.push(c.to_ascii_lowercase());
        } else {
            flat.push(' ');
        }
    }
    flat.split_whitespace()
        .filter(|w| {
            w.len() >= 3
                && w.len() <= 24
                && !w.chars().any(|c| c.is_ascii_digit())
                && !stop.contains(w)
        })
        .map(String::from)
        .collect()
}

fn folded(text: &str) -> String {
    tokens(text).join(" ")
}

/// Texto das 2 primeiras páginas de um PDF (vazio se digitalizado/ilegível).
pub fn pdf_text(path: &Path) -> String {
    let Ok(bytes) = std::fs::read(path) else {
        return String::new();
    };
    let Ok(mut doc) = Document::load_mem(&bytes) else {
        return String::new();
    };
    if doc.is_encrypted() {
        let _ = doc.decrypt("");
    }
    crate::metadata::first_pages_text(&doc, 2).join("\n")
}

/// Maior imagem JPEG da 1ª página de um PDF digitalizado (para OCR na interface).
pub fn scan_image(path: &Path) -> Option<Vec<u8>> {
    let bytes = std::fs::read(path).ok()?;
    let doc = Document::load_mem(&bytes).ok()?;
    let (_, page_id) = doc.get_pages().into_iter().next()?;
    let mut best: Option<Vec<u8>> = None;
    fn jpeg(obj: &pdf_extract::Object) -> Option<&Vec<u8>> {
        let stream = obj.as_stream().ok()?;
        let is_img = stream
            .dict
            .get(b"Subtype")
            .ok()
            .and_then(|s| s.as_name().ok())
            == Some(b"Image".as_slice());
        let filt = stream.dict.get(b"Filter").ok().map(|f| match f {
            pdf_extract::Object::Name(n) => n.clone(),
            pdf_extract::Object::Array(a) => a
                .last()
                .and_then(|x| x.as_name().ok())
                .map(|n| n.to_vec())
                .unwrap_or_default(),
            _ => vec![],
        });
        (is_img && filt.as_deref() == Some(b"DCTDecode".as_slice())).then_some(&stream.content)
    }
    let visit = |obj: &pdf_extract::Object, best: &mut Option<Vec<u8>>| {
        if let Some(c) = jpeg(obj) {
            if best.as_ref().map(|b| b.len() < c.len()).unwrap_or(true) {
                *best = Some(c.clone());
            }
        }
    };
    // recursos da página (XObject), inclusive formulários aninhados
    if let Ok((Some(res), _)) = doc.get_page_resources(page_id) {
        if let Ok(xo) = res.get(b"XObject").and_then(|x| match x {
            pdf_extract::Object::Reference(r) => doc.get_dictionary(*r),
            pdf_extract::Object::Dictionary(d) => Ok(d),
            _ => Err(lopdf_err()),
        }) {
            for (_, v) in xo.iter() {
                if let Ok(r) = v.as_reference() {
                    if let Ok(o) = doc.get_object(r) {
                        visit(o, &mut best);
                    }
                }
            }
        }
    }
    if best.is_none() {
        // fallback: qualquer JPEG do arquivo (scanners costumam gerar 1 por página)
        for o in doc.objects.values() {
            visit(o, &mut best);
        }
    }
    best.filter(|b| b.len() > 10_000)
}

/// Rotação da 1ª página (/Rotate, herdada da árvore de páginas), em graus.
pub fn page_rotation(path: &Path) -> i64 {
    let Ok(bytes) = std::fs::read(path) else {
        return 0;
    };
    let Ok(doc) = Document::load_mem(&bytes) else {
        return 0;
    };
    let Some((_, mut id)) = doc.get_pages().into_iter().next() else {
        return 0;
    };
    for _ in 0..16 {
        let Ok(d) = doc.get_dictionary(id) else { break };
        if let Ok(r) = d.get(b"Rotate").and_then(|r| r.as_i64()) {
            return ((r % 360) + 360) % 360;
        }
        match d.get(b"Parent").and_then(|p| p.as_reference()) {
            Ok(p) => id = p,
            Err(_) => break,
        }
    }
    0
}

fn lopdf_err() -> pdf_extract::Error {
    pdf_extract::Error::DictKey("XObject".into())
}

// ---------------- índice ----------------

#[derive(Debug, Clone)]
pub struct TrainDoc {
    pub category: String,
    pub tipo: String,
    pub path: String,
    pub record_text: String,
}

/// Comprovantes vinculados (1 por arquivo) com categoria e tipo.
pub fn training_docs(conn: &Connection, root: &Path) -> Vec<TrainDoc> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for cat in crate::tools::all_categories(conn) {
        let Ok(recs) = queries::get_records(conn, &cat, None, None, None) else {
            continue;
        };
        for r in recs {
            let Some(p) = r.path.clone().filter(|p| !p.trim().is_empty()) else {
                continue;
            };
            if !seen.insert(p.to_lowercase()) || !crate::files::rel_join(root, &p).is_file() {
                continue;
            }
            let rt = [&r.titulo, &r.descricao, &r.disciplina, &r.curso, &r.journal]
                .iter()
                .filter_map(|x| x.as_deref())
                .collect::<Vec<_>>()
                .join(" ");
            out.push(TrainDoc {
                category: cat.clone(),
                tipo: r.tipo.clone().unwrap_or_else(|| "Sem tipo".into()),
                path: p,
                record_text: rt,
            });
        }
    }
    out
}

fn file_sig(p: &Path) -> Option<(i64, i64)> {
    let m = std::fs::metadata(p).ok()?;
    let mtime = m
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs() as i64;
    Some((m.len() as i64, mtime))
}

/// Carrega `doc_index` em lote (`path -> (size, mtime, tokens)`).
pub fn load_doc_index(conn: &Connection) -> HashMap<String, (i64, i64, String)> {
    let mut out = HashMap::new();
    let Ok(mut stmt) = conn.prepare("SELECT path, size, mtime, tokens FROM doc_index") else {
        return out;
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<i64>>(1)?.unwrap_or(-1),
            r.get::<_, Option<i64>>(2)?.unwrap_or(-1),
            r.get::<_, Option<String>>(3)?.unwrap_or_default(),
        ))
    }) else {
        return out;
    };
    for row in rows.flatten() {
        out.insert(row.0, (row.1, row.2, row.3));
    }
    out
}

/// Caminhos cujo texto ainda não está no índice (ou mudou).
pub fn stale_paths(conn: &Connection, root: &Path, docs: &[TrainDoc]) -> Vec<String> {
    let index = load_doc_index(conn);
    docs.iter()
        .filter(|d| {
            let Some((size, mtime)) = file_sig(&crate::files::rel_join(root, &d.path)) else {
                return false;
            };
            match index.get(&d.path) {
                Some((s, m, _)) => *s != size || *m != mtime,
                None => true,
            }
        })
        .map(|d| d.path.clone())
        .collect()
}

/// Extrai o texto (sem travar o banco) — retorna (path, size, mtime, tokens, chars).
pub fn extract_for_index(root: &Path, paths: &[String]) -> Vec<(String, i64, i64, String, i64)> {
    paths
        .iter()
        .filter_map(|p| {
            let full = crate::files::rel_join(root, p);
            let (size, mtime) = file_sig(&full)?;
            let is_pdf = full
                .extension()
                .map(|e| e.eq_ignore_ascii_case("pdf"))
                .unwrap_or(false);
            let text = if is_pdf {
                std::panic::catch_unwind(|| pdf_text(&full)).unwrap_or_default()
            } else {
                String::new()
            };
            let t = tokens(&text);
            Some((
                p.clone(),
                size,
                mtime,
                t.join(" "),
                text.chars().count() as i64,
            ))
        })
        .collect()
}

pub fn store_index(conn: &Connection, rows: &[(String, i64, i64, String, i64)]) {
    if rows.is_empty() {
        return;
    }
    let _ = conn.execute_batch("SAVEPOINT doc_index_batch;");
    if let Ok(mut stmt) = conn.prepare(
        "INSERT INTO doc_index (path, size, mtime, tokens, chars) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(path) DO UPDATE SET size=excluded.size, mtime=excluded.mtime, tokens=excluded.tokens, chars=excluded.chars",
    ) {
        for (p, s, m, t, c) in rows {
            let _ = stmt.execute(params![p, s, m, t, c]);
        }
    }
    let _ = conn.execute_batch("RELEASE SAVEPOINT doc_index_batch;");
    INDEX_EPOCH.fetch_add(1, Ordering::Release);
}

// ---------------- modelo ----------------

#[derive(Default, Clone)]
pub struct Model {
    /// classe "cat|tipo" → (nº de documentos, contagem por palavra, total de palavras)
    classes: HashMap<String, (usize, HashMap<String, usize>, usize)>,
    vocab: HashSet<String>,
    pub ndocs: usize,
}

pub fn class_key(cat: &str, tipo: &str) -> String {
    format!("{}|{}", cat, tipo)
}

impl Model {
    pub fn add(&mut self, key: &str, toks: &HashSet<String>, sign: i64) {
        let e = self.classes.entry(key.to_string()).or_default();
        e.0 = (e.0 as i64 + sign).max(0) as usize;
        for t in toks {
            let c = e.1.entry(t.clone()).or_default();
            *c = (*c as i64 + sign).max(0) as usize;
            e.2 = (e.2 as i64 + sign).max(0) as usize;
            if sign > 0 {
                self.vocab.insert(t.clone());
            }
        }
        self.ndocs = (self.ndocs as i64 + sign).max(0) as usize;
    }

    /// log-verossimilhança por classe (prior suavizado: classes pequenas não somem).
    pub fn scores(&self, toks: &HashSet<String>) -> Vec<(String, f64)> {
        let v = self.vocab.len().max(1) as f64;
        let known: Vec<&String> = toks.iter().filter(|t| self.vocab.contains(*t)).collect();
        let mut out: Vec<(String, f64)> = self
            .classes
            .iter()
            .filter(|(_, (n, _, _))| *n > 0)
            .map(|(k, (n, counts, total))| {
                let prior = ((*n as f64).sqrt()).ln();
                let denom = (*total as f64 + v).ln();
                let ll: f64 = known
                    .iter()
                    .map(|t| ((*counts.get(*t).unwrap_or(&0) as f64) + 1.0).ln() - denom)
                    .sum();
                (k.clone(), prior + ll)
            })
            .collect();
        out.sort_by(|a, b| b.1.total_cmp(&a.1));
        out
    }
}

/// Palavras de treino de um documento: texto do PDF + texto do registro.
pub fn doc_tokens(index_tokens: &str, record_text: &str) -> HashSet<String> {
    let words: Vec<String> = index_tokens.split_whitespace().map(String::from).collect();
    with_bigrams(&words)
        .into_iter()
        .chain(tokens(record_text))
        .collect()
}

/// Palavras + pares vizinhos ("participou_congresso") — separam certificados parecidos.
pub fn with_bigrams(words: &[String]) -> HashSet<String> {
    let mut s: HashSet<String> = words.iter().cloned().collect();
    for w in words.windows(2) {
        s.insert(format!("{}_{}", w[0], w[1]));
    }
    s
}

fn build_model_from_index(
    docs: &[TrainDoc],
    index: &HashMap<String, (i64, i64, String)>,
) -> (Model, Vec<HashSet<String>>) {
    let mut m = Model::default();
    let mut all = Vec::with_capacity(docs.len());
    for d in docs {
        let it = index.get(&d.path).map(|(_, _, t)| t.as_str()).unwrap_or("");
        let toks = doc_tokens(it, &d.record_text);
        m.add(&class_key(&d.category, &d.tipo), &toks, 1);
        all.push(toks);
    }
    (m, all)
}

pub fn build_model(conn: &Connection, docs: &[TrainDoc]) -> (Model, Vec<HashSet<String>>) {
    let index = load_doc_index(conn);
    build_model_from_index(docs, &index)
}

/// Pistas fortes por categoria (somadas ao log-escore).
fn cues(f: &str, raw: &str) -> HashMap<&'static str, f64> {
    let mut b: HashMap<&'static str, f64> = HashMap::new();
    let has = |w: &str| f.contains(w);
    let mut add = |c: &'static str, v: f64| *b.entry(c).or_default() += v;
    if crate::metadata::find_doi(raw).is_some()
        || has("issn")
        || has("abstract")
        || has("keywords")
        || has("palavras chave")
    {
        add("producoes", 6.0);
    }
    if has("inpi") || has("programa computador") || has("patente") || has("registro software") {
        add("patentes", 8.0);
    }
    if has("portaria") || has("designar") || has("resolve") {
        add("encargos", 4.0);
    }
    if has("corpo editorial")
        || has("editorial board")
        || has("revisor")
        || has("reviewer")
        || has("contrato")
        || has("termo posse")
        || has("admissao")
        || has("vinculo")
        || has("nomeacao")
        || has("atuacao profissional")
    {
        add("atuacao", 5.0);
    }
    if (has("banca") && (has("examinadora") || has("avaliadora") || has("defesa") || has("membro")))
        || is_defesa_folded(f)
    {
        add("bancas", 5.0);
    }
    if (has("orientador") || has("orientacao") || has("orientou") || has("coorientador"))
        && !has("banca")
    {
        add("orientacoes", 3.0);
    }
    if has("certificamos") || has("certifico") || has("certificado") {
        if has("congresso")
            || has("simposio")
            || has("seminario")
            || has("encontro")
            || has("jornada")
            || has("evento")
            || has("reuniao")
        {
            add("eventos", 2.5);
        }
        if has("curso") || has("minicurso") || has("carga horaria") || has("capacitacao") {
            add("formacao", 2.5);
        }
    }
    if has("projeto")
        && (has("pesquisa") || has("extensao"))
        && (has("coordenador") || has("registro") || has("edital") || has("sigpex"))
    {
        add("projetos", 3.5);
    }
    if has("disciplina")
        && (has("turma") || has("semestre") || has("encargo didatico") || has("plano ensino"))
    {
        add("atuacao", 3.5);
        add("disciplinas", 3.5);
    }
    if has("diploma")
        || has("conferimos grau")
        || has("confere grau")
        || has("historico escolar")
        || (has("grau") && (has("mestre") || has("doutor") || has("bacharel") || has("engenheiro")))
    {
        add("formacao", 6.0);
    }
    if has("regencia") || has("encargos didaticos") || (has("ministrou") && has("disciplina")) {
        add("atuacao", 6.0);
        add("disciplinas", 6.0);
    }
    if has("portaria")
        || has("membro de comissao")
        || has("colegiado")
        || has("supervisao")
        || has("chefia")
        || has("coordenador de curso")
    {
        add("atuacao", 5.0);
    }
    if has("inovacao")
        || has("transferencia de tecnologia")
        || has("spin-off")
        || has("incubadora")
        || has("aceleradora")
    {
        add("inovacao", 4.0);
    }
    if has("divulgacao cientifica")
        || has("popularizacao")
        || has("feira de ciencias")
        || has("material instrucional")
    {
        add("educacao_popularizacao", 4.0);
    }
    if has("premio") || has("mencao honrosa") || has("homenagem") {
        add("dadosgerais", 2.0);
    }
    // plataformas que emitem certificados de eventos ("even3" tem número: procura no texto bruto)
    let bruto = crate::db::fold(raw);
    if bruto.contains("even3") || has("doity") || has("sympla") || has("inscricao") && has("evento")
    {
        add("eventos", 3.0);
    }
    // sistemas acadêmicos: Sigaa (turmas e disciplinas), Sigpex (projetos de extensão)
    if has("sigaa") && (has("turma") || has("disciplina") || has("docente")) {
        add("atuacao", 3.0);
        add("disciplinas", 3.0);
    }
    if has("sigpex") || has("notes ufsc") {
        add("projetos", 3.0);
    }
    b
}

#[derive(Debug, Clone, Serialize)]
pub struct Suggestion {
    pub category: String,
    pub tipo: String,
    /// probabilidade relativa (0–1) entre as categorias
    pub prob: f64,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Fields {
    pub ano: Option<i64>,
    pub horas: Option<i64>,
    pub aluno: Option<String>,
    pub titulo: Option<String>,
    pub descricao: Option<String>,
    pub disciplina: Option<String>,
    pub curso: Option<String>,
    pub doi: Option<String>,
    /// Papel do pesquisador descrito no documento ("Apresentação de trabalho", "Banca de mestrado"...).
    pub papel: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RecordMatch {
    pub category: String,
    pub id: i64,
    pub label: String,
    pub ano: Option<i64>,
    pub score: f64,
    /// "doi" (mesmo DOI no documento e no registro) ou "texto" (palavras em comum).
    pub via: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Analysis {
    pub chars: usize,
    pub needs_ocr: bool,
    pub sugestoes: Vec<Suggestion>,
    pub campos: Fields,
    pub registros: Vec<RecordMatch>,
    pub treino: usize,
    pub nome_arquivo: String,
    /// O documento cita o pesquisador (nome do Perfil)? `None` se o Perfil não tem nome.
    pub cita_usuario: Option<bool>,
}

/// Classifica: categorias ordenadas, cada uma com o melhor tipo.
pub fn classify(
    model: &Model,
    text: &str,
    file_name: &str,
    valid: &HashSet<String>,
) -> Vec<Suggestion> {
    let f = folded(text);
    let mut toks: HashSet<String> = with_bigrams(&tokens(text));
    toks.extend(tokens(file_name));
    let scores = model.scores(&toks);
    let boosts = cues(&f, text);
    // melhor tipo por categoria + logsumexp da categoria
    let mut cats: HashMap<String, (f64, String, f64)> = HashMap::new(); // cat -> (best, tipo, lse)
    let lse_add = |a: f64, b: f64| {
        if a == f64::NEG_INFINITY {
            b
        } else {
            a.max(b) + (1.0 + (-(a - b).abs()).exp()).ln()
        }
    };
    for (k, s) in &scores {
        let (cat, tipo) = k.split_once('|').unwrap_or((k, ""));
        if !valid.contains(cat) {
            continue;
        }
        let e = cats.entry(cat.to_string()).or_insert((
            f64::NEG_INFINITY,
            String::new(),
            f64::NEG_INFINITY,
        ));
        if *s > e.0 {
            e.0 = *s;
            e.1 = tipo.to_string();
        }
        e.2 = lse_add(e.2, *s);
    }
    let mut v: Vec<(String, String, f64)> = cats
        .into_iter()
        .map(|(c, (_, t, lse))| {
            let b = *boosts.get(c.as_str()).unwrap_or(&0.0);
            (c, t, lse + b)
        })
        .collect();
    v.sort_by(|a, b| b.2.total_cmp(&a.2));
    // probabilidades suavizadas (NB é confiante demais): temperatura proporcional ao nº de palavras
    let temp = (toks.len() as f64 / 25.0).clamp(1.0, 12.0);
    let max = v.first().map(|x| x.2).unwrap_or(0.0);
    let exps: Vec<f64> = v.iter().map(|x| ((x.2 - max) / temp).exp()).collect();
    let sum: f64 = exps.iter().sum::<f64>().max(1e-9);
    v.into_iter()
        .zip(exps)
        .map(|((c, t, _), e)| Suggestion {
            category: c,
            tipo: t,
            prob: e / sum,
        })
        .collect()
}

// ---------------- vizinhos mais próximos (TF-IDF + cosseno) ----------------

/// Documentos de treino como vetores TF-IDF normalizados.
#[derive(Default, Clone)]
pub struct Knn {
    docs: Vec<(String, HashMap<String, f64>)>,
    idf: HashMap<String, f64>,
}

impl Knn {
    pub fn build(items: &[(String, HashSet<String>)]) -> Knn {
        let n = items.len().max(1) as f64;
        let mut df: HashMap<String, usize> = HashMap::new();
        for (_, t) in items {
            for w in t {
                *df.entry(w.clone()).or_default() += 1;
            }
        }
        let idf: HashMap<String, f64> = df
            .into_iter()
            .map(|(w, d)| (w, ((n + 1.0) / (d as f64 + 1.0)).ln() + 1.0))
            .collect();
        let docs = items
            .iter()
            .map(|(k, t)| (k.clone(), Self::vec(&idf, t)))
            .collect();
        Knn { docs, idf }
    }

    fn vec(idf: &HashMap<String, f64>, t: &HashSet<String>) -> HashMap<String, f64> {
        let mut v: HashMap<String, f64> = t
            .iter()
            .filter_map(|w| idf.get(w).map(|x| (w.clone(), *x)))
            .collect();
        let norm = v.values().map(|x| x * x).sum::<f64>().sqrt().max(1e-9);
        v.values_mut().for_each(|x| *x /= norm);
        v
    }

    /// (classe, similaridade) dos k mais parecidos; `skip` ignora um índice (validação).
    pub fn neighbors(
        &self,
        t: &HashSet<String>,
        k: usize,
        skip: Option<usize>,
    ) -> Vec<(String, f64)> {
        let q = Self::vec(&self.idf, t);
        let mut sims: Vec<(usize, f64)> = self
            .docs
            .iter()
            .enumerate()
            .filter(|(i, _)| Some(*i) != skip)
            .map(|(i, (_, v))| {
                let (a, b) = if q.len() < v.len() { (&q, v) } else { (v, &q) };
                (i, a.iter().map(|(w, x)| x * b.get(w).unwrap_or(&0.0)).sum())
            })
            .collect();
        sims.sort_by(|a, b| b.1.total_cmp(&a.1));
        sims.into_iter()
            .take(k)
            .map(|(i, s)| (self.docs[i].0.clone(), s))
            .collect()
    }
}

/// Combina vizinhos (peso pela similaridade²) com as pistas fortes do texto.
pub fn classify_knn(
    knn: &Knn,
    text: &str,
    file_name: &str,
    valid: &HashSet<String>,
    skip: Option<usize>,
) -> Vec<Suggestion> {
    let mut toks = with_bigrams(&tokens(text));
    toks.extend(tokens(file_name));
    let boosts = cues(&folded(text), text);
    let nb = knn.neighbors(&toks, 9, skip);
    let mut cat: HashMap<String, f64> = HashMap::new();
    let mut tipo: HashMap<String, f64> = HashMap::new();
    for (k, s) in &nb {
        let (c, _) = k.split_once('|').unwrap_or((k, ""));
        if !valid.contains(c) {
            continue;
        }
        *cat.entry(c.to_string()).or_default() += s * s;
        *tipo.entry(k.clone()).or_default() += s * s;
    }
    for (c, b) in &boosts {
        if valid.contains(*c) {
            // pista forte vale como um vizinho "médio"
            *cat.entry(c.to_string()).or_default() += 0.03 * b;
        }
    }
    let total: f64 = cat.values().sum::<f64>().max(1e-9);
    let mut v: Vec<Suggestion> = cat
        .into_iter()
        .map(|(c, sc)| {
            let t = tipo
                .iter()
                .filter(|(k, _)| k.split_once('|').map(|x| x.0) == Some(c.as_str()))
                .max_by(|a, b| a.1.total_cmp(b.1))
                .and_then(|(k, _)| k.split_once('|').map(|x| x.1.to_string()))
                .unwrap_or_default();
            Suggestion {
                category: c,
                tipo: t,
                prob: sc / total,
            }
        })
        .collect();
    v.sort_by(|a, b| b.prob.total_cmp(&a.prob));
    v
}

/// Sugestão final: 70% vizinhos mais próximos + 30% Naive Bayes (o tipo vem dos vizinhos).
pub fn suggest(
    model: &Model,
    knn: &Knn,
    text: &str,
    file_name: &str,
    valid: &HashSet<String>,
    skip: Option<usize>,
) -> Vec<Suggestion> {
    let r_nb = classify(model, text, file_name, valid);
    let r_knn = classify_knn(knn, text, file_name, valid, skip);
    let mut comb: HashMap<String, (f64, String)> = HashMap::new();
    for s in &r_nb {
        comb.entry(s.category.clone())
            .or_insert((0.0, s.tipo.clone()))
            .0 += 0.3 * s.prob;
    }
    for s in &r_knn {
        let e = comb
            .entry(s.category.clone())
            .or_insert((0.0, s.tipo.clone()));
        e.0 += 0.7 * s.prob;
        e.1 = s.tipo.clone();
    }
    let mut v: Vec<Suggestion> = comb
        .into_iter()
        .map(|(c, (p, t))| Suggestion {
            category: c,
            tipo: t,
            prob: p,
        })
        .collect();
    v.sort_by(|a, b| b.prob.total_cmp(&a.prob));
    v
}

#[derive(Clone, PartialEq, Eq)]
struct CacheKey {
    db_path: Option<String>,
    ndocs: usize,
    docs_hash: u64,
    index_sig: (i64, i64, i64, i64, i64, i64, u64),
}

struct CachedClassifier {
    key: CacheKey,
    bundle: Arc<(Model, Knn)>,
}

static MODEL_CACHE: OnceLock<Mutex<Option<CachedClassifier>>> = OnceLock::new();
static INDEX_EPOCH: AtomicU64 = AtomicU64::new(0);

fn hash_docs(docs: &[TrainDoc]) -> u64 {
    let mut h = DefaultHasher::new();
    docs.len().hash(&mut h);
    for d in docs {
        d.category.hash(&mut h);
        d.tipo.hash(&mut h);
        d.path.hash(&mut h);
        d.record_text.hash(&mut h);
    }
    h.finish()
}

fn hash_index_map(index: &HashMap<String, (i64, i64, String)>) -> u64 {
    let mut entries: Vec<(&String, &(i64, i64, String))> = index.iter().collect();
    entries.sort_unstable_by(|a, b| a.0.cmp(b.0));
    let mut h = DefaultHasher::new();
    entries.len().hash(&mut h);
    for (p, (s, m, t)) in entries {
        p.hash(&mut h);
        s.hash(&mut h);
        m.hash(&mut h);
        t.hash(&mut h);
    }
    h.finish()
}

fn file_index_sig(conn: &Connection) -> (i64, i64, i64, i64, i64, i64, u64) {
    let (cnt, sum_sz, sum_mt, sum_ch, sum_len, max_rid) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(size), 0), COALESCE(SUM(mtime), 0), COALESCE(SUM(chars), 0), COALESCE(SUM(LENGTH(tokens)), 0), COALESCE(MAX(rowid), 0) FROM doc_index",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .unwrap_or((0, 0, 0, 0, 0, 0));
    (
        cnt,
        sum_sz,
        sum_mt,
        sum_ch,
        sum_len,
        max_rid,
        INDEX_EPOCH.load(Ordering::Acquire),
    )
}

fn cached_models(conn: &Connection, docs: &[TrainDoc]) -> Arc<(Model, Knn)> {
    let db_path = conn.path().filter(|p| !p.is_empty()).map(str::to_owned);
    let docs_hash = hash_docs(docs);
    let (index_sig, preloaded) = if db_path.is_some() {
        (file_index_sig(conn), None)
    } else {
        let index = load_doc_index(conn);
        let ih = hash_index_map(&index);
        ((index.len() as i64, 0, 0, 0, 0, 0, ih), Some(index))
    };
    let key = CacheKey {
        db_path,
        ndocs: docs.len(),
        docs_hash,
        index_sig,
    };

    let cell = MODEL_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cell.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached) = guard.as_ref() {
            if cached.key == key {
                return Arc::clone(&cached.bundle);
            }
        }
    }

    let index = preloaded.unwrap_or_else(|| load_doc_index(conn));
    let (m, toks) = build_model_from_index(docs, &index);
    let items: Vec<(String, HashSet<String>)> = docs
        .iter()
        .zip(toks)
        .map(|(d, t)| (class_key(&d.category, &d.tipo), t))
        .collect();
    let bundle = Arc::new((m, Knn::build(&items)));

    let mut guard = cell.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(CachedClassifier {
        key,
        bundle: Arc::clone(&bundle),
    });
    bundle
}

/// Versão em cache de `suggest`: reutiliza `(Model, Knn)` sem clonar quando a base não mudou.
pub fn suggest_cached(
    conn: &Connection,
    docs: &[TrainDoc],
    text: &str,
    file_name: &str,
    valid: &HashSet<String>,
    skip: Option<usize>,
) -> Vec<Suggestion> {
    let bundle = cached_models(conn, docs);
    suggest(&bundle.0, &bundle.1, text, file_name, valid, skip)
}

/// Modelo completo (NB + vizinhos) a partir do índice.
pub fn build_all(conn: &Connection, docs: &[TrainDoc]) -> (Model, Knn) {
    let bundle = cached_models(conn, docs);
    (bundle.0.clone(), bundle.1.clone())
}

// ---------------- extração de campos ----------------

fn re(p: &str) -> Regex {
    Regex::new(p).unwrap()
}

fn title_case(s: &str) -> String {
    let small = ["da", "de", "do", "das", "dos", "e"];
    s.split_whitespace()
        .enumerate()
        .map(|(i, w)| {
            let l = w.to_lowercase();
            if i > 0 && small.contains(&l.as_str()) {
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

fn clean_phrase(s: &str) -> String {
    let t = s.split_whitespace().collect::<Vec<_>>().join(" ");
    t.trim_matches(|c: char| {
        c == ','
            || c == '.'
            || c == ';'
            || c == ':'
            || c == '"'
            || c == '“'
            || c == '”'
            || c == '\''
            || c == ' '
    })
    .to_string()
}

pub fn extract_fields(text: &str) -> Fields {
    static R: OnceLock<Vec<Regex>> = OnceLock::new();
    let r = R.get_or_init(|| {
        vec![
            // 0 datas por extenso / numéricas
            re(r"(?i)\b\d{1,2}\s+de\s+(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+((?:19|20)\d\d)\b|\b\d{1,2}/\d{1,2}/((?:19|20)\d\d)\b"),
            // 1 carga horária
            re(r"(?i)carga\s+hor[áa]ria[^0-9]{0,40}(\d{1,4})\s*(?:h\b|horas|hrs)|\b(\d{1,4})\s*(?:\(\s*[a-zçãéêíóú\s-]+\)\s*)?horas?\b"),
            // 2 aluno / candidato
            re(r"(?i)(?:\b(?:d[oa]s?|pel[oa])\s+)?(?:alun[oa]|discente|acad[êe]mic[oa]|estudante|candidat[oa]|mestrand[oa]|doutorand[oa]|bolsista|orientand[oa]|graduand[oa])\s*(?:\(a\))?\s*:?\s+([A-ZÁÀÂÃÉÊÍÓÔÕÚÇ][A-Za-zÀ-ÿ'´`-]+(?:\s+(?:d[aeo]s?\s+|e\s+)?[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ][A-Za-zÀ-ÿ'´`-]+){1,6})"),
            // 3 título entre aspas
            re(r#"[“"«]([^”"»\n]{12,300})[”"»]"#),
            // 4 título após "intitulado"
            re(r"(?i)(?:intitulad[oa]|com\s+o\s+t[íi]tulo|sob\s+o\s+t[íi]tulo|t[íi]tulo(?:\s+do\s+trabalho)?\s*:)\s*:?\s*([^\n]{12,250})"),
            // 5 eventos / cursos
            re(r"(?:\b\d{1,2}\s*[ºª°]?\s+|\b[IVXLC]{1,6}\s+)?(?:Congresso|CONGRESSO|Simp[óo]sio|SIMP[ÓO]SIO|Semin[áa]rio|SEMIN[ÁA]RIO|Workshop|WORKSHOP|Jornada|JORNADA|Encontro|ENCONTRO|Semana|SEMANA|Reuni[ãa]o|REUNI[ÃA]O|Minicurso|MINICURSO|Curso|CURSO|Confer[êe]ncia|CONFER[ÊE]NCIA|Mostra|MOSTRA|F[óo]rum|F[ÓO]RUM|Col[óo]quio|COL[ÓO]QUIO|Meeting|Symposium|Conference)\b[^\n.;]{4,140}"),
            // 6 disciplina
            re(r#"(?i)disciplina\s*(?:de\s+)?:?\s*[“"]?([A-ZÁÉÍÓÚÂÊÔÃÕÇ][^\n“”"]{3,90})"#),
            // 7 curso de graduação/pós
            re(r"(?i)curso\s+de\s+((?:gradua[çc][ãa]o|p[óo]s-gradua[çc][ãa]o|mestrado|doutorado)\s+em\s+[A-ZÁÉÍÓÚ][\wÀ-ÿ ]{3,60}|[A-ZÁÉÍÓÚ][\wÀ-ÿ]+(?:\s+[A-ZÁÉÍÓÚ][\wÀ-ÿ]+){0,3})"),
        ]
    });
    let mut f = Fields {
        doi: crate::metadata::find_doi(text),
        ..Default::default()
    };
    let max_year = chrono::Local::now()
        .format("%Y")
        .to_string()
        .parse::<i64>()
        .unwrap_or(2100)
        + 1;
    // (ano, citado logo depois de "realizado em", "no período de"... = data da atividade)
    // o contexto de cada data vai do fim da data anterior (ou 70 caracteres antes) até ela
    let mut prev_end = 0usize;
    let years: Vec<(i64, bool)> = r[0]
        .captures_iter(text)
        .filter_map(|c| {
            let whole = c.get(0)?;
            let m = c.get(1).or(c.get(2))?;
            let start = whole.start();
            let mut from = start.saturating_sub(70).max(prev_end);
            while !text.is_char_boundary(from) {
                from += 1;
            }
            prev_end = whole.end();
            let y: i64 = m.as_str().parse().ok()?;
            Some((y, is_activity_date(&text[from..start])))
        })
        .filter(|(y, _)| *y <= max_year)
        .collect();
    // a data da atividade vale mais que a da emissão; sem ela, a mais recente (local e data, assinatura)
    f.ano = years
        .iter()
        .filter(|(_, act)| *act)
        .map(|(y, _)| *y)
        .max()
        .or_else(|| years.iter().map(|(y, _)| *y).max())
        .or_else(|| crate::metadata::guess_year(text));
    f.papel = detect_papel(text).map(|(_, label)| label.to_string());
    f.horas = r[1]
        .captures_iter(text)
        .filter_map(|c| c.get(1).or(c.get(2)))
        .filter_map(|m| m.as_str().parse::<i64>().ok())
        .find(|h| (1..=2000).contains(h));
    f.aluno = r[2].captures(text).map(|c| {
        let n = clean_phrase(&c[1]);
        if n == n.to_uppercase() {
            title_case(&n)
        } else {
            n
        }
    });
    let titulo = r[3]
        .captures_iter(text)
        .map(|c| clean_phrase(&c[1]))
        .find(|t| t.split_whitespace().count() >= 3)
        .or_else(|| {
            r[4].captures(text)
                .map(|c| clean_phrase(c[1].split([',', '.']).next().unwrap_or(&c[1])))
        });
    f.titulo = titulo.filter(|t| t.len() >= 12);
    // bancas e defesas têm modelos próprios (declarações, atas, atestados, formulários):
    // candidato e título saem de regras específicas, com prioridade sobre as genéricas
    let banca =
        f.papel.is_some() && detect_papel(text).is_some_and(|(p, _)| p.starts_with("banca"));
    if banca || is_defesa(text) {
        if let Some(n) = aluno_defesa(text) {
            f.aluno = Some(n);
        } else if f.aluno.as_deref().is_some_and(|n| {
            n.split_whitespace()
                .any(|w| NAO_PESSOA.contains(&chave(w).as_str()))
        }) {
            // cabeçalho de tabela ("Aluno Título Data…") não é nome
            f.aluno = None;
        }
        if let Some(t) = titulo_defesa(text) {
            f.titulo = Some(t);
        }
    }
    f.descricao = r[5]
        .find(text)
        .map(|m| clean_phrase(m.as_str()))
        .filter(|s| s.len() >= 10);
    f.disciplina = r[6].captures(text).map(|c| clean_phrase(&c[1]));
    f.curso = r[7]
        .captures(text)
        .map(|c| clean_phrase(&c[1]))
        .filter(|s| s.len() >= 4);
    f
}

// ---------------- bancas e defesas: candidato e título ----------------

/// Palavras que encerram um nome: o campo seguinte do documento.
const FIM_NOME: &[&str] = &[
    "orientador",
    "orientadora",
    "coorientador",
    "coorientadora",
    "observacao",
    "observacoes",
    "titulo",
    "title",
    "data",
    "date",
    "email",
    "matricula",
    "enrollment",
    "programa",
    "program",
    "curso",
    "course",
    "doutorado",
    "mestrado",
    "graduacao",
    "level",
    "nivel",
    "cpf",
    "departamento",
    "department",
    "aprovado",
    "aprovada",
    "approved",
    "nota",
    "area",
    "linha",
    "prof",
    "profa",
    "dr",
    "dra",
    "me",
    "esp",
    "msc",
    "phd",
];
/// Palavras de instituição: um "nome" com elas não é de pessoa ("Sistema Integrado de Gestão…").
const NAO_PESSOA: &[&str] = &[
    "sistema",
    "universidade",
    "university",
    "instituto",
    "faculdade",
    "centro",
    "coordenacao",
    "secretaria",
    "gestao",
    "atividades",
    "academicas",
    "academico",
    "integrado",
    "federal",
    "estadual",
    "ministerio",
    "comissao",
    "banca",
    "defesa",
    "agronomia",
    "pos",
    "titulo",
    "data",
    "qualificacao",
    "mestrado",
    "doutorado",
    "programa",
    "curso",
];
const PARTICULAS: &[&str] = &["de", "da", "do", "das", "dos", "e"];

/// Só letras e números, sem acento e em minúsculas ("E-mail" → "email").
fn chave(w: &str) -> String {
    crate::db::fold(w)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Lê um nome próprio no começo de `s`: palavras com inicial maiúscula (e partículas "de",
/// "da"…), até 7, parando na pontuação, numa palavra minúscula ou no rótulo de outro campo.
fn ler_nome(s: &str) -> Option<String> {
    let mut nome: Vec<String> = Vec::new();
    let mut pendentes: Vec<String> = Vec::new(); // partículas à espera da próxima palavra
    for bruto in s.split_whitespace().take(16) {
        let curta = bruto.chars().filter(|c| c.is_alphabetic()).count() <= 1;
        let fim = bruto.ends_with([',', ';', ':', '/']) || (bruto.ends_with('.') && !curta);
        let w = bruto.trim_matches(|c: char| !c.is_alphanumeric() && c != '\'' && c != '-');
        if w.is_empty() {
            break;
        }
        let k = chave(w);
        if PARTICULAS.contains(&k.as_str()) && w.chars().next().is_some_and(|c| c.is_lowercase()) {
            if nome.is_empty() {
                return None;
            }
            pendentes.push(w.to_string());
            continue;
        }
        let maiuscula = w.chars().next().is_some_and(|c| c.is_uppercase());
        let letras = w.chars().filter(|c| c.is_alphabetic()).count();
        // "Orientador(a)" → "orientadora": compara também o começo da palavra
        let prefixo = chave(w.split(|c: char| !c.is_alphanumeric()).next().unwrap_or(w));
        if !maiuscula
            || letras < 2
            || FIM_NOME.contains(&k.as_str())
            || FIM_NOME.contains(&prefixo.as_str())
        {
            break;
        }
        nome.append(&mut pendentes);
        nome.push(w.to_string());
        if fim || nome.len() >= 7 {
            break;
        }
    }
    // "Agronomia ANDERSON CRESTANI PEREIRA": com parte em CAIXA ALTA, fica só ela
    let alta = |w: &String| {
        w.chars().filter(|c| c.is_alphabetic()).count() >= 2 && !w.chars().any(|c| c.is_lowercase())
    };
    if nome.iter().any(alta)
        && !nome
            .iter()
            .all(|w| alta(w) || PARTICULAS.contains(&chave(w).as_str()))
    {
        let ini = nome.iter().position(alta).unwrap_or(0);
        let fim = nome.iter().rposition(alta).unwrap_or(nome.len() - 1);
        nome = nome[ini..=fim].to_vec();
    }
    let palavras = nome
        .iter()
        .filter(|w| !PARTICULAS.contains(&chave(w).as_str()))
        .count();
    if palavras < 2 || nome.iter().any(|w| NAO_PESSOA.contains(&chave(w).as_str())) {
        return None;
    }
    let n = nome.join(" ");
    Some(if n == n.to_uppercase() {
        title_case(&n)
    } else {
        n
    })
}

/// Pula o que fica entre a palavra-chave e o nome: "de doutorado", "em Agronomia",
/// "de doutorado da UFV"… (até 4 palavras minúsculas e, depois de "da"/"do", uma sigla).
fn pular_prefixo(s: &str) -> &str {
    let mut resto = s.trim_start();
    let mut pulou = 0;
    let mut ultima = String::new();
    loop {
        let w = resto.split_whitespace().next().unwrap_or("");
        let minuscula = w.chars().next().is_some_and(|c| c.is_lowercase());
        let sigla = ["da", "do", "de"].contains(&ultima.as_str())
            && (2..=5).contains(&w.chars().filter(|c| c.is_alphabetic()).count())
            && !w.chars().any(|c| c.is_lowercase());
        let proxima_nome = resto[w.len()..]
            .split_whitespace()
            .next()
            .is_some_and(|x| x.chars().next().is_some_and(|c| c.is_uppercase()));
        if w.is_empty() || pulou >= 5 || !(minuscula || (sigla && proxima_nome)) {
            return resto;
        }
        ultima = chave(w);
        resto = resto[w.len()..].trim_start();
        pulou += 1;
    }
}

/// Candidato numa banca ou defesa: o nome depois de "acadêmico(a)", "discente",
/// "pós-graduando(a)", "Student:", "defesa de tese de", "apresentada por", "de autoria de"…
pub fn aluno_defesa(text: &str) -> Option<String> {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = R.get_or_init(|| {
        re(r"(?i:\b(?:acad.mic[oa]|discente|alun[oa]|estudante|candidat[oa]|mestrand[oa]|doutorand[oa]|graduand[oa]|p.s-graduand[oa]|orientand[oa]|student|candidate)\b(?:\s*\(\s*[ao]s?\s*\))?|\b(?:tese|disserta..o|qualifica..o|monografia|tcc)\s+(?:de\s+(?:doutorado|mestrado)\s+)?d[eoa]s?\b|\b(?:apresentad[oa]|defendid[oa]|submetid[oa])\s+(?:\(a\)\s+)?(?:por|pel[oa])\b|\bde\s+autoria\s+d[eoa]s?\b|\bautor(?:a|\(a\))?(?:\s*/\s*p.s-graduand[oa](?:\(a\))?)?\s*:)\s*[:\-–]?\s*")
    });
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    r.find_iter(&t)
        .find_map(|m| ler_nome(pular_prefixo(&t[m.end()..])))
}

/// A palavra está toda em maiúsculas (tem letra e nenhuma minúscula)?
fn caixa_alta(w: &str) -> bool {
    w.chars().any(|c| c.is_alphabetic()) && !w.chars().any(|c| c.is_lowercase())
}

fn frase(t: &str) -> String {
    let mut c = t.chars();
    c.next()
        .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
        .unwrap_or_default()
}

/// Título em CAIXA ALTA no começo de `s`: segue enquanto as palavras estão em maiúsculas,
/// atravessa parênteses e nomes científicos ("DE Azospirillum brasiliense E") e para na
/// primeira palavra comum ("no curso de…", "sendo…"), num rótulo ("Autor:") ou no fim da frase.
fn titulo_caixa_alta(s: &str) -> Option<String> {
    let ws: Vec<&str> = s.split_whitespace().take(80).collect();
    let mut out: Vec<String> = Vec::new();
    let mut parenteses = 0i32;
    for (i, w) in ws.iter().enumerate() {
        let dentro = parenteses > 0 || w.starts_with('(');
        let alta = caixa_alta(w);
        if !alta && !dentro && w.ends_with(':') {
            break;
        }
        // depois de "…TRIGO," uma palavra comum encerra o título ("…, no curso de AGRONOMIA")
        if !alta && !dentro && out.last().is_some_and(|p| p.ends_with(',')) {
            break;
        }
        // um trecho em minúsculas só entra se começar com maiúscula (o gênero de um nome
        // científico): "DE Azospirillum brasiliense E" sim, "TRIGO no curso de AGRONOMIA" não
        if !alta
            && !dentro
            && i > 0
            && caixa_alta(ws[i - 1])
            && !w.chars().next().is_some_and(char::is_uppercase)
        {
            break;
        }
        let segue = alta
            || dentro
            || ws[i + 1..].iter().take(3).any(|x| {
                caixa_alta(x)
                    && !x.ends_with(':')
                    && x.chars().filter(|c| c.is_alphabetic()).count() >= 2
            });
        if !segue {
            break;
        }
        let fecha = w.contains(')');
        parenteses += w.matches('(').count() as i32 - w.matches(')').count() as i32;
        out.push(if alta && !dentro {
            w.to_lowercase()
        } else {
            w.to_string()
        });
        let letras = w.chars().filter(|c| c.is_alphabetic()).count();
        if parenteses <= 0 && w.ends_with('.') && (letras > 1 || fecha) {
            break;
        }
    }
    let t = frase(&clean_phrase(&out.join(" ")));
    (t.split_whitespace().count() >= 3).then_some(t)
}

/// Título entre aspas (" “ '' ”) no começo de `s`, mesmo quebrado em várias linhas.
fn titulo_aspas(s: &str) -> Option<String> {
    let s = s.trim_start();
    let abre = ["''", "\"", "“", "”", "«", "'"]
        .into_iter()
        .find(|q| s.starts_with(q))?;
    let resto = &s[abre.len()..];
    let fim = ["”", "\"", "''", "»", "“"]
        .iter()
        .filter_map(|q| resto.find(q))
        .min()?;
    let t = clean_phrase(&resto[..fim]);
    if t.chars().count() < 12 || t.split_whitespace().count() < 3 || fim > 600 {
        return None;
    }
    // título todo em maiúsculas vira frase ("Efeitos do enxofre…")
    Some(if caixa_alta(&t) {
        frase(&t.to_lowercase())
    } else {
        t
    })
}

/// Título em texto corrido no começo de `s`: até o que vem depois do título no documento
/// ("do(a) acadêmico", ", em cumprimento", " no Programa", "Data de defesa"…).
fn titulo_corrido(s: &str) -> Option<String> {
    let low = s.to_ascii_lowercase();
    let fim = [
        " do(a)",
        " da acad",
        " do acad",
        ", realizad",
        " realizad",
        " foi ",
        " de autoria",
        ". ",
        ", em cumprimento",
        ", sob ",
        " no programa",
        " data de defesa",
        " data da defesa",
        " em sess",
        " apresentad",
        " discente",
        " orientador",
    ]
    .iter()
    .filter_map(|k| low.find(k))
    .min()
    .unwrap_or(s.len())
    .min(300);
    let mut corte = fim;
    while !s.is_char_boundary(corte) {
        corte -= 1;
    }
    let x = clean_phrase(&s[..corte]);
    (x.split_whitespace().count() >= 3 && x.chars().next().is_some_and(|c| c.is_uppercase()))
        .then_some(x)
}

/// Título do trabalho numa banca ou defesa.
pub fn titulo_defesa(text: &str) -> Option<String> {
    const PARA: &[&str] = &[
        "approved",
        "aprovad",
        "reprovad",
        "failed",
        "data",
        "date",
        "members",
        "membros",
        "banca",
        "orientador",
        "resultado",
        "result",
        "discente",
        "student",
        "observa",
        "nota",
    ];
    // formulário: "Título" (ou "Title", "Título da Tese") sozinho numa linha e o título nas
    // seguintes, ou na mesma linha ("TÍTULO Análise de…")
    let linhas: Vec<&str> = text.lines().map(str::trim).collect();
    for (i, l) in linhas.iter().enumerate() {
        let f = crate::db::fold(l);
        let Some(rotulo) = [
            "titulo da tese",
            "titulo da dissertacao",
            "titulo do trabalho",
            "titulo",
            "title",
        ]
        .into_iter()
        .find(|r| {
            f.starts_with(r)
                && f[r.len()..]
                    .chars()
                    .next()
                    .is_none_or(|c| !c.is_alphanumeric())
        }) else {
            continue;
        };
        let mesma = l
            .char_indices()
            .nth(rotulo.chars().count())
            .map(|(b, _)| l[b..].trim_start_matches([':', ' ', '-']).trim())
            .unwrap_or("");
        let corpo: Vec<&str> = if mesma.split_whitespace().count() >= 3 {
            vec![mesma]
        } else {
            linhas[i + 1..]
                .iter()
                .skip_while(|x| x.is_empty())
                .take_while(|x| {
                    let g = crate::db::fold(x);
                    !x.is_empty() && !PARA.iter().any(|k| g.starts_with(k))
                })
                .take(4)
                .copied()
                .collect()
        };
        let junto = corpo.join(" ");
        if let Some(t) = titulo_aspas(&junto) {
            return Some(t);
        }
        let t = clean_phrase(&junto);
        if t.split_whitespace().count() >= 3 {
            return Some(if caixa_alta(&t) {
                frase(&t.to_lowercase())
            } else {
                t
            });
        }
    }
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    // "intitulado …", "defesa do trabalho …", "apresentou o trabalho …", "com o título …":
    // entre aspas, em CAIXA ALTA ou em texto corrido
    static R: OnceLock<Regex> = OnceLock::new();
    let r = R.get_or_init(|| {
        re(r"(?i)\b(?:in\s?titulad[oa]|se\s+intitula|com\s+o\s+t.tulo|sob\s+o\s+t.tulo|t.tulo(?:\s+do\s+trabalho|\s+da\s+tese|\s+da\s+disserta..o)?\s*:|defesa\s+do\s+trabalho|apresentou\s+o\s+trabalho(?:\s+de\s+conclus.o\s+de\s+curso)?)\s*:?\s*")
    });
    for m in r.find_iter(&t) {
        let resto = &t[m.end()..];
        if let Some(x) = titulo_aspas(resto) {
            return Some(x);
        }
        if resto.split_whitespace().next().is_some_and(caixa_alta) {
            if let Some(x) = titulo_caixa_alta(resto) {
                return Some(x);
            }
            continue;
        }
        if let Some(x) = titulo_corrido(resto) {
            return Some(x);
        }
    }
    // "Banca de Qualificação "…"", "Defesa de Tese "…"": só entre aspas
    static Q: OnceLock<Regex> = OnceLock::new();
    let q = Q.get_or_init(|| {
        re(r"(?i)\b(?:qualifica..o|defesa|tese|disserta..o|trabalho)(?:\s+de\s+(?:tese|disserta..o|mestrado|doutorado))?\s*[:,]?\s*")
    });
    q.find_iter(&t).find_map(|m| titulo_aspas(&t[m.end()..]))
}

/// O trecho antes de uma data indica que ela é a data da atividade (e não a de emissão)?
fn is_activity_date(before: &str) -> bool {
    let f = folded(before);
    let tail: String = {
        let w: Vec<&str> = f.split_whitespace().collect();
        w[w.len().saturating_sub(6)..].join(" ")
    };
    [
        "realizad",
        "ocorrid",
        "periodo",
        "durante",
        "dia",
        "dias",
        "evento",
        "defesa",
        "defendid",
        "apresentad",
        "ministrad",
        "aprovad",
    ]
    .iter()
    .any(|k| tail.split(' ').any(|w| w.starts_with(k)))
}

/// Papel do pesquisador no documento: (chave, rótulo). A ordem importa: o mais específico primeiro.
pub fn detect_papel(text: &str) -> Option<(&'static str, &'static str)> {
    let f = folded(text);
    let has = |w: &str| f.contains(w);
    let raw = crate::db::fold(text);
    let banca = has("banca")
        || has("comissao examinadora")
        || has("comissao julgadora")
        || is_defesa_folded(&f);
    // numa ata de defesa a coorientação costuma ser de outro membro: lá vale a banca
    if !banca
        && (has("coorientador")
            || has("coorientacao")
            || raw.contains("co-orient")
            || raw.contains("co orient"))
    {
        return Some(("coorientacao", "Coorientação"));
    }
    if banca {
        // nível: o declarado no documento ("Nível: Doutorado", "Curso: Mestrado em…") vem
        // antes do aluno (doutorando/mestrando), do trabalho (tese/dissertação) e das demais
        // menções, porque os membros costumam ter "Doutorado" como titulação
        let nivel = if has("level doutorado")
            || has("nivel doutorado")
            || has("level phd")
            || has("curso doutorado")
        {
            Some('D')
        } else if has("level mestrado")
            || has("nivel mestrado")
            || has("level master")
            || has("curso mestrado")
        {
            Some('M')
        } else if has("doutorand") || has("doctoral student") || has("phd student") {
            Some('D')
        } else if has("mestrand") || has("master student") {
            Some('M')
        } else if has("tese") || has("thesis") || has("doctoral") || has("doctorate") {
            Some('D')
        } else if has("dissertacao") || has("dissertation") {
            Some('M')
        } else if has("doutorado") || has("phd") {
            Some('D')
        } else if has("mestrado") || has("master") {
            Some('M')
        } else {
            None
        };
        let qualificacao = has("qualificacao")
            || has("qualifying exam")
            || has("qualification exam")
            || (has("projeto pesquisa") && has("seminario"));
        if qualificacao {
            // "Qualificação ao Mestrado" vale mais que a lista "bancas de Mestrado, Doutorado…"
            let nivel = if has("qualificacao mestrado") || has("qualificacao master") {
                Some('M')
            } else if has("qualificacao doutorado") || has("qualificacao phd") {
                Some('D')
            } else {
                nivel
            };
            return Some(match nivel {
                Some('D') => (
                    "banca_qualif_doutorado",
                    "Banca de qualificação de doutorado",
                ),
                Some('M') => ("banca_qualif_mestrado", "Banca de qualificação de mestrado"),
                _ => ("banca_qualificacao", "Banca de qualificação"),
            });
        }
        if has("concurso") {
            return Some(("banca_concurso", "Banca de concurso"));
        }
        match nivel {
            Some('D') => return Some(("banca_doutorado", "Banca de doutorado")),
            Some('M') => return Some(("banca_mestrado", "Banca de mestrado")),
            _ => {}
        }
        if has("conclusao curso")
            || has("tcc")
            || (has("graduacao") && !has("pos graduacao"))
            || has("curso graduacao")
            || has("academico")
            || has("academica")
            || has("graduando")
            || has("undergraduate")
        {
            return Some(("banca_tcc", "Banca de TCC"));
        }
        return Some(("banca", "Banca"));
    }
    if has("palestra")
        || has("palestrante")
        || has("proferiu")
        || has("conferencista")
        || has("mesa redonda")
    {
        return Some(("palestrante", "Palestra"));
    }
    if has("comissao organizadora")
        || has("organizacao evento")
        || has("organizou")
        || has("coordenou evento")
    {
        return Some(("organizador", "Organização de evento"));
    }
    if has("apresentou")
        || has("apresentacao trabalho")
        || has("apresentacao oral")
        || has("poster")
        || has("autor trabalho")
    {
        return Some(("apresentador", "Apresentação de trabalho"));
    }
    if has("parecerista") || has("avaliador") || has("revisor") || has("reviewer") {
        return Some(("avaliador", "Avaliação / revisão"));
    }
    if has("ministrou") || has("instrutor") || has("ministrante") {
        return Some(("ministrante", "Ministrou curso"));
    }
    if has("ouvinte") || has("participou") || has("participante") || has("participacao") {
        return Some(("ouvinte", "Participação"));
    }
    if has("orientador") || has("orientou") || has("orientacao") {
        return Some(("orientador", "Orientação"));
    }
    None
}

/// Palavras que, no nome de um tipo, combinam com cada papel.
fn papel_keywords(papel: &str) -> &'static [&'static str] {
    match papel {
        "ouvinte" => &["particip", "ouvinte"],
        "apresentador" => &["apresent", "trabalho", "comunica"],
        "palestrante" => &["palestr", "conferen", "convid"],
        "organizador" => &["organiz"],
        "avaliador" => &["avalia", "parecer", "revis"],
        "ministrante" => &["ministr", "docen", "instrut"],
        "banca_doutorado" => &["doutor", "tese"],
        "banca_mestrado" => &["mestr", "dissert"],
        "banca_tcc" => &["conclus", "tcc", "gradua"],
        "banca_qualificacao" => &["qualific"],
        "banca_qualif_doutorado" => &["qualific", "doutor"],
        "banca_qualif_mestrado" => &["qualific", "mestr"],
        "banca_concurso" => &["concurso"],
        "coorientacao" => &["coorient", "co orient"],
        _ => &[],
    }
}

/// Entre os tipos de uma categoria, o que melhor corresponde ao papel detectado.
pub fn refine_tipo(papel: &str, tipos: &[String]) -> Option<String> {
    let keys = papel_keywords(papel);
    if keys.is_empty() {
        return None;
    }
    // "Qualificação de doutorado" também tem "doutor": só vale para o papel de qualificação
    let exclui: &[&str] = match papel {
        "banca_qualificacao" | "banca_qualif_doutorado" | "banca_qualif_mestrado" => &["concurso"],
        "banca_concurso" => &["qualific"],
        p if p.starts_with("banca") => &["qualific", "concurso"],
        _ => &[],
    };
    tipos
        .iter()
        .map(|t| {
            let f = crate::db::fold(t).replace('-', " ");
            let hits = keys.iter().filter(|k| f.contains(*k)).count() as i64;
            let fora = exclui.iter().any(|k| f.contains(k));
            (if fora { 0 } else { hits }, t)
        })
        .filter(|(n, _)| *n > 0)
        // mais palavras-chave; no empate, o nome mais curto ("Doutorado" antes de "Doutorado sanduíche")
        .max_by(|a, b| a.0.cmp(&b.0).then(b.1.len().cmp(&a.1.len())))
        .map(|(_, t)| t.clone())
}

/// Documento de defesa (ata, formulário ou certificado de banca), em português ou inglês.
/// `f` = texto já dobrado por `folded` (sem acentos, sem palavras curtas nem de ligação).
fn is_defesa_folded(f: &str) -> bool {
    let has = |w: &str| f.contains(w);
    let comissao = has("banca examinadora")
        || has("banca avaliadora")
        || has("comissao examinadora")
        || has("comissao julgadora")
        || has("examination board")
        || has("examining board")
        || has("examination committee")
        || has("examining committee")
        || has("thesis committee")
        || has("dissertation committee")
        || has("defense committee")
        || has("defence committee")
        || has("board examiners");
    let defesa = has("defesa")
        || has("defense")
        || has("defence")
        || has("sessao publica")
        || has("apresentacao tcc")
        || has("apresentacao trabalho conclusao");
    (comissao && defesa)
        || has("thesis defense")
        || has("thesis defence")
        || has("dissertation defense")
        || has("dissertation defence")
        || has("defense form")
        || has("defesa tese")
        || has("defesa dissertacao")
        || has("ata defesa")
}

pub fn is_defesa(text: &str) -> bool {
    is_defesa_folded(&folded(text))
}

/// Papel do pesquisador num documento de defesa, pela linha em que o nome dele aparece:
/// presidente/orientador → "orientacoes"; aluno/candidato → "formacao" (a defesa é dele);
/// só membro → "bancas". None = não é defesa ou o nome não aparece.
pub fn papel_na_defesa(text: &str, nome: &str, citacoes: &str) -> Option<&'static str> {
    if !is_defesa(text) || !mentions_person(text, nome, citacoes) {
        return None;
    }
    // "Declaramos que A, B e C, sob a presidência e orientação do(a) primeiro(a), participaram da
    // banca…" (declarações da UFSC): o primeiro da lista é o orientador
    // só letras, números, vírgula e ponto e vírgula (o OCR deixa "orientacao#do(a)")
    let fl = crate::db::fold(text)
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ',' || c == ';' {
                c
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if fl.contains("orientacao do") && (fl.contains("primeiro") || fl.contains("primeira")) {
        for intro in [
            "declaramos que ",
            "certificamos que ",
            "declaro que ",
            "certifico que ",
        ] {
            if let Some(i) = fl.find(intro) {
                let lista = &fl[i + intro.len()..];
                let primeiro = lista.split([',', ';']).next().unwrap_or("");
                let primeiro = primeiro.split(" e ").next().unwrap_or("");
                if mentions_person(primeiro, nome, citacoes) {
                    return Some("orientacoes");
                }
                break;
            }
        }
    }
    let mut papel = "bancas";
    for linha in text.lines().filter(|l| mentions_person(l, nome, citacoes)) {
        let f = crate::db::fold(linha);
        let tem = |ws: &[&str]| ws.iter().any(|w| f.contains(w));
        if tem(&[
            "student",
            "aluno",
            "aluna",
            "discente",
            "candidato",
            "candidata",
            "mestrando",
            "doutorando",
            "defendente",
        ]) {
            return Some("formacao");
        }
        if tem(&[
            "presidente",
            "president",
            "orientador",
            "orientadora",
            "advisor",
            "adviser",
            "supervisor",
            "chair",
        ]) {
            papel = "orientacoes";
        }
    }
    Some(papel)
}

/// Dá a cada categoria de `pisos` pelo menos a probabilidade indicada (a soma dos pisos deve
/// ficar abaixo de 1); as demais encolhem na mesma proporção. Usado quando uma pista decisiva
/// do texto contradiz o modelo.
pub fn priorizar(sug: &mut Vec<Suggestion>, pisos: &[(&str, f64)]) {
    for (cat, _) in pisos {
        if !sug.iter().any(|s| s.category == *cat) {
            sug.push(Suggestion {
                category: cat.to_string(),
                tipo: String::new(),
                prob: 0.0,
            });
        }
    }
    let piso_de = |c: &str| pisos.iter().find(|(k, _)| *k == c).map(|(_, p)| *p);
    let mut fixo = 0.0;
    for s in sug.iter_mut() {
        if let Some(p) = piso_de(&s.category) {
            s.prob = s.prob.max(p);
            fixo += s.prob;
        }
    }
    let resto: f64 = sug
        .iter()
        .filter(|s| piso_de(&s.category).is_none())
        .map(|s| s.prob)
        .sum();
    let sobra = (1.0 - fixo).max(0.0);
    for s in sug.iter_mut().filter(|s| piso_de(&s.category).is_none()) {
        s.prob = if resto > 0.0 {
            s.prob * sobra / resto
        } else {
            0.0
        };
    }
    let total: f64 = sug.iter().map(|s| s.prob).sum::<f64>().max(1e-9);
    sug.iter_mut().for_each(|s| s.prob /= total);
    sug.sort_by(|a, b| b.prob.total_cmp(&a.prob));
}

/// O documento cita a pessoa? Basta o primeiro e o último nome, ou o sobrenome de uma
/// forma de citação ("OLIVOTO, T.") junto com o primeiro nome.
pub fn mentions_person(text: &str, nome: &str, citacoes: &str) -> bool {
    let words = |s: &str| -> Vec<String> {
        crate::db::fold(s)
            .chars()
            .map(|c| if c.is_alphanumeric() { c } else { ' ' })
            .collect::<String>()
            .split_whitespace()
            .filter(|w| w.len() > 1 && !["de", "da", "do", "das", "dos"].contains(w))
            .map(str::to_string)
            .collect()
    };
    let doc: HashSet<String> = words(text).into_iter().collect();
    let n = words(nome);
    if n.len() >= 2 && doc.contains(&n[0]) && doc.contains(&n[n.len() - 1]) {
        return true;
    }
    citacoes.split(';').any(|c| {
        let Some((sur, _)) = c.split_once(',') else {
            return false;
        };
        let sur = words(sur);
        !sur.is_empty()
            && sur.iter().all(|w| doc.contains(w))
            && n.first().map(|f| doc.contains(f)).unwrap_or(true)
    })
}

// ---------------- diagnóstico (validação "deixa um de fora") ----------------

#[derive(Debug, Clone, Default, Serialize)]
pub struct DiagCategoria {
    pub categoria: String,
    pub n: usize,
    pub acertos: usize,
    pub acertos_tipo: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiagConfusao {
    pub real: String,
    pub previsto: String,
    pub n: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiagErro {
    pub path: String,
    pub real: String,
    pub real_tipo: String,
    pub previsto: String,
    pub previsto_tipo: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Diagnostico {
    /// Comprovantes com texto avaliados.
    pub avaliados: usize,
    /// Comprovantes sem texto no índice (digitalizados: na prática passam por OCR).
    pub sem_texto: usize,
    pub acerto_categoria: usize,
    /// A categoria certa estava entre as duas primeiras sugestões.
    pub acerto_top2: usize,
    pub acerto_tipo: usize,
    pub por_categoria: Vec<DiagCategoria>,
    pub confusoes: Vec<DiagConfusao>,
    pub erros: Vec<DiagErro>,
}

/// Mede a classificação com os próprios comprovantes: cada um é classificado por um modelo
/// treinado com todos os outros. Usa o texto já guardado em `doc_index`.
pub fn evaluate(conn: &Connection, docs: &[TrainDoc]) -> Diagnostico {
    let mut idx: HashMap<String, (String, i64)> = HashMap::new();
    if let Ok(mut st) = conn.prepare("SELECT path, tokens, chars FROM doc_index") {
        if let Ok(rows) = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                r.get::<_, Option<i64>>(2)?.unwrap_or(0),
            ))
        }) {
            for (p, t, c) in rows.flatten() {
                idx.insert(p, (t, c));
            }
        }
    }
    let toks: Vec<HashSet<String>> = docs
        .iter()
        .map(|d| {
            doc_tokens(
                &idx.get(&d.path).map(|x| x.0.clone()).unwrap_or_default(),
                &d.record_text,
            )
        })
        .collect();
    let mut m = Model::default();
    for (d, t) in docs.iter().zip(&toks) {
        m.add(&class_key(&d.category, &d.tipo), t, 1);
    }
    let items: Vec<(String, HashSet<String>)> = docs
        .iter()
        .zip(&toks)
        .map(|(d, t)| (class_key(&d.category, &d.tipo), t.clone()))
        .collect();
    let knn = Knn::build(&items);
    let valid: HashSet<String> = crate::tools::all_categories(conn).into_iter().collect();

    let mut out = Diagnostico::default();
    let mut por_cat: HashMap<String, DiagCategoria> = HashMap::new();
    let mut conf: HashMap<(String, String), usize> = HashMap::new();
    for (i, (d, t)) in docs.iter().zip(&toks).enumerate() {
        let (text, chars) = idx.get(&d.path).cloned().unwrap_or_default();
        if chars < 60 {
            out.sem_texto += 1;
            continue;
        }
        out.avaliados += 1;
        let key = class_key(&d.category, &d.tipo);
        m.add(&key, t, -1);
        let r = suggest(&m, &knn, &text, "", &valid, Some(i));
        m.add(&key, t, 1);
        let e = por_cat
            .entry(d.category.clone())
            .or_insert_with(|| DiagCategoria {
                categoria: d.category.clone(),
                ..Default::default()
            });
        e.n += 1;
        let top = r.first();
        if top.map(|s| s.category == d.category).unwrap_or(false) {
            out.acerto_categoria += 1;
            e.acertos += 1;
            if top.map(|s| s.tipo == d.tipo).unwrap_or(false) {
                out.acerto_tipo += 1;
                e.acertos_tipo += 1;
            }
        } else {
            let prev = top
                .map(|s| s.category.clone())
                .unwrap_or_else(|| "?".into());
            *conf.entry((d.category.clone(), prev.clone())).or_default() += 1;
            if out.erros.len() < 30 {
                out.erros.push(DiagErro {
                    path: d.path.clone(),
                    real: d.category.clone(),
                    real_tipo: d.tipo.clone(),
                    previsto: prev,
                    previsto_tipo: top.map(|s| s.tipo.clone()).unwrap_or_default(),
                });
            }
        }
        if r.iter().take(2).any(|s| s.category == d.category) {
            out.acerto_top2 += 1;
        }
    }
    out.por_categoria = por_cat.into_values().collect();
    out.por_categoria.sort_by_key(|c| std::cmp::Reverse(c.n));
    out.confusoes = conf
        .into_iter()
        .map(|((real, previsto), n)| DiagConfusao { real, previsto, n })
        .collect();
    out.confusoes
        .sort_by(|a, b| b.n.cmp(&a.n).then(a.real.cmp(&b.real)));
    out.confusoes.truncate(10);
    out
}

// ---------------- registros existentes ----------------

/// Registros SEM comprovante cujo texto aparece no documento (título, aluno, descrição).
/// Palavras de instituição e de programa: aparecem em quase todo comprovante e não indicam
/// de qual registro ele é.
const GENERICAS: &[&str] = &[
    "programa",
    "projeto",
    "curso",
    "universidade",
    "federal",
    "estadual",
    "departamento",
    "centro",
    "graduacao",
    "pesquisa",
    "extensao",
    "nacional",
    "instituto",
    "faculdade",
    "escola",
    "campus",
    "brasil",
];

/// Registros sem comprovante que batem com o documento. `pessoa` = (nome, nomes de citação) do
/// pesquisador: as palavras do nome dele não contam (estão em quase todo comprovante).
pub fn match_records(
    conn: &Connection,
    text: &str,
    cats: &[String],
    pessoa: Option<(&str, &str)>,
) -> Vec<RecordMatch> {
    let mut out = Vec::new();
    // DOI no documento = ligação certa com a produção de mesmo DOI (em qualquer categoria sugerida)
    let doc_doi = crate::metadata::find_doi(text).map(|d| d.to_ascii_lowercase());
    let mut by_doi: HashSet<(String, i64)> = HashSet::new();
    if let Some(d) = &doc_doi {
        if let Ok(recs) = queries::get_records(conn, "producoes", None, None, None) {
            for r in recs {
                let no_proof = r
                    .path
                    .as_deref()
                    .map(|p| p.trim().is_empty())
                    .unwrap_or(true);
                let rd = r
                    .identifier
                    .as_deref()
                    .and_then(crate::metadata::find_doi)
                    .or_else(|| r.url.as_deref().and_then(crate::metadata::find_doi))
                    .map(|x| x.to_ascii_lowercase());
                if no_proof && rd.as_deref() == Some(d.as_str()) {
                    by_doi.insert(("producoes".into(), r.id));
                    out.push(RecordMatch {
                        category: "producoes".into(),
                        id: r.id,
                        label: r.titulo.clone().unwrap_or_default(),
                        ano: r.ano,
                        score: 1.0,
                        via: "doi".into(),
                    });
                }
            }
        }
    }
    let doc: HashSet<String> = tokens(text).into_iter().collect();
    if doc.len() < 5 {
        return out;
    }
    let doc_seq = format!(" {} ", folded(text));
    let mut ignorar: HashSet<String> = GENERICAS.iter().map(|w| w.to_string()).collect();
    if let Some((nome, cit)) = pessoa {
        ignorar.extend(tokens(nome));
        ignorar.extend(tokens(cit));
    }
    for cat in cats {
        let Ok(recs) = queries::get_records(conn, cat, None, None, None) else {
            continue;
        };
        for r in recs.into_iter().filter(|r| {
            r.path
                .as_deref()
                .map(|p| p.trim().is_empty())
                .unwrap_or(true)
                && !by_doi.contains(&(cat.clone(), r.id))
        }) {
            let main = [&r.titulo, &r.descricao, &r.disciplina]
                .iter()
                .filter_map(|x| x.as_deref())
                .collect::<Vec<_>>()
                .join(" ");
            let mt: Vec<String> = tokens(&main)
                .into_iter()
                .filter(|t| t.len() >= 4 && !ignorar.contains(t))
                .collect();
            if mt.len() < 2 {
                continue;
            }
            let mut hit = mt.iter().filter(|t| doc.contains(*t)).count() as f64 / mt.len() as f64;
            // título curto: palavras soltas batem por acaso. Exige o título inteiro, em sequência,
            // e mesmo assim não passa de ~67% (3 palavras) ou ~83% (4 palavras).
            if mt.len() <= 4 {
                let seq = format!(" {} ", folded(&main));
                if !doc_seq.contains(&seq) {
                    continue;
                }
                hit *= (mt.len() as f64 + 1.0) / 6.0;
            }
            let aluno_ok = r.aluno.as_deref().map(|a| {
                let at: Vec<String> = tokens(a);
                !at.is_empty() && at.iter().all(|t| doc.contains(t))
            });
            let score = match aluno_ok {
                Some(true) => (hit * 0.7 + 0.3).min(1.0),
                Some(false) => hit * 0.7,
                None => hit,
            };
            if score >= 0.6 {
                let label = [
                    r.aluno.clone(),
                    r.titulo
                        .clone()
                        .or(r.descricao.clone())
                        .or(r.disciplina.clone()),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" — ");
                out.push(RecordMatch {
                    category: cat.clone(),
                    id: r.id,
                    label,
                    ano: r.ano,
                    score,
                    via: "texto".into(),
                });
            }
        }
    }
    out.sort_by(|a, b| b.score.total_cmp(&a.score));
    out.truncate(5);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Validação "deixa um de fora" nos comprovantes reais (coerência dos números):
    /// LATTES_REAL_DIR=/caminho/da/pasta cargo test --lib loocv
    #[test]
    fn loocv_on_real_data_if_enabled() {
        let Ok(dir) = std::env::var("LATTES_REAL_DIR") else {
            return;
        };
        let root = Path::new(&dir);
        let conn = rusqlite::Connection::open_with_flags(
            root.join("lattes.db"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap();
        let docs = training_docs(&conn, root);
        let d = evaluate(&conn, &docs);
        // os números ficam na ferramenta "Diagnóstico da classificação"; aqui só a coerência
        assert!(d.avaliados + d.sem_texto <= docs.len());
        assert!(d.acerto_tipo <= d.acerto_categoria && d.acerto_categoria <= d.acerto_top2);
        assert!(d.acerto_top2 <= d.avaliados);
    }

    #[test]
    fn evaluate_counts_hits_and_confusions() {
        let conn = crate::db::open_in_memory().unwrap();
        let mut docs = Vec::new();
        let mut add = |i: usize, cat: &str, tipo: &str, text: &str| {
            let path = format!("x/{}.pdf", i);
            conn.execute(
                "INSERT INTO doc_index (path, size, mtime, tokens, chars) VALUES (?1, 1, 1, ?2, 500)",
                rusqlite::params![path, tokens(text).join(" ")],
            )
            .unwrap();
            docs.push(TrainDoc {
                category: cat.into(),
                tipo: tipo.into(),
                path,
                record_text: String::new(),
            });
        };
        let banca = "certificamos participou banca examinadora defesa dissertação mestrado programa pós-graduação membro titular";
        let evento = "certificamos participou congresso brasileiro melhoramento plantas ouvinte carga horária simpósio";
        for i in 0..6 {
            add(i, "bancas", "Mestrado", banca);
            add(10 + i, "eventos", "Participação", evento);
        }
        // um documento ambíguo, rotulado como evento mas com texto de banca
        add(99, "eventos", "Participação", banca);
        let d = evaluate(&conn, &docs);
        assert_eq!(d.avaliados, 13);
        assert_eq!(d.sem_texto, 0);
        assert_eq!(d.acerto_categoria, 12);
        assert_eq!(d.confusoes.len(), 1);
        assert_eq!(
            (
                d.confusoes[0].real.as_str(),
                d.confusoes[0].previsto.as_str()
            ),
            ("eventos", "bancas")
        );
        assert_eq!(d.erros[0].path, "x/99.pdf");
        let ev = d
            .por_categoria
            .iter()
            .find(|c| c.categoria == "eventos")
            .unwrap();
        assert_eq!((ev.n, ev.acertos), (7, 6));
    }

    #[test]
    fn extracts_fields_from_certificates() {
        let t = "CERTIFICADO\nCertificamos que Tiago Olivoto participou como membro da banca examinadora do Trabalho de Conclusão de Curso intitulado “Seleção genômica em milho tropical” do aluno JOÃO DA SILVA SANTOS, realizada em 12 de março de 2024. Florianópolis, 15 de março de 2024.";
        let f = extract_fields(t);
        assert_eq!(f.ano, Some(2024));
        assert_eq!(f.aluno.as_deref(), Some("João da Silva Santos"));
        assert_eq!(
            f.titulo.as_deref(),
            Some("Seleção genômica em milho tropical")
        );
        let t2 = "Certificamos que Tiago Olivoto participou do 13º Congresso Brasileiro de Melhoramento de Plantas, realizado em Gramado, com carga horária de 20 horas.";
        let f2 = extract_fields(t2);
        assert_eq!(f2.horas, Some(20));
        assert!(f2
            .descricao
            .unwrap()
            .starts_with("13º Congresso Brasileiro de Melhoramento de Plantas"));
    }

    #[test]
    fn prefers_activity_date_over_issue_date() {
        let t = "Certificamos que Fulano participou do Congresso X, realizado em 12 de março de 2023. Florianópolis, 20 de janeiro de 2024.";
        assert_eq!(extract_fields(t).ano, Some(2023));
        // sem indicação de atividade, vale a data mais recente
        let t2 = "Declaração emitida em 10/05/2022. Validade até 10/05/2024.";
        assert_eq!(extract_fields(t2).ano, Some(2024));
        let t3 = "Defesa de dissertação defendida no dia 3 de agosto de 2021. Emitido em 2 de fevereiro de 2022.";
        assert_eq!(extract_fields(t3).ano, Some(2021));
    }

    #[test]
    fn detects_role_and_refines_tipo() {
        let p = |t: &str| detect_papel(t).map(|x| x.0);
        assert_eq!(
            p("Certificamos que participou como ouvinte do Simpósio"),
            Some("ouvinte")
        );
        assert_eq!(
            p("apresentou o trabalho intitulado X na forma de pôster"),
            Some("apresentador")
        );
        assert_eq!(
            p("proferiu a palestra Melhoramento de plantas"),
            Some("palestrante")
        );
        assert_eq!(
            p("integrou a Comissão Organizadora do evento"),
            Some("organizador")
        );
        assert_eq!(
            p("participou da banca examinadora da defesa de dissertação de mestrado"),
            Some("banca_mestrado")
        );
        assert_eq!(
            p("membro da banca de exame de qualificação de doutorado"),
            Some("banca_qualif_doutorado")
        );
        assert_eq!(
            p("membro da banca de exame de qualificação"),
            Some("banca_qualificacao")
        );
        // a lista "bancas de Mestrado, Doutorado e Exame de Qualificação" não decide o nível
        assert_eq!(
            p(
                "participou das bancas de Mestrado, Doutorado e Exame de Qualificação:
Qualificação ao Mestrado"
            ),
            Some("banca_qualif_mestrado")
        );
        // ata de defesa em que outro membro é coorientador continua sendo banca
        assert_eq!(
            p("Ata da sessão pública de apresentação do TCC II, sob coorientação da professora X. A banca examinadora"),
            Some("banca_tcc")
        );
        assert_eq!(
            p("banca do Trabalho de Conclusão de Curso"),
            Some("banca_tcc")
        );
        assert_eq!(
            p("atuou como co-orientador da dissertação"),
            Some("coorientacao")
        );
        assert_eq!(p("texto sem nenhum papel"), None);

        let tipos: Vec<String> = [
            "Participação em eventos",
            "Apresentação de trabalho",
            "Organização de eventos",
            "Palestras",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            refine_tipo("ouvinte", &tipos).as_deref(),
            Some("Participação em eventos")
        );
        assert_eq!(
            refine_tipo("apresentador", &tipos).as_deref(),
            Some("Apresentação de trabalho")
        );
        assert_eq!(
            refine_tipo("palestrante", &tipos).as_deref(),
            Some("Palestras")
        );
        assert_eq!(refine_tipo("banca_mestrado", &tipos), None);
        let bancas: Vec<String> = [
            "Mestrado",
            "Doutorado",
            "Trabalho de conclusão de curso de graduação",
            "Exame de qualificação",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            refine_tipo("banca_doutorado", &bancas).as_deref(),
            Some("Doutorado")
        );
        assert_eq!(
            refine_tipo("banca_tcc", &bancas).as_deref(),
            Some("Trabalho de conclusão de curso de graduação")
        );
        assert_eq!(
            refine_tipo("banca_qualificacao", &bancas).as_deref(),
            Some("Exame de qualificação")
        );
        // com "Qualificação de doutorado" entre os tipos, a banca de doutorado continua "Doutorado"
        let bancas2: Vec<String> = [
            "Mestrado",
            "Doutorado",
            "Qualificação de doutorado",
            "Qualificação de mestrado",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            refine_tipo("banca_doutorado", &bancas2).as_deref(),
            Some("Doutorado")
        );
        assert_eq!(
            refine_tipo("banca_qualif_doutorado", &bancas2).as_deref(),
            Some("Qualificação de doutorado")
        );
        assert_eq!(
            refine_tipo("banca_qualif_mestrado", &bancas2).as_deref(),
            Some("Qualificação de mestrado")
        );
    }

    #[test]
    fn extrai_candidato_e_titulo_de_bancas() {
        let casos: &[(&str, &str, &str)] = &[
            // atestado com título em CAIXA ALTA e nome científico
            (
                "ATESTADO

Atestamos para os devidos fins que o (a) acadêmico(a) JOANA 

PRADO apresentou o Trabalho de Conclusão de Curso no curso de AGRONOMIA, no 

ano/semestre 2019/2, com o título EFEITO DE Bradyrhizobium japonicum E DE 

FÓSFORO NA SOJA, sendo Me. Carla Dias (orientadora) e os professores fazendo parte da banca avaliadora.",
                "Joana Prado",
                "Efeito de Bradyrhizobium japonicum e de fósforo na soja",
            ),
            // ata com título em texto corrido
            (
                "ATA DA SESSÃO PÚBLICA DE APRESENTAÇÃO DO TCC II
foi realizada a sessão pública de apresentação do TCC II do aluno Pedro Alves Lima, matrícula nº 123, intitulado Modelos lineares mistos para ensaios de milho, em cumprimento aos requisitos. A banca examinadora",
                "Pedro Alves Lima",
                "Modelos lineares mistos para ensaios de milho",
            ),
            // certificado com "estudante" e "nível Doutorado"
            (
                "Certificamos que os professores Ana Reis, presidente, e Bruno Costa participaram da Banca de Qualificação da
estudante Helena Martins Rocha do Programa de Pós-Graduação em Genética, nível Doutorado, ocorrida em 16 de julho de 2026.",
                "Helena Martins Rocha",
                "",
            ),
            // formulário com rótulo "Título" numa linha e o título na seguinte
            (
                "FORMULÁRIO DE DEFESA DE TESE
Discente: Rafael Souza Neto
Título
Seleção genômica em trigo tropical
Data: 10/03/2025
Banca examinadora",
                "Rafael Souza Neto",
                "Seleção genômica em trigo tropical",
            ),
        ];
        for (texto, aluno, titulo) in casos {
            let f = extract_fields(texto);
            assert_eq!(f.aluno.as_deref(), Some(*aluno), "aluno em: {texto}");
            if titulo.is_empty() {
                assert_eq!(titulo_defesa(texto), None, "título em: {texto}");
            } else {
                assert_eq!(f.titulo.as_deref(), Some(*titulo), "título em: {texto}");
            }
        }
        assert_eq!(
            detect_papel(casos[2].0).map(|x| x.0),
            Some("banca_qualif_doutorado")
        );
        // cabeçalho de tabela não vira nome de aluno
        let tabela = "Declaramos que o Prof. X participou da(s) seguinte(s) banca(s) de Mestrado:

Aluno Título Data

Qualificação ao Mestrado

Paulo Teste 24/08/2023";
        assert!(extract_fields(tabela)
            .aluno
            .is_none_or(|n| !n.contains("Título")));
    }

    #[test]
    fn checks_researcher_name() {
        let nome = "Tiago de Olivoto Silva";
        let cit = "OLIVOTO, T.;OLIVOTO, TIAGO";
        assert!(mentions_person(
            "Certificamos que TIAGO SILVA participou",
            nome,
            cit
        ));
        assert!(mentions_person(
            "Certificamos que Tiago Olivoto participou",
            nome,
            cit
        ));
        assert!(!mentions_person(
            "Certificamos que Maria Souza participou",
            nome,
            cit
        ));
        assert!(!mentions_person(
            "Autores: Olivoto, A.; Pereira, B.",
            nome,
            cit
        ));
    }

    #[test]
    fn issuer_cues_point_to_category() {
        assert!(
            cues(
                &folded("Certificado emitido por Even3"),
                "Certificado emitido por Even3"
            )
            .get("eventos")
            .copied()
            .unwrap_or(0.0)
                > 0.0
        );
        let c = cues(
            &folded("SIGAA - Turma da disciplina Bioestatística, docente responsável"),
            "",
        );
        assert!(c.get("disciplinas").copied().unwrap_or(0.0) > 0.0);
    }

    /// Formulário de defesa em inglês (modelo da UFV), com nomes fictícios.
    fn formulario_defesa(membro: &str, aluno: &str) -> String {
        format!(
            "UNIVERSIDADE FEDERAL DE VIÇOSA
Research and Graduate Studies Office
Thesis Defense Form
             Student: {aluno} Enrollment number: 95300
Program: Fitotecnia Level: Doutorado
             Title
From High-Throughput Phenotyping of Heat Stress Tolerance to Simulation-Based Program Design in Wheat Breeding
             Approved Failed Date of defense: 04/12/2026
Members of the examination board Title Signature
             Carlos Pereira (Presidente) Doutorado
Ana Souza Doutorado
{membro} Doutorado
             Thesis Appraisal Confidential Non-confidential"
        )
    }

    #[test]
    fn reconhece_defesa_e_papel_do_pesquisador() {
        let t = formulario_defesa("Maria Lima", "João Alves");
        assert!(is_defesa(&t));
        assert_eq!(detect_papel(&t).map(|p| p.0), Some("banca_doutorado"));
        // membro → banca; presidente → orientação; aluno → formação; ausente → nada
        assert_eq!(papel_na_defesa(&t, "Maria Lima", ""), Some("bancas"));
        assert_eq!(
            papel_na_defesa(&t, "Carlos Pereira", ""),
            Some("orientacoes")
        );
        assert_eq!(papel_na_defesa(&t, "João Alves", ""), Some("formacao"));
        assert_eq!(papel_na_defesa(&t, "Pedro Rocha", ""), None);
        // certificado de evento não é defesa
        assert!(!is_defesa(
            "Certificamos que Maria Lima participou do Congresso Brasileiro de Genética"
        ));
        // nível declarado vence a titulação dos membros
        let m = t
            .replace("Level: Doutorado", "Level: Mestrado")
            .replace("Thesis Defense", "Dissertation Defense");
        assert_eq!(detect_papel(&m).map(|p| p.0), Some("banca_mestrado"));
        // declaração da UFSC: o primeiro da lista preside e orienta
        let ufsc = "Declaramos que Maria Lima, Ana Souza e Carlos Pereira, sob a presidência e orientação#do(a) primeiro(a), participaram da banca avaliadora de Trabalho de Conclusão do Curso de Graduação em Agronomia, referente à defesa do trabalho X.";
        assert_eq!(papel_na_defesa(ufsc, "Maria Lima", ""), Some("orientacoes"));
        assert_eq!(papel_na_defesa(ufsc, "Ana Souza", ""), Some("bancas"));
        // em português
        let pt = "ATA DE DEFESA DE DISSERTAÇÃO. Reuniu-se a banca examinadora composta pelos professores Maria Lima e Ana Souza.";
        assert!(is_defesa(pt));
        assert_eq!(papel_na_defesa(pt, "Maria Lima", ""), Some("bancas"));
    }

    #[test]
    fn priorizar_eleva_e_reescala() {
        let s = |c: &str, p: f64| Suggestion {
            category: c.into(),
            tipo: String::new(),
            prob: p,
        };
        let mut v = vec![
            s("eventos", 0.47),
            s("producoes", 0.30),
            s("bancas", 0.11),
            s("formacao", 0.12),
        ];
        priorizar(&mut v, &[("bancas", 0.85)]);
        assert_eq!(v[0].category, "bancas");
        assert!((v[0].prob - 0.85).abs() < 1e-9);
        let soma: f64 = v.iter().map(|x| x.prob).sum();
        assert!((soma - 1.0).abs() < 1e-9);
        assert!(v[1].category == "eventos" && v[1].prob < 0.1);
        // categoria ausente entra na lista
        let mut w = vec![s("eventos", 1.0)];
        priorizar(&mut w, &[("bancas", 0.6)]);
        assert_eq!((w[0].category.as_str(), w.len()), ("bancas", 2));
        // orientação com banca como segunda opção
        let mut z = vec![s("eventos", 0.6), s("producoes", 0.4)];
        priorizar(&mut z, &[("orientacoes", 0.65), ("bancas", 0.25)]);
        let cats: Vec<&str> = z.iter().map(|x| x.category.as_str()).collect();
        assert_eq!(&cats[..2], &["orientacoes", "bancas"]);
        assert!((z.iter().map(|x| x.prob).sum::<f64>() - 1.0).abs() < 1e-9);
    }

    #[test]
    fn match_records_ignora_nome_e_titulo_curto() {
        let conn = crate::db::open_in_memory().unwrap();
        conn.execute_batch(
            "INSERT INTO producoes (id, ano, tipo, titulo) VALUES
               (1, 2024, 'Artigos completos', 'High-throughput phenotyping'),
               (2, 2014, 'Entrevistas', 'Programa Estrada Aberta com Maria Lima'),
               (3, 2025, 'Artigos completos', 'Simulation-based program design in wheat breeding for heat stress');",
        )
        .unwrap();
        let t = formulario_defesa("Maria Lima", "João Alves");
        let cats = ["producoes".to_string()];
        let m = match_records(&conn, &t, &cats, Some(("Maria Lima", "LIMA, M.")));
        let ids: Vec<i64> = m.iter().map(|r| r.id).collect();
        // o nome da pessoa e "programa" não contam: o registro 2 sai
        assert!(!ids.contains(&2), "{:?}", m);
        // título curto (3 palavras) em sequência: aparece, mas sem 100%
        let r1 = m
            .iter()
            .find(|r| r.id == 1)
            .expect("título curto em sequência");
        assert!(r1.score < 0.7, "{}", r1.score);
        // título longo com as palavras no documento continua batendo forte
        assert!(m.iter().any(|r| r.id == 3 && r.score > 0.9), "{:?}", m);
        // título curto fora de sequência não bate
        let m2 = match_records(&conn, "Phenotyping methods. A high wall. Throughput of the pipeline. Outras palavras quaisquer.", &cats, None);
        assert!(!m2.iter().any(|r| r.id == 1), "{:?}", m2);
    }

    #[test]
    fn match_records_uses_doi_first() {
        let conn = crate::db::open_in_memory().unwrap();
        conn.execute_batch(
            "INSERT INTO producoes (id, ano, tipo, titulo, identifier) VALUES
               (1, 2024, 'Artigos completos', 'Um título totalmente diferente do texto', '10.1000/XYZ'),
               (2, 2024, 'Artigos completos', 'Outro artigo', '10.1000/outro');",
        )
        .unwrap();
        let text = "Journal of Tests. https://doi.org/10.1000/xyz Abstract: nada a ver com o título cadastrado.";
        let m = match_records(&conn, text, &["eventos".to_string()], None);
        assert_eq!(m.len(), 1);
        assert_eq!((m[0].id, m[0].score), (1, 1.0));
    }

    #[test]
    fn naive_bayes_learns() {
        let mut m = Model::default();
        let s = |x: &str| -> HashSet<String> { tokens(x).into_iter().collect() };
        m.add(
            "bancas|Mestrado",
            &s("banca examinadora defesa dissertação mestrado membro"),
            1,
        );
        m.add(
            "eventos|Participação",
            &s("certificamos participou congresso brasileiro ouvinte"),
            1,
        );
        m.add(
            "formacao|Curso",
            &s("certificamos concluiu curso carga horária minicurso"),
            1,
        );
        let valid: HashSet<String> = ["bancas", "eventos", "formacao"]
            .iter()
            .map(|x| x.to_string())
            .collect();
        let r = classify(
            &m,
            "Certificamos que participou do congresso como ouvinte",
            "x.pdf",
            &valid,
        );
        assert_eq!(r[0].category, "eventos");
        let r = classify(
            &m,
            "Participou da banca examinadora de defesa de dissertação",
            "",
            &valid,
        );
        assert_eq!(r[0].category, "bancas");
    }

    #[test]
    fn doc_index_batch_and_model_cache_invalidate() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA_SQL).unwrap();
        store_index(
            &conn,
            &[
                (
                    "a.pdf".to_string(),
                    100,
                    1000,
                    "banca examinadora mestrado".to_string(),
                    26,
                ),
                (
                    "b.pdf".to_string(),
                    200,
                    2000,
                    "congresso brasileiro ouvinte".to_string(),
                    27,
                ),
            ],
        );
        let idx = load_doc_index(&conn);
        assert_eq!(idx.len(), 2);
        assert_eq!(idx.get("a.pdf").map(|x| x.0), Some(100));

        let docs = vec![
            TrainDoc {
                category: "bancas".into(),
                tipo: "Mestrado".into(),
                path: "a.pdf".into(),
                record_text: "defesa".into(),
            },
            TrainDoc {
                category: "eventos".into(),
                tipo: "Participação".into(),
                path: "b.pdf".into(),
                record_text: "evento".into(),
            },
        ];
        let valid: HashSet<String> = ["bancas", "eventos"]
            .iter()
            .map(|s| s.to_string())
            .collect();

        let (m1, _) = build_all(&conn, &docs);
        assert_eq!(m1.ndocs, 2);
        let s1 = suggest_cached(
            &conn,
            &docs,
            "banca examinadora mestrado",
            "a.pdf",
            &valid,
            None,
        );
        assert_eq!(s1[0].category, "bancas");

        // Second call with another in-memory DB having a different doc_index must not hit stale cache
        let conn2 = Connection::open_in_memory().unwrap();
        conn2.execute_batch(SCHEMA_SQL).unwrap();
        store_index(
            &conn2,
            &[
                (
                    "c.pdf".to_string(),
                    50,
                    500,
                    "portaria designar chefia".to_string(),
                    23,
                ),
                ("d.pdf".to_string(), 60, 600, "".to_string(), 0),
            ],
        );
        let docs2 = vec![
            TrainDoc {
                category: "encargos".into(),
                tipo: "Chefia".into(),
                path: "c.pdf".into(),
                record_text: "portaria".into(),
            },
            TrainDoc {
                category: "eventos".into(),
                tipo: "Congresso".into(),
                path: "d.pdf".into(),
                record_text: "evento".into(),
            },
        ];
        let valid2: HashSet<String> = ["bancas", "eventos", "encargos"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let (m2, _) = build_all(&conn2, &docs2);
        assert_eq!(m2.ndocs, 2);
        let s2 = suggest_cached(
            &conn2,
            &docs2,
            "portaria designar chefia",
            "c.pdf",
            &valid2,
            None,
        );
        assert_eq!(s2[0].category, "encargos");

        // Updating doc_index on existing connection invalidates cache
        store_index(
            &conn2,
            &[(
                "d.pdf".to_string(),
                61,
                601,
                "palestra workshop simposio certificado".to_string(),
                38,
            )],
        );
        let s3 = suggest_cached(
            &conn2,
            &docs2,
            "palestra workshop simposio",
            "",
            &valid2,
            None,
        );
        assert_eq!(s3[0].category, "eventos");

        // Batch stale_paths detects missing and changed files
        let root = std::env::temp_dir().join(format!("lattes_cls_test_{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&root);
        let f_ok = root.join("ok.pdf");
        std::fs::write(&f_ok, b"abc").unwrap();
        let (ok_sz, ok_mt) = file_sig(&f_ok).unwrap();
        store_index(&conn2, &[("ok.pdf".into(), ok_sz, ok_mt, "ok".into(), 2)]);
        let docs_stale = vec![
            TrainDoc {
                category: "encargos".into(),
                tipo: "Chefia".into(),
                path: "ok.pdf".into(),
                record_text: "".into(),
            },
            TrainDoc {
                category: "encargos".into(),
                tipo: "Chefia".into(),
                path: "d.pdf".into(),
                record_text: "".into(),
            },
        ];
        let f_changed = root.join("d.pdf");
        std::fs::write(&f_changed, b"changed").unwrap();
        assert_eq!(
            stale_paths(&conn2, &root, &docs_stale),
            vec!["d.pdf".to_string()]
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}

#[cfg(test)]
mod scan_real {
    /// LATTES_REAL=1 cargo test --lib scan_images -- --nocapture
    #[test]
    fn scan_images_if_enabled() {
        let Ok(out) = std::env::var("LATTES_SCAN_OUT") else {
            return;
        };
        let root = std::path::Path::new("d:/Desktop/UFSC/lattes");
        let conn = rusqlite::Connection::open_with_flags(
            root.join("lattes.db"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap();
        let docs = super::training_docs(&conn, root);
        let (mut scanned, mut with_img, mut n) = (0, 0, 0);
        let mut list = String::new();
        for d in &docs {
            let full = crate::files::rel_join(root, &d.path);
            if !full
                .extension()
                .map(|e| e.eq_ignore_ascii_case("pdf"))
                .unwrap_or(false)
            {
                continue;
            }
            let t = std::panic::catch_unwind(|| super::pdf_text(&full)).unwrap_or_default();
            if t.chars().filter(|c| c.is_alphabetic()).count() >= 60 {
                continue;
            }
            scanned += 1;
            if let Some(img) = super::scan_image(&full) {
                with_img += 1;
                if n < 12 {
                    std::fs::write(format!("{}/scan_{}.jpg", out, n), &img).unwrap();
                    list.push_str(&format!("scan_{}.jpg\t{}\t{}\n", n, d.category, d.tipo));
                    n += 1;
                }
            }
        }
        std::fs::write(format!("{}/scan_list.tsv", out), list).unwrap();
        println!("digitalizados: {} | com imagem JPEG: {}", scanned, with_img);
    }
}

#[cfg(test)]
mod ocr_real {
    use super::*;
    /// Classifica os textos de OCR salvos em LATTES_SCAN_OUT/ocr.json
    #[test]
    fn classify_ocr_texts_if_enabled() {
        let Ok(dir) = std::env::var("LATTES_SCAN_OUT") else {
            return;
        };
        let Ok(raw) = std::fs::read_to_string(format!("{}/ocr.json", dir)) else {
            return;
        };
        let ocr: serde_json::Value = serde_json::from_str(&raw).unwrap();
        let list = std::fs::read_to_string(format!("{}/scan_list.tsv", dir)).unwrap();
        let root = Path::new("d:/Desktop/UFSC/lattes");
        let conn = Connection::open_with_flags(
            root.join("lattes.db"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap();
        let docs = training_docs(&conn, root);
        let paths: Vec<String> = docs.iter().map(|d| d.path.clone()).collect();
        let idx: HashMap<String, String> = extract_for_index(root, &paths)
            .into_iter()
            .map(|(p, _, _, t, _)| (p, t))
            .collect();
        let mut m = Model::default();
        let mut items = Vec::new();
        for d in &docs {
            let t = doc_tokens(
                idx.get(&d.path).map(|s| s.as_str()).unwrap_or(""),
                &d.record_text,
            );
            m.add(&class_key(&d.category, &d.tipo), &t, 1);
            items.push((class_key(&d.category, &d.tipo), t));
        }
        let knn = Knn::build(&items);
        let valid: HashSet<String> = crate::tools::all_categories(&conn).into_iter().collect();
        let mut ok = 0;
        let lines: Vec<&str> = list.lines().collect();
        for l in &lines {
            let c: Vec<&str> = l.split('\t').collect();
            let text = ocr[c[0]]["text"].as_str().unwrap_or("");
            let r = suggest(&m, &knn, text, "", &valid, None);
            let f = extract_fields(text);
            if r[0].category == c[1] {
                ok += 1;
            }
            println!(
                "{} esperado {}/{} -> {}/{} ({:.0}%) | ano={:?} horas={:?} desc={:?}",
                c[0],
                c[1],
                c[2],
                r[0].category,
                r[0].tipo,
                r[0].prob * 100.0,
                f.ano,
                f.horas,
                f.descricao.map(|s| s.chars().take(50).collect::<String>())
            );
        }
        println!("OCR: {}/{} categorias certas", ok, lines.len());
    }
}
