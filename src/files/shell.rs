use std::path::{Path, PathBuf};
#[cfg(any(windows, target_os = "macos"))]
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// Monta o argumento do Explorer do Windows para selecionar um arquivo: `/select,"<caminho>"`.
/// Remove o prefixo `\\?\` quando presente.
pub fn format_reveal_arg(full_path: &Path) -> String {
    let path_str = full_path.to_string_lossy();
    let clean_path = path_str.strip_prefix(r"\\?\").unwrap_or(path_str.as_ref());
    format!(r#"/select,"{}""#, clean_path)
}

/// Linux: abertura de arquivos e pastas.
///
/// No AppImage, as variáveis que apontam para as bibliotecas do pacote (`LD_LIBRARY_PATH` etc.)
/// seriam herdadas pelo `xdg-open` e pelo gerenciador de arquivos, que falham ou nem abrem.
#[cfg(all(unix, not(target_os = "macos")))]
pub mod linux {
    use std::ffi::OsStr;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::time::Duration;

    /// Comando do sistema, sem as variáveis de ambiente do AppImage.
    fn comando(programa: &str) -> Command {
        let mut c = Command::new(programa);
        c.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if let Some(appdir) = std::env::var_os("APPDIR") {
            let appdir = Path::new(&appdir).to_path_buf();
            for (nome, valor) in std::env::vars_os() {
                // listas de caminhos: tira só as partes que ficam dentro do pacote
                let partes: Vec<_> = std::env::split_paths(&valor).collect();
                if !partes.iter().any(|p| p.starts_with(&appdir)) {
                    continue;
                }
                let fora: Vec<_> = partes
                    .into_iter()
                    .filter(|p| !p.starts_with(&appdir) && !p.as_os_str().is_empty())
                    .collect();
                match std::env::join_paths(fora) {
                    Ok(v) if !v.is_empty() => c.env(nome, v),
                    _ => c.env_remove(nome),
                };
            }
        }
        c
    }

    /// Abre um arquivo, pasta ou endereço com o `xdg-open`.
    pub fn abrir(alvo: &OsStr) -> Result<(), String> {
        let mut filho = match comando("xdg-open").arg(alvo).spawn() {
            Ok(f) => f,
            // sem xdg-utils: o opener traz uma cópia do script
            Err(_) => return opener::open(alvo).map_err(|e| e.to_string()),
        };
        // o xdg-open pode ficar preso ao programa aberto: espera só o bastante para ver se falhou
        for _ in 0..20 {
            match filho.try_wait() {
                Ok(Some(s)) if s.success() => return Ok(()),
                Ok(Some(s)) => return Err(format!("xdg-open terminou com erro ({s})")),
                Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                Err(e) => return Err(e.to_string()),
            }
        }
        std::thread::spawn(move || filho.wait());
        Ok(())
    }

    /// `file://` com tudo o que não é seguro em porcentagem (inclusive a vírgula, que separa os
    /// itens de uma lista no `dbus-send`).
    pub fn uri(caminho: &Path) -> String {
        let mut u = String::from("file://");
        for &b in caminho.as_os_str().as_bytes() {
            if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) {
                u.push(b as char);
            } else {
                u.push_str(&format!("%{b:02X}"));
            }
        }
        u
    }

    /// Mostra o arquivo selecionado (Nautilus, Dolphin, Nemo, Thunar...) pela interface padrão
    /// `org.freedesktop.FileManager1`; sem ela, abre a pasta.
    pub fn mostrar(arquivo: &Path) -> Result<(), String> {
        let selecionou = comando("dbus-send")
            .args([
                "--session",
                "--print-reply",
                "--reply-timeout=5000",
                "--dest=org.freedesktop.FileManager1",
                "/org/freedesktop/FileManager1",
                "org.freedesktop.FileManager1.ShowItems",
            ])
            .arg(format!("array:string:{}", uri(arquivo)))
            .arg("string:")
            .status()
            .is_ok_and(|s| s.success());
        if selecionou {
            return Ok(());
        }
        abrir(arquivo.parent().unwrap_or(arquivo).as_os_str())
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn uri_escapa_espacos_acentos_e_virgulas() {
            assert_eq!(
                super::uri(std::path::Path::new("/home/a b/ação,1.pdf")),
                "file:///home/a%20b/a%C3%A7%C3%A3o%2C1.pdf"
            );
        }
    }
}

/// Abre um arquivo, pasta ou endereço web no programa padrão do sistema.
pub fn abrir(alvo: &std::ffi::OsStr) -> Result<(), String> {
    #[cfg(all(unix, not(target_os = "macos")))]
    return linux::abrir(alvo);
    #[cfg(not(all(unix, not(target_os = "macos"))))]
    opener::open(alvo).map_err(|e| e.to_string())
}

/// Abre um arquivo no aplicativo padrão do sistema (Windows, macOS ou Linux).
pub fn open_path(full_path: &Path) -> Result<(), String> {
    abrir(full_path.as_os_str())
        .map_err(|e| format!("Failed to open path '{}': {}", full_path.display(), e))
}

/// Mostra o arquivo no gerenciador de arquivos: selecionado no Explorer (Windows) ou no Finder
/// (macOS) ou no gerenciador padrão (Linux, que abre a pasta se não souber selecionar).
pub fn reveal_in_explorer(full_path: &Path) -> Result<(), String> {
    if !full_path.exists() {
        return Err(format!("Path '{}' does not exist", full_path.display()));
    }

    #[cfg(any(windows, target_os = "macos"))]
    let path_str = full_path.to_string_lossy();
    #[cfg(any(windows, target_os = "macos"))]
    let clean_path = path_str.strip_prefix(r"\\?\").unwrap_or(path_str.as_ref());

    #[cfg(windows)]
    {
        // Use raw_arg to guarantee /select,"<path>" format without Rust standard library
        // auto-wrapping the entire /select argument in outer double quotes when spaces are present.
        let arg = format!(r#"/select,"{}""#, clean_path);
        Command::new("explorer.exe")
            .raw_arg(arg)
            .spawn()
            .map_err(|e| format!("Failed to reveal '{}' in explorer: {}", clean_path, e))?;
    }

    #[cfg(target_os = "macos")]
    {
        // Finder com o arquivo selecionado
        Command::new("open")
            .arg("-R")
            .arg(clean_path)
            .spawn()
            .map_err(|e| format!("Failed to reveal '{}' in Finder: {}", clean_path, e))?;
    }

    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        linux::mostrar(full_path)
            .map_err(|e| format!("Failed to reveal '{}': {}", full_path.display(), e))?;
    }

    Ok(())
}

/// Abre uma pasta no gerenciador de arquivos do sistema.
pub fn open_folder(folder_path: &Path) -> Result<(), String> {
    abrir(folder_path.as_os_str())
        .map_err(|e| format!("Failed to open folder '{}': {}", folder_path.display(), e))
}

/// Junta um caminho relativo do banco (com `\` ou `/`) a `root_dir`, em qualquer sistema.
/// Ignora barras iniciais e canonicaliza o resultado quando ele existe no disco.
pub fn resolve_relative_path(root_dir: &Path, rel_path: &str) -> PathBuf {
    let clean_rel = rel_path
        .trim()
        .trim_start_matches('\\')
        .trim_start_matches('/');
    let joined = crate::files::rel_join(root_dir, clean_rel);

    if let Ok(c) = joined.canonicalize() {
        let s = c.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
        c
    } else {
        joined
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_relative_path() {
        let root = Path::new(r"d:\Desktop\UFSC\lattes");
        let rel = r"5_producoes\artigos_completos\001_paper.pdf";
        let resolved = resolve_relative_path(root, rel);
        assert!(resolved.ends_with(crate::files::rel_join(
            Path::new(""),
            r"5_producoes\artigos_completos\001_paper.pdf"
        )));
    }

    #[test]
    fn test_resolve_with_leading_slashes() {
        let root = Path::new(r"d:\Desktop\UFSC\lattes");
        let rel = r"\11_bancas\doutorado\005_ata.pdf";
        let resolved = resolve_relative_path(root, rel);
        assert!(resolved.ends_with(crate::files::rel_join(
            Path::new(""),
            r"11_bancas\doutorado\005_ata.pdf"
        )));
    }
}
