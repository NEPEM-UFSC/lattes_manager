//! Cadastro de usuários (obrigatório): nome, e-mail, categoria (estudante, professor...),
//! instituição e localização, enviados ao Supabase com a versão do app e o sistema, para saber
//! quem usa o Lattes Manager e em qual versão.
//!
//! O cadastro fica no config.json do computador (fora da pasta de dados e dos backups), com um
//! identificador aleatório da instalação. A cada abertura o app reenvia o cadastro
//! (registrar_uso atualiza a versão, o último uso e o número de aberturas). Sem internet, o
//! envio fica para a próxima abertura; o uso do app não é bloqueado.
//!
//! A tabela e a função estão em supabase/schema.sql.

use serde::{Deserialize, Serialize};

/// Projeto do Supabase. A chave "anon" é pública por definição: com ela só é possível chamar a
/// função registrar_uso (ver supabase/schema.sql). Vazias = o envio fica desligado.
const SUPABASE_URL: &str = "https://mrvicosycgkccoempdld.supabase.co";
const SUPABASE_ANON_KEY: &str = "sb_publishable_v0DOn_p2jfBCEZ6O6Qs0Jg_YY4lOjVo";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Cadastro {
    pub nome: String,
    pub email: String,
    #[serde(default)]
    pub pais: String,
    #[serde(default)]
    pub estado: String,
    #[serde(default)]
    pub cidade: String,
    #[serde(default)]
    pub lat: Option<f64>,
    #[serde(default)]
    pub lon: Option<f64>,
    /// Categoria: um dos códigos de CATEGORIAS ("outra" usa categoria_outra).
    #[serde(default)]
    pub categoria: String,
    #[serde(default)]
    pub categoria_outra: String,
    /// Instituição: nome como aparece na lista (ui/data/instituicoes.json) ou digitado.
    #[serde(default)]
    pub instituicao: String,
    #[serde(default)]
    pub instituicao_sigla: String,
    /// Identificador na lista ("ror:..." ou "emec:..."); vazio = digitada pelo usuário.
    #[serde(default)]
    pub instituicao_id: String,
}

/// Categorias aceitas (o rótulo exibido fica na tela de cadastro).
pub const CATEGORIAS: &[&str] = &[
    "graduacao",
    "mestrado",
    "doutorado",
    "posdoc",
    "professor_superior",
    "professor_basica",
    "pesquisador",
    "tecnico",
    "outra",
];

