// Montagem do PDF único "Comprovantes Lattes" com pdf-lib (global PDFLib) + fontkit (global fontkit).
//
// Estrutura: Capa → Resumo do CV (opcional) → Sumário → [Seção: lista numerada → anexos carimbados]…
// Todas as páginas recebem o rodapé "Gerado com Lattes Manager vX · data · Página N de M".

import { api } from "../api.js";
import { PHOTO_ASPECT, PHOTO_FOCUS_Y } from "../components/profile.js";
import { getTheme } from "./themes.js";

const A4 = [595.28, 841.89];
const M = 56; // margem lateral
const FOOT_H = 34; // área reservada ao rodapé
const STAMP_H = 30; // faixa superior nas páginas de comprovante

const BASE_C = {
  ink: "#0f172a",
  text: "#334155",
  muted: "#64748b",
  faint: "#94a3b8",
  line: "#e2e8f0",
  soft: "#f1f5f9",
  indigo: "#4f46e5",
  violet: "#7c3aed",
  cyan: "#06b6d4",
  warn: "#b45309",
  warnBg: "#fef3c7",
  white: "#ffffff",
};

const hex = (h) => {
  const n = parseInt(h.slice(1), 16);
  return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
const mix = (a, b, t) => {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s) => Math.round((((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t));
  return PDFLib.rgb(ch(16) / 255, ch(8) / 255, ch(0) / 255);
};
const shade = (h, t) => {
  const n = parseInt(h.slice(1), 16), d = 0x0f172a;
  const ch = (sh) => Math.round(((n >> sh) & 255) * (1 - t) + ((d >> sh) & 255) * t);
  return "#" + [16, 8, 0].map((sh) => ch(sh).toString(16).padStart(2, "0")).join("");
};
/** Cor `h` clareada em direção ao branco (t = 0 → igual, 1 → branco). */
const tint = (h, t) => {
  const n = parseInt(h.slice(1), 16);
  const ch = (sh) => Math.round(((n >> sh) & 255) * (1 - t) + 255 * t);
  return "#" + [16, 8, 0].map((sh) => ch(sh).toString(16).padStart(2, "0")).join("");
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const tick = () => new Promise((r) => setTimeout(r, 0));
const pad2 = (n) => String(n).padStart(2, "0");

export const CATEGORY_EMOJIS = {
  producoes: "📄",
  "produções": "📄",
  "produção": "📄",
  "produções intelectuais": "📄",
  ensino: "👨‍🏫",
  orientacoes: "🧑‍🎓",
  "orientações": "🧑‍🎓",
  bancas: "⚖️",
  projetos: "🔬",
  patentes: "💡",
  "patentes e registros": "💡",
  inovacao: "🚀",
  "inovação": "🚀",
  eventos: "🎙️",
  "participação em eventos": "🎙️",
  atuacao: "💼",
  "atuação": "💼",
  "atuação profissional": "💼",
  formacao: "🎓",
  "formação": "🎓",
  "formação acadêmica": "🎓",
  gerais: "👤",
  "dados gerais": "👤",
};

export function getCategoryEmoji(nameOrKey) {
  const k = String(nameOrKey || "").trim().toLowerCase();
  if (CATEGORY_EMOJIS[k]) return CATEGORY_EMOJIS[k];
  for (const [cat, emoji] of Object.entries(CATEGORY_EMOJIS)) {
    if (k.includes(cat)) return emoji;
  }
  return "📑";
}

/**
 * @param {object} cfg
 *  - profile: { nome, resumo, rows: [[rótulo, valor]], photo: bytes PNG/JPG ou null }
 *  - title, subtitle, includeResumo
 *  - sections: [{ name, color, items: [{ ano, tipo, title, meta, qualis, path }] }]
 *  - firstPageOnly: anexa só a 1ª página de cada comprovante
 *  - qr: adiciona no fim uma seção com QR codes dos itens que têm link (`item.url`); qrCols: colunas da grade
 *  - design: id do tema (ver themes.js; padrão "moderno")
 *  - sample: prévia do design (itens sem comprovante aparecem com página fictícia)
 *  - curriculo: só o currículo, sem comprovantes (sem selos "sem comprovante", textos de capa e
 *    sumário de currículo e itens com mais linhas); usado pela ferramenta "Formatar currículo (RTF)"
 *  - version, onProgress({ done, total, label })
 * @returns {Promise<{ bytes: Uint8Array, pages: number, attached: number, failed: string[] }>}
 */
export async function buildReport(cfg) {
  const { PDFDocument, StandardFonts, degrees } = PDFLib;
  const doc = await PDFDocument.create();
  const now = new Date();
  const today = `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()}`;

  // ---------- design (tema) ----------
  const T = getTheme(cfg.design);
  const CV = Boolean(cfg.curriculo);
  const docs = (n) => (CV ? plural(n, "item", "itens") : plural(n, "documento", "documentos"));
  const C = { ...BASE_C, ...T.colors };

  // ---------- fontes ----------
  const F = await loadFonts(doc, StandardFonts, T.fonts);
  const safe = makeSanitizer(F);

  // ---------- helpers de desenho ----------
  const text = (page, s, x, y, { font = F.reg, size = 10, color = C.text, opacity } = {}) =>
    page.drawText(safe(s, font), { x, y, font, size, color: hex(color), opacity });
  const width = (s, font, size) => font.widthOfTextAtSize(safe(s, font), size);
  const wrap = (s, font, size, maxW) => wrapText(safe(String(s || ""), font), font, size, maxW);
  const ellipsize = (s, font, size, maxW) => {
    s = safe(String(s || ""), font);
    if (font.widthOfTextAtSize(s, size) <= maxW) return s;
    while (s.length > 1 && font.widthOfTextAtSize(s + "…", size) > maxW) s = s.slice(0, -1);
    return s.trimEnd() + "…";
  };
  const rrect = (page, x, yTop, w, h, r, opts) => {
    r = Math.min(r * T.round, w / 2, h / 2);
    page.drawSvgPath(
      `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`,
      { x, y: yTop, ...opts }
    );
  };
  const gradient = (page, x, y, w, h, from, to, steps = 90) => {
    if (T.flat) return page.drawRectangle({ x, y, width: w, height: h, color: hex(from) });
    const sw = w / steps;
    for (let i = 0; i < steps; i++) page.drawRectangle({ x: x + i * sw, y, width: sw + 0.6, height: h, color: mix(from, to, i / (steps - 1)) });
  };

  // ---------- navegação: links internos e marcadores ----------
  const ctx = doc.context;
  const { PDFName, PDFArray, PDFHexString, PDFString } = PDFLib;
  const destOf = (num) => {
    const t = doc.getPage(Math.max(1, Math.min(num, doc.getPageCount())) - 1);
    return [t.ref, "XYZ", null, t.getHeight(), null];
  };
  const pushAnnot = (page, dict) => {
    const ref = ctx.register(ctx.obj(dict));
    const key = PDFName.of("Annots");
    let arr = page.node.lookupMaybe(key, PDFArray);
    if (!arr) {
      arr = ctx.obj([]);
      page.node.set(key, arr);
    }
    arr.push(ref);
  };
  /** Área clicável [x1,y1,x2,y2] em `page` que leva à página `num` (1-based). */
  const addLink = (page, rect, num) => {
    if (num) pushAnnot(page, { Type: "Annot", Subtype: "Link", Rect: rect, Border: [0, 0, 0], Dest: destOf(num) });
  };
  /** Área clicável que abre um endereço externo. */
  const addUri = (page, rect, url) =>
    pushAnnot(page, { Type: "Annot", Subtype: "Link", Rect: rect, Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(url) } });
  const chipLinks = []; // chips da capa -> seção (destino conhecido só no fim)
  // texto com espaçamento entre letras (rótulos em caixa alta)
  const tracked = (page, s, x, y, o = {}, sp = 1.6) => {
    page.pushOperators(PDFLib.setCharacterSpacing(sp));
    text(page, s, x, y, o);
    page.pushOperators(PDFLib.setCharacterSpacing(0));
  };
  const trackedW = (s, font, size, sp = 1.6) => width(s, font, size) + sp * Math.max(0, [...safe(String(s), font)].length - 1);
  const centered = (p, s, y, o = {}) => text(p, s, A4[0] / 2 - width(s, o.font || F.reg, o.size || 10) / 2, y, o);
  const centeredTracked = (p, s, y, o = {}, sp = 1.6) => tracked(p, s, A4[0] / 2 - trackedW(s, o.font || F.reg, o.size || 10, sp) / 2, y, o, sp);
  const hline = (p, x1, x2, y, th = 0.6, color = C.line) => p.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: th, color: hex(color) });
  const doubleRule = (p, x1, x2, y, color = C.ink) => {
    hline(p, x1, x2, y, 1.3, color);
    hline(p, x1, x2, y - 3.2, 0.45, color);
  };
  const diamond = (p, cx, cy, r, color) => p.drawSvgPath(`M 0 ${-r} L ${r} 0 L 0 ${r} L ${-r} 0 Z`, { x: cx, y: cy, color: hex(color) });
  const findRow = (rows, re) => rows.find(([k]) => re.test(k));

  let logo = null;
  try {
    logo = await doc.embedPng(new Uint8Array(await (await fetch("img/logo.png")).arrayBuffer()));
  } catch { }

  let photo = null;
  if (cfg.profile.photo) {
    try {
      photo = await doc.embedJpg(await preparePhoto(cfg.profile.photo, T.grayPhoto));
    } catch { }
  }

  // Pre-renderização e embutimento de emojis em alta resolução via Canvas
  const emojiCache = new Map();
  async function embedEmoji(emoji, size = 128) {
    if (!emoji || !T.emoji) return null;
    if (emojiCache.has(emoji)) return emojiCache.get(emoji);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, size, size);
      ctx.font = `${Math.round(size * 0.72)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(emoji, size / 2, size / 2 + size * 0.05);
      const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
      const arrayBuf = await blob.arrayBuffer();
      const embedded = await doc.embedPng(new Uint8Array(arrayBuf));
      emojiCache.set(emoji, embedded);
      return embedded;
    } catch (e) {
      console.warn("Falha ao gerar emoji canvas:", emoji, e);
      return null;
    }
  }

  // cópia das seções com as cores do tema (sem alterar as do chamador)
  const sections = cfg.sections
    .filter((s) => s.items.length)
    .map((s, i) => ({ ...s, color: T.sectionColor ? T.sectionColor(i, s.color) : s.color }));
  for (const s of sections) {
    const t = {};
    for (const it of s.items) t[it.tipo || "Sem tipo"] = (t[it.tipo || "Sem tipo"] || 0) + 1;
    // ordem de aparição na lista (por atividade, como no Lattes)
    s.tipos = Object.entries(t);
  }
  sections.forEach((s, i) => (s.num = i + 1));
  // números dos itens já conhecidos aqui (o quadro de pontuação vem antes das seções)
  const itemByKey = new Map();
  sections.forEach((s, si) =>
    s.items.forEach((it, ii) => {
      it.num = `${si + 1}.${ii + 1}`;
      if (it.key) itemByKey.set(it.key, it);
    })
  );
  const score = cfg.score && cfg.score.groups?.length ? cfg.score : null;
  const scoreLinks = []; // { page, rect, it } -> página do comprovante, resolvida no fim
  const fmtPts = (n) => Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  const scorePct = score && score.goal > 0 ? Math.round((score.totalCapped / score.goal) * 100) : null;
  // RN 114/UFSC: os itens geram unidades (convertidas em pontos por tabela), não pontos diretos
  const scoreRn = score?.mode === "rn114";
  const itemUnit = scoreRn ? "un." : "pts";
  const fmtNum = (n) => Number(n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  // QR codes: só seções com pelo menos um item que tenha link
  const qrSections = cfg.qr && window.qrcode ? sections.filter((s) => (s.links = s.items.filter((i) => i.url)).length) : [];
  const totalItems = sections.reduce((a, s) => a + s.items.length, 0);
  const totalFiles = sections.reduce((a, s) => a + s.items.filter((i) => i.path).length, 0);
  // comprovante = arquivo anexado ou link (URL/DOI): o link também comprova o item
  const temComp = (i) => Boolean(i.path || i.url);
  const totalSemComp = sections.reduce((a, s) => a + s.items.filter((i) => !temComp(i)).length, 0);
  let done = 0;
  const progress = (label) => cfg.onProgress && cfg.onProgress({ done, total: Math.max(1, totalFiles), label });

  // =====================================================================
  // 1. CAPA
  // =====================================================================
  if (T.cover !== "moderno") await drawThemedCover();
  else {
    const p = doc.addPage(A4);
    const [W, H] = A4;
    const bandH = 430;
    gradient(p, 0, H - bandH, W, bandH, C.indigo, C.cyan);

    // Formas decorativas modernas e suaves
    p.drawCircle({ x: W - 30, y: H - 50, size: 190, color: hex(C.white), opacity: 0.06 });
    p.drawCircle({ x: W - 140, y: H - 320, size: 100, color: hex(C.white), opacity: 0.05 });
    p.drawCircle({ x: 30, y: H - bandH + 160, size: 140, color: hex(C.violet), opacity: 0.20 });
    for (let i = 0; i < 11; i++) {
      p.drawLine({
        start: { x: W - 280 + i * 26, y: H - bandH },
        end: { x: W + i * 26, y: H - bandH + 280 },
        thickness: 0.6,
        color: hex(C.white),
        opacity: 0.07,
      });
    }

    // Header com Logo ampliado e identidade visual moderna (sem caixa ao redor)
    const logoSize = 92;
    const logoTop = H - 42;

    if (logo) {
      const d = logo.scaleToFit(logoSize, logoSize);
      p.drawImage(logo, {
        x: M,
        y: logoTop - d.height,
        width: d.width,
        height: d.height,
      });
    }

    // Branding ao lado do logo
    const brandX = M + logoSize + 18;
    rrect(p, brandX, logoTop - 6, 120, 18, 9, { color: hex(C.white), opacity: 0.20 });
    text(p, "LATTES MANAGER", brandX + 11, logoTop - 18.5, { font: F.bold, size: 8.5, color: C.white });
    text(p, CV ? "Curriculum Vitae" : "Dossiê Consolidado de Comprovantes", brandX, logoTop - 44, { font: F.semi, size: 11.5, color: C.white, opacity: 0.95 });
    text(p, `Emitido em ${today}`, brandX, logoTop - 62, { font: F.reg, size: 9, color: C.white, opacity: 0.82 });

    // Foto 3×4 em moldura com sombra suave à direita
    const PH_W = 126, PH_H = PH_W / PHOTO_ASPECT, PH_PAD = 4;
    let textW = W - 2 * M;
    if (photo) {
      const fx = W - M - PH_W, fTop = H - 155;
      rrect(p, fx + 3, fTop - 4, PH_W, PH_H, 12, { color: hex(C.ink), opacity: 0.25 });
      rrect(p, fx, fTop, PH_W, PH_H, 12, { color: hex(C.white) });
      p.drawImage(photo, { x: fx + PH_PAD, y: fTop - PH_H + PH_PAD, width: PH_W - 2 * PH_PAD, height: PH_H - 2 * PH_PAD });
      textW -= PH_W + 28;
    }

    // Badge de identificação superior (espaçamento corrigido sem sobreposição)
    const badgeTop = H - 152;
    rrect(p, M, badgeTop, 185, 20, 10, { color: hex(C.white), opacity: 0.18 });
    text(p, CV ? "CURRÍCULO LATTES" : "DOCUMENTAÇÃO COMPROBATÓRIA", M + 12, badgeTop - 14, { font: F.bold, size: 8.5, color: C.white, opacity: 0.95 });

    // Título e dados principais com emoji da classe em tamanho grande
    let y = H - 212;
    const mainCatEmoji = sections.length === 1 ? getCategoryEmoji(sections[0].key || sections[0].name) : getCategoryEmoji(cfg.title || "producoes");
    const mainEmImg = await embedEmoji(mainCatEmoji, 128);

    const titleSize = photo ? 24 : 28;
    let titleX = M;
    let availTitleW = textW;
    if (mainEmImg) {
      const emSize = 42;
      p.drawImage(mainEmImg, { x: M, y: y - 10, width: emSize, height: emSize });
      titleX = M + emSize + 12;
      availTitleW -= emSize + 12;
    }

    for (const line of wrap(cfg.title || "Comprovantes do Currículo Lattes", F.bold, titleSize, availTitleW).slice(0, 3)) {
      text(p, line, titleX, y, { font: F.bold, size: titleSize, color: C.white });
      y -= titleSize + 6;
    }
    y -= 14;

    const authorName = cfg.profile.nome || "";
    if (authorName) {
      const nameLines = wrap(authorName, F.bold, 20, textW).slice(0, 2);
      nameLines.forEach((line, i) => text(p, line, M, y - i * 24, { font: F.bold, size: 20, color: C.white }));
      y -= Math.max(0, nameLines.length - 1) * 24 + 18;
    }

    if (cfg.subtitle) {
      const isPreview = /pré-visualização|preview/i.test(cfg.subtitle);
      if (isPreview) {
        const subW = width("Pré-visualização", F.semi, 10) + 36;
        rrect(p, M, y + 2, subW, 20, 10, { color: hex(C.white), opacity: 0.22 });
        p.drawCircle({ x: M + 11, y: y - 8, size: 3.5, color: hex(C.warn) });
        text(p, "Pré-visualização", M + 20, y - 11.5, { font: F.semi, size: 10, color: C.white });
      } else {
        text(p, ellipsize(cfg.subtitle, F.reg, 11, textW), M, y - 10, { size: 11, color: C.white, opacity: 0.88 });
      }
    }

    // Cartão de identificação executivo
    const totalWithoutFile = totalSemComp;
    const contentLabel = totalWithoutFile > 0 && !CV
      ? `${docs(totalItems)} · ${totalWithoutFile} sem comprovante`
      : docs(totalItems);
    const rows = [
      ...(cfg.profile.rows || []),
      ...(score
        ? [
          ["Barema", score.barema],
          ["Pontuação", `${fmtPts(score.totalCapped)} pts${scorePct != null ? ` · meta ${fmtPts(score.goal)} pts (${scorePct}%)` : ""}`],
        ]
        : []),
      ["Período", cfg.periodLabel],
      ["Conteúdo", contentLabel],
    ].filter((r) => r[1]);

    const fullW = W - 2 * M - 44;
    const colW = (fullW - 18) / 2;
    const twoCol = rows.length > 5;
    const fs = twoCol ? 10 : 10.5;
    const cells = [];
    let col = 0, line = 0;
    for (const [k, v] of rows) {
      const wide = !twoCol || width(v, F.reg, fs) > colW;
      if (wide && col === 1) { col = 0; line++; }
      cells.push({ k, v, x: M + 22 + (wide ? 0 : col * (colW + 18)), line, w: wide ? fullW : colW });
      if (wide || col === 1) { col = 0; line++; } else col = 1;
    }
    const nLines = col === 1 ? line + 1 : line;
    const rowH = twoCol ? 28 : 31;
    const cardTop = H - bandH - 28;
    const cardH = 34 + nLines * rowH;

    // Sombra suave do cartão
    rrect(p, M + 1, cardTop - 2, W - 2 * M, cardH, 14, { color: hex(C.ink), opacity: 0.05 });
    rrect(p, M, cardTop, W - 2 * M, cardH, 14, { color: hex(C.white), borderColor: hex(C.line), borderWidth: 1 });
    // Faixa vertical de destaque
    p.drawRectangle({ x: M, y: cardTop - cardH + 14, width: 4.5, height: cardH - 28, color: hex(C.indigo) });

    text(p, "RESUMO DE IDENTIFICAÇÃO E ESCOPO", M + 22, cardTop - 18, { font: F.bold, size: 8, color: C.faint });
    p.drawLine({ start: { x: M + 20, y: cardTop - 24 }, end: { x: W - M - 20, y: cardTop - 24 }, thickness: 0.6, color: hex(C.line), opacity: 0.8 });

    for (const c of cells) {
      const ry = cardTop - 42 - c.line * rowH;
      text(p, c.k.toUpperCase(), c.x, ry + 10, { font: F.semi, size: 7.5, color: C.faint });
      text(p, ellipsize(c.v, F.reg, fs, c.w), c.x, ry - 3, { size: fs, color: C.ink });
    }

    // Chips das seções incluídas com emojis das classes
    let cx = M, cy = cardTop - cardH - 26;
    text(p, "SEÇÕES INCLUÍDAS NESTE RELATÓRIO", M, cy + 8, { font: F.bold, size: 7.5, color: C.faint });
    cy -= 12;
    for (const s of sections) {
      const secEmoji = getCategoryEmoji(s.key || s.name);
      const chipEmImg = await embedEmoji(secEmoji, 64);
      const label = `${s.name}  ${s.items.length}`;
      const w = width(label, F.semi, 9) + (chipEmImg ? 34 : 24);
      if (cx + w > W - M) { cx = M; cy -= 26; }
      if (cy < FOOT_H + 34) break;
      rrect(p, cx, cy, w, 21, 10.5, { color: hex(s.color), opacity: 0.12 });
      if (chipEmImg) {
        p.drawImage(chipEmImg, { x: cx + 7, y: cy - 16, width: 12, height: 12 });
        text(p, label, cx + 22, cy - 14, { font: F.semi, size: 9, color: C.ink });
      } else {
        p.drawCircle({ x: cx + 10, y: cy - 10.5, size: 3.5, color: hex(s.color) });
        text(p, label, cx + 18, cy - 14, { font: F.semi, size: 9, color: C.ink });
      }
      chipLinks.push({ page: p, rect: [cx, cy - 21, cx + w, cy], s });
      cx += w + 8;
    }

    // Rodapé institucional da capa
    p.drawLine({ start: { x: M, y: FOOT_H + 22 }, end: { x: W - M, y: FOOT_H + 22 }, thickness: 0.6, color: hex(C.line), opacity: 0.6 });
    text(p, "Lattes Manager · Sistema de Gestão e Comprovação do Currículo Lattes", M, FOOT_H + 10, { font: F.reg, size: 8, color: C.faint });
    text(p, "Documento gerado eletronicamente", W - M - 142, FOOT_H + 10, { font: F.reg, size: 8, color: C.faint });
  }

  // =====================================================================
  // 2. RESUMO DO CV
  // =====================================================================
  let resumoPage = null;
  if (cfg.includeResumo && cfg.profile.resumo) {
    let p = doc.addPage(A4);
    resumoPage = doc.getPageCount();
    let y = pageHeader(p, "Resumo do currículo", "Texto informado pelo autor na Plataforma Lattes");
    for (const para of cfg.profile.resumo.split(/\n+/)) {
      for (const line of wrap(para, F.reg, 11, A4[0] - 2 * M)) {
        if (y < FOOT_H + 40) { p = doc.addPage(A4); y = A4[1] - 70; }
        text(p, line, M, y, { size: 11, color: C.text });
        y -= 17;
      }
      y -= 8;
    }
  }

  // =====================================================================
  // 3. SUMÁRIO (preenchido no final, quando as páginas são conhecidas)
  // =====================================================================
  const tocLines = sections.reduce((a, s) => a + 1 + s.tipos.length, 0) + (qrSections.length ? 1 + qrSections.length : 0) + (score ? 1 + score.groups.length : 0);
  const tocPerPage = 34;
  const tocPages = [];
  const tocStart = doc.getPageCount() + 1;
  for (let i = 0; i < Math.max(1, Math.ceil(tocLines / tocPerPage)); i++) tocPages.push(doc.addPage(A4));

  // =====================================================================
  // 3b. QUADRO DE PONTUAÇÃO (pacote do Simulador de Pontuação)
  // =====================================================================
  // posição do quadro entre as seções (0 = antes da primeira; sections.length = depois da última)
  const scoreAt = score ? Math.max(0, Math.min(sections.length, Math.round(Number(cfg.scoreAt) || 0))) : -1;
  let scoreStart = null;
  const placeScore = async () => {
    progress("Montando o quadro de pontuação…");
    scoreStart = doc.getPageCount() + 1;
    drawScore();
    await tick();
  };
  if (scoreAt === 0) await placeScore();

  function drawScore() {
    const [W, H] = A4;
    const CW = W - 2 * M;
    const GOOD = "#047857";
    const total = score.totalCapped;
    const raw = score.totalRaw;
    const goal = Number(score.goal) || 0;
    const reached = goal > 0 && total >= goal;
    let p = doc.addPage(A4);
    let y = pageHeader(p, "Quadro de pontuação", [score.barema, score.period].filter(Boolean).join(" · "));
    const contPage = () => {
      p = doc.addPage(A4);
      text(p, "Quadro de pontuação", M, H - 50, { font: F.bold, size: 11, color: C.ink });
      text(p, "continuação", M + width("Quadro de pontuação", F.bold, 11) + 8, H - 50, { size: 9, color: C.faint });
      p.drawRectangle({ x: M, y: H - 60, width: 40, height: 2, color: hex(C.indigo) });
      y = H - 82;
    };
    const ensure = (h) => {
      if (y - h < FOOT_H + 24) contPage();
    };
    const heading = (title, sub) => {
      ensure(70);
      text(p, title, M, y, { font: F.bold, size: 13, color: C.ink });
      if (sub) text(p, ellipsize(sub, F.reg, 8.5, CW), M, y - 14, { size: 8.5, color: C.muted });
      y -= sub ? 30 : 20;
    };
    const right = (pg, s, xr, yy, o = {}) => text(pg, s, xr - width(s, o.font || F.reg, o.size || 9), yy, o);
    const check = (pg, x, yy, size, color) =>
      pg.drawSvgPath(`M 0 ${size * 0.55} L ${size * 0.38} ${size * 0.9} L ${size} ${size * 0.12}`, {
        x,
        y: yy + size,
        borderColor: hex(color),
        borderWidth: size * 0.22,
        borderLineCap: PDFLib.LineCapStyle.Round,
      });

    // ---------- cartão de destaque ----------
    const heroH = 128;
    gradient(p, M, y - heroH, CW, heroH, C.indigo, C.violet, 70);
    p.drawCircle({ x: M + CW - 40, y: y - 10, size: 90, color: hex(C.white), opacity: 0.06 });
    text(p, scoreRn ? "PONTUAÇÃO FINAL · TABELA 4 DA RN 114/2017/CUN" : "PONTUAÇÃO TOTAL (COM TETOS)", M + 24, y - 28, { font: F.bold, size: 8, color: C.white, opacity: 0.8 });
    const big = fmtPts(total);
    text(p, big, M + 24, y - 72, { font: F.bold, size: 42, color: C.white });
    text(p, "pts", M + 24 + width(big, F.bold, 42) + 6, y - 72, { font: F.semi, size: 15, color: C.white, opacity: 0.85 });
    const goalTxt = goal > 0 ? `Meta: ${fmtPts(goal)} pts · ${scorePct}% atingido` : "Sem meta definida no barema";
    text(p, goalTxt, M + 24, y - 94, { size: 10, color: C.white, opacity: 0.92 });
    let infoX = M + 24;
    if (reached) {
      const lbl = "META ATINGIDA";
      const pw = width(lbl, F.bold, 8) + 30;
      rrect(p, infoX, y - 103, pw, 17, 8.5, { color: hex(C.white) });
      check(p, infoX + 8, y - 116, 8, GOOD);
      text(p, lbl, infoX + 21, y - 115, { font: F.bold, size: 8, color: GOOD });
      infoX += pw + 10;
    } else if (goal > 0) {
      const lbl = `FALTAM ${fmtPts(goal - total)} PTS`;
      const pw = width(lbl, F.bold, 8) + 18;
      rrect(p, infoX, y - 103, pw, 17, 8.5, { color: hex(C.white), opacity: 0.22 });
      text(p, lbl, infoX + 9, y - 115, { font: F.bold, size: 8, color: C.white });
      infoX += pw + 10;
    }
    if (raw > total + 1e-9) text(p, `Bruto sem tetos: ${fmtPts(raw)} pts`, infoX, y - 115, { size: 8.5, color: C.white, opacity: 0.8 });

    // medidor circular da meta
    if (goal > 0) {
      const cx = M + CW - 78, cy = y - heroH / 2, r = 40, th = 10;
      p.drawCircle({ x: cx, y: cy, size: r, borderColor: hex(C.white), borderWidth: th, borderOpacity: 0.2 });
      const frac = Math.min(1, total / goal);
      if (frac >= 0.999) {
        p.drawCircle({ x: cx, y: cy, size: r, borderColor: hex(C.white), borderWidth: th });
      } else if (frac > 0) {
        // arco em polilinha a partir do topo, sentido horário (coordenadas SVG: y para baixo)
        const n = Math.max(8, Math.round(frac * 90));
        let d = `M 0 ${-r}`;
        for (let i = 1; i <= n; i++) {
          const a = (i / n) * frac * Math.PI * 2;
          d += ` L ${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
        }
        p.drawSvgPath(d, { x: cx, y: cy, borderColor: hex(C.white), borderWidth: th, borderLineCap: PDFLib.LineCapStyle.Round });
      }
      const pctTxt = `${scorePct}%`;
      text(p, pctTxt, cx - width(pctTxt, F.bold, 16) / 2, cy - 2, { font: F.bold, size: 16, color: C.white });
      text(p, "da meta", cx - width("da meta", F.reg, 7.5) / 2, cy - 13, { size: 7.5, color: C.white, opacity: 0.85 });
    }
    y -= heroH + 14;

    // ---------- indicadores ----------
    const nItens = score.groups.reduce((a, g) => a + g.qtd, 0);
    const nRules = score.groups.reduce((a, g) => a + g.rules.length, 0);
    const lost = Math.max(0, raw - total);
    const rnc = score.rn114;
    const tiles = scoreRn
      ? [
        ["Itens pontuados", String(nItens)],
        ["Ensino (Tabela 1)", `${fmtPts(rnc.ensino)} pts`],
        ["Pesquisa/Ext. (Tab. 2)", `${fmtPts(rnc.pesquisa)} pts`],
        [`Ensino ≥ ${fmtPts(rnc.ensinoMin)}`, rnc.ensinoOk ? "Atendido" : "Não atendido"],
      ]
      : [
        ["Itens pontuados", String(nItens)],
        ["Critérios ativos", String(nRules)],
        ["Grupos", String(score.groups.length)],
        ["Retido pelos tetos", `${fmtPts(lost)} pts`],
      ];
    const tw = (CW - 3 * 10) / 4, th2 = 50;
    tiles.forEach(([k, v], i) => {
      const x = M + i * (tw + 10);
      rrect(p, x, y, tw, th2, 10, { color: hex(C.white), borderColor: hex(C.line), borderWidth: 0.8 });
      text(p, k.toUpperCase(), x + 12, y - 16, { font: F.bold, size: 7, color: C.faint });
      text(p, ellipsize(v, F.bold, 15, tw - 24), x + 12, y - 38, { font: F.bold, size: 15, color: C.ink });
    });
    y -= th2 + 26;

    // ---------- barras: subtotal por grupo ----------
    heading(scoreRn ? "Pontuação por tabela" : "Pontuação por grupo", scoreRn ? "Pontos de cada tabela após a conversão pela Tabela 4 · participação no total" : "Subtotal de cada grupo já com os tetos aplicados · participação no total");
    const maxG = Math.max(...score.groups.map((g) => g.pts), 1e-9);
    const labW = 150, valW = 96;
    const bx = M + labW + 8, bw = CW - labW - valW - 16;
    for (const g of score.groups) {
      ensure(24);
      text(p, ellipsize(g.name, F.semi, 9.5, labW), M, y - 11, { font: F.semi, size: 9.5, color: C.ink });
      rrect(p, bx, y - 3, bw, 12, 6, { color: hex(C.soft) });
      const w = Math.max(g.pts > 0 ? 4 : 0, (g.pts / maxG) * bw);
      if (w > 0) rrect(p, bx, y - 3, w, 12, 6, { color: hex(g.color) });
      const share = total > 0 ? Math.round((g.pts / total) * 100) : 0;
      const val = `${fmtPts(g.pts)} pts`;
      right(p, `${share}%`, M + CW, y - 11, { size: 8.5, color: C.muted });
      right(p, val, M + CW - 34, y - 11, { font: F.bold, size: 9.5, color: C.ink });
      y -= 22;
    }
    y -= 14;

    // ---------- tabela por grupo e critério ----------
    heading(
      scoreRn ? "Detalhamento por tabela e atividade" : "Detalhamento por grupo e critério",
      scoreRn
        ? `Unidades = quantidade × FM (× horas quando a base é horária); u = unidades ÷ ${score.rn114.semesters} semestres → pontos pela Tabela 4 × ${score.rn114.semesters}/4`
        : "Quantidade × peso = bruto; o teto limita o que é considerado em cada critério"
    );
    const colR = { pts: M + CW - 8, teto: M + CW - 70, bruto: M + CW - 128, peso: M + CW - 184, qtd: M + CW - 232 };
    const labMax = colR.qtd - 40 - (M + 14);
    const tableHead = () => {
      rrect(p, M, y, CW, 20, 6, { color: hex(C.soft) });
      text(p, "CRITÉRIO", M + 14, y - 13.5, { font: F.bold, size: 7, color: C.muted });
      const heads = scoreRn
        ? [["qtd", "QTD"], ["peso", "FM"], ["bruto", "BASE"], ["teto", ""], ["pts", "UNIDADES"]]
        : [["qtd", "QTD"], ["peso", "PESO"], ["bruto", "BRUTO"], ["teto", "TETO"], ["pts", "PONTOS"]];
      for (const [k, l] of heads) if (l) right(p, l, colR[k], y - 13.5, { font: F.bold, size: 7, color: C.muted });
      y -= 26;
    };
    ensure(60);
    tableHead();
    for (const g of score.groups) {
      if (y - 48 < FOOT_H + 24) {
        contPage();
        tableHead();
      }
      rrect(p, M, y, CW, 22, 6, { color: hex(g.color), opacity: 0.12 });
      p.drawRectangle({ x: M, y: y - 22, width: 3, height: 22, color: hex(g.color) });
      text(p, ellipsize(g.name, F.bold, 10, labMax), M + 14, y - 14.5, { font: F.bold, size: 10, color: C.ink });
      right(p, String(g.qtd), colR.qtd, y - 14.5, { font: F.semi, size: 9, color: C.text });
      right(p, `Subtotal  ${fmtPts(g.pts)}`, colR.pts, y - 14.5, { font: F.bold, size: 10, color: C.ink });
      y -= 28;
      g.rules.forEach((r, ri) => {
        if (y - 18 < FOOT_H + 24) {
          contPage();
          tableHead();
        }
        // reduzido pelo teto (próprio ou dividido com o mesmo nº de item) ou pelo "vale só o maior"
        const capped = !scoreRn && r.pts < r.raw - 1e-9;
        const tag = g.pick === "max" ? "vale só o maior" : "teto atingido";
        const tagW = capped ? width(tag, F.semi, 6.8) + 10 : 0;
        const lab = ellipsize(r.label, F.reg, 9, labMax - (capped ? tagW + 6 : 0));
        text(p, lab, M + 14, y - 10, { size: 9, color: C.ink });
        if (capped) {
          const tx = M + 14 + width(lab, F.reg, 9) + 6;
          rrect(p, tx, y - 1, tagW, 12, 6, { color: hex(C.warnBg) });
          text(p, tag, tx + 5, y - 9.5, { font: F.semi, size: 6.8, color: C.warn });
        }
        right(p, String(r.qtd), colR.qtd, y - 10, { size: 9, color: C.text });
        right(p, scoreRn ? fmtNum(r.weight) : fmtPts(r.weight), colR.peso, y - 10, { size: 9, color: C.text });
        if (scoreRn) {
          right(p, { hora: "× horas", hora_semanal: "× h ÷ 18" }[r.base] || "item", colR.bruto, y - 10, { size: 8.5, color: C.muted });
        } else {
          right(p, fmtPts(r.raw), colR.bruto, y - 10, { size: 9, color: C.text });
          right(p, r.cap != null ? fmtPts(r.cap) : "—", colR.teto, y - 10, { size: 9, color: C.muted });
        }
        right(p, fmtPts(r.pts), colR.pts, y - 10, { font: F.bold, size: 9, color: C.ink });
        y -= 18;
        if (ri < g.rules.length - 1) p.drawLine({ start: { x: M + 14, y: y + 4 }, end: { x: M + CW, y: y + 4 }, thickness: 0.4, color: hex(C.line) });
      });
      if (!scoreRn && (g.groupCap != null || g.pick === "max")) {
        if (y - 24 < FOOT_H + 24) {
          contPage();
          tableHead();
        }
        rrect(p, M + 10, y + 2, CW - 10, 20, 6, { color: hex(g.color), opacity: 0.07 });
        const nota = [
          g.pick === "max" ? "Conta só o item de maior pontuação do grupo" : "",
          g.groupCap != null ? `Soma dos itens ${fmtPts(g.sum)} · teto do grupo ${fmtPts(g.groupCap)}` : "",
          g.allYears ? "títulos de qualquer ano" : "",
          g.before ? "atividades anteriores ao período" : "",
        ].filter(Boolean).join("  ·  ");
        text(p, ellipsize(nota, F.semi, 8.5, CW - 130), M + 18, y - 11, { font: F.semi, size: 8.5, color: C.text });
        right(p, `= ${fmtPts(g.pts)} pts`, colR.pts, y - 11, { font: F.bold, size: 9.5, color: C.ink });
        y -= 26;
      }
      if (scoreRn && g.conv) {
        if (y - 24 < FOOT_H + 24) {
          contPage();
          tableHead();
        }
        const c = g.conv;
        rrect(p, M + 10, y + 2, CW - 10, 20, 6, { color: hex(g.color), opacity: 0.07 });
        const conv = `t = ${fmtPts(c.t)} un.  ·  u = t ÷ ${c.sem} = ${fmtNum(c.u)}  ·  p(u) = ${c.pu} (Tabela 4)  ·  × ${c.sem}/4`;
        text(p, ellipsize(conv, F.semi, 8.5, CW - 130), M + 18, y - 11, { font: F.semi, size: 8.5, color: C.text });
        right(p, `= ${fmtPts(g.pts)} pts`, colR.pts, y - 11, { font: F.bold, size: 9.5, color: C.ink });
        y -= 26;
      }
      y -= 8;
    }
    ensure(50);
    rrect(p, M, y, CW, 28, 7, { color: hex(C.ink) });
    text(p, "TOTAL GERAL", M + 14, y - 18, { font: F.bold, size: 10, color: C.white });
    right(p, String(nItens), colR.qtd, y - 18, { font: F.semi, size: 9.5, color: C.white });
    if (!scoreRn) right(p, fmtPts(raw), colR.bruto, y - 18, { font: F.semi, size: 9.5, color: C.white });
    right(p, `${fmtPts(total)} pts`, colR.pts, y - 18, { font: F.bold, size: 11, color: C.white });
    y -= 40;
    if (goal > 0) {
      const saldo = total - goal;
      const s = `Meta do barema: ${fmtPts(goal)} pts · ${saldo >= 0 ? `excedente de ${fmtPts(saldo)} pts` : `faltam ${fmtPts(-saldo)} pts`} · ${scorePct}% da meta`;
      text(p, s, M, y, { font: F.semi, size: 9, color: reached ? GOOD : C.warn });
      y -= 16;
    }
    if (scoreRn) {
      const rc = score.rn114;
      const msg = `Ensino: ${fmtPts(rc.ensino)} pts · mínimo ${fmtPts(rc.ensinoMin)} pts ${String(rc.regime) === "20" ? "(regime de 20 h: a pontuação deve vir do ensino, art. 12 §3º)" : "(50% da pontuação mínima, art. 12 §2º)"} · ${rc.ensinoOk ? "atendido" : "não atendido"}`;
      for (const l of wrap(msg, F.semi, 9, CW)) {
        text(p, l, M, y, { font: F.semi, size: 9, color: rc.ensinoOk ? GOOD : C.warn });
        y -= 13;
      }
      const reg = { DE: "dedicação exclusiva", 40: "40 horas", 20: "20 horas" }[rc.regime] || rc.regime;
      text(p, `Regime: ${reg} · ${rc.semesters} semestres avaliados · itens por semestre contam 1 semestre por registro.`, M, y, { size: 8.5, color: C.muted });
      y -= 14;
    }
    if (score.onlyWithProof) {
      text(p, "Contados apenas os registros com comprovante anexado.", M, y, { size: 8.5, color: C.muted });
      y -= 14;
    }
    y -= 14;

    // ---------- memória de cálculo ----------
    heading("Memória de cálculo", "Cada item pontuado com o número no dossiê; clique na linha para abrir o comprovante");
    const items = score.items || [];
    for (const g of score.groups) {
      ensure(56);
      p.drawRectangle({ x: M, y: y - 14, width: 3, height: 16, color: hex(g.color) });
      text(p, g.name, M + 10, y - 11, { font: F.bold, size: 10.5, color: C.ink });
      right(p, scoreRn ? `${fmtPts(g.conv?.t)} un. → ${fmtPts(g.pts)} pts` : `${fmtPts(g.pts)} pts`, M + CW, y - 11, { font: F.bold, size: 10, color: C.ink });
      y -= 24;
      for (const r of g.rules) {
        ensure(36);
        const calc = scoreRn
          ? `${r.qtd} × FM ${fmtNum(r.weight)}${r.base && r.base !== "item" ? (r.base === "hora" ? " × horas" : " × h ÷ 18") : ""} = ${fmtPts(r.raw)} un.`
          : `${r.base === "ano" ? `${r.anos ?? 0} ano(s)` : r.qtd} × ${fmtPts(r.weight)} = ${fmtPts(r.raw)}${r.pts < r.raw - 1e-9 && r.cap != null ? ` → teto ${fmtPts(r.cap)}` : ""} → ${fmtPts(r.pts)} pts`;
        const cw = width(calc, F.semi, 8.5);
        text(p, ellipsize(r.label, F.semi, 9, CW - cw - 30), M + 10, y - 9, { font: F.semi, size: 9, color: C.text });
        text(p, calc, M + CW - cw, y - 9, { font: F.semi, size: 8.5, color: C.indigo });
        y -= 16;
        const its = items.filter((x) => x.ruleId === r.id).sort((a, b) => (b.ano || 0) - (a.ano || 0));
        for (const x of its) {
          ensure(14);
          const it = itemByKey.get(`${x.category}:${Number(x.id)}`);
          const num = it?.num || "—";
          const nw = Math.max(30, width(num, F.bold, 7) + 10);
          rrect(p, M + 18, y + 1, nw, 11, 5.5, { color: hex(g.color), opacity: 0.16 });
          text(p, num, M + 18 + (nw - width(num, F.bold, 7)) / 2, y - 7, { font: F.bold, size: 7, color: C.ink });
          const ptsS = `+${fmtPts(x.pts)}`;
          const yr = x.ano ? String(x.ano) : "";
          const tx = M + 18 + nw + 8;
          if (yr) text(p, yr, tx, y - 7.5, { size: 7.8, color: C.muted });
          const ttx = tx + (yr ? 28 : 0);
          text(p, ellipsize(it?.title || x.titulo || "", F.reg, 7.8, M + CW - 50 - ttx), ttx, y - 7.5, { size: 7.8, color: C.text });
          right(p, ptsS, M + CW, y - 7.5, { font: F.semi, size: 7.8, color: C.ink });
          if (it) scoreLinks.push({ page: p, rect: [M + 14, y - 11, M + CW, y + 2], it });
          y -= 13;
        }
        y -= 6;
      }
      y -= 6;
    }

    // ---------- declaração e assinatura ----------
    const decl = `Declaro, para os devidos fins, que as informações e os comprovantes reunidos neste dossiê são verdadeiros e correspondem às atividades realizadas no período ${score.period || cfg.periodLabel || ""}, totalizando ${fmtPts(total)} pontos segundo o barema "${score.barema}".`;
    const dl = wrap(decl, F.reg, 9.5, CW - 40);
    const boxH = 30 + dl.length * 14 + 86;
    y -= 10;
    ensure(boxH + 10);
    rrect(p, M, y, CW, boxH, 12, { color: hex(C.white), borderColor: hex(C.line), borderWidth: 0.8 });
    p.drawRectangle({ x: M, y: y - boxH + 12, width: 4, height: boxH - 24, color: hex(C.indigo) });
    text(p, "DECLARAÇÃO", M + 20, y - 20, { font: F.bold, size: 8, color: C.faint });
    let dy = y - 38;
    for (const l of dl) {
      text(p, l, M + 20, dy, { size: 9.5, color: C.text });
      dy -= 14;
    }
    const sy = y - boxH + 34;
    p.drawLine({ start: { x: M + 20, y: sy }, end: { x: M + 200, y: sy }, thickness: 0.7, color: hex(C.faint) });
    text(p, "Local e data", M + 20, sy - 12, { size: 8, color: C.muted });
    p.drawLine({ start: { x: M + CW - 240, y: sy }, end: { x: M + CW - 20, y: sy }, thickness: 0.7, color: hex(C.faint) });
    const nome = cfg.profile.nome || "Assinatura";
    text(p, ellipsize(nome, F.semi, 8.5, 220), M + CW - 130 - Math.min(220, width(nome, F.semi, 8.5)) / 2, sy - 12, { font: F.semi, size: 8.5, color: C.ink });
    y -= boxH + 14;
    ensure(30);
    for (const l of wrap("Pontuação calculada pelo Lattes Manager a partir de pesos e tetos configuráveis; ela não substitui a conferência pela comissão avaliadora.", F.reg, 7.5, CW)) {
      text(p, l, M, y, { size: 7.5, color: C.faint });
      y -= 10;
    }
  }

  // =====================================================================
  // 4. SEÇÕES: lista numerada + anexos
  // =====================================================================
  const failed = [];
  const refs = []; // marcações de página a desenhar no fim: { page, x, y, item }
  for (let si = 0; si < sections.length; si++) {
    if (si > 0 && si === scoreAt) await placeScore();
    const s = sections[si];
    const num = si + 1;
    s.startPage = doc.getPageCount() + 1;

    // ----- página de lista -----
    let p = doc.addPage(A4);
    const [W, H] = A4;
    const withFile = s.items.filter((i) => i.path).length;
    const withoutFile = s.items.filter((i) => !temComp(i)).length;
    const countSummary = withoutFile > 0 && !cfg.sample && !CV
      ? `${docs(s.items.length)} · ${withoutFile} sem comprovante`
      : docs(s.items.length);
    let y;
    if (T.section !== "band") y = drawSectionOpener(p, s, num, countSummary);
    else {
    gradient(p, 0, H - 150, W, 150, s.color, shade(s.color, 0.55), 60);
    p.drawCircle({ x: W - 70, y: H - 40, size: 110, color: hex(C.white), opacity: 0.08 });
    text(p, pad2(num), M, H - 92, { font: F.bold, size: 54, color: C.white, opacity: 0.9 });
    const nx = M + width(pad2(num), F.bold, 54) + 18;
    text(p, `SEÇÃO ${num}`, nx, H - 62, { font: F.semi, size: 9, color: C.white, opacity: 0.8 });
    text(p, ellipsize(s.name, F.bold, 24, W - nx - M - 90), nx, H - 90, { font: F.bold, size: 24, color: C.white });
    text(p, countSummary, nx, H - 110, { size: 10, color: C.white, opacity: 0.85 });

    // Emoji relativamente grande da classe no banner da seção (sem caixa ao redor)
    const secEmoji = getCategoryEmoji(s.key || s.name);
    const secEmImg = await embedEmoji(secEmoji, 128);
    if (secEmImg) {
      const emSize = 58;
      const emX = W - M - emSize - 12;
      const emY = H - 105;
      p.drawImage(secEmImg, { x: emX, y: emY, width: emSize, height: emSize });
    }
    y = H - 180;
    }
    const colX = M + 46;
    const statusW = CV ? 0 : 74;
    const colW = W - colX - M - statusW - 8;
    let lastTipo = null;
    s.items.forEach((it, ii) => {
      it.num = `${num}.${ii + 1}`;
      // cabeçalho da atividade (Artigos completos, Resumos…) quando a lista é por atividade
      const tipo = it.tipo || "Sem tipo";
      if (s.grouped && tipo !== lastTipo) {
        const n = s.tipos.find(([t]) => t === tipo)?.[1] || 0;
        if (y - 70 < FOOT_H + 24) {
          p = doc.addPage(A4);
          text(p, `${num}. ${s.name}`, M, H - 50, { font: F.bold, size: 11, color: C.ink });
          text(p, "continuação", M + width(`${num}. ${s.name}`, F.bold, 11) + 8, H - 50, { size: 9, color: C.faint });
          p.drawRectangle({ x: M, y: H - 60, width: 40, height: 2, color: hex(s.color) });
          y = H - 82;
        }
        if (lastTipo !== null) y -= 6;
        rrect(p, M, y + 4, W - 2 * M, 22, 6, { color: hex(s.color), opacity: 0.1 });
        p.drawRectangle({ x: M, y: y - 18, width: 3, height: 22, color: hex(s.color) });
        text(p, ellipsize(tipo, F.bold, 10.5, W - 2 * M - 120), M + 12, y - 11, { font: F.bold, size: 10.5, color: C.ink });
        const cnt = docs(n);
        text(p, cnt, W - M - 10 - width(cnt, F.semi, 8.5), y - 10.5, { font: F.semi, size: 8.5, color: C.muted });
        it.tipoPage = doc.getPageCount();
        y -= 32;
        lastTipo = tipo;
      }
      let titleLines = wrap(it.title || "(sem título)", F.semi, 10, colW);
      const maxT = CV ? 8 : 4;
      if (titleLines.length > maxT) titleLines = [...titleLines.slice(0, maxT - 1), ellipsize(titleLines.slice(maxT - 1).join(" "), F.semi, 10, colW)];
      const metaLines = wrap(it.meta, F.reg, 8.5, colW).slice(0, CV ? 10 : 2);
      const rowH = titleLines.length * 13 + metaLines.length * 11 + 14;
      if (y - rowH < FOOT_H + 24) {
        p = doc.addPage(A4);
        text(p, `${num}. ${s.name}`, M, H - 50, { font: F.bold, size: 11, color: C.ink });
        const cont = s.grouped ? `continuação · ${tipo}` : "continuação";
        text(p, ellipsize(cont, F.reg, 9, W - 2 * M - width(`${num}. ${s.name}`, F.bold, 11) - 8), M + width(`${num}. ${s.name}`, F.bold, 11) + 8, H - 50, { size: 9, color: C.faint });
        p.drawRectangle({ x: M, y: H - 60, width: 40, height: 2, color: hex(s.color) });
        y = H - 82;
      }
      // número
      const nw = Math.max(34, width(it.num, F.bold, 8.5) + 12);
      rrect(p, M, y + 2, nw, 16, 8, { color: hex(s.color), opacity: 0.14 });
      text(p, it.num, M + (nw - width(it.num, F.bold, 8.5)) / 2, y - 9.5, { font: F.bold, size: 8.5, color: C.ink });
      // título + meta
      let ty = y - 9;
      for (const l of titleLines) { text(p, l, colX, ty, { font: F.semi, size: 10, color: C.ink }); ty -= 13; }
      for (const l of metaLines) { text(p, l, colX, ty + 1, { size: 8.5, color: C.muted }); ty -= 11; }
      it.listPage = doc.getPageCount();
      refs.push({ page: p, x: W - M, y: y - 9.5, item: it, rowTop: y + 4, rowBottom: y - rowH + 6 });
      y -= rowH;
      const nextTipo = s.items[ii + 1] && (s.items[ii + 1].tipo || "Sem tipo");
      if (ii < s.items.length - 1 && !(s.grouped && nextTipo !== tipo)) p.drawLine({ start: { x: colX, y: y + 6 }, end: { x: W - M, y: y + 6 }, thickness: 0.5, color: hex(C.line) });
    });

    // ----- anexos -----
    const norm = (p) => String(p || "").trim().toLowerCase().replace(/\//g, "\\");
    const itemsByPath = new Map();
    for (const it of s.items) {
      const atts = it.attachments && it.attachments.length ? it.attachments : (it.path ? [{ path: it.path }] : []);
      for (const a of atts) {
        if (!a.path) continue;
        const k = norm(a.path);
        if (!itemsByPath.has(k)) itemsByPath.set(k, []);
        itemsByPath.get(k).push(it);
      }
    }
    const sectionAttached = new Map();

    for (const it of s.items) {
      const atts = it.attachments && it.attachments.length ? it.attachments : (it.path ? [{ path: it.path, file: it.file }] : []);
      if (!atts.length) continue;

      for (let attIdx = 0; attIdx < atts.length; attIdx++) {
        const att = atts[attIdx];
        if (!att.path) continue;
        const k = norm(att.path);
        const sharedItems = itemsByPath.get(k) || [it];

        const attLabel = atts.length > 1
          ? (att.description || `Doc ${attIdx + 1}/${atts.length}`)
          : "";

        // Se este mesmo comprovante já foi incorporado nesta seção, não duplica as páginas no relatório
        if (sectionAttached.has(k)) {
          const prev = sectionAttached.get(k);
          if (!it.page) {
            it.page = prev.startPage;
            it.sharedWith = prev.firstItem;
          }
          it.pages = it.pages || [];
          it.pages.push(prev.startPage);
          continue;
        }

        const startPage = doc.getPageCount() + 1;
        if (!it.page) it.page = startPage;
        it.pages = it.pages || [];
        it.pages.push(startPage);

        sectionAttached.set(k, { startPage, firstItem: it, count: sharedItems.length });
        progress(`${it.num} · ${it.title || ""}${attLabel ? ` (${attLabel})` : ""}`);

        try {
          const bytes = await api.readFileBytes(att.path);
          const ext = att.path.split(".").pop().toLowerCase();
          if (ext === "pdf") {
            const src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
            if (src.isEncrypted) throw new Error("PDF protegido por senha/criptografia");
            const srcPages = src.getPages();
            for (const sp of srcPages) {
              for (const key of ["Annots", "B", "PieceInfo", "Thumb", "StructParents", "Metadata"]) sp.node.delete(PDFLib.PDFName.of(key));
            }
            const total = srcPages.length;
            const use = cfg.firstPageOnly ? srcPages.slice(0, 1) : srcPages;
            let embedded = null;
            try {
              embedded = await doc.embedPages(use);
            } catch (e) {
              console.warn(`embedPages em lote falhou para ${att.path}, tentando página a página:`, e);
              try {
                embedded = [];
                for (const sp of use) embedded.push(await doc.embedPage(sp));
              } catch (e2) {
                console.warn(`embedPage falhou para ${att.path}, usando copyPages:`, e2);
                embedded = null;
              }
            }
            if (embedded) {
              embedded.forEach((ep, idx) => addAttachmentPage(ep, use[idx].getRotation().angle, it, s, idx + 1, total, false, sharedItems, attLabel));
            } else {
              const copied = await doc.copyPages(src, cfg.firstPageOnly ? [0] : src.getPageIndices());
              copied.forEach((cp, idx) => {
                doc.addPage(cp);
                stamp(cp, it, s, idx + 1, total, sharedItems, attLabel);
              });
            }
          } else if (["png", "jpg", "jpeg"].includes(ext)) {
            const img = cfg.compress
              ? await doc.embedJpg(await compressImageBytes(bytes))
              : ext === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
            addAttachmentPage(img, 0, it, s, 1, 1, true, sharedItems, attLabel);
          } else {
            throw new Error(`formato .${ext} não suportado`);
          }
        } catch (err) {
          const msg = String(err?.message || err);
          failed.push(`${it.num} — ${att.path}: ${msg}`);
          if (/não encontrado/i.test(msg)) {
            it.absent = true;
            continue;
          }
          it.missing = true;
          const p2 = doc.addPage(A4);
          stamp(p2, it, s, 1, 1, sharedItems, attLabel);
          rrect(p2, M, A4[1] / 2 + 60, A4[0] - 2 * M, 120, 16, { color: hex(C.warnBg) });
          text(p2, "Comprovante não pôde ser incorporado", M + 24, A4[1] / 2 + 20, { font: F.bold, size: 14, color: C.warn });
          text(p2, ellipsize(att.path, F.reg, 9, A4[0] - 2 * M - 48), M + 24, A4[1] / 2 - 2, { size: 9, color: C.text });
          text(p2, ellipsize(String(err.message || err), F.reg, 9, A4[0] - 2 * M - 48), M + 24, A4[1] / 2 - 18, { size: 9, color: C.muted });
        }
      }
      done++;
      await tick();
    }
  }

  if (scoreAt > 0 && scoreAt >= sections.length) await placeScore();

  // =====================================================================
  // 4b. QR CODES dos itens com link (opcional, no fim do documento)
  // =====================================================================
  let qrStart = null;
  if (qrSections.length) {
    progress("Gerando QR codes…");
    qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
    const [W, H] = A4;
    const cols = Math.max(2, Math.min(6, Number(cfg.qrCols) || 4));
    const gap = cols >= 5 ? 10 : 14;
    const cardW = (W - 2 * M - gap * (cols - 1)) / cols;
    const pad = cols >= 5 ? 8 : 11;
    const qrSize = cardW - 2 * pad;
    const tSize = cols >= 5 ? 6.8 : cols === 4 ? 7.4 : 8.2;
    const lineH = tSize + 2.4;
    const cardH = pad + qrSize + 6 + 15 + 3 * lineH + 4 + 9 + pad;
    const nLinks = qrSections.reduce((a, s) => a + s.links.length, 0);

    const contHeader = (sec) => {
      p = doc.addPage(A4);
      text(p, `QR codes · ${sec.num}. ${sec.name}`, M, H - 50, { font: F.bold, size: 11, color: C.ink });
      text(p, "continuação", M + width(`QR codes · ${sec.num}. ${sec.name}`, F.bold, 11) + 8, H - 50, { size: 9, color: C.faint });
      p.drawRectangle({ x: M, y: H - 60, width: 40, height: 2, color: hex(sec.color) });
      y = H - 80;
    };

    let p = doc.addPage(A4);
    qrStart = doc.getPageCount();
    let y = pageHeader(p, "QR codes dos links", `${plural(nLinks, "item com link", "itens com link")} · aponte a câmera do celular ou clique no cartão para abrir`);

    for (const sec of qrSections) {
      // cabeçalho da seção só se couber junto com a primeira linha de cartões
      if (y - 40 - cardH < FOOT_H + 16) {
        p = doc.addPage(A4);
        y = H - 60;
      }
      sec.qrPage = doc.getPageCount();
      rrect(p, M, y + 4, W - 2 * M, 24, 6, { color: hex(sec.color), opacity: 0.1 });
      p.drawRectangle({ x: M, y: y - 20, width: 3, height: 24, color: hex(sec.color) });
      const head = `${sec.num}. ${sec.name}`;
      text(p, ellipsize(head, F.bold, 11, W - 2 * M - 120), M + 12, y - 12, { font: F.bold, size: 11, color: C.ink });
      addLink(p, [M, y - 20, M + 12 + width(head, F.bold, 11), y + 4], sec.startPage);
      const cnt = plural(sec.links.length, "link", "links");
      text(p, cnt, W - M - 10 - width(cnt, F.semi, 8.5), y - 11.5, { font: F.semi, size: 8.5, color: C.muted });
      y -= 38;
      sec.links.forEach((it, i) => {
        const col = i % cols;
        if (col === 0 && i > 0) {
          y -= cardH + gap;
          if (y - cardH < FOOT_H + 16) contHeader(sec);
        }
        qrCard(p, M + col * (cardW + gap), y, it, sec);
      });
      y -= cardH + 30;
      await tick();
    }

    function qrCard(pg, x, top, it, sec) {
      rrect(pg, x, top, cardW, cardH, 10, { color: hex(C.white), borderColor: hex(C.line), borderWidth: 0.8 });
      drawQr(pg, it.url, x + pad, top - pad, qrSize);
      // número do item (cor da seção) e ano
      let ty = top - pad - qrSize - 6;
      const nw = width(it.num, F.bold, 7.5) + 12;
      rrect(pg, x + pad, ty, nw, 13, 6.5, { color: hex(sec.color), opacity: 0.16 });
      text(pg, it.num, x + pad + 6, ty - 9.4, { font: F.bold, size: 7.5, color: C.ink });
      if (it.ano) text(pg, String(it.ano), x + pad + nw + 6, ty - 9.4, { size: 7.5, color: C.muted });
      ty -= 15 + tSize;
      const tw = cardW - 2 * pad;
      let lines = wrap(it.title || "(sem título)", F.semi, tSize, tw);
      if (lines.length > 3) lines = [...lines.slice(0, 2), ellipsize(lines.slice(2).join(" "), F.semi, tSize, tw)];
      for (const l of lines) {
        text(pg, l, x + pad, ty, { font: F.semi, size: tSize, color: C.ink });
        ty -= lineH;
      }
      text(pg, ellipsize(shortUrl(it.url), F.reg, 6.3, tw), x + pad, top - cardH + pad, { size: 6.3, color: C.indigo });
      addUri(pg, [x, top - cardH, x + cardW, top], it.url);
    }

    /** QR em vetor: cada sequência de módulos escuros de uma linha vira um retângulo. */
    function drawQr(pg, url, x, top, size) {
      let q;
      try {
        q = qrcode(0, "M");
        q.addData(url, "Byte");
        q.make();
      } catch {
        return;
      }
      const n = q.getModuleCount();
      const cell = size / (n + 4); // 2 módulos de margem branca em cada lado
      let d = "";
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n;) {
          if (!q.isDark(r, c)) {
            c++;
            continue;
          }
          let e = c;
          while (e < n && q.isDark(r, e)) e++;
          // leve sobreposição entre linhas evita frestas claras em alguns leitores de PDF
          d += `M${c} ${r}H${e}V${r + 1.04}H${c}Z`;
          c = e;
        }
      }
      pg.drawSvgPath(d, { x: x + 2 * cell, y: top - 2 * cell, scale: cell, color: hex(C.ink) });
    }
  }

  function addAttachmentPage(embedded, rotation, it, s, k, n, isImage = false, sharedItems = [], attLabel = "") {
    const w0 = embedded.width, h0 = embedded.height;
    const rot = ((rotation % 360) + 360) % 360;
    const dw0 = rot % 180 ? h0 : w0, dh0 = rot % 180 ? w0 : h0;
    const size = dw0 > dh0 ? [A4[1], A4[0]] : A4;
    const p = doc.addPage(size);
    const box = { x: 16, y: FOOT_H, w: size[0] - 32, h: size[1] - FOOT_H - STAMP_H - 6 };
    const sc = Math.min(box.w / dw0, box.h / dh0);
    const dw = dw0 * sc, dh = dh0 * sc;
    const ox = box.x + (box.w - dw) / 2, oy = box.y + (box.h - dh) / 2;
    // sombra/borda sutil
    p.drawRectangle({ x: ox, y: oy, width: dw, height: dh, borderColor: hex(C.line), borderWidth: 0.6 });
    if (isImage) {
      p.drawImage(embedded, { x: ox, y: oy, width: dw, height: dh });
    } else {
      const pos = { 0: [ox, oy], 90: [ox, oy + dh], 180: [ox + dw, oy + dh], 270: [ox + dw, oy] }[rot] || [ox, oy];
      p.drawPage(embedded, { x: pos[0], y: pos[1], xScale: sc, yScale: sc, rotate: degrees(-rot) });
    }
    stamp(p, it, s, k, n, sharedItems, attLabel);
  }

  function stamp(p, it, s, k, n, sharedItems = [], attLabel = "") {
    const { width: W, height: H } = p.getSize();
    p.drawRectangle({ x: 0, y: H - STAMP_H, width: W, height: STAMP_H, color: hex(C.soft) });
    p.drawRectangle({ x: 0, y: H - STAMP_H, width: 4, height: STAMP_H, color: hex(s.color) });

    const shared = sharedItems && sharedItems.length > 1 ? sharedItems : [it];
    let tag;
    if (shared.length > 1) {
      const nums = shared.map((x) => x.num);
      tag = nums.length <= 4 ? `Itens ${nums.join(", ")}` : `Itens ${nums[0]}–${nums[nums.length - 1]} (${nums.length} itens)`;
    } else {
      tag = `Item ${it.num}`;
      if (it.pts != null) tag += ` · ${fmtPts(it.pts)} ${itemUnit}`;
    }
    if (attLabel) {
      tag += ` · ${attLabel}`;
    }

    const tw = width(tag, F.bold, 8.5) + 14;
    rrect(p, 14, H - 7, tw, 16, 8, { color: hex(s.color) });
    text(p, tag, 21, H - 18.5, { font: F.bold, size: 8.5, color: C.white });
    addLink(p, [14, H - 23, 14 + tw, H - 7], it.listPage);
    const pg = n > 1 ? (cfg.firstPageOnly ? `  ·  1ª pág. de ${n}` : `  ·  pág. ${k}/${n}`) : "";
    const head = [s.name, shared.length > 1 ? `${shared.length} registros vinculados` : it.tipo, it.ano].filter(Boolean).join(" · ");
    const right = `${head}${pg}`;
    const rw = width(right, F.reg, 8);
    text(p, right, W - 16 - rw, H - 18.5, { size: 8, color: C.muted });
    const dispTitle = shared.length > 1
      ? `${it.title || ""}${shared.length > 1 ? ` (+${shared.length - 1} outros registros)` : ""}`
      : (it.title || "");
    text(p, ellipsize(dispTitle, F.semi, 8.5, W - 16 - rw - (14 + tw + 10) - 12), 14 + tw + 10, H - 18.5, { font: F.semi, size: 8.5, color: C.ink });
  }

  function pageHeader(p, title, sub) {
    if (T.header !== "moderno") return themedHeader(p, title, sub);
    const [W, H] = A4;
    text(p, title, M, H - 76, { font: F.bold, size: 22, color: C.ink });
    if (sub) text(p, sub, M, H - 94, { size: 10, color: C.muted });
    gradient(p, M, H - 108, 80, 3, C.indigo, C.cyan, 20);
    return H - 136;
  }

  // =====================================================================
  // DESIGNS: capa, abertura de seção, cabeçalho e sumário de cada tema (themes.js)
  // =====================================================================
  function coverData() {
    const totalWithoutFile = totalSemComp;
    const contentLabel = totalWithoutFile > 0 && !cfg.sample && !CV
      ? `${docs(totalItems)} · ${totalWithoutFile} sem comprovante`
      : docs(totalItems);
    const rows = [
      ...(cfg.profile.rows || []),
      ...(score
        ? [
          ["Barema", score.barema],
          ["Pontuação", `${fmtPts(score.totalCapped)} pts${scorePct != null ? ` · meta ${fmtPts(score.goal)} pts (${scorePct}%)` : ""}`],
        ]
        : []),
      ["Período", cfg.periodLabel],
      ["Conteúdo", contentLabel],
    ].filter((r) => r[1]);
    const isPreview = /pré-visualização|preview/i.test(cfg.subtitle || "");
    return { rows, contentLabel, subtitle: isPreview ? "" : cfg.subtitle || "", title: cfg.title || "Comprovantes do Currículo Lattes", nome: cfg.profile.nome || "" };
  }

  async function drawThemedCover() {
    const p = doc.addPage(A4);
    const d = coverData();
    if (T.cover === "clean") coverClean(p, d);
    else if (T.cover === "academico") coverAcademico(p, d);
    else if (T.cover === "executivo") coverExecutivo(p, d);
    else if (T.cover === "editorial") coverEditorial(p, d);
    else coverOficio(p, d);
  }

  // ----- Clean: branco, leve, um acento -----
  function coverClean(p, d) {
    const [W, H] = A4;
    if (logo) {
      const s = logo.scaleToFit(20, 20);
      p.drawImage(logo, { x: M, y: H - 60, width: s.width, height: s.height });
    }
    tracked(p, "LATTES MANAGER", M + 28, H - 54, { font: F.semi, size: 7.5, color: C.muted }, 2);
    const em = `Emitido em ${today}`;
    text(p, em, W - M - width(em, F.reg, 8.5), H - 54, { size: 8.5, color: C.faint });
    hline(p, M, W - M, H - 74, 0.5);

    let textW = W - 2 * M;
    if (photo) {
      const PW = 100, PH = PW / PHOTO_ASPECT;
      p.drawImage(photo, { x: W - M - PW, y: H - 118 - PH, width: PW, height: PH });
      textW -= PW + 34;
    }
    let y = H - 150;
    tracked(p, CV ? "CURRICULUM VITAE" : "DOSSIÊ DE COMPROVANTES", M, y, { font: F.semi, size: 7.5, color: C.indigo }, 2.2);
    y -= 44;
    for (const l of wrap(d.title, F.light, 34, textW).slice(0, 4)) {
      text(p, l, M, y, { font: F.light, size: 34, color: C.ink });
      y -= 40;
    }
    p.drawRectangle({ x: M, y: y + 6, width: 34, height: 2.4, color: hex(C.indigo) });
    y -= 26;
    for (const l of wrap(d.nome, F.semi, 16, textW).slice(0, 2)) {
      text(p, l, M, y, { font: F.semi, size: 16, color: C.ink });
      y -= 21;
    }
    for (const l of wrap(d.subtitle, F.reg, 9.5, textW).slice(0, 2)) {
      text(p, l, M, y, { size: 9.5, color: C.muted });
      y -= 13;
    }

    // dados em duas colunas, sem caixa
    const colW = (W - 2 * M - 34) / 2;
    let ry = Math.min(y - 64, 470);
    d.rows.forEach(([k, v], i) => {
      const col = i % 2;
      if (col === 0 && i > 0) ry -= 40;
      if (ry < FOOT_H + 120) return;
      const x = M + col * (colW + 34);
      hline(p, x, x + colW, ry + 15, 0.5);
      tracked(p, k.toUpperCase(), x, ry + 3, { font: F.semi, size: 6.6, color: C.faint }, 1.2);
      text(p, ellipsize(v, F.reg, 10, colW), x, ry - 11, { size: 10, color: C.ink });
    });

    // seções incluídas: lista numerada em duas colunas
    let sy = ry - 54;
    if (sy > FOOT_H + 60) {
      tracked(p, "SEÇÕES", M, sy + 18, { font: F.semi, size: 6.6, color: C.faint }, 1.2);
      sections.forEach((s, i) => {
        const col = i % 2;
        if (col === 0 && i > 0) sy -= 18;
        if (sy < FOOT_H + 30) return;
        const x = M + col * (colW + 34);
        const n = T.num(i + 1);
        text(p, n, x, sy, { font: F.semi, size: 9, color: C.indigo });
        const nm = ellipsize(s.name, F.reg, 9.5, colW - 60);
        text(p, nm, x + 22, sy, { size: 9.5, color: C.ink });
        const c = String(s.items.length);
        text(p, c, x + colW - width(c, F.reg, 9), sy, { size: 9, color: C.muted });
        chipLinks.push({ page: p, rect: [x, sy - 4, x + colW, sy + 11], s });
      });
    }
  }

  // ----- Acadêmico: capa de tese, centralizada, com moldura e filetes -----
  function coverAcademico(p, d) {
    const [W, H] = A4;
    p.drawRectangle({ x: 34, y: 42, width: W - 68, height: H - 76, borderColor: hex(C.ink), borderWidth: 1.2 });
    p.drawRectangle({ x: 39, y: 47, width: W - 78, height: H - 86, borderColor: hex(C.ink), borderWidth: 0.4 });

    const inst = findRow(d.rows, /institui/i)?.[1];
    const unid = findRow(d.rows, /centro|unidade/i)?.[1];
    const dept = findRow(d.rows, /departamento/i)?.[1];
    const used = new Set(["Instituição", "Centro / unidade", "Departamento"]);
    let y = H - 92;
    for (const l of wrap((inst || "Currículo Lattes").toUpperCase(), F.bold, 11.5, W - 160).slice(0, 2)) {
      centered(p, l, y, { font: F.bold, size: 11.5, color: C.ink });
      y -= 15;
    }
    for (const t of [unid, dept].filter(Boolean)) {
      centered(p, ellipsize(t, F.reg, 10, W - 160), y, { size: 10, color: C.text });
      y -= 14;
    }
    y -= 8;
    doubleRule(p, W / 2 - 110, W / 2 + 110, y);
    y -= 44;

    if (photo) {
      const PW = 80, PH = PW / PHOTO_ASPECT;
      p.drawRectangle({ x: W / 2 - PW / 2 - 4, y: y - PH - 4, width: PW + 8, height: PH + 8, borderColor: hex(C.ink), borderWidth: 0.6 });
      p.drawImage(photo, { x: W / 2 - PW / 2, y: y - PH, width: PW, height: PH });
      y -= PH + 34;
    } else y -= 30;

    if (d.nome) {
      for (const l of wrap(d.nome.toUpperCase(), F.semi, 13, W - 160).slice(0, 2)) {
        centeredTracked(p, l, y, { font: F.semi, size: 13, color: C.ink }, 1.2);
        y -= 18;
      }
    }
    y = Math.min(y - 40, H / 2 + 10);
    for (const l of wrap(d.title, F.bold, 24, W - 170).slice(0, 4)) {
      centered(p, l, y, { font: F.bold, size: 24, color: C.ink });
      y -= 30;
    }
    y -= 2;
    diamond(p, W / 2, y + 4, 3.2, C.indigo);
    hline(p, W / 2 - 60, W / 2 - 10, y + 4, 0.5, C.ink);
    hline(p, W / 2 + 10, W / 2 + 60, y + 4, 0.5, C.ink);
    y -= 20;
    for (const l of wrap(d.subtitle, F.italic, 11, W - 190).slice(0, 3)) {
      centered(p, l, y, { font: F.italic, size: 11, color: C.muted });
      y -= 15;
    }

    // demais dados, centralizados ("Rótulo: valor")
    const rest = d.rows.filter(([k]) => !used.has(k));
    let ry = Math.min(y - 30, 250);
    for (const [k, v] of rest) {
      if (ry < 150) break;
      const s = `${k}: `;
      const vv = ellipsize(v, F.reg, 9.5, W - 200 - width(s, F.semi, 9.5));
      const tw = width(s, F.semi, 9.5) + width(vv, F.reg, 9.5);
      text(p, s, W / 2 - tw / 2, ry, { font: F.semi, size: 9.5, color: C.muted });
      text(p, vv, W / 2 - tw / 2 + width(s, F.semi, 9.5), ry, { size: 9.5, color: C.text });
      ry -= 14;
    }
    centered(p, String(now.getFullYear()), 104, { font: F.bold, size: 13, color: C.ink });
    centered(p, `Emitido em ${today}`, 88, { font: F.italic, size: 9, color: C.muted });
  }

  // ----- Executivo: capa azul-marinho com dourado -----
  function coverExecutivo(p, d) {
    const [W, H] = A4;
    const navy = C.navy || "#0b1730", gold = C.gold || "#c9a227";
    p.drawRectangle({ x: 0, y: 0, width: W, height: H, color: hex(navy) });
    for (let i = 0; i < 16; i++) {
      p.drawLine({ start: { x: W - 230 + i * 15, y: H }, end: { x: W, y: H - 230 + i * 15 }, thickness: 0.5, color: hex(gold), opacity: 0.16 });
    }
    if (logo) {
      const s = logo.scaleToFit(24, 24);
      p.drawImage(logo, { x: M, y: H - 66, width: s.width, height: s.height });
    }
    tracked(p, "LATTES MANAGER", M + 32, H - 58, { font: F.bold, size: 8, color: gold }, 2.4);
    let textW = W - 2 * M;
    if (photo) {
      const PW = 112, PH = PW / PHOTO_ASPECT, fx = W - M - PW, fTop = H - 120;
      p.drawRectangle({ x: fx - 5, y: fTop - PH - 5, width: PW + 10, height: PH + 10, borderColor: hex(gold), borderWidth: 0.9 });
      p.drawImage(photo, { x: fx, y: fTop - PH, width: PW, height: PH });
      textW -= PW + 34;
    }
    p.drawRectangle({ x: M - 26, y: H - 330, width: 4, height: 190, color: hex(gold) });
    let y = H - 150;
    tracked(p, CV ? "CURRICULUM VITAE" : "DOSSIÊ DE COMPROVANTES", M, y, { font: F.semi, size: 8, color: gold }, 2.2);
    y -= 42;
    for (const l of wrap(d.title, F.display, 30, textW).slice(0, 4)) {
      text(p, l, M, y, { font: F.display, size: 30, color: C.white });
      y -= 36;
    }
    p.drawRectangle({ x: M, y: y + 10, width: 48, height: 2, color: hex(gold) });
    y -= 22;
    for (const l of wrap(d.nome, F.semi, 17, textW).slice(0, 2)) {
      text(p, l, M, y, { font: F.semi, size: 17, color: C.white });
      y -= 22;
    }
    for (const l of wrap(d.subtitle, F.reg, 9.5, textW).slice(0, 2)) {
      text(p, l, M, y, { size: 9.5, color: C.white, opacity: 0.65 });
      y -= 13;
    }
    text(p, `Emitido em ${today}`, M, y - 8, { font: F.italic, size: 9.5, color: gold });

    // painel inferior com os dados
    const colW = (W - 2 * M - 56) / 2;
    const nLines = Math.ceil(d.rows.length / 2);
    const panelH = 34 + nLines * 34;
    const panelTop = FOOT_H + 24 + panelH;
    p.drawRectangle({ x: M - 12, y: FOOT_H + 24, width: W - 2 * M + 24, height: panelH, color: hex(C.violet) });
    p.drawRectangle({ x: M - 12, y: panelTop - 2, width: W - 2 * M + 24, height: 2, color: hex(gold) });
    d.rows.forEach(([k, v], i) => {
      const col = i % 2, line = Math.floor(i / 2);
      const x = M + 10 + col * (colW + 36), ry = panelTop - 26 - line * 34;
      tracked(p, k.toUpperCase(), x, ry, { font: F.semi, size: 6.6, color: gold }, 1.2);
      text(p, ellipsize(v, F.reg, 10, colW), x, ry - 14, { size: 10, color: C.white });
    });
    // seções (contorno dourado), acima do painel
    let cx = M, cy = panelTop + 24;
    const chips = [];
    for (const s of sections) {
      const label = `${s.name}  ${s.items.length}`;
      const w = width(label, F.semi, 8.5) + 20;
      if (cx + w > W - M) { cx = M; cy += 24; }
      chips.push({ s, label, x: cx, w, row: cy });
      cx += w + 8;
    }
    const maxRow = chips.length ? chips[chips.length - 1].row : cy;
    for (const c of chips) {
      const yy = panelTop + 24 + (maxRow - c.row); // primeira linha no alto
      if (yy > y - 30) continue;
      rrect(p, c.x, yy + 14, c.w, 19, 9.5, { borderColor: hex(gold), borderWidth: 0.7, borderOpacity: 0.8 });
      text(p, c.label, c.x + 10, yy, { font: F.semi, size: 8.5, color: C.white });
      chipLinks.push({ page: p, rect: [c.x, yy - 5, c.x + c.w, yy + 14], s: c.s });
    }
  }

  // ----- Editorial: tipografia enorme, preto e coral -----
  function coverEditorial(p, d) {
    const [W, H] = A4;
    const coral = C.coral || C.indigo;
    p.drawRectangle({ x: 0, y: H - 9, width: W, height: 9, color: hex(coral) });
    tracked(p, "LATTES MANAGER", M, H - 42, { font: F.display, size: 10, color: C.ink }, 2.6);
    const ed = `${CV ? "CURRÍCULO" : "DOSSIÊ"} · ${today}`;
    tracked(p, ed, W - M - trackedW(ed, F.semi, 8, 1.4), H - 42, { font: F.semi, size: 8, color: C.muted }, 1.4);
    hline(p, M, W - M, H - 54, 2, C.ink);

    let y = H - 108;
    for (const l of wrap(d.title.toUpperCase(), F.display, 42, W - 2 * M).slice(0, 3)) {
      text(p, l, M, y, { font: F.display, size: 42, color: C.ink });
      y -= 44;
    }
    p.drawRectangle({ x: M, y: y + 18, width: 70, height: 8, color: hex(coral) });
    y -= 22;
    for (const l of wrap(d.nome, F.italic, 24, W - 2 * M).slice(0, 2)) {
      text(p, l, M, y, { font: F.italic, size: 24, color: C.ink });
      y -= 28;
    }

    // coluna da direita: foto P&B com bloco coral deslocado (ou o total de documentos)
    const colTop = y - 22;
    const rightW = 176;
    const leftW = W - 2 * M - rightW - 28;
    if (photo) {
      const PW = rightW, PH = Math.min(PW / PHOTO_ASPECT, colTop - FOOT_H - 150);
      const px = W - M - PW;
      p.drawRectangle({ x: px + 10, y: colTop - PH - 10, width: PW, height: PH, color: hex(coral) });
      p.drawImage(photo, { x: px, y: colTop - PH, width: PW, height: PH });
    } else {
      const n = String(totalItems);
      text(p, n, W - M - width(n, F.display, 96), colTop - 84, { font: F.display, size: 96, color: coral });
      const lab = "DOCUMENTOS";
      tracked(p, lab, W - M - trackedW(lab, F.bold, 9, 2), colTop - 104, { font: F.bold, size: 9, color: C.ink }, 2);
    }
    // coluna da esquerda: dados
    let ry = colTop - 4;
    for (const [k, v] of d.rows) {
      if (ry < FOOT_H + 130) break;
      tracked(p, k.toUpperCase(), M, ry, { font: F.bold, size: 6.8, color: coral }, 1.4);
      const lines = wrap(v, F.reg, 10, leftW).slice(0, 2);
      lines.forEach((l, i) => text(p, l, M, ry - 13 - i * 12, { size: 10, color: C.ink }));
      ry -= 20 + lines.length * 12;
      hline(p, M, M + leftW, ry + 8, 0.5);
    }
    // seções no rodapé da capa, em três colunas
    const baseY = FOOT_H + 92;
    hline(p, M, W - M, baseY + 22, 2, C.ink);
    const cw = (W - 2 * M - 24) / 3;
    sections.slice(0, 6).forEach((s, i) => {
      const x = M + (i % 3) * (cw + 12), yy = baseY - Math.floor(i / 3) * 34;
      text(p, T.num(i + 1), x, yy - 6, { font: F.display, size: 20, color: s.color });
      text(p, ellipsize(s.name, F.bold, 9, cw - 40), x + 34, yy, { font: F.bold, size: 9, color: C.ink });
      text(p, docs(s.items.length), x + 34, yy - 12, { size: 8, color: C.muted });
      chipLinks.push({ page: p, rect: [x, yy - 16, x + cw, yy + 14], s });
    });
  }

  // ----- Ofício: documento oficial em preto e branco, com tabelas -----
  function coverOficio(p, d) {
    const [W, H] = A4;
    const CW = W - 2 * M;
    const box = (x, yTop, w, h, fill) => p.drawRectangle({ x, y: yTop - h, width: w, height: h, borderColor: hex(C.ink), borderWidth: 0.8, ...(fill ? { color: hex(fill) } : {}) });
    // cabeçalho
    const top = H - 46, hh = 60;
    box(M, top, CW, hh);
    if (logo) {
      const s = logo.scaleToFit(38, 38);
      p.drawImage(logo, { x: M + 11, y: top - hh / 2 - s.height / 2, width: s.width, height: s.height });
    }
    p.drawLine({ start: { x: M + 60, y: top }, end: { x: M + 60, y: top - hh }, thickness: 0.8, color: hex(C.ink) });
    text(p, "LATTES MANAGER", M + 72, top - 24, { font: F.bold, size: 12, color: C.ink });
    text(p, "Sistema de gestão e comprovação do Currículo Lattes", M + 72, top - 39, { size: 8.5, color: C.muted });
    const em = `Emitido em ${today}`;
    text(p, em, M + CW - 10 - width(em, F.reg, 8.5), top - 24, { size: 8.5, color: C.ink });
    const pg = "Documento gerado eletronicamente";
    text(p, pg, M + CW - 10 - width(pg, F.reg, 7.5), top - 39, { size: 7.5, color: C.muted });

    let y = top - hh - 42;
    for (const l of wrap(d.title.toUpperCase(), F.bold, 15, CW - 40).slice(0, 3)) {
      centered(p, l, y, { font: F.bold, size: 15, color: C.ink });
      y -= 19;
    }
    for (const l of wrap(d.subtitle, F.reg, 9, CW - 60).slice(0, 2)) {
      centered(p, l, y, { size: 9, color: C.muted });
      y -= 12;
    }
    y -= 18;

    // quadro 1: identificação
    const head = (label) => {
      box(M, y, CW, 18, C.soft);
      text(p, label, M + 8, y - 12.5, { font: F.bold, size: 8.5, color: C.ink });
      y -= 18;
    };
    head("1. IDENTIFICAÇÃO");
    const rows = [["Nome", d.nome], ...d.rows].filter((r) => r[1]);
    const rowH = 19, labW = 128;
    const photoW = photo ? 92 : 0;
    const valW = CW - labW - photoW;
    const maxRows = Math.max(1, Math.floor((y - 330) / rowH));
    const shown = rows.slice(0, maxRows);
    const tableTop = y;
    for (const [k, v] of shown) {
      box(M, y, labW, rowH, C.soft);
      box(M + labW, y, valW, rowH);
      text(p, ellipsize(k, F.bold, 8, labW - 12), M + 6, y - 13, { font: F.bold, size: 8, color: C.ink });
      text(p, ellipsize(v, F.reg, 8.5, valW - 12), M + labW + 6, y - 13, { size: 8.5, color: C.text });
      y -= rowH;
    }
    if (photo) {
      const h = Math.max(tableTop - y, photoW / PHOTO_ASPECT + 8);
      box(M + labW + valW, tableTop, photoW, h);
      const PW = photoW - 10, PH = Math.min(PW / PHOTO_ASPECT, h - 10);
      p.drawImage(photo, { x: M + labW + valW + 5, y: tableTop - 5 - PH, width: PW, height: PH });
      y = Math.min(y, tableTop - h);
    }
    y -= 22;

    // quadro 2: conteúdo
    head(CV ? "2. CONTEÚDO DO CURRÍCULO" : "2. CONTEÚDO DO DOSSIÊ");
    const cols = [CW - 220, 110, 110];
    const cell = (x, w, s, bold = false, fill = null, alignRight = false) => {
      box(x, y, w, rowH, fill);
      const f = bold ? F.bold : F.reg;
      const t = ellipsize(s, f, 8.5, w - 12);
      text(p, t, alignRight ? x + w - 6 - width(t, f, 8.5) : x + 6, y - 13, { font: f, size: 8.5, color: C.ink });
    };
    cell(M, cols[0], "Seção", true, C.soft);
    cell(M + cols[0], cols[1], CV ? "Itens" : "Documentos", true, C.soft, true);
    cell(M + cols[0] + cols[1], cols[2], CV ? "Período" : "Com comprovante", true, C.soft, true);
    y -= rowH;
    for (const [i, s] of sections.entries()) {
      if (y - rowH * 2 < FOOT_H + 50) break;
      cell(M, cols[0], `${i + 1}. ${s.name}`);
      cell(M + cols[0], cols[1], String(s.items.length), false, null, true);
      const wf = cfg.sample ? s.items.length : s.items.filter((it) => it.path).length;
      const anos = s.items.map((it) => Number(it.ano)).filter((a) => a > 1900 && a < 2200);
      const periodo = anos.length ? (Math.min(...anos) === Math.max(...anos) ? String(anos[0]) : `${Math.min(...anos)}–${Math.max(...anos)}`) : "—";
      cell(M + cols[0] + cols[1], cols[2], CV ? periodo : String(wf), false, null, true);
      chipLinks.push({ page: p, rect: [M, y - rowH, M + CW, y], s });
      y -= rowH;
    }
    cell(M, cols[0], "Total", true);
    cell(M + cols[0], cols[1], String(totalItems), true, null, true);
    cell(M + cols[0] + cols[1], cols[2], CV ? "" : String(cfg.sample ? totalItems : totalFiles), true, null, true);
  }

  /** Abertura da seção (página da lista) nos temas sem a faixa em degradê. Devolve o y inicial. */
  function drawSectionOpener(p, s, num, countSummary) {
    const [W, H] = A4;
    const label = T.num(num);
    if (T.section === "rule") {
      tracked(p, `SEÇÃO ${label}`, M, H - 74, { font: F.semi, size: 7.5, color: s.color }, 2.2);
      text(p, label, M - 2, H - 140, { font: F.light, size: 58, color: s.color });
      const nx = M + width(label, F.light, 58) + 20;
      const lines = wrap(s.name, F.semi, 22, W - nx - M).slice(0, 2);
      let ty = lines.length > 1 ? H - 106 : H - 118;
      for (const l of lines) {
        text(p, l, nx, ty, { font: F.semi, size: 22, color: C.ink });
        ty -= 26;
      }
      text(p, countSummary, nx, ty + 4, { size: 9.5, color: C.muted });
      hline(p, M, W - M, H - 162, 0.6);
      p.drawRectangle({ x: M, y: H - 163.2, width: 44, height: 2.4, color: hex(s.color) });
      return H - 196;
    }
    if (T.section === "academico") {
      centeredTracked(p, `SEÇÃO ${label}`, H - 86, { font: F.semi, size: 9.5, color: s.color }, 2.4);
      let ty = H - 120;
      for (const l of wrap(s.name, F.bold, 24, W - 2 * M - 40).slice(0, 2)) {
        centered(p, l, ty, { font: F.bold, size: 24, color: C.ink });
        ty -= 29;
      }
      doubleRule(p, W / 2 - 90, W / 2 + 90, ty + 10);
      centered(p, countSummary, ty - 12, { font: F.italic, size: 10.5, color: C.muted });
      return ty - 50;
    }
    if (T.section === "sidebar") {
      const navy = C.navy || C.ink, gold = C.gold || C.indigo;
      p.drawRectangle({ x: 0, y: H - 138, width: W, height: 138, color: hex(navy) });
      p.drawRectangle({ x: 0, y: H - 138, width: 10, height: 138, color: hex(s.color) });
      p.drawRectangle({ x: M - 18, y: H - 112, width: 3.5, height: 62, color: hex(gold) });
      text(p, label, M, H - 98, { font: F.display, size: 46, color: gold });
      const nx = M + width(label, F.display, 46) + 22;
      tracked(p, `SEÇÃO ${label}`, nx, H - 62, { font: F.semi, size: 7.5, color: gold }, 2);
      text(p, ellipsize(s.name, F.bold, 22, W - nx - M), nx, H - 88, { font: F.bold, size: 22, color: C.white });
      text(p, countSummary, nx, H - 106, { size: 9.5, color: C.white, opacity: 0.7 });
      return H - 172;
    }
    if (T.section === "editorial") {
      text(p, label, M - 4, H - 158, { font: F.display, size: 118, color: s.color });
      const nx = M + width(label, F.display, 118) + 16;
      const lines = wrap(s.name.toUpperCase(), F.display, 24, W - nx - M).slice(0, 3);
      let ty = H - 158 + (lines.length - 1) * 26 + 46;
      for (const l of lines) {
        text(p, l, nx, ty, { font: F.display, size: 24, color: C.ink });
        ty -= 26;
      }
      text(p, countSummary, nx, H - 158, { font: F.italic, size: 12, color: C.muted });
      hline(p, M, W - M, H - 178, 3, C.ink);
      return H - 210;
    }
    // "box" (Ofício)
    const top = H - 52, h = 50, cw = 84;
    p.drawRectangle({ x: M, y: top - h, width: W - 2 * M, height: h, borderColor: hex(C.ink), borderWidth: 0.9 });
    p.drawRectangle({ x: M, y: top - h, width: cw, height: h, color: hex(C.soft), borderColor: hex(C.ink), borderWidth: 0.9 });
    tracked(p, "SEÇÃO", M + cw / 2 - trackedW("SEÇÃO", F.bold, 7, 1.4) / 2, top - 16, { font: F.bold, size: 7, color: C.muted }, 1.4);
    text(p, label, M + cw / 2 - width(label, F.bold, 20) / 2, top - 40, { font: F.bold, size: 20, color: C.ink });
    text(p, ellipsize(s.name.toUpperCase(), F.bold, 14, W - 2 * M - cw - 24), M + cw + 14, top - 22, { font: F.bold, size: 14, color: C.ink });
    text(p, countSummary, M + cw + 14, top - 38, { size: 9, color: C.muted });
    return top - h - 36;
  }

  /** Cabeçalho das páginas de Resumo, Sumário, Pontuação e QR codes nos temas. Devolve o y inicial. */
  function themedHeader(p, title, sub) {
    const [W, H] = A4;
    if (T.header === "clean") {
      text(p, title, M, H - 82, { font: F.light, size: 28, color: C.ink });
      if (sub) text(p, ellipsize(sub, F.reg, 9.5, W - 2 * M), M, H - 100, { size: 9.5, color: C.muted });
      p.drawRectangle({ x: M, y: H - 116, width: 30, height: 2.2, color: hex(C.indigo) });
      return H - 142;
    }
    if (T.header === "academico") {
      centered(p, title, H - 80, { font: F.bold, size: 21, color: C.ink });
      if (sub) centered(p, ellipsize(sub, F.italic, 10, W - 2 * M), H - 98, { font: F.italic, size: 10, color: C.muted });
      doubleRule(p, W / 2 - 80, W / 2 + 80, H - 110);
      return H - 142;
    }
    if (T.header === "executivo") {
      p.drawRectangle({ x: M - 16, y: H - 100, width: 4, height: 38, color: hex(C.gold || C.indigo) });
      text(p, title, M, H - 80, { font: F.display, size: 22, color: C.ink });
      if (sub) text(p, ellipsize(sub, F.reg, 9.5, W - 2 * M), M, H - 97, { size: 9.5, color: C.muted });
      return H - 130;
    }
    if (T.header === "editorial") {
      p.drawRectangle({ x: M, y: H - 66, width: 44, height: 7, color: hex(C.coral || C.indigo) });
      text(p, title.toUpperCase(), M, H - 100, { font: F.display, size: 30, color: C.ink });
      if (sub) text(p, ellipsize(sub, F.italic, 11, W - 2 * M), M, H - 118, { font: F.italic, size: 11, color: C.muted });
      hline(p, M, W - M, H - 128, 1.6, C.ink);
      return H - 154;
    }
    // "oficio"
    text(p, title.toUpperCase(), M, H - 74, { font: F.bold, size: 14, color: C.ink });
    if (sub) text(p, ellipsize(sub, F.reg, 8.5, W - 2 * M), M, H - 89, { size: 8.5, color: C.muted });
    hline(p, M, W - M, H - 97, 1.2, C.ink);
    return H - 124;
  }

  /** Número de seção no sumário sem o "chip" colorido (temas sóbrios). */
  function tocMark(pg, yy, label, color) {
    text(pg, label, M + 27 - width(label, F.bold, 11), yy, { font: F.bold, size: 11, color });
  }

  // =====================================================================
  // 5. Referências de página na lista + sumário
  // =====================================================================
  for (const r of CV ? [] : refs) {
    const it = r.item;
    let pageLabel = `p. ${it.page}`;
    if (it.pages && it.pages.length > 1) {
      const u = [...new Set(it.pages)].sort((a, b) => a - b);
      if (u.length > 1) pageLabel = `p. ${u.join(", ")}`;
    }
    let label, fg, bg;
    if (cfg.sample) { label = `p. ${it.samplePage || 5}`; fg = C.indigo; bg = tint(C.indigo, 0.88); }
    else if (!it.path && it.url) { label = "link"; fg = "#047857"; bg = "#d1fae5"; addUri(r.page, [M - 4, r.rowBottom, r.x + 4, r.rowTop], it.url); }
    else if (!it.path) { label = "sem comprovante"; fg = C.warn; bg = C.warnBg; }
    else if (it.absent) { label = "arquivo ausente"; fg = "#b91c1c"; bg = "#fee2e2"; }
    else if (it.missing) { label = `falhou · ${pageLabel}`; fg = C.warn; bg = C.warnBg; }
    else if (it.sharedWith) { label = `mesmo doc · ${pageLabel}`; fg = C.indigo; bg = tint(C.indigo, 0.88); }
    else { label = pageLabel; fg = C.indigo; bg = tint(C.indigo, 0.88); }
    const w = width(label, F.semi, 7.5) + 12;
    rrect(r.page, r.x - w, r.y + 11.5, w, 15, 7.5, { color: hex(bg) });
    text(r.page, label, r.x - w + 6, r.y + 0.5, { font: F.semi, size: 7.5, color: fg });
    // pontos do item no barema, logo abaixo da página do comprovante
    if (it.pts != null) {
      const pl = `+${fmtPts(it.pts)} ${itemUnit}`;
      const pw = width(pl, F.bold, 7.5) + 12;
      rrect(r.page, r.x - pw, r.y - 6.5, pw, 15, 7.5, { color: hex("#d1fae5") });
      text(r.page, pl, r.x - pw + 6, r.y - 17.5, { font: F.bold, size: 7.5, color: "#047857" });
    }
    if (it.page && !it.absent) addLink(r.page, [M - 4, r.rowBottom, r.x + 4, r.rowTop], it.page);
  }
  for (const c of chipLinks) addLink(c.page, c.rect, c.s.startPage);
  for (const l of scoreLinks) addLink(l.page, l.rect, l.it.page && !l.it.absent ? l.it.page : l.it.listPage);

  {
    let ti = 0;
    let p = tocPages[0];
    const totalWithoutFile = totalSemComp;
    const tocSub = totalWithoutFile > 0 && !cfg.sample && !CV
      ? `${plural(sections.length, "seção", "seções")} · ${docs(totalItems)} · ${totalWithoutFile} sem comprovante · clique para navegar`
      : `${plural(sections.length, "seção", "seções")} · ${docs(totalItems)} · clique para navegar`;
    let y = pageHeader(p, "Sumário", tocSub);
    const [W] = A4;
    const line = (fn) => {
      if (y < FOOT_H + 40) { p = tocPages[++ti] || p; y = A4[1] - 70; }
      fn(p, y);
    };
    const tocScore = () => {
      line((pg, yy) => {
        const sig = F.standard ? "Pt" : "Σ"; // Helvetica (reserva) não tem Σ
        if (T.toc === "chip") {
          rrect(pg, M, yy + 13, 26, 18, 6, { color: hex(C.indigo) });
          text(pg, sig, M + 13 - width(sig, F.bold, 10) / 2, yy - 0.5, { font: F.bold, size: 10, color: C.white });
        } else tocMark(pg, yy, sig, C.indigo);
        text(pg, "Quadro de pontuação", M + 38, yy, { font: F.bold, size: 12, color: C.ink });
        const right = `${fmtPts(score.totalCapped)} pts    p. ${scoreStart}`;
        const rw = width(right, F.semi, 10);
        const lx = M + 38 + width("Quadro de pontuação", F.bold, 12) + 8;
        pg.drawLine({ start: { x: lx, y: yy + 3 }, end: { x: W - M - rw - 8, y: yy + 3 }, thickness: 0.7, color: hex(C.line), dashArray: [1.5, 3] });
        text(pg, right, W - M - rw, yy, { font: F.semi, size: 10, color: C.text });
        addLink(pg, [M, yy - 6, W - M, yy + 14], scoreStart);
      });
      y -= 22;
      for (const g of score.groups) {
        line((pg, yy) => {
          text(pg, ellipsize(g.name, F.reg, 10, W - 2 * M - 160), M + 38, yy, { size: 10, color: C.muted });
          const t = `${fmtPts(g.pts)} pts`;
          text(pg, t, W - M - width(`p. ${scoreStart}`, F.semi, 10) - 22 - width(t, F.reg, 10), yy, { size: 10, color: C.muted });
          addLink(pg, [M + 34, yy - 4, W - M, yy + 11], scoreStart);
        });
        y -= 16;
      }
      y -= 10;
    };
    for (const [si, s] of sections.entries()) {
      if (scoreStart && si === scoreAt) tocScore();
      const secEmoji = getCategoryEmoji(s.key || s.name);
      const tocEmImg = await embedEmoji(secEmoji, 64);
      line((pg, yy) => {
        const nlab = T.num(si + 1);
        if (T.toc === "chip") {
          rrect(pg, M, yy + 13, 26, 18, 6, { color: hex(s.color) });
          text(pg, nlab, M + 13 - width(nlab, F.bold, 9) / 2, yy - 0.5, { font: F.bold, size: 9, color: C.white });
        } else tocMark(pg, yy, nlab, s.color);
        let titleOffset = M + 38;
        if (tocEmImg) {
          pg.drawImage(tocEmImg, { x: M + 36, y: yy - 3, width: 14, height: 14 });
          titleOffset = M + 54;
        }
        text(pg, s.name, titleOffset, yy, { font: F.bold, size: 12, color: C.ink });
        const right = `${docs(s.items.length)}    p. ${s.startPage}`;
        const rw = width(right, F.semi, 10);
        const lx = titleOffset + width(s.name, F.bold, 12) + 8;
        pg.drawLine({ start: { x: lx, y: yy + 3 }, end: { x: W - M - rw - 8, y: yy + 3 }, thickness: 0.7, color: hex(C.line), dashArray: [1.5, 3] });
        text(pg, right, W - M - rw, yy, { font: F.semi, size: 10, color: C.text });
        addLink(pg, [M, yy - 6, W - M, yy + 14], s.startPage);
      });
      y -= 22;
      for (const [tipo, n] of s.tipos) {
        line((pg, yy) => {
          text(pg, ellipsize(tipo, F.reg, 10, W - 2 * M - 120), M + 38, yy, { size: 10, color: C.muted });
          const t = `${n}`;
          text(pg, t, W - M - width(`p. ${s.startPage}`, F.semi, 10) - 22 - width(t, F.reg, 10), yy, { size: 10, color: C.muted });
          const first = s.items.find((i) => (i.tipo || "Sem tipo") === tipo);
          addLink(pg, [M + 34, yy - 4, W - M, yy + 11], first?.tipoPage || first?.listPage || s.startPage);
        });
        y -= 16;
      }
      y -= 10;
    }
    if (scoreStart && scoreAt >= sections.length) tocScore();
    if (qrStart) {
      line((pg, yy) => {
        if (T.toc === "chip") {
          rrect(pg, M, yy + 13, 26, 18, 6, { color: hex(C.ink) });
          text(pg, "QR", M + 13 - width("QR", F.bold, 9) / 2, yy - 0.5, { font: F.bold, size: 9, color: C.white });
        } else tocMark(pg, yy, "QR", C.ink);
        text(pg, "QR codes dos links", M + 38, yy, { font: F.bold, size: 12, color: C.ink });
        const right = `${plural(qrSections.reduce((a, s) => a + s.links.length, 0), "link", "links")}    p. ${qrStart}`;
        const rw = width(right, F.semi, 10);
        const lx = M + 38 + width("QR codes dos links", F.bold, 12) + 8;
        pg.drawLine({ start: { x: lx, y: yy + 3 }, end: { x: W - M - rw - 8, y: yy + 3 }, thickness: 0.7, color: hex(C.line), dashArray: [1.5, 3] });
        text(pg, right, W - M - rw, yy, { font: F.semi, size: 10, color: C.text });
        addLink(pg, [M, yy - 6, W - M, yy + 14], qrStart);
      });
      y -= 22;
      for (const s of qrSections) {
        line((pg, yy) => {
          text(pg, ellipsize(`${s.num}. ${s.name}`, F.reg, 10, W - 2 * M - 120), M + 38, yy, { size: 10, color: C.muted });
          const t = `${s.links.length}`;
          text(pg, t, W - M - width(`p. ${qrStart}`, F.semi, 10) - 22 - width(t, F.reg, 10), yy, { size: 10, color: C.muted });
          addLink(pg, [M + 34, yy - 4, W - M, yy + 11], s.qrPage);
        });
        y -= 16;
      }
    }
  }

  // =====================================================================
  // 6. Rodapé em todas as páginas
  // =====================================================================
  const pages = doc.getPages();
  const sign = `Gerado com Lattes Manager v${cfg.version} · ${today}`;
  pages.forEach((p, i) => {
    const { width: W } = p.getSize();
    // capa escura (Executivo): rodapé em tons claros
    const dark = i === 0 && T.coverDark;
    const fc = dark
      ? { line: "#334155", muted: "#94a3b8", faint: "#64748b", text: "#e2e8f0", link: C.gold || "#e2e8f0" }
      : { line: C.line, muted: C.muted, faint: C.faint, text: C.text, link: C.indigo };
    if (T.footer !== "minimal") p.drawLine({ start: { x: 16, y: FOOT_H - 8 }, end: { x: W - 16, y: FOOT_H - 8 }, thickness: 0.5, color: hex(fc.line) });
    let sx0 = 16;
    if (logo && T.footer === "default") {
      const d = logo.scaleToFit(10, 10);
      p.drawImage(logo, { x: 16, y: 13, width: d.width, height: d.height });
      sx0 = 30;
    }
    text(p, sign, sx0, 15, { size: 7.5, color: fc.muted });
    const pg = T.footer === "centered" ? `— ${i + 1} —` : `Página ${i + 1} de ${pages.length}`;
    const pw = width(pg, F.semi, 7.5);
    if (T.footer === "centered") {
      text(p, pg, W / 2 - width(pg, F.semi, 8) / 2, 15, { font: F.semi, size: 8, color: fc.text });
    } else {
      const nm = ellipsize(cfg.profile.nome || "", F.reg, 7.5, 200);
      text(p, nm, W / 2 - width(nm, F.reg, 7.5) / 2, 15, { size: 7.5, color: fc.faint });
      text(p, pg, W - 16 - pw, 15, { font: F.semi, size: 7.5, color: fc.text });
    }
    if (i + 1 !== tocStart) {
      const right = T.footer === "centered" ? W - 16 : W - 16 - pw - 14;
      const sx = right - width("Sumário", F.semi, 7.5);
      text(p, "Sumário", sx, 15, { font: F.semi, size: 7.5, color: fc.link });
      if (T.footer !== "centered") text(p, "|", W - 16 - pw - 8, 15, { size: 7.5, color: fc.faint });
      addLink(p, [sx - 2, 10, sx + width("Sumário", F.semi, 7.5) + 2, 25], tocStart);
    }
  });

  // marcadores (painel lateral do leitor de PDF)
  const outline = [{ title: "Capa", page: 1 }];
  if (resumoPage) outline.push({ title: "Resumo do currículo", page: resumoPage });
  outline.push({ title: "Sumário", page: tocStart });
  const scoreMark = () => outline.push({ title: `Quadro de pontuação (${fmtPts(score.totalCapped)} pts)`, page: scoreStart });
  const itemMark = (it) => ({
    title: `${it.num}  ${(it.title || "").slice(0, 90)}${it.path || it.url || CV ? "" : "  [sem comprovante]"}`,
    page: it.page && !it.absent ? it.page : it.listPage,
  });
  sections.forEach((s, si) => {
    if (scoreStart && si === scoreAt) scoreMark();
    outline.push({
      title: `${si + 1}. ${s.name} (${s.items.length})`,
      page: s.startPage,
      children: s.grouped && s.tipos.length > 1
        ? s.tipos.map(([tipo, n]) => {
          const its = s.items.filter((i) => (i.tipo || "Sem tipo") === tipo);
          return { title: `${tipo} (${n})`, page: its[0]?.tipoPage || its[0]?.listPage || s.startPage, children: its.map(itemMark) };
        })
        : s.items.map(itemMark),
    });
  });
  if (scoreStart && scoreAt >= sections.length) scoreMark();
  if (qrStart)
    outline.push({
      title: "QR codes dos links",
      page: qrStart,
      children: qrSections.map((s) => ({ title: `${s.num}. ${s.name} (${s.links.length})`, page: s.qrPage })),
    });
  buildOutline(outline);
  doc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));

  function buildOutline(entries) {
    const rootRef = ctx.nextRef();
    const level = (list, parentRef) => {
      const refs = list.map(() => ctx.nextRef());
      list.forEach((e, i) => {
        const d = ctx.obj({ Title: PDFHexString.fromText(e.title), Parent: parentRef, Dest: destOf(e.page) });
        if (i > 0) d.set(PDFName.of("Prev"), refs[i - 1]);
        if (i < list.length - 1) d.set(PDFName.of("Next"), refs[i + 1]);
        if (e.children && e.children.length) {
          const [f, l, n] = level(e.children, refs[i]);
          d.set(PDFName.of("First"), f);
          d.set(PDFName.of("Last"), l);
          d.set(PDFName.of("Count"), ctx.obj(-n)); // fechado por padrão
        }
        ctx.assign(refs[i], d);
      });
      return [refs[0], refs[refs.length - 1], list.length];
    };
    const [f, l, n] = level(entries, rootRef);
    ctx.assign(rootRef, ctx.obj({ Type: "Outlines", First: f, Last: l, Count: n }));
    doc.catalog.set(PDFName.of("Outlines"), rootRef);
  }

  doc.setTitle(cfg.title || (CV ? "Curriculum Vitae" : "Comprovantes Lattes"));
  doc.setAuthor(cfg.profile.nome || "");
  doc.setSubject(cfg.subtitle || (CV ? "Currículo Lattes" : "Comprovantes do Currículo Lattes"));
  doc.setCreator(`Lattes Manager v${cfg.version}`);
  doc.setProducer(`Lattes Manager v${cfg.version} (pdf-lib)`);
  doc.setCreationDate(now);

  cfg.onProgress && cfg.onProgress({ done: totalFiles, total: Math.max(1, totalFiles), label: "Finalizando PDF…" });
  await tick();
  const rawBytes = await doc.save({ useObjectStreams: true });
  let bytes = rawBytes;
  if (cfg.compress && api?.compressPdf) {
    cfg.onProgress && cfg.onProgress({ done: totalFiles, total: Math.max(1, totalFiles), label: "Comprimindo imagens e objetos do PDF…" });
    await tick();
    try {
      const comp = await api.compressPdf(rawBytes);
      if (comp && comp.length > 100 && comp.length < rawBytes.length) {
        bytes = comp;
      }
    } catch (e) {
      console.warn("Compressão de PDF no backend falhou, mantendo original:", e);
    }
  }
  return { bytes, pages: pages.length, attached: totalFiles - failed.length, failed, firstSectionPage: sections[0]?.startPage || 1, tocPage: tocStart };
}

