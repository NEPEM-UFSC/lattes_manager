//! Produção artística/cultural: tipos do app, campos próprios e correspondência com o XML do
//! Lattes. Uma tabela só serve à importação e à exportação.
//!
//! Nomes de elementos, atributos e valores de NATUREZA vêm do esquema do CNPq
//! (CurriculoLattes_12_09_2022.xsd). Os campos ficam em JSON na coluna `producoes.arte`.

use std::collections::{BTreeMap, HashMap};

use serde_json::Value;

use crate::db::fold;

/// Campos da obra, na forma digitada (`natureza` → "Teatral"). Vazio não é guardado.
pub type Campos = BTreeMap<String, String>;

/// Os campos chegam do formulário com este prefixo ("arte_natureza").
pub const PREFIXO: &str = "arte_";

pub struct Tipo {
    /// Tipo do registro no app.
    pub nome: &'static str,
    pub elemento: &'static str,
    pub folder: &'static str,
    pub basicos: &'static str,
    pub detalhamento: &'static str,
    /// (valor no XML, rótulo no app); vazio = texto livre.
    pub naturezas: &'static [(&'static str, &'static str)],
    /// (campo no app, atributo do DETALHAMENTO).
    pub detalhes: &'static [(&'static str, &'static str)],
}

/// Tipo único das versões até a 1.5.0; vai como "Outra produção artística/cultural".
pub const TIPO_ANTIGO: &str = "Produção artística/cultural";

pub static CENICAS: Tipo = Tipo {
    nome: "Artes cênicas",
    elemento: "ARTES-CENICAS",
    folder: "5_producoes\\artistica_cultural\\artes_cenicas\\",
    basicos: "DADOS-BASICOS-DE-ARTES-CENICAS",
    detalhamento: "DETALHAMENTO-DE-ARTES-CENICAS",
    naturezas: &[
        ("AUDIOVISUAL", "Audiovisual"),
        ("CIRCENSE", "Circense"),
        ("COREOGRAFICA", "Coreográfica"),
        ("DIVERSAS", "Diversas"),
        ("OPERISTICA", "Operística"),
        ("PERFORMATICA", "Performática"),
        ("RADIALISTICA", "Radialística"),
        ("TEATRAL", "Teatral"),
        ("OUTRA", "Outra"),
    ],
    detalhes: &[
        ("tipo_evento", "TIPO-DE-EVENTO"),
        ("atividade", "ATIVIDADE-DOS-AUTORES"),
        ("data_estreia", "DATA-ESTREIA"),
        ("data_encerramento", "DATA-ENCERRAMENTO"),
        ("local_estreia", "LOCAL-DE-ESTREIA"),
        ("premiacao", "PREMIACAO"),
        ("promotora_premio", "INSTITUICAO-PROMOTORA-DO-PREMIO"),
        ("obra_ref", "OBRA-DE-REFERENCIA"),
        ("autor_ref", "AUTOR-DA-OBRA-DE-REFERENCIA"),
        ("ano_ref", "ANO-DA-OBRA-DE-REFERENCIA"),
        ("duracao", "DURACAO"),
        ("temporada", "TEMPORADA"),
        ("local", "LOCAL-DO-EVENTO"),
        ("cidade", "CIDADE-DO-EVENTO"),
        ("itinerante", "FLAG-ITINERANTE"),
    ],
};

