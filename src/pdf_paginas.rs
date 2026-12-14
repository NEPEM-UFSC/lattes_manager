//! Extrai algumas páginas de um PDF (ex.: primeira e última de um artigo) para servir de
//! comprovante no lugar do arquivo inteiro.

use lopdf::{Dictionary, Document, Object, ObjectId};
use std::path::{Path, PathBuf};

/// Atributos que a página pode herdar dos nós acima dela na árvore de páginas.
const HERDADOS: &[&[u8]] = &[b"Resources", b"MediaBox", b"CropBox", b"Rotate"];

fn herdado(doc: &Document, pagina: ObjectId, chave: &[u8]) -> Option<Object> {
    let mut id = pagina;
    // limite: PDF defeituoso pode ter ciclo em /Parent
    for _ in 0..64 {
        let d = doc.get_dictionary(id).ok()?;
        if let Ok(v) = d.get(chave) {
            return Some(v.clone());
        }
        id = d.get(b"Parent").ok()?.as_reference().ok()?;
    }
    None
}

/// Link para outro ponto do próprio PDF: o destino pode ter ficado de fora, e a referência
/// arrastaria a página de destino inteira para o arquivo novo.
fn link_interno(doc: &Document, anotacao: &Object) -> bool {
    let Ok((_, Object::Dictionary(a))) = doc.dereference(anotacao) else {
        return false;
    };
    if a.has(b"Dest") {
        return true;
    }
    let Some(Object::Dictionary(acao)) = a
        .get(b"A")
        .ok()
        .and_then(|x| doc.dereference(x).ok())
        .map(|(_, o)| o)
    else {
        return false;
    };
    acao.get(b"S")
        .and_then(Object::as_name)
        .is_ok_and(|s| s == b"GoTo")
}

/// PDF só com as `paginas` (numeração a partir de 1), na ordem do documento.
pub fn extrair(bytes: &[u8], paginas: &[u32]) -> Result<Vec<u8>, String> {
    let mut doc =
        Document::load_mem(bytes).map_err(|e| format!("Não foi possível ler o PDF: {e}"))?;
    if doc.is_encrypted() {
        // só restrições de edição/impressão: abre sem senha
        doc.decrypt("")
            .map_err(|_| "O PDF está protegido por senha.".to_string())?;
    }
    let todas = doc.get_pages();
    let mut pedidas = paginas.to_vec();
    pedidas.sort_unstable();
    pedidas.dedup();
    if pedidas.is_empty() {
        return Err("Escolha ao menos uma página.".into());
    }
    let ids = pedidas
        .iter()
        .map(|n| {
            todas.get(n).copied().ok_or_else(|| {
                format!(
                    "A página {n} não existe: o PDF tem {} página(s).",
                    todas.len()
                )
            })
        })
        .collect::<Result<Vec<ObjectId>, String>>()?;

    let raiz = doc.new_object_id();
    for &id in &ids {
        let atributos: Vec<(&[u8], Object)> = HERDADOS
            .iter()
            .filter_map(|k| Some((*k, herdado(&doc, id, k)?)))
            .collect();
        let pagina = doc.get_dictionary(id).map_err(|e| e.to_string())?;
        let anotacoes: Option<Vec<Object>> = pagina
            .get(b"Annots")
            .ok()
            .and_then(|a| doc.dereference(a).ok())
            .and_then(|(_, a)| a.as_array().ok())
            .map(|l| {
                l.iter()
                    .filter(|a| !link_interno(&doc, a))
                    .cloned()
                    .collect()
            });

        let pagina = doc
            .get_object_mut(id)
            .and_then(Object::as_dict_mut)
            .map_err(|e| e.to_string())?;
        for (k, v) in atributos {
            pagina.set(k, v);
        }
        pagina.set("Parent", raiz);
        match anotacoes {
            Some(l) if !l.is_empty() => pagina.set("Annots", l),
            _ => {
                pagina.remove(b"Annots");
            }
        }
        // apontam para estruturas do documento inteiro
        for k in [&b"StructParents"[..], b"B", b"Tabs"] {
            pagina.remove(k);
        }
    }
    let filhos: Vec<Object> = ids.iter().map(|id| Object::Reference(*id)).collect();
    doc.set_object(
        raiz,
        Dictionary::from_iter([
            ("Type", Object::from("Pages")),
            ("Count", Object::from(filhos.len() as i64)),
            ("Kids", Object::from(filhos)),
        ]),
    );
    // catálogo novo: sumário, destinos e estrutura do original não valem mais. As camadas
    // (OCProperties) ficam, porque decidem o que aparece na página.
    let mut catalogo = Dictionary::from_iter([
        ("Type", Object::Name(b"Catalog".to_vec())),
        ("Pages", Object::Reference(raiz)),
    ]);
    if let Ok(oc) = doc.catalog().and_then(|c| c.get(b"OCProperties")) {
        catalogo.set("OCProperties", oc.clone());
    }
    if let Ok(no) = doc.get_object_mut(raiz).and_then(Object::as_dict_mut) {
        no.set("Type", Object::Name(b"Pages".to_vec()));
    }
    let catalogo = doc.add_object(catalogo);
    doc.trailer.set("Root", catalogo);
    for k in [&b"Encrypt"[..], b"Prev", b"XRefStm"] {
        doc.trailer.remove(k);
    }
    crate::pdf_compress::prune_unreachable_fast(&mut doc);
    doc.renumber_objects();
    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| format!("Falha ao gravar o PDF: {e}"))?;
    Ok(out)
}

