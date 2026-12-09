// Sobre › Usuários: painel com os totais de uso do app (função estatisticas_publicas do
// Supabase, ver supabase/schema.sql). Só números agregados: nenhum nome, e-mail ou cidade.
// Estados e países com menos de 3 usuários chegam com n = null e aparecem como "1–2".

import { api } from "../api.js";
import { escapeHtml } from "../utils.js";

const CACHE_KEY = "lm-usuarios-stats";
const CACHE_MS = 10 * 60 * 1000;

const UF_NOMES = {
  AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal",
  ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais",
  PA: "Pará", PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte",
  RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins",
};
const SISTEMAS = { windows: "Windows", macos: "macOS", linux: "Linux" };
const CATEGORIAS = {
  graduacao: "Graduação",
  mestrado: "Mestrado",
  doutorado: "Doutorado",
  posdoc: "Pós-doutorado",
  professor_superior: "Prof. ensino superior",
  professor_basica: "Prof. educação básica/técnica",
  pesquisador: "Pesquisador(a)",
  tecnico: "Técnico(a)/servidor(a)",
  outra: "Outra",
  "?": "Não informada",
};
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** Escalas contínuas do mapa, por tema: "mais usuários" sempre se destaca mais do fundo.
 *  Claro: YlGnBu (amarelo-esverdeado claro → azul-escuro). Escuro: viridis (roxo → amarelo). */
