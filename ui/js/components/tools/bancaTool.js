// Concursos e bancas:
//  - Exportar currículo para inscrição: o candidato gera o pacote (.zip com banco e comprovantes).
//  - Banca avaliadora: cadastra a instituição e os membros, cria processos, importa os pacotes dos
//    candidatos, pontua todos pelo barema escolhido, classifica e gera a ata (PDF) e a planilha.

import { api } from "../../api.js";
import { escapeHtml, showToast } from "../../utils.js";
import { labelSemCodigo, notasEntreCandidatos, resolveBaremas, scoreRecords } from "../../scoring.js";
import { carregarFi, comMetricas } from "../../revistas.js";
import { abrirCurriculo, atualizarCurriculo, bindRevisoes, itemRevisavel } from "./bancaCurriculo.js";
import { abaGraficos, bindGraficos } from "./bancaCharts.js";
import { hashBarema, hashConfere, hashCurto } from "./baremaEditor.js";

const KEY = "banca";
const FUNCOES = ["Presidente", "Membro", "Membro externo", "Secretário(a)", "Suplente"];
const fmtPts = (n) => Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const uid = () => Math.random().toString(36).slice(2, 10);
const hoje = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const slug = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "") || "arquivo";

// =====================================================================
// Pacote de inscrição (candidato)
// =====================================================================
export { renderInscricaoTool } from "./inscricaoTool.js";

// =====================================================================
// Banca avaliadora
// =====================================================================
async function carregar(st) {
  const [cfg, baremas, fi] = await Promise.all([api.getSetting(KEY).catch(() => null), api.getSetting("score_baremas").catch(() => null), carregarFi()]);
  st.fi = fi;
  st.cfg = {
    inst: { nome: "", sigla: "", unidade: "", departamento: "", cidade: "", uf: "", ...(cfg?.inst || {}) },
    membros: Array.isArray(cfg?.membros) ? cfg.membros : [],
    processos: Array.isArray(cfg?.processos) ? cfg.processos : [],
    ativo: cfg?.ativo || null,
  };
  st.baremas = resolveBaremas(baremas);
  if (!st.cfg.processos.some((p) => p.id === st.cfg.ativo)) st.cfg.ativo = st.cfg.processos[0]?.id || null;
  st.tab ||= st.cfg.processos.length > 1 ? "processos" : st.cfg.processos.length ? "candidatos" : "banca";
}

function salvar(st) {
  return api.setSetting(KEY, st.cfg).catch((e) => showToast(`Erro ao salvar: ${e}`, "error"));
}

const procAtivo = (st) => st.cfg.processos.find((p) => p.id === st.cfg.ativo) || null;

/** Código (hash) do barema: calculado uma vez por objeto e redesenha a tela quando fica pronto. */
function hashDoBarema(st, barema) {
  if (!barema) return null;
  st.hashes ||= new WeakMap();
  if (!st.hashes.has(barema)) {
    st.hashes.set(barema, null);
    hashBarema(barema)
      .then((h) => {
        st.hashes.set(barema, h);
        if (st.view?.active === "banca") renderBancaTool(st.view);
      })
      .catch(() => {});
  }
  return st.hashes.get(barema);
}

/**
 * Situação do pacote de inscrição: "conferido" (íntegro e igual ao código informado na inscrição),
 * "ok" (íntegro), "alterado" (não confere com o próprio selo), "divergente" (código diferente do
 * informado) ou "sem_selo" (pacote de versão anterior, sem código).
 */
export function situacaoPacote(c) {
  if (!c.codigo) return "sem_selo";
  if (c.codigoInformado && !hashConfere(c.codigoInformado, c.codigo)) return "divergente";
  if (c.integridade === "alterado") return "alterado";
  return c.codigoInformado ? "conferido" : "ok";
}

function seloPacote(c) {
  const sit = situacaoPacote(c);
  const lista = (c.alterados || []).slice(0, 12).join("\n");
  const [cls, txt, dica] = {
    conferido: ["ok", "✅ código conferido", "O pacote está íntegro e o código é igual ao informado pelo candidato na inscrição."],
    ok: ["ok", "✅ pacote íntegro", "O conteúdo confere com o selo do pacote. Para garantir que é o mesmo pacote enviado, digite o código que o candidato informou na inscrição."],
    alterado: ["bad", "⚠️ pacote alterado", `O conteúdo não confere com o selo gerado pelo Lattes Manager (arquivos mexidos depois da geração):\n${lista}`],
    divergente: ["bad", "⛔ código diferente do informado", "O código deste pacote não é o que o candidato informou na inscrição: o pacote recebido não é o mesmo que foi gerado na inscrição."],
    sem_selo: ["", "pacote sem código", "Pacote gerado por uma versão anterior do Lattes Manager, sem o código de integridade."],
  }[sit];
  return `<div class="bc-pacote">
    <span class="bc-selo ${cls}" title="${escapeHtml(dica)}">${txt}</span>
    ${c.codigo ? `<span class="mono bc-cod" title="Código da inscrição: ${escapeHtml(c.codigo)}">${hashCurto(c.codigo)}</span>
    <input class="form-input bc-cod-inf" data-cod-inf="${c.id}" value="${escapeHtml(c.codigoInformado || "")}" placeholder="código informado na inscrição" title="Código que o candidato informou no formulário de inscrição (completo ou os 12 primeiros dígitos)"/>` : ""}
  </div>`;
}

/** Situação do currículo de cada candidato: a ata só sai com todos revisados ou ausentes. */
export const estadoRevisao = (c) => (c.ausente ? "ausente" : c.revisado ? "revisado" : "pendente");
const pendentesRevisao = (proc) => proc.candidatos.filter((c) => estadoRevisao(c) === "pendente");

/** Botões Pendente / Revisado / Ausente de um candidato. */
function seletorRevisao(c) {
  const e = estadoRevisao(c);
  const op = [
    ["pendente", "Pendente", "Currículo ainda não revisado pela banca"],
    ["revisado", "✓ Revisado", "A banca conferiu o currículo e os comprovantes"],
    ["ausente", "Ausente", "Candidato ausente ou desclassificado: fica fora da classificação"],
  ];
  return `<div class="seg bc-rev-seg" role="group" aria-label="Revisão do currículo de ${escapeHtml(c.nome)}">${op
    .map(([k, t, dica]) => `<button type="button" class="${e === k ? `on ${k}` : ""}" data-cst="${c.id}|${k}" title="${dica}">${t}</button>`)
    .join("")}</div>`;
}

/**
 * Registros do candidato com as métricas das revistas dos artigos (Qualis efetivo, percentil,
 * CiteScore, SJR, fator de impacto), que os itens do barema podem usar como filtro.
 */
function regsDe(st, proc, cid) {
  const r = st.regs[cid];
  if (!r) return null;
  return comMetricas(r, st.met?.[cid], st.fi, { qualisFonte: proc.qualisFonte || "oficial", fiOpenAlex: Boolean(proc.fiOpenAlex) });
}

/** Pontua os candidatos do processo e devolve { colunas, linhas } já classificadas. */
function pontuar(st, proc) {
  const barema = st.baremas.find((b) => b.id === proc.baremaId);
  if (!barema) return { barema: null, colunas: [], linhas: [] };
  const procHash = hashDoBarema(st, barema);
  const period = proc.de || proc.ate ? { from: proc.de || null, to: proc.ate || null } : null;
  const colMap = new Map();
  // ordem dos grupos: a do barema (grupos definidos) e depois a de aparição
  for (const g of barema.groups || []) colMap.set(g.id, { key: g.id, name: g.name });
  const linhas = proc.candidatos.map((c) => {
    const regs = regsDe(st, proc, c.id);
    if (!regs) return { c, carregando: true, total: 0, grupos: {} };
    const meta = st.alocs?.[c.id];
    // alocação do candidato: vale se foi feita sobre o mesmo barema (mesmo código ou mesmo id)
    const mesmoId = Boolean(meta?.baremaId) && meta.baremaId === barema.id;
    const mesmoHash = Boolean(meta?.baremaHash && procHash) && meta.baremaHash === procHash;
    const usarAloc = Boolean(meta?.alocacoes && (mesmoHash || mesmoId || (!meta.baremaHash && !meta.baremaId)));
    // barema diferente: "alterado" (mesmo barema, editado depois) ou "outro" (barema de outro edital)
    const barDif = !meta?.alocacoes || mesmoHash
      ? null
      : meta.baremaHash
        ? procHash ? (mesmoId ? "alterado" : "outro") : null
        : meta.baremaId && !mesmoId ? "outro" : null;
    const sc = scoreRecords(barema, regs, {
      onlyWithProof: Boolean(proc.soComprovante),
      period,
      revisoes: proc.revisoes?.[c.id] || null,
      alocacoes: usarAloc ? meta.alocacoes : null,
      modoAlocacao: usarAloc ? "alocado" : "auto",
    });
    const grupos = {};
    for (const g of sc.groups) {
      if (!colMap.has(g.cat)) colMap.set(g.cat, { key: g.cat, name: g.name });
      grupos[g.cat] = g.pts;
    }
    const ajuste = Number(c.ajuste) || 0;
    const revisados = sc.items.filter((x) => x.revisado);
    return { c, sc, regs, grupos, bruto: sc.totalCapped, ajuste, total: Math.max(0, sc.totalCapped + ajuste), revisados, alocadoPorCandidato: usarAloc, barDif, metaHash: meta?.baremaHash || null };
  });
  // colunas por grupo só quando o barema é organizado em grupos (ou nas tabelas da RN 114); sem
  // grupos, os subtotais seriam por categoria do currículo, que não fazem parte da tabela do edital
  const porGrupo = (barema.groups || []).length > 0 || barema.mode === "rn114";
  const usadas = new Set(linhas.flatMap((l) => Object.keys(l.grupos)));
  const colunas = porGrupo ? [...colMap.values()].filter((g) => usadas.has(g.key) || (barema.groups || []).some((x) => x.id === g.key)) : [];
  // classificação: maior total primeiro; empates dividem a posição (1º, 1º, 3º)
  const validos = linhas.filter((l) => !l.c.ausente && !l.carregando).sort((a, b) => b.total - a.total || a.c.nome.localeCompare(b.c.nome, "pt-BR"));
  validos.forEach((l, i) => (l.pos = i > 0 && Math.abs(l.total - validos[i - 1].total) < 1e-9 ? validos[i - 1].pos : i + 1));
  // nota final entre os candidatos (ex.: maior = 10, menor = 7), se o barema definir
  const notas = notasEntreCandidatos(validos.map((l) => l.total), barema.nota);
  validos.forEach((l, i) => (l.nota = notas[i] ?? null));
  const resto = linhas.filter((l) => l.c.ausente || l.carregando);
  return { barema, colunas, linhas: [...validos, ...resto], comNota: notas.length > 0 };
}

// ---------- itens de nota (currículo + histórico, carta, referências...) ----------
const ITEM_CV = () => ({ id: "cv", nome: "Curriculum vitae", peso: 100, tipo: "curriculo" });

/** Itens de nota do processo (o currículo sempre presente). */
function itensDe(proc) {
  if (!Array.isArray(proc.itens) || !proc.itens.length) proc.itens = [ITEM_CV()];
  if (!proc.itens.some((i) => i.tipo === "curriculo")) proc.itens.unshift({ ...ITEM_CV(), peso: 0 });
  proc.notas ||= {};
  return proc.itens;
}

