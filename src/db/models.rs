use rusqlite::Row;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ==========================================
// 1. Core Metadata & Mapping Models
// ==========================================

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct AppMetadata {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct SubfolderMapping {
    pub id: i64,
    pub category_group: String,
    pub description: String,
    pub folder: String,
    pub created_at: Option<String>,
}

impl SubfolderMapping {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            category_group: row.get("category_group")?,
            description: row.get("description")?,
            folder: row.get("folder")?,
            created_at: row.get("created_at")?,
        })
    }
}

// ==========================================
// 2. Entity Models (All 10 Tables)
// ==========================================

fn optional_url(row: &Row<'_>) -> Option<String> {
    row.get::<_, Option<String>>("url")
        .ok()
        .flatten()
        .filter(|s| !s.trim().is_empty())
}

fn optional_citations(row: &Row<'_>) -> Option<i64> {
    row.get::<_, Option<i64>>("citations").ok().flatten()
}

fn optional_issn(row: &Row<'_>) -> Option<String> {
    row.get::<_, Option<String>>("issn")
        .ok()
        .flatten()
        .filter(|s| !s.trim().is_empty())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct DadosGeraisRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub descricao: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
}

impl DadosGeraisRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            descricao: row.get("descricao")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct FormacaoRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub descricao: Option<String>,
    pub horas: Option<i64>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
    pub ano_inicio: Option<i64>,
    pub nivel: Option<String>,
}

impl FormacaoRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            descricao: row.get("descricao")?,
            horas: row.get("horas")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
            ano_inicio: row.get("ano_inicio").unwrap_or(None),
            nivel: row.get("nivel").unwrap_or(None),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct AtuacaoRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub ano_fim: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub instituicao: Option<String>,
    pub titulo: Option<String>,
    pub vinculo: Option<String>,
    pub enquadramento: Option<String>,
    pub horas: Option<i64>,
    pub dedicacao_exclusiva: Option<String>,
    pub vinculo_empregaticio: Option<String>,
    pub descricao: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
    pub semestres_ano: Option<i64>,
    pub semestre: Option<i64>,
    pub semestre_fim: Option<i64>,
    pub horas_unidade: Option<String>,
}

impl AtuacaoRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            ano_fim: row.get("ano_fim").unwrap_or(None),
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            instituicao: row.get("instituicao").unwrap_or(None),
            titulo: row.get("titulo").unwrap_or(None),
            vinculo: row.get("vinculo").unwrap_or(None),
            enquadramento: row.get("enquadramento").unwrap_or(None),
            horas: row.get("horas").unwrap_or(None),
            dedicacao_exclusiva: row.get("dedicacao_exclusiva").unwrap_or(None),
            vinculo_empregaticio: row.get("vinculo_empregaticio").unwrap_or(None),
            descricao: row.get("descricao")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
            semestres_ano: row.get("semestres_ano").unwrap_or(None),
            semestre: row.get("semestre").unwrap_or(None),
            semestre_fim: row.get("semestre_fim").unwrap_or(None),
            horas_unidade: row.get("horas_unidade").unwrap_or(None),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct InovacaoRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub titulo: Option<String>,
    pub instituicao: Option<String>,
    pub descricao: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
}

impl InovacaoRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            titulo: row.get("titulo").unwrap_or(None),
            instituicao: row.get("instituicao").unwrap_or(None),
            descricao: row.get("descricao")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EducacaoPopularizacaoRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub titulo: Option<String>,
    pub instituicao: Option<String>,
    pub descricao: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
}

impl EducacaoPopularizacaoRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            titulo: row.get("titulo").unwrap_or(None),
            instituicao: row.get("instituicao").unwrap_or(None),
            descricao: row.get("descricao")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EncargosRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub descricao: Option<String>,
    pub horas: Option<i64>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
}

impl EncargosRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            descricao: row.get("descricao")?,
            horas: row.get("horas")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct DisciplinasRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub curso: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub disciplina: Option<String>,
    pub horas: Option<i64>,
    pub alunos: Option<i64>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
}

impl DisciplinasRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            curso: row.get("curso")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            disciplina: row.get("disciplina")?,
            horas: row.get("horas")?,
            alunos: row.get("alunos")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct ProjetosRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub descricao: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
    pub ano_fim: Option<i64>,
    pub semestre: Option<i64>,
    pub semestre_fim: Option<i64>,
}

impl ProjetosRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            descricao: row.get("descricao")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
            ano_fim: row.get("ano_fim").unwrap_or(None),
            semestre: row.get("semestre").unwrap_or(None),
            semestre_fim: row.get("semestre_fim").unwrap_or(None),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct ProducoesRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub titulo: Option<String>,
    pub journal: Option<String>,
    pub qualis: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
    pub citations: Option<i64>,
    pub issn: Option<String>,
    /// Autores em JSON ([{nome, citacao?, lattes_id?}]), como o XML do Lattes grava.
    pub autores: Option<String>,
    /// Campos da produção artística em JSON ({natureza, atividade, cidade…}).
    #[serde(default)]
    pub arte: Option<String>,
}