const ESCALAS = {
  claro: ["#edf8b1", "#c7e9b4", "#7fcdbb", "#41b6c4", "#1d91c0", "#225ea8", "#253494", "#081d58"],
  escuro: ["#440154", "#482878", "#3e4989", "#31688e", "#26828e", "#1f9e89", "#35b779", "#6ece58", "#b5de2b", "#fde725"],
};
const escalaAtual = () => (document.documentElement.dataset.theme === "dark" ? ESCALAS.escuro : ESCALAS.claro);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** Cor da escala na posição t (0–1), interpolando entre os degraus. */
function corEscala(t) {
  const st = escalaAtual();
  const x = Math.min(1, Math.max(0, t)) * (st.length - 1);
  const i = Math.min(st.length - 2, Math.floor(x));
  const f = x - i;
  const a = rgb(st[i]);
  const b = rgb(st[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(",")})`;
}
/** Posição na escala logarítmica de 1 até o máximo. Mascarados ("1–2") ficam em 1,5. */
const posicao = (n, max) => Math.log(Math.max(1, n ?? 1.5)) / Math.log(Math.max(3, max));

const fmt = (n) => (n == null ? "1–2" : Number(n).toLocaleString("pt-BR"));
const plural = (n, um, varios) => (n === 1 ? um : varios);

let geoCache = null;
function geo() {
  if (!geoCache) geoCache = fetch("data/br-uf.json").then((r) => r.json()).catch(() => null);
  return geoCache;
}

function lerCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    return c && c.dados ? c : null;
  } catch {
    return null;
  }
}

/** Busca as estatísticas (com cache de 10 min). Sem conexão, devolve o último resultado guardado. */
async function carregar(forcar) {
  const cache = lerCache();
  if (!forcar && cache && Date.now() - cache.em < CACHE_MS) return { dados: cache.dados, em: cache.em };
  try {
    const dados = await api.estatisticasUsuarios();
    if (!dados) return { semServidor: true };
    const em = Date.now();
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ em, dados }));
    } catch { /* sem espaço: segue sem cache */ }
    return { dados, em };
  } catch (e) {
    return { erro: String(e?.message || e), dados: cache?.dados, em: cache?.em };
  }
}

function kpi(title, value, icon, color, sub = "") {
  return `<div class="kpi" style="--k:${color}"><div class="kpi-top"><span class="kpi-icon">${icon}</span><span class="kpi-title">${escapeHtml(title)}</span></div>
    <div class="kpi-value">${value}</div><div class="kpi-sub">${escapeHtml(sub)}</div></div>`;
}

/** Marcas da legenda: valores "redondos" até o máximo, sem encavalar. */
function marcas(max) {
  const cand = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].filter((v) => v < max);
  const out = [];
  for (const v of [...cand, max]) {
    const t = posicao(v, max);
    if (!out.length || (t - out[out.length - 1].t >= 0.12 && (v === max || 1 - t >= 0.1))) out.push({ v, t });
  }
  return out;
}

const CIDADES_KEY = "lm-usuarios-cidades";
const mostrarCidades = () => localStorage.getItem(CIDADES_KEY) !== "0";

/** Bolhas das cidades com 2 ou mais usuários (o servidor só devolve essas), na posição do
 *  município. Área proporcional ao número de usuários; as maiores ficam por baixo. */
function bolhas(g, cidades) {
  const p = g?.proj;
  if (!p || !cidades.length) return "";
  const max = Math.max(3, ...cidades.map((c) => Number(c.n) || 0));
  return `<g class="us-cidades"${mostrarCidades() ? "" : " hidden"}>${[...cidades]
    .filter((c) => Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon)))
    .sort((a, b) => (Number(b.n) || 0) - (Number(a.n) || 0))
    .map((c) => {
      const x = (Number(c.lon) - p.lon0) * p.kx;
      const y = (p.lat0 - Number(c.lat)) * p.ky;
      const r = 8 + 30 * Math.sqrt((Number(c.n) || 0) / max);
      const tip = `${c.cidade} (${String(c.uf || "").toUpperCase()}): ${fmt(c.n)} ${plural(c.n, "usuário", "usuários")}`;
      return `<circle class="us-cidade" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" data-tip="${escapeHtml(tip)}"/>`;
    })
    .join("")}</g>`;
}

function mapa(g, porUf, max, cidades = []) {
  if (!g) return `<p class="muted">Mapa indisponível.</p>`;
  const paths = Object.entries(g.uf)
    .map(([uf, d]) => {
      const tem = uf in porUf;
      return `<path class="us-uf${tem ? "" : " vazio"}" data-uf="${uf}" ${tem ? `data-t="${posicao(porUf[uf], max).toFixed(3)}"` : ""} d="${d}"/>`;
    })
    .join("");
  const ticks = marcas(max)
    .map((m) => `<span style="left:${(m.t * 100).toFixed(1)}%">${fmt(m.v)}</span>`)
    .join("");
  const temCidades = cidades.length && g.proj;
  return `<svg class="us-mapa" viewBox="0 0 ${g.w} ${g.h}" role="img" aria-label="Mapa do Brasil com usuários por estado e cidades com 2 ou mais usuários">${paths}${bolhas(g, cidades)}</svg>
    <div class="us-legenda">
      <span class="us-leg-vazio"><i></i>nenhum</span>
      <div class="us-escala"><div class="us-escala-barra"></div><div class="us-escala-marcas">${ticks}</div></div>
      <span class="muted us-leg-unid">usuários (escala log.)</span>
    </div>
    ${temCidades ? `<label class="us-leg-cidades"><input type="checkbox" id="us-ver-cidades" ${mostrarCidades() ? "checked" : ""}/> <i></i> Cidades com 2 ou mais usuários (${fmt(cidades.length)})</label>` : ""}`;
}

/** Pinta mapa, barras do ranking e legenda com a escala do tema atual. */
function pintar(el) {
  el.querySelectorAll("[data-t]").forEach((n) => {
    const c = corEscala(Number(n.dataset.t));
    if (n.tagName.toLowerCase() === "path") n.style.fill = c;
    else n.querySelector(".us-b-barra")?.style.setProperty("background", c);
  });
  const barra = el.querySelector(".us-escala-barra");
  if (barra) barra.style.background = `linear-gradient(90deg, ${Array.from({ length: 11 }, (_, i) => corEscala(i / 10)).join(", ")})`;
}

function barras(lista, { rotulo, chave, attr = "", t = null }) {
  if (!lista.length) return `<p class="muted">Sem dados.</p>`;
  const max = Math.max(1, ...lista.map((x) => x.n ?? 1));
  return `<ul class="us-barras">${lista
    .map((x) => {
      const n = x.n;
      const w = Math.max(2, ((n ?? 1.5) / max) * 100);
      const extra = (attr ? ` ${attr}="${escapeHtml(x[chave])}"` : "") + (t ? ` data-t="${t(x).toFixed(3)}"` : "");
      return `<li${extra}><span class="us-b-rot" title="${escapeHtml(rotulo(x))}">${escapeHtml(rotulo(x))}</span><span class="us-b-trilho"><span class="us-b-barra" style="width:${w}%"></span></span><b>${fmt(n)}</b></li>`;
    })
    .join("")}</ul>`;
}

/** Completa os meses sem cadastros entre o primeiro mês e o mês atual. */
function mesesCompletos(lista) {
  const m = new Map(lista.map((x) => [x.mes, x.n]));
  const hoje = new Date();
  const fim = hoje.getFullYear() * 12 + hoje.getMonth();
  const primeiro = lista.length ? (() => { const [a, b] = lista[0].mes.split("-").map(Number); return a * 12 + b - 1; })() : fim - 11;
  const ini = Math.min(primeiro, fim - 11);
  const out = [];
  for (let k = ini; k <= fim; k++) {
    const mes = `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
    out.push({ mes, n: m.get(mes) || 0 });
  }
  return out;
}
const rotMes = (mes, ano = true) => {
  const [a, b] = mes.split("-").map(Number);
  return `${MESES[b - 1]}${ano ? `/${String(a).slice(2)}` : ""}`;
};