pub static VISUAIS: Tipo = Tipo {
    nome: "Artes visuais",
    elemento: "ARTES-VISUAIS",
    folder: "5_producoes\\artistica_cultural\\artes_visuais\\",
    basicos: "DADOS-BASICOS-DE-ARTES-VISUAIS",
    detalhamento: "DETALHAMENTO-DE-ARTES-VISUAIS",
    naturezas: &[
        ("ANIMACAO", "Animação"),
        ("COMPUTACAO_GRAFICA", "Computação gráfica"),
        ("DESENHO", "Desenho"),
        ("DIVERSAS", "Diversas"),
        ("ESCULTURA", "Escultura"),
        ("FILME", "Filme"),
        ("FOTOGRAFIA", "Fotografia"),
        ("GRAVURA", "Gravura"),
        ("ILUSTRACAO", "Ilustração"),
        ("INSTALACAO", "Instalação"),
        ("INTERVENCAO_URBANA", "Intervenção urbana"),
        ("LIVRO_DE_ARTISTA", "Livro de artista"),
        ("PERFORMANCE", "Performance"),
        ("PINTURA", "Pintura"),
        ("PROGRAMACAO_VISUAL", "Programação visual"),
        ("VIDEO", "Vídeo"),
        ("WEBART", "Webart"),
        ("OUTRA", "Outra"),
    ],
    detalhes: &[
        ("premiacao", "PREMIACAO"),
        ("atividade", "ATIVIDADE-DOS-AUTORES"),
        ("local", "LOCAL-DO-EVENTO"),
        ("cidade", "CIDADE-DO-EVENTO"),
        ("temporada", "TEMPORADA"),
    ],
};

pub static MUSICA: Tipo = Tipo {
    nome: "Música",
    elemento: "MUSICA",
    folder: "5_producoes\\artistica_cultural\\musica\\",
    basicos: "DADOS-BASICOS-DA-MUSICA",
    detalhamento: "DETALHAMENTO-DA-MUSICA",
    naturezas: &[
        ("APRESENTACAO_DE_OBRA", "Apresentação de obra"),
        ("ARRANJO", "Arranjo"),
        ("AUDIOVISUAL", "Audiovisual"),
        ("COMPOSICAO", "Composição"),
        ("DIVERSAS", "Diversas"),
        ("INTERPRETACAO", "Interpretação"),
        ("PUBLICACAO_DE_PARTITURA", "Publicação de partitura"),
        ("REGISTRO_FONOGRAFICO", "Registro fonográfico"),
        ("TRILHA_SONORA", "Trilha sonora"),
        ("OUTRA", "Outra"),
    ],
    detalhes: &[
        ("tipo_evento", "TIPO-DE-EVENTO"),
        ("atividade", "ATIVIDADE-DOS-AUTORES"),
        ("formacao_instrumental", "FORMACAO-INSTRUMENTAL"),
        ("data_estreia", "DATA-ESTREIA"),
        ("data_encerramento", "DATA-ENCERRAMENTO"),
        ("local_estreia", "LOCAL-DE-ESTREIA"),
        ("premiacao", "PREMIACAO"),
        ("promotora_premio", "INSTITUICAO-PROMOTORA-DO-PREMIO"),
        ("obra_ref", "OBRA-DE-REFERENCIA"),
        ("autor_ref", "AUTOR-DA-OBRA-DE-REFERENCIA"),
        ("ano_ref", "ANO-DA-OBRA-DE-REFERENCIA"),
        ("duracao", "DURACAO"),
        ("temporada", "TEMPORADA"),
        ("local", "LOCAL-DO-EVENTO"),
        ("cidade", "CIDADE-DO-EVENTO"),
    ],
};

pub static OUTRA: Tipo = Tipo {
    nome: "Outra produção artística/cultural",
    elemento: "OUTRA-PRODUCAO-ARTISTICA-CULTURAL",
    folder: "5_producoes\\artistica_cultural\\outras\\",
    basicos: "DADOS-BASICOS-DE-OUTRA-PRODUCAO-ARTISTICA-CULTURAL",
    detalhamento: "DETALHAMENTO-DE-OUTRA-PRODUCAO-ARTISTICA-CULTURAL",
    naturezas: &[],
    detalhes: &[
        ("local", "LOCAL-DO-EVENTO"),
        ("cidade", "CIDADE"),
        ("premiacao", "PREMIACAO"),
    ],
};

static TIPOS: [&Tipo; 4] = [&CENICAS, &VISUAIS, &MUSICA, &OUTRA];

/// Atributo que recebe o campo "Periódico / Evento / Instituição" do registro.
pub const PROMOTORA: &str = "INSTITUICAO-PROMOTORA-DO-EVENTO";

/// Campos presentes nos quatro tipos, em DADOS-BASICOS.
const BASICOS: &[(&str, &str)] = &[("pais", "PAIS"), ("idioma", "IDIOMA")];