/// "1", "1 e 15", "1, 3-5": as páginas para o nome do arquivo ("1-3-4-5" ficaria longo).
fn sufixo(paginas: &[u32]) -> String {
    let mut p = paginas.to_vec();
    p.sort_unstable();
    p.dedup();
    if p.len() <= 4 {
        p.iter().map(u32::to_string).collect::<Vec<_>>().join("_")
    } else {
        format!("{}_paginas", p.len())
    }
}

/// Grava o extrato numa pasta temporária, de onde ele é copiado ao salvar o registro.
pub fn extrair_arquivo(origem: &Path, paginas: &[u32]) -> Result<PathBuf, String> {
    let bytes =
        std::fs::read(origem).map_err(|e| format!("Falha ao ler '{}': {e}", origem.display()))?;
    let novo = extrair(&bytes, paginas)?;
    let base = origem
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "comprovante".into());
    let dir = std::env::temp_dir()
        .join("LattesManager")
        .join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let nome =
        crate::files::sanitize_windows_filename(&format!("{base}_pag_{}.pdf", sufixo(paginas)));
    let destino = dir.join(nome);
    std::fs::write(&destino, novo).map_err(|e| format!("Falha ao gravar o PDF: {e}"))?;
    Ok(destino)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{content::Content, content::Operation, dictionary, Stream};

    /// PDF com `n` páginas de texto; fonte e tamanho herdados, link da 1ª para a 3ª e sumário.
    fn exemplo(n: u32) -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages = doc.new_object_id();
        let fonte = doc.add_object(
            dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" },
        );
        let ids: Vec<ObjectId> = (1..=n)
            .map(|i| {
                let c = Content {
                    operations: vec![
                        Operation::new("BT", vec![]),
                        Operation::new("Tf", vec!["F1".into(), 24.into()]),
                        Operation::new("Td", vec![50.into(), 100.into()]),
                        Operation::new("Tj", vec![Object::string_literal(format!("Folha {i}"))]),
                        Operation::new("ET", vec![]),
                    ],
                };
                let c = doc.add_object(Stream::new(dictionary! {}, c.encode().unwrap()));
                doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages, "Contents" => c })
            })
            .collect();
        if n >= 3 {
            let interno = doc.add_object(dictionary! {
                "Type" => "Annot", "Subtype" => "Link",
                "Rect" => vec![0.into(), 0.into(), 9.into(), 9.into()],
                "Dest" => vec![ids[2].into(), "Fit".into()],
            });
            let p = doc.get_object_mut(ids[0]).unwrap().as_dict_mut().unwrap();
            p.set("Annots", vec![Object::from(interno)]);
        }
        let kids: Vec<Object> = ids.iter().map(|i| (*i).into()).collect();
        doc.objects.insert(
            pages,
            Object::Dictionary(dictionary! {
                "Type" => "Pages", "Count" => n as i64, "Kids" => kids,
                "Resources" => dictionary! { "Font" => dictionary! { "F1" => fonte } },
                "MediaBox" => vec![0.into(), 0.into(), 300.into(), 200.into()],
            }),
        );
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
        doc.trailer.set("Root", cat);
        let mut v = Vec::new();
        doc.save_to(&mut v).unwrap();
        v
    }

    #[test]
    fn primeira_e_ultima_pagina() {
        let out = extrair(&exemplo(10), &[10, 1, 1]).unwrap();
        let doc = Document::load_mem(&out).unwrap();
        assert_eq!(doc.get_pages().len(), 2);
        assert!(doc.extract_text(&[1]).unwrap().contains("Folha 1"));
        assert!(doc.extract_text(&[2]).unwrap().contains("Folha 10"));
        // os atributos herdados acompanham a página
        let p = doc.get_dictionary(doc.get_pages()[&1]).unwrap();
        assert!(p.has(b"MediaBox") && p.has(b"Resources"));
        // as outras páginas não ficam escondidas no arquivo
        let paginas = doc
            .objects
            .values()
            .filter(|o| o.as_dict().is_ok_and(|d| d.has_type(b"Page")))
            .count();
        assert_eq!(paginas, 2);
    }

    #[test]
    fn pagina_inexistente_e_lista_vazia() {
        assert!(extrair(&exemplo(2), &[3]).unwrap_err().contains("2 página"));
        assert!(extrair(&exemplo(2), &[]).is_err());
        assert!(extrair(b"nada", &[1]).is_err());
        assert_eq!(extrair(&exemplo(1), &[1]).map(|v| v.is_empty()), Ok(false));
    }

    #[test]
    fn nome_do_arquivo() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("Artigo final.pdf");
        std::fs::write(&p, exemplo(5)).unwrap();
        let out = extrair_arquivo(&p, &[1, 5]).unwrap();
        assert_eq!(out.file_name().unwrap(), "Artigo final_pag_1_5.pdf");
        std::fs::remove_dir_all(out.parent().unwrap()).unwrap();
        assert_eq!(sufixo(&[1, 2, 3, 4, 9]), "5_paginas");
    }

    /// PDFs reais: LATTES_PDFS=pasta LATTES_PDFS_OUT=pasta cargo test --lib pdfs_reais
    #[test]
    fn pdfs_reais() {
        let (Ok(dir), Ok(out)) = (
            std::env::var("LATTES_PDFS"),
            std::env::var("LATTES_PDFS_OUT"),
        ) else {
            return;
        };
        for f in std::fs::read_dir(dir).unwrap().flatten() {
            let p = f.path();
            if !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
                continue;
            }
            let bytes = std::fs::read(&p).unwrap();
            let n = Document::load_mem(&bytes).map_or(0, |d| d.get_pages().len() as u32);
            match extrair(&bytes, &[1, n.max(1)]) {
                Ok(v) => {
                    std::fs::write(Path::new(&out).join(p.file_name().unwrap()), v).unwrap();
                }
                Err(e) => eprintln!("ERRO {}: {e}", p.display()),
            }
        }
    }
}