const numNota = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const avaliadores = (st, proc) => (proc.membros || []).map((id) => st.cfg.membros.find((m) => m.id === id)).filter(Boolean);

/**
 * Notas por item (média simples entre os avaliadores, ou nota única da banca), nota final
 * (média ponderada pelos pesos dos itens) e classificação final. A nota do currículo vem do
 * barema: a escala entre candidatos, se o barema tiver, ou 10 × pontos ÷ maior pontuação.
 */
function classificar(st, proc) {
  const pr = pontuar(st, proc);
  const itens = itensDe(proc);
  const avs = avaliadores(st, proc);
  const validos = pr.linhas.filter((l) => !l.c.ausente && !l.carregando);
  const maxT = Math.max(0, ...validos.map((l) => l.total));
  const notaCv = (l) => (pr.comNota ? l.nota : maxT > 0 ? (10 * l.total) / maxT : 0);
  const somaPesos = itens.reduce((a, i) => a + (Number(i.peso) || 0), 0);
  const linhas = validos.map((l) => {
    const notas = {};
    let falta = 0;
    for (const it of itens) {
      if (it.tipo === "curriculo") {
        notas[it.id] = { media: notaCv(l), porAv: {} };
        continue;
      }
      const cel = proc.notas?.[l.c.id]?.[it.id] || {};
      if (it.modo === "unica") {
        const v = numNota(cel.banca);
        if (v == null) falta++;
        notas[it.id] = { media: v, porAv: {} };
        continue;
      }
      const porAv = Object.fromEntries(avs.map((m) => [m.id, numNota(cel[m.id])]));
      const vals = Object.values(porAv).filter((v) => v != null);
      falta += avs.length - vals.length;
      notas[it.id] = { media: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, porAv };
    }
    const final = somaPesos > 0 ? itens.reduce((a, it) => a + (notas[it.id].media ?? 0) * (Number(it.peso) || 0), 0) / somaPesos : 0;
    return { l, c: l.c, notas, final, falta };
  });
  // empate: mesma nota final com duas casas decimais
  const r2 = (x) => Math.round(x * 100);
  linhas.sort((a, b) => r2(b.final) - r2(a.final) || b.l.total - a.l.total || a.c.nome.localeCompare(b.c.nome, "pt-BR"));
  linhas.forEach((x, i) => (x.pos = i > 0 && r2(x.final) === r2(linhas[i - 1].final) ? linhas[i - 1].pos : i + 1));
  return { ...pr, itens, avs, final: linhas, somaPesos, faltam: linhas.reduce((a, x) => a + x.falta, 0), temItens: itens.length > 1 };
}

async function carregarRegistros(view, st, proc) {
  const faltam = proc.candidatos.filter((c) => !st.regs[c.id] && !st.loadingRegs.has(c.id));
  if (!faltam.length) return;
  faltam.forEach((c) => st.loadingRegs.add(c.id));
  st.alocs ||= {};
  await Promise.all(
    faltam.map(async (c) => {
      try {
        const [regs, meta] = await Promise.all([
          api.bancaRegistros(proc.id, c.id),
          api.bancaAlocacao?.(proc.id, c.id).catch(() => null),
        ]);
        st.regs[c.id] = regs;
        st.alocs[c.id] = meta || null;
      } catch (e) {
        st.regs[c.id] = {};
        c.erro = String(e);
      } finally {
        st.loadingRegs.delete(c.id);
      }
    })
  );
  if (view.active === "banca") renderBancaTool(view);
}

/** Métricas das revistas dos artigos de todos os candidatos do processo (Qualis CAPES, Scopus). */
async function carregarMetricas(view, st, proc, forcar = false) {
  const ids = proc.candidatos.map((c) => c.id).filter((id) => st.regs[id]);
  const chave = `${proc.id}|${ids.join(",")}`;
  if (!ids.length || (!forcar && (st.metChave === chave || st.metCarregando))) return;
  st.metCarregando = true;
  try {
    st.met = { ...(st.met || {}), ...((await api.bancaMetricas(proc.id, ids)) || {}) };
    st.metChave = chave;
  } catch (e) {
    console.warn("métricas das revistas:", e);
    st.metChave = chave;
  } finally {
    st.metCarregando = false;
  }
  if (view.active === "banca") renderBancaTool(view);
}

/** Contexto da janela "Detalhar currículo". */
function ctxCurriculo(view, st, proc) {
  return {
    view,
    st,
    proc,
    barema: () => st.baremas.find((b) => b.id === proc.baremaId) || null,
    linha: (cid) => pontuar(st, proc).linhas.find((l) => l.c.id === cid) || null,
    salvar: () => salvar(st),
    recarregarMetricas: () => carregarMetricas(view, st, proc, true),
    aoMudar: () => {
      if (view.active !== "banca") return false;
      renderBancaTool(view);
      return true;
    },
  };
}

export async function renderBancaTool(view) {
  const st = view.state;
  st.view = view;
  st.regs ||= {};
  st.loadingRegs ||= new Set();
  st.open ||= new Set();
  if (!st.cfg) {
    view.shell("Banca avaliadora de currículos", "Carregando…", `<div class="loading-state" style="display:flex;padding:40px 0"><div class="spinner"></div></div>`);
    await carregar(st);
  }
  const proc = procAtivo(st);
  if (proc) carregarRegistros(view, st, proc).then(() => carregarMetricas(view, st, proc));
  // a janela do currículo aberta acompanha as mudanças (notas, métricas, ajustes)
  if (proc && st.cv) atualizarCurriculo(ctxCurriculo(view, st, proc));

  const tabs = [
    ["processos", `📚 Processos (${st.cfg.processos.length})`],
    ["banca", "🏛️ Instituição e banca"],
    ["processo", "📋 Processo"],
    ["candidatos", `📥 Candidatos${proc ? ` (${proc.candidatos.length})` : ""}`],
    ["notas", "🧮 Itens de nota"],
    ["detalhe", "📊 Detalhamento das notas"],
    ["classificacao", "🏆 Classificação"],
    ["graficos", "📈 Gráficos"],
    ["documentacao", "📄 Documentação"],
  ];
  const procSel = st.renomeando && proc
    ? `<input id="bc-proc-nome" class="form-input bc-proc-sel" value="${escapeHtml(proc.titulo || "")}" placeholder="Nome do processo" aria-label="Novo nome do processo"/>
       <button type="button" class="btn btn-primary btn-sm" data-bc="ren-ok">Salvar</button>
       <button type="button" class="btn btn-secondary btn-sm" data-bc="ren-cancel">Cancelar</button>`
    : st.cfg.processos.length
    ? `<select id="bc-proc" class="form-select bc-proc-sel" aria-label="Processo">${st.cfg.processos
      .map((p) => `<option value="${p.id}" ${p.id === st.cfg.ativo ? "selected" : ""}>${escapeHtml(p.titulo || "Processo sem nome")}</option>`)
      .join("")}</select>`
    : "";
  let body = "";
  if (st.tab === "banca") body = abaBanca(st);
  else if (st.tab === "processos") body = abaProcessos(st);
  else if (!proc) body = `<div class="bc-empty"><p>Nenhum processo ainda. Crie um processo (concurso, seleção, edital) para importar os currículos dos candidatos.</p>
      <button type="button" class="btn btn-primary" data-bc="novo-proc">➕ Criar processo</button></div>`;
  else if (st.tab === "processo") body = abaProcesso(st, proc);
  else if (st.tab === "notas") body = abaNotas(st, proc);
  else if (st.tab === "detalhe") body = abaDetalhamento(st, proc);
  else if (st.tab === "classificacao") body = abaClassificacao(st, proc);
  else if (st.tab === "graficos") body = abaGraficos(st, proc, { classificar, fmtPts });
  else if (st.tab === "documentacao") body = abaDocumentacao(st, proc);
  else body = abaCandidatos(st, proc);

  view.shell(
    "Banca avaliadora de currículos",
    "Importe os pacotes de inscrição dos candidatos, pontue pelo barema, classifique e gere a ata",
    `<div class="bc-wrap">
      <div class="bc-top">
        ${procSel}
        ${proc && !st.renomeando ? `<button type="button" class="btn btn-secondary btn-sm" data-bc="ren-proc" title="Mudar o nome deste processo">✏️ Renomear</button>` : ""}
        <button type="button" class="btn btn-secondary btn-sm" data-bc="novo-proc">➕ Novo processo</button>
        ${proc ? `<button type="button" class="btn btn-secondary btn-sm" data-bc="del-proc" title="Exclui o processo e os currículos importados nele">🗑️ Excluir processo</button>` : ""}
      </div>
      <div class="seg bc-tabs">${tabs.map(([k, t]) => `<button type="button" data-bc-tab="${k}" class="${st.tab === k ? "on" : ""}">${t}</button>`).join("")}</div>
      ${body}
    </div>`
  );
  bind(view, st, proc);
  registrarSoltar(view, st, proc);
}

/**
 * Arrastar pacotes .zip do Explorer para a aba Candidatos: o app.js consulta este gancho nos
 * eventos nativos de arrastar-e-soltar do Tauri (os arquivos chegam com o caminho completo).
 */
function registrarSoltar(view, st, proc) {
  const zips = (paths) => (paths || []).filter((x) => /\.(zip|lattespack)$/i.test(x));
  window._activeZipDrop = {
    isOpen: () => view.active === "banca" && st.tab === "candidatos" && Boolean(procAtivo(st)) && Boolean(view.el.querySelector(".bc-drop")),
    accepts: (paths) => zips(paths).length > 0,
    setDragOver: (on) => view.el.querySelector(".bc-drop")?.classList.toggle("over", Boolean(on)),
    handleDroppedFiles: (paths) => {
      const z = zips(paths);
      if (!z.length) return showToast("Solte aqui os pacotes .zip dos candidatos.", "info");
      importarPacotes(view, st, procAtivo(st), z);
    },
  };
}

async function importarPacotes(view, st, proc, paths) {
  if (!proc || !paths?.length || st.importing) return;
  const erros = [];
  const alterados = [];
  let ok = 0;
  for (const [i, path] of paths.entries()) {
    st.importing = `${i + 1} de ${paths.length}`;
    if (view.active === "banca") renderBancaTool(view);
    try {
      const c = await api.bancaImportar(proc.id, path);
      proc.candidatos.push({ ...c, ajuste: 0, obs: "", ausente: false });
      if (c.integridade === "alterado") alterados.push(c.nome);
      await salvar(st);
      ok++;
    } catch (e) {
      erros.push(`${path.split(/[\\/]/).pop()}: ${e}`);
    }
  }
  st.importing = null;
  if (erros.length) showToast(`${ok} importado(s). Não importados:\n${erros.join("\n")}`, "error", 9000);
  else showToast(`${ok} currículo(s) importado(s).`, "success");
  if (alterados.length) showToast(`⚠️ Pacote(s) alterado(s) depois de gerado(s): ${alterados.join(", ")}. O conteúdo não confere com o código de integridade; veja na aba Candidatos.`, "error", 12000);
  if (view.active === "banca") renderBancaTool(view);
}

/** Exclui o processo e os arquivos dos candidatos importados nele (pede confirmação). */
async function excluirProcesso(st, id) {
  const p = st.cfg.processos.find((x) => x.id === id);
  if (!p) return false;
  if (!window.confirm(`Excluir o processo "${p.titulo}" e os ${p.candidatos.length} currículo(s) importados nele? Os arquivos dos candidatos são apagados da pasta de dados.`)) return false;
  try {
    await api.bancaRemover(p.id);
  } catch (e) {
    showToast(`Erro ao apagar os arquivos: ${e}`, "error");
  }
  st.cfg.processos = st.cfg.processos.filter((x) => x.id !== p.id);
  if (st.cfg.ativo === p.id) st.cfg.ativo = st.cfg.processos[0]?.id || null;
  await salvar(st);
  showToast("Processo excluído.", "success");
  return true;
}

