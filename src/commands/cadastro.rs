// Cadastro de usuários (ver src/cadastro.rs e supabase/schema.sql).

use crate::cadastro::{self, Cadastro, CadastroInfo};

/// Cadastro salvo neste computador (None = ainda não cadastrado).
#[tauri::command]
pub fn get_cadastro() -> CadastroInfo {
    cadastro::info()
}

/// Salva o cadastro e tenta enviá-lo. Devolve se o envio deu certo (sem internet, fica para a
/// próxima abertura).
#[tauri::command]
pub async fn salvar_cadastro(dados: Cadastro) -> Result<bool, String> {
    cadastro::salvar(&dados)?;
    Ok(tauri::async_runtime::spawn_blocking(cadastro::enviar)
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or(false))
}

/// Envio da abertura do app (versão, último uso). Silencioso.
#[tauri::command]
pub async fn registrar_uso() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(cadastro::enviar)
        .await
        .map_err(|e| e.to_string())?
}

/// Estatísticas agregadas dos usuários (só totais), para o painel Sobre › Usuários.
#[tauri::command]
pub async fn estatisticas_usuarios() -> Result<Option<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(cadastro::estatisticas)
        .await
        .map_err(|e| e.to_string())?
}
