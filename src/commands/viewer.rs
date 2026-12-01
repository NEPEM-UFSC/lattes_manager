//! Visualizador interno e leitura de arquivos para o relatório de comprovantes.

use super::*;

// ==========================================
// VISUALIZADOR INTERNO / RELATÓRIO DE COMPROVANTES
// ==========================================

/// Resolve um caminho da interface garantindo que ele fique dentro da pasta raiz.
/// Aceita caminho relativo à raiz ou absoluto — desde que, já resolvido, continue dentro dela.
pub fn resolve_inside_root(root_dir: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let trimmed = relative_path.trim();
    let full = if Path::new(trimmed).is_absolute() {
        PathBuf::from(trimmed)
    } else {
        shell::resolve_relative_path(root_dir, trimmed)
    };
    if !full.exists() {
        return Err(format!("Arquivo não encontrado: {}", full.display()));
    }
    let root = crate::strip_verbatim(
        &std::fs::canonicalize(root_dir).unwrap_or_else(|_| root_dir.to_path_buf()),
    );
    let canon = crate::strip_verbatim(&std::fs::canonicalize(&full).map_err(|e| e.to_string())?);
    if !canon.starts_with(&root) {
        return Err("Caminho fora da pasta do currículo".into());
    }
    Ok(canon)
}

/// Caminho absoluto de um comprovante, para o visualizador interno (asset protocol).
#[tauri::command(async)]
pub fn resolve_file_path(
    state: tauri::State<'_, AppState>,
    relative_path: String,
) -> Result<String, String> {
    resolve_inside_root(&state.root_dir, &relative_path).map(|p| p.to_string_lossy().to_string())
}

/// Bytes de um comprovante (binário, sem JSON) para montar o PDF único.
#[tauri::command]
pub async fn read_file_bytes(
    state: tauri::State<'_, AppState>,
    relative_path: String,
) -> Result<tauri::ipc::Response, String> {
    let p = resolve_inside_root(&state.root_dir, &relative_path)?;
    let bytes = std::fs::read(&p).map_err(|e| format!("Falha ao ler '{}': {}", p.display(), e))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Candidatos (Windows, macOS, Linux) de uma fonte lógica do relatório. Só nomes desta lista
/// podem ser lidos. Os nomes antigos (segoeui.ttf...) continuam valendo.
fn font_candidates(
    name: &str,
) -> Option<(
    &'static [&'static str],
    &'static [&'static str],
    &'static [&'static str],
)> {
    const SANS_R: (&[&str], &[&str], &[&str]) = (
        &["segoeui.ttf"],
        &[
            "/System/Library/Fonts/Supplemental/Arial.ttf",
            "/Library/Fonts/Arial.ttf",
        ],
        &[
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/TTF/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        ],
    );
    const SANS_B: (&[&str], &[&str], &[&str]) = (
        &["segoeuib.ttf"],
        &[
            "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
            "/Library/Fonts/Arial Bold.ttf",
        ],
        &[
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        ],
    );
    const SERIF_R: (&[&str], &[&str], &[&str]) = (
        &["georgia.ttf"],
        &[
            "/System/Library/Fonts/Supplemental/Georgia.ttf",
            "/Library/Fonts/Georgia.ttf",
        ],
        &[
            "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
            "/usr/share/fonts/dejavu/DejaVuSerif.ttf",
            "/usr/share/fonts/TTF/DejaVuSerif.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
        ],
    );
    const SERIF_B: (&[&str], &[&str], &[&str]) = (
        &["georgiab.ttf"],
        &[
            "/System/Library/Fonts/Supplemental/Georgia Bold.ttf",
            "/Library/Fonts/Georgia Bold.ttf",
        ],
        &[
            "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
            "/usr/share/fonts/dejavu/DejaVuSerif-Bold.ttf",
            "/usr/share/fonts/TTF/DejaVuSerif-Bold.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
        ],
    );
    const SERIF_I: (&[&str], &[&str], &[&str]) = (
        &["georgiai.ttf"],
        &[
            "/System/Library/Fonts/Supplemental/Georgia Italic.ttf",
            "/Library/Fonts/Georgia Italic.ttf",
        ],
        &[
            "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf",
            "/usr/share/fonts/dejavu/DejaVuSerif-Italic.ttf",
            "/usr/share/fonts/TTF/DejaVuSerif-Italic.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf",
        ],
    );
    Some(match name {
        "segoeui.ttf" | "segoeuii.ttf" | "sans-regular" => SANS_R,
        "seguisb.ttf" | "sans-semibold" => (&["seguisb.ttf"], SANS_B.1, SANS_B.2),
        "segoeuib.ttf" | "sans-bold" => SANS_B,
        "segoeuil.ttf" | "sans-light" => (&["segoeuil.ttf", "segoeuisl.ttf"], SANS_R.1, SANS_R.2),
        "sans-black" => (&["seguibl.ttf"], SANS_B.1, SANS_B.2),
        "sans-italic" => (
            &["segoeuii.ttf"],
            &[
                "/System/Library/Fonts/Supplemental/Arial Italic.ttf",
                "/Library/Fonts/Arial Italic.ttf",
            ],
            &[
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf",
                "/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf",
            ],
        ),
        "serif-regular" => SERIF_R,
        "serif-bold" => SERIF_B,
        "serif-italic" => SERIF_I,
        "book-regular" => (&["pala.ttf", "georgia.ttf"], SERIF_R.1, SERIF_R.2),
        "book-bold" => (&["palab.ttf", "georgiab.ttf"], SERIF_B.1, SERIF_B.2),
        "book-italic" => (&["palai.ttf", "georgiai.ttf"], SERIF_I.1, SERIF_I.2),
        "arial-regular" => (&["arial.ttf"], SANS_R.1, SANS_R.2),
        "arial-bold" => (&["arialbd.ttf"], SANS_B.1, SANS_B.2),
        _ => return None,
    })
}

/// Fontes do sistema permitidas para o relatório (Segoe UI, Georgia, Palatino, Arial e
/// equivalentes no macOS e no Linux), por nome lógico (ver `font_candidates`).
#[tauri::command]
pub fn read_system_font(name: String) -> Result<tauri::ipc::Response, String> {
    let n = name.to_lowercase();
    let (win, mac, linux) = font_candidates(&n).ok_or("Fonte não permitida")?;
    let mut cands: Vec<std::path::PathBuf> = Vec::new();
    if cfg!(windows) {
        let windir = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".into());
        cands.extend(win.iter().map(|f| Path::new(&windir).join("Fonts").join(f)));
    }
    cands.extend(mac.iter().chain(linux.iter()).map(std::path::PathBuf::from));
    for c in cands {
        if let Ok(bytes) = std::fs::read(&c) {
            return Ok(tauri::ipc::Response::new(bytes));
        }
    }
    Err(format!("Fonte indisponível neste sistema ({})", n))
}

#[tauri::command(async)]
pub fn get_lattes_profile(
    state: tauri::State<'_, AppState>,
    xml_path: Option<String>,
) -> Result<lattes_xml::LattesProfile, String> {
    let path = resolve_xml_path(&state.root_dir, xml_path.as_deref());
    if !path.exists() {
        return Err(format!(
            "Arquivo XML não encontrado em '{}'",
            path.display()
        ));
    }
    lattes_xml::parse_profile(&path)
}
