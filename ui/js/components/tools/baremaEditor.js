// Cadastro de baremas: criar, editar, duplicar, importar e exportar tabelas de pontuação
// (progressão, promoção, PQ, concursos, seleções, editais...). Os baremas salvos aqui são usados
// pelo Simulador de Pontuação, pelo gerador de comprovantes e pela Banca avaliadora.
//
// Um barema tem: dados gerais (nome, descrição, meta, período padrão), grupos opcionais (seções
// da tabela, com teto) e itens. Cada item diz DE ONDE vêm os registros (categoria do currículo),
// QUAIS registros contam (filtros) e QUANTO vale (pontos por item, ano, semestre ou hora, com teto).

import { api } from "../../api.js";
import { CATEGORY_SCHEMAS, DEFAULT_CATEGORY_SUBFOLDERS, escapeHtml, showToast } from "../../utils.js";
import { carregarFi, comMetricas } from "../../revistas.js";
import { METRICAS_FILTRO, temFiltroMetrica, BASE_LABEL, categoriasDe, cloneGroups, cloneRules, DEFAULT_BAREMAS, isUserBarema, labelSemCodigo, matchesRule, resolveBaremas, RN114_TABELAS } from "../../scoring.js";

const TOOL_ID = "baremas";
const KEY = "score_baremas";
export const QUALIS_OPCOES = ["A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4", "B5", "C"];
const ROMANOS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
const UNIDADE = {
  item: "por registro",
  ano: "por ano de atividade",
  semestre: "por semestre de atividade",
  hora: "por hora",
  hora_semanal: "por hora semanal (h ÷ 18)",
};

// ---------- utilidades compartilhadas (também usadas pelo Simulador) ----------

/** "livro, capítulo" → regex "livro|capítulo" (termos literais, sem diferenciar maiúsculas). */
export function termsToRegex(text) {
  return String(text || "")
    .split(/[,;]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
}

/** regex → texto: "cap[íi]tulo|anais" → "capítulo, anais". */
export const regexToText = (re) =>
  String(re || "")
    .replace(/\\b|\^|\$|\(\?!.*?\)/g, "")
    .replace(/\[([^\]])[^\]]*\]/g, "$1")
    .replace(/\(([^()]*)\)\?/g, "")
    .replace(/[()?]/g, "")
    .replace(/\\(.)/g, "$1")
    .split("|")
    .join(", ");

/** Descrição legível de quais registros um item seleciona. */
export function describeMatch(m = {}) {
  if (m.fallback) return "Todos os registros da categoria (que não contaram em outro item)";
  const p = [];
  if (m.qualis) p.push(`Qualis ${m.qualis}`);
  if (m.qualisRegex) p.push(`Qualis ${qualisDe(m).join(", ")}`);
  if (m.tipoRegex) p.push(`tipo contém “${regexToText(m.tipoRegex)}”`);
  if (m.tipoNotRegex) p.push(`tipo sem “${regexToText(m.tipoNotRegex)}”`);
  if (m.textoRegex) p.push(`texto contém “${regexToText(m.textoRegex)}”`);
  if (m.textoNotRegex) p.push(`texto sem “${regexToText(m.textoNotRegex)}”`);
  if (m.campos) for (const [k, v] of Object.entries(m.campos)) p.push(/andamento/.test(v) ? "concluída" : `${k} contém “${regexToText(v)}”`);
  if (m.horasMin != null && m.horasMin !== "") p.push(`≥ ${m.horasMin} h`);
  if (m.autoresMax != null && m.autoresMax !== "") p.push(`até ${m.autoresMax} autor(es)`);
  const met = descreveMetricas(m);
  if (met) {
    // "ou": a métrica substitui o Qualis (ex.: "Qualis A1 ou FI ≥ 2")
    const iq = p.findIndex((x) => x.startsWith("Qualis "));
    if (m.combina === "ou" && iq >= 0) p[iq] = `(${p[iq]} ou ${met})`;
    else p.push(met);
  }
  return p.length ? p.join(" · ") : "Todos os registros da categoria";
}

/** Faixas de métricas da revista do item ("FI ≥ 2 · percentil 50–75"). */
function descreveMetricas(m = {}) {
  const fmt = (v) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  const curto = { fi: "FI", percentil: "percentil", citescore: "CiteScore", sjr: "SJR" };
  return METRICAS_FILTRO.map(([k, a, b]) => {
    const lo = m[a] != null && m[a] !== "" ? m[a] : null;
    const hi = m[b] != null && m[b] !== "" ? m[b] : null;
    if (lo == null && hi == null) return "";
    if (lo != null && hi != null) return `${curto[k]} ${fmt(lo)} a < ${fmt(hi)}`;
    return lo != null ? `${curto[k]} ≥ ${fmt(lo)}` : `${curto[k]} < ${fmt(hi)}`;
  })
    .filter(Boolean)
    .join(" e ");
}

/** Estratos Qualis aceitos pelo item. */
function qualisDe(m = {}) {
  if (m.qualis) return [String(m.qualis).toUpperCase()];
  if (m.qualisRegex) {
    try {
      const re = new RegExp(m.qualisRegex, "i");
      return QUALIS_OPCOES.filter((q) => re.test(q));
    } catch {
      return [];
    }
  }
  return [];
}

/** Insere o item antes do curinga "demais registros" da categoria (cada registro conta no primeiro item que atender). */
export function insertRule(rules, rule) {
  const fb = rules.findIndex((r) => r.category === rule.category && r.match?.fallback);
  if (fb >= 0) return rules.splice(fb, 0, rule);
  let last = -1;
  rules.forEach((r, i) => {
    if (r.category === rule.category) last = i;
  });
  rules.splice(last >= 0 ? last + 1 : rules.length, 0, rule);
}

export function docKind(name) {
  const e = String(name || "").toLowerCase().split(".").pop();
  if (e === "pdf") return "pdf";
  if (["doc", "docx", "odt", "rtf"].includes(e)) return "doc";
  if (["xls", "xlsx", "xlsm", "ods", "csv"].includes(e)) return "xls";
  return "arq";
}

export function fmtBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