const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");

// ---------- abas ----------
/** Lista de todos os processos, com datas, inscritos e situação. */
function abaProcessos(st) {
  const q = (st.procQ || "").trim().toLowerCase();
  const todos = [...st.cfg.processos].sort((a, b) => String(b.criado || "").localeCompare(String(a.criado || "")));
  const lista = todos.filter((p) => !q || [p.titulo, p.edital, p.portaria, st.baremas.find((b) => b.id === p.baremaId)?.name].some((x) => String(x || "").toLowerCase().includes(q)));
  const linha = (p) => {
    const barema = st.baremas.find((b) => b.id === p.baremaId);
    const h = hashDoBarema(st, barema);
    const aus = p.candidatos.filter((c) => c.ausente).length;
    const pres = p.candidatos.length - aus;
    const rev = p.candidatos.filter((c) => c.revisado && !c.ausente).length;
    const pend = pendentesRevisao(p).length;
    const ruins = p.candidatos.filter((c) => !c.ausente && ["alterado", "divergente"].includes(situacaoPacote(c))).length;
    const [cls, sit] = !p.candidatos.length
      ? ["", "Sem candidatos"]
      : pend
        ? ["warn", `Em avaliação · ${pend} pendente(s)`]
        : ["ok", "Pronto para a ata"];
    const periodo = p.de || p.ate ? `${p.de || "…"}–${p.ate || "…"}` : "todos os anos";
    return `<tr class="${p.id === st.cfg.ativo ? "bc-pr-ativo" : ""}">
      <td><button type="button" class="bc-nome" data-pr-abrir="${p.id}" title="Abrir o processo">${escapeHtml(p.titulo || "Processo sem nome")}</button>
        ${p.edital ? `<div class="pd-meta">${escapeHtml(p.edital)}</div>` : ""}</td>
      <td>${barema ? `${escapeHtml(barema.name)}${h ? `<div class="pd-meta mono">${hashCurto(h)}</div>` : ""}` : `<span class="bc-err">barema não encontrado</span>`}</td>
      <td>${escapeHtml(periodo)}</td>
      <td>${p.data ? `${escapeHtml(dataBr(p.data))}${p.hora ? ` <small class="muted">${escapeHtml(p.hora)}</small>` : ""}` : `<span class="muted">—</span>`}</td>
      <td class="num">${p.candidatos.length}</td>
      <td class="num">${aus || `<span class="muted">0</span>`}</td>
      <td class="num">${pres ? `${rev}/${pres}` : `<span class="muted">—</span>`}</td>
      <td>${p.criado ? escapeHtml(dataBr(p.criado)) : `<span class="muted">—</span>`}</td>
      <td><span class="bc-pr-sit ${cls}">${sit}</span>${ruins ? `<div class="bc-err">⚠️ ${ruins} pacote(s) com problema</div>` : ""}</td>
      <td class="bc-acoes">
        <button type="button" class="btn btn-primary btn-sm" data-pr-abrir="${p.id}" title="Abrir os candidatos do processo">📂 Abrir</button>
        <button type="button" class="btn btn-secondary btn-sm" data-pr-editar="${p.id}" title="Editar os dados do processo">✏️</button>
        <button type="button" class="btn btn-secondary btn-sm" data-pr-dup="${p.id}" title="Duplicar a configuração (sem os candidatos)">⧉</button>
        <button type="button" class="btn btn-secondary btn-sm" data-pr-del="${p.id}" title="Excluir o processo e os currículos importados nele">🗑️</button>
      </td>
    </tr>`;
  };
  return `<div class="ql-step">
    <div class="bc-row bc-pr-top">
      <input id="bc-pr-q" class="form-input" type="search" placeholder="Buscar por nome, edital, portaria ou barema" value="${escapeHtml(st.procQ || "")}"/>
      <button type="button" class="btn btn-primary btn-sm" data-bc="novo-proc">➕ Novo processo</button>
    </div>
    ${todos.length
      ? lista.length
        ? `<div class="tl-table"><table class="data-table bc-table bc-procs">
            <thead><tr><th>Processo</th><th>Barema</th><th>Período</th><th>Sessão</th><th class="num">Inscritos</th><th class="num">Ausentes</th><th class="num" title="Currículos revisados / candidatos presentes">Revisados</th><th>Criado em</th><th>Situação</th><th class="bc-acoes"></th></tr></thead>
            <tbody>${lista.map(linha).join("")}</tbody></table></div>`
        : `<p class="muted">Nenhum processo corresponde à busca.</p>`
      : `<div class="bc-empty"><p>Nenhum processo ainda. Crie um processo (concurso, seleção, edital) para importar os currículos dos candidatos.</p></div>`}
  </div>`;
}

function abaBanca(st) {
  const i = st.cfg.inst;
  const campo = (k, label, ph = "", w = "") => `<label class="rb-field ${w}"><span>${label}</span><input class="form-input" data-inst="${k}" value="${escapeHtml(i[k] || "")}" placeholder="${escapeHtml(ph)}"/></label>`;
  return `<div class="bc-grid2">
    <section class="ql-step">
      <h4>🏛️ Instituição</h4>
      <p class="bc-hint">Aparece no cabeçalho e no local da ata.</p>
      ${campo("nome", "Nome da instituição", "Universidade Federal de Santa Catarina")}
      <div class="bc-row">${campo("sigla", "Sigla", "UFSC", "sm")}${campo("cidade", "Cidade", "Florianópolis")}${campo("uf", "UF", "SC", "xs")}</div>
      ${campo("unidade", "Centro / unidade", "Centro de Ciências Agrárias")}
      ${campo("departamento", "Departamento / programa", "Programa de Pós-Graduação em ...")}
    </section>
    <section class="ql-step">
      <h4>👥 Membros cadastrados</h4>
      <p class="bc-hint">Cadastre uma vez; em cada processo, escolha quem compõe a banca. O documento vai na ata e na assinatura (ex.: SIAPE 1234567, Portaria nº 12/2026, CPF).</p>
      <div class="bc-membros">
        ${st.cfg.membros.length
          ? st.cfg.membros
            .map(
              (m) => `<div class="bc-membro" data-mid="${m.id}">
            <input class="form-input" data-m="nome" placeholder="Nome completo" value="${escapeHtml(m.nome || "")}"/>
            <input class="form-input" data-m="documento" placeholder="SIAPE / Portaria / documento" value="${escapeHtml(m.documento || "")}"/>
            <select class="form-select" data-m="funcao">${FUNCOES.map((f) => `<option ${f === m.funcao ? "selected" : ""}>${f}</option>`).join("")}</select>
            <button type="button" class="btn btn-secondary btn-sm" data-m-del="${m.id}" title="Remover">✕</button>
          </div>`
            )
            .join("")
          : `<p class="muted">Nenhum membro cadastrado.</p>`}
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-bc="add-membro">➕ Adicionar membro</button>
    </section>
  </div>`;
}

