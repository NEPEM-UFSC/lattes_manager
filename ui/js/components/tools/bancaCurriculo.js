// Banca avaliadora: janela "Detalhar currículo" de um candidato (todos os registros, separados
// pelos itens do barema, com as métricas das revistas dos artigos e a revisão da nota pela banca)
// e os trechos de revisão compartilhados com a aba "Detalhamento das notas".

import { api } from "../../api.js";
import { CATEGORY_SCHEMAS, escapeHtml, linkComprovante, showToast, temComprovante } from "../../utils.js";
import { categoriasDe, itemKeyOf, itensUnificadosDoBarema, labelSemCodigo, matchesRule, recordHasProof } from "../../scoring.js";
import { chaveGravar, ehArtigo, linksBusca, salvarFi } from "../../revistas.js";

export const fmtPts = (n) => Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtN = (v, d) => (v == null ? "" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const QUALIS = ["A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4", "B5", "C"];
const numBr = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

/** Link que comprova o registro (sem arquivo): abre no navegador. */
const botaoLink = (rec, rotulo = "🔗") => {
  const u = linkComprovante(rec);
  return u ? `<a class="rb-link" href="${escapeHtml(u)}" title="Comprovante por link: ${escapeHtml(u)}">${rotulo}</a>` : "";
};

/** Chave da revisão de um item pontuado. */
export const chaveItem = (it) => `${it.category}:${it.rec?.id ?? it.id}`;

/** Formulário de revisão da nota de um registro (usado em lista e em tabela). */
export function formRevisao(c, it, barema = null) {
  const chave = chaveItem(it);
  const itemOpts = barema
    ? itensUnificadosDoBarema(barema)
        .flatMap((s) => s.items)
        .map((x) => `<option value="${escapeHtml(x.key)}" ${x.key === it.itemKey ? "selected" : ""}>${x.item ? `${escapeHtml(x.item)}. ` : ""}${escapeHtml(x.label)}</option>`)
        .join("")
    : "";
  return `<div class="bc-rev-form" data-rev-form="${c.id}|${escapeHtml(chave)}">
    ${itemOpts ? `<label class="bc-rev-mot">Enquadramento no barema <select class="form-select" data-rev-item>${itemOpts}</select></label>` : ""}
    <label>Pontuação da banca <input class="form-input" type="number" min="0" step="0.01" data-rev-pts value="${it.revisado ? it.pts : ""}" placeholder="${fmtPts(it.revisado ? it.ptsBarema : it.pts)}"/></label>
    <label class="bc-rev-mot">Justificativa (vai para a ata) <input class="form-input" data-rev-mot value="${escapeHtml(it.motivo || "")}" placeholder="Ex.: periódico sem revisão por pares / item reenquadrado"/></label>
    <span class="bc-hint">Pelo barema: ${fmtPts(it.revisado ? it.ptsBarema : it.pts)}. Use 0 (ou Glosar) para desconsiderar o item.</span>
    <div class="bc-rev-acts">
      <button type="button" class="btn btn-primary btn-sm" data-rev-ok>Salvar</button>
      <button type="button" class="btn btn-secondary btn-sm" data-rev-glosar title="Zerar pontuação deste item">✕ Glosar (0 pts)</button>
      ${it.revisado || it.reclassificado ? `<button type="button" class="btn btn-secondary btn-sm" data-rev-del>↺ Voltar ao barema</button>` : ""}
      <button type="button" class="btn btn-secondary btn-sm" data-rev-cancel>Cancelar</button>
    </div>
  </div>`;
}

/** Pontos do item: o do barema riscado quando a banca revisou. */
export function ptsHtml(it) {
  return it.revisado
    ? `<s class="muted" title="Pontuação pelo barema">${fmtPts(it.ptsBarema)}</s> <b class="bc-rev-pts" title="Pontuação revisada pela banca">${fmtPts(it.pts)}</b>`
    : `<b>${fmtPts(it.pts)}</b>`;
}

/** Linha de um registro pontuado em lista (aba Detalhamento das notas). */
export function itemRevisavel(st, c, it) {
  const editando = st.editRev === `${c.id}|${chaveItem(it)}`;
  return `<li class="${it.revisado ? "bc-li-rev" : ""}">
    <span class="muted">${it.ano || ""}</span> ${escapeHtml(it.titulo || "(sem título)")} ${ptsHtml(it)}
    ${it.note ? `<span class="bc-hint">(${escapeHtml(it.note)})</span>` : ""}
    ${it.rec?.path ? `<button type="button" class="rb-link" data-ver="${c.id}|${escapeHtml(it.category)}|${it.rec.id}">📎 comprovante</button>` : botaoLink(it.rec || {}, "🔗 link") || `<span class="bc-err">sem comprovante</span>`}
    ${editando ? "" : `<button type="button" class="rb-link bc-rev-btn" data-rev="${c.id}|${escapeHtml(chaveItem(it))}">✏️ ${it.revisado ? "rever nota" : "editar nota"}</button>`}
    ${it.revisado && !editando ? `<div class="bc-rev-motivo">✏️ Revisado pela banca${it.motivo ? `: ${escapeHtml(it.motivo)}` : ""}</div>` : ""}
    ${editando ? formRevisao(c, it) : ""}
  </li>`;
}

/**
 * Liga os botões de revisão e de comprovante dentro de `root`.
 * `depois()` redesenha quem chamou (a aba ou a janela).
 */
export function bindRevisoes(root, { st, proc, view, salvar, depois }) {
  root.querySelectorAll("[data-rev]").forEach((b) =>
    b.addEventListener("click", (e) => {
      e.preventDefault();
      st.editRev = b.dataset.rev;
      depois();
      root.querySelector("[data-rev-pts]")?.focus();
    })
  );
  const form = root.querySelector("[data-rev-form]");
  if (form) {
    const [cid, ...resto] = form.dataset.revForm.split("|");
    const chave = resto.join("|");
    const gravar = (valor) => {
      proc.revisoes ||= {};
      const doCand = (proc.revisoes[cid] ||= {});
      if (valor == null) delete doCand[chave];
      else doCand[chave] = valor;
      st.editRev = null;
      salvar();
      depois();
    };
    form.querySelector("[data-rev-ok]")?.addEventListener("click", () => {
      const rawPts = form.querySelector("[data-rev-pts]").value;
      const itemSel = form.querySelector("[data-rev-item]")?.value || "";
      const v = rawPts.trim() === "" && itemSel ? null : numBr(rawPts);
      const motivo = form.querySelector("[data-rev-mot]").value.trim();
      if (rawPts.trim() !== "" && (v == null || v < 0)) return showToast("Informe a pontuação da banca (0 ou mais).", "error");
      if (v == null && !itemSel) return showToast("Informe a pontuação da banca (0 ou mais).", "error");
      if (!motivo && !window.confirm("Salvar a revisão sem justificativa? Ela aparece na ata.")) return;
      gravar({ ...(v != null ? { pts: v } : {}), ...(itemSel ? { itemKey: itemSel } : {}), motivo });
    });
    form.querySelector("[data-rev-glosar]")?.addEventListener("click", () => {
      const motivo = form.querySelector("[data-rev-mot]").value.trim() || "Desconsiderado pela banca";
      gravar({ pts: 0, motivo });
    });
    form.querySelector("[data-rev-del]")?.addEventListener("click", () => gravar(null));
    form.querySelector("[data-rev-cancel]")?.addEventListener("click", () => {
      st.editRev = null;
      depois();
    });
    form.querySelectorAll("input").forEach((i) =>
      i.addEventListener("keydown", (e) => {
        if (e.key === "Enter") form.querySelector("[data-rev-ok]").click();
        if (e.key === "Escape") {
          e.stopPropagation();
          form.querySelector("[data-rev-cancel]").click();
        }
      })
    );
  }
  root.querySelectorAll("[data-ver]").forEach((b) =>
    b.addEventListener("click", () => {
      const [cid, cat, rid] = b.dataset.ver.split("|");
      const c = proc.candidatos.find((x) => x.id === cid);
      const rec = (st.regs[cid]?.[cat] || []).find((r) => String(r.id) === rid);
      if (!rec || !view.previewer) return;
      // o comprovante está na pasta do candidato, dentro da pasta de dados
      view.previewer.open({ ...rec, id: `${cid}:${cat}:${rid}`, path: `${c.pasta}\\${rec.path}` });
    })
  );
}

// =====================================================================
// Janela "Detalhar currículo"
// =====================================================================

const ROOT_ID = "bc-cv-root";

/**
 * Abre a janela do currículo do candidato `cid`.
 * ctx: { view, st, proc, linha(cid) → linha pontuada { c, sc, regs }, salvar(), aoMudar() }
 */
export function abrirCurriculo(ctx, cid) {
  const { st } = ctx;
  st.cv = { cid, q: "", filtro: "todos" };
  let root = document.getElementById(ROOT_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = ROOT_ID;
    document.body.appendChild(root);
  }
  const onKey = (e) => {
    if (e.key !== "Escape" || !st.cv) return;
    if (ctx.view.previewer?.isOpen?.()) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "") && document.activeElement.closest(`#${ROOT_ID}`)) {
      document.activeElement.blur();
      return;
    }
    fechar();
  };
  const fechar = () => {
    st.cv = null;
    st.cvFechar = null;
    st.editRev = null;
    root.innerHTML = "";
    document.removeEventListener("keydown", onKey, true);
    ctx.aoMudar();
  };
  // fase de captura: roda antes do atalho do visualizador, que então fecha só o comprovante
  document.addEventListener("keydown", onKey, true);
  st.cvFechar = fechar;
  desenhar(ctx, root);
}