const W = 600;
const H = 190;
const PAD = { l: 34, r: 10, t: 12, b: 24 };

function eixoY(max) {
  const ih = H - PAD.t - PAD.b;
  return [0, 0.5, 1]
    .map((f) => {
      const y = PAD.t + ih * (1 - f);
      const v = Math.round(max * f);
      return `<line class="us-grade" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y}" y2="${y}"/><text class="us-eixo" x="${PAD.l - 6}" y="${y + 4}" text-anchor="end">${v.toLocaleString("pt-BR")}</text>`;
    })
    .join("");
}

function graficoMeses(lista) {
  const d = mesesCompletos(lista);
  const max = Math.max(4, ...d.map((x) => x.n));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const passo = iw / d.length;
  const bw = Math.max(3, Math.min(28, passo - 4));
  const cada = Math.ceil(d.length / 8);
  const bars = d
    .map((x, i) => {
      const cx = PAD.l + passo * (i + 0.5);
      const h = (x.n / max) * ih;
      const y = PAD.t + ih - h;
      const r = Math.min(4, bw / 2, h);
      const barra = x.n
        ? `<path class="us-barra" d="M${cx - bw / 2},${PAD.t + ih} V${y + r} Q${cx - bw / 2},${y} ${cx - bw / 2 + r},${y} H${cx + bw / 2 - r} Q${cx + bw / 2},${y} ${cx + bw / 2},${y + r} V${PAD.t + ih} Z"/>`
        : "";
      const rot = i % cada === 0 || i === d.length - 1 ? `<text class="us-eixo" x="${cx}" y="${H - 6}" text-anchor="middle">${rotMes(x.mes)}</text>` : "";
      return `<g class="us-alvo" data-tip="${escapeHtml(`${rotMes(x.mes)}: ${fmt(x.n)} ${plural(x.n, "novo usuário", "novos usuários")}`)}"><rect x="${cx - passo / 2}" y="${PAD.t}" width="${passo}" height="${ih}" fill="transparent"/>${barra}</g>${rot}`;
    })
    .join("");
  return `<svg class="us-graf" viewBox="0 0 ${W} ${H}" role="img" aria-label="Novos usuários por mês">${eixoY(max)}${bars}</svg>`;
}

