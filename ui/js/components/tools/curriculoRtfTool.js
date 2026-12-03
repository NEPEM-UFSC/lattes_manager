// Ferramenta "Formatar currículo (RTF do Lattes)": lê o RTF gerado pela Plataforma Lattes (ou
// regravado no Word) e monta o currículo num dos designs de PDF do Lattes Manager, sem precisar
// importar nada para o banco. As seções vêm do próprio arquivo, então serve para qualquer
// currículo (e para o de outras pessoas, ex.: membros de uma banca).

import { api } from "../../api.js";
import { escapeHtml, showToast } from "../../utils.js";
import { REPORT_THEMES, DEFAULT_THEME } from "../../pdf/themes.js";
import { estruturarLattes, IDENTIFICACAO, lerRtf, paraRelatorio, PESSOAIS, ROTULOS_CAPA, TOTAIS } from "../../rtfLattes.js";

const slug = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "") || "curriculo";

/** Seções que começam marcadas: todas menos dados pessoais, totais e a identificação (vai na capa). */
const marcadaPorPadrao = (s) => !PESSOAIS.test(s.name) && !TOTAIS.test(s.name) && !IDENTIFICACAO.test(s.name);

function lerArquivo(st, file) {
  return file.arrayBuffer().then((buf) => {
    const pars = lerRtf(new Uint8Array(buf));
    const cv = estruturarLattes(pars);
    if (!cv.secoes.length) throw new Error("Não encontrei seções de currículo neste arquivo. Ele foi gerado pelo Lattes (Gerar RTF)?");
    st.arquivo = file.name;
    st.cv = cv;
    st.incluir = new Set(cv.secoes.map((s, k) => (marcadaPorPadrao(s) ? k : -1)).filter((k) => k >= 0));
    st.titulo ||= "Curriculum Vitae";
    st.pdf = null;
  });
}

/** Seções marcadas, dados da capa e período, comuns ao PDF e ao Word. */
function dadosCv(st) {
  const sections = paraRelatorio(st.cv, { incluir: st.incluir, descricoes: st.descricoes });
  if (!sections.length) throw new Error("Marque pelo menos uma seção.");
  const rows = st.cv.rows.filter(([k, v]) => v && ROTULOS_CAPA.test(k));
  const anos = sections.flatMap((s) => s.items.map((i) => Number(i.ano))).filter((a) => a > 1950 && a < 2100);
  return { sections, rows, anos };
}

async function montarDocx(st) {
  const { sections, rows, anos } = dadosCv(st);
  const { gerarDocx } = await import("../../docxCurriculo.js");
  return gerarDocx({
    titulo: st.titulo || "Curriculum Vitae",
    subtitulo: st.subtitulo || "",
    nome: st.cv.nome || "",
    capa: rows,
    resumo: st.cv.resumo || "",
    periodo: anos.length ? `${Math.min(...anos)} – ${Math.max(...anos)}` : "",
    sections,
    design: st.design || DEFAULT_THEME,
  });
}

async function montarPdf(st) {
  const { loadLibs } = await import("../reportBuilder.js");
  await loadLibs();
  const { sections, rows, anos } = dadosCv(st);
  const { buildReport } = await import("../../pdf/buildReport.js");
  return buildReport({
    curriculo: true,
    profile: { nome: st.cv.nome || "", resumo: st.cv.resumo || "", rows, photo: null },
    title: st.titulo || "Curriculum Vitae",
    subtitle: st.subtitulo || sections.map((s) => s.name).slice(0, 6).join(" · "),
    periodLabel: anos.length ? `${Math.min(...anos)} – ${Math.max(...anos)}` : "",
    includeResumo: Boolean(st.cv.resumo),
    firstPageOnly: false,
    compress: false,
    qr: false,
    design: st.design || DEFAULT_THEME,
    sections,
    version: await api.getAppVersion().catch(() => ""),
  });
}