/** Redesenha a janela, se estiver aberta (ex.: depois de carregar métricas). */
export function atualizarCurriculo(ctx) {
  const root = document.getElementById(ROOT_ID);
  if (root && ctx.st.cv) desenhar(ctx, root);
}

/** Motivo de um registro não ter pontuado. */
function motivoNaoPontuado(barema, proc, cat, rec) {
  const regras = barema.rules.filter((r) => categoriasDe(r).includes(cat));
  if (!regras.length) return "categoria não pontuada pelo barema";
  if (proc.soComprovante && !recordHasProof(rec)) return "sem comprovante";
  if (regras.some((r) => matchesRule(rec, r))) return "fora do período do processo";
  return "não se enquadra em nenhum item";
}

const catNome = (cat) => CATEGORY_SCHEMAS[cat]?.name || cat;
const subtitulo = (rec) => [rec.tipo, rec.journal, rec.instituicao, rec.horas ? `${rec.horas} h` : ""].filter(Boolean).join(" · ");
const textoBusca = (rec) => [rec.titulo, rec.descricao, rec.disciplina, rec.tipo, rec.journal, rec.instituicao, rec.ano].filter(Boolean).join(" ").toLowerCase();

function qualisCell(rec) {
  const m = rec.metricas || {};
  const dica = [m.declarado ? `Declarado no currículo: ${m.declarado}` : "Sem Qualis no currículo", m.capes ? `Tabela oficial da CAPES: ${m.capes}` : "Fora da tabela da CAPES importada", m.qualisFonte === "banca" ? `Definido pela banca: ${m.qualis}` : ""].filter(Boolean).join("\n");
  const diff = m.capes && m.declarado && m.capes !== m.declarado;
  return `<span class="bcw-q" title="${escapeHtml(dica)}">${m.qualis ? `<b class="bcw-qb">${escapeHtml(m.qualis)}</b>` : `<span class="muted">—</span>`}${m.qualisFonte ? `<small class="bcw-src ${m.qualisFonte}">${{ banca: "banca", capes: "CAPES", declarado: "declarado" }[m.qualisFonte]}</small>` : ""}${diff ? `<small class="bcw-diff">decl. ${escapeHtml(m.declarado)}</small>` : ""}</span>`;
}