const fmt = (n) => Number(n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const catName = (c) => CATEGORY_SCHEMAS[c]?.name || c;
const CATS = () => Object.keys(CATEGORY_SCHEMAS).filter((k) => !CATEGORY_SCHEMAS[k].legacy);
/** Nome das categorias de um item ("Patentes + Inovação"). */
const catsNome = (r) => categoriasDe(r).map((c) => catName(c)).join(" + ");
const novoId = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

// ---------- estado ----------
function baremaPorId(st, id) {
  const custom = st.custom?.[id];
  const def = DEFAULT_BAREMAS[id];
  if (custom && Array.isArray(custom.rules)) {
    return { ...(def || {}), ...custom, id, custom: !def, groups: cloneGroups(custom.groups ?? def?.groups), rules: cloneRules(custom.rules), docs: custom.docs || [] };
  }
  if (def) return { ...def, custom: false, docs: Array.isArray(custom?.docs) ? custom.docs : [], groups: cloneGroups(def.groups), rules: cloneRules(def.rules) };
  return null;
}

function abrir(st, id) {
  st.sel = id;
  st.draft = baremaPorId(st, id);
  st.dirty = false;
  st.editing = null;
}

async function persistir(st, id, dados) {
  st.custom = { ...(st.custom || {}), [id]: dados };
  await api.setSetting(KEY, st.custom);
}

/** Abre o cadastro já no barema `id` (usado pelo Simulador). */
export function openBaremaEditor(view, id) {
  const st = view.getState(TOOL_ID);
  if (id) st.pendingSel = id;
  view.open(TOOL_ID);
}

// =====================================================================
export async function renderBaremaEditor(view) {
  const st = view.state;
  if (!st.loaded) {
    st.loaded = true;
    st.custom = (await api.getSetting(KEY).catch(() => null)) || {};
    st.sel = null;
  }
  if (st.pendingSel) {
    if (!st.dirty || st.pendingSel === st.sel) abrir(st, st.pendingSel);
    st.pendingSel = null;
  }
  if (!st.sel || !baremaPorId(st, st.sel)) abrir(st, resolveBaremas(st.custom)[0]?.id);
  if (!st.records && !st.loadingRecords) {
    // registros do próprio currículo, para a prévia "quantos registros contariam neste item"
    st.loadingRecords = true;
    Promise.all([api.getAllRecords(), api.journalMetrics().catch(() => ({})), carregarFi()])
      .then(([r, met, fi]) => (st.records = comMetricas(r || {}, met, fi, { manterQualis: true })))
      .catch(() => (st.records = {}))
      .finally(() => {
        st.loadingRecords = false;
        if (view.active === TOOL_ID && st.editing) renderBaremaEditor(view);
      });
  }
  draw(view, st);
}

function draw(view, st) {
  const lista = resolveBaremas(st.custom);
  const b = st.draft;
  const padrao = lista.filter((x) => !x.custom);
  const meus = lista.filter((x) => x.custom);
  const item = (x) => `<button type="button" class="be-li ${x.id === st.sel ? "on" : ""}" data-be-sel="${escapeHtml(x.id)}">
      <span class="be-li-name">${escapeHtml(x.name)}</span>
      <span class="be-li-meta">${x.rules.length} itens${x.groups?.length ? ` · ${x.groups.length} grupos` : ""}${!x.custom && st.custom?.[x.id]?.rules ? " · personalizado" : ""}</span>
    </button>`;
  view.shell(
    "Cadastro de baremas",
    "Monte as tabelas de pontuação (progressão, PQ, concursos, seleções, editais) usadas no Simulador, no gerador de comprovantes e na Banca avaliadora",
    `<div class="be-wrap">
      <aside class="be-side">
        <div class="be-side-actions">
          <button type="button" class="btn btn-primary btn-sm" data-be="novo">➕ Novo barema</button>
          <button type="button" class="btn btn-secondary btn-sm" data-be="importar" title="Importar um barema exportado em JSON">📥 Importar</button>
          <input type="file" id="be-json" accept=".json,application/json" hidden />
        </div>
        ${meus.length ? `<div class="be-side-h">Meus baremas</div>${meus.map(item).join("")}` : ""}
        <div class="be-side-h">Modelos prontos</div>
        ${padrao.map(item).join("")}
      </aside>
      <section class="be-main">${b ? editor(st, b) : `<div class="bc-empty">Escolha ou crie um barema.</div>`}</section>
    </div>`
  );
  // a gaveta do item fica no <body>: dentro do painel (que tem animação com transform) o
  // position: fixed passaria a valer em relação ao painel e a gaveta abriria fora da tela
  let raiz = document.getElementById("be-drawer-root");
  if (st.editing) {
    if (!raiz) {
      raiz = document.createElement("div");
      raiz.id = "be-drawer-root";
      document.body.appendChild(raiz);
    }
    raiz.innerHTML = formItem(st, b);
  } else raiz?.remove();
  bind(view, st);
}

// ---------- editor do barema ----------
function editor(st, b) {
  const rn = b.mode === "rn114";
  const temGrupos = !rn && (b.groups || []).length > 0;
  const nDocs = (b.docs || []).length;
  return `
    <header class="be-head">
      <div class="be-title">
        <textarea class="be-name" data-be-f="name" rows="1" aria-label="Nome do barema">${escapeHtml(b.name)}</textarea>
        <textarea class="be-desc" data-be-f="descricao" rows="1" placeholder="Descrição (opcional): para que serve, edital, resolução…">${escapeHtml(b.descricao || "")}</textarea>
        <div class="be-badges">
          <span class="be-badge">${b.custom ? "Meu barema" : "Modelo pronto"}</span>
          ${rn ? `<span class="be-badge">Cálculo especial RN 114/UFSC</span>` : ""}
          <span class="be-badge">${b.rules.length} itens</span>
          ${st.dirty ? `<span class="be-badge warn">alterações não salvas</span>` : ""}
        </div>
      </div>
      <div class="be-actions">
        <button type="button" class="btn btn-primary btn-sm" data-be="salvar" ${st.dirty ? "" : "disabled"}>💾 Salvar</button>
        ${st.dirty ? `<button type="button" class="btn btn-secondary btn-sm" data-be="descartar">↩️ Descartar</button>` : ""}
        <details class="be-more"><summary class="btn btn-secondary btn-sm">⋯ Mais</summary>
          <div class="be-menu">
            <button type="button" data-be="renomear">✏️ Renomear barema</button>
            <button type="button" data-be="duplicar">⧉ Duplicar barema</button>
            <button type="button" data-be="exportar">📤 Exportar JSON</button>
            <button type="button" data-be="pdf">🖨 PDF da tabela</button>
            <button type="button" data-be="simular">🧮 Simular minha pontuação</button>
            ${b.custom
              ? `<button type="button" data-be="excluir" class="danger">🗑 Excluir barema</button>`
              : st.custom?.[b.id]?.rules ? `<button type="button" data-be="restaurar">↺ Restaurar o modelo original</button>` : ""}
          </div>
        </details>
      </div>
    </header>

    <div class="be-body">
    <section class="be-card">
      <h4>⚙️ Regras gerais</h4>
      <div class="be-grid">
        <label class="rb-field"><span>Meta / pontuação mínima</span><input class="form-input" type="number" step="0.5" min="0" data-be-f="goal" value="${b.goal ?? ""}" placeholder="0 = sem meta (classificatório)"/></label>
        <label class="rb-field"><span>Período padrão: de (ano)</span><input class="form-input" type="number" data-be-f="yearFrom" value="${b.yearFrom ?? ""}" placeholder="qualquer"/></label>
        <label class="rb-field"><span>até (ano)</span><input class="form-input" type="number" data-be-f="yearTo" value="${b.yearTo ?? ""}" placeholder="atual"/></label>
        ${rn ? `<label class="rb-field"><span>Semestres avaliados</span><input class="form-input" type="number" min="1" max="12" data-be-f="semesters" value="${b.semesters ?? 4}"/></label>
          <label class="rb-field"><span>Regime</span><select class="form-select" data-be-f="regime">${[["DE", "Dedicação exclusiva"], ["40", "40 horas"], ["20", "20 horas"]].map(([v, l]) => `<option value="${v}" ${String(b.regime) === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}
      </div>
      <label class="rb-switch"><input type="checkbox" data-be-f="onlyWithProof" ${b.onlyWithProof ? "checked" : ""}/><i></i><span>Pontuar só registros com comprovante anexado</span></label>
      ${rn ? "" : `<div class="be-nota">
        <label class="rb-field"><span>Nota final entre candidatos (concursos e seleções)</span>
          <select class="form-select" data-be-nota="modo">
            <option value="" ${b.nota?.modo === "faixa" ? "" : "selected"}>Sem nota: vale a pontuação</option>
            <option value="faixa" ${b.nota?.modo === "faixa" ? "selected" : ""}>Escala proporcional: menor pontuação → maior pontuação</option>
          </select></label>
        ${b.nota?.modo === "faixa" ? `<label class="rb-field be-sm"><span>Nota da menor pontuação</span><input class="form-input" type="number" step="0.1" data-be-nota="min" value="${b.nota.min ?? 7}"/></label>
          <label class="rb-field be-sm"><span>Nota da maior pontuação</span><input class="form-input" type="number" step="0.1" data-be-nota="max" value="${b.nota.max ?? 10}"/></label>
          <p class="bc-hint">Na Banca avaliadora, a maior pontuação recebe ${fmt(b.nota.max ?? 10)}, a menor ${fmt(b.nota.min ?? 7)} e as demais ficam proporcionais entre elas.</p>` : ""}
      </div>`}
      ${rn ? `<p class="bc-hint">${escapeHtml(RN114_TABELAS.ensino.name)} e ${escapeHtml(RN114_TABELAS.pesquisa.name)}: os itens geram unidades (quantidade × FM), convertidas em pontos pela Tabela 4 da resolução.</p>` : ""}
    </section>

    ${rn ? "" : `<section class="be-card">
      <div class="be-card-h"><h4>📂 Grupos</h4>
        <label class="rb-switch"><input type="checkbox" data-be="usar-grupos" ${temGrupos ? "checked" : ""}/><i></i><span>Organizar os itens em grupos (seções da tabela, com teto por grupo)</span></label>
      </div>
      ${temGrupos
        ? `<div class="be-groups">${b.groups.map((g, gi) => `<div class="be-group">
            <input class="form-input" data-be-g="name" data-gi="${gi}" value="${escapeHtml(g.name)}" aria-label="Nome do grupo"/>
            <label class="be-inline" title="Pontuação máxima do grupo">Teto <input class="form-input" type="number" step="0.5" min="0" data-be-g="cap" data-gi="${gi}" value="${g.cap ?? ""}" placeholder="—"/></label>
            <label class="be-chk" title="Conta só o item de maior pontuação do grupo (ex.: maior titulação)"><input type="checkbox" data-be-g="pick" data-gi="${gi}" ${g.pick === "max" ? "checked" : ""}/> vale só o maior</label>
            <label class="be-chk" title="O grupo ignora o período (ex.: títulos de qualquer ano)"><input type="checkbox" data-be-g="allYears" data-gi="${gi}" ${g.allYears ? "checked" : ""}/> qualquer ano</label>
            <label class="be-chk" title="Recebe as atividades dos outros grupos feitas ANTES do período (ex.: anteriores aos últimos 10 anos)"><input type="checkbox" data-be-g="before" data-gi="${gi}" ${g.before ? "checked" : ""}/> anteriores ao período</label>
            <span class="be-gn">${b.rules.filter((r) => r.group === g.id).length} itens</span>
            <button type="button" class="btn btn-secondary btn-sm" data-be-gdel="${gi}" title="Remover grupo">🗑</button>
          </div>`).join("")}
          <button type="button" class="btn btn-secondary btn-sm" data-be="add-grupo">➕ Grupo</button></div>`
        : `<p class="bc-hint">Sem grupos, os subtotais saem por categoria do currículo (Produções, Orientações…).</p>`}
    </section>`}

    <section class="be-card">
      <div class="be-card-h"><h4>📋 Itens</h4>
        <button type="button" class="btn btn-primary btn-sm" data-be="novo-item">➕ Novo item</button></div>
      <p class="bc-hint">Os itens aparecem na ordem do código, como na tabela do edital. Se um registro atender a mais de um item da mesma categoria, ele conta só no de maior <b>prioridade</b> (ajuste em ✏️ Editar). Itens com o mesmo código dividem o mesmo teto.</p>
      ${tabelaItens(b, rn, temGrupos)}
    </section>

    <section class="be-card">
      <div class="be-card-h"><h4>📎 Documentos ${nDocs ? `(${nDocs})` : ""}</h4>
        <button type="button" class="btn btn-secondary btn-sm" data-be="add-docs">➕ Anexar</button></div>
      <p class="bc-hint">Portarias, resoluções, editais e planilhas (PDF, Word ou Excel), guardados na pasta <code>baremas/</code> e incluídos no backup.</p>
      ${(b.docs || []).map((d, di) => `<div class="sc-doc">
        <span class="sc-doc-ic sc-doc-${docKind(d.name)}">${docKind(d.name).toUpperCase()}</span>
        <a href="#" data-be-doc-open="${di}">${escapeHtml(d.name)}</a>
        <span class="sc-doc-meta">${fmtBytes(d.size)}${d.addedAt ? ` · ${escapeHtml(new Date(d.addedAt).toLocaleDateString("pt-BR"))}` : ""}</span>
        <button type="button" class="btn btn-secondary btn-sm" data-be-doc-reveal="${di}" title="Mostrar na pasta">📂</button>
        <button type="button" class="btn btn-secondary btn-sm" data-be-doc-del="${di}" title="Remover">🗑</button>
      </div>`).join("")}
    </section>
    </div>`;
}

/** Pares [item, índice] na ordem do código ("1" < "2" < "10"; "2.3.1" < "2.3.10"); sem código, na ordem do barema, depois dos com código. */
export function ordemPorCodigo(pares) {
  const cmp = (a, b) => String(a).localeCompare(String(b), "pt-BR", { numeric: true, sensitivity: "base" });
  return [...pares].sort(([ra, ia], [rb, ib]) => {
    const ca = String(ra.item || "").trim(), cb = String(rb.item || "").trim();
    if (ca && cb) return cmp(ca, cb) || ia - ib;
    if (ca || cb) return ca ? -1 : 1;
    return ia - ib;
  });
}

/** Posição do item entre os da mesma categoria (1 = conta primeiro) e o total deles. */
function prioridadeDe(b, ri) {
  const cs = categoriasDe(b.rules[ri]);
  const mesmos = b.rules.map((r, i) => [r, i]).filter(([r]) => categoriasDe(r).some((c) => cs.includes(c)));
  return [mesmos.findIndex(([, i]) => i === ri) + 1, mesmos.length];
}

function tabelaItens(b, rn, temGrupos) {
  if (!b.rules.length) return `<div class="bc-empty"><p>Nenhum item ainda.</p></div>`;
  const temCodigo = b.rules.some((r) => String(r.item || "").trim());
  // seções da tabela: grupos (na ordem), tabelas da RN 114 ou categorias
  const secoes = rn
    ? ["ensino", "pesquisa"].map((t) => ({ key: t, name: RN114_TABELAS[t].name, test: (r) => (r.table === "ensino" ? "ensino" : "pesquisa") === t }))
    : temGrupos
      ? [...b.groups.map((g) => ({ key: g.id, name: g.name, cap: g.cap, test: (r) => r.group === g.id })), { key: "__outros", name: "Sem grupo", test: (r) => !b.groups.some((g) => g.id === r.group) }]
      : temCodigo
        ? [{ key: "__todos", name: "Itens da tabela", test: () => true }]
        : [...new Set(b.rules.map((r) => r.category))].map((c) => ({ key: c, name: catName(c), test: (r) => r.category === c }));
  return secoes
    .map((s, si) => {
      const idx = ordemPorCodigo(b.rules.map((r, i) => [r, i]).filter(([r]) => s.test(r)));
      if (!idx.length && s.key === "__outros") return "";
      return `<div class="be-sec">
        <div class="be-sec-h"><b>${escapeHtml(s.name)}</b><span>${idx.length} itens${s.cap != null ? ` · teto ${fmt(s.cap)}` : ""}</span></div>
        ${idx.length
          ? `<table class="data-table be-table"><tbody>${idx
            .map(([r, ri], ii) => `<tr>
              <td><div class="be-lab"><span class="be-cod">${si + 1}.${ii + 1}</span> ${escapeHtml(labelSemCodigo(r.label, r.item))}</div><div class="be-what"><span class="badge badge-tipo">${escapeHtml(catsNome(r))}</span> ${escapeHtml(describeMatch(r.match))}${r.porObra ? ` · máx. ${r.porObra} por obra` : ""}${(() => {
                const [p, n] = prioridadeDe(b, ri);
                return n > 1 ? ` <span class="be-prio" title="Se um registro atender a mais de um item de ${escapeHtml(catsNome(r))}, ele conta no de menor número de prioridade. Mude em ✏️ Editar.">prioridade ${p}/${n}</span>` : "";
              })()}</div></td>
              <td class="be-pts"><b>${fmt(r.weight)}</b> <span>${rn ? "FM" : "pts"} ${escapeHtml(UNIDADE[r.base || "item"] || "")}</span>${!rn && r.cap != null ? `<div class="be-cap">teto ${fmt(r.cap)}</div>` : ""}</td>
              <td class="be-acts"><button type="button" class="be-ic" data-be-edit="${ri}" title="Editar item">✏️</button><button type="button" class="be-ic" data-be-dupl="${ri}" title="Duplicar item">⧉</button><button type="button" class="be-ic" data-be-del="${ri}" title="Excluir item">🗑</button></td>
            </tr>`)
            .join("")}</tbody></table>`
          : `<p class="bc-hint be-none">Nenhum item neste grupo.</p>`}
      </div>`;
    })
    .join("");
}

// ---------- formulário do item ----------
function formDe(rule, b) {
  const m = rule?.match || {};
  const txt = (re) => (re ? regexToText(re) : "");
  return {
    idx: rule ? b.rules.indexOf(rule) : -1,
    prio: rule ? prioridadeDe(b, b.rules.indexOf(rule))[0] : "",
    orig: rule ? JSON.parse(JSON.stringify(rule)) : null,
    item: rule?.item || "",
    label: rule?.label || "",
    category: rule?.category || "producoes",
    categorias: rule ? categoriasDe(rule) : ["producoes"],
    group: rule?.group || b.groups?.[0]?.id || "",
    table: rule?.table || "pesquisa",
    todos: rule ? Boolean(m.fallback) || Object.keys(m).length === 0 : false,
    tipo: txt(m.tipoRegex),
    tipoNot: txt(m.tipoNotRegex),
    texto: txt(m.textoRegex),
    textoNot: txt(m.textoNotRegex),
    qualis: qualisDe(m),
    horasMin: m.horasMin ?? "",
    autoresMax: m.autoresMax ?? "",
    ...Object.fromEntries(METRICAS_FILTRO.flatMap(([, a, b]) => [[a, m[a] ?? ""], [b, m[b] ?? ""]])),
    combina: m.combina === "ou" ? "ou" : "e",
    campos: m.campos || null,
    weight: rule?.weight ?? 1,
    base: rule?.base || "item",
    cap: rule?.cap ?? "",
    porObra: rule?.porObra ?? "",
  };
}

/** Monta o item a partir do formulário, mantendo as expressões originais que não foram mexidas. */
function itemDoForm(f, b) {
  const rn = b.mode === "rn114";
  const om = f.orig?.match || {};
  const re = (texto, origRe) => (origRe && texto === regexToText(origRe) ? origRe : termsToRegex(texto));
  const match = {};
  if (!f.todos) {
    const t = re(f.tipo, om.tipoRegex);
    if (t) match.tipoRegex = t;
    const tn = re(f.tipoNot, om.tipoNotRegex);
    if (tn) match.tipoNotRegex = tn;
    const x = re(f.texto, om.textoRegex);
    if (x) match.textoRegex = x;
    const xn = re(f.textoNot, om.textoNotRegex);
    if (xn) match.textoNotRegex = xn;
    const qOrig = qualisDe(om);
    if (f.categorias.includes("producoes") && (om.qualis || om.qualisRegex) && qOrig.join() === f.qualis.join()) {
      // seleção não mudou: mantém a regra original (ex.: "^[AB]" aceita também o Qualis antigo "A")
      if (om.qualis) match.qualis = om.qualis;
      else match.qualisRegex = om.qualisRegex;
    } else if (f.categorias.includes("producoes") && f.qualis.length && f.qualis.length < QUALIS_OPCOES.length) {
      if (f.qualis.length === 1) match.qualis = f.qualis[0];
      else match.qualisRegex = `^(${f.qualis.join("|")})$`;
    }
    if (f.horasMin !== "" && f.horasMin != null) match.horasMin = Number(f.horasMin);
    if (f.autoresMax !== "" && f.autoresMax != null && f.categorias.includes("producoes")) match.autoresMax = Number(f.autoresMax);
    if (f.categorias.includes("producoes")) {
      for (const [, a, b] of METRICAS_FILTRO) {
        for (const k of [a, b]) {
          const v = Number(String(f[k] ?? "").replace(",", "."));
          if (String(f[k] ?? "").trim() !== "" && Number.isFinite(v)) match[k] = v;
        }
      }
      if (f.combina === "ou" && temFiltroMetrica(match) && (match.qualis || match.qualisRegex)) match.combina = "ou";
    }
    if (f.campos) match.campos = { ...f.campos };
  }
  if (!Object.keys(match).length) match.fallback = true;
  return {
    id: f.orig?.id || novoId("item"),
    label: f.label.trim(),
    category: f.categorias[0],
    ...(f.categorias.length > 1 ? { categories: [...f.categorias] } : {}),
    match,
    weight: Math.max(0, Number(String(f.weight).replace(",", ".")) || 0),
    cap: rn || f.cap === "" || f.cap == null ? null : Math.max(0, Number(String(f.cap).replace(",", "."))),
    ...(f.base !== "item" ? { base: f.base } : {}),
    ...(rn ? { table: f.table === "ensino" ? "ensino" : "pesquisa" } : {}),
    ...(!rn && b.groups?.length && f.group ? { group: f.group } : {}),
    ...(String(f.item || "").trim() ? { item: String(f.item).trim() } : {}),
    ...(Number(f.porObra) > 0 ? { porObra: Number(f.porObra) } : {}),
  };
}

/** Registros do currículo que entrariam no item, respeitando a ordem (os de itens anteriores já contaram). */
function previa(st, b, f) {
  if (!st.records) return null;
  const rule = itemDoForm(f, b);
  return f.categorias.flatMap((cat) => {
    const antes = b.rules.filter((r, i) => r.id !== f.orig?.id && categoriasDe(r).includes(cat) && (f.idx < 0 ? !r.match?.fallback : i < f.idx));
    return (st.records[cat] || []).filter((rec) => matchesRule(rec, rule) && !antes.some((r) => matchesRule(rec, r))).map((rec) => ({ ...rec, _cat: cat }));
  });
}

function formItem(st, b) {
  const f = st.editing;
  const rn = b.mode === "rn114";
  // subcategorias padrão do Lattes Manager + as que aparecem nos registros (do seu currículo)
  const doCurriculo = new Map();
  for (const c of f.categorias) for (const r of st.records?.[c] || []) if (r.tipo) doCurriculo.set(r.tipo, (doCurriculo.get(r.tipo) || 0) + 1);
  const padrao = f.categorias.flatMap((c) => (DEFAULT_CATEGORY_SUBFOLDERS[c] || []).map((m) => m.description));
  const tiposDaCat = [...new Set([...padrao, ...doCurriculo.keys()])].sort((a, c) => a.localeCompare(c, "pt-BR"));
  const termos = (txt) => new Set(String(txt || "").split(/[,;]/).map((t) => t.trim().toLowerCase()).filter(Boolean));
  const chips = (campo) => {
    if (!tiposDaCat.length) return "";
    const sel = termos(f[campo]);
    return `<div class="be-chips" role="group" aria-label="Subcategorias">${tiposDaCat
      .map((t) => `<button type="button" class="be-chip ${sel.has(t.toLowerCase()) ? "on" : ""}" data-fi-chip="${campo}" data-tipo="${escapeHtml(t)}" title="${doCurriculo.has(t) ? `${doCurriculo.get(t)} registro(s) no seu currículo` : "subcategoria padrão"}">${escapeHtml(t)}${doCurriculo.has(t) ? ` <small>${doCurriculo.get(t)}</small>` : ""}</button>`)
      .join("")}</div>`;
  };
  const temHoras = f.categorias.some((c) => ["atuacao", "formacao", "eventos", "projetos", "educacao_popularizacao"].includes(c) || (st.records?.[c] || []).some((r) => r.horas));
  const pv = previa(st, b, f);
  return `<div class="be-drawer-bg" data-be-close></div>
  <aside class="be-drawer" role="dialog" aria-label="Item do barema">
    <header><b>${f.orig ? "Editar item" : "Novo item"}</b><button type="button" class="btn-close-modal" data-be-close aria-label="Fechar">&times;</button></header>
    <div class="be-drawer-body">
      <fieldset><legend>1 · Identificação</legend>
        <div class="be-grid">
          <label class="rb-field be-sm"><span>Código</span><input class="form-input" data-fi="item" value="${escapeHtml(f.item)}" placeholder="2.3.1"/></label>
          <label class="rb-field be-wide"><span>Descrição do item *</span><input class="form-input" data-fi="label" value="${escapeHtml(f.label)}" placeholder="Artigo em periódico Qualis A1 ou A2"/></label>
        </div>
        ${rn ? `<label class="rb-field"><span>Tabela</span><select class="form-select" data-fi="table"><option value="ensino" ${f.table === "ensino" ? "selected" : ""}>${escapeHtml(RN114_TABELAS.ensino.name)}</option><option value="pesquisa" ${f.table !== "ensino" ? "selected" : ""}>${escapeHtml(RN114_TABELAS.pesquisa.name)}</option></select></label>` : ""}
        ${!rn && b.groups?.length ? `<label class="rb-field"><span>Grupo</span><select class="form-select" data-fi="group">${b.groups.map((g) => `<option value="${escapeHtml(g.id)}" ${f.group === g.id ? "selected" : ""}>${escapeHtml(g.name)}</option>`).join("")}</select></label>` : ""}
      </fieldset>

      <fieldset><legend>2 · Quais registros do currículo contam</legend>
        <div class="rb-field"><span>Categorias do currículo <small class="muted">— clique para marcar uma ou mais (ex.: Patentes + Inovação)</small></span>
          <div class="be-chips be-cats" role="group" aria-label="Categorias do currículo">${CATS()
            .map((c) => {
              const n = (st.records?.[c] || []).length;
              return `<button type="button" class="be-chip ${f.categorias.includes(c) ? "on" : ""}" data-fi-cat="${c}" aria-pressed="${f.categorias.includes(c)}">${escapeHtml(catName(c))}${n ? ` <small>${n}</small>` : ""}</button>`;
            })
            .join("")}</div>
          ${f.categorias.length > 1 ? `<small class="bc-hint">O item procura registros em: <b>${escapeHtml(f.categorias.map((c) => catName(c)).join(" + "))}</b>. Os filtros abaixo valem para todas.</small>` : ""}
        </div>
        ${(() => {
          // prioridade entre os itens da mesma categoria (o registro conta só no primeiro que atender)
          const mesmos = b.rules.filter((r) => r.id !== f.orig?.id && categoriasDe(r).includes(f.category));
          if (!mesmos.length) return "";
          const n = mesmos.length + 1;
          const atual = f.prio || "";
          return `<label class="rb-field"><span>Prioridade em ${escapeHtml(catName(f.category))} <small class="muted">— quando um registro atende a mais de um item</small></span>
            <select class="form-select" data-fi="prio">
              ${f.orig ? "" : `<option value="" ${atual === "" ? "selected" : ""}>Automática (antes de “todos os registros”)</option>`}
              ${Array.from({ length: n }, (_, k) => k + 1).map((k) => `<option value="${k}" ${String(atual) === String(k) ? "selected" : ""}>${k}º de ${n}${k === 1 ? " (conta primeiro)" : k === n ? " (conta por último)" : ""}</option>`).join("")}
            </select>
            <small class="bc-hint">Ordem atual: ${mesmos.map((r) => escapeHtml(r.item ? `${r.item}` : r.label.slice(0, 18))).join(" → ")}</small></label>`;
        })()}
        <div class="seg be-seg">
          <button type="button" data-fi-todos="1" class="${f.todos ? "on" : ""}">Todos os registros da categoria</button>
          <button type="button" data-fi-todos="0" class="${f.todos ? "" : "on"}">Só os que atendem a filtros</button>
        </div>
        ${f.todos
          ? `<p class="bc-hint">Conta todos os registros ${f.categorias.length > 1 ? "dessas categorias" : "desta categoria"} que não entraram em um item anterior (bom para “demais atividades”).</p>`
          : `<div class="be-grid">
            <div class="rb-field be-wide"><span>Tipo / subcategoria contém <small class="muted">— digite ou clique nas subcategorias</small></span><input class="form-input" data-fi="tipo" list="be-tipos" value="${escapeHtml(f.tipo)}" placeholder="artigo, capítulo"/>${chips("tipo")}</div>
            <div class="rb-field be-wide"><span>Tipo não contém</span><input class="form-input" data-fi="tipoNot" list="be-tipos" value="${escapeHtml(f.tipoNot)}" placeholder="resumo"/>${chips("tipoNot")}</div>
            <label class="rb-field"><span>Título / descrição contém</span><input class="form-input" data-fi="texto" value="${escapeHtml(f.texto)}" placeholder="coordenador, internacional"/></label>
            <label class="rb-field"><span>Título / descrição não contém</span><input class="form-input" data-fi="textoNot" value="${escapeHtml(f.textoNot)}" placeholder="vice"/></label>
            ${temHoras ? `<label class="rb-field"><span>Carga horária mínima (h)</span><input class="form-input" type="number" min="0" data-fi="horasMin" value="${escapeHtml(String(f.horasMin))}" placeholder="—"/></label>` : ""}
            ${f.categorias.includes("producoes") ? `<label class="rb-field"><span>Máximo de autores</span><input class="form-input" type="number" min="1" data-fi="autoresMax" value="${escapeHtml(String(f.autoresMax))}" placeholder="—"/></label>` : ""}
          </div>
          <datalist id="be-tipos">${tiposDaCat.map((t) => `<option value="${escapeHtml(t)}"></option>`).join("")}</datalist>
          <p class="bc-hint">Separe termos alternativos por vírgula (vale qualquer um); o termo pode ser parte do nome (“artigo” pega “Artigos completos” e “Artigos aceitos”). Maiúsculas não importam. Nas subcategorias, o número é quantos registros do seu currículo têm aquele tipo.</p>
          ${f.categorias.includes("producoes") ? `<div class="rb-field"><span>Qualis (vazio = qualquer)</span><div class="be-qualis">${QUALIS_OPCOES.map((q) => `<label class="be-q ${f.qualis.includes(q) ? "on" : ""}"><input type="checkbox" data-fi-q="${q}" ${f.qualis.includes(q) ? "checked" : ""}/>${q}</label>`).join("")}</div></div>` : ""}
          ${f.categorias.includes("producoes") ? `<div class="rb-field"><span>Métricas da revista <small class="muted">— só para artigos; vazio = qualquer. Mínimo inclui o valor; “abaixo de” não inclui (ex.: FI de 1 a abaixo de 2)</small></span>
            <div class="be-met">${METRICAS_FILTRO.map(([, a, b, rot]) => `<div class="be-met-row"><span>${escapeHtml(rot)}</span>
              <input class="form-input" type="number" step="any" min="0" data-fi="${a}" value="${escapeHtml(String(f[a] ?? ""))}" placeholder="mín. (≥)"/>
              <input class="form-input" type="number" step="any" min="0" data-fi="${b}" value="${escapeHtml(String(f[b] ?? ""))}" placeholder="abaixo de (<)"/></div>`).join("")}</div>
            <label class="rb-field be-met-comb"><span>Qualis e métricas</span><select class="form-select" data-fi="combina">
              <option value="e" ${f.combina !== "ou" ? "selected" : ""}>Precisa atender ao Qualis E às métricas</option>
              <option value="ou" ${f.combina === "ou" ? "selected" : ""}>Basta o Qualis OU as métricas (ex.: “F.I. > 2,0 ou Qualis A1”)</option>
            </select></label>
            <small class="bc-hint">Percentil e CiteScore vêm do Scopus (Ferramentas › CiteScore); o fator de impacto (JCR) é informado na banca, em Detalhar currículo › Artigos. Artigo sem o valor da métrica não entra no item.</small></div>` : ""}
          ${f.campos ? `<p class="bc-hint">+ condições avançadas do modelo mantidas: ${escapeHtml(Object.entries(f.campos).map(([k, v]) => `${k} ~ ${regexToText(v)}`).join("; "))}</p>` : ""}`}
      </fieldset>

      <fieldset><legend>3 · Quanto vale</legend>
        <div class="be-grid">
          <label class="rb-field be-sm"><span>${rn ? "FM (unidades)" : "Pontos"}</span><input class="form-input" type="number" step="0.01" min="0" data-fi="weight" value="${escapeHtml(String(f.weight))}"/></label>
          <label class="rb-field be-wide"><span>por</span><select class="form-select" data-fi="base">${Object.keys(BASE_LABEL).map((k) => `<option value="${k}" ${f.base === k ? "selected" : ""}>${escapeHtml(UNIDADE[k] || BASE_LABEL[k])}</option>`).join("")}</select></label>
          ${rn ? "" : `<label class="rb-field be-sm"><span>Teto do item</span><input class="form-input" type="number" step="0.5" min="0" data-fi="cap" value="${escapeHtml(String(f.cap ?? ""))}" placeholder="sem teto"/></label>`}
          ${f.categorias.includes("producoes") ? `<label class="rb-field be-sm" title="Ex.: no máximo 2 capítulos do mesmo livro (pelo nome da obra/periódico)"><span>Máx. por obra</span><input class="form-input" type="number" min="1" data-fi="porObra" value="${escapeHtml(String(f.porObra ?? ""))}" placeholder="—"/></label>` : ""}
        </div>
        <p class="bc-hint">${{ item: "Cada registro vale os pontos.", ano: "Pontos × anos distintos de atividade no período.", semestre: "Pontos × semestres de atividade no período.", hora: "Pontos × horas do registro.", hora_semanal: "Pontos × horas ÷ 18 (horas-aula semanais de um semestre)." }[f.base] || ""}</p>
      </fieldset>

      <fieldset class="be-prev"><legend>Prévia no seu currículo</legend>
        ${pv == null
          ? `<p class="bc-hint">Carregando seus registros…</p>`
          : `<p><b>${pv.length}</b> registro(s) entrariam neste item${pv.length ? ":" : "."}</p>
            <ul>${pv.slice(0, 6).map((r) => `<li><span class="muted">${r.ano || "—"}</span> ${escapeHtml(r.titulo || r.descricao || r.disciplina || r.instituicao || `#${r.id}`)}${r.tipo ? ` <span class="muted">· ${escapeHtml(r.tipo)}</span>` : ""}${f.categorias.length > 1 ? ` <span class="muted">· ${escapeHtml(catName(r._cat))}</span>` : ""}</li>`).join("")}${pv.length > 6 ? `<li class="muted">… e mais ${pv.length - 6}</li>` : ""}</ul>`}
      </fieldset>
    </div>
    <footer>
      <button type="button" class="btn btn-secondary" data-be-close>Cancelar</button>
      <button type="button" class="btn btn-primary" data-be="salvar-item">${f.orig ? "Aplicar" : "Adicionar item"}</button>
    </footer>
  </aside>`;
}

// ---------- eventos ----------
function bind(view, st) {
  const o = view.el;
  const b = st.draft;
  const redraw = () => draw(view, st);
  const sujo = () => {
    if (!st.dirty) {
      st.dirty = true;
      o.querySelector('[data-be="salvar"]')?.removeAttribute("disabled");
    }
  };
  const podeSair = () => !st.dirty || window.confirm("Há alterações não salvas neste barema. Descartar?");

  o.querySelector("[data-back]")?.addEventListener("click", () => {
    st.editing = null;
    document.getElementById("be-drawer-root")?.remove();
  });
  o.querySelectorAll("[data-be-sel]").forEach((x) =>
    x.addEventListener("click", () => {
      if (x.dataset.beSel === st.sel || !podeSair()) return;
      abrir(st, x.dataset.beSel);
      redraw();
    })
  );

  // novo / importar
  o.querySelector('[data-be="novo"]')?.addEventListener("click", async () => {
    if (!podeSair()) return;
    const nome = window.prompt("Nome do novo barema (ex.: Edital PPG 2026):");
    if (!nome?.trim()) return;
    const id = novoId("user");
    await persistir(st, id, { id, name: nome.trim(), custom: true, descricao: "", yearFrom: "", yearTo: "", goal: 0, onlyWithProof: false, groups: [], rules: [] });
    abrir(st, id);
    redraw();
    showToast("Barema criado. Agora cadastre os itens.", "success");
  });
  const jsonIn = o.querySelector("#be-json");
  o.querySelector('[data-be="importar"]')?.addEventListener("click", () => jsonIn?.click());
  jsonIn?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      const lista = extrairBaremasJson(parsed, f.name.replace(/\.json$/i, ""));
      if (!lista.length) throw new Error("nenhum barema válido encontrado no JSON");
      let ultimoId = null;
      for (const item of lista) {
        const id = novoId("user");
        await persistir(st, id, { ...item, id, custom: true });
        ultimoId = id;
      }
      abrir(st, ultimoId);
      redraw();
      showToast(lista.length > 1 ? `${lista.length} baremas importados.` : "Barema importado.", "success");
    } catch (err) {
      showToast(`JSON inválido: ${err.message || err}`, "error");
    } finally {
      jsonIn.value = "";
    }
  });
  if (!b) return;

  // dados gerais
  o.querySelectorAll("[data-be-f]").forEach((i) => {
    const k = i.dataset.beF;
    i.addEventListener(i.type === "checkbox" || i.tagName === "SELECT" ? "change" : "input", () => {
      b[k] = i.type === "checkbox" ? i.checked : i.type === "number" ? (i.value === "" ? "" : Number(i.value)) : i.value;
      if (i.tagName === "TEXTAREA") {
        if (k === "name") b.name = i.value.replace(/\s*\n\s*/g, " ");
        i.style.height = "auto";
        i.style.height = `${i.scrollHeight}px`;
      }
      sujo();
    });
  });
  o.querySelectorAll(".be-desc, .be-name").forEach((t) => {
    t.style.height = "auto";
    t.style.height = `${t.scrollHeight}px`;
    // nome em uma linha só: Enter não quebra linha
    if (t.classList.contains("be-name")) t.addEventListener("keydown", (e) => e.key === "Enter" && e.preventDefault());
  });

  // nota final entre candidatos
  o.querySelectorAll("[data-be-nota]").forEach((i) =>
    i.addEventListener(i.tagName === "SELECT" ? "change" : "input", () => {
      const k = i.dataset.beNota;
      if (k === "modo") {
        b.nota = i.value === "faixa" ? { modo: "faixa", min: b.nota?.min ?? 7, max: b.nota?.max ?? 10 } : null;
        st.dirty = true;
        return redraw();
      }
      b.nota = { ...(b.nota || { modo: "faixa" }), [k]: i.value === "" ? "" : Number(i.value) };
      sujo();
    })
  );

  // grupos
  o.querySelector('[data-be="usar-grupos"]')?.addEventListener("change", (e) => {
    if (e.target.checked) {
      const id = novoId("g");
      b.groups = [{ id, name: "Grupo I", cap: null }];
      b.rules.forEach((r) => (r.group = id));
    } else {
      if (b.groups.length && !window.confirm("Desfazer os grupos? Os itens continuam, sem grupo.")) return redraw();
      b.groups = [];
      b.rules.forEach((r) => delete r.group);
    }
    st.dirty = true;
    redraw();
  });
  o.querySelector('[data-be="add-grupo"]')?.addEventListener("click", () => {
    b.groups.push({ id: novoId("g"), name: `Grupo ${ROMANOS[b.groups.length] || b.groups.length + 1}`, cap: null });
    st.dirty = true;
    redraw();
    o.querySelector(".be-group:last-of-type input")?.select();
  });
  o.querySelectorAll("[data-be-g]").forEach((i) => {
    const g = b.groups[Number(i.dataset.gi)];
    const k = i.dataset.beG;
    i.addEventListener(i.type === "checkbox" ? "change" : "input", () => {
      if (k === "name") g.name = i.value;
      else if (k === "cap") g.cap = i.value === "" ? null : Math.max(0, Number(i.value));
      else if (k === "pick") i.checked ? (g.pick = "max") : delete g.pick;
      else if (k === "allYears") i.checked ? (g.allYears = true) : delete g.allYears;
      else if (k === "before") {
        // só um grupo recebe as atividades anteriores ao período
        b.groups.forEach((x) => delete x.before);
        if (i.checked) {
          g.before = true;
          delete g.allYears;
        }
        st.dirty = true;
        return redraw();
      }
      sujo();
    });
    if (k === "name") i.addEventListener("change", redraw);
  });
  o.querySelectorAll("[data-be-gdel]").forEach((x) =>
    x.addEventListener("click", () => {
      const g = b.groups[Number(x.dataset.beGdel)];
      const n = b.rules.filter((r) => r.group === g.id).length;
      if (n && !window.confirm(`Remover “${g.name}”? Os ${n} itens dele ficam sem grupo.`)) return;
      b.groups = b.groups.filter((y) => y !== g);
      b.rules.forEach((r) => r.group === g.id && delete r.group);
      st.dirty = true;
      redraw();
    })
  );

  // itens
  o.querySelector('[data-be="novo-item"]')?.addEventListener("click", () => {
    st.editing = formDe(null, b);
    redraw();
    document.querySelector('#be-drawer-root [data-fi="label"]')?.focus();
  });
  o.querySelectorAll(".be-table tr").forEach((tr) =>
    tr.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      tr.querySelector("[data-be-edit]")?.click();
    })
  );
  o.querySelectorAll("[data-be-edit]").forEach((x) =>
    x.addEventListener("click", () => {
      st.editing = formDe(b.rules[Number(x.dataset.beEdit)], b);
      redraw();
    })
  );
  o.querySelectorAll("[data-be-dupl]").forEach((x) =>
    x.addEventListener("click", () => {
      const ri = Number(x.dataset.beDupl);
      const copia = { ...JSON.parse(JSON.stringify(b.rules[ri])), id: novoId("item"), label: `${b.rules[ri].label} (cópia)` };
      b.rules.splice(ri + 1, 0, copia);
      st.dirty = true;
      redraw();
    })
  );
  o.querySelectorAll("[data-be-del]").forEach((x) =>
    x.addEventListener("click", () => {
      const r = b.rules[Number(x.dataset.beDel)];
      if (!window.confirm(`Excluir o item “${r.label}”?`)) return;
      b.rules = b.rules.filter((y) => y !== r);
      st.dirty = true;
      redraw();
    })
  );
  o.querySelectorAll("[data-be-mv]").forEach((x) =>
    x.addEventListener("click", () => {
      const [ri, dir] = x.dataset.beMv.split(":").map(Number);
      let j = -1;
      for (let k = ri + dir; k >= 0 && k < b.rules.length; k += dir) if (b.rules[k].category === b.rules[ri].category) { j = k; break; }
      if (j < 0) return;
      [b.rules[ri], b.rules[j]] = [b.rules[j], b.rules[ri]];
      st.dirty = true;
      redraw();
    })
  );

  // formulário do item
  if (st.editing) {
    const f = st.editing;
    const dr = document.getElementById("be-drawer-root");
    const refazPrevia = () => {
      const box = dr.querySelector(".be-prev");
      if (!box) return;
      const tmp = document.createElement("div");
      tmp.innerHTML = formItem(st, b);
      box.replaceWith(tmp.querySelector(".be-prev"));
    };
    dr.querySelectorAll("[data-be-close]").forEach((x) =>
      x.addEventListener("click", () => {
        st.editing = null;
        redraw();
      })
    );
    dr.querySelectorAll("[data-fi]").forEach((i) => {
      const k = i.dataset.fi;
      i.addEventListener(i.tagName === "SELECT" ? "change" : "input", () => {
        f[k] = i.value;
        if (k === "category" || k === "base") {
          if (k === "category") f.prio = "";
          if (k === "category" && i.value !== "producoes") f.qualis = [];
          redraw();
        } else refazPrevia();
      });
    });
    dr.querySelectorAll("[data-fi-chip]").forEach((x) =>
      x.addEventListener("click", () => {
        const campo = x.dataset.fiChip;
        const tipo = x.dataset.tipo;
        const lista = String(f[campo] || "").split(/[,;]/).map((t) => t.trim()).filter(Boolean);
        const k = lista.findIndex((t) => t.toLowerCase() === tipo.toLowerCase());
        if (k >= 0) lista.splice(k, 1);
        else lista.push(tipo);
        f[campo] = lista.join(", ");
        const inp = dr.querySelector(`[data-fi="${campo}"]`);
        if (inp) inp.value = f[campo];
        x.classList.toggle("on", k < 0);
        refazPrevia();
      })
    );
    dr.querySelectorAll("[data-fi-cat]").forEach((x) =>
      x.addEventListener("click", () => {
        const c = x.dataset.fiCat;
        if (f.categorias.includes(c)) {
          if (f.categorias.length === 1) return showToast("Marque pelo menos uma categoria.", "error");
          f.categorias = f.categorias.filter((y) => y !== c);
        } else f.categorias = [...f.categorias, c];
        f.category = f.categorias[0];
        f.prio = "";
        if (!f.categorias.includes("producoes")) f.qualis = [];
        redraw();
      })
    );
    dr.querySelectorAll("[data-fi-todos]").forEach((x) =>
      x.addEventListener("click", () => {
        f.todos = x.dataset.fiTodos === "1";
        redraw();
      })
    );
    dr.querySelectorAll("[data-fi-q]").forEach((c) =>
      c.addEventListener("change", () => {
        const q = c.dataset.fiQ;
        f.qualis = c.checked ? [...new Set([...f.qualis, q])] : f.qualis.filter((x) => x !== q);
        f.qualis.sort((a, z) => QUALIS_OPCOES.indexOf(a) - QUALIS_OPCOES.indexOf(z));
        c.closest(".be-q").classList.toggle("on", c.checked);
        refazPrevia();
      })
    );
    dr.querySelector('[data-be="salvar-item"]')?.addEventListener("click", () => {
      if (!f.label.trim()) {
        showToast("Informe a descrição do item.", "error");
        return dr.querySelector('[data-fi="label"]')?.focus();
      }
      const novo = itemDoForm(f, b);
      if (f.orig) b.rules = b.rules.filter((r) => r.id !== f.orig.id);
      const k = Number(f.prio);
      if (k > 0) {
        // posição escolhida entre os itens da mesma categoria
        const mesmos = b.rules.map((r, i) => [r, i]).filter(([r]) => r.category === novo.category);
        if (k <= mesmos.length) b.rules.splice(mesmos[k - 1][1], 0, novo);
        else if (mesmos.length) b.rules.splice(mesmos[mesmos.length - 1][1] + 1, 0, novo);
        else b.rules.push(novo);
      } else insertRule(b.rules, novo);
      st.editing = null;
      st.dirty = true;
      redraw();
    });
  }

  // salvar / descartar / mais
  o.querySelector('[data-be="salvar"]')?.addEventListener("click", async () => {
    if (!String(b.name || "").trim()) return showToast("Dê um nome ao barema.", "error");
    try {
      await persistir(st, b.id, { ...b, name: b.name.trim(), groups: cloneGroups(b.groups), rules: cloneRules(b.rules) });
      st.dirty = false;
      // o Simulador relê os baremas na próxima abertura
      if (view.states?.score_calculator) view.states.score_calculator = {};
      showToast("Barema salvo.", "success");
      redraw();
    } catch (e) {
      showToast(`Erro ao salvar: ${e}`, "error");
    }
  });
  o.querySelector('[data-be="descartar"]')?.addEventListener("click", () => {
    abrir(st, st.sel);
    redraw();
  });
  const fecharMenu = () => o.querySelector(".be-more")?.removeAttribute("open");
  o.querySelector('[data-be="renomear"]')?.addEventListener("click", async () => {
    fecharMenu();
    const nome = window.prompt("Novo nome do barema:", b.name);
    if (!nome?.trim() || nome.trim() === b.name) return;
    b.name = nome.trim();
    await persistir(st, b.id, b);
    redraw();
    showToast("Barema renomeado.", "success");
  });
  o.querySelector('[data-be="duplicar"]')?.addEventListener("click", async () => {
    fecharMenu();
    const nome = window.prompt("Nome da cópia:", `${b.name} (cópia)`);
    if (!nome?.trim()) return;
    const id = novoId("user");
    await persistir(st, id, { ...b, id, name: nome.trim(), custom: true, docs: [], groups: cloneGroups(b.groups), rules: cloneRules(b.rules) });
    abrir(st, id);
    redraw();
    showToast("Barema duplicado.", "success");
  });
  o.querySelector('[data-be="exportar"]')?.addEventListener("click", async () => {
    fecharMenu();
    const dest = await api.selectSavePath(`barema_${String(b.name).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "_")}.json`, "json").catch(() => null);
    if (!dest) return;
    const { docs, custom, ...resto } = b;
    await api.writeReport(new TextEncoder().encode(JSON.stringify({ ...resto, groups: cloneGroups(b.groups), rules: cloneRules(b.rules) }, null, 2)));
    showToast("Barema exportado.", "success");
  });
  o.querySelector('[data-be="pdf"]')?.addEventListener("click", async () => {
    fecharMenu();
    try {
      const dest = await api.selectSavePath(`Barema - ${String(b.name).replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80)}.pdf`, "pdf");
      if (!dest) return;
      const [{ buildBaremaPdf }, version] = await Promise.all([import("../../pdf/baremaPdf.js"), api.getAppVersion?.().catch(() => "")]);
      const per = b.yearFrom || b.yearTo ? `${b.yearFrom || "Início"} – ${b.yearTo || "Atual"}` : "Todo o histórico";
      const bytes = await buildBaremaPdf(b, { period: per, goal: b.goal, onlyWithProof: b.onlyWithProof, semesters: b.semesters, regime: b.regime, describe: (r) => describeMatch(r.match), catName, version: version || "" });
      const saved = await api.writeReport(bytes);
      showToast("PDF do barema salvo.", "success");
      api.revealInExplorer(saved).catch(() => {});
    } catch (e) {
      showToast(`Erro ao gerar o PDF: ${e}`, "error");
    }
  });
  o.querySelector('[data-be="simular"]')?.addEventListener("click", () => {
    fecharMenu();
    if (!podeSair()) return;
    const sim = view.getState("score_calculator");
    sim.presetId = b.id;
    sim.activeBarema = null;
    sim.baremaLoaded = false;
    view.open("score_calculator");
  });
  o.querySelector('[data-be="excluir"]')?.addEventListener("click", async () => {
    fecharMenu();
    const nDocs = (b.docs || []).length;
    if (!window.confirm(`Excluir o barema “${b.name}”${nDocs ? ` e os ${nDocs} documento(s) anexados` : ""}? (Exporte o JSON antes, se quiser guardar uma cópia.)`)) return;
    for (const d of b.docs || []) await api.removeBaremaDocument(d.path).catch(() => {});
    const resto = { ...st.custom };
    delete resto[b.id];
    st.custom = resto;
    await api.setSetting(KEY, st.custom).catch((e) => showToast(String(e), "error"));
    abrir(st, resolveBaremas(st.custom)[0]?.id);
    redraw();
  });
  o.querySelector('[data-be="restaurar"]')?.addEventListener("click", async () => {
    fecharMenu();
    if (!window.confirm("Voltar este modelo aos itens, pesos e tetos originais? Os documentos anexados são mantidos.")) return;
    const docs = st.custom?.[b.id]?.docs;
    const resto = { ...st.custom };
    if (Array.isArray(docs) && docs.length) resto[b.id] = { docs };
    else delete resto[b.id];
    st.custom = resto;
    await api.setSetting(KEY, st.custom).catch(() => {});
    abrir(st, b.id);
    redraw();
    showToast("Modelo restaurado.", "info");
  });

  // documentos (gravados na hora)
  const salvarDocs = async (docs) => {
    b.docs = docs;
    const atual = st.custom?.[b.id] || {};
    await persistir(st, b.id, { ...atual, docs });
  };
  o.querySelector('[data-be="add-docs"]')?.addEventListener("click", async () => {
    try {
      const novos = await api.addBaremaDocuments(b.id);
      if (!novos?.length) return;
      const agora = new Date().toISOString();
      await salvarDocs([...(b.docs || []), ...novos.map((d) => ({ ...d, addedAt: agora }))]);
      redraw();
    } catch (e) {
      showToast(`Erro ao anexar: ${e}`, "error");
    }
  });
  const docAt = (el, k) => (b.docs || [])[Number(el.dataset[k])];
  o.querySelectorAll("[data-be-doc-open]").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      api.openFile(docAt(a, "beDocOpen").path).catch((err) => showToast(String(err), "error"));
    })
  );
  o.querySelectorAll("[data-be-doc-reveal]").forEach((x) => x.addEventListener("click", () => api.revealInExplorer(docAt(x, "beDocReveal").path).catch(() => {})));
  o.querySelectorAll("[data-be-doc-del]").forEach((x) =>
    x.addEventListener("click", async () => {
      const d = docAt(x, "beDocDel");
      if (!window.confirm(`Remover “${d.name}”? O arquivo será apagado da pasta baremas/.`)) return;
      await api.removeBaremaDocument(d.path).catch(() => {});
      await salvarDocs((b.docs || []).filter((y) => y !== d));
      redraw();
    })
  );
}

// ---------- importação dinâmica de JSON ----------
const CAT_ALIAS = {
  producao: "producoes",
  producoes: "producoes",
  artigo: "producoes",
  artigos: "producoes",
  publicacoes: "producoes",
  orientacao: "orientacoes",
  orientacoes: "orientacoes",
  formacao: "formacao",
  titulos: "formacao",
  titulacao: "formacao",
  atuacao: "atuacao",
  experiencia: "atuacao",
  projeto: "projetos",
  projetos: "projetos",
  patente: "patentes",
  patentes: "patentes",
  inovacao: "inovacao",
  evento: "eventos",
  eventos: "eventos",
  banca: "bancas",
  bancas: "bancas",
  educacao: "educacao_popularizacao",
  divulgacao: "educacao_popularizacao",
  educacao_popularizacao: "educacao_popularizacao",
  dadosgerais: "dadosgerais",
};

function normKey(v) {
  return String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function normCat(v) {
  const k = normKey(v);
  if (CATEGORY_SCHEMAS[k]) return k;
  if (CAT_ALIAS[k]) return CAT_ALIAS[k];
  for (const [id, s] of Object.entries(CATEGORY_SCHEMAS)) {
    if (normKey(s.name) === k || normKey(s.group) === k) return id;
  }
  return "producoes";
}

function numVal(v, fallback = null) {
  if (v === "" || v == null) return fallback;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : fallback;
}

function normBase(v) {
  const k = normKey(v);
  if (k === "ano" || k === "anos") return "ano";
  if (k === "semestre" || k === "semestres") return "semestre";
  if (k === "hora" || k === "horas") return "hora";
  if (k === "hora_semanal" || k === "horassemanal") return "hora_semanal";
  return "item";
}

function normMatch(raw) {
  const m = raw && typeof raw === "object" ? { ...raw } : {};
  if (m.tipo && !m.tipoRegex) m.tipoRegex = String(m.tipo);
  if (m.texto && !m.textoRegex) m.textoRegex = String(m.texto);
  if (m.situacao && !m.campos) m.campos = { situacao: String(m.situacao) };
  delete m.tipo;
  delete m.texto;
  delete m.situacao;
  const keys = ["qualis", "qualisRegex", "tipoRegex", "tipoNotRegex", "textoRegex", "textoNotRegex", "horasMin", "horasMax", "autoresMax", "campos", "fallback", "combina", ...METRICAS_FILTRO.flatMap(([, a, b]) => [a, b])];
  const out = {};
  for (const k of keys) if (m[k] !== undefined && m[k] !== "" && m[k] !== null) out[k] = m[k];
  return Object.keys(out).length ? out : { fallback: true };
}

function normalizarBaremaJson(src, fallbackName) {
  if (!src || typeof src !== "object") return null;
  const rawGroups = Array.isArray(src.groups) ? src.groups : Array.isArray(src.grupos) ? src.grupos : Array.isArray(src.secoes) ? src.secoes : Array.isArray(src.sections) ? src.sections : [];
  const rawRules = Array.isArray(src.rules) ? src.rules : Array.isArray(src.itens) ? src.itens : Array.isArray(src.items) ? src.items : Array.isArray(src.criterios) ? src.criterios : Array.isArray(src.regras) ? src.regras : [];

  const groupMap = new Map();
  const groups = [];
  const nestedRules = [];

  for (const g of rawGroups) {
    if (!g || typeof g !== "object") continue;
    const gid = String(g.id || novoId("grp"));
    const gname = String(g.name || g.nome || g.titulo || g.label || `Grupo ${groups.length + 1}`).trim();
    const grp = {
      id: gid,
      name: gname,
      cap: numVal(g.cap ?? g.teto ?? g.max, null),
      ...(g.pick === "max" || g.valeMaior || g.somenteMaior ? { pick: "max" } : {}),
      ...(g.allYears ?? g.qualquerAno ? { allYears: true } : {}),
      ...(g.before ?? g.anteriores ? { before: true } : {}),
    };
    groups.push(grp);
    groupMap.set(gid, gid);
    groupMap.set(normKey(gname), gid);
    const filhos = g.itens || g.items || g.rules || g.criterios || g.regras;
    if (Array.isArray(filhos)) {
      for (const r of filhos) if (r && typeof r === "object") nestedRules.push({ ...r, group: gid });
    }
  }

  const allRawRules = [...rawRules, ...nestedRules];
  if (!allRawRules.length && !groups.length) return null;

  const seenIds = new Set();
  const rules = allRawRules.map((r, idx) => {
    let rid = String(r.id || "").trim();
    if (!rid || seenIds.has(rid)) rid = novoId(`it${idx}`);
    seenIds.add(rid);
    const catsRaw = Array.isArray(r.categories) ? r.categories : Array.isArray(r.categorias) ? r.categorias : null;
    const cat = normCat(r.category ?? r.categoria ?? catsRaw?.[0]);
    const cats = catsRaw ? [...new Set(catsRaw.map(normCat))] : [cat];
    const gRef = r.group ?? r.grupo;
    const resolvedGroup = gRef ? (groupMap.get(String(gRef)) || groupMap.get(normKey(gRef)) || String(gRef)) : undefined;
    const itemCod = r.item ?? r.codigo ?? r.code;
    const porObra = numVal(r.porObra ?? r.maxPorObra, null);
    return {
      id: rid,
      label: String(r.label || r.nome || r.name || r.titulo || r.descricao || r.criterio || `Item ${idx + 1}`).trim(),
      category: cat,
      ...(cats.length > 1 ? { categories: cats } : {}),
      match: normMatch(r.match ?? r.filtro ?? r.filtros),
      weight: numVal(r.weight ?? r.peso ?? r.pontos ?? r.pontuacao ?? r.valor, 0),
      cap: numVal(r.cap ?? r.teto ?? r.max ?? r.limite, null),
      ...(normBase(r.base ?? r.unidade) !== "item" ? { base: normBase(r.base ?? r.unidade) } : {}),
      ...(r.table ? { table: r.table } : {}),
      ...(resolvedGroup ? { group: resolvedGroup } : {}),
      ...(itemCod ? { item: String(itemCod).trim() } : {}),
      ...(porObra > 0 ? { porObra } : {}),
    };
  });

  return {
    name: String(src.name || src.nome || src.titulo || src.title || fallbackName || "Barema importado").trim(),
    descricao: String(src.descricao ?? src.description ?? src.desc ?? src.edital ?? "").trim(),
    yearFrom: src.yearFrom ?? src.anoInicio ?? src.inicio ?? src.de ?? "",
    yearTo: src.yearTo ?? src.anoFim ?? src.fim ?? src.ate ?? "",
    goal: numVal(src.goal ?? src.meta ?? src.minimo ?? src.pontuacaoMinima, 0),
    onlyWithProof: Boolean(src.onlyWithProof ?? src.somenteComComprovante ?? src.comComprovante),
    ...(src.nota?.modo === "faixa" ? { nota: { modo: "faixa", min: numVal(src.nota.min, 7), max: numVal(src.nota.max, 10) } } : {}),
    ...(src.mode ? { mode: src.mode, semesters: src.semesters, regime: src.regime } : {}),
    groups: cloneGroups(groups),
    rules: cloneRules(rules),
  };
}

export function extrairBaremasJson(parsed, fallbackName) {
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.baremas)
      ? parsed.baremas
      : [parsed?.barema || parsed?.data || parsed];
  return rawList.map((item, i) => normalizarBaremaJson(item, rawList.length > 1 ? `${fallbackName} (${i + 1})` : fallbackName)).filter(Boolean);
}

export { isUserBarema };

/** Cópia com as chaves dos objetos em ordem (JSON canônico). */
const canonico = (v) =>
  Array.isArray(v)
    ? v.map(canonico)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, canonico(v[k])]))
      : v;

/**
 * Impressão digital do barema (SHA-256 em hexadecimal): só o que muda a pontuação, depois da mesma
 * normalização da importação. Nome, descrição, id e documentos anexos ficam de fora, então a banca
 * e o candidato (que importou o .json do edital) chegam ao mesmo hash.
 */
export async function hashBarema(b) {
  if (!b) return "";
  const n = normalizarBaremaJson(JSON.parse(JSON.stringify(b)), "barema");
  if (!n) return "";
  const { name: _n, descricao: _d, ...resto } = n;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(canonico(resto))));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Forma curta de um hash para exibir e conferir: "A1B2-C3D4-E5F6". */
export const hashCurto = (h) => (h ? String(h).slice(0, 12).toUpperCase().match(/.{1,4}/g).join("-") : "");

/** Mesmo hash? Aceita o código completo ou a forma curta (com ou sem hífens), mínimo de 12 dígitos. */
export function hashConfere(informado, real) {
  const a = String(informado || "").toLowerCase().replace(/[^0-9a-f]/g, "");
  const b = String(real || "").toLowerCase();
  return a.length >= 12 && b.startsWith(a);
}