export function renderCurriculoRtfTool(view) {
  const st = view.state;
  st.design ||= DEFAULT_THEME;
  const cv = st.cv;
  const total = cv ? cv.secoes.reduce((a, s) => a + s.items.length, 0) : 0;
  const marcados = cv ? cv.secoes.reduce((a, s, k) => a + (st.incluir.has(k) ? s.items.length : 0), 0) : 0;
  const capa = cv ? cv.rows.filter(([k, v]) => v && ROTULOS_CAPA.test(k)) : [];

  const secoes = cv
    ? cv.secoes
      .map((s, k) => {
        const tipos = [...new Set(s.items.map((i) => i.tipo).filter(Boolean))];
        const aviso = PESSOAIS.test(s.name) ? "dados pessoais" : TOTAIS.test(s.name) ? "resumo numérico" : IDENTIFICACAO.test(s.name) ? "vai para a capa" : "";
        return `<label class="cr-sec ${st.incluir.has(k) ? "on" : ""}">
          <input type="checkbox" data-cr-sec="${k}" ${st.incluir.has(k) ? "checked" : ""} ${IDENTIFICACAO.test(s.name) ? "disabled" : ""}/>
          <span class="cr-sec-txt"><b>${escapeHtml(s.name)}</b>${aviso ? ` <small class="cr-aviso">${aviso}</small>` : ""}
            ${tipos.length ? `<small class="muted">${escapeHtml(tipos.slice(0, 4).join(" · "))}${tipos.length > 4 ? ` · +${tipos.length - 4}` : ""}</small>` : ""}</span>
          <span class="cr-n">${s.items.length}</span>
        </label>`;
      })
      .join("")
    : "";

  view.shell(
    "Formatar currículo (RTF do Lattes)",
    "Transforma o RTF gerado pela Plataforma Lattes num PDF com um dos designs do Lattes Manager",
    `<div class="cr-wrap">
      <section class="ql-step">
        <h4>1 · Arquivo RTF</h4>
        <p class="bc-hint">No Lattes, abra o currículo (Visualizar currículo) e use <b>Gerar RTF</b> no topo da página. Também serve o RTF regravado no Word. Funciona com o seu currículo ou com o de outra pessoa; nada é importado para o banco.</p>
        <div class="ql-actions">
          <label class="btn ${cv ? "btn-secondary" : "btn-primary"}">📄 ${cv ? "Trocar arquivo" : "Escolher o arquivo .rtf"}<input type="file" accept=".rtf,application/rtf,text/rtf" data-cr-arq hidden/></label>
          ${cv ? `<span class="cr-arq">${escapeHtml(st.arquivo)} · <b>${escapeHtml(cv.nome || "sem nome")}</b> · ${cv.secoes.length} seções · ${total} itens</span>` : ""}
        </div>
        ${st.lendo ? `<p class="bc-hint"><span class="spinner sm"></span> Lendo o arquivo…</p>` : ""}
      </section>
      ${cv ? `
      <section class="ql-step">
        <div class="pd-toolbar"><h4>2 · Seções do currículo</h4>
          <div class="pd-toolbar-actions"><button type="button" class="rb-link" data-cr-todas="1">marcar todas</button> · <button type="button" class="rb-link" data-cr-todas="0">desmarcar todas</button></div></div>
        <p class="bc-hint">Lidas do próprio arquivo, na ordem do Lattes. Dados pessoais (endereço, telefones, documentos) e os totais começam desmarcados.</p>
        <div class="cr-secs">${secoes}</div>
        <label class="rb-switch"><input type="checkbox" data-cr-desc ${st.descricoes ? "checked" : ""}/><i></i><span>Incluir as descrições longas (projetos, objetivos das linhas de pesquisa)</span></label>
        ${capa.length ? `<p class="bc-hint">Na capa: ${capa.map(([k, v]) => `<b>${escapeHtml(k)}</b> ${escapeHtml(v)}`).join(" · ")}</p>` : ""}
      </section>
      <section class="ql-step">
        <h4>3 · Design e títulos</h4>
        <div class="cr-designs">${REPORT_THEMES.map((t) => `<button type="button" class="cr-design ${st.design === t.id ? "on" : ""}" data-cr-design="${t.id}"><b>${escapeHtml(t.name)}</b><small>${escapeHtml(t.desc || "")}</small></button>`).join("")}</div>
        <div class="bc-row">
          <label class="rb-field"><span>Título da capa</span><input class="form-input" data-cr-titulo value="${escapeHtml(st.titulo || "")}" placeholder="Curriculum Vitae"/></label>
          <label class="rb-field"><span>Subtítulo (opcional)</span><input class="form-input" data-cr-sub value="${escapeHtml(st.subtitulo || "")}" placeholder="ex.: Concurso para Professor Adjunto — Edital 12/2026"/></label>
        </div>
        <div class="ql-actions">
          <button type="button" class="btn btn-secondary" data-cr="previa" ${st.gerando || !marcados ? "disabled" : ""}>👁 Pré-visualizar</button>
          <button type="button" class="btn btn-primary" data-cr="salvar" ${st.gerando || !marcados ? "disabled" : ""}>${st.gerando ? "Gerando…" : "💾 Salvar PDF"}</button>
          <button type="button" class="btn btn-secondary" data-cr="docx" ${st.gerando || !marcados ? "disabled" : ""} title="Documento editável no Word ou no LibreOffice, com a fonte e a cor do design escolhido, sumário automático e numeração das páginas">📝 Salvar Word (.docx)</button>
          <span class="bc-hint">${marcados} itens em ${st.incluir.size} seções</span>
        </div>
      </section>` : ""}
    </div>`
  );
  bind(view, st);
}

