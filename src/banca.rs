//! Banca avaliadora de currículos (concursos e processos seletivos).
//!
//! O candidato exporta o currículo como pacote de inscrição: o mesmo .zip do backup completo
//! (banco + comprovantes), com o nome do candidato no manifesto. A banca importa um ou vários
//! pacotes; cada um é extraído em `<pasta de dados>/avaliacoes/<processo>/<candidato>/`, com o
//! banco migrado para a versão atual. A pontuação, a classificação e a ata são feitas na
//! interface, com os baremas do Simulador de Pontuação.

use crate::backup::{safe_rel, Manifest, DB_ENTRY, MANIFEST};
use crate::db::models::RecordDto;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub const DIR: &str = "avaliacoes";
/// PDF do currículo (com os comprovantes) dentro do pacote de inscrição.
pub const PDF_ENTRY: &str = "curriculo.pdf";
/// Manifesto opcional com o barema e as alocações de itens feitas pelo candidato.
pub const INSCRICAO_META_ENTRY: &str = "inscricao_barema.json";

/// Acrescenta o PDF do currículo a um pacote já gravado.
pub fn anexar_pdf(zip_path: &Path, pdf: &Path) -> Result<(), String> {
    use zip::write::SimpleFileOptions;
    let f = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(zip_path)
        .map_err(|e| format!("Não foi possível reabrir o pacote: {}", e))?;
    let mut zw = zip::ZipWriter::new_append(f).map_err(|e| e.to_string())?;
    zw.start_file(
        PDF_ENTRY,
        SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored)
            .large_file(true),
    )
    .map_err(|e| e.to_string())?;
    let mut src = std::fs::File::open(pdf).map_err(|e| format!("PDF do currículo: {}", e))?;
    std::io::copy(&mut src, &mut zw).map_err(|e| e.to_string())?;
    zw.finish().map_err(|e| e.to_string())?;
    Ok(())
}

/// Acrescenta o JSON de alocação do barema (`inscricao_barema.json`) a um pacote já gravado.
pub fn anexar_meta(zip_path: &Path, json_str: &str) -> Result<(), String> {
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    let f = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(zip_path)
        .map_err(|e| format!("Não foi possível reabrir o pacote: {}", e))?;
    let mut zw = zip::ZipWriter::new_append(f).map_err(|e| e.to_string())?;
    zw.start_file(
        INSCRICAO_META_ENTRY,
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
    )
    .map_err(|e| e.to_string())?;
    zw.write_all(json_str.as_bytes())
        .map_err(|e| e.to_string())?;
    zw.finish().map_err(|e| e.to_string())?;
    Ok(())
}

/// Selo de integridade do pacote: o SHA-256 de cada entrada e o código da inscrição.
pub const SELO_ENTRY: &str = "inscricao_hashes.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Selo {
    versao: u32,
    /// entrada do zip → SHA-256 do conteúdo
    arquivos: BTreeMap<String, String>,
    codigo: String,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// Código da inscrição: SHA-256 da lista "entrada:hash" (ordenada), uma por linha.
fn codigo_de(arquivos: &BTreeMap<String, String>) -> String {
    let mut h = Sha256::new();
    for (nome, sha) in arquivos {
        h.update(nome.as_bytes());
        h.update(b":");
        h.update(sha.as_bytes());
        h.update(b"\n");
    }
    hex(&h.finalize())
}

/// Escritor que calcula o SHA-256 do que passa por ele.
struct HashWriter<W: Write> {
    inner: W,
    h: Sha256,
}

impl<W: Write> HashWriter<W> {
    fn new(inner: W) -> Self {
        Self {
            inner,
            h: Sha256::new(),
        }
    }
    fn hex(self) -> String {
        hex(&self.h.finalize())
    }
}

impl<W: Write> Write for HashWriter<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.h.update(&buf[..n]);
        Ok(n)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

fn nome_entrada(e: &zip::read::ZipFile<'_, std::fs::File>) -> Result<String, String> {
    Ok(e.name().map_err(|e| e.to_string())?.replace('\\', "/"))
}