/// Tipo artístico de um registro, pelo nome do tipo no app.
pub fn do_tipo(tipo: &str) -> Option<&'static Tipo> {
    let t = fold(tipo.trim());
    if t == fold(TIPO_ANTIGO) {
        return Some(&OUTRA);
    }
    TIPOS.into_iter().find(|k| fold(k.nome) == t)
}

pub fn do_elemento(elem: &str) -> Option<&'static Tipo> {
    TIPOS.into_iter().find(|k| k.elemento == elem)
}

pub fn ler(json: Option<&str>) -> Campos {
    json.and_then(|j| serde_json::from_str(j).ok())
        .unwrap_or_default()
}

pub fn para_json(c: &Campos) -> Option<String> {
    (!c.is_empty()).then(|| serde_json::to_string(c).unwrap_or_default())
}

/// Aplica os campos `arte_*` do formulário sobre os atuais: vazio apaga, ausente mantém.
pub fn aplicar(data: &Value, atual: Option<&str>) -> Option<String> {
    let mut campos = ler(atual);
    for (k, v) in data.as_object().into_iter().flatten() {
        let Some(k) = k.strip_prefix(PREFIXO) else {
            continue;
        };
        let v = match v {
            Value::String(s) => s.trim().to_string(),
            Value::Number(n) => n.to_string(),
            _ => String::new(),
        };
        if v.is_empty() {
            campos.remove(k);
        } else {
            campos.insert(k.to_string(), v);
        }
    }
    para_json(&campos)
}

/// Lê os campos de um elemento do XML do Lattes.
pub fn do_xml(
    t: &Tipo,
    basicos: &HashMap<String, String>,
    detalhes: &HashMap<String, String>,
) -> Campos {
    let mut out = Campos::new();
    if let Some(n) = basicos.get("NATUREZA").map(|s| s.trim()) {
        let rotulo = t.naturezas.iter().find(|(c, _)| *c == n).map(|(_, r)| *r);
        out.insert("natureza".into(), rotulo.unwrap_or(n).to_string());
    }
    let pares = BASICOS
        .iter()
        .map(|p| (p, basicos))
        .chain(t.detalhes.iter().map(|p| (p, detalhes)));
    for ((campo, attr), origem) in pares {
        let Some(v) = origem.get(*attr).map(|s| s.trim()) else {
            continue;
        };
        let v = if campo.starts_with("data_") {
            data(v).map_or_else(|| v.to_string(), |d| d.format("%Y-%m-%d").to_string())
        } else if *campo == "itinerante" {
            match v {
                "SIM" => "Sim".into(),
                "NAO" => "Não".into(),
                _ => String::new(),
            }
        } else {
            v.to_string()
        };
        out.insert((*campo).into(), v);
    }
    out.retain(|_, v| !v.is_empty());
    out
}

/// Data em AAAA-MM-DD (formulário), DD/MM/AAAA ou DDMMAAAA (XML do Lattes).
fn data(s: &str) -> Option<chrono::NaiveDate> {
    let s = s.trim();
    let so_digitos = s.len() == 8 && s.bytes().all(|b| b.is_ascii_digit());
    let formatos: &[&str] = if so_digitos {
        &["%d%m%Y"]
    } else {
        &["%Y-%m-%d", "%d/%m/%Y"]
    };
    formatos
        .iter()
        .find_map(|f| chrono::NaiveDate::parse_from_str(s, f).ok())
}