/** Linha de um artigo, com as métricas da revista. */
function linhaArtigo(st, c, it, rec, pontuado, motivo = "", barema = null) {
  const m = rec.metricas || {};
  const chave = chaveGravar(rec, { issn: m.issn });
  const rv = (chave && st.fi[chave]) || {};
  const links = linksBusca(rec.journal, m.issn);
  // DOI no identificador (que também pode guardar nome de arquivo) ou colado como URL
  const doi = (String(rec.identifier || rec.doi || "").trim().match(/10\.\d{4,9}\/\S+/) || [])[0] || "";
  const editando = pontuado && st.editRev === `${c.id}|${chaveItem(it)}`;
  return `<tr class="${it?.revisado ? "bc-li-rev" : ""}">
    <td class="num">${escapeHtml(String(rec.ano ?? ""))}</td>
    <td class="bcw-tit"><div>${escapeHtml(rec.titulo || "(sem título)")}</div>
      <small class="muted">${escapeHtml(rec.journal || "revista não informada")}${m.issn ? ` · ISSN ${escapeHtml(m.issn)}` : ""}</small>
      ${doi ? `<div><small class="muted">DOI <button type="button" class="mt-link" data-open-url="https://doi.org/${escapeHtml(doi)}" title="Abrir o artigo pelo DOI">${escapeHtml(doi)}</button></small></div>` : ""}
      ${it?.revisado && !editando ? `<div class="bc-rev-motivo">✏️ Revisado pela banca${it.motivo ? `: ${escapeHtml(it.motivo)}` : ""}</div>` : ""}
      ${it?.note ? `<div class="bc-hint">${escapeHtml(it.note)}</div>` : ""}
      ${motivo ? `<div class="bc-hint">${escapeHtml(motivo)}</div>` : ""}</td>
    <td>${qualisCell(rec)}
      <select class="form-select bcw-qsel" data-rq="${escapeHtml(chave || "")}" ${chave ? "" : "disabled"} title="Qualis definido pela banca para esta revista (vale para todos os candidatos)">
        <option value="">auto</option>${QUALIS.map((q) => `<option ${rv.qualis === q ? "selected" : ""}>${q}</option>`).join("")}
      </select></td>
    <td class="num">${m.percentil != null ? `<span class="cs-q ${m.percentil >= 75 ? "q1" : m.percentil >= 50 ? "q2" : m.percentil >= 25 ? "q3" : "q4"}" title="${escapeHtml(m.area || "")}">${m.percentil}</span>` : m.foraScopus ? `<small class="muted">fora do Scopus</small>` : `<span class="muted">—</span>`}</td>
    <td class="num">${m.citescore != null ? (m.url ? `<button type="button" class="mt-link" data-open-url="${escapeHtml(m.url)}" title="Abrir a revista no Scopus">${fmtN(m.citescore, 1)}</button>` : fmtN(m.citescore, 1)) : `<span class="muted">—</span>`}</td>
    <td class="num">${m.sjr != null ? fmtN(m.sjr, 3) : `<span class="muted">—</span>`}</td>
    <td class="num bcw-fi"><input class="form-input" type="number" step="0.001" min="0" data-rfi="${escapeHtml(chave || "")}" value="${rv.fi ?? ""}" placeholder="${rv.oa2 != null ? fmtN(rv.oa2, 2) : "—"}" ${chave ? "" : "disabled"} title="Fator de impacto (JCR) da revista; vale para todos os candidatos${rv.oa2 != null ? `\nOpenAlex (média de citações em 2 anos): ${fmtN(rv.oa2, 3)}` : ""}"/>
      ${m.fi != null && rv.fi == null ? `<small class="bcw-src">${escapeHtml(m.fiFonte || "")}</small>` : ""}</td>
    <td class="num">${pontuado ? ptsHtml(it) : `<span class="muted">—</span>`}</td>
    <td class="bcw-acts">
      ${rec.path ? `<button type="button" class="rb-link" data-ver="${c.id}|producoes|${rec.id}" title="Ver o comprovante">📎</button>` : botaoLink(rec) || `<span class="bc-err" title="Sem comprovante">✕</span>`}
      ${pontuado && !editando ? `<button type="button" class="rb-link" data-rev="${c.id}|${escapeHtml(chaveItem(it))}" title="${it.revisado ? "Rever a nota" : "Editar a nota"}">✏️</button>` : ""}
      <span class="bcw-busca"><button type="button" class="rb-link" title="Buscar a revista">🔎</button><span class="bcw-busca-menu">
        <button type="button" data-open-url="${escapeHtml(links.jcr)}">Fator de impacto (JCR)</button>
        <button type="button" data-open-url="${escapeHtml(links.scimago)}">SCImago (SJR, quartil)</button>
        <button type="button" data-open-url="${escapeHtml(links.sucupira)}">Qualis (Sucupira)</button>
      </span></span>
    </td>
  </tr>${editando ? `<tr class="bcw-rev-tr"><td colspan="9">${formRevisao(c, it, barema)}</td></tr>` : ""}`;
}