/// Sela o pacote já completo (banco, comprovantes, PDF e alocação): grava `inscricao_hashes.json`
/// com o hash de cada entrada e devolve o código da inscrição, que o candidato informa ao programa.
pub fn selar(zip_path: &Path) -> Result<String, String> {
    use zip::write::SimpleFileOptions;
    let mut arquivos = BTreeMap::new();
    {
        let f = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipArchive::new(f).map_err(|e| e.to_string())?;
        for i in 0..zip.len() {
            let mut e = zip.by_index(i).map_err(|e| e.to_string())?;
            if e.is_dir() {
                continue;
            }
            let nome = nome_entrada(&e)?;
            if nome == SELO_ENTRY {
                return Err("O pacote já está selado.".into());
            }
            let mut hw = HashWriter::new(std::io::sink());
            std::io::copy(&mut e, &mut hw).map_err(|e| format!("{}: {}", nome, e))?;
            arquivos.insert(nome, hw.hex());
        }
    }
    let codigo = codigo_de(&arquivos);
    let selo = Selo {
        versao: 1,
        arquivos,
        codigo: codigo.clone(),
    };
    let f = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(zip_path)
        .map_err(|e| format!("Não foi possível reabrir o pacote: {}", e))?;
    let mut zw = zip::ZipWriter::new_append(f).map_err(|e| e.to_string())?;
    zw.start_file(
        SELO_ENTRY,
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
    )
    .map_err(|e| e.to_string())?;
    zw.write_all(
        serde_json::to_string_pretty(&selo)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;
    zw.finish().map_err(|e| e.to_string())?;
    Ok(codigo)
}

/// Confere as entradas do pacote com o selo: (código, "ok" | "alterado" | "sem_selo", alterados).
fn conferir_selo(
    selo: Option<&Selo>,
    hashes: &BTreeMap<String, String>,
) -> (Option<String>, String, Vec<String>) {
    let Some(s) = selo else {
        return (None, "sem_selo".into(), Vec::new());
    };
    let mut alterados: Vec<String> = Vec::new();
    if codigo_de(&s.arquivos) != s.codigo {
        alterados.push(SELO_ENTRY.to_string());
    }
    for (nome, sha) in hashes {
        match s.arquivos.get(nome) {
            Some(x) if x == sha => {}
            Some(_) => alterados.push(nome.clone()),
            None => alterados.push(format!("{} (acrescentado)", nome)),
        }
    }
    for nome in s.arquivos.keys() {
        if !hashes.contains_key(nome) {
            alterados.push(format!("{} (removido)", nome));
        }
    }
    let estado = if alterados.is_empty() {
        "ok"
    } else {
        "alterado"
    };
    (Some(s.codigo.clone()), estado.into(), alterados)
}

/// Lê o manifesto `inscricao_barema.json` da pasta do candidato, se existir.
pub fn ler_alocacao(
    root: &Path,
    processo: &str,
    cand: &str,
) -> Result<Option<serde_json::Value>, String> {
    let p = pasta_candidato(root, processo, cand)?.join(INSCRICAO_META_ENTRY);
    if !p.is_file() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(&p).map_err(|e| e.to_string())?;
    let val = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    Ok(Some(val))
}

#[derive(Debug, Clone, Serialize)]
pub struct CandidatoImportado {
    pub id: String,
    pub nome: String,
    /// nome do arquivo .zip importado
    pub arquivo: String,
    /// pasta do candidato, relativa à pasta de dados
    pub pasta: String,
    pub arquivos: usize,
    pub registros: usize,
    pub versao: String,
    pub criado: String,
    /// PDF do currículo (relativo à pasta de dados), se veio no pacote
    pub pdf: Option<String>,
    /// código da inscrição gravado no selo do pacote
    pub codigo: Option<String>,
    /// "ok" (conteúdo confere com o selo), "alterado" ou "sem_selo" (pacote antigo)
    pub integridade: String,
    /// entradas que não conferem com o selo
    pub alterados: Vec<String>,
}

/// Identificadores de processo e candidato: só letras, números, "-" e "_" (viram nomes de pasta).
fn id_ok(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn pasta_processo(root: &Path, processo: &str) -> Result<PathBuf, String> {
    if !id_ok(processo) {
        return Err("Identificador de processo inválido".into());
    }
    Ok(root.join(DIR).join(processo))
}

pub fn pasta_candidato(root: &Path, processo: &str, cand: &str) -> Result<PathBuf, String> {
    if !id_ok(cand) {
        return Err("Identificador de candidato inválido".into());
    }
    Ok(pasta_processo(root, processo)?.join(cand))
}

/// Nome do candidato no banco: perfil (Dados Gerais › Ficha Cadastral).
fn nome_no_banco(conn: &Connection) -> Option<String> {
    let raw: String = conn
        .query_row(
            "SELECT value FROM app_metadata WHERE key = 'settings.profile'",
            [],
            |r| r.get(0),
        )
        .ok()?;
    let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let n = v.get("values")?.get("nome")?.as_str()?.trim().to_string();
    (!n.is_empty()).then_some(n)
}

/// Todos os registros do banco, por categoria (como `get_all_records`).
pub fn todos_registros(conn: &Connection) -> Result<HashMap<String, Vec<RecordDto>>, String> {
    let mut out = HashMap::new();
    for t in crate::db::schema::ENTITY_TABLES {
        let recs = crate::db::queries::get_records(conn, t, None, None, None)
            .map_err(|e| e.to_string())?;
        out.insert(t.to_string(), recs);
    }
    for k in crate::custom::keys(conn) {
        let recs = crate::custom::list(conn, &k, None, None, None).map_err(|e| e.to_string())?;
        out.insert(k, recs);
    }
    Ok(out)
}

/// Importa um pacote (.zip com lattes.db e comprovantes) para o processo.
pub fn importar(
    root: &Path,
    processo: &str,
    zip_path: &Path,
) -> Result<CandidatoImportado, String> {
    let f = std::fs::File::open(zip_path)
        .map_err(|e| format!("Não foi possível abrir '{}': {}", zip_path.display(), e))?;
    let mut zip = zip::ZipArchive::new(f)
        .map_err(|_| format!("'{}' não é um arquivo .zip válido.", zip_path.display()))?;
    if zip.by_name(DB_ENTRY).is_err() {
        return Err(format!(
            "'{}' não é um pacote do Lattes Manager (falta o banco {}). Peça ao candidato para gerar o pacote em Ferramentas › Concursos e bancas › Exportar currículo para inscrição.",
            zip_path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
            DB_ENTRY
        ));
    }
    let manifest: Option<Manifest> = zip.by_name(MANIFEST).ok().and_then(|mut m| {
        let mut s = String::new();
        m.read_to_string(&mut s).ok()?;
        serde_json::from_str(&s).ok()
    });
    let selo: Option<Selo> = zip.by_name(SELO_ENTRY).ok().and_then(|mut m| {
        let mut s = String::new();
        m.read_to_string(&mut s).ok()?;
        serde_json::from_str(&s).ok()
    });

    let id = uuid::Uuid::new_v4().simple().to_string()[..10].to_string();
    let dest = pasta_candidato(root, processo, &id)?;
    std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    let res = (|| -> Result<CandidatoImportado, String> {
        let mut arquivos = 0;
        // hash de cada entrada, para conferir com o selo
        let mut hashes = BTreeMap::new();
        for i in 0..zip.len() {
            let mut e = zip.by_index(i).map_err(|e| e.to_string())?;
            if e.is_dir() {
                continue;
            }
            let name = nome_entrada(&e)?;
            if name == SELO_ENTRY {
                continue;
            }
            let rel = if name == MANIFEST {
                None
            } else {
                safe_rel(&name)
            };
            let Some(rel) = rel else {
                // não extraído (manifesto ou caminho recusado), mas entra na conferência
                let mut hw = HashWriter::new(std::io::sink());
                std::io::copy(&mut e, &mut hw).map_err(|e| format!("{}: {}", name, e))?;
                hashes.insert(name, hw.hex());
                continue;
            };
            let out = dest.join(&rel);
            if let Some(d) = out.parent() {
                std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
            }
            let w = std::fs::File::create(&out).map_err(|e| format!("{}: {}", out.display(), e))?;
            let mut hw = HashWriter::new(w);
            std::io::copy(&mut e, &mut hw).map_err(|e| format!("{}: {}", name, e))?;
            hashes.insert(name.clone(), hw.hex());
            if name != DB_ENTRY && name != PDF_ENTRY && name != INSCRICAO_META_ENTRY {
                arquivos += 1;
            }
        }
        // abre (e migra para a versão atual) o banco do candidato
        let conn = crate::db::init_db(dest.join(DB_ENTRY))
            .map_err(|e| format!("Banco do candidato ilegível: {}", e))?;
        let registros = todos_registros(&conn)?.values().map(|v| v.len()).sum();
        let stem = zip_path
            .file_stem()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let nome = nome_no_banco(&conn)
            .or_else(|| {
                manifest
                    .as_ref()
                    .and_then(|m| m.candidato.clone())
                    .filter(|s| !s.trim().is_empty())
            })
            .unwrap_or_else(|| stem.replace(['_', '-'], " "));
        let (codigo, integridade, alterados) = conferir_selo(selo.as_ref(), &hashes);
        Ok(CandidatoImportado {
            codigo,
            integridade,
            alterados,
            id: id.clone(),
            nome,
            arquivo: zip_path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            pasta: format!("{}\\{}\\{}", DIR, processo, id),
            arquivos,
            registros,
            versao: manifest
                .as_ref()
                .map(|m| m.version.clone())
                .unwrap_or_default(),
            criado: manifest.map(|m| m.created).unwrap_or_default(),
            pdf: dest
                .join(PDF_ENTRY)
                .is_file()
                .then(|| format!("{}\\{}\\{}\\{}", DIR, processo, id, PDF_ENTRY)),
        })
    })();
    if res.is_err() {
        let _ = std::fs::remove_dir_all(&dest);
    }
    res
}

/// Registros de um candidato importado.
pub fn registros(
    root: &Path,
    processo: &str,
    cand: &str,
) -> Result<HashMap<String, Vec<RecordDto>>, String> {
    let db = pasta_candidato(root, processo, cand)?.join(DB_ENTRY);
    if !db.is_file() {
        return Err(
            "Os dados deste candidato não estão mais na pasta. Importe o pacote de novo.".into(),
        );
    }
    let conn = crate::db::init_db(&db).map_err(|e| e.to_string())?;
    todos_registros(&conn)
}

/// Artigos de um candidato importado (para as métricas das revistas).
pub fn artigos(
    root: &Path,
    processo: &str,
    cand: &str,
) -> Result<Vec<crate::citescore::Artigo>, String> {
    let db = pasta_candidato(root, processo, cand)?.join(DB_ENTRY);
    if !db.is_file() {
        return Ok(Vec::new());
    }
    let conn = crate::db::init_db(&db).map_err(|e| e.to_string())?;
    crate::citescore::load_artigos(&conn)
}

/// Dados da revista na OpenAlex (aberta, sem chave): média de citações em 2 anos, que é a mesma
/// conta do fator de impacto do JCR, mas sobre a base da OpenAlex (serve de referência, não
/// substitui o JCR oficial).
#[derive(Debug, Clone, Default, Serialize)]
pub struct RevistaOpenAlex {
    pub issn: String,
    pub nome: Option<String>,
    pub fi2: Option<f64>,
    pub h: Option<i64>,
    pub url: Option<String>,
    /// revista não encontrada na OpenAlex
    pub nao_encontrada: bool,
}

pub fn parse_openalex_fonte(issn: &str, v: &serde_json::Value) -> RevistaOpenAlex {
    let st = v.get("summary_stats");
    RevistaOpenAlex {
        issn: issn.to_string(),
        nome: v
            .get("display_name")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        fi2: st
            .and_then(|s| s.get("2yr_mean_citedness"))
            .and_then(|x| x.as_f64()),
        h: st.and_then(|s| s.get("h_index")).and_then(|x| x.as_i64()),
        url: v.get("id").and_then(|x| x.as_str()).map(str::to_string),
        nao_encontrada: false,
    }
}

/// Consulta as revistas na OpenAlex pelo ISSN (uma por vez, com pausa curta).
pub fn openalex_revistas(issns: &[String]) -> Vec<RevistaOpenAlex> {
    let agent = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(concat!("LattesManager/", env!("CARGO_PKG_VERSION")))
        .build();
    let mut out = Vec::new();
    for issn in issns {
        let Some(i) = crate::qualis::normalize_issn(issn) else {
            continue;
        };
        let url = format!(
            "https://api.openalex.org/sources/issn:{i}?select=id,display_name,summary_stats"
        );
        let r = match agent.get(&url).call() {
            Ok(resp) => resp
                .into_json::<serde_json::Value>()
                .map(|v| parse_openalex_fonte(&i, &v))
                .unwrap_or_else(|_| RevistaOpenAlex {
                    issn: i.clone(),
                    nao_encontrada: true,
                    ..Default::default()
                }),
            Err(ureq::Error::Status(404, _)) => RevistaOpenAlex {
                issn: i.clone(),
                nao_encontrada: true,
                ..Default::default()
            },
            Err(_) => continue,
        };
        out.push(r);
        std::thread::sleep(std::time::Duration::from_millis(120));
    }
    out
}

/// Apaga os dados importados de um candidato (ou do processo inteiro, sem `cand`).
pub fn remover(root: &Path, processo: &str, cand: Option<&str>) -> Result<(), String> {
    let p = match cand {
        Some(c) => pasta_candidato(root, processo, c)?,
        None => pasta_processo(root, processo)?,
    };
    if p.exists() {
        std::fs::remove_dir_all(&p)
            .map_err(|e| format!("Não foi possível apagar '{}': {}", p.display(), e))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_revista_da_openalex() {
        let v = serde_json::json!({
            "id": "https://openalex.org/S123",
            "display_name": "Crop Science",
            "summary_stats": { "2yr_mean_citedness": 2.31, "h_index": 150 }
        });
        let r = parse_openalex_fonte("0011-183X", &v);
        assert_eq!(r.nome.as_deref(), Some("Crop Science"));
        assert_eq!(r.fi2, Some(2.31));
        assert_eq!(r.h, Some(150));
        assert!(!r.nao_encontrada);
    }

    #[test]
    fn exporta_e_importa_pacote_de_inscricao() {
        let tmp = tempfile::tempdir().unwrap();
        let cand_root = tmp.path().join("candidato");
        let prod = cand_root.join("5_producoes").join("artigos");
        std::fs::create_dir_all(&prod).unwrap();
        std::fs::write(prod.join("001_artigo.pdf"), b"%PDF-1.4").unwrap();
        let db_path = cand_root.join("lattes.db");
        let conn = crate::db::init_db(&db_path).unwrap();
        conn.execute(
            "INSERT INTO producoes (titulo, ano, tipo, file, path, folder) VALUES ('Artigo X', 2024, 'Artigo completo', '001_artigo.pdf', '5_producoes\\artigos\\001_artigo.pdf', '5_producoes')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO app_metadata (key, value) VALUES ('settings.profile', '{\"values\":{\"nome\":\"Maria Candidata\"}}')",
            [],
        )
        .unwrap();
        let snap = tmp.path().join("snap.db");
        crate::backup::snapshot_db(&conn, &snap).unwrap();
        let folders = crate::backup::data_folders(Some(&conn), &cand_root);
        let pacote = tmp.path().join("inscricao.zip");
        crate::backup::write_zip_with(
            &snap,
            &cand_root,
            &folders,
            true,
            "9.9.9",
            &pacote,
            Some("Maria Candidata"),
            |_, _, _| {},
        )
        .unwrap();
        let pdf = tmp.path().join("dossie.pdf");
        std::fs::write(&pdf, b"%PDF-1.7 dossie").unwrap();
        anexar_pdf(&pacote, &pdf).unwrap();

        let banca_root = tmp.path().join("banca");
        std::fs::create_dir_all(&banca_root).unwrap();
        let c = importar(&banca_root, "proc1", &pacote).unwrap();
        assert_eq!(c.nome, "Maria Candidata");
        assert_eq!(
            c.arquivos, 1,
            "o PDF do currículo não conta como comprovante"
        );
        assert!(c.pdf.as_deref().unwrap().ends_with("curriculo.pdf"));
        assert_eq!(
            std::fs::read(
                banca_root
                    .join(DIR)
                    .join("proc1")
                    .join(&c.id)
                    .join(PDF_ENTRY)
            )
            .unwrap(),
            b"%PDF-1.7 dossie"
        );
        assert_eq!(c.registros, 1);
        assert_eq!(c.integridade, "sem_selo");
        assert!(c.codigo.is_none());
        assert!(banca_root
            .join(DIR)
            .join("proc1")
            .join(&c.id)
            .join("5_producoes")
            .join("artigos")
            .join("001_artigo.pdf")
            .is_file());
        let regs = registros(&banca_root, "proc1", &c.id).unwrap();
        assert_eq!(regs["producoes"][0].titulo.as_deref(), Some("Artigo X"));
        assert_eq!(artigos(&banca_root, "proc1", &c.id).unwrap().len(), 1);

        // zip que não é pacote do app
        let ruim = tmp.path().join("ruim.zip");
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(&ruim).unwrap());
            z.start_file("leia.txt", zip::write::SimpleFileOptions::default())
                .unwrap();
            std::io::Write::write_all(&mut z, b"oi").unwrap();
            z.finish().unwrap();
        }
        assert!(importar(&banca_root, "proc1", &ruim).is_err());
        // identificadores com caminho são recusados
        assert!(registros(&banca_root, "..", &c.id).is_err());
        assert!(remover(&banca_root, "proc1", Some("../x")).is_err());
        remover(&banca_root, "proc1", Some(&c.id)).unwrap();
        assert!(!banca_root.join(DIR).join("proc1").join(&c.id).exists());

        // selo: pacote íntegro confere; selar de novo é recusado
        let codigo = selar(&pacote).unwrap();
        assert_eq!(codigo.len(), 64);
        assert!(selar(&pacote).is_err());
        let c2 = importar(&banca_root, "proc1", &pacote).unwrap();
        assert_eq!(c2.integridade, "ok", "{:?}", c2.alterados);
        assert_eq!(c2.codigo.as_deref(), Some(codigo.as_str()));

        // adulterado: o PDF do currículo trocado depois do selo
        let adult = tmp.path().join("adulterado.zip");
        {
            let mut src = zip::ZipArchive::new(std::fs::File::open(&pacote).unwrap()).unwrap();
            let mut z = zip::ZipWriter::new(std::fs::File::create(&adult).unwrap());
            for i in 0..src.len() {
                let mut e = src.by_index(i).unwrap();
                let nome = e.name().unwrap().to_string();
                let mut buf = Vec::new();
                e.read_to_end(&mut buf).unwrap();
                if nome == PDF_ENTRY {
                    buf = b"%PDF-1.7 outro".to_vec();
                }
                z.start_file(nome, zip::write::SimpleFileOptions::default())
                    .unwrap();
                z.write_all(&buf).unwrap();
            }
            z.finish().unwrap();
        }
        let c3 = importar(&banca_root, "proc1", &adult).unwrap();
        assert_eq!(c3.integridade, "alterado");
        assert_eq!(c3.alterados, vec![PDF_ENTRY.to_string()]);
    }
}
