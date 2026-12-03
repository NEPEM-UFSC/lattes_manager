// Montador de inscrição orientado ao Barema (Drag & Drop de comprovantes nos itens do edital)

import { api } from "../../api.js";
import { CATEGORY_SCHEMAS, escapeHtml, linkComprovante, showToast, temComprovante } from "../../utils.js";
import { itensUnificadosDoBarema, resolveBaremas, scoreRecords } from "../../scoring.js";
import { extrairBaremasJson, hashBarema, hashCurto } from "./baremaEditor.js";

const DRAFT_KEY = "inscricao_barema";
const slug = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "") || "arquivo";
const tituloRec = (r) => r?.titulo || r?.descricao || r?.disciplina || r?.instituicao || "(sem título)";

function recIndex(regs) {
  const map = new Map();
  for (const [cat, rows] of Object.entries(regs || {})) {
    for (const r of rows || []) map.set(`${cat}:${r.id}`, { cat, rec: r });
  }
  return map;
}

function saveDraft(st) {
  if (!st.baremaId) return;
  st.drafts[st.baremaId] = { ...st.drafts[st.baremaId], de: st.de || "", ate: st.ate || "", alocacoes: st.alocacoes };
  clearTimeout(st.saveTimer);
  st.saveTimer = setTimeout(() => {
    api.setSetting(DRAFT_KEY, st.drafts).catch(() => {});
  }, 250);
}