function graficoDias(lista) {
  if (lista.length < 2) {
    return `<p class="muted us-vazio-txt">O registro diário de uso começou agora; o gráfico aparece a partir do segundo dia.</p>`;
  }
  const max = Math.max(4, ...lista.map((x) => x.n));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const xs = (i) => PAD.l + (iw * i) / (lista.length - 1);
  const ys = (n) => PAD.t + ih * (1 - (Number(n) || 0) / max);
  const pts = lista.map((x, i) => `${xs(i).toFixed(1)},${ys(x.n).toFixed(1)}`).join(" ");
  const dataBr = (s) => {
    const [a, m, d] = String(s).split("-").map((x) => parseInt(x, 10) || 0);
    return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${String(a).slice(2)}`;
  };
  const rots = [0, Math.floor((lista.length - 1) / 2), lista.length - 1]
    .map((i) => `<text class="us-eixo" x="${xs(i)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === lista.length - 1 ? "end" : "middle"}">${dataBr(lista[i].dia)}</text>`)
    .join("");
  return `<svg class="us-graf us-linha-graf" viewBox="0 0 ${W} ${H}" role="img" aria-label="Usuários ativos por dia"
      data-pts="${escapeHtml(JSON.stringify(lista.map((x, i) => [+xs(i).toFixed(1), +ys(x.n).toFixed(1), `${dataBr(x.dia)}: ${fmt(x.n)} ${plural(x.n, "usuário ativo", "usuários ativos")}`])))}">
    ${eixoY(max)}
    <polygon class="us-area" points="${PAD.l},${PAD.t + ih} ${pts} ${W - PAD.r},${PAD.t + ih}"/>
    <polyline class="us-linha" points="${pts}"/>
    ${rots}
    <line class="us-mira" x1="0" x2="0" y1="${PAD.t}" y2="${PAD.t + ih}" style="display:none"/>
    <circle class="us-ponto" r="4.5" style="display:none"/>
    <rect class="us-captura" x="${PAD.l}" y="${PAD.t}" width="${iw}" height="${ih}" fill="transparent"/>
  </svg>`;
}

function html(r, g) {
  const s = r.dados;
  const porUf = {};
  (s.por_estado || []).forEach((x) => { if (x.uf) porUf[String(x.uf).toUpperCase()] = x.n; });
  const dias = s.ativos_por_dia || [];
  const media = s.total ? (s.aberturas / s.total).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) : "0";
  const estados = (s.por_estado || []).map((x) => ({ ...x, uf: String(x.uf).toUpperCase() }));
  const maxUf = Math.max(3, ...estados.map((x) => Number(x.n) || 0));
  return `
    ${r.erro ? `<div class="us-aviso">⚠️ ${escapeHtml(r.erro)} Mostrando os últimos dados guardados.</div>` : ""}
    <section class="kpis">
      ${kpi("Usuários", fmt(s.total), "👥", "#6366f1", `+${fmt(s.novos_30d)} nos últimos 30 dias`)}
      ${kpi("Ativos em 30 dias", fmt(s.ativos_30d), "⚡", "#10b981", `${fmt(s.ativos_7d)} na semana · ${fmt(s.ativos_hoje)} hoje`)}
      ${kpi("Novos hoje", fmt(s.novos_hoje), "🌱", "#f59e0b", `${fmt(s.novos_7d)} nos últimos 7 dias`)}
      ${kpi("Aberturas do app", fmt(s.aberturas), "🚀", "#ec4899", `média de ${media} por usuário`)}
      ${kpi("Estados", `${fmt(s.n_estados)}<small>/27</small>`, "🗺️", "#06b6d4", `${fmt(s.n_paises)} ${plural(s.n_paises, "país", "países")} · ${fmt(s.n_cidades)} ${plural(s.n_cidades, "cidade", "cidades")}`)}
    </section>
    <section class="us-principal">
      <div class="ab-card us-mapa-card">
        <div class="rb-label">Usuários por estado e cidade</div>
        <div class="us-mapa-wrap">${mapa(g, porUf, maxUf, s.por_cidade || [])}</div>
      </div>
      <div class="ab-card us-ranking">
        <div class="rb-label">Ranking dos estados</div>
        ${barras(estados, { rotulo: (x) => `${UF_NOMES[x.uf] || x.uf} (${x.uf})`, chave: "uf", attr: "data-uf", t: (x) => posicao(x.n, maxUf) })}
      </div>
      <div class="us-col">
        <div class="ab-card">
          <div class="rb-label">Novos usuários por mês</div>
          ${graficoMeses(s.novos_por_mes || [])}
        </div>
        <div class="ab-card">
          <div class="rb-label">Usuários ativos por dia (últimos 60 dias)</div>
          ${graficoDias(dias)}
        </div>
      </div>
    </section>
    <section class="us-grid us-grid-3">
      <div class="ab-card"><div class="rb-label">Países</div>${barras(s.por_pais || [], { rotulo: (x) => x.pais })}</div>
      <div class="ab-card"><div class="rb-label">Versão do app</div>${barras(s.por_versao || [], { rotulo: (x) => `v${x.versao}` })}</div>
      <div class="ab-card"><div class="rb-label">Sistema</div>${barras(s.por_sistema || [], { rotulo: (x) => SISTEMAS[String(x.sistema).toLowerCase()] || x.sistema })}</div>
    </section>
    ${
      s.por_categoria
        ? `<section class="us-grid us-grid-2">
      <div class="ab-card"><div class="rb-label">Categoria</div>${barras(s.por_categoria, { rotulo: (x) => CATEGORIAS[x.categoria] || x.categoria })}</div>
      <div class="ab-card"><div class="rb-label">Instituições (3 ou mais usuários)</div>${barras(s.por_instituicao || [], { rotulo: (x) => x.sigla || x.instituicao })}</div>
    </section>`
        : ""
    }
    <div class="us-tip" role="tooltip" hidden></div>`;
}

function bind(el, porUf) {
  const tip = el.querySelector(".us-tip");
  const mostrar = (txt, ev) => {
    tip.textContent = txt;
    tip.hidden = false;
    const box = el.getBoundingClientRect();
    let x = ev.clientX - box.left + 14;
    const y = ev.clientY - box.top + 14;
    if (x + tip.offsetWidth > box.width - 8) x = ev.clientX - box.left - tip.offsetWidth - 14;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };
  const esconder = () => { tip.hidden = true; };

  // Mapa e ranking destacam o mesmo estado.
  const destacar = (uf, on) => el.querySelectorAll(`[data-uf="${uf}"]`).forEach((n) => n.classList.toggle("ativo", on));
  el.querySelectorAll(".us-uf").forEach((p) => {
    const uf = p.dataset.uf;
    p.addEventListener("mousemove", (ev) => {
      const n = porUf[uf];
      const txt = uf in porUf ? `${UF_NOMES[uf] || uf} (${uf}): ${fmt(n)} ${plural(n, "usuário", "usuários")}` : `${UF_NOMES[uf] || uf} (${uf}): nenhum usuário`;
      mostrar(txt, ev);
    });
    p.addEventListener("mouseenter", () => destacar(uf, true));
    p.addEventListener("mouseleave", () => { destacar(uf, false); esconder(); });
  });
  el.querySelectorAll(".us-barras li[data-uf]").forEach((li) => {
    li.addEventListener("mouseenter", () => destacar(li.dataset.uf, true));
    li.addEventListener("mouseleave", () => destacar(li.dataset.uf, false));
  });

  el.querySelectorAll(".us-cidade").forEach((c) => {
    c.addEventListener("mousemove", (ev) => mostrar(c.dataset.tip, ev));
    c.addEventListener("mouseleave", esconder);
  });
  el.querySelector("#us-ver-cidades")?.addEventListener("change", (e) => {
    localStorage.setItem(CIDADES_KEY, e.target.checked ? "1" : "0");
    const camada = el.querySelector(".us-cidades");
    if (camada) camada.toggleAttribute("hidden", !e.target.checked);
  });

  el.querySelectorAll(".us-alvo").forEach((g) => {
    g.addEventListener("mousemove", (ev) => mostrar(g.dataset.tip, ev));
    g.addEventListener("mouseleave", esconder);
  });

  // Linha: mira vertical + ponto no dia mais próximo do cursor.
  el.querySelectorAll(".us-linha-graf").forEach((svg) => {
    const pts = JSON.parse(svg.dataset.pts || "[]");
    const mira = svg.querySelector(".us-mira");
    const ponto = svg.querySelector(".us-ponto");
    const cap = svg.querySelector(".us-captura");
    cap.addEventListener("mousemove", (ev) => {
      const r = svg.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * svg.viewBox.baseVal.width;
      let k = 0;
      pts.forEach((p, i) => { if (Math.abs(p[0] - x) < Math.abs(pts[k][0] - x)) k = i; });
      const [px, py, txt] = pts[k];
      mira.setAttribute("x1", px);
      mira.setAttribute("x2", px);
      mira.style.display = "";
      ponto.setAttribute("cx", px);
      ponto.setAttribute("cy", py);
      ponto.style.display = "";
      mostrar(txt, ev);
    });
    cap.addEventListener("mouseleave", () => {
      mira.style.display = "none";
      ponto.style.display = "none";
      esconder();
    });
  });

}

let observador = null;

/** Título e descrição do painel (a aba Sobre os mostra ao lado das abas). */
export const USUARIOS_TITULO = "Quem usa o Lattes Manager";
export const USUARIOS_DESCRICAO = 'Totais anônimos do cadastro: nenhum nome, e-mail ou cidade é exibido. Estados e países com menos de 3 usuários aparecem como "1–2".';

/** "Atualizado em …" + botão Atualizar, no espaço `acoesEl` (ao lado das abas). */
function acoes(acoesEl, em, aoAtualizar) {
  if (!acoesEl) return;
  const quando = em ? new Date(em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";
  acoesEl.innerHTML = `${quando ? `<span class="muted">Atualizado em ${escapeHtml(quando)}</span>` : ""}
    <button type="button" class="btn btn-secondary btn-sm" id="us-atualizar">🔄 Atualizar</button>`;
  acoesEl.querySelector("#us-atualizar").addEventListener("click", aoAtualizar);
}

/** Desenha o painel em `el`. forcar = ignora o cache de 10 minutos. acoesEl = onde pôr
 *  "Atualizado em …" e o botão Atualizar (sem ele, o painel não mostra esses controles). */
export async function renderUsuarios(el, forcar = false, acoesEl = null) {
  const de_novo = () => renderUsuarios(el, true, acoesEl);
  el.innerHTML = `<div class="us-carregando muted">Carregando estatísticas…</div>`;
  if (acoesEl) acoesEl.innerHTML = "";
  const [r, g] = await Promise.all([carregar(forcar), geo()]);
  if (!el.isConnected) return;
  if (r.semServidor) {
    el.innerHTML = `<div class="ab-card"><p class="muted">Este build não tem servidor de cadastro configurado, então não há estatísticas de uso.</p></div>`;
    return;
  }
  if (!r.dados) {
    el.innerHTML = `<div class="ab-card us-erro"><p>⚠️ Não foi possível carregar as estatísticas.</p><p class="muted">${escapeHtml(r.erro || "")}</p>
      <button type="button" class="btn btn-secondary btn-sm" id="us-tentar">🔄 Tentar de novo</button></div>`;
    el.querySelector("#us-tentar")?.addEventListener("click", de_novo);
    return;
  }
  const porUf = {};
  (r.dados.por_estado || []).forEach((x) => { if (x.uf) porUf[String(x.uf).toUpperCase()] = x.n; });
  el.innerHTML = html(r, g);
  pintar(el);
  bind(el, porUf);
  acoes(acoesEl, r.em, de_novo);
  // Repinta ao trocar o tema (cada tema tem a sua escala).
  observador?.disconnect();
  observador = new MutationObserver(() => (el.isConnected ? pintar(el) : observador.disconnect()));
  observador.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