/** Linha de um registro comum. */
function linhaRegistro(st, c, cat, rec, it, motivo, barema = null) {
  const editando = it && st.editRev === `${c.id}|${chaveItem(it)}`;
  return `<tr class="${it?.revisado ? "bc-li-rev" : ""}">
    <td class="num">${escapeHtml(String(rec.ano ?? ""))}${rec.ano_fim && rec.ano_fim !== rec.ano ? `–${escapeHtml(String(rec.ano_fim))}` : ""}</td>
    <td class="bcw-tit"><div>${escapeHtml(rec.titulo || rec.descricao || rec.disciplina || rec.instituicao || "(sem título)")}</div>
      <small class="muted">${escapeHtml(subtitulo(rec))}</small>
      ${it?.revisado && !editando ? `<div class="bc-rev-motivo">✏️ Revisado pela banca${it.motivo ? `: ${escapeHtml(it.motivo)}` : ""}</div>` : ""}
      ${it?.note ? `<div class="bc-hint">${escapeHtml(it.note)}</div>` : ""}
      ${motivo ? `<div class="bc-hint">${escapeHtml(motivo)}</div>` : ""}</td>
    <td class="num">${it ? `${ptsHtml(it)}${it.anos != null ? `<div class="bc-hint">${it.anos} ano(s)</div>` : ""}` : `<span class="muted">—</span>`}</td>
    <td class="bcw-acts">
      ${rec.path ? `<button type="button" class="rb-link" data-ver="${c.id}|${escapeHtml(cat)}|${rec.id}" title="Ver o comprovante">📎</button>` : botaoLink(rec) || `<span class="bc-err" title="Sem comprovante">✕</span>`}
      ${it && !editando ? `<button type="button" class="rb-link" data-rev="${c.id}|${escapeHtml(chaveItem(it))}" title="${it.revisado ? "Rever a nota" : "Editar a nota"}">✏️</button>` : ""}
    </td>
  </tr>${editando ? `<tr class="bcw-rev-tr"><td colspan="4">${formRevisao(c, it, barema)}</td></tr>` : ""}`;
}

const cabArtigos = `<tr><th class="num">Ano</th><th>Artigo / revista</th><th>Qualis</th><th class="num" title="Percentil CiteScore (Scopus) na melhor área">Percentil</th><th class="num">CiteScore</th><th class="num">SJR</th><th class="num" title="Fator de impacto (JCR). Em cinza, a média de citações em 2 anos da OpenAlex (referência)">FI (JCR)</th><th class="num">Pontos</th><th></th></tr>`;
const cabRegistros = `<tr><th class="num">Ano</th><th>Registro</th><th class="num">Pontos</th><th></th></tr>`;

