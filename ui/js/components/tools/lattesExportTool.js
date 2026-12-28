// Exportar para o Lattes: gera o XML que o "Importar" da Plataforma Lattes aceita, com todos os
// registros, um período, os alterados desde uma data ou só o que ainda não está no Lattes.

import { api } from "../../api.js";
import { escapeHtml, showToast } from "../../utils.js";

const TOOL_ID = "lattes_export";
const XML_KEY = "lattes_export_xml";
const MAX_ROWS = 400;

const CATS = [
  ["producoes", "Produções"],
  ["patentes", "Softwares"],
  ["orientacoes", "Orientações"],
  ["bancas", "Bancas"],
  ["eventos", "Eventos"],
];
const CAT_LABEL = Object.fromEntries(CATS);
const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");
const key = (c) => `${c.category}:${c.id}`;

function filtro(st) {
  const num = (v) => (String(v || "").trim() ? Number(v) : null);
  return {
    categorias: [...st.cats],
    ano_de: num(st.anoDe),
    ano_ate: num(st.anoAte),
    desde: st.modo === "desde" ? st.desde || null : null,
    so_ausentes: st.modo === "ausentes",
    xml_path: st.xmlPath || null,
  };
}

async function listar(view, st) {
  if (!st.cats.size) {
    showToast("Escolha ao menos uma categoria.", "warning");
    return;
  }
  if (st.modo === "desde" && !st.desde) {
    showToast("Informe a data de início.", "warning");
    return;
  }
  st.loading = true;
  st.result = null;
  st.salvo = null;
  renderLattesExportTool(view);
  try {
    st.result = await api.exportLattesListar(filtro(st));
    st.sel = new Set(st.result.filter((c) => c.destino && c.titulo).map(key));
  } catch (e) {
    showToast(String(e), "error", 7000);
  } finally {
    st.loading = false;
  }
  if (view.active === TOOL_ID) renderLattesExportTool(view);
}

async function salvar(view, st) {
  const itens = (st.result || []).filter((c) => st.sel.has(key(c))).map((c) => [c.category, c.id]);
  if (!itens.length) return;
  st.saving = true;
  renderLattesExportTool(view);
  try {
    const r = await api.exportLattesSalvar(itens, st.xmlPath || null);
    if (r) {
      st.salvo = r;
      showToast(`XML gerado com ${fmt(r.itens)} itens.`, "success");
    }
  } catch (e) {
    showToast(String(e), "error", 8000);
  } finally {
    st.saving = false;
  }
  if (view.active === TOOL_ID) renderLattesExportTool(view);
}