impl ProducoesRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            titulo: row.get("titulo")?,
            journal: row.get("journal")?,
            qualis: row.get("qualis")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
            citations: optional_citations(row),
            issn: optional_issn(row),
            autores: row
                .get::<_, Option<String>>("autores")
                .ok()
                .flatten()
                .filter(|s| !s.trim().is_empty()),
            arte: row
                .get::<_, Option<String>>("arte")
                .ok()
                .flatten()
                .filter(|s| !s.trim().is_empty()),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct PatentesRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub descricao: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
}

impl PatentesRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            descricao: row.get("descricao")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EventosRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub descricao: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
}

impl EventosRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            descricao: row.get("descricao")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct OrientacoesRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub aluno: Option<String>,
    pub titulo: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
    pub situacao: Option<String>,
    pub papel: Option<String>,
}

impl OrientacoesRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            aluno: row.get("aluno")?,
            titulo: row.get("titulo")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
            situacao: row.get::<_, Option<String>>("situacao").ok().flatten(),
            papel: row.get::<_, Option<String>>("papel").ok().flatten(),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct BancasRecord {
    pub id: i64,
    pub ano: Option<i64>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub aluno: Option<String>,
    pub titulo: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    pub url: Option<String>,
}

impl BancasRecord {
    pub fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get("id")?,
            ano: row.get("ano")?,
            tipo: row.get("tipo")?,
            identifier: row.get("identifier")?,
            file: row.get("file")?,
            folder: row.get("folder")?,
            aluno: row.get("aluno")?,
            titulo: row.get("titulo")?,
            log: row.get("log")?,
            path: row.get("path")?,
            url: optional_url(row),
        })
    }
}