function desenhar(ctx, root) {
  const { st, proc, view } = ctx;
  const cv = st.cv;
  const l = ctx.linha(cv.cid);
  const c = l?.c;
  if (!c) return st.cvFechar?.();
  const rolagem = root.querySelector(".bcw-main")?.scrollTop || 0;
  const regs = l.regs || {};
  const sc = l.sc;
  const barema = ctx.barema();
  const q = cv.q.trim().toLowerCase();
  const passa = (rec, it) => {
    if (q && !textoBusca(rec).includes(q)) return false;
    if (cv.filtro === "revisados") return Boolean(it?.revisado);
    if (cv.filtro === "sem") return !temComprovante(rec);
    if (cv.filtro === "pontuados") return Boolean(it);
    if (cv.filtro === "nao") return !it;
    return true;
  };

  // itens pontuados por critério
  const pontuados = new Set((sc?.items || []).map((it) => chaveItem(it)));
  const secoes = [];
  const nav = [];
  for (const g of sc?.groups || []) {
    const regrasHtml = [];
    const navR = [];
    // consolida critérios que compartilham o mesmo código de item dentro do grupo
    const unif = new Map();
    for (const r of g.rules) {
      const k = itemKeyOf(r);
      const prev = unif.get(k);
      if (!prev) unif.set(k, { ...r, _ids: new Set([r.id]) });
      else {
        prev.qtd += r.qtd;
        prev.pts += r.pts;
        prev._ids.add(r.id);
      }
    }
    for (const r of unif.values()) {
      const its = (sc.items || []).filter((x) => r._ids.has(x.ruleId) && passa(x.rec, x));
      if (!its.length) continue;
      const artigos = its.every((x) => x.category === "producoes" && ehArtigo(x.rec));
      const anchor = `bcw-r-${r.id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
      // o rótulo pode já trazer o código ("1. Trabalhos completos"): mostra o código uma vez só
      const rotulo = labelSemCodigo(r.label, r.item);
      navR.push(`<a href="#${anchor}" data-ancora="${anchor}"><span>${escapeHtml(r.item ? `${r.item}. ` : "")}${escapeHtml(rotulo)}</span><b>${fmtPts(r.pts)}</b></a>`);
      regrasHtml.push(`<section class="bcw-sec" id="${anchor}">
        <div class="bcw-sec-h"><b>${r.item ? `<span class="bcw-cod">${escapeHtml(r.item)}</span>` : ""}${escapeHtml(rotulo)}</b>
          <span class="muted">${r.qtd} registro(s) × ${fmtPts(r.weight)}${r.cap != null ? ` · teto ${fmtPts(r.cap)}` : ""}</span><b class="bcw-pts">${fmtPts(r.pts)}</b></div>
        <div class="tl-table"><table class="data-table bcw-table ${artigos ? "bcw-art" : ""}"><thead>${artigos ? cabArtigos : cabRegistros}</thead><tbody>
          ${its.map((it) => (artigos ? linhaArtigo(st, c, it, it.rec, true, "", barema) : linhaRegistro(st, c, it.category, it.rec, it, "", barema))).join("")}
        </tbody></table></div>
      </section>`);
    }
    if (!regrasHtml.length) continue;
    nav.push(`<div class="bcw-nav-g"><div class="bcw-nav-gh"><span>${escapeHtml(g.name)}</span><b>${fmtPts(g.pts)}</b></div>${navR.join("")}</div>`);
    secoes.push(`<div class="bcw-grp"><div class="bcw-grp-h"><b>${escapeHtml(g.name)}</b><span>${fmtPts(g.pts)}${g.groupCap != null ? ` <small>(teto ${fmtPts(g.groupCap)})</small>` : ""}</span></div>${regrasHtml.join("")}</div>`);
  }

  // registros que não pontuaram, por categoria
  const naoHtml = [];
  const naoNav = [];
  let nNao = 0;
  if (barema && cv.filtro !== "pontuados" && cv.filtro !== "revisados") {
    for (const [cat, rows] of Object.entries(regs)) {
      const resto = (rows || []).filter((rec) => !pontuados.has(`${cat}:${rec.id}`) && passa(rec, null));
      if (!resto.length) continue;
      nNao += resto.length;
      const anchor = `bcw-n-${cat.replace(/[^A-Za-z0-9_-]/g, "_")}`;
      naoNav.push(`<a href="#${anchor}" data-ancora="${anchor}"><span>${escapeHtml(catNome(cat))}</span><small>${resto.length}</small></a>`);
      naoHtml.push(`<details class="bcw-sec bcw-nao" id="${anchor}" ${st.cvAbertos?.has(cat) ? "open" : ""} data-nao="${escapeHtml(cat)}">
        <summary class="bcw-sec-h"><b>${escapeHtml(catNome(cat))}</b><span class="muted">${resto.length} registro(s) não pontuado(s)</span></summary>
        <div class="tl-table"><table class="data-table bcw-table"><thead>${cat === "producoes" ? cabArtigos : cabRegistros}</thead><tbody>
          ${resto
            .map((rec) =>
              cat === "producoes" && ehArtigo(rec)
                ? linhaArtigo(st, c, null, rec, false, motivoNaoPontuado(barema, proc, cat, rec))
                : cat === "producoes"
                  ? `<tr><td class="num">${escapeHtml(String(rec.ano ?? ""))}</td><td class="bcw-tit" colspan="6"><div>${escapeHtml(rec.titulo || "(sem título)")}</div><small class="muted">${escapeHtml(subtitulo(rec))}</small><div class="bc-hint">${escapeHtml(motivoNaoPontuado(barema, proc, cat, rec))}</div></td><td class="num"><span class="muted">—</span></td><td class="bcw-acts">${rec.path ? `<button type="button" class="rb-link" data-ver="${c.id}|${escapeHtml(cat)}|${rec.id}">📎</button>` : `<span class="bc-err">✕</span>`}</td></tr>`
                  : linhaRegistro(st, c, cat, rec, null, motivoNaoPontuado(barema, proc, cat, rec))
            )
            .join("")}
        </tbody></table></div>
      </details>`);
    }
  }
  if (naoNav.length) nav.push(`<div class="bcw-nav-g"><div class="bcw-nav-gh"><span>Não pontuados</span><b>${nNao}</b></div>${naoNav.join("")}</div>`);

  const nArt = (regs.producoes || []).filter(ehArtigo).length;
  const semMet = (regs.producoes || []).filter((r) => ehArtigo(r) && r.metricas && r.metricas.percentil == null && r.metricas.citescore == null && !r.metricas.foraScopus && r.metricas.issn).length;
  const total = l.total ?? sc?.totalCapped ?? 0;
  root.innerHTML = `<div class="bcw-bg" data-cv-fechar></div>
  <section class="bcw" role="dialog" aria-label="Currículo de ${escapeHtml(c.nome)}">
    <header class="bcw-head">
      <div class="bcw-title"><b>🔍 ${escapeHtml(c.nome)}</b><small class="muted">${escapeHtml(c.arquivo || "")} · ${c.registros} registros · ${c.arquivos} comprovantes · barema ${escapeHtml(barema?.name || "—")}</small></div>
      <div class="bcw-total"><span>Pontuação</span><b>${c.ausente ? "ausente" : fmtPts(total)}</b>${l.revisados?.length ? `<small>${l.revisados.length} nota(s) revisada(s)</small>` : ""}</div>
      ${c.pdf ? `<button type="button" class="btn btn-secondary btn-sm" data-cv-pdf>📄 PDF do currículo</button>` : ""}
      <button type="button" class="btn-close-modal" data-cv-fechar aria-label="Fechar">&times;</button>
    </header>
    <div class="bcw-tools">
      <input class="form-input bcw-search" type="search" placeholder="Buscar nos registros…" value="${escapeHtml(cv.q)}" data-cv-q/>
      <div class="seg">${[["todos", "Todos"], ["pontuados", "Pontuados"], ["nao", "Não pontuados"], ["revisados", "Revisados"], ["sem", "Sem comprovante"]].map(([k, t]) => `<button type="button" data-cv-f="${k}" class="${cv.filtro === k ? "on" : ""}">${t}</button>`).join("")}</div>
    </div>
    ${nArt ? `<div class="bcw-met">
      <b>📰 Revistas dos ${nArt} artigo(s)</b>
      <button type="button" class="btn btn-secondary btn-sm" data-cv="scopus" ${st.buscandoMet ? "disabled" : ""} title="Consulta no Scopus o CiteScore, o percentil e o SJR das revistas ainda não consultadas (precisa da chave da Elsevier, em Ferramentas › CiteScore)">${st.buscandoMet === "scopus" ? "Consultando o Scopus…" : `📈 Buscar CiteScore / percentil${semMet ? ` (${semMet})` : ""}`}</button>
      <button type="button" class="btn btn-secondary btn-sm" data-cv="openalex" ${st.buscandoMet ? "disabled" : ""} title="Busca na OpenAlex (aberta) a média de citações em 2 anos das revistas: a mesma conta do fator de impacto do JCR, sobre outra base. Serve de referência.">${st.buscandoMet === "openalex" ? "Consultando a OpenAlex…" : "📊 FI de referência (OpenAlex)"}</button>
      <label class="rb-switch"><input type="checkbox" data-cv-fioa ${proc.fiOpenAlex ? "checked" : ""}/><i></i><span>Sem FI informado, usar o da OpenAlex</span></label>
      <label class="bcw-qf">Qualis usado <select class="form-select" data-cv-qf>
        <option value="oficial" ${proc.qualisFonte !== "declarado" ? "selected" : ""}>tabela oficial da CAPES (ou o declarado)</option>
        <option value="declarado" ${proc.qualisFonte === "declarado" ? "selected" : ""}>declarado pelo candidato</option>
      </select></label>
      <small class="bc-hint">O FI (JCR) e o Qualis definidos aqui valem para a revista em todos os candidatos e entram nos itens do barema que filtram por eles. 🔎 em cada artigo busca a revista no JCR, no SCImago e no Sucupira.</small>
    </div>` : ""}
    <div class="bcw-body">
      <nav class="bcw-nav">
        ${nav.join("") || `<p class="muted">Nada encontrado.</p>`}
        <div class="bcw-cand">
          <label class="rb-switch"><input type="checkbox" data-crev ${c.revisado && !c.ausente ? "checked" : ""}/><i></i><span><b>Currículo revisado</b> pela banca${c.revisado && c.revisadoEm ? ` <small class="muted">(${escapeHtml(c.revisadoEm.split("-").reverse().join("/"))})</small>` : ""}</span></label>
          <label class="rb-switch"><input type="checkbox" data-aus="${c.id}" ${c.ausente ? "checked" : ""}/><i></i><span>Ausente / desclassificado</span></label>
          <small class="bc-hint">A ata só é emitida quando todos os candidatos estão com o currículo revisado ou ausentes.</small>
          <label class="rb-field"><span>Nome do candidato</span><input class="form-input" data-cnome="${c.id}" value="${escapeHtml(c.nome)}"/></label>
          <label class="rb-field"><span>Observação da banca (vai para a ata)</span><textarea class="form-textarea" rows="3" data-cobs="${c.id}">${escapeHtml(c.obs || "")}</textarea></label>
          <small class="bc-hint">Pacote gerado em ${escapeHtml(c.criado || "—")} (versão ${escapeHtml(c.versao || "—")}).</small>
          <button type="button" class="btn btn-secondary btn-sm" data-rm="${c.id}">🗑️ Remover do processo</button>
        </div>
      </nav>
      <main class="bcw-main">
        ${!barema ? `<div class="bc-warn">⚠️ Escolha o barema na aba Processo.</div>` : ""}
        ${l.carregando ? `<div class="loading-state" style="display:flex;padding:40px 0"><div class="spinner"></div></div>` : ""}
        ${secoes.join("")}
        ${naoHtml.length ? `<h4 class="bc-h bcw-nao-h">Registros não pontuados neste barema</h4>${naoHtml.join("")}` : ""}
        ${!secoes.length && !naoHtml.length && !l.carregando ? `<p class="muted">Nenhum registro com esse filtro.</p>` : ""}
      </main>
    </div>
  </section>`;
  const main = root.querySelector(".bcw-main");
  if (main) main.scrollTop = rolagem;
  ligar(ctx, root, c);
}

function ligar(ctx, root, c) {
  const { st, proc, view } = ctx;
  const redesenhar = () => desenhar(ctx, root);
  // a aba da banca redesenha a janela junto; fora dela, só a janela
  const mudou = () => {
    if (!ctx.aoMudar()) redesenhar();
  };
  root.querySelectorAll("[data-cv-fechar]").forEach((b) => b.addEventListener("click", () => st.cvFechar?.()));
  root.querySelector("[data-cv-pdf]")?.addEventListener("click", () => view.previewer?.open({ id: `pdf:${c.id}`, path: c.pdf, file: `Currículo – ${c.nome}.pdf` }));
  const busca = root.querySelector("[data-cv-q]");
  busca?.addEventListener("input", () => {
    clearTimeout(st.cvT);
    st.cvT = setTimeout(() => {
      st.cv.q = busca.value;
      redesenhar();
      const b2 = root.querySelector("[data-cv-q]");
      b2?.focus();
      b2?.setSelectionRange(b2.value.length, b2.value.length);
    }, 200);
  });
  root.querySelectorAll("[data-cv-f]").forEach((b) =>
    b.addEventListener("click", () => {
      st.cv.filtro = b.dataset.cvF;
      redesenhar();
    })
  );
  root.querySelectorAll("[data-ancora]").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const alvo = root.querySelector(`#${a.dataset.ancora}`);
      if (alvo?.tagName === "DETAILS") alvo.open = true;
      alvo?.scrollIntoView({ behavior: "smooth", block: "start" });
    })
  );
  st.cvAbertos ||= new Set();
  root.querySelectorAll("details[data-nao]").forEach((d) => d.addEventListener("toggle", () => (d.open ? st.cvAbertos.add(d.dataset.nao) : st.cvAbertos.delete(d.dataset.nao))));
  root.querySelectorAll("[data-open-url]").forEach((b) =>
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      api.openUrl(b.dataset.openUrl).catch((err) => showToast(String(err), "error"));
    })
  );
  bindRevisoes(root, { st, proc, view, salvar: ctx.salvar, depois: mudou });

  // dados da revista (valem para todos os candidatos)
  const gravarRevista = (chave, campo, valor) => {
    if (!chave) return;
    const atual = { ...(st.fi[chave] || {}) };
    if (valor == null || valor === "") delete atual[campo];
    else atual[campo] = valor;
    if (campo === "fi") {
      if (valor == null || valor === "") delete atual.fonte;
      else atual.fonte = "informado (JCR)";
    }
    if (Object.keys(atual).length) st.fi[chave] = atual;
    else delete st.fi[chave];
    salvarFi(st.fi).catch((e) => showToast(`Erro ao salvar: ${e}`, "error"));
    mudou();
  };
  root.querySelectorAll("[data-rfi]").forEach((i) =>
    i.addEventListener("change", () => {
      const v = numBr(i.value);
      if (i.value.trim() !== "" && (v == null || v < 0)) return showToast("Fator de impacto inválido.", "error");
      gravarRevista(i.dataset.rfi, "fi", v);
    })
  );
  root.querySelectorAll("[data-rq]").forEach((s) => s.addEventListener("change", () => gravarRevista(s.dataset.rq, "qualis", s.value || null)));
  root.querySelector("[data-cv-fioa]")?.addEventListener("change", (e) => {
    proc.fiOpenAlex = e.target.checked;
    ctx.salvar();
    mudou();
  });
  root.querySelector("[data-cv-qf]")?.addEventListener("change", (e) => {
    proc.qualisFonte = e.target.value;
    ctx.salvar();
    mudou();
  });
  root.querySelector('[data-cv="scopus"]')?.addEventListener("click", async () => {
    const k = await api.citescoreKeyStatus?.().catch(() => null);
    if (k && !k.configurada) return showToast("Configure a chave da API da Elsevier em Ferramentas › CiteScore (Scopus) para consultar o percentil e o CiteScore.", "info", 8000);
    st.buscandoMet = "scopus";
    redesenhar();
    try {
      const r = await api.bancaCitescoreFetch(proc.id, [c.id]);
      showToast(r.erro ? `Consulta interrompida: ${r.erro}` : `${r.consultadas} revista(s) consultada(s): ${r.encontradas} no Scopus, ${r.nao_encontradas} fora.${r.sem_percentil ? " A chave não dá acesso ao percentil." : ""}`, r.erro ? "error" : "success", 8000);
      await ctx.recarregarMetricas();
    } catch (e) {
      showToast(`Erro ao consultar o Scopus: ${e}`, "error", 8000);
    } finally {
      st.buscandoMet = null;
      mudou();
    }
  });
  root.querySelector('[data-cv="openalex"]')?.addEventListener("click", async () => {
    const regs = ctx.linha(c.id)?.regs?.producoes || [];
    const porIssn = new Map();
    for (const r of regs.filter(ehArtigo)) {
      const issn = r.metricas?.issn;
      if (issn && !porIssn.has(issn)) porIssn.set(issn, chaveGravar(r, { issn }));
    }
    if (!porIssn.size) return showToast("Nenhum artigo tem ISSN para consultar.", "info");
    st.buscandoMet = "openalex";
    redesenhar();
    try {
      const res = await api.bancaOpenalexRevistas([...porIssn.keys()]);
      let n = 0;
      for (const x of res || []) {
        const chave = porIssn.get(x.issn);
        if (!chave || x.fi2 == null) continue;
        st.fi[chave] = { ...(st.fi[chave] || {}), oa2: Math.round(x.fi2 * 1000) / 1000, ...(x.nome && !st.fi[chave]?.nome ? { nome: x.nome } : {}) };
        n++;
      }
      await salvarFi(st.fi);
      showToast(`${n} de ${porIssn.size} revista(s) encontradas na OpenAlex.`, "success");
    } catch (e) {
      showToast(`Erro ao consultar a OpenAlex: ${e}`, "error");
    } finally {
      st.buscandoMet = null;
      mudou();
    }
  });

  // dados do candidato
  root.querySelector("[data-crev]")?.addEventListener("change", (e) => {
    c.revisado = e.target.checked;
    c.revisadoEm = c.revisado ? new Date().toISOString().slice(0, 10) : null;
    if (c.revisado) c.ausente = false;
    ctx.salvar();
    mudou();
  });
  root.querySelector("[data-aus]")?.addEventListener("change", (e) => {
    c.ausente = e.target.checked;
    if (c.ausente) {
      c.revisado = false;
      c.revisadoEm = null;
    }
    ctx.salvar();
    mudou();
  });
  root.querySelector("[data-cnome]")?.addEventListener("change", (e) => {
    c.nome = e.target.value.trim() || "Candidato";
    ctx.salvar();
    mudou();
  });
  root.querySelector("[data-cobs]")?.addEventListener("input", (e) => {
    c.obs = e.target.value;
    clearTimeout(st.saveT);
    st.saveT = setTimeout(() => ctx.salvar(), 400);
  });
  root.querySelector("[data-rm]")?.addEventListener("click", async () => {
    if (!window.confirm(`Remover ${c.nome} deste processo? Os arquivos importados do candidato são apagados.`)) return;
    await api.bancaRemover(proc.id, c.id).catch((e) => showToast(String(e), "error"));
    proc.candidatos = proc.candidatos.filter((x) => x.id !== c.id);
    delete st.regs[c.id];
    await ctx.salvar();
    st.cvFechar?.();
  });
}
