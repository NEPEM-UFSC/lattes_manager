// Gráficos comparativos da Banca Avaliadora (SVG puro, sem dependências externas)
import { escapeHtml } from "../../utils.js";

const CAND_COLORS = [
  "#3b82f6", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#06b6d4",
  "#f97316", "#22c55e", "#ef4444", "#a855f7", "#14b8a6", "#eab308",
];
const TOPIC_COLORS = [
  "#6366f1", "#06b6d4", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#f97316", "#3b82f6",
];
const QUALIS_BANDS = [
  { key: "A1", label: "A1", color: "#059669" },
  { key: "A2", label: "A2", color: "#0d9488" },
  { key: "A3", label: "A3", color: "#16a34a" },
  { key: "A4", label: "A4", color: "#65a30d" },
  { key: "B1-B4", label: "B1–B4", color: "#3b82f6" },
  { key: "C/SQ", label: "C / SQ", color: "#94a3b8" },
];

const shortName = (nome, max = 18) => {
  const parts = String(nome || "Candidato").trim().split(/\s+/);
  const s = parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : parts[0];
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const shortTopic = (t, max = 22) => {
  const s = String(t || "").replace(/^\d+(?:\.\d+)*\s*[-–—:.]?\s*/, "").trim() || String(t || "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** Resolve os tópicos/eixos do barema (grupos definidos ou itens unificados do edital, sem classes Lattes). */
function topicosDoBarema(cl, visiveis) {
  if (cl.colunas && cl.colunas.length >= 3) return cl.colunas;
  const itemMap = new Map();
  for (const x of visiveis) {
    for (const g of x.l.sc?.groups || []) {
      for (const r of g.rules || []) {
        const k = r.item ? `item:${r.item}` : `id:${r.id}`;
        const prev = itemMap.get(k);
        if (!prev) {
          itemMap.set(k, {
            key: k,
            name: r.item ? `${r.item}. ${shortTopic(r.label, 24)}` : shortTopic(r.label, 26),
            itemCode: r.item || null,
            ruleId: r.id,
            maxPts: Number(r.pts || 0),
          });
        } else {
          prev.maxPts = Math.max(prev.maxPts, Number(r.pts || 0));
        }
      }
    }
  }
  const scored = [...itemMap.values()].filter((it) => it.maxPts > 0);
  if (scored.length >= 3) return scored.slice(0, 8);
  const all = [...itemMap.values()];
  return all.length >= 3 ? all.slice(0, 8) : (cl.colunas || []);
}

function valorTopico(x, topic) {
  if (topic.itemCode || topic.ruleId) {
    let sum = 0;
    for (const g of x.l.sc?.groups || []) {
      for (const r of g.rules || []) {
        if (topic.itemCode ? r.item === topic.itemCode : r.id === topic.ruleId) {
          sum += Number(r.pts || 0);
        }
      }
    }
    return sum;
  }
  return Number(x.l.grupos?.[topic.key] || 0);
}

/** 1. Gráfico de Radar (teia) por tópico do barema ou etapas da seleção. */
function svgRadar(cl, visiveis, colorOf, modoRadar, fmtPts) {
  const usarEtapas = modoRadar === "etapas" && cl.temItens && cl.itens.length >= 3;
  const axes = usarEtapas
    ? cl.itens.map((it) => ({ key: it.id, name: it.nome, isEtapa: true }))
    : topicosDoBarema(cl, visiveis);

  if (axes.length < 3) {
    return `<div class="bc-chart-empty">São necessários ao menos 3 tópicos ou etapas pontuadas para desenhar o gráfico de radar.</div>`;
  }

  const W = 460;
  const H = 340;
  const cx = W / 2;
  const cy = H / 2 + 4;
  const R = 108;
  const n = axes.length;

  const maxPerAxis = axes.map((ax) => {
    if (ax.isEtapa) return 10;
    const m = Math.max(0, ...visiveis.map((x) => valorTopico(x, ax)));
    return m > 0 ? m : 1;
  });

  const angleAt = (i) => -Math.PI / 2 + (2 * Math.PI * i) / n;
  const pt = (i, frac) => {
    const a = angleAt(i);
    return [cx + R * frac * Math.cos(a), cy + R * frac * Math.sin(a)];
  };

  // anéis concêntricos (25%, 50%, 75%, 100%)
  const rings = [0.25, 0.5, 0.75, 1].map((f) => {
    const pts = axes.map((_, i) => pt(i, f).map((v) => v.toFixed(1)).join(",")).join(" ");
    return `<polygon points="${pts}" class="bc-radar-ring"/>`;
  }).join("");

  // eixos e rótulos
  const spokes = axes.map((ax, i) => {
    const [x2, y2] = pt(i, 1);
    const [lx, ly] = pt(i, 1.18);
    const cos = Math.cos(angleAt(i));
    const anchor = Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end";
    const lbl = shortTopic(ax.name, 20);
    return `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="bc-radar-spoke"/>
      <text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" class="bc-radar-lbl" data-tip="${escapeHtml(ax.name)}">${escapeHtml(lbl)}</text>`;
  }).join("");

  // polígonos dos candidatos (do último para o primeiro para que o líder fique por cima)
  const polys = [...visiveis].reverse().map((x) => {
    const col = colorOf.get(x.c.id);
    const coords = axes.map((ax, i) => {
      const raw = ax.isEtapa ? (x.notas[ax.key]?.media ?? 0) : valorTopico(x, ax);
      const frac = Math.min(1, Math.max(0, raw / maxPerAxis[i]));
      return { xy: pt(i, frac), raw, frac, ax };
    });
    const ptsStr = coords.map((p) => p.xy.map((v) => v.toFixed(1)).join(",")).join(" ");
    const dots = coords.map((p) => {
      const tip = `${x.c.nome} · ${p.ax.name}: ${fmtPts(p.raw)}${p.ax.isEtapa ? " / 10" : ` pts (${Math.round(p.frac * 100)}% do máx.)`}`;
      return `<circle cx="${p.xy[0].toFixed(1)}" cy="${p.xy[1].toFixed(1)}" r="3.8" fill="${col}" stroke="var(--surface-bg)" stroke-width="1.4" data-tip="${escapeHtml(tip)}"/>`;
    }).join("");
    return `<g class="bc-radar-series">
      <polygon points="${ptsStr}" fill="${col}" fill-opacity="0.14" stroke="${col}" stroke-width="2.2" stroke-linejoin="round"/>
      ${dots}
    </g>`;
  }).join("");

  return `<svg viewBox="0 0 ${W} ${H}" class="bc-svg" role="img" aria-label="Gráfico de radar comparando candidatos por tópico">
    ${rings}
    ${spokes}
    <text x="${cx + 4}" y="${cy - R * 0.5 + 3}" class="bc-radar-scale">50%</text>
    <text x="${cx + 4}" y="${cy - R + 3}" class="bc-radar-scale">100%</text>
    ${polys}
  </svg>`;
}

/** 2. Barras horizontais empilhadas: composição da pontuação do currículo por tópico. */
function svgEmpilhado(cl, visiveis, fmtPts) {
  const topics = topicosDoBarema(cl, visiveis);
  if (!topics.length) return `<div class="bc-chart-empty">Sem tópicos pontuados para exibir.</div>`;

  const W = 500;
  const rowH = 30;
  const padL = 132;
  const padR = 54;
  const padT = 14;
  const padB = 18;
  const H = Math.max(150, padT + visiveis.length * rowH + padB);
  const chartW = W - padL - padR;

  const maxTot = Math.max(1, ...visiveis.map((x) => topics.reduce((s, t) => s + valorTopico(x, t), 0)));

  const rows = visiveis.map((x, idx) => {
    const y = padT + idx * rowH + 4;
    let curX = padL;
    let sum = 0;
    const segs = topics.map((t, ti) => {
      const v = valorTopico(x, t);
      sum += v;
      if (v <= 0) return "";
      const w = (v / maxTot) * chartW;
      const col = TOPIC_COLORS[ti % TOPIC_COLORS.length];
      const tip = `${x.c.nome} · ${t.name}: ${fmtPts(v)} pts`;
      const rect = `<rect x="${curX.toFixed(1)}" y="${y}" width="${Math.max(1.5, w).toFixed(1)}" height="18" rx="2" fill="${col}" data-tip="${escapeHtml(tip)}"/>`;
      curX += w;
      return rect;
    }).join("");
    const totalVal = x.l.total;
    return `<g>
      <text x="${padL - 8}" y="${y + 13}" text-anchor="end" class="bc-bar-lbl">${escapeHtml(shortName(x.c.nome))}</text>
      <rect x="${padL}" y="${y}" width="${chartW}" height="18" rx="3" class="bc-bar-bg"/>
      ${segs}
      <text x="${(curX + 6).toFixed(1)}" y="${y + 13}" class="bc-bar-val">${fmtPts(totalVal)}</text>
    </g>`;
  }).join("");

  const legend = `<div class="bc-chart-leg">${topics.map((t, i) => `<span><i style="background:${TOPIC_COLORS[i % TOPIC_COLORS.length]}"></i>${escapeHtml(shortTopic(t.name, 20))}</span>`).join("")}</div>`;

  return `<svg viewBox="0 0 ${W} ${H}" class="bc-svg" role="img" aria-label="Composição da pontuação por tópico">
    ${rows}
  </svg>${legend}`;
}

/** 3. Comparativo por etapas (quando há múltiplos itens de nota) ou Pontuação vs Nota Final. */
function svgEtapasOuRanking(cl, visiveis, colorOf, fmtPts) {
  const W = 500;
  const H = 290;
  const padL = 42;
  const padR = 16;
  const padT = 20;
  const padB = 54;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  if (cl.temItens) {
    // Barras agrupadas por candidato: cada barra = uma etapa (0..10) + losango para Nota Final
    const itens = cl.itens;
    const nC = visiveis.length;
    const groupW = plotW / Math.max(1, nC);
    const barW = Math.min(20, (groupW * 0.76) / Math.max(1, itens.length));

    const grid = [0, 2.5, 5, 7.5, 10].map((v) => {
      const y = padT + plotH - (v / 10) * plotH;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="bc-grid-line"/>
        <text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="bc-axis-lbl">${v}</text>`;
    }).join("");

    const groups = visiveis.map((x, ci) => {
      const gx = padL + ci * groupW + (groupW - barW * itens.length) / 2;
      const bars = itens.map((it, ii) => {
        const val = x.notas[it.id]?.media ?? 0;
        const h = (Math.min(10, Math.max(0, val)) / 10) * plotH;
        const bx = gx + ii * barW;
        const by = padT + plotH - h;
        const col = TOPIC_COLORS[ii % TOPIC_COLORS.length];
        const tip = `${x.c.nome} · ${it.nome} (peso ${it.peso}%): ${fmtPts(val)}`;
        return `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${Math.max(3, barW - 2).toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="2" fill="${col}" data-tip="${escapeHtml(tip)}"/>`;
      }).join("");
      const fx = padL + ci * groupW + groupW / 2;
      const fy = padT + plotH - (Math.min(10, Math.max(0, x.final)) / 10) * plotH;
      const diamond = `<polygon points="${fx},${fy - 5} ${fx + 5},${fy} ${fx},${fy + 5} ${fx - 5},${fy}" fill="#ffffff" stroke="#0f172a" stroke-width="1.6" data-tip="${escapeHtml(`${x.c.nome} · Nota final: ${fmtPts(x.final)}`)}"/>`;
      const lbl = `<text x="${fx.toFixed(1)}" y="${H - padB + 16}" text-anchor="middle" class="bc-axis-lbl">${escapeHtml(shortName(x.c.nome, 13))}</text>
        <text x="${fx.toFixed(1)}" y="${H - padB + 30}" text-anchor="middle" class="bc-bar-val">${fmtPts(x.final)}</text>`;
      return bars + diamond + lbl;
    }).join("");

    const legend = `<div class="bc-chart-leg">${itens.map((it, i) => `<span><i style="background:${TOPIC_COLORS[i % TOPIC_COLORS.length]}"></i>${escapeHtml(shortTopic(it.nome, 18))}</span>`).join("")}<span><i class="bc-diamond-leg"></i>Nota final</span></div>`;

    return `<svg viewBox="0 0 ${W} ${H}" class="bc-svg" role="img" aria-label="Notas por etapa de avaliação">
      ${grid}${groups}
    </svg>${legend}`;
  }

  // Sem múltiplos itens de nota: gráfico Lollipop / Ranking de pontuação do CV (com marcação de ajuste se houver)
  const maxPts = Math.max(1, ...visiveis.map((x) => x.l.total));
  const rowH = Math.min(34, plotH / Math.max(1, visiveis.length));
  const padLeft = 132;
  const usableW = W - padLeft - 56;
  const svgH = Math.max(160, 24 + visiveis.length * rowH + 16);

  const lollis = visiveis.map((x, idx) => {
    const y = 20 + idx * rowH + rowH / 2;
    const col = colorOf.get(x.c.id);
    const xEnd = padLeft + (x.l.total / maxPts) * usableW;
    const tip = `${x.pos}º ${x.c.nome} · Total: ${fmtPts(x.l.total)} pts${x.l.nota != null ? ` (Nota ${fmtPts(x.l.nota)})` : ""}`;
    return `<g>
      <text x="${padLeft - 8}" y="${y + 4}" text-anchor="end" class="bc-bar-lbl">${x.pos}º ${escapeHtml(shortName(x.c.nome, 15))}</text>
      <line x1="${padLeft}" y1="${y}" x2="${xEnd.toFixed(1)}" y2="${y}" stroke="${col}" stroke-width="3" stroke-linecap="round"/>
      <circle cx="${xEnd.toFixed(1)}" cy="${y}" r="5.5" fill="${col}" stroke="var(--surface-bg)" stroke-width="1.5" data-tip="${escapeHtml(tip)}"/>
      <text x="${(xEnd + 10).toFixed(1)}" y="${y + 4}" class="bc-bar-val">${fmtPts(x.l.total)}${x.l.nota != null ? ` (${fmtPts(x.l.nota)})` : ""}</text>
    </g>`;
  }).join("");

  return `<svg viewBox="0 0 ${W} ${svgH}" class="bc-svg" role="img" aria-label="Ranking de pontuação do currículo">
    ${lollis}
  </svg>`;
}

/** 4. Perfil Qualis das produções no período (ou Volume vs Pontuação se não houver Qualis). */
function svgQualisOuDispersao(proc, visiveis, colorOf, fmtPts) {
  const de = proc.de ? Number(proc.de) : null;
  const ate = proc.ate ? Number(proc.ate) : null;
  const inPeriod = (r) => {
    const y = Number(r.ano);
    if (!y) return true;
    if (de && y < de) return false;
    if (ate && y > ate) return false;
    return true;
  };

  const counts = visiveis.map((x) => {
    const prods = (x.l.regs?.producoes || []).filter(inPeriod);
    const b = { A1: 0, A2: 0, A3: 0, A4: 0, "B1-B4": 0, "C/SQ": 0 };
    for (const r of prods) {
      const q = String(r.metricas?.qualis || r.qualis || "").toUpperCase().trim();
      if (q === "A1" || q === "A2" || q === "A3" || q === "A4") b[q]++;
      else if (/^B[1-4]$/.test(q)) b["B1-B4"]++;
      else b["C/SQ"]++;
    }
    const totalProd = prods.length;
    return { x, b, totalProd };
  });

  const maxProd = Math.max(0, ...counts.map((c) => c.totalProd));
  if (maxProd > 0) {
    const W = 500;
    const rowH = 30;
    const padL = 132;
    const padR = 46;
    const padT = 14;
    const padB = 18;
    const H = Math.max(150, padT + counts.length * rowH + padB);
    const chartW = W - padL - padR;

    const rows = counts.map(({ x, b, totalProd }, idx) => {
      const y = padT + idx * rowH + 4;
      let curX = padL;
      const segs = QUALIS_BANDS.map((band) => {
        const v = b[band.key];
        if (!v) return "";
        const w = (v / maxProd) * chartW;
        const tip = `${x.c.nome} · Qualis ${band.label}: ${v} produção(ões)`;
        const r = `<rect x="${curX.toFixed(1)}" y="${y}" width="${Math.max(2, w).toFixed(1)}" height="18" rx="2" fill="${band.color}" data-tip="${escapeHtml(tip)}"/>`;
        curX += w;
        return r;
      }).join("");
      return `<g>
        <text x="${padL - 8}" y="${y + 13}" text-anchor="end" class="bc-bar-lbl">${escapeHtml(shortName(x.c.nome))}</text>
        <rect x="${padL}" y="${y}" width="${chartW}" height="18" rx="3" class="bc-bar-bg"/>
        ${segs}
        <text x="${(curX + 6).toFixed(1)}" y="${y + 13}" class="bc-bar-val">${totalProd}</text>
      </g>`;
    }).join("");

    const legend = `<div class="bc-chart-leg">${QUALIS_BANDS.map((b) => `<span><i style="background:${b.color}"></i>${b.label}</span>`).join("")}</div>`;
    return `<svg viewBox="0 0 ${W} ${H}" class="bc-svg" role="img" aria-label="Distribuição Qualis das produções">
      ${rows}
    </svg>${legend}`;
  }

  // Fallback: dispersão Volume de Registros x Pontuação Total
  const W = 500;
  const H = 260;
  const padL = 48;
  const padR = 24;
  const padT = 20;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const ptsData = visiveis.map((x) => {
    const nRegs = Object.values(x.l.regs || {}).reduce((s, a) => s + (Array.isArray(a) ? a.length : 0), 0);
    return { x, nRegs, total: x.l.total };
  });
  const maxX = Math.max(1, ...ptsData.map((d) => d.nRegs));
  const maxY = Math.max(1, ...ptsData.map((d) => d.total));
  const dots = ptsData.map((d) => {
    const cx = padL + (d.nRegs / maxX) * plotW;
    const cy = padT + plotH - (d.total / maxY) * plotH;
    const col = colorOf.get(d.x.c.id);
    const tip = `${d.x.c.nome} · ${d.nRegs} registros · ${fmtPts(d.total)} pts`;
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="${col}" fill-opacity="0.85" stroke="var(--surface-bg)" stroke-width="1.5" data-tip="${escapeHtml(tip)}"/>
      <text x="${cx.toFixed(1)}" y="${(cy - 10).toFixed(1)}" text-anchor="middle" class="bc-axis-lbl">${escapeHtml(shortName(d.x.c.nome, 12))}</text>`;
  }).join("");

  return `<svg viewBox="0 0 ${W} ${H}" class="bc-svg" role="img" aria-label="Volume de registros versus pontuação">
    <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" class="bc-grid-line"/>
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" class="bc-grid-line"/>
    <text x="${padL + plotW / 2}" y="${H - 8}" text-anchor="middle" class="bc-axis-lbl">Quantidade de registros no currículo</text>
    ${dots}
  </svg>`;
}

/** Renderiza a aba completa de Gráficos Comparativos da Banca Avaliadora. */
export function abaGraficos(st, proc, { classificar, fmtPts }) {
  const nCand = proc.candidatos.length;
  if (!nCand) {
    return `<div class="bc-empty"><p>Nenhum candidato ainda.</p><button type="button" class="btn btn-primary" data-bc-tab="candidatos">📥 Importar candidatos</button></div>`;
  }
  const cl = classificar(st, proc);
  if (!cl.barema) {
    return `<div class="bc-empty"><p>Escolha um barema na aba Processo para gerar os gráficos comparativos.</p><button type="button" class="btn btn-primary" data-bc-tab="processo">📋 Ir para Processo</button></div>`;
  }
  const validos = cl.final.filter((x) => !x.c.ausente && !x.l.carregando);
  if (!validos.length) {
    return `<div class="bc-empty"><p><span class="spinner sm"></span> Carregando os currículos dos candidatos…</p></div>`;
  }

  st.grafOcultos ||= new Set();
  st.grafRadarModo ||= "topicos";

  const colorOf = new Map(validos.map((x, i) => [x.c.id, CAND_COLORS[i % CAND_COLORS.length]]));
  const visiveis = validos.filter((x) => !st.grafOcultos.has(x.c.id));
  const listaExibida = visiveis.length ? visiveis : validos;

  const chips = validos.map((x) => {
    const col = colorOf.get(x.c.id);
    const on = !st.grafOcultos.has(x.c.id);
    return `<button type="button" class="bc-cand-chip ${on ? "on" : ""}" data-bc-graf-cand="${x.c.id}" title="Mostrar/ocultar ${escapeHtml(x.c.nome)}">
      <i style="background:${col}"></i><span>${x.pos}º ${escapeHtml(shortName(x.c.nome, 20))}</span>
    </button>`;
  }).join("");

  const radarToggle = cl.temItens && cl.itens.length >= 3
    ? `<div class="seg bc-radar-seg">
        <button type="button" data-bc-radar-modo="topicos" class="${st.grafRadarModo !== "etapas" ? "on" : ""}">Tópicos do barema</button>
        <button type="button" data-bc-radar-modo="etapas" class="${st.grafRadarModo === "etapas" ? "on" : ""}">Etapas (0–10)</button>
      </div>`
    : "";

  const titulo3 = cl.temItens ? "Notas por etapa de avaliação" : "Ranking e pontuação do currículo";
  const sub3 = cl.temItens ? "médias de cada item e nota final (losango)" : "pontuação total no barema";

  return `<div class="ql-step bc-charts-wrap">
    <div class="bc-charts-bar">
      <div class="bc-cand-chips">${chips}</div>
      ${validos.length > 5 ? `<div class="bc-charts-quick">
        <button type="button" class="btn btn-secondary btn-sm" data-bc-graf-all="1">Todos</button>
        <button type="button" class="btn btn-secondary btn-sm" data-bc-graf-top5="1">Top 5</button>
      </div>` : ""}
    </div>

    <div class="bc-charts-grid">
      <div class="card bc-chart-card">
        <div class="card-h">
          <div><h3>🕸️ Radar por tópico do barema</h3><span class="bc-chart-sub">valores normalizados pelo maior desempenho em cada eixo</span></div>
          ${radarToggle}
        </div>
        <div class="bc-chart-box">${svgRadar(cl, listaExibida, colorOf, st.grafRadarModo, fmtPts)}</div>
      </div>

      <div class="card bc-chart-card">
        <div class="card-h">
          <div><h3>📊 Composição da pontuação</h3><span class="bc-chart-sub">contribuição de cada tópico do barema no total</span></div>
        </div>
        <div class="bc-chart-box">${svgEmpilhado(cl, listaExibida, fmtPts)}</div>
      </div>

      <div class="card bc-chart-card">
        <div class="card-h">
          <div><h3>🎯 ${titulo3}</h3><span class="bc-chart-sub">${sub3}</span></div>
        </div>
        <div class="bc-chart-box">${svgEtapasOuRanking(cl, listaExibida, colorOf, fmtPts)}</div>
      </div>

      <div class="card bc-chart-card">
        <div class="card-h">
          <div><h3>📚 Perfil Qualis das produções</h3><span class="bc-chart-sub">distribuição por estrato no período do processo</span></div>
        </div>
        <div class="bc-chart-box">${svgQualisOuDispersao(proc, listaExibida, colorOf, fmtPts)}</div>
      </div>
    </div>
    <div class="chart-tip bc-chart-tip" hidden></div>
  </div>`;
}

/** Liga eventos de filtro, alternância de radar e tooltips SVG na aba de gráficos. */
export function bindGraficos(o, st, proc, { classificar, rerender }) {
  const wrap = o.querySelector(".bc-charts-wrap");
  if (!wrap) return;

  wrap.querySelectorAll("[data-bc-graf-cand]").forEach((b) =>
    b.addEventListener("click", () => {
      const id = b.dataset.bcGrafCand;
      st.grafOcultos ||= new Set();
      if (st.grafOcultos.has(id)) st.grafOcultos.delete(id);
      else st.grafOcultos.add(id);
      rerender();
    })
  );

  wrap.querySelector("[data-bc-graf-all]")?.addEventListener("click", () => {
    st.grafOcultos = new Set();
    rerender();
  });

  wrap.querySelector("[data-bc-graf-top5]")?.addEventListener("click", () => {
    const cl = classificar(st, proc);
    const validos = cl.final.filter((x) => !x.c.ausente && !x.l.carregando);
    st.grafOcultos = new Set(validos.slice(5).map((x) => x.c.id));
    rerender();
  });

  wrap.querySelectorAll("[data-bc-radar-modo]").forEach((b) =>
    b.addEventListener("click", () => {
      st.grafRadarModo = b.dataset.bcRadarModo;
      rerender();
    })
  );

  // Tooltip flutuante para elementos SVG com [data-tip]
  const tip = wrap.querySelector(".bc-chart-tip");
  if (!tip) return;
  wrap.addEventListener("mousemove", (e) => {
    const target = e.target.closest?.("[data-tip]");
    if (!target) {
      tip.hidden = true;
      return;
    }
    tip.textContent = target.dataset.tip;
    tip.hidden = false;
    tip.style.left = `${Math.min(window.innerWidth - 260, e.clientX + 12)}px`;
    tip.style.top = `${Math.max(8, e.clientY - 34)}px`;
  });
  wrap.addEventListener("mouseleave", () => {
    tip.hidden = true;
  });
}