/** Endereço curto para o rodapé do cartão: sem protocolo; DOIs como "doi:10.…". */
function shortUrl(url) {
  return url.replace(/^https?:\/\//i, "").replace(/^(dx\.)?doi\.org\//i, "doi:").replace(/\/$/, "");
}

/** Reduz imagens (PNG/JPG) para até 1100 px no lado maior e comprime em JPEG 58% quando o modo leve está ativo. */
async function compressImageBytes(bytes, maxDim = 1100, quality = 0.58) {
  const bmp = await createImageBitmap(new Blob([bytes]));
  const ratio = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const outW = Math.max(1, Math.round(bmp.width * ratio));
  const outH = Math.max(1, Math.round(bmp.height * ratio));
  const c = document.createElement("canvas");
  c.width = outW;
  c.height = outH;
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, outW, outH);
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, outW, outH);
  bmp.close();
  const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", quality));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Foto recortada em 3×4 (mesmo enquadramento da prévia) e reduzida a 720×960 px, em JPEG. */
async function preparePhoto(bytes, gray = false) {
  const bmp = await createImageBitmap(new Blob([bytes]));
  const outW = 720, outH = Math.round(outW / PHOTO_ASPECT);
  let sw = bmp.width, sh = bmp.height;
  if (sw / sh > PHOTO_ASPECT) sw = sh * PHOTO_ASPECT;
  else sh = sw / PHOTO_ASPECT;
  const sx = (bmp.width - sw) / 2;
  const sy = (bmp.height - sh) * PHOTO_FOCUS_Y;
  const c = document.createElement("canvas");
  c.width = outW;
  c.height = outH;
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; // PNG com transparência
  g.fillRect(0, 0, outW, outH);
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, sx, sy, sw, sh, 0, 0, outW, outH);
  bmp.close();
  if (gray) {
    // preto e branco com um pouco mais de contraste (temas Editorial e Ofício)
    const img = g.getImageData(0, 0, outW, outH);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      const v = Math.max(0, Math.min(255, (l - 128) * 1.12 + 128));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    g.putImageData(img, 0, 0);
  }
  const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.92));
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Fontes do relatório. `spec` = { reg, semi, bold, light?, display?, italic?, std } com nomes
 * lógicos do backend (read_system_font); sem elas, usa a fonte padrão do PDF de `std`
 * (Helvetica ou Times). Devolve { reg, semi, bold, light, display, italic, standard }.
 */