impl Cadastro {
    /// Cadastros feitos antes dos campos de categoria e instituição (a tela pede para completar).
    pub fn incompleto(&self) -> bool {
        self.categoria.trim().is_empty() || self.instituicao.trim().is_empty()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct CadastroInfo {
    pub id_instalacao: String,
    pub cadastro: Option<Cadastro>,
    /// o último envio deu certo
    pub enviado: bool,
    /// o envio está configurado neste build (URL e chave do Supabase)
    pub servidor: bool,
    /// há cadastro, mas sem categoria ou instituição (feito numa versão anterior)
    pub incompleto: bool,
}

fn email_valido(e: &str) -> bool {
    let e = e.trim();
    let Some((u, d)) = e.split_once('@') else {
        return false;
    };
    !u.is_empty()
        && d.contains('.')
        && !d.starts_with('.')
        && !d.ends_with('.')
        && !e.contains(char::is_whitespace)
        && e.len() <= 200
}

/// Confere e limpa os dados digitados.
pub fn validar(c: &Cadastro) -> Result<Cadastro, String> {
    let mut c = c.clone();
    c.nome = c.nome.split_whitespace().collect::<Vec<_>>().join(" ");
    c.email = c.email.trim().to_lowercase();
    c.pais = c.pais.trim().to_string();
    c.estado = c.estado.trim().to_string();
    c.cidade = c.cidade.trim().to_string();
    let limpa = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    c.categoria = c.categoria.trim().to_lowercase();
    c.categoria_outra = limpa(&c.categoria_outra);
    c.instituicao = limpa(&c.instituicao);
    c.instituicao_sigla = c.instituicao_sigla.trim().to_string();
    c.instituicao_id = c.instituicao_id.trim().to_string();
    if c.nome.chars().count() < 2 || c.nome.len() > 200 {
        return Err("Informe seu nome.".into());
    }
    if !email_valido(&c.email) {
        return Err("Informe um e-mail válido.".into());
    }
    if c.pais.is_empty() {
        return Err("Informe o país.".into());
    }
    if c.cidade.is_empty() {
        return Err("Informe a cidade.".into());
    }
    if !CATEGORIAS.contains(&c.categoria.as_str()) {
        return Err("Escolha a sua categoria.".into());
    }
    if c.categoria == "outra" {
        if c.categoria_outra.chars().count() < 2 {
            return Err("Descreva a sua categoria.".into());
        }
    } else {
        c.categoria_outra.clear();
    }
    if c.instituicao.chars().count() < 2 {
        return Err("Informe a sua instituição.".into());
    }
    if c.instituicao_id.is_empty() {
        c.instituicao_sigla.clear();
    } else if !(c.instituicao_id.starts_with("ror:") || c.instituicao_id.starts_with("emec:"))
        || c.instituicao_id.len() > 40
    {
        c.instituicao_id.clear();
        c.instituicao_sigla.clear();
    }
    if c.pais.len() > 100
        || c.estado.len() > 100
        || c.cidade.len() > 150
        || c.categoria_outra.len() > 100
        || c.instituicao.len() > 250
        || c.instituicao_sigla.len() > 40
    {
        return Err("Algum campo está longo demais.".into());
    }
    c.lat = c.lat.filter(|v| (-90.0..=90.0).contains(v));
    c.lon = c.lon.filter(|v| (-180.0..=180.0).contains(v));
    Ok(c)
}

/// Identificador da instalação (criado e gravado no config.json na primeira vez).
pub fn id_instalacao() -> String {
    let mut cfg = crate::config::load();
    if let Some(id) = cfg
        .id_instalacao
        .clone()
        .filter(|s| uuid::Uuid::parse_str(s).is_ok())
    {
        return id;
    }
    let id = uuid::Uuid::new_v4().to_string();
    cfg.id_instalacao = Some(id.clone());
    let _ = crate::config::save(&cfg);
    id
}

pub fn info() -> CadastroInfo {
    let id = id_instalacao();
    let cfg = crate::config::load();
    CadastroInfo {
        id_instalacao: id,
        incompleto: cfg.cadastro.as_ref().is_some_and(|c| c.incompleto()),
        cadastro: cfg.cadastro,
        enviado: cfg.cadastro_enviado.unwrap_or(false),
        servidor: !SUPABASE_URL.is_empty() && !SUPABASE_ANON_KEY.is_empty(),
    }
}

/// Grava o cadastro no config.json.
pub fn salvar(c: &Cadastro) -> Result<Cadastro, String> {
    let c = validar(c)?;
    id_instalacao();
    let mut cfg = crate::config::load();
    if cfg.cadastro.as_ref() != Some(&c) {
        cfg.cadastro_enviado = Some(false);
    }
    cfg.cadastro = Some(c.clone());
    crate::config::save(&cfg)?;
    Ok(c)
}

fn sistema() -> String {
    format!("{} {}", std::env::consts::OS, std::env::consts::ARCH)
}

/// Envia o cadastro (com versão e sistema) ao Supabase. Ok(false) = sem cadastro ou sem servidor.
pub fn enviar() -> Result<bool, String> {
    if SUPABASE_URL.is_empty() || SUPABASE_ANON_KEY.is_empty() {
        return Ok(false);
    }
    let id = id_instalacao();
    let mut cfg = crate::config::load();
    let Some(c) = cfg.cadastro.clone() else {
        return Ok(false);
    };
    enviar_dados(&id, &c, env!("CARGO_PKG_VERSION"))?;
    cfg.cadastro_enviado = Some(true);
    let _ = crate::config::save(&cfg);
    Ok(true)
}

/// Chama registrar_uso no Supabase (grava ou atualiza o cadastro desta instalação).
fn enviar_dados(id: &str, c: &Cadastro, versao: &str) -> Result<(), String> {
    let body = serde_json::json!({
        "p_id": id,
        "p_nome": c.nome,
        "p_email": c.email,
        "p_pais": c.pais,
        "p_estado": c.estado,
        "p_cidade": c.cidade,
        "p_lat": c.lat,
        "p_lon": c.lon,
        "p_categoria": c.categoria,
        "p_categoria_outra": c.categoria_outra,
        "p_instituicao": c.instituicao,
        "p_instituicao_sigla": c.instituicao_sigla,
        "p_instituicao_id": c.instituicao_id,
        "p_versao": versao,
        "p_sistema": sistema(),
    });
    let url = format!(
        "{}/rest/v1/rpc/registrar_uso",
        SUPABASE_URL.trim_end_matches('/')
    );
    match ureq::post(&url)
        .set("apikey", SUPABASE_ANON_KEY)
        .set("Authorization", &format!("Bearer {}", SUPABASE_ANON_KEY))
        .set("Content-Type", "application/json")
        .timeout(std::time::Duration::from_secs(15))
        .send_json(body)
    {
        Ok(_) => Ok(()),
        Err(ureq::Error::Status(code, r)) => {
            let msg = r.into_string().unwrap_or_default();
            Err(format!(
                "O servidor recusou o cadastro ({}): {}",
                code,
                msg.chars().take(300).collect::<String>()
            ))
        }
        Err(e) => Err(format!("Sem conexão com o servidor de cadastro: {}", e)),
    }
}

/// Estatísticas agregadas de uso (painel Sobre › Usuários): chama estatisticas_publicas no
/// Supabase, que devolve só totais (nenhum nome, e-mail ou cidade). Ok(None) = sem servidor.
pub fn estatisticas() -> Result<Option<serde_json::Value>, String> {
    if SUPABASE_URL.is_empty() || SUPABASE_ANON_KEY.is_empty() {
        return Ok(None);
    }
    let url = format!(
        "{}/rest/v1/rpc/estatisticas_publicas",
        SUPABASE_URL.trim_end_matches('/')
    );
    match ureq::post(&url)
        .set("apikey", SUPABASE_ANON_KEY)
        .set("Authorization", &format!("Bearer {}", SUPABASE_ANON_KEY))
        .set("Content-Type", "application/json")
        .timeout(std::time::Duration::from_secs(15))
        .send_json(serde_json::json!({}))
    {
        Ok(r) => r
            .into_json::<serde_json::Value>()
            .map(Some)
            .map_err(|e| format!("Resposta inválida do servidor: {}", e)),
        Err(ureq::Error::Status(404, _)) => Err(
            "O servidor ainda não tem as estatísticas (rode o supabase/schema.sql atualizado)."
                .into(),
        ),
        Err(ureq::Error::Status(code, _)) => {
            Err(format!("O servidor respondeu com erro HTTP {}.", code))
        }
        Err(e) => Err(format!("Sem conexão com o servidor: {}", e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(nome: &str, email: &str) -> Cadastro {
        Cadastro {
            nome: nome.into(),
            email: email.into(),
            pais: "Brasil".into(),
            estado: "SC".into(),
            cidade: "Florianópolis".into(),
            lat: Some(-27.59),
            lon: Some(-48.54),
            categoria: "professor_superior".into(),
            categoria_outra: String::new(),
            instituicao: "Universidade Federal de Santa Catarina".into(),
            instituicao_sigla: "UFSC".into(),
            instituicao_id: "ror:041akq887".into(),
        }
    }

    /// Envio real ao Supabase (rede): cargo test --lib envio_real -- --ignored
    /// Grava a linha de teste "teste@example.com" (apague depois no Table Editor).
    #[test]
    #[ignore]
    fn envio_real() {
        let c = validar(&c("Teste do app (Rust)", "teste@example.com")).unwrap();
        enviar_dados("00000000-0000-4000-8000-00000000c1a2", &c, "0.0.0-teste").unwrap();
        let mut ruim = c.clone();
        ruim.email = "sem-arroba".into();
        assert!(
            enviar_dados("00000000-0000-4000-8000-00000000c1a3", &ruim, "0.0.0-teste").is_err()
        );
    }

    #[test]
    fn valida_cadastro() {
        let ok = validar(&c("  Maria   da Silva ", " Maria@UFSC.br ")).unwrap();
        assert_eq!(ok.nome, "Maria da Silva");
        assert_eq!(ok.email, "maria@ufsc.br");
        assert!(validar(&c("M", "m@ufsc.br")).is_err());
        assert!(validar(&c("Maria", "maria@ufsc")).is_err());
        assert!(validar(&c("Maria", "maria ufsc.br")).is_err());
        let mut sem_cidade = c("Maria", "m@ufsc.br");
        sem_cidade.cidade = " ".into();
        assert!(validar(&sem_cidade).is_err());
        let mut fora = c("Maria", "m@ufsc.br");
        fora.lat = Some(123.0);
        assert_eq!(validar(&fora).unwrap().lat, None);
    }

    #[test]
    fn valida_categoria_e_instituicao() {
        let mut sem_cat = c("Maria", "m@ufsc.br");
        sem_cat.categoria = String::new();
        assert!(validar(&sem_cat).is_err());
        let mut cat_errada = c("Maria", "m@ufsc.br");
        cat_errada.categoria = "astronauta".into();
        assert!(validar(&cat_errada).is_err());
        let mut outra = c("Maria", "m@ufsc.br");
        outra.categoria = "outra".into();
        assert!(validar(&outra).is_err());
        outra.categoria_outra = "  Extensionista   rural ".into();
        assert_eq!(
            validar(&outra).unwrap().categoria_outra,
            "Extensionista rural"
        );
        // categoria_outra só fica quando a categoria é "outra"
        let mut prof = c("Maria", "m@ufsc.br");
        prof.categoria_outra = "sobra".into();
        assert_eq!(validar(&prof).unwrap().categoria_outra, "");
        let mut sem_inst = c("Maria", "m@ufsc.br");
        sem_inst.instituicao = " ".into();
        assert!(validar(&sem_inst).is_err());
        // instituição digitada (fora da lista): sem id e sem sigla
        let mut digitada = c("Maria", "m@ufsc.br");
        digitada.instituicao_id = String::new();
        let v = validar(&digitada).unwrap();
        assert_eq!(v.instituicao_sigla, "");
        let mut id_ruim = c("Maria", "m@ufsc.br");
        id_ruim.instituicao_id = "http://x".into();
        assert_eq!(validar(&id_ruim).unwrap().instituicao_id, "");
        // cadastros antigos (sem os campos novos) continuam a ser lidos e ficam "incompletos"
        let antigo: Cadastro = serde_json::from_str(
            r#"{"nome":"Maria","email":"m@ufsc.br","pais":"Brasil","estado":"SC","cidade":"Florianópolis"}"#,
        )
        .unwrap();
        assert!(antigo.incompleto());
        assert!(!c("Maria", "m@ufsc.br").incompleto());
    }
}