function bind(view, st) {
  const o = view.el;
  const redesenha = () => renderCurriculoRtfTool(view);
  o.querySelector("[data-cr-arq]")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    st.lendo = true;
    redesenha();
    try {
      await lerArquivo(st, file);
      showToast(`Currículo lido: ${st.cv.secoes.length} seções.`, "success");
    } catch (err) {
      showToast(String(err?.message || err), "error", 8000);
    } finally {
      st.lendo = false;
      redesenha();
    }
  });
  o.querySelectorAll("[data-cr-sec]").forEach((c) =>
    c.addEventListener("change", () => {
      const k = Number(c.dataset.crSec);
      c.checked ? st.incluir.add(k) : st.incluir.delete(k);
      redesenha();
    })
  );
  o.querySelectorAll("[data-cr-todas]").forEach((b) =>
    b.addEventListener("click", () => {
      const todas = b.dataset.crTodas === "1";
      st.incluir = new Set(todas ? st.cv.secoes.map((s, k) => (IDENTIFICACAO.test(s.name) ? -1 : k)).filter((k) => k >= 0) : []);
      redesenha();
    })
  );
  o.querySelector("[data-cr-desc]")?.addEventListener("change", (e) => (st.descricoes = e.target.checked));
  o.querySelectorAll("[data-cr-design]").forEach((b) =>
    b.addEventListener("click", () => {
      st.design = b.dataset.crDesign;
      redesenha();
    })
  );
  o.querySelector("[data-cr-titulo]")?.addEventListener("input", (e) => (st.titulo = e.target.value));
  o.querySelector("[data-cr-sub]")?.addEventListener("input", (e) => (st.subtitulo = e.target.value));
  const gerar = async (salvar) => {
    st.gerando = true;
    redesenha();
    try {
      const nome = `Curriculo_${slug(st.cv.nome)}_${st.design}.pdf`;
      if (salvar) {
        const dest = await api.selectSavePath(nome).catch(() => null);
        if (!dest) return;
      }
      const res = await montarPdf(st);
      if (salvar) {
        const caminho = await api.writeReport(res.bytes);
        showToast(`PDF salvo (${res.pages} páginas).`, "success");
        api.revealInExplorer(caminho).catch(() => {});
      } else if (view.previewer) {
        view.previewer.openPdfBytes(res.bytes, nome, "Prévia · use “Salvar PDF” para gravar");
      }
    } catch (err) {
      console.error(err);
      showToast(`Erro ao gerar o PDF: ${err?.message || err}`, "error", 8000);
    } finally {
      st.gerando = false;
      if (view.active === "curriculo_rtf") redesenha();
    }
  };
  o.querySelector('[data-cr="previa"]')?.addEventListener("click", () => gerar(false));
  o.querySelector('[data-cr="salvar"]')?.addEventListener("click", () => gerar(true));
  o.querySelector('[data-cr="docx"]')?.addEventListener("click", async () => {
    try {
      const nome = `Curriculo_${slug(st.cv.nome)}.docx`;
      const dest = await api.selectSavePath(nome, "docx").catch(() => null);
      if (!dest) return;
      const bytes = await montarDocx(st);
      const caminho = await api.writeReport(bytes);
      showToast("Documento do Word salvo. Ao abrir, o Word pergunta se deve atualizar os campos: responda Sim para montar o sumário.", "success", 8000);
      api.revealInExplorer(caminho).catch(() => {});
    } catch (err) {
      console.error(err);
      showToast(`Erro ao gerar o .docx: ${err?.message || err}`, "error", 8000);
    }
  });
}

// exportado para testes
export { montarPdf as _montarPdf, montarDocx as _montarDocx, lerArquivo as _lerArquivo };
