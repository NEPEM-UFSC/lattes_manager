// Currículo em .docx (Word / LibreOffice), com as mesmas seções do PDF e a fonte e a cor de
// destaque do design escolhido. O .docx é um ZIP de arquivos XML: montado aqui, sem bibliotecas
// (ZIP sem compressão, que o Word aceita).

import { getTheme } from "./pdf/themes.js";

// ---------------------------------------------------------------------------
// ZIP (método "stored")
// ---------------------------------------------------------------------------
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {{ nome: string, dados: Uint8Array }[]} arquivos */
export function zipStored(arquivos) {
  const enc = new TextEncoder();
  const partes = [];
  const central = [];
  let pos = 0;
  for (const a of arquivos) {
    const nome = enc.encode(a.nome);
    const crc = crc32(a.dados);
    const loc = new DataView(new ArrayBuffer(30));
    loc.setUint32(0, 0x04034b50, true);
    loc.setUint16(4, 20, true);
    loc.setUint16(6, 0x0800, true); // nomes em UTF-8
    loc.setUint16(8, 0, true); // stored
    loc.setUint32(14, crc, true);
    loc.setUint32(18, a.dados.length, true);
    loc.setUint32(22, a.dados.length, true);
    loc.setUint16(26, nome.length, true);
    partes.push(new Uint8Array(loc.buffer), nome, a.dados);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, a.dados.length, true);
    cen.setUint32(24, a.dados.length, true);
    cen.setUint16(28, nome.length, true);
    cen.setUint32(42, pos, true);
    central.push(new Uint8Array(cen.buffer), nome);
    pos += 30 + nome.length + a.dados.length;
  }
  const tamCentral = central.reduce((s, p) => s + p.length, 0);
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true);
  fim.setUint16(8, arquivos.length, true);
  fim.setUint16(10, arquivos.length, true);
  fim.setUint32(12, tamCentral, true);
  fim.setUint32(16, pos, true);
  const todas = [...partes, ...central, new Uint8Array(fim.buffer)];
  const out = new Uint8Array(todas.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of todas) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// WordprocessingML
// ---------------------------------------------------------------------------
const esc = (s) =>
  String(s ?? "")
    // caracteres de controle não são aceitos no XML
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const cor = (h) => String(h || "#4f46e5").replace("#", "").toUpperCase();

/** Fonte de cada design (as do Windows; o Word substitui se faltar). */
const FONTES = {
  moderno: { corpo: "Segoe UI", titulo: "Segoe UI Semibold" },
  clean: { corpo: "Segoe UI", titulo: "Segoe UI Light" },
  academico: { corpo: "Book Antiqua", titulo: "Book Antiqua" },
  executivo: { corpo: "Segoe UI", titulo: "Georgia" },
  editorial: { corpo: "Segoe UI", titulo: "Segoe UI Black" },
  oficio: { corpo: "Arial", titulo: "Arial" },
};

const run = (texto, { b = false, i = false, sz = null, color = null } = {}) =>
  `<w:r><w:rPr>${b ? "<w:b/>" : ""}${i ? "<w:i/>" : ""}${color ? `<w:color w:val="${color}"/>` : ""}${sz ? `<w:sz w:val="${sz}"/>` : ""}</w:rPr><w:t xml:space="preserve">${esc(texto)}</w:t></w:r>`;
const par = (estilo, conteudo, extra = "") => `<w:p><w:pPr><w:pStyle w:val="${estilo}"/>${extra}</w:pPr>${conteudo}</w:p>`;
const quebraPagina = `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;

function estilos(f, acento, tinta) {
  const fonte = (n) => `<w:rFonts w:ascii="${n}" w:hAnsi="${n}" w:cs="${n}" w:eastAsia="${n}"/>`;
  const estilo = (id, nome, { base = "Normal", rpr = "", ppr = "", next = "", nivel = null } = {}) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${nome}"/><w:basedOn w:val="${base}"/>${next ? `<w:next w:val="${next}"/>` : ""}<w:qFormat/><w:pPr>${ppr}${nivel != null ? `<w:outlineLvl w:val="${nivel}"/>` : ""}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr>${fonte(f.corpo)}<w:color w:val="${tinta}"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${estilo("Title", "Title", { rpr: `${fonte(f.titulo)}<w:b/><w:color w:val="${acento}"/><w:sz w:val="56"/>`, ppr: `<w:spacing w:before="2400" w:after="120"/>` })}
${estilo("Subtitle", "Subtitle", { rpr: `<w:color w:val="666666"/><w:sz w:val="28"/>`, ppr: `<w:spacing w:after="480"/>` })}
${estilo("CapaNome", "Nome na capa", { rpr: `${fonte(f.titulo)}<w:b/><w:sz w:val="40"/>`, ppr: `<w:spacing w:before="240" w:after="120"/>` })}
${estilo("CapaDado", "Dado da capa", { rpr: `<w:sz w:val="20"/>`, ppr: `<w:spacing w:after="40"/>` })}
${estilo("Heading1", "heading 1", { next: "Normal", nivel: 0, rpr: `${fonte(f.titulo)}<w:b/><w:color w:val="${acento}"/><w:sz w:val="32"/>`, ppr: `<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="4" w:color="${acento}"/></w:pBdr><w:spacing w:before="360" w:after="160"/>` })}
${estilo("Heading2", "heading 2", { next: "Normal", nivel: 1, rpr: `${fonte(f.titulo)}<w:b/><w:color w:val="${tinta}"/><w:sz w:val="23"/>`, ppr: `<w:keepNext/><w:shd w:val="clear" w:color="auto" w:fill="F1F2F6"/><w:spacing w:before="200" w:after="100"/><w:ind w:left="0"/>` })}
${estilo("Item", "Item do currículo", { rpr: `<w:b/><w:sz w:val="20"/>`, ppr: `<w:keepNext/><w:tabs><w:tab w:val="left" w:pos="680"/></w:tabs><w:spacing w:before="100" w:after="20"/><w:ind w:left="680" w:hanging="680"/>` })}
${estilo("ItemMeta", "Detalhe do item", { rpr: `<w:color w:val="5F6670"/><w:sz w:val="17"/>`, ppr: `<w:spacing w:after="80"/><w:ind w:left="680"/>` })}
${estilo("Footer", "footer", { rpr: `<w:color w:val="888888"/><w:sz w:val="16"/>`, ppr: `<w:jc w:val="center"/>` })}
${estilo("TOC1", "toc 1", { rpr: `<w:b/>`, ppr: `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9350"/></w:tabs><w:spacing w:before="80" w:after="20"/>` })}
${estilo("TOC2", "toc 2", { rpr: `<w:sz w:val="18"/>`, ppr: `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9350"/></w:tabs><w:spacing w:after="10"/><w:ind w:left="300"/>` })}
</w:styles>`;
}

const campo = (instr, placeholder) =>
  `<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">${esc(placeholder)}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/**
 * @param {{ titulo: string, subtitulo?: string, nome: string, capa: [string,string][], resumo?: string,
 *   periodo?: string, sections: { name: string, items: { tipo?: string, title: string, meta?: string }[] }[],
 *   design?: string, sumario?: boolean }} cv
 * @returns {Uint8Array}
 */
