// Ata de avaliação de currículos (banca de concurso / processo seletivo), com pdf-lib.
//
// Estrutura: cabeçalho da instituição → título → texto da ata (data por extenso, banca,
// processo, barema) → quadro de pontuação e classificação → observações → encerramento →
// local e data → assinaturas dos membros. Anexo opcional: pontuação detalhada por candidato.

import { loadFonts, makeSanitizer, wrapText } from "./buildReport.js";

let libsPromise = null;
function loadLibs() {
  if (window.PDFLib && window.fontkit) return Promise.resolve();
  const load = (src) =>
    new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = res;
      s.onerror = () => rej(new Error(`Falha ao carregar ${src}`));
      document.head.appendChild(s);
    });
  libsPromise ||= Promise.all([window.PDFLib ? null : load("vendor/pdf-lib.min.js"), window.fontkit ? null : load("vendor/fontkit.umd.min.js")]).catch((e) => {
    libsPromise = null;
    throw e;
  });
  return libsPromise;
}

// ---------- números e datas por extenso ----------
const UNI = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "catorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DEZ = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CEN = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Número inteiro (0–9999) por extenso: 2026 → "dois mil e vinte e seis". */
export function extenso(n) {
  n = Math.floor(Number(n) || 0);
  if (n < 20) return UNI[n];
  if (n < 100) return DEZ[Math.floor(n / 10)] + (n % 10 ? ` e ${UNI[n % 10]}` : "");
  if (n === 100) return "cem";
  if (n < 1000) return CEN[Math.floor(n / 100)] + (n % 100 ? ` e ${extenso(n % 100)}` : "");
  const mil = Math.floor(n / 1000), resto = n % 1000;
  const m = mil === 1 ? "mil" : `${extenso(mil)} mil`;
  if (!resto) return m;
  // "e" antes do resto quando ele é < 100 ou centena redonda (dois mil e vinte, dois mil e trezentos)
  return `${m}${resto < 100 || resto % 100 === 0 ? " e " : " "}${extenso(resto)}`;
}

/** "Aos vinte e cinco dias do mês de novembro de dois mil e vinte e seis" (1º dia: "Ao primeiro dia"). */
export function dataPorExtenso(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  if (!y || !m || !d) return "";
  const dia = d === 1 ? "Ao primeiro dia" : `Aos ${extenso(d)} dias`;
  return `${dia} do mês de ${MESES[m - 1]} de ${extenso(y)}`;
}

/** "25 de novembro de 2026". */
export function dataLonga(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  return y && m && d ? `${d} de ${MESES[m - 1]} de ${y}` : "";
}

