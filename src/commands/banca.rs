// Concursos e bancas: pacote de inscrição do candidato e importação pela banca (ver src/banca.rs).

use crate::AppState;
use std::path::{Path, PathBuf};

/// Gera o pacote de inscrição: banco + todos os comprovantes, com o nome do candidato. Com
/// `pdf_path` (PDF do currículo já gerado num arquivo temporário), ele entra no pacote como
/// `curriculo.pdf`.
#[tauri::command]
pub async fn export_inscricao(
    app: tauri::AppHandle,
    path: String,
    pdf_path: Option<String>,
    meta_json: Option<String>,
) -> Result<crate::backup::BackupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::{Emitter, Manager};
        let state = app.state::<AppState>();
        let dest = PathBuf::from(path.trim());
        let snap = std::env::temp_dir().join(format!("lattes_inscricao_{}.db", std::process::id()));
        let (folders, nome) = {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            crate::backup::snapshot_db(&conn, &snap)?;
            let nome: Option<String> = conn
                .query_row(
                    "SELECT value FROM app_metadata WHERE key = 'settings.profile'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                .and_then(|v| {
                    v.get("values")?
                        .get("nome")?
                        .as_str()
                        .map(|s| s.trim().to_string())
                })
                .filter(|s| !s.is_empty())
                .or_else(|| crate::config::load().cadastro.map(|c| c.nome));
            (
                crate::backup::data_folders(Some(&conn), &state.root_dir),
                nome,
            )
        };
        let res = crate::backup::write_zip_with(
            &snap,
            &state.root_dir,
            &folders,
            true,
            env!("CARGO_PKG_VERSION"),
            &dest,
            nome.as_deref(),
            |done, total, name| {
                let _ = app.emit(
                    "backup-progress",
                    serde_json::json!({ "done": done, "total": total, "name": name }),
                );
            },
        );
        let _ = std::fs::remove_file(&snap);
        let mut res = res?;
        if let Some(pdf) = pdf_path.filter(|p| !p.trim().is_empty()) {
            crate::banca::anexar_pdf(&dest, Path::new(pdf.trim()))?;
            res.bytes = std::fs::metadata(&dest)
                .map(|m| m.len())
                .unwrap_or(res.bytes);
        }
        if let Some(meta) = meta_json.filter(|m| !m.trim().is_empty()) {
            crate::banca::anexar_meta(&dest, &meta)?;
        }
        // selo por último: cobre o banco, os comprovantes, o PDF e a alocação
        res.codigo = Some(crate::banca::selar(&dest)?);
        res.bytes = std::fs::metadata(&dest)
            .map(|m| m.len())
            .unwrap_or(res.bytes);
        Ok(res)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Escolhe um ou vários pacotes de inscrição (.zip).
#[tauri::command]
pub fn pick_pacotes() -> Vec<String> {
    rfd::FileDialog::new()
        .set_title("Escolher pacotes de inscrição dos candidatos")
        .add_filter(
            "Pacote do Lattes Manager (*.zip, *.lattespack)",
            &["zip", "lattespack"],
        )
        .pick_files()
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect()
}

#[tauri::command]
pub async fn banca_importar(
    app: tauri::AppHandle,
    processo: String,
    path: String,
) -> Result<crate::banca::CandidatoImportado, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let state = app.state::<AppState>();
        crate::banca::importar(&state.root_dir, &processo, Path::new(path.trim()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
pub fn banca_registros(
    state: tauri::State<'_, AppState>,
    processo: String,
    candidato: String,
) -> Result<std::collections::HashMap<String, Vec<crate::db::models::RecordDto>>, String> {
    crate::banca::registros(&state.root_dir, &processo, &candidato)
}

#[tauri::command(async)]
pub fn banca_alocacao(
    state: tauri::State<'_, AppState>,
    processo: String,
    candidato: String,
) -> Result<Option<serde_json::Value>, String> {
    crate::banca::ler_alocacao(&state.root_dir, &processo, &candidato)
}

#[tauri::command(async)]
pub fn banca_remover(
    state: tauri::State<'_, AppState>,
    processo: String,
    candidato: Option<String>,
) -> Result<(), String> {
    crate::banca::remover(&state.root_dir, &processo, candidato.as_deref())
}

/// Métricas das revistas dos artigos de cada candidato (Qualis oficial da CAPES importado e
/// CiteScore/percentil/SJR/SNIP já consultados), por candidato → id do registro.
#[tauri::command(async)]
pub fn banca_metricas(
    state: tauri::State<'_, AppState>,
    processo: String,
    candidatos: Vec<String>,
) -> Result<
    std::collections::HashMap<
        String,
        std::collections::HashMap<i64, crate::citescore::MetricasRevista>,
    >,
    String,
> {
    let mut artigos = Vec::new();
    for c in &candidatos {
        artigos.push((
            c.clone(),
            crate::banca::artigos(&state.root_dir, &processo, c)?,
        ));
    }
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    artigos
        .into_iter()
        .map(|(c, a)| Ok((c, crate::citescore::por_artigos(&conn, &a)?)))
        .collect()
}

/// Consulta na Elsevier o CiteScore das revistas dos artigos dos candidatos que ainda não estão
/// no cache (`todos`: também as já consultadas). Eventos "citescore-progress".
#[tauri::command(async)]
pub async fn banca_citescore_fetch(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    processo: String,
    candidatos: Vec<String>,
    todos: Option<bool>,
) -> Result<super::tools::CiteScoreFetch, String> {
    let mut issns = std::collections::BTreeSet::new();
    for c in &candidatos {
        let a = crate::banca::artigos(&state.root_dir, &processo, c)?;
        issns.extend(crate::citescore::issns_de(&a));
    }
    let issns = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        crate::citescore::filtrar_pendentes(&conn, issns, todos.unwrap_or(false))?
    };
    super::tools::buscar_citescore(app, &state, issns).await
}

/// Média de citações em 2 anos (referência do fator de impacto) das revistas, na OpenAlex.
#[tauri::command]
pub async fn banca_openalex_revistas(
    issns: Vec<String>,
) -> Result<Vec<crate::banca::RevistaOpenAlex>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::banca::openalex_revistas(&issns))
        .await
        .map_err(|e| e.to_string())
}