export async function renderInscricaoTool(view) {
  const st = view.state;
  if (!st.loaded) {
    st.loaded = true;
    const [stats, perfil, cad, regs, baremasSaved, drafts] = await Promise.all([
      api.getAppStats().catch(() => null),
      api.getSetting("profile").catch(() => null),
      api.getCadastro?.().catch(() => null),
      api.getAllRecords().catch(() => ({})),
      api.getSetting("score_baremas").catch(() => null),
      api.getSetting(DRAFT_KEY).catch(() => null),
    ]);
    st.stats = stats;
    st.nome = perfil?.values?.nome || cad?.cadastro?.nome || "";
    st.regs = regs || {};
    st.baremasSaved = baremasSaved && typeof baremasSaved === "object" ? baremasSaved : {};
    st.baremas = resolveBaremas(st.baremasSaved);
    st.drafts = drafts && typeof drafts === "object" ? drafts : {};
    st.baremaId ||= st.baremas[0]?.id || "";
    const d = st.drafts[st.baremaId];
    const b0 = st.baremas.find((x) => x.id === st.baremaId);
    st.de = d?.de ?? (b0?.yearFrom || "");
    st.ate = d?.ate ?? (b0?.yearTo || "");
    st.alocacoes = { ...(d?.alocacoes || {}) };
    st.filtro ||= "nao";
    st.catFiltro ||= "";
    st.q ||= "";
  }

  const barema = st.baremas.find((b) => b.id === st.baremaId) || st.baremas[0] || null;
  if (barema && st.baremaId !== barema.id) st.baremaId = barema.id;
  // código do barema (hash): o candidato confere com o divulgado pela banca no edital
  st.hashes ||= {};
  if (barema && !(barema.id in st.hashes)) {
    st.hashes[barema.id] = null;
    hashBarema(barema)
      .then((h) => {
        st.hashes[barema.id] = h;
        if (view.active === "inscricao") renderInscricaoTool(view);
      })
      .catch(() => {});
  }
  const baremaHash = barema ? st.hashes[barema.id] : null;
  const ultimo = barema ? st.drafts[barema.id]?.pacote : null;

  const idx = recIndex(st.regs);
  // remove referências órfãs (registros excluídos do banco)
  for (const k of Object.keys(st.alocacoes)) {
    if (!idx.has(k)) delete st.alocacoes[k];
  }

  const period = st.de || st.ate ? { from: st.de || null, to: st.ate || null } : null;
  const secoes = barema ? itensUnificadosDoBarema(barema) : [];
  const flatItems = secoes.flatMap((s) => s.items);

  // mapa itemKey -> registros vinculados pelo candidato (sem exibir pontuação)
  const byItemKey = new Map(flatItems.map((it) => [it.key, []]));
  for (const [recKey, ik] of Object.entries(st.alocacoes)) {
    const list = byItemKey.get(ik);
    const entry = idx.get(recKey);
    if (!list || !entry) continue;
    list.push({
      category: entry.cat,
      id: entry.rec.id,
      titulo: tituloRec(entry.rec),
      ano: entry.rec.ano,
      rec: entry.rec,
    });
  }
  for (const list of byItemKey.values()) {
    list.sort((a, b) => (Number(b.ano) || 0) - (Number(a.ano) || 0) || a.titulo.localeCompare(b.titulo, "pt-BR"));
  }

  const alocadosKeys = new Set(Object.keys(st.alocacoes));
  st.openItems ||= new Set();
  st.selKeys ||= new Set();
  for (const k of [...st.selKeys]) if (!idx.has(k)) st.selKeys.delete(k);
  if (st.agrupar == null) st.agrupar = true;
  st.openCurricGroups ||= new Set();
  const semCompAlocados = [...alocadosKeys].filter((k) => {
    const e = idx.get(k);
    return e && !temComprovante(e.rec);
  }).length;

  // lista filtrada da esquerda (currículo do candidato)
  const q = st.q.trim().toLowerCase();
  const listaEsq = [];
  for (const [cat, rows] of Object.entries(st.regs || {})) {
    if (st.catFiltro && cat !== st.catFiltro) continue;
    for (const r of rows || []) {
      const k = `${cat}:${r.id}`;
      const alocado = alocadosKeys.has(k);
      if (st.filtro === "nao" && alocado) continue;
      if (st.filtro === "com" && !temComprovante(r)) continue;
      const tit = tituloRec(r);
      if (q && !`${tit} ${r.tipo || ""} ${r.journal || ""} ${r.ano || ""}`.toLowerCase().includes(q)) continue;
      listaEsq.push({ key: k, cat, rec: r, alocado, titulo: tit });
    }
  }
  listaEsq.sort((a, b) => (Number(b.rec.ano) || 0) - (Number(a.rec.ano) || 0) || a.titulo.localeCompare(b.titulo, "pt-BR"));

  const catOpts = Object.keys(st.regs || {})
    .filter((c) => (st.regs[c] || []).length)
    .map((c) => `<option value="${escapeHtml(c)}" ${st.catFiltro === c ? "selected" : ""}>${escapeHtml(CATEGORY_SCHEMAS[c]?.name || c)} (${st.regs[c].length})</option>`)
    .join("");

  const itemOpts = flatItems
    .map((it) => `<option value="${escapeHtml(it.key)}">${it.item ? `${escapeHtml(it.item)}. ` : ""}${escapeHtml(it.label.slice(0, 52))}</option>`)
    .join("");

  const totalRegs = [...idx.keys()].length;

  const renderCard = (x) => {
    const url = linkComprovante(x.rec);
    const catN = CATEGORY_SCHEMAS[x.cat]?.name || x.cat;
    const checked = st.selKeys.has(x.key);
    return `<div class="bc-drag-card ${x.alocado ? "alocado" : ""} ${checked ? "sel" : ""}" data-rec-key="${escapeHtml(x.key)}">
      <div class="bc-drag-main">
        <input type="checkbox" class="bc-sel-chk" data-in-chk="${escapeHtml(x.key)}" ${checked ? "checked" : ""} title="Selecionar para arrastar em lote"/>
        <span class="bc-drag-grip" title="Arrastar para um item do barema">⋮⋮</span>
        <div class="bc-drag-txt">
          <div class="bc-drag-tit">${x.rec.ano ? `<span class="muted">${escapeHtml(String(x.rec.ano))}</span> ` : ""}${escapeHtml(x.titulo)}</div>
          <small class="muted">${escapeHtml(catN)}${x.rec.tipo ? ` · ${escapeHtml(x.rec.tipo)}` : ""}</small>
        </div>
      </div>
      <div class="bc-drag-acts">
        ${x.rec.path ? `<button type="button" class="rb-link" data-in-ver="${escapeHtml(x.key)}" title="Visualizar comprovante">📎</button>` : url ? `<a class="rb-link" href="${escapeHtml(url)}" title="Abrir link">🔗</a>` : `<span class="bc-err" title="Sem comprovante anexado">⚠️</span>`}
        <select class="form-select bc-quick-sel" data-in-quick="${escapeHtml(x.key)}" title="Alocar diretamente neste item do barema">
          <option value="">+ Alocar…</option>${itemOpts}
        </select>
      </div>
    </div>`;
  };

  let esqHtml = "";
  if (!listaEsq.length) {
    esqHtml = `<div class="bc-chart-empty">Nenhum registro neste filtro.</div>`;
  } else if (st.agrupar) {
    const grps = new Map();
    for (const x of listaEsq) {
      const catN = CATEGORY_SCHEMAS[x.cat]?.name || x.cat;
      const tipo = x.rec.tipo || "Geral";
      const gk = `${x.cat}||${tipo}`;
      if (!grps.has(gk)) grps.set(gk, { gk, label: `${catN} · ${tipo}`, items: [] });
      grps.get(gk).items.push(x);
    }
    esqHtml = [...grps.values()]
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))
      .map((g) => {
        const aberto = st.openCurricGroups.has(g.gk) || Boolean(q);
        const selCount = g.items.filter((x) => st.selKeys.has(x.key)).length;
        const allSel = selCount === g.items.length && g.items.length > 0;
        const keysStr = g.items.map((x) => x.key).join("|");
        return `<div class="bc-cur-grp">
          <div class="bc-cur-grp-h" data-group-keys="${escapeHtml(keysStr)}" title="Arraste este grupo ou marque a caixa para selecionar todos">
            <input type="checkbox" class="bc-sel-chk" data-in-grp-chk="${escapeHtml(keysStr)}" ${allSel ? "checked" : ""} title="Selecionar todos deste grupo"/>
            <button type="button" class="bc-cur-grp-btn" data-in-grp-tog="${escapeHtml(g.gk)}">
              <span class="bc-drop-chev">${aberto ? "▾" : "▸"}</span>
              <b>${escapeHtml(g.label)}</b>
              <span class="bc-drop-cnt">${g.items.length}</span>
              ${selCount ? `<small class="bc-ok-txt">${selCount} sel.</small>` : ""}
            </button>
            <span class="bc-drag-grip" title="Arrastar grupo inteiro para um item do barema">⋮⋮</span>
          </div>
          ${aberto ? `<div class="bc-cur-grp-body">${g.items.slice(0, 150).map(renderCard).join("")}${g.items.length > 150 ? `<p class="bc-hint">Mostrando 150 de ${g.items.length}. Use a busca para filtrar.</p>` : ""}</div>` : ""}
        </div>`;
      })
      .join("");
  } else {
    esqHtml = listaEsq.slice(0, 250).map(renderCard).join("") + (listaEsq.length > 250 ? `<p class="bc-hint">Mostrando 250 de ${listaEsq.length} registros. Use a busca para filtrar.</p>` : "");
  }

  view.shell(
    "Exportar currículo para inscrição",
    "Vincule seus registros e comprovantes diretamente aos itens do barema do edital antes de gerar o pacote (.zip)",
    `<div class="bc-insc-wrap">
      <div class="ql-step bc-insc-top">
        <div class="bc-insc-row">
          <label class="rb-field bc-insc-bsel"><span>Barema do edital</span>
            <select id="in-barema" class="form-select">${st.baremas.map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === barema?.id ? "selected" : ""}>${escapeHtml(b.name)}</option>`).join("")}</select>
            ${baremaHash ? `<small class="bc-hash" title="Código do barema: confira com o divulgado pela banca no edital. Se for diferente, a banca é avisada de que você usou outra versão do barema.">Código do barema: <b class="mono">${hashCurto(baremaHash)}</b></small>` : ""}
          </label>
          <label class="rb-field bc-insc-ano"><span>De (ano)</span><input id="in-de" class="form-input" type="number" placeholder="qualquer" value="${escapeHtml(st.de)}"/></label>
          <label class="rb-field bc-insc-ano"><span>Até (ano)</span><input id="in-ate" class="form-input" type="number" placeholder="atual" value="${escapeHtml(st.ate)}"/></label>
          <div class="bc-insc-top-acts">
            <button type="button" class="btn btn-secondary btn-sm" id="in-imp-json" title="Importar arquivo .json de barema divulgado pela banca">📂 Importar barema (.json)</button>
            <input type="file" id="in-json-file" accept=".json" hidden/>
            <button type="button" class="btn btn-secondary btn-sm" id="in-sugerir" ${barema ? "" : "disabled"} title="Pré-preencher automaticamente os itens óbvios (artigos, capítulos, resumos...)">⚡ Sugerir alocação</button>
            <button type="button" class="btn btn-secondary btn-sm" id="in-limpar" ${alocadosKeys.size ? "" : "disabled"}>🧹 Limpar</button>
          </div>
        </div>
        <div class="ql-tiles bc-insc-tiles">
          <div class="pd-tile good"><b>${escapeHtml(st.nome || "—")}</b><span>candidato (Dados Gerais)</span></div>
          <div class="pd-tile good"><b>${alocadosKeys.size} / ${totalRegs}</b><span>registros alocados no barema</span></div>
          <div class="pd-tile ${semCompAlocados ? "warn" : "good"}"><b>${semCompAlocados ? `${semCompAlocados} sem comprovante` : "100% comprovados"}</b><span>dos itens vinculados</span></div>
        </div>
        ${st.nome ? "" : `<p class="bc-warn">⚠️ Preencha seu nome em Dados Gerais › Ficha Cadastral para identificação no pacote.</p>`}
      </div>

      <div class="bc-insc-split">
        <section class="ql-step bc-insc-col">
          <div class="bc-insc-col-h">
            <div>
              <h4>📚 Meu Currículo Lattes (${listaEsq.length})</h4>
              <small class="muted">Marque as caixas e arraste em lote, ou arraste um grupo inteiro para o barema</small>
            </div>
            <button type="button" class="btn btn-secondary btn-sm ${st.agrupar ? "active" : ""}" id="in-agrupar" title="Agrupar registros conforme categorias e tipos do Lattes">${st.agrupar ? "🗂️ Agrupado" : "📄 Lista simples"}</button>
          </div>
          <div class="bc-insc-filters">
            <input id="in-q" class="form-input" placeholder="Buscar título, revista, ano…" value="${escapeHtml(st.q)}"/>
            <select id="in-cat" class="form-select"><option value="">Todas as categorias</option>${catOpts}</select>
            <div class="seg bc-insc-seg">
              <button type="button" data-in-fil="nao" class="${st.filtro === "nao" ? "on" : ""}">Não alocados</button>
              <button type="button" data-in-fil="com" class="${st.filtro === "com" ? "on" : ""}">Com PDF</button>
              <button type="button" data-in-fil="todos" class="${st.filtro === "todos" ? "on" : ""}">Todos</button>
            </div>
          </div>
          ${st.selKeys.size ? `<div class="bc-sel-bar">
            <span><b>${st.selKeys.size}</b> selecionado(s) — arraste qualquer marcado ou:</span>
            <select class="form-select bc-quick-sel" id="in-batch-alloc"><option value="">Alocar selecionados em…</option>${itemOpts}</select>
            <button type="button" class="btn btn-secondary btn-sm" id="in-sel-clear">Limpar seleção</button>
          </div>` : ""}
          <div class="bc-insc-list">${esqHtml}</div>
        </section>

        <section class="ql-step bc-insc-col">
          <div class="bc-insc-col-h">
            <div>
              <h4>📋 Itens do Barema (${escapeHtml(barema?.name || "—")})</h4>
              <small class="muted">Arraste os comprovantes para o item correspondente · clique no item para expandir</small>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="in-toggle-all">${st.openItems.size ? "Recolher tudo" : "Expandir tudo"}</button>
          </div>
          <div class="bc-insc-list bc-barema-list">
            ${secoes
              .map(
                (sec) => `<div class="bc-drop-sec">
                  ${secoes.length > 1 || sec.id !== "__barema" ? `<div class="bc-drop-sec-h"><b>${escapeHtml(sec.name)}</b></div>` : ""}
                  ${sec.items
                    .map((it) => {
                      const list = byItemKey.get(it.key) || [];
                      const aberto = st.openItems.has(it.key);
                      return `<div class="bc-drop-item ${list.length ? "has" : ""} ${aberto ? "open" : ""}" data-drop-item="${escapeHtml(it.key)}">
                        <div class="bc-drop-head" data-in-toggle-item="${escapeHtml(it.key)}">
                          <div class="bc-drop-title">
                            <span class="bc-drop-chev">${aberto ? "▾" : "▸"}</span>
                            ${it.item ? `<span class="bcw-cod">${escapeHtml(it.item)}</span>` : ""}
                            <b>${escapeHtml(it.label)}</b>
                            ${list.length ? `<span class="bc-drop-cnt">${list.length}</span>` : ""}
                          </div>
                          <div class="bc-drop-meta">
                            <span class="muted">${list.length ? `${list.length} vinculado(s)` : "vazio"}</span>
                          </div>
                        </div>
                        ${aberto
                          ? list.length
                            ? `<ul class="bc-drop-recs">${list
                                .map((s) => {
                                  const rk = `${s.category}:${s.id}`;
                                  const semComp = !temComprovante(s.rec || {});
                                  return `<li class="bc-drop-rec ${semComp ? "sem-comp" : ""}" data-rec-key="${escapeHtml(rk)}">
                                    <span class="bc-drag-grip">⋮⋮</span>
                                    <span class="bc-drop-rec-tit">${s.ano ? `<span class="muted">${escapeHtml(String(s.ano))}</span> ` : ""}${escapeHtml(s.titulo || "(sem título)")}</span>
                                    ${semComp ? `<span class="bc-err" title="Sem comprovante anexado">⚠️ sem comprovante</span>` : s.rec?.path ? `<button type="button" class="rb-link" data-in-ver="${escapeHtml(rk)}" title="Ver comprovante">📎</button>` : `<span title="Comprovante por link">🔗</span>`}
                                    <button type="button" class="rb-link bc-drop-rem" data-in-rem="${escapeHtml(rk)}" title="Remover deste item">✕</button>
                                  </li>`;
                                })
                                .join("")}</ul>`
                            : `<div class="bc-drop-empty">Arraste registros para este item</div>`
                          : ""}
                      </div>`;
                    })
                    .join("")}
                </div>`
              )
              .join("")}
          </div>
        </section>
      </div>

      <div class="ql-step bc-insc-foot">
        <label class="rb-switch"><input type="checkbox" id="bc-com-pdf" ${st.semPdf ? "" : "checked"} ${st.busy ? "disabled" : ""}/><i></i><span>Incluir o <b>PDF do currículo com os comprovantes</b>. Todos os registros do banco continuam no pacote, destacando para a banca os itens alocados acima.</span></label>
        <div class="ql-actions">
          <button type="button" class="btn btn-primary" id="bc-export" ${st.busy || !barema ? "disabled" : ""}>${st.busy ? "Gerando o pacote…" : "📦 Gerar pacote de inscrição (.zip)"}</button>
        </div>
        ${st.progress ? `<div class="bc-progress"><div class="rb-bar"><div class="rb-bar-fill" style="width:${st.progress.pct}%"></div></div><small>${escapeHtml(st.progress.label)}</small></div>` : ""}
        ${st.result ? `<div class="bc-ok">✅ Pacote gerado: <b>${escapeHtml(st.result.path)}</b> · ${(st.result.bytes / 1048576).toFixed(1)} MB · ${st.result.files} comprovante(s)${st.result.comPdf ? " + PDF do currículo" : ""}
          <button type="button" class="rb-link" id="bc-reveal">Mostrar na pasta</button>
          ${st.result.codigo ? `<div class="bc-codigo"><span>Código da inscrição</span><b class="mono" title="${escapeHtml(st.result.codigo)}">${hashCurto(st.result.codigo)}</b>
            <button type="button" class="btn btn-secondary btn-sm" id="bc-copiar-cod" title="Copia o código completo">📋 Copiar</button>
            <small>Informe este código no formulário de inscrição (ou no e-mail ao programa). Com ele, a banca confere que o pacote recebido é exatamente o que você gerou. Qualquer alteração no .zip muda o código.</small></div>` : ""}</div>`
        : ultimo?.codigo ? `<div class="bc-hint">Último pacote gerado com este barema em ${escapeHtml(new Date(ultimo.em).toLocaleString("pt-BR"))}: código da inscrição <b class="mono" title="${escapeHtml(ultimo.codigo)}">${hashCurto(ultimo.codigo)}</b> <button type="button" class="rb-link" id="bc-copiar-cod">copiar</button></div>` : ""}
      </div>
    </div>`
  );

  const el = view.el;
  const rerender = () => {
    const scL = el.querySelector(".bc-insc-list:not(.bc-barema-list)")?.scrollTop || 0;
    const scR = el.querySelector(".bc-barema-list")?.scrollTop || 0;
    renderInscricaoTool(view).then(() => {
      const l2 = view.el.querySelector(".bc-insc-list:not(.bc-barema-list)");
      const r2 = view.el.querySelector(".bc-barema-list");
      if (l2) l2.scrollTop = scL;
      if (r2) r2.scrollTop = scR;
    });
  };

  el.querySelector("#in-barema")?.addEventListener("change", (e) => {
    st.baremaId = e.target.value;
    const b = st.baremas.find((x) => x.id === st.baremaId);
    const d = st.drafts[st.baremaId];
    st.de = d?.de ?? (b?.yearFrom || "");
    st.ate = d?.ate ?? (b?.yearTo || "");
    st.alocacoes = { ...(d?.alocacoes || {}) };
    rerender();
  });

  el.querySelector("#in-de")?.addEventListener("change", (e) => {
    st.de = e.target.value.trim();
    saveDraft(st);
    rerender();
  });
  el.querySelector("#in-ate")?.addEventListener("change", (e) => {
    st.ate = e.target.value.trim();
    saveDraft(st);
    rerender();
  });

  el.querySelector("#in-q")?.addEventListener("input", (e) => {
    st.q = e.target.value;
    rerender();
    const inp = view.el.querySelector("#in-q");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });
  el.querySelector("#in-cat")?.addEventListener("change", (e) => {
    st.catFiltro = e.target.value;
    rerender();
  });
  el.querySelectorAll("[data-in-fil]").forEach((b) =>
    b.addEventListener("click", () => {
      st.filtro = b.dataset.inFil;
      rerender();
    })
  );

  el.querySelector("#in-imp-json")?.addEventListener("click", () => el.querySelector("#in-json-file")?.click());
  el.querySelector("#in-json-file")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      const lista = extrairBaremasJson(parsed, f.name);
      if (!lista.length) return showToast("Nenhum barema válido encontrado no JSON.", "error");
      // id fixo pelo conteúdo: importar o mesmo barema de novo substitui o anterior
      for (const b of lista) {
        b.id = `user_${(await hashBarema(b)).slice(0, 12)}`;
        b.custom = true;
        st.baremasSaved[b.id] = b;
      }
      await api.setSetting("score_baremas", st.baremasSaved);
      st.baremas = resolveBaremas(st.baremasSaved);
      st.baremaId = lista[0].id;
      const d = st.drafts[st.baremaId];
      st.de = d?.de ?? (lista[0].yearFrom || "");
      st.ate = d?.ate ?? (lista[0].yearTo || "");
      st.alocacoes = { ...(d?.alocacoes || {}) };
      showToast(`Barema "${lista[0].name}" importado.`, "success");
      rerender();
    } catch (err) {
      showToast(`Erro ao importar JSON: ${err?.message || err}`, "error");
    }
  });

  el.querySelector("#in-sugerir")?.addEventListener("click", () => {
    if (!barema) return;
    const autoSc = scoreRecords(barema, st.regs, { onlyWithProof: false, period, modoAlocacao: "auto" });
    let add = 0;
    for (const it of autoSc.items) {
      const rk = `${it.category}:${it.id}`;
      if (!st.alocacoes[rk] && it.itemKey) {
        st.alocacoes[rk] = it.itemKey;
        add++;
      }
    }
    saveDraft(st);
    showToast(add ? `${add} registro(s) pré-alocados no barema. Revise e ajuste arrastando se necessário.` : "Nenhum novo registro enquadrado automaticamente.", "info");
    rerender();
  });

  el.querySelector("#in-limpar")?.addEventListener("click", () => {
    if (!window.confirm("Limpar todas as alocações deste barema?")) return;
    st.alocacoes = {};
    saveDraft(st);
    rerender();
  });

  el.querySelectorAll("[data-in-quick]").forEach((sel) =>
    sel.addEventListener("change", () => {
      if (!sel.value) return;
      st.alocacoes[sel.dataset.inQuick] = sel.value;
      saveDraft(st);
      rerender();
    })
  );

  el.querySelectorAll("[data-in-rem]").forEach((b) =>
    b.addEventListener("click", () => {
      delete st.alocacoes[b.dataset.inRem];
      saveDraft(st);
      rerender();
    })
  );

  el.querySelectorAll("[data-in-ver]").forEach((b) =>
    b.addEventListener("click", () => {
      const entry = idx.get(b.dataset.inVer);
      if (entry && view.previewer) view.previewer.open(entry.rec);
    })
  );

  el.querySelector("#in-toggle-all")?.addEventListener("click", () => {
    if (st.openItems.size) st.openItems.clear();
    else flatItems.forEach((it) => st.openItems.add(it.key));
    rerender();
  });

  el.querySelectorAll("[data-in-toggle-item]").forEach((h) =>
    h.addEventListener("click", () => {
      const k = h.dataset.inToggleItem;
      if (st.openItems.has(k)) st.openItems.delete(k);
      else st.openItems.add(k);
      rerender();
    })
  );

  el.querySelector("#in-agrupar")?.addEventListener("click", () => {
    st.agrupar = !st.agrupar;
    rerender();
  });

  el.querySelectorAll("[data-in-grp-tog]").forEach((b) =>
    b.addEventListener("click", () => {
      const k = b.dataset.inGrpTog;
      if (st.openCurricGroups.has(k)) st.openCurricGroups.delete(k);
      else st.openCurricGroups.add(k);
      rerender();
    })
  );

  el.querySelectorAll("[data-in-chk]").forEach((chk) =>
    chk.addEventListener("change", () => {
      const k = chk.dataset.inChk;
      if (chk.checked) st.selKeys.add(k);
      else st.selKeys.delete(k);
      rerender();
    })
  );

  el.querySelectorAll("[data-in-grp-chk]").forEach((chk) =>
    chk.addEventListener("change", () => {
      const keys = chk.dataset.inGrpChk.split("|").filter(Boolean);
      for (const k of keys) {
        if (chk.checked) st.selKeys.add(k);
        else st.selKeys.delete(k);
      }
      rerender();
    })
  );

  el.querySelector("#in-sel-clear")?.addEventListener("click", () => {
    st.selKeys.clear();
    rerender();
  });

  el.querySelector("#in-batch-alloc")?.addEventListener("change", (e) => {
    const targetItem = e.target.value;
    if (!targetItem) return;
    for (const k of st.selKeys) st.alocacoes[k] = targetItem;
    st.selKeys.clear();
    saveDraft(st);
    rerender();
  });

  // Drag & Drop via Pointer Events (suporta item único, seleção em lote ou grupo inteiro)
  el.querySelectorAll("[data-rec-key], [data-group-keys]").forEach((card) => {
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button, a, select, input, option")) return;
      e.preventDefault();
      const isGroup = Boolean(card.dataset.groupKeys);
      const rk = card.dataset.recKey;
      const keysToMove = isGroup
        ? card.dataset.groupKeys.split("|").filter(Boolean)
        : st.selKeys.has(rk) && st.selKeys.size > 1
          ? [...st.selKeys]
          : [rk];
      if (!keysToMove.length) return;
      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;
      let ghost = null;
      let hovered = null;
      const rightList = el.querySelector(".bc-barema-list");
      let raf = 0;
      let lastY = startY;

      const autoScroll = () => {
        raf = 0;
        if (!dragging || !rightList) return;
        const r = rightList.getBoundingClientRect();
        const edge = 44;
        const v = lastY < r.top + edge ? -(r.top + edge - lastY) : lastY > r.bottom - edge ? lastY - (r.bottom - edge) : 0;
        if (!v) return;
        rightList.scrollTop += Math.max(-16, Math.min(16, v / 2));
        raf = requestAnimationFrame(autoScroll);
      };

      const onMove = (ev) => {
        lastY = ev.clientY;
        if (!dragging) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
          dragging = true;
          document.body.classList.add("bc-dragging");
          window.getSelection?.()?.removeAllRanges?.();
          card.classList.add("dragging");
          const tit = keysToMove.length > 1
            ? `📦 ${keysToMove.length} registros selecionados`
            : card.querySelector(".bc-drag-tit, .bc-drop-rec-tit")?.textContent?.trim() || "Registro";
          ghost = document.createElement("div");
          ghost.className = "bc-drag-ghost";
          ghost.textContent = tit.length > 52 ? `${tit.slice(0, 51)}…` : tit;
          document.body.appendChild(ghost);
        }
        if (ghost) {
          ghost.style.left = `${ev.clientX + 12}px`;
          ghost.style.top = `${ev.clientY + 12}px`;
        }
        const under = document.elementFromPoint(ev.clientX, ev.clientY);
        const zone = under?.closest?.("[data-drop-item]") || null;
        if (hovered && hovered !== zone) hovered.classList.remove("over");
        hovered = zone;
        if (hovered) hovered.classList.add("over");
        if (!raf && rightList) raf = requestAnimationFrame(autoScroll);
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);
        if (raf) cancelAnimationFrame(raf);
        document.body.classList.remove("bc-dragging");
        card.classList.remove("dragging");
        ghost?.remove();
        if (hovered) {
          hovered.classList.remove("over");
          const targetItem = hovered.dataset.dropItem;
          if (targetItem) {
            let changed = false;
            for (const k of keysToMove) {
              if (st.alocacoes[k] !== targetItem) {
                st.alocacoes[k] = targetItem;
                changed = true;
              }
            }
            if (keysToMove.length > 1 || st.selKeys.has(rk)) st.selKeys.clear();
            if (changed) {
              saveDraft(st);
              rerender();
            }
          }
        }
      };

      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onUp, true);
    });
  });

  el.querySelector("#bc-com-pdf")?.addEventListener("change", (e) => (st.semPdf = !e.target.checked));
  el.querySelector("#bc-copiar-cod")?.addEventListener("click", () => {
    const cod = st.result?.codigo || ultimo?.codigo;
    navigator.clipboard?.writeText(cod).then(() => showToast("Código da inscrição copiado.", "success"), () => showToast(cod, "info", 15000));
  });
  el.querySelector("#bc-reveal")?.addEventListener("click", () => api.revealInExplorer(st.result.path).catch((e) => showToast(String(e), "error")));
  el.querySelector("#bc-export")?.addEventListener("click", async () => {
    if (!barema) return;
    if (barema.onlyWithProof && semCompAlocados > 0) {
      if (!window.confirm(`Este barema exige comprovante e há ${semCompAlocados} registro(s) alocado(s) sem comprovante anexado. Deseja gerar o pacote mesmo assim?`)) return;
    }
    if (alocadosKeys.size === 0) {
      if (!window.confirm("Nenhum registro foi alocado nos itens do barema ainda. Deseja gerar o pacote mesmo assim?")) return;
    }
    const d = new Date();
    const dest = await api.selectSavePath(`Inscricao_${slug(st.nome || "candidato")}_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.zip`, "zip").catch(() => null);
    if (!dest) return;
    st.busy = true;
    st.result = null;
    st.progress = { pct: 0, label: "Preparando…" };
    rerender();
    const off = await api.onBackupProgress(({ done, total, name }) => {
      st.progress = { pct: Math.round((done / Math.max(1, total)) * 100), label: `${done}/${total} · ${name}` };
      const bar = view.el.querySelector(".bc-progress .rb-bar-fill");
      const lab = view.el.querySelector(".bc-progress small");
      if (bar) bar.style.width = `${st.progress.pct}%`;
      if (lab) lab.textContent = st.progress.label;
    });
    const mostra = (pct, label) => {
      st.progress = { pct, label };
      const bar = view.el.querySelector(".bc-progress .rb-bar-fill");
      const lab = view.el.querySelector(".bc-progress small");
      if (bar) bar.style.width = `${pct}%`;
      if (lab) lab.textContent = label;
    };
    try {
      let pdfPath = null;
      if (!st.semPdf) {
        const { buildFullDossier } = await import("../reportBuilder.js");
        const res = await buildFullDossier({
          compress: false,
          onProgress: ({ done, total, label }) => mostra(Math.round((done / Math.max(1, total)) * 100), `PDF do currículo · ${label}`),
        });
        if (res?.bytes) {
          mostra(100, "Gravando o PDF do currículo…");
          pdfPath = await api.writePreviewTemp(`curriculo_${slug(st.nome || "candidato")}.pdf`, res.bytes);
        }
      }
      mostra(0, "Montando o pacote…");
      const metaJson = JSON.stringify({
        version: 1,
        baremaId: barema.id,
        baremaHash: await hashBarema(barema),
        barema,
        de: st.de || "",
        ate: st.ate || "",
        alocacoes: st.alocacoes,
      });
      st.result = await api.exportInscricao(dest, pdfPath, metaJson);
      st.result.comPdf = Boolean(pdfPath);
      if (st.result.codigo) {
        st.drafts[barema.id] = { ...st.drafts[barema.id], pacote: { codigo: st.result.codigo, em: new Date().toISOString(), path: st.result.path } };
        saveDraft(st);
      }
      showToast("Pacote de inscrição gerado.", "success");
    } catch (e) {
      showToast(`Erro ao gerar o pacote: ${e}`, "error", 7000);
    } finally {
      off?.();
      st.busy = false;
      st.progress = null;
      if (view.active === "inscricao") rerender();
    }
  });
}