export function gerarDocx(cv) {
  const T = getTheme(cv.design);
  const f = FONTES[T.id] || FONTES.moderno;
  const acento = cor(T.colors?.indigo || "#4f46e5");
  const tinta = cor(T.colors?.ink || "#0f172a");
  const corpo = [];
  // ----- capa -----
  corpo.push(par("Title", run(cv.titulo || "Curriculum Vitae")));
  if (cv.subtitulo) corpo.push(par("Subtitle", run(cv.subtitulo)));
  if (cv.nome) corpo.push(par("CapaNome", run(cv.nome)));
  for (const [k, v] of cv.capa || []) corpo.push(par("CapaDado", run(`${k}: `, { b: true }) + run(v)));
  if (cv.periodo) corpo.push(par("CapaDado", run("Período: ", { b: true }) + run(cv.periodo)));
  const total = cv.sections.reduce((a, s) => a + s.items.length, 0);
  corpo.push(par("CapaDado", run("Conteúdo: ", { b: true }) + run(`${cv.sections.length} seções · ${total} itens`)));
  if (cv.resumo) {
    corpo.push(par("Heading2", run("Resumo")));
    for (const l of String(cv.resumo).split("\n")) corpo.push(par("Normal", run(l), `<w:jc w:val="both"/>`));
  }
  // ----- sumário (o Word atualiza ao abrir) -----
  if (cv.sumario !== false) {
    corpo.push(quebraPagina);
    corpo.push(par("Heading2", run("Sumário"), `<w:outlineLvl w:val="9"/>`));
    corpo.push(`<w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>${campo('TOC \\o "1-2" \\h \\z \\u', "Clique com o botão direito aqui e escolha “Atualizar campo” para montar o sumário.")}</w:p>`);
  }
  // ----- seções -----
  cv.sections.forEach((s, si) => {
    corpo.push(quebraPagina);
    corpo.push(par("Heading1", run(`${si + 1}. ${s.name}`)));
    let ultimo = null;
    s.items.forEach((it, ii) => {
      const tipo = it.tipo && it.tipo !== s.name ? it.tipo : null;
      if (tipo && tipo !== ultimo) {
        const n = s.items.filter((x) => x.tipo === tipo).length;
        corpo.push(par("Heading2", run(tipo) + run(`  (${n})`, { b: false, sz: 18, color: "777777" })));
        ultimo = tipo;
      }
      corpo.push(par("Item", run(`${si + 1}.${ii + 1}`, { color: acento }) + `<w:r><w:tab/></w:r>` + run(it.title || "(sem título)")));
      if (it.meta) corpo.push(par("ItemMeta", run(it.meta)));
    });
  });
  const sect = `<w:sectPr><w:footerReference w:type="default" r:id="rIdRodape"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1250" w:bottom="1300" w:left="1250" w:header="700" w:footer="600" w:gutter="0"/></w:sectPr>`;
  const documento = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${corpo.join("")}${sect}</w:body></w:document>`;
  const rodape = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr>${run(`${cv.nome ? `${cv.nome} · ` : ""}Curriculum Vitae · página `)}${campo("PAGE", "1")}${run(" de ")}${campo("NUMPAGES", "1")}</w:p></w:ftr>`;
  const agora = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const arquivos = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdEstilos" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdConfig" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdRodape" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>`,
    "word/document.xml": documento,
    "word/styles.xml": estilos(f, acento, tinta),
    // atualiza o sumário e os números de página ao abrir
    "word/settings.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="708"/>${cv.sumario !== false ? `<w:updateFields w:val="true"/>` : ""}</w:settings>`,
    "word/footer1.xml": rodape,
    "docProps/core.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(`${cv.titulo || "Curriculum Vitae"}${cv.nome ? ` — ${cv.nome}` : ""}`)}</dc:title><dc:creator>${esc(cv.nome || "")}</dc:creator><cp:lastModifiedBy>Lattes Manager</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${agora}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${agora}</dcterms:modified></cp:coreProperties>`,
  };
  const enc = new TextEncoder();
  return zipStored(Object.entries(arquivos).map(([nome, xml]) => ({ nome, dados: enc.encode(xml) })));
}