// ==========================================
// 3. Unified RecordDto for UI & IPC Commands
// ==========================================

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct AttachmentDto {
    pub id: Option<i64>,
    pub file: String,
    pub path: String,
    pub folder: Option<String>,
    pub description: Option<String>,
    pub ord: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct RecordDto {
    pub id: i64,
    pub category: String,
    pub ano: Option<i64>,
    pub ano_fim: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ano_inicio: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nivel: Option<String>,
    pub tipo: Option<String>,
    pub identifier: Option<String>,
    pub file: Option<String>,
    pub folder: Option<String>,
    pub instituicao: Option<String>,
    pub vinculo: Option<String>,
    pub enquadramento: Option<String>,
    pub dedicacao_exclusiva: Option<String>,
    pub vinculo_empregaticio: Option<String>,
    pub descricao: Option<String>,
    pub horas: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub semestres_ano: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub semestre: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub semestre_fim: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub horas_unidade: Option<String>,
    pub curso: Option<String>,
    pub disciplina: Option<String>,
    pub alunos: Option<i64>,
    pub titulo: Option<String>,
    pub journal: Option<String>,
    pub qualis: Option<String>,
    pub aluno: Option<String>,
    pub log: Option<String>,
    pub path: Option<String>,
    /// Link opcional do registro (coluna `url` de todas as tabelas).
    pub url: Option<String>,
    /// Citações extraídas do Google Scholar (aplicável principalmente a produções).
    pub citations: Option<i64>,
    /// ISSN da revista (produções), no formato 0000-0000.
    #[serde(default)]
    pub issn: Option<String>,
    /// Produções: autores em JSON ([{nome, citacao?, lattes_id?}]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub autores: Option<String>,
    /// Produção artística: campos da obra em JSON (ver `crate::arte`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arte: Option<String>,
    /// Orientações: "Em andamento" ou "Concluída".
    #[serde(default)]
    pub situacao: Option<String>,
    /// Orientações: "Orientação" ou "Coorientação".
    #[serde(default)]
    pub papel: Option<String>,
    /// Lista de comprovantes anexados ao registro (para suporte a múltiplos comprovantes).
    #[serde(default)]
    pub attachments: Vec<AttachmentDto>,
}

impl From<DadosGeraisRecord> for RecordDto {
    fn from(r: DadosGeraisRecord) -> Self {
        Self {
            id: r.id,
            category: "dadosgerais".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            descricao: r.descricao,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<AtuacaoRecord> for RecordDto {
    fn from(r: AtuacaoRecord) -> Self {
        let inst = r.instituicao.or(r.titulo);
        Self {
            id: r.id,
            category: "atuacao".to_string(),
            ano: r.ano,
            ano_fim: r.ano_fim,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            instituicao: inst.clone(),
            titulo: inst,
            vinculo: r.vinculo,
            enquadramento: r.enquadramento,
            dedicacao_exclusiva: r.dedicacao_exclusiva,
            vinculo_empregaticio: r.vinculo_empregaticio,
            descricao: r.descricao,
            horas: r.horas,
            semestres_ano: r.semestres_ano,
            semestre: r.semestre,
            semestre_fim: r.semestre_fim,
            horas_unidade: r.horas_unidade,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<InovacaoRecord> for RecordDto {
    fn from(r: InovacaoRecord) -> Self {
        Self {
            id: r.id,
            category: "inovacao".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            titulo: r.titulo,
            instituicao: r.instituicao,
            descricao: r.descricao,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<EducacaoPopularizacaoRecord> for RecordDto {
    fn from(r: EducacaoPopularizacaoRecord) -> Self {
        Self {
            id: r.id,
            category: "educacao_popularizacao".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            titulo: r.titulo,
            instituicao: r.instituicao,
            descricao: r.descricao,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<FormacaoRecord> for RecordDto {
    fn from(r: FormacaoRecord) -> Self {
        Self {
            id: r.id,
            category: "formacao".to_string(),
            ano: r.ano,
            ano_inicio: r.ano_inicio,
            nivel: r.nivel,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            descricao: r.descricao,
            horas: r.horas,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<EncargosRecord> for RecordDto {
    fn from(r: EncargosRecord) -> Self {
        Self {
            id: r.id,
            category: "encargos".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            descricao: r.descricao,
            horas: r.horas,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<DisciplinasRecord> for RecordDto {
    fn from(r: DisciplinasRecord) -> Self {
        Self {
            id: r.id,
            category: "disciplinas".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            curso: r.curso,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            disciplina: r.disciplina,
            horas: r.horas,
            alunos: r.alunos,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<ProjetosRecord> for RecordDto {
    fn from(r: ProjetosRecord) -> Self {
        Self {
            id: r.id,
            category: "projetos".to_string(),
            ano: r.ano,
            ano_fim: r.ano_fim,
            semestre: r.semestre,
            semestre_fim: r.semestre_fim,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            descricao: r.descricao,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<ProducoesRecord> for RecordDto {
    fn from(r: ProducoesRecord) -> Self {
        Self {
            id: r.id,
            category: "producoes".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            titulo: r.titulo,
            journal: r.journal,
            qualis: r.qualis,
            log: r.log,
            path: r.path,
            url: r.url,
            citations: r.citations,
            issn: r.issn,
            autores: r.autores,
            arte: r.arte,
            ..Default::default()
        }
    }
}

impl From<PatentesRecord> for RecordDto {
    fn from(r: PatentesRecord) -> Self {
        Self {
            id: r.id,
            category: "patentes".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            descricao: r.descricao,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<EventosRecord> for RecordDto {
    fn from(r: EventosRecord) -> Self {
        Self {
            id: r.id,
            category: "eventos".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            descricao: r.descricao,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

impl From<OrientacoesRecord> for RecordDto {
    fn from(r: OrientacoesRecord) -> Self {
        Self {
            id: r.id,
            category: "orientacoes".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            aluno: r.aluno,
            titulo: r.titulo,
            log: r.log,
            path: r.path,
            url: r.url,
            situacao: r.situacao,
            papel: r.papel,
            ..Default::default()
        }
    }
}

impl From<BancasRecord> for RecordDto {
    fn from(r: BancasRecord) -> Self {
        Self {
            id: r.id,
            category: "bancas".to_string(),
            ano: r.ano,
            tipo: r.tipo,
            identifier: r.identifier,
            file: r.file,
            folder: r.folder,
            aluno: r.aluno,
            titulo: r.titulo,
            log: r.log,
            path: r.path,
            url: r.url,
            ..Default::default()
        }
    }
}

// ==========================================
// 4. Auxiliary DTOs for Commands
// ==========================================

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubfolderMappingDto {
    pub id: i64,
    pub category_group: String,
    pub description: String,
    pub folder: String,
    pub created_at: Option<String>,
}

impl From<SubfolderMapping> for SubfolderMappingDto {
    fn from(m: SubfolderMapping) -> Self {
        Self {
            id: m.id,
            category_group: m.category_group,
            description: m.description,
            folder: m.folder,
            created_at: m.created_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppStatsDto {
    pub total_records: i64,
    pub counts_by_category: HashMap<String, i64>,
    #[serde(default)]
    pub with_file_by_category: HashMap<String, i64>,
    pub total_mappings: i64,
    pub db_path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MigrationReportDto {
    pub total_imported: usize,
    pub counts_by_category: HashMap<String, usize>,
    pub total_mappings: usize,
    pub warnings: Vec<String>,
}