function abaProcesso(st, p) {
  const v = (k) => escapeHtml(p[k] ?? "");
  return `<div class="bc-grid2">
    <section class="ql-step">
      <h4>📋 Processo</h4>
      <label class="rb-field"><span>Nome do processo</span><input class="form-input" data-p="titulo" value="${v("titulo")}" placeholder="Processo seletivo do Mestrado 2026/1"/></label>
      <label class="rb-field"><span>Edital</span><input class="form-input" data-p="edital" value="${v("edital")}" placeholder="Edital nº 05/2026/PPGA"/></label>
      <label class="rb-field"><span>Designação da banca</span><input class="form-input" data-p="portaria" value="${v("portaria")}" placeholder="Portaria nº 123/2026/CCA"/></label>
      <label class="rb-field"><span>Barema</span><div class="bc-row"><select class="form-select" data-p="baremaId">${st.baremas
        .map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === p.baremaId ? "selected" : ""}>${escapeHtml(b.name)}</option>`)
        .join("")}</select><button type="button" class="btn btn-secondary btn-sm" data-bc="exp-barema" title="Exporta o barema em .json para divulgar no edital aos candidatos">📤 Exportar .json</button></div></label>
      ${(() => {
        const h = hashDoBarema(st, st.baremas.find((b) => b.id === p.baremaId));
        return h ? `<p class="bc-hash">Código do barema: <b class="mono">${hashCurto(h)}</b> <small class="muted">· divulgue no edital junto com o .json; o candidato vê o mesmo código ao montar a inscrição e a banca é avisada se ele usar outra versão do barema.</small></p>` : "";
      })()}
      <p class="bc-hint">Crie ou ajuste o barema do edital em Ferramentas › <b>Cadastro de baremas</b>.</p>
      <div class="bc-row">
        <label class="rb-field sm"><span>Período: de (ano)</span><input class="form-input" type="number" data-p="de" value="${v("de")}" placeholder="todos"/></label>
        <label class="rb-field sm"><span>até (ano)</span><input class="form-input" type="number" data-p="ate" value="${v("ate")}" placeholder="todos"/></label>
      </div>
      <label class="rb-switch"><input type="checkbox" data-p="soComprovante" ${p.soComprovante ? "checked" : ""}/><i></i><span>Pontuar só itens com comprovante anexado</span></label>
      <label class="rb-field"><span>Qualis dos artigos</span><select class="form-select" data-p="qualisFonte">
        <option value="oficial" ${p.qualisFonte !== "declarado" ? "selected" : ""}>Tabela oficial da CAPES (sem ela, o declarado pelo candidato)</option>
        <option value="declarado" ${p.qualisFonte === "declarado" ? "selected" : ""}>Declarado pelo candidato no currículo</option>
      </select></label>
      <p class="bc-hint">A tabela oficial é importada em Ferramentas › <b>Qualis oficial da CAPES</b>. A banca também pode definir o Qualis e o fator de impacto de cada revista em Candidatos › Detalhar currículo.</p>
    </section>
    <section class="ql-step">
      <h4>🗓️ Sessão de avaliação (ata)</h4>
      <div class="bc-row">
        <label class="rb-field"><span>Data</span><input class="form-input" type="date" data-p="data" value="${v("data")}"/></label>
        <label class="rb-field sm"><span>Hora</span><input class="form-input" type="time" data-p="hora" value="${v("hora")}"/></label>
      </div>
      <label class="rb-field"><span>Local</span><input class="form-input" data-p="local" value="${v("local")}" placeholder="sala 205 do CCA / por videoconferência"/></label>
      <div class="rb-field"><span>Banca deste processo</span>
        ${st.cfg.membros.length
          ? `<div class="bc-checks">${st.cfg.membros
            .map((m) => `<label class="bc-check"><input type="checkbox" data-p-membro="${m.id}" ${p.membros?.includes(m.id) ? "checked" : ""}/><span><b>${escapeHtml(m.nome || "(sem nome)")}</b><small>${escapeHtml([m.funcao, m.documento].filter(Boolean).join(" · "))}</small></span></label>`)
            .join("")}</div>`
          : `<p class="muted">Cadastre os membros na aba <button type="button" class="rb-link" data-bc-tab="banca">Instituição e banca</button>.</p>`}
      </div>
    </section>
  </div>`;
}

function abaCandidatos(st, proc) {
  const { linhas } = pontuar(st, proc);
  const nArt = (l) => (l.regs?.producoes || []).filter((r) => r.metricas).length;
  const lista = proc.candidatos.length
    ? `<div class="tl-table"><table class="data-table bc-table bc-cands">
        <thead><tr><th class="bc-cand">Candidato</th><th class="num">Registros</th><th class="num">Comprovantes</th><th class="num">Artigos</th><th class="num">Pontuação</th><th>Situação</th><th>Revisão do currículo</th><th class="bc-acoes"></th></tr></thead>
        <tbody>${linhas
          .map((l) => {
            const c = l.c;
            return `<tr class="${c.ausente ? "bc-aus" : ""}">
              <td class="bc-cand"><b>${escapeHtml(c.nome)}</b>
                <div class="pd-meta">${escapeHtml(c.arquivo)}${c.criado ? ` · ${escapeHtml(c.criado)}` : ""}</div>
                ${c.obs ? `<div class="bc-hint" title="${escapeHtml(c.obs)}">💬 ${escapeHtml(c.obs.length > 80 ? `${c.obs.slice(0, 79)}…` : c.obs)}</div>` : ""}
                ${c.erro ? `<div class="bc-err">${escapeHtml(c.erro)}</div>` : ""}
                ${seloPacote(c)}
                ${l.barDif ? `<div class="bc-warn bc-bardif" title="Código do barema usado pelo candidato: ${escapeHtml(hashCurto(l.metaHash) || "—")}">${l.barDif === "alterado" ? "⚠️ O barema do processo mudou depois que o candidato montou a inscrição; a alocação dele foi mantida. Confira os itens." : `⚠️ O candidato usou outro barema${l.metaHash ? ` (código ${escapeHtml(hashCurto(l.metaHash))})` : ""}; a pontuação foi feita automaticamente pelo barema do processo.`}</div>` : ""}</td>
              <td class="num">${c.registros}</td>
              <td class="num">${c.arquivos}</td>
              <td class="num">${l.carregando ? "…" : nArt(l)}</td>
              <td class="num bc-total">${l.carregando ? "…" : c.ausente ? "—" : fmtPts(l.total)}</td>
              <td>${c.ausente ? `<span class="bc-tag aus">ausente / desclassificado</span>` : `${Number(c.ajuste) ? `<span class="bc-tag">ajuste ${c.ajuste > 0 ? "+" : ""}${fmtPts(c.ajuste)}</span> ` : ""}${l.revisados?.length ? `<span class="bc-tag rev">${l.revisados.length} nota(s) revisada(s)</span>` : ""}${!Number(c.ajuste) && !l.revisados?.length ? `<span class="muted">—</span>` : ""}`}</td>
              <td>${seletorRevisao(c)}${c.revisado && c.revisadoEm ? `<div class="pd-meta">em ${escapeHtml(c.revisadoEm.split("-").reverse().join("/"))}</div>` : ""}</td>
              <td class="bc-acoes">
                <button type="button" class="btn btn-primary btn-sm" data-ir-cand="${c.id}" ${l.carregando ? "disabled" : ""}>🔍 Detalhar currículo</button>
                ${c.pdf ? `<button type="button" class="btn btn-secondary btn-sm" data-pdf="${c.id}" title="Abrir o PDF do currículo enviado pelo candidato">📄 PDF</button>` : ""}
              </td>
            </tr>`;
          })
          .join("")}</tbody></table></div>
        <p class="bc-hint">Em <b>Detalhar currículo</b>: todos os registros separados pelos itens do barema, os comprovantes, as métricas das revistas dos artigos (Qualis, percentil, CiteScore, fator de impacto) e a revisão das notas.</p>`
    : "";
  const compacto = proc.candidatos.length > 0;
  const pend = pendentesRevisao(proc);
  const avisoRevisao = pend.length
    ? `<div class="bc-warn">⚠️ ${pend.length} currículo(s) ainda sem revisão: ${escapeHtml(pend.map((c) => c.nome).join(", "))}. A ata só é emitida quando todos os candidatos estiverem com o currículo <b>revisado</b> ou marcados como <b>ausentes</b>.</div>`
    : proc.candidatos.length
      ? `<p class="bc-hint">✅ Todos os currículos revisados (ou candidatos ausentes).</p>`
      : "";
  return `<div class="ql-step">
    <button type="button" class="bc-drop ${st.importing ? "busy" : ""} ${compacto ? "compact" : ""}" data-bc="importar" ${st.importing ? "disabled" : ""}>
      <span class="bc-drop-ic">${st.importing ? '<span class="spinner"></span>' : "📦"}</span>
      <b>${st.importing ? `Importando ${st.importing}…` : compacto ? "Arraste mais pacotes .zip aqui ou clique para escolher" : "Arraste aqui os pacotes .zip dos candidatos"}</b>
      ${compacto ? "" : `<span>${st.importing ? "Extraindo o banco e os comprovantes de cada candidato" : "ou clique para escolher os arquivos (pode ser vários de uma vez)"}</span>
      <small>O candidato gera o pacote em Ferramentas › Concursos & Bancas › <b>Exportar currículo para inscrição</b>.</small>`}
    </button>
    ${lista}
    ${avisoRevisao}
  </div>`;
}

/** Classificação final (nota ponderada dos itens, ou só a pontuação do currículo). */
function abaClassificacao(st, proc) {
  const cl = classificar(st, proc);
  const { barema, linhas, comNota } = cl;
  const nCand = proc.candidatos.length;
  if (!nCand) return `<div class="bc-empty"><p>Nenhum candidato ainda.</p><button type="button" class="btn btn-primary" data-bc-tab="candidatos">📥 Importar candidatos</button></div>`;
  const carregando = linhas.some((l) => l.carregando);
  const soCv = `<div class="tl-table"><table class="data-table bc-table bc-final">
      <thead><tr><th>Class.</th><th class="bc-cand">Candidato</th><th class="num">Pontuação do CV</th>${comNota ? `<th class="num" title="Nota entre os candidatos: maior pontuação = ${barema.nota.max}, menor = ${barema.nota.min}">Nota</th>` : ""}</tr></thead>
      <tbody>${linhas
        .filter((l) => !l.c.ausente)
        .map((l) => `<tr>
          <td>${l.carregando ? `<span class="spinner sm"></span>` : `<b class="bc-pos ${l.pos <= 3 ? `p${l.pos}` : ""}">${l.pos}º</b>`}</td>
          <td class="bc-cand"><button type="button" class="bc-nome" data-ir-cand="${l.c.id}" title="Detalhar o currículo">${escapeHtml(l.c.nome)}</button></td>
          <td class="num bc-total">${l.carregando ? "…" : fmtPts(l.total)}</td>
          ${comNota ? `<td class="num bc-nota">${l.nota != null ? fmtPts(l.nota) : "—"}</td>` : ""}
        </tr>`)
        .join("")}</tbody></table></div>
      ${comNota ? `<p class="bc-hint">Nota: a maior pontuação recebe ${fmtPts(barema.nota.max)}, a menor ${fmtPts(barema.nota.min)} e as demais são proporcionais (definido no barema).</p>` : ""}`;
  const aus = linhas.filter((l) => l.c.ausente);
  return `<div class="ql-step">
    ${!barema ? `<div class="bc-warn">⚠️ Escolha o barema na aba Processo.</div>` : ""}
    <div class="pd-toolbar">
      <div class="bc-summary"><b>${nCand}</b> candidato(s) · barema <b>${escapeHtml(barema?.name || "—")}</b>${proc.de || proc.ate ? ` · ${proc.de || "…"}–${proc.ate || "…"}` : ""}${proc.soComprovante ? " · só com comprovante" : ""}</div>
      <div class="pd-toolbar-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-bc-tab="detalhe">📊 Detalhamento das notas</button>
        <button type="button" class="btn btn-secondary btn-sm" data-bc="xlsx" ${barema ? "" : "disabled"}>📊 Planilha (Excel)</button>
        <button type="button" class="btn btn-primary btn-sm" data-bc-tab="documentacao">📄 Documentação da banca →</button>
      </div>
    </div>
    ${carregando ? `<p class="bc-hint"><span class="spinner sm"></span> Carregando os currículos…</p>` : ""}
    ${cl.temItens ? tabelaFinal(cl) : `<h4 class="bc-h">🏆 Classificação final</h4>${soCv}
      <p class="bc-hint bc-tip">💡 Para combinar o currículo com outras notas (histórico escolar, carta de intenções, cartas de referência…), cadastre-as em <button type="button" class="rb-link" data-bc-tab="notas">Itens de nota</button>.</p>`}
    ${aus.length ? `<p class="bc-hint">Fora da classificação (ausentes ou desclassificados): ${aus.map((l) => escapeHtml(l.c.nome)).join(", ")}.</p>` : ""}
    <p class="bc-hint">Empates dividem a posição. A pontuação por item do barema, os ajustes e a revisão das notas estão em <button type="button" class="rb-link" data-bc-tab="detalhe">Detalhamento das notas</button>.</p>
  </div>`;
}

/** Nome curto do item para cabeçalhos ("Histórico escolar: índice geral..." → "Histórico escolar"). */
const rotuloCurto = (n) => {
  const a = String(n || "Item").split(/\s*[:,(–—]\s*/)[0].trim() || String(n);
  return a.length > 24 ? `${a.slice(0, 23)}…` : a;
};

/** Tabela da classificação final (nota ponderada dos itens). */
function tabelaFinal(cl) {
  const pend = cl.faltam > 0;
  return `<h4 class="bc-h">🏆 Notas e classificação final</h4>
    ${pend ? `<div class="bc-warn">⚠️ Faltam ${cl.faltam} nota(s) em <button type="button" class="rb-link" data-bc-tab="notas">Itens de nota</button>; enquanto isso, contam como zero.</div>` : ""}
    ${Math.abs(cl.somaPesos - 100) > 1e-9 ? `<div class="bc-warn">⚠️ Os pesos dos itens somam ${fmtPts(cl.somaPesos)}%. A nota final é dividida pela soma dos pesos.</div>` : ""}
    <div class="tl-table"><table class="data-table bc-table bc-final">
      <thead><tr><th>Class.</th><th class="bc-cand">Candidato</th><th class="num">Nota final</th>${cl.itens.map((i) => `<th class="num" title="${escapeHtml(i.nome)}">${escapeHtml(rotuloCurto(i.nome))}<br><small>${fmtPts(i.peso)}%</small></th>`).join("")}</tr></thead>
      <tbody>${cl.final
        .map((x) => `<tr>
          <td><b class="bc-pos ${x.pos <= 3 ? `p${x.pos}` : ""}">${x.pos}º</b></td>
          <td class="bc-cand"><button type="button" class="bc-nome" data-ir-cand="${x.c.id}">${escapeHtml(x.c.nome)}</button>${x.falta ? `<div class="bc-err">faltam ${x.falta} nota(s)</div>` : ""}</td>
          <td class="num bc-total">${fmtPts(x.final)}</td>
          ${cl.itens.map((i) => `<td class="num">${x.notas[i.id].media != null ? fmtPts(x.notas[i.id].media) : '<span class="muted">—</span>'}</td>`).join("")}
        </tr>`)
        .join("")}</tbody></table></div>
    <p class="bc-hint">Nota final = média ponderada das notas dos itens pelos pesos. Em cada item avaliado pela banca, a nota é a média simples das notas dos avaliadores.</p>`;
}

/** Itens de nota do processo e lançamento das notas por avaliador. */
function abaNotas(st, proc) {
  const itens = itensDe(proc);
  const avs = avaliadores(st, proc);
  const cl = classificar(st, proc);
  const soma = cl.somaPesos;
  const manuais = itens.filter((i) => i.tipo !== "curriculo");
  if (!manuais.some((i) => i.id === st.notaItem)) st.notaItem = manuais[0]?.id || null;
  const it = manuais.find((i) => i.id === st.notaItem);
  const cands = proc.candidatos.filter((c) => !c.ausente);
  const tabelaItens = `<table class="data-table bc-itens">
    <thead><tr><th>Item</th><th class="num">Peso (%)</th><th>Como a nota é obtida</th><th></th></tr></thead>
    <tbody>${itens
      .map((i, k) => `<tr>
        <td><input class="form-input" data-it="${k}" data-itf="nome" value="${escapeHtml(i.nome)}" placeholder="Ex.: Histórico escolar"/></td>
        <td class="num"><input class="form-input bc-peso" type="number" min="0" max="100" step="0.5" data-it="${k}" data-itf="peso" value="${i.peso ?? ""}"/></td>
        <td>${i.tipo === "curriculo"
          ? `<span class="bc-tag ok">automática</span> <span class="bc-hint">pontuação do barema convertida em nota de 0 a 10</span>`
          : `<select class="form-select" data-it="${k}" data-itf="modo"><option value="avaliadores" ${i.modo !== "unica" ? "selected" : ""}>Cada avaliador dá uma nota (média simples)</option><option value="unica" ${i.modo === "unica" ? "selected" : ""}>Nota única da banca</option></select>`}</td>
        <td>${i.tipo === "curriculo" ? "" : `<button type="button" class="btn btn-secondary btn-sm" data-it-del="${k}" title="Remover item">🗑</button>`}</td>
      </tr>`)
      .join("")}</tbody>
    <tfoot><tr><td><b>Total</b></td><td class="num"><b class="${Math.abs(soma - 100) < 1e-9 ? "bc-ok-txt" : "bc-err"}">${fmtPts(soma)}%</b></td><td colspan="2">${Math.abs(soma - 100) < 1e-9 ? "" : '<span class="bc-err">os pesos devem somar 100%</span>'}</td></tr></tfoot>
  </table>`;

  let grade = "";
  if (!manuais.length) grade = `<p class="bc-hint">Só o currículo compõe a nota. Adicione os outros itens do edital (histórico escolar, carta de intenções, cartas de referência…) acima.</p>`;
  else if (!cands.length) grade = `<p class="bc-hint">Importe os candidatos na aba <button type="button" class="rb-link" data-bc-tab="candidatos">Candidatos</button> para lançar as notas.</p>`;
  else {
    const porAv = it.modo !== "unica";
    if (porAv && !avs.length) grade = `<div class="bc-warn">⚠️ Escolha os membros da banca em <button type="button" class="rb-link" data-bc-tab="processo">Dados do processo</button>: cada um vira uma coluna de notas.</div>`;
    else {
      const cols = porAv ? avs.map((m) => ({ key: m.id, nome: m.nome })) : [{ key: "banca", nome: "Nota da banca" }];
      grade = `<div class="tl-table"><table class="data-table bc-table bc-grade">
        <thead><tr><th class="bc-cand">Candidato</th>${cols.map((c) => `<th class="num">${escapeHtml(c.nome)}</th>`).join("")}${porAv ? `<th class="num">Média</th>` : ""}</tr></thead>
        <tbody>${cands
          .map((c) => {
            const cel = proc.notas?.[c.id]?.[it.id] || {};
            const vals = cols.map((x) => numNota(cel[x.key])).filter((v) => v != null);
            const media = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
            return `<tr><td class="bc-cand"><b>${escapeHtml(c.nome)}</b></td>
              ${cols.map((x) => `<td class="num"><input class="form-input bc-nota-in" type="number" min="0" max="10" step="0.01" data-nc="${c.id}" data-ni="${it.id}" data-nm="${x.key}" value="${cel[x.key] ?? ""}" placeholder="—"/></td>`).join("")}
              ${porAv ? `<td class="num bc-total" data-media="${c.id}">${media != null ? fmtPts(media) : "—"}</td>` : ""}</tr>`;
          })
          .join("")}</tbody></table></div>
        <p class="bc-hint">Notas de 0 a 10 (vírgula ou ponto). Tab passa para a próxima célula. As notas são salvas automaticamente.</p>`;
    }
  }

  return `<div class="ql-step">
    <div class="pd-toolbar">
      <h4 class="bc-h">🧮 Itens de nota e pesos</h4>
      <div class="pd-toolbar-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-bc="it-add">➕ Adicionar item</button>
        <button type="button" class="btn btn-secondary btn-sm" data-bc="it-modelo" title="Histórico escolar 10% · Curriculum vitae 50% · Carta de intenções 30% · Cartas de referência 10%">📄 Modelo de seleção de mestrado</button>
        <button type="button" class="btn btn-secondary btn-sm" data-bc="it-modelo-rgv-doc" title="Grupo 1: Formação/CV (33,3%) · Grupo 2: Projeto de Pesquisa (33,4%) · Grupo 3: Arguição (33,3%)">🎓 Modelo PPGRGV Doutorado</button>
      </div>
    </div>
    <div class="tl-table">${tabelaItens}</div>
  </div>
  <div class="ql-step">
    <h4 class="bc-h">✍️ Lançamento das notas</h4>
    ${manuais.length > 1 ? `<div class="seg bc-item-tabs">${manuais
      .map((i) => {
        const pend = cl.final.reduce((a, x) => a + (i.modo === "unica" ? (x.notas[i.id].media == null ? 1 : 0) : Object.values(x.notas[i.id].porAv).filter((v) => v == null).length), 0);
        return `<button type="button" data-nota-item="${i.id}" class="${i.id === st.notaItem ? "on" : ""}" title="${escapeHtml(i.nome || "")}">${escapeHtml(rotuloCurto(i.nome))}${pend ? ` <span class="bc-pend">${pend}</span>` : " ✓"}</button>`;
      })
      .join("")}</div>` : manuais.length ? `<p class="bc-hint"><b>${escapeHtml(it.nome)}</b></p>` : ""}
    ${grade}
  </div>
  ${cl.final.length ? `<div class="ql-step">${tabelaFinal(cl)}</div>` : ""}`;
}

/** Ata e demais documentos da banca. */
function abaDocumentacao(st, proc) {
  const { barema } = pontuar(st, proc);
  const membros = (proc.membros || []).map((id) => st.cfg.membros.find((m) => m.id === id)).filter(Boolean);
  const inst = st.cfg.inst;
  const check = (ok, txt, tab) => `<li class="${ok ? "ok" : "no"}">${ok ? "✓" : "!"} ${txt}${!ok && tab ? ` <button type="button" class="rb-link" data-bc-tab="${tab}">corrigir</button>` : ""}</li>`;
  const pend = pendentesRevisao(proc);
  const pronto = barema && membros.length && proc.candidatos.length && proc.data && !pend.length;
  return `<div class="bc-grid2">
    <section class="ql-step">
      <h4>✅ Conferência</h4>
      <ul class="bc-checklist">
        ${check(Boolean(inst.nome), "Instituição cadastrada", "banca")}
        ${check(membros.length > 0, `Banca com ${membros.length} membro(s)${membros.length ? `: ${escapeHtml(membros.map((m) => m.nome).join(", "))}` : ""}`, "processo")}
        ${check(Boolean(barema), `Barema: ${escapeHtml(barema?.name || "—")}`, "processo")}
        ${check(Boolean(proc.data), `Data da sessão: ${proc.data ? escapeHtml(proc.data.split("-").reverse().join("/")) : "—"}${proc.hora ? ` às ${escapeHtml(proc.hora)}` : ""}`, "processo")}
        ${check(proc.candidatos.length > 0, `${proc.candidatos.length} candidato(s) inscrito(s)`, "candidatos")}
        ${(() => {
          const pres = proc.candidatos.filter((c) => !c.ausente);
          if (!pres.length) return "";
          const sit = pres.map((c) => [c, situacaoPacote(c)]);
          const ruins = sit.filter(([, s]) => s === "alterado" || s === "divergente");
          const conf = sit.filter(([, s]) => s === "conferido").length;
          const ok = sit.filter(([, s]) => s === "ok").length;
          const sem = sit.filter(([, s]) => s === "sem_selo").length;
          return check(!ruins.length, ruins.length ? `${ruins.length} pacote(s) com problema de integridade: ${escapeHtml(ruins.map(([c]) => c.nome).join(", "))}` : `Pacotes: ${[conf && `${conf} com código conferido`, ok && `${ok} íntegro(s) sem código informado`, sem && `${sem} sem código (versão anterior)`].filter(Boolean).join(" · ")}`, "candidatos");
        })()}
        ${proc.candidatos.length ? check(!pend.length, pend.length ? `${pend.length} currículo(s) sem revisão: ${escapeHtml(pend.map((c) => c.nome).join(", "))}` : `Currículos revisados: ${proc.candidatos.filter((c) => c.revisado && !c.ausente).length}${proc.candidatos.some((c) => c.ausente) ? ` · ausentes: ${proc.candidatos.filter((c) => c.ausente).length}` : ""}`, "candidatos") : ""}
        ${(() => {
          const cl = classificar(st, proc);
          if (!cl.temItens) return "";
          return check(cl.faltam === 0 && Math.abs(cl.somaPesos - 100) < 1e-9, cl.faltam ? `Faltam ${cl.faltam} nota(s) nos itens de nota` : Math.abs(cl.somaPesos - 100) > 1e-9 ? `Os pesos dos itens somam ${fmtPts(cl.somaPesos)}% (esperado: 100%)` : `Notas lançadas em ${cl.itens.length} itens (pesos somam 100%)`, "notas");
        })()}
      </ul>
    </section>
    <section class="ql-step">
      <h4>📄 Ata de avaliação de currículos</h4>
      <p class="bc-hint">Com cabeçalho da instituição, data por extenso, composição da banca, quadro de pontuação e classificação, observações, local e data e as assinaturas dos membros.</p>
      <label class="rb-field"><span>Observações gerais (entram na ata)</span><textarea class="form-textarea" data-p="obs" rows="4" placeholder="Ex.: critério de desempate aplicado, candidatos ausentes, recursos…">${escapeHtml(proc.obs || "")}</textarea></label>
      <label class="rb-switch"><input type="checkbox" data-bc-anexo ${proc.anexo !== false ? "checked" : ""}/><i></i><span>Incluir o anexo com a pontuação detalhada de cada candidato</span></label>
      <div class="ql-actions">
        <button type="button" class="btn btn-secondary" data-bc="ata-previa" ${pronto ? "" : "disabled"}>👁 Pré-visualizar</button>
        <button type="button" class="btn btn-primary" data-bc="ata" ${pronto ? "" : "disabled"}>📄 Salvar ata (PDF)</button>
      </div>
      ${pronto ? "" : `<p class="bc-hint">Complete os itens da conferência para gerar a ata.</p>`}
    </section>
    <section class="ql-step">
      <h4>📊 Planilha de pontuação</h4>
      <p class="bc-hint">Excel com a classificação e todos os itens pontuados de cada candidato, para anexar ao processo.</p>
      <div class="ql-actions"><button type="button" class="btn btn-secondary" data-bc="xlsx" ${barema && proc.candidatos.length ? "" : "disabled"}>📊 Salvar planilha (Excel)</button></div>
    </section>
  </div>`;
}

/**
 * Colunas do detalhamento: os itens do barema (critérios com o mesmo código somados) ou, com
 * "por grupo", os grupos da tabela. `vazias`: inclui os itens em que ninguém pontuou.
 */
function colunasDetalhe(barema, linhas, porGrupo, vazias) {
  const cols = new Map();
  const chaveDe = (rule) => (porGrupo ? rule.group || "__outros" : rule.item ? `item:${rule.item}` : `id:${rule.id}`);
  if (porGrupo) {
    for (const g of barema.groups || []) cols.set(g.id, { key: g.id, cod: "", nome: g.name });
  } else {
    for (const r of barema.rules) {
      const k = chaveDe(r);
      // critérios com o mesmo código: o rótulo do primeiro, sem o complemento da categoria
      if (!cols.has(k)) cols.set(k, { key: k, cod: r.item || "", nome: labelSemCodigo(r.label, r.item).replace(/\s*\((Eventos|Educa[^)]*|[^)]*Projetos|[^)]*Produ[^)]*)\)\s*$/i, "") });
    }
  }
  // critérios que só aparecem na pontuação (ex.: atividades anteriores ao período)
  for (const l of linhas) {
    for (const b of l.sc?.byRule || []) {
      const k = chaveDe(b.rule);
      if (b.items.length && !cols.has(k)) cols.set(k, { key: k, cod: porGrupo ? "" : b.rule.item || "", nome: porGrupo ? "Outros" : labelSemCodigo(b.rule.label, b.rule.item) });
    }
  }
  const usadas = new Set(linhas.flatMap((l) => (l.sc?.byRule || []).filter((b) => b.items.length).map((b) => chaveDe(b.rule))));
  return { cols: [...cols.values()].filter((c) => vazias || usadas.has(c.key)), chaveDe };
}

/** Pontos de cada coluna e os itens pontuados nela, para um candidato. */
function pontosPorColuna(l, chaveDe, porGrupo) {
  const out = {};
  if (porGrupo) {
    for (const g of l.sc?.groups || []) out[g.cat] = { pts: g.pts, items: (l.sc.items || []).filter((it) => g.rules.some((r) => r.id === it.ruleId)) };
    return out;
  }
  for (const b of l.sc?.byRule || []) {
    if (!b.items.length) continue;
    const o = (out[chaveDe(b.rule)] ||= { pts: 0, items: [] });
    o.pts += b.pts;
    o.items.push(...b.items);
  }
  return out;
}

/** Candidatos nas linhas, pontos de cada item do barema nas colunas; cada linha se expande. */
function abaDetalhamento(st, proc) {
  const pr = pontuar(st, proc);
  const { barema, linhas, comNota } = pr;
  if (!proc.candidatos.length) return `<div class="bc-empty"><p>Nenhum candidato ainda.</p><button type="button" class="btn btn-primary" data-bc-tab="candidatos">📥 Importar candidatos</button></div>`;
  if (!barema) return `<div class="bc-warn">⚠️ Escolha o barema na aba <button type="button" class="rb-link" data-bc-tab="processo">Processo</button>.</div>`;
  const temGrupos = (barema.groups || []).length > 0;
  const porGrupo = temGrupos && Boolean(st.detGrupo);
  const { cols, chaveDe } = colunasDetalhe(barema, linhas, porGrupo, Boolean(st.detVazias));
  // "Artigos completos em Periódicos — F.I. > 2,0 (Qualis A1)" → a parte que diferencia os itens
  const curto = (n) => {
    const t = String(n).includes(" — ") ? String(n).split(" — ").slice(1).join(" — ") : String(n);
    return t.length > 34 ? `${t.slice(0, 33)}…` : t;
  };
  const ncol = cols.length + 5;
  const rotulo = (x) => `${x.cod ? `${escapeHtml(x.cod)} ` : ""}${escapeHtml(x.nome)}`;
  const rows = linhas
    .map((l) => {
      const c = l.c;
      const pc = l.sc ? pontosPorColuna(l, chaveDe, porGrupo) : {};
      const aberto = st.detAberto?.cid === c.id;
      const col = aberto ? st.detAberto.col : null;
      let exp = "";
      if (aberto && l.sc) {
        const alvo = col ? cols.filter((x) => x.key === col) : cols.filter((x) => pc[x.key]?.items.length);
        exp = `<tr class="bc-dt-exp"><td colspan="${ncol}">
          <div class="bc-dt-exp-h"><b>${escapeHtml(c.nome)}</b>${col ? `<span class="muted">· ${rotulo(alvo[0] || { nome: "" })}</span> <button type="button" class="rb-link" data-dt="${c.id}|">ver todos os itens</button>` : ""}
            <span class="rb-lb-spacer"></span><button type="button" class="btn btn-secondary btn-sm" data-ir-cand="${c.id}">🔍 Detalhar currículo</button></div>
          ${alvo.length
            ? alvo
              .map((x) => {
                const o = pc[x.key];
                if (!o?.items.length) return `<div class="bc-dt-col"><div class="bc-g-head"><b>${rotulo(x)}</b><span>${fmtPts(0)}</span></div><p class="muted">Nenhum registro pontuado neste item.</p></div>`;
                return `<div class="bc-dt-col"><div class="bc-g-head"><b>${rotulo(x)}</b><span>${o.items.length} registro(s) · ${fmtPts(o.pts)}</span></div>
                  <ul class="bc-dt-list">${o.items.map((it) => itemRevisavel(st, c, it)).join("")}</ul></div>`;
              })
              .join("")
            : `<p class="muted">Nenhum registro pontuado.</p>`}
        </td></tr>`;
      }
      return `<tr class="${c.ausente ? "bc-aus" : ""} ${aberto ? "bc-sel" : ""}">
        <td class="bc-cand bc-dt-fix"><button type="button" class="bc-nome" data-dt="${c.id}|" aria-expanded="${aberto}">${aberto ? "▾" : "▸"} ${escapeHtml(c.nome)}</button>${l.revisados?.length ? `<div><span class="bc-tag rev">${l.revisados.length} revisada(s)</span></div>` : ""}</td>
        ${cols
          .map((x) => {
            const v = pc[x.key]?.pts || 0;
            const n = pc[x.key]?.items.length || 0;
            const rev = pc[x.key]?.items.some((it) => it.revisado);
            return `<td class="num"><button type="button" class="bc-dt-cel ${v || n ? "" : "zero"} ${col === x.key && aberto ? "on" : ""} ${rev ? "rev" : ""}" data-dt="${c.id}|${escapeHtml(x.key)}" title="${escapeHtml(x.nome)}: ${n} registro(s)${rev ? " · com nota revisada" : ""}" ${l.carregando ? "disabled" : ""}>${l.carregando ? "…" : fmtPts(v)}</button></td>`;
          })
          .join("")}
        <td class="num">${l.carregando ? "…" : fmtPts(l.bruto)}</td>
        <td class="num"><input class="form-input bc-aj" type="number" step="0.01" data-aj="${c.id}" value="${Number(c.ajuste) || ""}" placeholder="0" title="Ajuste da banca (+/−); explique o motivo na observação do candidato (Detalhar currículo)"/></td>
        <td class="num bc-total">${c.ausente ? "ausente" : l.carregando ? "…" : fmtPts(l.total)}</td>
        ${comNota ? `<td class="num bc-nota">${l.nota != null ? fmtPts(l.nota) : "—"}</td>` : ""}
      </tr>${exp}`;
    })
    .join("");
  return `<div class="ql-step">
    <div class="pd-toolbar">
      <div class="bc-summary">Pontos de cada candidato por ${porGrupo ? "grupo" : "item"} do barema <b>${escapeHtml(barema.name)}</b>. Clique no nome para ver os registros que compõem a nota, ou numa célula para ver só aquele item; ✏️ edita a nota de um registro.</div>
      <div class="pd-toolbar-actions">
        ${temGrupos ? `<div class="seg"><button type="button" data-dt-modo="item" class="${porGrupo ? "" : "on"}">Por item</button><button type="button" data-dt-modo="grupo" class="${porGrupo ? "on" : ""}">Por grupo</button></div>` : ""}
        <label class="rb-switch"><input type="checkbox" data-dt-vazias ${st.detVazias ? "checked" : ""}/><i></i><span>Mostrar itens sem pontos</span></label>
      </div>
    </div>
    <div class="tl-table bc-dt-wrap"><table class="data-table bc-table bc-dt">
      <thead><tr><th class="bc-cand bc-dt-fix">Candidato</th>${cols.map((x) => `<th class="num bc-dt-h" title="${escapeHtml(x.nome)}">${x.cod ? `<b>${escapeHtml(x.cod)}</b><br>` : ""}<small>${escapeHtml(curto(x.nome))}</small></th>`).join("")}<th class="num">Subtotal</th><th class="num" title="Ajuste da banca (+/−)">Ajuste</th><th class="num">Total</th>${comNota ? `<th class="num">Nota CV</th>` : ""}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="bc-hint">${comNota ? `Nota do CV: maior pontuação = ${fmtPts(barema.nota.max)}, menor = ${fmtPts(barema.nota.min)}, demais proporcionais. ` : ""}Pontos já com os tetos dos itens${temGrupos ? " (por grupo, também com os tetos dos grupos)" : ""}. Células em roxo têm nota revisada pela banca. O ajuste (+/−) entra no total; explique o motivo na observação do candidato.</p>
  </div>`;
}

// ---------- ações ----------
function bind(view, st, proc) {
  const o = view.el;
  const rerender = () => renderBancaTool(view);
  const debounceSave = () => {
    clearTimeout(st.saveT);
    st.saveT = setTimeout(() => salvar(st), 400);
  };
  o.querySelectorAll("[data-bc-tab]").forEach((b) =>
    b.addEventListener("click", () => {
      st.tab = b.dataset.bcTab;
      rerender();
    })
  );
  // renomear o processo (o nome também pode ser mudado na aba Processo)
  o.querySelector('[data-bc="ren-proc"]')?.addEventListener("click", () => {
    st.renomeando = true;
    rerender();
    const i = o.querySelector("#bc-proc-nome");
    i?.focus();
    i?.select?.();
  });
  const fimRenomear = (gravar) => {
    const i = o.querySelector("#bc-proc-nome");
    const p = procAtivo(st);
    if (gravar && p && i) {
      const nome = i.value.trim();
      if (!nome) return showToast("Informe o nome do processo.", "error");
      p.titulo = nome;
      salvar(st);
      showToast("Processo renomeado.", "success");
    }
    st.renomeando = false;
    rerender();
  };
  o.querySelector('[data-bc="ren-ok"]')?.addEventListener("click", () => fimRenomear(true));
  o.querySelector('[data-bc="ren-cancel"]')?.addEventListener("click", () => fimRenomear(false));
  o.querySelector("#bc-proc-nome")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") fimRenomear(true);
    if (e.key === "Escape") {
      e.stopPropagation();
      fimRenomear(false);
    }
  });
  o.querySelector("#bc-proc")?.addEventListener("change", (e) => {
    st.cfg.ativo = e.target.value;
    salvar(st);
    rerender();
  });
  o.querySelectorAll('[data-bc="novo-proc"]').forEach((b) =>
    b.addEventListener("click", () => {
      const p = {
        id: `p${Date.now().toString(36)}`,
        titulo: "Novo processo",
        edital: "",
        portaria: "",
        baremaId: st.baremas.find((b2) => /concurso|sele/i.test(b2.name))?.id || st.baremas[0]?.id,
        de: "",
        ate: "",
        soComprovante: false,
        data: hoje(),
        hora: "",
        local: "",
        membros: st.cfg.membros.map((m) => m.id),
        candidatos: [],
        obs: "",
        anexo: true,
        criado: new Date().toISOString(),
      };
      st.cfg.processos.push(p);
      st.cfg.ativo = p.id;
      st.tab = "processo";
      salvar(st);
      rerender();
    })
  );
  o.querySelector('[data-bc="del-proc"]')?.addEventListener("click", async () => {
    if (await excluirProcesso(st, proc.id)) rerender();
  });

  // aba Processos
  const irPara = (id, tab) => {
    st.cfg.ativo = id;
    st.tab = tab;
    salvar(st);
    rerender();
  };
  o.querySelectorAll("[data-pr-abrir]").forEach((b) => b.addEventListener("click", () => irPara(b.dataset.prAbrir, "candidatos")));
  o.querySelectorAll("[data-pr-editar]").forEach((b) => b.addEventListener("click", () => irPara(b.dataset.prEditar, "processo")));
  o.querySelectorAll("[data-pr-dup]").forEach((b) =>
    b.addEventListener("click", () => {
      const orig = st.cfg.processos.find((p) => p.id === b.dataset.prDup);
      if (!orig) return;
      // a configuração vai junto; candidatos, notas e revisões, não
      const { candidatos: _c, notas: _n, revisoes: _r, ...conf } = JSON.parse(JSON.stringify(orig));
      const p = { ...conf, id: `p${Date.now().toString(36)}`, titulo: `${orig.titulo || "Processo"} (cópia)`, candidatos: [], obs: "", criado: new Date().toISOString() };
      st.cfg.processos.push(p);
      st.cfg.ativo = p.id;
      salvar(st);
      showToast("Processo duplicado (sem os candidatos).", "success");
      rerender();
    })
  );
  o.querySelectorAll("[data-pr-del]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (await excluirProcesso(st, b.dataset.prDel)) rerender();
    })
  );
  o.querySelector("#bc-pr-q")?.addEventListener("input", (e) => {
    st.procQ = e.target.value;
    rerender();
    const i = view.el.querySelector("#bc-pr-q");
    if (i) {
      i.focus();
      i.setSelectionRange(i.value.length, i.value.length);
    }
  });

  // instituição e membros
  o.querySelectorAll("[data-inst]").forEach((i) =>
    i.addEventListener("input", () => {
      st.cfg.inst[i.dataset.inst] = i.value;
      debounceSave();
    })
  );
  o.querySelector('[data-bc="add-membro"]')?.addEventListener("click", () => {
    st.cfg.membros.push({ id: uid(), nome: "", documento: "", funcao: st.cfg.membros.length ? "Membro" : "Presidente" });
    salvar(st);
    rerender();
    o.querySelector(".bc-membro:last-child [data-m='nome']")?.focus();
  });
  o.querySelectorAll(".bc-membro").forEach((row) => {
    const m = st.cfg.membros.find((x) => x.id === row.dataset.mid);
    row.querySelectorAll("[data-m]").forEach((i) =>
      i.addEventListener(i.tagName === "SELECT" ? "change" : "input", () => {
        m[i.dataset.m] = i.value;
        debounceSave();
      })
    );
  });
  o.querySelectorAll("[data-m-del]").forEach((b) =>
    b.addEventListener("click", () => {
      st.cfg.membros = st.cfg.membros.filter((m) => m.id !== b.dataset.mDel);
      for (const p of st.cfg.processos) p.membros = (p.membros || []).filter((id) => id !== b.dataset.mDel);
      salvar(st);
      rerender();
    })
  );

  if (!proc) return;
  // dados do processo
  o.querySelectorAll("[data-p]").forEach((i) => {
    const k = i.dataset.p;
    i.addEventListener(i.type === "checkbox" || i.tagName === "SELECT" ? "change" : "input", () => {
      proc[k] = i.type === "checkbox" ? i.checked : i.value;
      if (k === "titulo") {
        const opt = o.querySelector(`#bc-proc option[value="${proc.id}"]`);
        if (opt) opt.textContent = i.value || "Processo sem nome";
      }
      debounceSave();
    });
  });
  o.querySelectorAll("[data-p-membro]").forEach((c) =>
    c.addEventListener("change", () => {
      const set = new Set(proc.membros || []);
      c.checked ? set.add(c.dataset.pMembro) : set.delete(c.dataset.pMembro);
      // mantém a ordem do cadastro (o presidente costuma vir primeiro)
      proc.membros = st.cfg.membros.map((m) => m.id).filter((id) => set.has(id));
      debounceSave();
    })
  );

  // candidatos
  o.querySelector('[data-bc="importar"]')?.addEventListener("click", async () => {
    const paths = await api.pickPacotes().catch((e) => (showToast(String(e), "error"), []));
    importarPacotes(view, st, proc, paths);
  });
  // itens de nota
  const salvarDepois = () => {
    clearTimeout(st.saveT);
    st.saveT = setTimeout(() => salvar(st), 400);
  };
  o.querySelectorAll("[data-itf]").forEach((i) => {
    const item = proc.itens?.[Number(i.dataset.it)];
    const k = i.dataset.itf;
    i.addEventListener(i.tagName === "SELECT" ? "change" : "input", () => {
      item[k] = k === "peso" ? (i.value === "" ? "" : Number(i.value)) : i.value;
      salvarDepois();
    });
    // peso e modo mudam totais e colunas: redesenha ao sair do campo
    if (k !== "nome") i.addEventListener("change", rerender);
  });
  o.querySelectorAll("[data-it-del]").forEach((b) =>
    b.addEventListener("click", () => {
      const item = proc.itens[Number(b.dataset.itDel)];
      if (!window.confirm(`Remover o item “${item.nome}” e as notas lançadas nele?`)) return;
      proc.itens = proc.itens.filter((x) => x !== item);
      for (const c of Object.values(proc.notas || {})) delete c[item.id];
      salvar(st);
      rerender();
    })
  );
  o.querySelector('[data-bc="it-add"]')?.addEventListener("click", () => {
    itensDe(proc).push({ id: `i${Date.now().toString(36)}`, nome: "", peso: 0, tipo: "manual", modo: "avaliadores" });
    salvar(st);
    rerender();
    o.querySelector(".bc-itens tbody tr:last-child [data-itf='nome']")?.focus();
  });
  o.querySelector('[data-bc="it-modelo"]')?.addEventListener("click", () => {
    const itens = itensDe(proc);
    if (itens.length > 1 && !window.confirm("Substituir os itens de nota atuais pelo modelo (Histórico 10%, Curriculum vitae 50%, Carta de intenções 30%, Cartas de referência 10%)? As notas dos itens removidos são apagadas.")) return;
    const cv = itens.find((x) => x.tipo === "curriculo");
    const novo = (nome, peso) => ({ id: `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, nome, peso, tipo: "manual", modo: "avaliadores" });
    proc.itens = [novo("Histórico escolar: índice geral de aproveitamento na graduação", 10), { ...cv, peso: 50 }, novo("Carta de intenções, motivações e proposta de projeto de pesquisa", 30), novo("Cartas de referência", 10)];
    const ids = new Set(proc.itens.map((x) => x.id));
    for (const c of Object.values(proc.notas || {})) for (const k of Object.keys(c)) if (!ids.has(k)) delete c[k];
    salvar(st);
    rerender();
  });
  o.querySelector('[data-bc="it-modelo-rgv-doc"]')?.addEventListener("click", () => {
    const itens = itensDe(proc);
    if (itens.length > 1 && !window.confirm("Substituir os itens de nota atuais pelo modelo PPGRGV Doutorado (Formação/CV 33,3%, Projeto de Pesquisa 33,4%, Arguição 33,3%)? As notas dos itens removidos são apagadas.")) return;
    const cv = itens.find((x) => x.tipo === "curriculo");
    const novo = (nome, peso) => ({ id: `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, nome, peso, tipo: "manual", modo: "avaliadores" });
    proc.itens = [
      novo("1.1.1 Histórico Escolar", 1.65),
      novo("1.1.2 Cartas de Referência", 1.65),
      { ...cv, nome: "1.2 Curriculum vitae", peso: 30 },
      novo("2. Projeto de Pesquisa (Qualidade acadêmica)", 33.4),
      novo("3.1 Arguição: Adequação à trajetória acadêmica", 10),
      novo("3.2 Arguição: Adequação ao PPGRGV, orientador e intenções", 13.3),
      novo("3.3 Arguição: Clareza na exposição das ideias", 10),
    ];
    const ids = new Set(proc.itens.map((x) => x.id));
    for (const c of Object.values(proc.notas || {})) for (const k of Object.keys(c)) if (!ids.has(k)) delete c[k];
    salvar(st);
    rerender();
  });
  o.querySelectorAll("[data-nota-item]").forEach((b) =>
    b.addEventListener("click", () => {
      st.notaItem = b.dataset.notaItem;
      rerender();
    })
  );
  o.querySelectorAll(".bc-nota-in").forEach((i) => {
    i.addEventListener("input", () => {
      const { nc, ni, nm } = i.dataset;
      const v = i.value.trim();
      const n = numNota(v);
      i.classList.toggle("bad", v !== "" && (n == null || n < 0 || n > 10));
      proc.notas ||= {};
      const cel = ((proc.notas[nc] ||= {})[ni] ||= {});
      if (v === "") delete cel[nm];
      else cel[nm] = v;
      // média da linha, sem redesenhar (o foco fica na célula)
      const td = o.querySelector(`[data-media="${nc}"]`);
      if (td) {
        const vals = [...o.querySelectorAll(`.bc-nota-in[data-nc="${nc}"]`)].map((x) => numNota(x.value)).filter((x) => x != null);
        td.textContent = vals.length ? fmtPts(vals.reduce((a, b) => a + b, 0) / vals.length) : "—";
      }
      salvarDepois();
    });
    i.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      // Enter desce para o próximo candidato na mesma coluna
      const col = o.querySelectorAll(`.bc-nota-in[data-nm="${i.dataset.nm}"]`);
      const k = [...col].indexOf(i);
      col[k + 1]?.focus();
      col[k + 1]?.select();
    });
    // ao sair da grade, atualiza a classificação final abaixo
    i.addEventListener("change", () => {
      const fin = o.querySelector(".bc-final");
      if (!fin) return;
      const tmp = document.createElement("div");
      tmp.innerHTML = tabelaFinal(classificar(st, proc));
      fin.closest(".ql-step").innerHTML = tmp.innerHTML;
    });
  });
  // revisão das notas e comprovantes (aba Detalhamento das notas)
  bindRevisoes(o, { st, proc, view, salvar: () => salvar(st), depois: rerender });
  o.querySelectorAll("[data-pdf]").forEach((b) =>
    b.addEventListener("click", () => {
      const c = proc.candidatos.find((x) => x.id === b.dataset.pdf);
      if (!c?.pdf || !view.previewer) return;
      view.previewer.open({ id: `pdf:${c.id}`, path: c.pdf, file: `Currículo – ${c.nome}.pdf` });
    })
  );
  // janela "Detalhar currículo"
  o.querySelectorAll("[data-ir-cand]").forEach((b) =>
    b.addEventListener("click", () => {
      st.editRev = null;
      abrirCurriculo(ctxCurriculo(view, st, proc), b.dataset.irCand);
    })
  );
  // detalhamento: expandir a linha do candidato (inteira ou só um item)
  o.querySelectorAll("[data-dt]").forEach((b) =>
    b.addEventListener("click", () => {
      const [cid, ...resto] = b.dataset.dt.split("|");
      const col = resto.join("|") || null;
      // clicar de novo no mesmo nome (ou na mesma célula) fecha
      const atual = st.detAberto;
      st.detAberto = atual?.cid === cid && (atual.col || null) === col ? null : { cid, col };
      st.editRev = null;
      rerender();
    })
  );
  // a linha do candidato aberto fica fixa logo abaixo do cabeçalho (cuja altura varia com o texto)
  const dt = o.querySelector(".bc-dt");
  if (dt?.tHead) dt.style.setProperty("--dt-head", `${dt.tHead.offsetHeight}px`);
  o.querySelectorAll("[data-dt-modo]").forEach((b) =>
    b.addEventListener("click", () => {
      st.detGrupo = b.dataset.dtModo === "grupo";
      st.detAberto = null;
      rerender();
    })
  );
  o.querySelector("[data-dt-vazias]")?.addEventListener("change", (e) => {
    st.detVazias = e.target.checked;
    rerender();
  });
  o.querySelectorAll("[data-cod-inf]").forEach((i) =>
    i.addEventListener("change", () => {
      const c = proc.candidatos.find((x) => x.id === i.dataset.codInf);
      if (!c) return;
      c.codigoInformado = i.value.trim();
      salvar(st);
      rerender();
      if (c.codigoInformado) {
        const ok = hashConfere(c.codigoInformado, c.codigo);
        showToast(ok ? `Código de ${c.nome} conferido.` : `O código informado não confere com o pacote de ${c.nome}.`, ok ? "success" : "error", ok ? 3000 : 8000);
      }
    })
  );
  o.querySelectorAll("[data-cst]").forEach((b) =>
    b.addEventListener("click", () => {
      const [cid, estado] = b.dataset.cst.split("|");
      const c = proc.candidatos.find((x) => x.id === cid);
      if (!c) return;
      c.ausente = estado === "ausente";
      c.revisado = estado === "revisado";
      c.revisadoEm = c.revisado ? hoje() : null;
      salvar(st);
      rerender();
    })
  );
  o.querySelectorAll("[data-aj]").forEach((i) =>
    i.addEventListener("change", () => {
      const c = proc.candidatos.find((x) => x.id === i.dataset.aj);
      c.ajuste = Number(String(i.value).replace(",", ".")) || 0;
      salvar(st);
      rerender();
    })
  );
  o.querySelector("[data-bc-anexo]")?.addEventListener("change", (e) => {
    proc.anexo = e.target.checked;
    salvar(st);
  });
  o.querySelectorAll('[data-bc="xlsx"]').forEach((b) => b.addEventListener("click", () => exportarPlanilha(st, proc)));
  o.querySelector('[data-bc="ata"]')?.addEventListener("click", () => gerarAta(st, proc));
  o.querySelector('[data-bc="ata-previa"]')?.addEventListener("click", () => gerarAta(st, proc, view));
  o.querySelector('[data-bc="exp-barema"]')?.addEventListener("click", async () => {
    const b = st.baremas.find((x) => x.id === proc?.baremaId);
    if (!b) return showToast("Escolha um barema primeiro.", "error");
    const hash = await hashBarema(b);
    const blob = new Blob([JSON.stringify({ ...b, hash }, null, 2)], { type: "application/json;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Barema_${slug(b.name)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  });
  if (st.tab === "graficos" && proc) bindGraficos(o, st, proc, { classificar, rerender });
}

async function exportarPlanilha(st, proc) {
  const cl = classificar(st, proc);
  const { barema, colunas, linhas, comNota } = cl;
  const dest = await api.selectSavePath(`Classificacao_${slug(proc.titulo)}.xlsx`, "xlsx").catch(() => null);
  if (!dest) return;
  const items = [];
  for (const l of linhas) {
    for (const it of l.sc?.items || []) {
      const g = l.sc.groups.find((gg) => gg.rules.some((r) => r.id === it.ruleId));
      const m = it.rec?.metricas;
      items.push([l.c.nome, g?.name || "", it.ruleLabel, it.ano ?? "", it.titulo || "", m ? it.rec.journal || "" : "", m?.qualis || "", m?.percentil ?? null, m?.citescore ?? null, m?.fi ?? null, Number((it.revisado ? it.ptsBarema : it.pts).toFixed(4)), it.revisado ? Number(it.pts.toFixed(4)) : null, it.revisado ? it.motivo || "" : "", it.rec?.path ? "sim" : "não"]);
    }
  }
  try {
    await api.exportXlsx([
      {
        name: "Classificação",
        title: `${proc.titulo}${proc.edital ? ` · ${proc.edital}` : ""} · barema: ${barema?.name || ""}`,
        columns: ["Classificação", "Candidato", ...colunas.map((g) => g.name), "Subtotal", "Ajuste", "Total", ...(comNota ? ["Nota"] : []), "Observação"],
        rows: linhas.map((l) => [
          l.c.ausente ? "ausente" : l.pos ?? "",
          l.c.nome,
          ...colunas.map((g) => Number((l.grupos[g.key] || 0).toFixed(4))),
          Number((l.bruto || 0).toFixed(4)),
          Number(l.ajuste) || 0,
          l.c.ausente ? null : Number((l.total || 0).toFixed(4)),
          ...(comNota ? [l.nota != null ? Number(l.nota.toFixed(2)) : null] : []),
          l.c.obs || "",
        ]),
      },
      ...(cl.temItens
        ? [
          {
            name: "Classificação final",
            title: `${proc.titulo} · notas por item e classificação final`,
            columns: ["Classificação", "Candidato", ...cl.itens.map((i) => `${i.nome} (${fmtPts(i.peso)}%)`), "Nota final", "Notas pendentes"],
            rows: cl.final.map((x) => [x.pos, x.c.nome, ...cl.itens.map((i) => (x.notas[i.id].media != null ? Number(x.notas[i.id].media.toFixed(2)) : null)), Number(x.final.toFixed(2)), x.falta || ""]),
          },
          {
            name: "Notas por avaliador",
            title: "Notas atribuídas por avaliador",
            columns: ["Candidato", "Item", "Avaliador", "Nota"],
            rows: cl.final.flatMap((x) =>
              cl.itens
                .filter((i) => i.tipo !== "curriculo")
                .flatMap((i) =>
                  i.modo === "unica"
                    ? [[x.c.nome, i.nome, "Banca (nota única)", x.notas[i.id].media]]
                    : cl.avs.map((m) => [x.c.nome, i.nome, m.nome, x.notas[i.id].porAv[m.id]])
                )
            ),
          },
        ]
        : []),
      {
        name: "Itens pontuados",
        title: "Itens pontuados por candidato",
        columns: ["Candidato", "Grupo", "Critério", "Ano", "Item", "Revista", "Qualis", "Percentil (Scopus)", "CiteScore", "Fator de impacto", "Pontos (barema)", "Pontos (revisão da banca)", "Justificativa da revisão", "Com comprovante"],
        rows: items,
      },
    ]);
    showToast("Planilha exportada.", "success");
  } catch (e) {
    showToast(`Erro ao exportar: ${e}`, "error");
  }
}

/** Gera a ata; com `view`, abre a prévia no visualizador em vez de salvar. */
async function gerarAta(st, proc, view = null) {
  // nenhuma ata sem a revisão de todos os currículos dos candidatos presentes
  const pend = pendentesRevisao(proc);
  if (pend.length) {
    showToast(`A ata não pode ser emitida: ${pend.length} currículo(s) ainda sem revisão (${pend.map((c) => c.nome).join(", ")}). Marque cada candidato como “Revisado” ou “Ausente” na aba Candidatos.`, "error", 9000);
    return;
  }
  const cl = classificar(st, proc);
  const { barema, colunas, linhas, comNota } = cl;
  if (cl.temItens && cl.faltam && !view && !window.confirm(`Faltam ${cl.faltam} nota(s) nos itens de nota; elas contam como zero na nota final. Gerar a ata mesmo assim?`)) return;
  const membros = (proc.membros || []).map((id) => st.cfg.membros.find((m) => m.id === id)).filter(Boolean);
  if (!membros.length && !view && !window.confirm("Nenhum membro da banca foi escolhido para este processo; a ata sairá sem assinaturas. Gerar mesmo assim?")) return;
  if (linhas.some((l) => l.carregando)) return showToast("Aguarde: ainda carregando os currículos.", "info");
  const nomeArq = `Ata_${slug(proc.titulo)}_${proc.data || hoje()}.pdf`;
  if (!view) {
    const dest = await api.selectSavePath(nomeArq).catch(() => null);
    if (!dest) return;
  }
  try {
    const { buildAta } = await import("../../pdf/ataPdf.js");
    const bytes = await buildAta({
      inst: st.cfg.inst,
      proc,
      membros,
      barema: barema.name,
      nota: comNota ? barema.nota : null,
      colunas,
      linhas: linhas.map((l) => ({
        pos: l.pos,
        nome: l.c.nome,
        grupos: l.grupos,
        ajuste: Number(l.ajuste) || 0,
        total: l.total,
        nota: comNota ? l.nota : null,
        obs: l.c.obs || "",
        revisoes: (l.revisados || []).map((x) => ({ titulo: x.titulo, item: x.ruleLabel, de: x.ptsBarema, para: x.pts, motivo: x.motivo })),
        ausente: Boolean(l.c.ausente),
        detalhe: (l.sc?.groups || []).map((g) => ({ name: g.name, pts: g.pts, rules: g.rules.map((r) => ({ label: r.label, qtd: r.qtd, pts: r.pts })) })),
      })),
      anexo: proc.anexo !== false,
      pacotes: proc.candidatos.some((c) => c.codigo) ? linhas.map((l) => ({ nome: l.c.nome, codigo: l.c.codigo || "", situacao: situacaoPacote(l.c) })) : [],
      final: cl.temItens
        ? {
          itens: cl.itens.map((i) => ({ nome: i.nome, peso: Number(i.peso) || 0, tipo: i.tipo, modo: i.modo || "avaliadores" })),
          linhas: cl.final.map((x) => ({ pos: x.pos, nome: x.c.nome, notas: cl.itens.map((i) => x.notas[i.id].media), final: x.final })),
          avaliadores: cl.avs.map((m) => m.nome),
          porAvaliador: cl.itens
            .filter((i) => i.tipo !== "curriculo" && i.modo !== "unica")
            .map((i) => ({ item: i.nome, linhas: cl.final.map((x) => ({ nome: x.c.nome, notas: cl.avs.map((m) => x.notas[i.id].porAv[m.id]), media: x.notas[i.id].media })) })),
        }
        : null,
      version: await api.getAppVersion().catch(() => ""),
    });
    if (view) {
      if (!view.previewer) return showToast("Visualizador indisponível.", "error");
      view.previewer.openPdfBytes(bytes, nomeArq, "Prévia da ata · use “Salvar ata (PDF)” para gravar");
      return;
    }
    const saved = await api.writeReport(bytes);
    showToast("Ata gerada.", "success");
    api.revealInExplorer(saved).catch(() => {});
  } catch (e) {
    console.error(e);
    showToast(`Erro ao gerar a ata: ${e?.message || e}`, "error", 8000);
  }
}