export function renderLattesExportTool(view) {
  const st = view.state;
  st.modo ??= "ausentes";
  st.cats ??= new Set(CATS.map((c) => c[0]));
  st.anoDe ??= "";
  st.anoAte ??= "";
  st.desde ??= "";
  st.query ??= "";
  st.sel ??= new Set();
  st.xmlPath ??= localStorage.getItem(XML_KEY) || "";

  const res = st.result;
  const exportaveis = (res || []).filter((c) => c.destino && c.titulo);
  const fora = (res || []).filter((c) => !c.destino || !c.titulo);
  const nSel = exportaveis.filter((c) => st.sel.has(key(c))).length;
  const q = st.query.trim().toLowerCase();
  const rows = (res || []).filter((c) =>
    !q || [c.titulo, c.tipo, c.destino, String(c.ano ?? "")].some((s) => String(s || "").toLowerCase().includes(q))
  );
  const shown = rows.slice(0, MAX_ROWS);
  const porDestino = new Map();
  for (const c of exportaveis.filter((c) => st.sel.has(key(c)))) porDestino.set(c.destino, (porDestino.get(c.destino) || 0) + 1);

  const salvo = st.salvo;
  const body = `
    <div class="ql-wrap">
      <div class="ql-step">
        <div>
          <b>1. XML atual do seu currículo</b>
          <p>${st.xmlPath ? `<span class="mono">${escapeHtml(st.xmlPath)}</span>` : "O da pasta do currículo."} Baixe o mais recente no Lattes (Menu › Exportar › XML); o .zip serve. Ele é usado para saber o que já está lá e para numerar os itens novos.</p>
        </div>
        <div class="ql-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="lx-xml">📂 Escolher XML ou .zip…</button>
          ${st.xmlPath ? `<button type="button" class="btn btn-secondary btn-sm" id="lx-xml-clear" title="Usar o XML da pasta do currículo">✕</button>` : ""}
        </div>
      </div>

      <div class="ql-step lx-filtros">
        <div style="flex:1">
          <b>2. O que exportar</b>
          <div class="lx-modos">
            <label><input type="radio" name="lx-modo" value="ausentes" ${st.modo === "ausentes" ? "checked" : ""}> Só o que ainda não está no Lattes <small>(recomendado)</small></label>
            <label><input type="radio" name="lx-modo" value="desde" ${st.modo === "desde" ? "checked" : ""}> Criados ou alterados desde
              <input type="date" id="lx-desde" class="form-input" value="${escapeHtml(st.desde)}" ${st.modo === "desde" ? "" : "disabled"}></label>
            <label><input type="radio" name="lx-modo" value="tudo" ${st.modo === "tudo" ? "checked" : ""}> Tudo</label>
          </div>
          <div class="lx-linha">
            <span>Período (ano):</span>
            <input type="number" id="lx-de" class="form-input" placeholder="de" min="1950" max="2100" value="${escapeHtml(String(st.anoDe))}">
            <input type="number" id="lx-ate" class="form-input" placeholder="até" min="1950" max="2100" value="${escapeHtml(String(st.anoAte))}">
          </div>
          <div class="lx-linha">
            ${CATS.map(([k, l]) => `<label><input type="checkbox" data-cat="${k}" ${st.cats.has(k) ? "checked" : ""}> ${l}</label>`).join("")}
          </div>
        </div>
        <div class="ql-actions">
          <button type="button" class="btn btn-primary btn-sm" id="lx-listar" ${st.loading ? "disabled" : ""}>${st.loading ? "Conferindo…" : "🔎 Listar registros"}</button>
        </div>
      </div>

      ${res ? `
      <div class="ql-tiles">
        <div class="pd-tile good"><b>${fmt(nSel)}</b><span>selecionados para o XML</span></div>
        <div class="pd-tile ${fora.length ? "bad" : "good"}"><b>${fmt(fora.length)}</b><span>sem lugar no Importar do Lattes</span></div>
      </div>
      ${porDestino.size ? `<p class="lx-resumo">${[...porDestino].map(([d, n]) => `<span><b>${fmt(n)}</b> ${escapeHtml(d)}</span>`).join("")}</p>` : ""}

      <div class="pd-toolbar">
        <div class="pd-search"><input type="search" id="lx-busca" class="form-input" placeholder="Buscar por título, tipo ou ano…" value="${escapeHtml(st.query)}" aria-label="Buscar registros" /></div>
        <div class="pd-toolbar-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="lx-todos">✓ Marcar todos</button>
          <button type="button" class="btn btn-secondary btn-sm" id="lx-nenhum">Desmarcar</button>
          <button type="button" class="btn btn-primary btn-sm" id="lx-salvar" ${nSel && !st.saving ? "" : "disabled"}>${st.saving ? "Gerando…" : `💾 Gerar XML (${fmt(nSel)})`}</button>
        </div>
      </div>

      ${shown.length
        ? `<div class="tl-table"><table class="data-table pd-table lx-table">
            <thead><tr><th></th><th>Registro</th><th>Vai para</th><th>Observação</th></tr></thead>
            <tbody>${shown.map((c) => {
              const ok = c.destino && c.titulo;
              return `<tr class="${ok ? "" : "lx-fora"}">
                <td><input type="checkbox" data-sel="${escapeHtml(key(c))}" ${ok ? "" : "disabled"} ${st.sel.has(key(c)) ? "checked" : ""} aria-label="Incluir no XML"></td>
                <td><div class="pd-title">${escapeHtml(c.titulo || "(sem título)")}</div>
                  <div class="pd-meta">${[CAT_LABEL[c.category], c.tipo, c.ano ?? "sem ano", c.alterado ? `alterado em ${c.alterado.slice(0, 10).split("-").reverse().join("/")}` : ""].filter(Boolean).map((x) => escapeHtml(String(x))).join(" · ")}</div></td>
                <td>${c.destino ? escapeHtml(c.destino) : "—"}</td>
                <td class="pd-meta">${c.aviso ? escapeHtml(c.aviso) : ""}</td>
              </tr>`;
            }).join("")}</tbody></table></div>
          ${rows.length > shown.length ? `<p class="pd-more">Mostrando ${shown.length} de ${fmt(rows.length)}.</p>` : ""}`
        : `<p class="pd-empty">${st.modo === "ausentes" ? "Tudo o que está no app já está no Lattes, nesses filtros." : "Nenhum registro nesses filtros."}</p>`}
      ` : ""}

      ${salvo ? `
      <div class="ql-step lx-pronto">
        <div>
          <b>✅ XML gerado: ${fmt(salvo.itens)} itens</b>
          <p class="mono">${escapeHtml(salvo.path)}</p>
          ${salvo.avisos?.length ? `<details><summary>${fmt(salvo.avisos.length)} aviso(s)</summary><ul>${salvo.avisos.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul></details>` : ""}
        </div>
        <div class="ql-actions"><button type="button" class="btn btn-secondary btn-sm" id="lx-pasta">📁 Mostrar na pasta</button></div>
      </div>` : ""}

      <details class="lx-ajuda" ${salvo ? "open" : ""}>
        <summary>Como importar no Lattes</summary>
        <ol>
          <li>No Currículo Lattes, abra <b>Menu › Importar</b> e envie este arquivo <b>.xml</b> (o Importar não aceita .zip).</li>
          <li>No passo 2, marque os módulos e escolha em <b>"Produção C&amp;T a partir de"</b> o menor ano dos itens; senão os mais antigos nem aparecem.</li>
          <li>No passo 3, marque os itens com <b>quadrado verde</b> (novos). Os vermelhos já existem no seu currículo, pelo título, e o Lattes não deixa importá-los.</li>
          <li>Depois, complete no Lattes o que o app não guarda: instituição e curso das orientações e bancas, tipo de participação nos eventos, páginas e volume dos artigos.</li>
          <li>Produção artística: importe primeiro <b>um item só</b> e confira natureza, atividade e datas no Lattes antes de enviar o resto.</li>
          <li>Confira o resultado nas listas do Lattes: o Exportar só mostra a versão publicada, depois de você atualizar o currículo.</li>
        </ol>
        <p class="pd-more">Fora do Importar ficam formação, atuação profissional, projetos, prêmios e patentes: esses se cadastram direto no Lattes.</p>
      </details>
    </div>`;

  view.shell(
    "Exportar para o Lattes (XML)",
    "Gera o arquivo para o Importar do Currículo Lattes com o que você cadastrou aqui: tudo, um período, os alterados desde uma data ou só o que falta lá.",
    body
  );

  const el = view.el;
  const rerender = () => renderLattesExportTool(view);
  el.querySelector("#lx-xml")?.addEventListener("click", async () => {
    const p = await api.selectXmlFile().catch(() => null);
    if (!p) return;
    st.xmlPath = p;
    localStorage.setItem(XML_KEY, p);
    st.result = null;
    rerender();
  });
  el.querySelector("#lx-xml-clear")?.addEventListener("click", () => {
    st.xmlPath = "";
    localStorage.removeItem(XML_KEY);
    st.result = null;
    rerender();
  });
  el.querySelectorAll('input[name="lx-modo"]').forEach((r) =>
    r.addEventListener("change", () => {
      st.modo = r.value;
      st.result = null;
      rerender();
    })
  );
  el.querySelector("#lx-desde")?.addEventListener("change", (e) => (st.desde = e.target.value));
  el.querySelector("#lx-de")?.addEventListener("change", (e) => (st.anoDe = e.target.value));
  el.querySelector("#lx-ate")?.addEventListener("change", (e) => (st.anoAte = e.target.value));
  el.querySelectorAll("[data-cat]").forEach((c) =>
    c.addEventListener("change", () => {
      if (c.checked) st.cats.add(c.dataset.cat);
      else st.cats.delete(c.dataset.cat);
    })
  );
  el.querySelector("#lx-listar")?.addEventListener("click", () => listar(view, st));
  el.querySelector("#lx-busca")?.addEventListener("input", (e) => {
    st.query = e.target.value;
    const pos = e.target.selectionStart;
    rerender();
    const s = view.el.querySelector("#lx-busca");
    s?.focus();
    s?.setSelectionRange(pos, pos);
  });
  el.querySelectorAll("[data-sel]").forEach((c) =>
    c.addEventListener("change", () => {
      if (c.checked) st.sel.add(c.dataset.sel);
      else st.sel.delete(c.dataset.sel);
      rerender();
    })
  );
  el.querySelector("#lx-todos")?.addEventListener("click", () => {
    for (const c of rows) if (c.destino && c.titulo) st.sel.add(key(c));
    rerender();
  });
  el.querySelector("#lx-nenhum")?.addEventListener("click", () => {
    for (const c of rows) st.sel.delete(key(c));
    rerender();
  });
  el.querySelector("#lx-salvar")?.addEventListener("click", () => salvar(view, st));
  el.querySelector("#lx-pasta")?.addEventListener("click", () =>
    api.revealInExplorer(st.salvo.path).catch((e) => showToast(String(e), "error"))
  );
}