const fmtPts = (n) => Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const juntar = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}`);

/**
 * @param {object} c
 *  - inst: { nome, sigla, unidade, departamento, cidade, uf }
 *  - proc: { titulo, edital, portaria, data (aaaa-mm-dd), hora, local, de, ate, soComprovante, obs }
 *  - membros: [{ nome, documento, funcao }]
 *  - barema: nome do barema
 *  - colunas: [{ key, name }] (grupos do barema)
 *  - linhas: [{ pos, nome, grupos: {key: pts}, ajuste, total, obs, ausente, detalhe: [{ name, pts, rules: [{ label, qtd, pts }] }] }]
 *  - anexo: inclui a pontuação detalhada de cada candidato
 *  - version
 */
export async function buildAta(c) {
  await loadLibs();
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  const F = await loadFonts(doc, StandardFonts, { reg: "book-regular", semi: "book-bold", bold: "book-bold", italic: "book-italic", std: "Times" });
  const safe = makeSanitizer(F);
  const A4 = [595.28, 841.89];
  const M = 62, W = A4[0], H = A4[1], CW = W - 2 * M;
  const INK = rgb(0.07, 0.07, 0.07), MUTED = rgb(0.35, 0.35, 0.35), LINE = rgb(0.55, 0.55, 0.55), SOFT = rgb(0.93, 0.93, 0.93);
  const text = (p, s, x, y, { font = F.reg, size = 11, color = INK } = {}) => p.drawText(safe(s, font), { x, y, font, size, color });
  const width = (s, font, size) => font.widthOfTextAtSize(safe(String(s ?? ""), font), size);
  const wrap = (s, font, size, maxW) => wrapText(safe(String(s ?? ""), font), font, size, maxW);
  const ellipsize = (s, font, size, maxW) => {
    s = safe(String(s ?? ""), font);
    if (font.widthOfTextAtSize(s, size) <= maxW) return s;
    while (s.length > 1 && font.widthOfTextAtSize(s + "…", size) > maxW) s = s.slice(0, -1);
    return s.trimEnd() + "…";
  };
  const centered = (p, s, y, o = {}) => text(p, s, W / 2 - width(s, o.font || F.reg, o.size || 11) / 2, y, o);

  // texto justificado
  const paragraph = (s, { size = 11, indent = 28, lead = 16, font = F.reg } = {}) => {
    const words = safe(String(s), font).split(" ").filter(Boolean);
    const lines = [];
    let cur = [], first = true;
    const maxW = () => CW - (first ? indent : 0);
    for (const w of words) {
      const t = [...cur, w].join(" ");
      if (cur.length && font.widthOfTextAtSize(t, size) > maxW()) {
        lines.push({ words: cur, first });
        cur = [w];
        first = false;
      } else cur.push(w);
    }
    if (cur.length) lines.push({ words: cur, first, last: true });
    for (const l of lines) {
      ensure(lead);
      const x0 = M + (l.first ? indent : 0);
      const avail = CW - (l.first ? indent : 0);
      if (l.last || l.words.length === 1) {
        text(page, l.words.join(" "), x0, y, { font, size });
      } else {
        const wsum = l.words.reduce((a, w) => a + font.widthOfTextAtSize(w, size), 0);
        const gap = (avail - wsum) / (l.words.length - 1);
        let x = x0;
        for (const w of l.words) {
          text(page, w, x, y, { font, size });
          x += font.widthOfTextAtSize(w, size) + gap;
        }
      }
      y -= lead;
    }
    y -= 6;
  };

  let page, y;
  const newPage = () => {
    page = doc.addPage(A4);
    y = H - 64;
  };
  const ensure = (h) => {
    if (y - h < 70) {
      newPage();
      y = H - 70;
    }
  };

  // ---------- cabeçalho ----------
  newPage();
  const inst = c.inst || {};
  const topo = [inst.nome && (inst.sigla ? `${inst.nome.toUpperCase()} – ${inst.sigla.toUpperCase()}` : inst.nome.toUpperCase()), inst.unidade, inst.departamento].filter(Boolean);
  topo.forEach((l, i) => {
    for (const ln of wrap(l, i === 0 ? F.bold : F.reg, i === 0 ? 11.5 : 10.5, CW)) {
      centered(page, ln, y, { font: i === 0 ? F.bold : F.reg, size: i === 0 ? 11.5 : 10.5 });
      y -= i === 0 ? 15 : 13.5;
    }
  });
  y -= 4;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.2, color: INK });
  page.drawLine({ start: { x: M, y: y - 3 }, end: { x: W - M, y: y - 3 }, thickness: 0.4, color: INK });
  y -= 34;
  centered(page, "ATA DE AVALIAÇÃO DE CURRÍCULOS", y, { font: F.bold, size: 14 });
  y -= 18;
  const proc = c.proc || {};
  for (const ln of wrap([proc.titulo, proc.edital].filter(Boolean).join(" · "), F.italic, 11, CW - 40)) {
    centered(page, ln, y, { font: F.italic, size: 11, color: MUTED });
    y -= 14;
  }
  y -= 16;

  // ---------- colunas do quadro (calculadas antes do texto, que menciona o anexo) ----------
  const cols = c.colunas || [];
  const temAjuste = (c.linhas || []).some((l) => Number(l.ajuste));
  const temNota = Boolean(c.nota);
  const posW = 30, totW = 52, ajW = temAjuste ? 46 : 0, notaW = temNota ? 44 : 0;
  // muitos grupos/itens no barema: as colunas por grupo ficam de fora; o detalhe vai no anexo
  const cabe = cols.length > 0 && (CW - posW - totW - ajW - notaW - 150) / cols.length >= 34;
  const gcols = cabe ? cols : [];
  const gW = gcols.length ? Math.min(58, Math.max(34, (CW - posW - totW - ajW - notaW - 150) / gcols.length)) : 0;
  const nameW = CW - posW - totW - ajW - notaW - gW * gcols.length;

  // ---------- texto ----------
  const membros = (c.membros || []).filter((m) => m.nome);
  const descM = membros.map((m) => [m.nome, [m.funcao, m.documento].filter(Boolean).join(", ")].filter(Boolean).join(" (") + (m.funcao || m.documento ? ")" : ""));
  const quando = dataPorExtenso(proc.data);
  const hora = proc.hora ? `, às ${proc.hora.replace(":", "h")}` : "";
  const onde = proc.local ? `, em ${proc.local}` : "";
  const periodo = proc.de || proc.ate
    ? `, considerando as atividades ${proc.de && proc.ate ? `de ${proc.de} a ${proc.ate}` : proc.de ? `a partir de ${proc.de}` : `até ${proc.ate}`}`
    : "";
  const n = (c.linhas || []).filter((l) => !l.ausente).length;
  paragraph(
    `${quando}${hora}${onde}, reuniu-se a Banca Avaliadora${proc.portaria ? `, designada pela ${proc.portaria},` : ""} composta por ${juntar(descM) || "seus membros"}, para proceder à avaliação dos currículos dos candidatos inscritos no processo “${proc.titulo || "sem nome"}”${proc.edital ? `, regido pelo ${proc.edital}` : ""}. A avaliação seguiu o barema "${c.barema}"${periodo}${proc.soComprovante ? ", sendo pontuados apenas os itens acompanhados de comprovante" : ""}. Foram avaliados ${extenso(n)} (${n}) currículo${n === 1 ? "" : "s"}${c.final ? `, com a pontuação do Curriculum vitae apresentada no Quadro 1. A nota final de cada candidato é a média ponderada das notas dos itens ${juntar(c.final.itens.map((i) => `${i.nome} (${fmtPts(i.peso)}%)`))}; nos itens avaliados pela banca, a nota é a média simples das notas dos avaliadores. As notas e a classificação final constam do Quadro 2.` : ", com a pontuação e a classificação apresentadas no quadro a seguir."}${c.nota ? ` A nota ${c.final ? "do Curriculum vitae" : "de cada candidato"} foi calculada proporcionalmente à pontuação: a maior pontuação recebeu nota ${fmtPts(c.nota.max)} e a menor, ${fmtPts(c.nota.min)}.` : ""}${!cabe && cols.length ? " A pontuação por item consta do anexo." : ""}`
  );

  // ---------- quadro ----------
  if (c.final) {
    ensure(40);
    text(page, "Quadro 1 – Pontuação do Curriculum vitae", M, y, { font: F.bold, size: 10 });
    y -= 10;
  }
  const fs = gcols.length > 5 ? 7.5 : 8.5;
  const head = () => {
    const lines = gcols.map((g) => wrap(g.name, F.bold, 6.8, gW - 6).slice(0, 3));
    const hh = Math.max(20, 8 + Math.max(1, ...lines.map((l) => l.length)) * 8.5);
    ensure(hh + 20);
    page.drawRectangle({ x: M, y: y - hh, width: CW, height: hh, color: SOFT, borderColor: LINE, borderWidth: 0.6 });
    let x = M;
    const cell = (label, w, right = false) => {
      text(page, label, right ? x + w - 5 - width(label, F.bold, 7.2) : x + 5, y - hh / 2 - 2.5, { font: F.bold, size: 7.2 });
      x += w;
    };
    cell("Class.", posW);
    cell("Candidato", nameW);
    gcols.forEach((g, i) => {
      const ls = lines[i];
      ls.forEach((l, k) => text(page, l, x + gW - 4 - width(l, F.bold, 6.8), y - hh / 2 + (ls.length - 1) * 4.2 - k * 8.5 - 2.5, { font: F.bold, size: 6.8 }));
      x += gW;
    });
    if (temAjuste) cell("Ajuste", ajW, true);
    cell("Total", totW, true);
    if (temNota) cell("Nota", notaW, true);
    y -= hh;
  };
  head();
  for (const l of c.linhas || []) {
    const nameLines = wrap(l.nome, F.reg, fs, nameW - 10).slice(0, 2);
    const rh = Math.max(17, 7 + nameLines.length * (fs + 2.5));
    if (y - rh < 70) {
      newPage();
      y = H - 70;
      head();
    }
    page.drawRectangle({ x: M, y: y - rh, width: CW, height: rh, borderColor: LINE, borderWidth: 0.5 });
    let x = M;
    const mid = y - rh / 2 - fs / 2 + 1.5;
    const pos = l.ausente ? "—" : `${l.pos}º`;
    text(page, pos, x + posW / 2 - width(pos, F.bold, fs) / 2, mid, { font: F.bold, size: fs });
    x += posW;
    // nome: uma linha no meio da célula (como os números); duas linhas centralizadas juntas
    const lh = fs + 2.5;
    const top = mid + ((nameLines.length - 1) * lh) / 2;
    nameLines.forEach((t, k) => text(page, t, x + 5, top - k * lh, { size: fs }));
    x += nameW;
    for (const g of gcols) {
      const v = l.ausente ? "—" : fmtPts(l.grupos?.[g.key] || 0);
      text(page, v, x + gW - 5 - width(v, F.reg, fs), mid, { size: fs });
      x += gW;
    }
    if (temAjuste) {
      const a = Number(l.ajuste) ? `${l.ajuste > 0 ? "+" : ""}${fmtPts(l.ajuste)}` : "—";
      text(page, a, x + ajW - 5 - width(a, F.reg, fs), mid, { size: fs });
      x += ajW;
    }
    const t = l.ausente ? "ausente" : fmtPts(l.total);
    text(page, t, x + totW - 5 - width(t, F.bold, fs), mid, { font: temNota ? F.reg : F.bold, size: fs });
    x += totW;
    if (temNota) {
      const nt = l.ausente || l.nota == null ? "—" : fmtPts(l.nota);
      text(page, nt, x + notaW - 5 - width(nt, F.bold, fs), mid, { font: F.bold, size: fs });
    }
    y -= rh;
  }
  y -= 20;

  // ---------- quadro 2: notas por item e classificação final ----------
  if (c.final) {
    const fi = c.final.itens;
    const pW = 34, nfW = 52;
    const iW = Math.max(46, Math.min(70, (CW - pW - nfW - 150) / fi.length));
    const nmW = CW - pW - nfW - iW * fi.length;
    ensure(70);
    text(page, "Quadro 2 – Notas por item e classificação final", M, y, { font: F.bold, size: 10 });
    y -= 10;
    const head2 = () => {
      const ls = fi.map((i) => [...wrap(i.nome, F.bold, 6.8, iW - 6).slice(0, 3), `(${fmtPts(i.peso)}%)`]);
      const hh = Math.max(22, 8 + Math.max(...ls.map((l) => l.length)) * 8.5);
      ensure(hh + 20);
      page.drawRectangle({ x: M, y: y - hh, width: CW, height: hh, color: SOFT, borderColor: LINE, borderWidth: 0.6 });
      text(page, "Class.", M + 5, y - hh / 2 - 2.5, { font: F.bold, size: 7.2 });
      text(page, "Candidato", M + pW + 5, y - hh / 2 - 2.5, { font: F.bold, size: 7.2 });
      fi.forEach((i, k) => {
        const x = M + pW + nmW + k * iW;
        ls[k].forEach((l, j) => text(page, l, x + iW - 4 - width(l, F.bold, 6.8), y - hh / 2 + (ls[k].length - 1) * 4.2 - j * 8.5 - 2.5, { font: F.bold, size: 6.8 }));
      });
      text(page, "Nota final", M + CW - 5 - width("Nota final", F.bold, 7.2), y - hh / 2 - 2.5, { font: F.bold, size: 7.2 });
      y -= hh;
    };
    head2();
    for (const l of c.final.linhas) {
      const rh = 17;
      if (y - rh < 70) {
        newPage();
        y = H - 70;
        head2();
      }
      page.drawRectangle({ x: M, y: y - rh, width: CW, height: rh, borderColor: LINE, borderWidth: 0.5 });
      const mid = y - rh / 2 - 3;
      const pos = `${l.pos}º`;
      text(page, pos, M + pW / 2 - width(pos, F.bold, 8.5) / 2, mid, { font: F.bold, size: 8.5 });
      text(page, ellipsize(l.nome, F.reg, 8.5, nmW - 10), M + pW + 5, mid, { size: 8.5 });
      l.notas.forEach((v, k) => {
        const t = v == null ? "—" : fmtPts(v);
        text(page, t, M + pW + nmW + (k + 1) * iW - 5 - width(t, F.reg, 8.5), mid, { size: 8.5 });
      });
      const nf = fmtPts(l.final);
      text(page, nf, M + CW - 5 - width(nf, F.bold, 8.5), mid, { font: F.bold, size: 8.5 });
      y -= rh;
    }
    y -= 20;
  }

  // ---------- conferência dos pacotes de inscrição (código de integridade) ----------
  if (c.pacotes?.length) {
    const SIT = {
      conferido: "íntegro; confere com o código informado na inscrição",
      ok: "íntegro",
      alterado: "conteúdo alterado após a geração do pacote",
      divergente: "difere do código informado na inscrição",
      sem_selo: "pacote sem código (versão anterior do aplicativo)",
    };
    paragraph("Os pacotes de inscrição dos candidatos foram conferidos pelo código de integridade gerado pelo Lattes Manager, que muda com qualquer alteração no banco de dados, nos comprovantes ou no PDF do currículo, conforme o quadro a seguir.");
    ensure(50);
    text(page, "Conferência dos pacotes de inscrição", M, y, { font: F.bold, size: 10 });
    y -= 10;
    const cW = 96, nW = 190, sW = CW - cW - nW;
    const linha = (a, b, s, bold) => {
      ensure(18);
      page.drawRectangle({ x: M, y: y - 16, width: CW, height: 16, borderColor: LINE, borderWidth: 0.5, ...(bold ? { color: SOFT } : {}) });
      const f = bold ? F.bold : F.reg;
      text(page, ellipsize(a, f, 8.2, nW - 10), M + 5, y - 11.5, { font: f, size: 8.2 });
      text(page, ellipsize(b, F.bold, 8.2, cW - 10), M + nW + 5, y - 11.5, { font: F.bold, size: 8.2 });
      text(page, ellipsize(s, f, 8.2, sW - 10), M + nW + cW + 5, y - 11.5, { font: f, size: 8.2 });
      y -= 16;
    };
    linha("Candidato", "Código", "Situação", true);
    for (const p of c.pacotes) linha(p.nome, p.codigo ? p.codigo.slice(0, 12).toUpperCase().match(/.{1,4}/g).join("-") : "—", SIT[p.situacao] || "—");
    y -= 20;
  }

  // ---------- observações ----------
  const obsCand = (c.linhas || []).filter((l) => (l.obs && l.obs.trim()) || Number(l.ajuste));
  // revisões da pontuação de itens pela banca
  const comRev = (c.linhas || []).filter((l) => l.revisoes?.length);
  if (comRev.length) {
    ensure(40);
    paragraph(
      `Revisões de pontuação feitas pela banca: ${comRev
        .map((l) => `${l.nome} – ${l.revisoes.map((r) => `“${r.titulo}” (${r.item}): de ${fmtPts(r.de)} para ${fmtPts(r.para)} ponto${Number(r.para) === 1 ? "" : "s"}${r.motivo ? `, ${r.motivo.replace(/[.;\s]+$/, "")}` : ""}`).join("; ")}`)
        .join(". ")}.`
    );
  }
  if (proc.obs?.trim() || obsCand.length) {
    ensure(40);
    paragraph(
      [
        proc.obs?.trim(),
        ...obsCand.map((l) => `Candidato(a) ${l.nome}${Number(l.ajuste) ? ` (ajuste de ${l.ajuste > 0 ? "+" : ""}${fmtPts(l.ajuste)} ponto${Math.abs(l.ajuste) === 1 ? "" : "s"})` : ""}: ${(l.obs?.trim() || "ajuste aplicado pela banca").replace(/[.;\s]+$/, "")}.`),
      ]
        .filter(Boolean)
        .join(" ")
        .replace(/^/, "Observações da banca: ")
    );
  }
  paragraph("Nada mais havendo a tratar, encerrou-se a sessão, e foi lavrada a presente ata, que, lida e aprovada, vai assinada pelos membros da Banca Avaliadora.");
  y -= 8;
  ensure(30);
  const localData = [inst.cidade && (inst.uf ? `${inst.cidade}/${inst.uf}` : inst.cidade), dataLonga(proc.data)].filter(Boolean).join(", ");
  if (localData) {
    text(page, `${localData}.`, W - M - width(`${localData}.`, F.reg, 11), y, { size: 11 });
    y -= 24;
  }

  // ---------- assinaturas (duas colunas) ----------
  const colW = (CW - 40) / 2;
  for (let i = 0; i < membros.length; i += 2) {
    ensure(78);
    y -= 38;
    for (let k = 0; k < 2 && i + k < membros.length; k++) {
      const m = membros[i + k];
      const x = membros.length - i === 1 ? M + CW / 2 - colW / 2 : M + k * (colW + 40);
      page.drawLine({ start: { x, y }, end: { x: x + colW, y }, thickness: 0.7, color: INK });
      const nm = ellipsize(m.nome, F.bold, 9.5, colW);
      text(page, nm, x + colW / 2 - width(nm, F.bold, 9.5) / 2, y - 12, { font: F.bold, size: 9.5 });
      const sub = ellipsize([m.funcao, m.documento].filter(Boolean).join(" · "), F.reg, 8.5, colW);
      text(page, sub, x + colW / 2 - width(sub, F.reg, 8.5) / 2, y - 24, { size: 8.5, color: MUTED });
    }
    y -= 32;
  }

  // ---------- anexo: pontuação detalhada ----------
  if (c.anexo) {
    newPage();
    centered(page, "ANEXO – PONTUAÇÃO DETALHADA POR CANDIDATO", y, { font: F.bold, size: 12.5 });
    y -= 14;
    centered(page, `Barema: ${c.barema}`, y, { font: F.italic, size: 10, color: MUTED });
    y -= 26;
    for (const l of c.linhas || []) {
      if (l.ausente) continue;
      ensure(60);
      page.drawRectangle({ x: M, y: y - 20, width: CW, height: 20, color: SOFT, borderColor: LINE, borderWidth: 0.6 });
      text(page, ellipsize(`${l.pos}º · ${l.nome}`, F.bold, 10, CW - 120), M + 8, y - 14, { font: F.bold, size: 10 });
      const tt = `Total: ${fmtPts(l.total)}`;
      text(page, tt, W - M - 8 - width(tt, F.bold, 10), y - 14, { font: F.bold, size: 10 });
      y -= 30;
      for (const g of l.detalhe || []) {
        ensure(30);
        text(page, ellipsize(g.name, F.bold, 9, CW - 90), M + 8, y, { font: F.bold, size: 9 });
        const gp = fmtPts(g.pts);
        text(page, gp, W - M - 8 - width(gp, F.bold, 9), y, { font: F.bold, size: 9 });
        y -= 13;
        for (const r of g.rules || []) {
          ensure(14);
          text(page, ellipsize(`${r.label}`, F.reg, 8.5, CW - 150), M + 20, y, { size: 8.5 });
          const q = `${r.qtd} item(ns)`;
          text(page, q, W - M - 80 - width(q, F.reg, 8), y, { size: 8, color: MUTED });
          const rp = fmtPts(r.pts);
          text(page, rp, W - M - 8 - width(rp, F.reg, 8.5), y, { size: 8.5 });
          y -= 12;
        }
        y -= 4;
      }
      if (Number(l.ajuste)) {
        ensure(14);
        const a = `Ajuste da banca: ${l.ajuste > 0 ? "+" : ""}${fmtPts(l.ajuste)}`;
        text(page, a, M + 8, y, { font: F.italic, size: 8.5, color: MUTED });
        y -= 14;
      }
      y -= 10;
    }
  }

  // ---------- anexo: notas atribuídas por avaliador ----------
  if (c.anexo && c.final?.porAvaliador?.length && c.final.avaliadores.length) {
    newPage();
    centered(page, "ANEXO – NOTAS ATRIBUÍDAS POR AVALIADOR", y, { font: F.bold, size: 12.5 });
    y -= 26;
    const avs = c.final.avaliadores;
    const aW = Math.max(52, Math.min(90, (CW - 160 - 52) / avs.length));
    const nW2 = CW - aW * avs.length - 52;
    for (const bloco of c.final.porAvaliador) {
      ensure(60);
      text(page, ellipsize(bloco.item, F.bold, 10, CW), M, y, { font: F.bold, size: 10 });
      y -= 8;
      const hh = 20;
      page.drawRectangle({ x: M, y: y - hh, width: CW, height: hh, color: SOFT, borderColor: LINE, borderWidth: 0.6 });
      text(page, "Candidato", M + 5, y - 13, { font: F.bold, size: 7.2 });
      avs.forEach((a, k) => {
        const t = ellipsize(a, F.bold, 7.2, aW - 8);
        text(page, t, M + nW2 + (k + 1) * aW - 5 - width(t, F.bold, 7.2), y - 13, { font: F.bold, size: 7.2 });
      });
      text(page, "Média", M + CW - 5 - width("Média", F.bold, 7.2), y - 13, { font: F.bold, size: 7.2 });
      y -= hh;
      for (const l of bloco.linhas) {
        ensure(18);
        page.drawRectangle({ x: M, y: y - 16, width: CW, height: 16, borderColor: LINE, borderWidth: 0.5 });
        text(page, ellipsize(l.nome, F.reg, 8.5, nW2 - 10), M + 5, y - 11.5, { size: 8.5 });
        l.notas.forEach((v, k) => {
          const t = v == null ? "—" : fmtPts(v);
          text(page, t, M + nW2 + (k + 1) * aW - 5 - width(t, F.reg, 8.5), y - 11.5, { size: 8.5 });
        });
        const md = l.media == null ? "—" : fmtPts(l.media);
        text(page, md, M + CW - 5 - width(md, F.bold, 8.5), y - 11.5, { font: F.bold, size: 8.5 });
        y -= 16;
      }
      y -= 16;
    }
  }

  // ---------- rodapé ----------
  const pages = doc.getPages();
  const now = new Date();
  const p2 = (x) => String(x).padStart(2, "0");
  const sign = `Ata gerada com o Lattes Manager v${c.version || ""} em ${p2(now.getDate())}/${p2(now.getMonth() + 1)}/${now.getFullYear()} às ${p2(now.getHours())}:${p2(now.getMinutes())}`;
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 46 }, end: { x: W - M, y: 46 }, thickness: 0.4, color: LINE });
    text(p, sign, M, 34, { size: 7.5, color: MUTED });
    const pg = `Página ${i + 1} de ${pages.length}`;
    text(p, pg, W - M - width(pg, F.reg, 7.5), 34, { size: 7.5, color: MUTED });
  });
  doc.setTitle(`Ata de avaliação de currículos – ${proc.titulo || ""}`);
  doc.setCreator(`Lattes Manager v${c.version || ""}`);
  return await doc.save({ useObjectStreams: true });
}