/// Atributos para o XML: (de DADOS-BASICOS, de DETALHAMENTO). Só sai o que está preenchido e
/// tem a forma que o Lattes espera; o resto vira aviso.
#[allow(clippy::type_complexity)]
pub fn atributos(
    t: &'static Tipo,
    c: &Campos,
    titulo: &str,
    avisos: &mut Vec<String>,
) -> (Vec<(&'static str, String)>, Vec<(&'static str, String)>) {
    let informada = c.get("natureza").map(|s| s.trim()).unwrap_or("");
    let natureza = if t.naturezas.is_empty() {
        // texto livre, mas o Lattes exige algum valor
        if informada.is_empty() {
            "Outra"
        } else {
            informada
        }
        .to_string()
    } else {
        let achada = t
            .naturezas
            .iter()
            .find(|(cod, r)| *cod == informada || fold(r) == fold(informada));
        if achada.is_none() {
            avisos.push(if informada.is_empty() {
                format!("\"{titulo}\": sem natureza; saiu como \"Outra\".")
            } else {
                format!(
                    "\"{titulo}\": a natureza \"{informada}\" não existe em {} no Lattes; saiu como \"Outra\".",
                    t.nome
                )
            });
        }
        achada.map_or("OUTRA", |(cod, _)| cod).to_string()
    };
    let mut basicos = vec![("NATUREZA", natureza)];
    for (campo, attr) in BASICOS {
        if let Some(v) = c.get(*campo) {
            basicos.push((attr, v.clone()));
        }
    }
    let mut detalhes = Vec::new();
    for (campo, attr) in t.detalhes {
        let Some(v) = c.get(*campo).map(|s| s.trim()).filter(|s| !s.is_empty()) else {
            continue;
        };
        let valor = if campo.starts_with("data_") {
            data(v).map(|d| d.format("%d%m%Y").to_string())
        } else if *campo == "duracao" {
            // só os minutos: "70" ou "70 min"
            let n: String = v.chars().take_while(char::is_ascii_digit).collect();
            let resto = fold(v[n.len()..].trim());
            (!n.is_empty() && matches!(resto.as_str(), "" | "min" | "min." | "minutos"))
                .then_some(n)
        } else if *campo == "itinerante" {
            match fold(v).as_str() {
                "sim" => Some("SIM".into()),
                "nao" => Some("NAO".into()),
                _ => None,
            }
        } else {
            Some(v.to_string())
        };
        match valor {
            Some(v) => detalhes.push((*attr, v)),
            None => avisos.push(format!(
                "\"{titulo}\": \"{v}\" não serve para {attr} e ficou de fora."
            )),
        }
    }
    (basicos, detalhes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn tipo_do_registro() {
        assert_eq!(do_tipo("Artes cênicas").unwrap().elemento, "ARTES-CENICAS");
        assert_eq!(do_tipo("ARTES CENICAS").unwrap().elemento, "ARTES-CENICAS");
        assert_eq!(do_tipo(TIPO_ANTIGO).unwrap().elemento, OUTRA.elemento);
        for t in ["Partituras musicais", "Manutenção de obra artística", ""] {
            assert!(do_tipo(t).is_none(), "{t}");
        }
    }

    #[test]
    fn formulario_mescla_e_apaga() {
        let j = aplicar(
            &json!({"titulo": "x", "arte_natureza": " Teatral ", "arte_cidade": "", "arte_duracao": 70}),
            None,
        );
        assert_eq!(
            j.as_deref(),
            Some(r#"{"duracao":"70","natureza":"Teatral"}"#)
        );
        // edição em lote: só a cidade chega, o resto fica
        let j = aplicar(&json!({"arte_cidade": "São Paulo"}), j.as_deref());
        assert_eq!(ler(j.as_deref()).len(), 3);
        // outro tipo de produção: os campos escondidos chegam nulos
        let vazio = json!({"arte_natureza": null, "arte_cidade": null, "arte_duracao": null});
        assert_eq!(aplicar(&vazio, j.as_deref()), None);
    }

    #[test]
    fn valores_fora_do_formato_viram_aviso() {
        let c: Campos = [
            ("natureza", "Cenografia"),
            ("data_estreia", "julho de 2025"),
            ("data_encerramento", "30/08/2025"),
            ("duracao", "1h10"),
            ("itinerante", "Não"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        let mut avisos = Vec::new();
        let (b, d) = atributos(&CENICAS, &c, "Peça", &mut avisos);
        assert_eq!(b, vec![("NATUREZA", "OUTRA".to_string())]);
        assert_eq!(
            d,
            vec![
                ("DATA-ENCERRAMENTO", "30082025".to_string()),
                ("FLAG-ITINERANTE", "NAO".to_string())
            ]
        );
        assert_eq!(avisos.len(), 3);
    }
}