export async function loadFonts(doc, StandardFonts, spec = { reg: "segoeui.ttf", semi: "seguisb.ttf", bold: "segoeuib.ttf", std: "Helvetica" }) {
  try {
    doc.registerFontkit(window.fontkit);
    const embed = async (name) => doc.embedFont(await api.readSystemFont(name), { subset: true });
    const [reg, semi, bold] = await Promise.all([embed(spec.reg), embed(spec.semi), embed(spec.bold)]);
    // pesos extras: se faltarem neste sistema, usa os principais
    const opt = async (name, fb) => (name ? embed(name).catch(() => fb) : fb);
    const [light, display, italic] = await Promise.all([opt(spec.light, reg), opt(spec.display, bold), opt(spec.italic, reg)]);
    return { reg, semi, bold, light, display, italic, standard: false };
  } catch (e) {
    console.warn("Fontes do sistema indisponíveis, usando as fontes padrão do PDF:", e);
    const times = spec.std === "Times";
    const reg = await doc.embedFont(times ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
    const bold = await doc.embedFont(times ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
    const italic = await doc.embedFont(times ? StandardFonts.TimesRomanItalic : StandardFonts.HelveticaOblique);
    return { reg, semi: bold, bold, light: reg, display: bold, italic, standard: true };
  }
}

/** Normaliza espaços e, com fontes padrão (WinAnsi), troca caracteres sem glifo. */
export function makeSanitizer(F) {
  const cache = new Map();
  return (s, font) => {
    s = String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ");
    if (!F.standard) return s;
    let out = "";
    for (const ch of s) {
      let ok = cache.get(ch);
      if (ok === undefined) {
        try {
          font.encodeText(ch);
          ok = true;
        } catch {
          ok = false;
        }
        cache.set(ch, ok);
      }
      out += ok ? ch : "?";
    }
    return out;
  };
}

export function wrapText(s, font, size, maxW) {
  const words = s.split(" ").filter(Boolean);
  const lines = [];
  let cur = "";
  for (let w of words) {
    // quebra palavras maiores que a linha (ex.: URLs)
    while (font.widthOfTextAtSize(w, size) > maxW) {
      let k = w.length;
      while (k > 1 && font.widthOfTextAtSize(w.slice(0, k), size) > maxW) k--;
      if (cur) { lines.push(cur); cur = ""; }
      lines.push(w.slice(0, k));
      w = w.slice(k);
    }
    const t = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(t, size) <= maxW) cur = t;
    else { if (cur) lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}
