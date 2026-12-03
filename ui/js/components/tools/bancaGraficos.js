// Banca avaliadora: aba "Gráficos" — comparação entre os candidatos.
//  1. Radar: um eixo por item (ou grupo) do barema, até 3 candidatos sobrepostos;
//  2. Composição da pontuação: barras empilhadas por item, todos os candidatos;
//  3. Mapa de calor: candidatos × itens, % da maior pontuação em cada item;
//  4. Pontos por ano de atividade: linhas dos candidatos escolhidos no radar.
//
// Cores (paleta categórica de referência, validada contra as superfícies do app nos dois modos):
// em formas sobrepostas (radar, linhas) só as 3 primeiras (todos os pares passam); nas barras
// empilhadas, até 8 em ordem fixa (pares vizinhos passam), com o resto agrupado em "Outros".
// A cor segue o candidato (vaga fixa enquanto ele estiver escolhido), nunca a posição.

import { escapeHtml } from "../../utils.js";

const fmt = (n, d = 2) => Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const MAX_SEL = 3;

/** Rótulo curto de um item para eixos e legendas. */
const curto = (x, n = 28) => {
  const t = `${x.cod ? `${x.cod}. ` : ""}${x.nome}`;
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * @param {object} st estado da aba (guarda a escolha de candidatos)
 * @param {{ cands: {id, nome, total, pts: Record<string, number>, anos: Record<string, number>}[],
 *           cols: {key, cod, nome}[], porGrupo: boolean, barema: string }} dados
 */
export function renderGraficos(st, dados) {
  const { cands, cols } = dados;
  if (!cands.length) return `<div class="bc-empty"><p>Nenhum candidato pontuado ainda (os ausentes ficam de fora).</p></div>`;
  // vagas de cor: candidato → slot 1..3, estável enquanto estiver escolhido
  st.grafSel ||= {};
  for (const id of Object.keys(st.grafSel)) if (!cands.some((c) => c.id === id)) delete st.grafSel[id];
  if (!Object.keys(st.grafSel).length) {
    // começa com os 3 primeiros colocados
    [...cands].sort((a, b) => b.total - a.total).slice(0, MAX_SEL).forEach((c, i) => (st.grafSel[c.id] = i + 1));
  }
  const sel = cands.filter((c) => st.grafSel[c.id]).sort((a, b) => st.grafSel[a.id] - st.grafSel[b.id]);
  const corDe = (c) => `var(--gx-s${st.grafSel[c.id]})`;

  const chips = cands
    .map((c) => {
      const slot = st.grafSel[c.id];
      const cheio = !slot && sel.length >= MAX_SEL;
      return `<button type="button" class="gx-chip ${slot ? "on" : ""}" data-gx-cand="${c.id}" ${cheio ? 'disabled title="Escolha no máximo 3 candidatos: com mais, as cores deixam de ser distinguíveis com segurança"' : ""} aria-pressed="${Boolean(slot)}">
        <i style="${slot ? `background:var(--gx-s${slot})` : ""}"></i>${escapeHtml(c.nome)} <small>${fmt(c.total)}</small></button>`;
    })
    .join("");

  return `<div class="gx-wrap">
    <div class="gx-tip" hidden></div>
    <section class="ql-step gx-card gx-full">
      <div class="pd-toolbar"><h4 class="bc-h">Candidatos no radar e nas linhas <small class="muted">(até 3)</small></h4>
        <div class="pd-toolbar-actions"><button type="button" class="rb-link" data-bc-tab="detalhe">📊 Ver os números em tabela</button></div></div>
      <div class="gx-chips">${chips}</div>
    </section>
    <section class="ql-step gx-card">
      <h4 class="bc-h">🕸️ Perfil por item do barema</h4>
      <p class="bc-hint">Cada eixo vai de 0 a 100% da maior pontuação naquele ${dados.porGrupo ? "grupo" : "item"} entre todos os candidatos. Passe o mouse nos pontos para ver os valores.</p>
      ${radar(sel, cols, cands, corDe)}
    </section>
    <section class="ql-step gx-card">
      <h4 class="bc-h">📅 Pontos por ano de atividade</h4>
      <p class="bc-hint">Soma dos pontos dos registros de cada ano (pelo ano do registro).</p>
      ${linhas(sel, corDe)}
    </section>
    <section class="ql-step gx-card gx-full">
      <h4 class="bc-h">🧱 Composição da pontuação</h4>
      <p class="bc-hint">Total de cada candidato dividido pelos ${dados.porGrupo ? "grupos" : "itens"} do barema que mais pontuam; os demais estão em “Outros”.</p>
      ${empilhado(cands, cols)}
    </section>
    <section class="ql-step gx-card gx-full">
      <h4 class="bc-h">🌡️ Mapa de calor</h4>
      <p class="bc-hint">Pontos de cada candidato em cada ${dados.porGrupo ? "grupo" : "item"}; a cor é a proporção da maior pontuação naquele ${dados.porGrupo ? "grupo" : "item"} (mais escuro = mais perto do melhor).</p>
      ${calor(cands, cols)}
    </section>
  </div>`;
}

// ---------------------------------------------------------------------------
// 1. Radar
// ---------------------------------------------------------------------------
function radar(sel, cols, cands, corDe) {
  // eixos: itens com pontos; muitos itens → os 10 que mais pontuam no total
  let eixos = cols.filter((x) => cands.some((c) => (c.pts[x.key] || 0) > 0));
  const resto = eixos.length > 10;
  if (resto) eixos = [...eixos].sort((a, b) => soma(cands, b) - soma(cands, a)).slice(0, 10);
  if (eixos.length < 3) return `<p class="muted">O radar precisa de pelo menos 3 ${"itens"} com pontos.</p>`;
  if (!sel.length) return `<p class="muted">Escolha pelo menos um candidato acima.</p>`;
  const W = 560, H = 440, cx = W / 2, cy = H / 2 + 6, R = 150;
  const n = eixos.length;
  const ang = (i) => -Math.PI / 2 + (2 * Math.PI * i) / n;
  const pt = (i, f) => [cx + Math.cos(ang(i)) * R * f, cy + Math.sin(ang(i)) * R * f];
  const max = Object.fromEntries(eixos.map((x) => [x.key, Math.max(...cands.map((c) => c.pts[x.key] || 0), 1e-9)]));
  let g = "";
  // grade (recessiva): anéis de 25/50/75/100%
  for (const f of [0.25, 0.5, 0.75, 1]) {
    g += `<polygon class="gx-grid" points="${eixos.map((_, i) => pt(i, f).join(",")).join(" ")}"/>`;
  }
  eixos.forEach((x, i) => {
    const [x2, y2] = pt(i, 1);
    g += `<line class="gx-grid" x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}"/>`;
    const [lx, ly] = pt(i, 1.13);
    const anc = Math.abs(lx - cx) < 8 ? "middle" : lx > cx ? "start" : "end";
    const linhas = quebra(curto(x, 34), 18);
    g += `<text class="gx-ax" x="${lx}" y="${ly - (linhas.length - 1) * 6}" text-anchor="${anc}">${linhas.map((l, k) => `<tspan x="${lx}" dy="${k ? 12 : 0}">${escapeHtml(l)}</tspan>`).join("")}<title>${escapeHtml(`${x.cod ? `${x.cod}. ` : ""}${x.nome}`)}</title></text>`;
  });
  g += `<text class="gx-tick" x="${cx + 3}" y="${cy - R * 0.5 - 2}">50%</text><text class="gx-tick" x="${cx + 3}" y="${cy - R - 2}">100%</text>`;
  // candidatos (o de vaga 1 por cima)
  for (const c of [...sel].reverse()) {
    const pts = eixos.map((x, i) => pt(i, (c.pts[x.key] || 0) / max[x.key]));
    g += `<polygon class="gx-area" points="${pts.map((p) => p.join(",")).join(" ")}" style="fill:${corDe(c)};stroke:${corDe(c)}"/>`;
    eixos.forEach((x, i) => {
      const v = c.pts[x.key] || 0;
      const tip = `${c.nome}\n${x.cod ? `${x.cod}. ` : ""}${x.nome}\n${fmt(v)} pts · ${Math.round((v / max[x.key]) * 100)}% do maior`;
      g += `<circle class="gx-dot" cx="${pts[i][0]}" cy="${pts[i][1]}" r="4" style="fill:${corDe(c)}" data-tip="${escapeHtml(tip)}"/>`;
      g += `<circle class="gx-hit" cx="${pts[i][0]}" cy="${pts[i][1]}" r="11" data-tip="${escapeHtml(tip)}"/>`;
    });
  }
  return `${legenda(sel.map((c) => [corDe(c), c.nome]))}
    <svg class="gx-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Radar dos candidatos por item do barema">${g}</svg>
    ${resto ? `<p class="bc-hint">Mostrando os 10 itens que mais pontuam (o barema tem mais).</p>` : ""}`;
}

const soma = (cands, x) => cands.reduce((a, c) => a + (c.pts[x.key] || 0), 0);
function quebra(t, n) {
  const out = [];
  let cur = "";
  for (const w of t.split(" ")) {
    if ((cur + " " + w).trim().length > n && cur) {
      out.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) out.push(cur);
  return out.slice(0, 3);
}

const legenda = (itens) =>
  `<div class="gx-legend">${itens.map(([cor, nome]) => `<span><i style="background:${cor}"></i>${escapeHtml(nome)}</span>`).join("")}</div>`;

// ---------------------------------------------------------------------------
// 2. Composição da pontuação (barras empilhadas)
// ---------------------------------------------------------------------------
function empilhado(cands, cols) {
  const comPts = cols.filter((x) => soma(cands, x) > 0).sort((a, b) => soma(cands, b) - soma(cands, a));
  if (!comPts.length) return `<p class="muted">Nenhum ponto ainda.</p>`;
  // até 7 itens com cor própria + "Outros" (8 vagas em ordem fixa)
  const top = comPts.slice(0, comPts.length > 8 ? 7 : 8);
  const outros = comPts.slice(top.length);
  const segs = [...top.map((x, i) => ({ x, cor: `var(--gx-c${i + 1})`, nome: curto(x, 40) })), ...(outros.length ? [{ outros, cor: "var(--gx-outros)", nome: `Outros (${outros.length})` }] : [])];
  const ord = [...cands].sort((a, b) => b.total - a.total);
  const maxT = Math.max(...ord.map((c) => c.total), 1e-9);
  const W = 900, rowH = 30, barH = 16, left = 170, right = 70;
  const H = ord.length * rowH + 28;
  const esc = (v) => ((W - left - right) * v) / maxT;
  let g = "";
  // eixo x (recessivo): 0, 50%, 100% do maior total
  for (const f of [0, 0.5, 1]) {
    const x = left + esc(maxT * f);
    g += `<line class="gx-grid" x1="${x}" y1="4" x2="${x}" y2="${H - 22}"/><text class="gx-tick" x="${x}" y="${H - 8}" text-anchor="middle">${fmt(maxT * f, 0)}</text>`;
  }
  ord.forEach((c, r) => {
    const y = 6 + r * rowH;
    g += `<text class="gx-lab" x="${left - 10}" y="${y + barH - 3}" text-anchor="end">${escapeHtml(c.nome.length > 24 ? `${c.nome.slice(0, 23)}…` : c.nome)}</text>`;
    let x = left;
    for (const s of segs) {
      const v = s.outros ? s.outros.reduce((a, o) => a + (c.pts[o.key] || 0), 0) : c.pts[s.x.key] || 0;
      if (v <= 0) continue;
      const w = Math.max(1, esc(v) - 2); // 2px de espaço entre os segmentos
      const tip = `${c.nome}\n${s.outros ? s.nome : `${s.x.cod ? `${s.x.cod}. ` : ""}${s.x.nome}`}\n${fmt(v)} pts (${Math.round((v / Math.max(c.total, 1e-9)) * 100)}% do total)`;
      g += `<rect class="gx-seg" x="${x}" y="${y}" width="${w}" height="${barH}" rx="3" style="fill:${s.cor}" data-tip="${escapeHtml(tip)}"/>`;
      x += esc(v);
    }
    g += `<text class="gx-val" x="${x + 6}" y="${y + barH - 3}">${fmt(c.total)}</text>`;
  });
  return `${legenda(segs.map((s) => [s.cor, s.nome]))}
    <svg class="gx-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Composição da pontuação de cada candidato">${g}</svg>`;
}

// ---------------------------------------------------------------------------
// 3. Mapa de calor (sequencial, um tom)
// ---------------------------------------------------------------------------
function calor(cands, cols) {
  const eixos = cols.filter((x) => soma(cands, x) > 0);
  if (!eixos.length) return `<p class="muted">Nenhum ponto ainda.</p>`;
  const ord = [...cands].sort((a, b) => b.total - a.total);
  const max = Object.fromEntries(eixos.map((x) => [x.key, Math.max(...cands.map((c) => c.pts[x.key] || 0), 1e-9)]));
  const passo = (f) => (f <= 0 ? 0 : Math.min(7, 1 + Math.floor(f * 6.999))); // 0 = vazio, 1..7 = rampa
  return `<div class="gx-heat-wrap"><table class="gx-heat">
    <thead><tr><th class="gx-heat-nome">Candidato</th>${eixos.map((x) => `<th title="${escapeHtml(`${x.cod ? `${x.cod}. ` : ""}${x.nome}`)}"><span>${escapeHtml(curto(x, 22))}</span></th>`).join("")}<th class="num">Total</th></tr></thead>
    <tbody>${ord
      .map((c) => `<tr><th class="gx-heat-nome">${escapeHtml(c.nome)}</th>${eixos
        .map((x) => {
          const v = c.pts[x.key] || 0;
          const f = v / max[x.key];
          const tip = `${c.nome}\n${x.cod ? `${x.cod}. ` : ""}${x.nome}\n${fmt(v)} pts · ${Math.round(f * 100)}% do maior`;
          return `<td class="gx-q${passo(f)}" data-tip="${escapeHtml(tip)}">${v ? fmt(v) : "—"}</td>`;
        })
        .join("")}<td class="num gx-heat-tot">${fmt(c.total)}</td></tr>`)
      .join("")}</tbody>
  </table></div>
  <div class="gx-escala"><span>0%</span>${[1, 2, 3, 4, 5, 6, 7].map((k) => `<i class="gx-q${k}"></i>`).join("")}<span>100% do maior</span></div>`;
}

// ---------------------------------------------------------------------------
// 4. Pontos por ano (linhas)
// ---------------------------------------------------------------------------
function linhas(sel, corDe) {
  if (!sel.length) return `<p class="muted">Escolha pelo menos um candidato acima.</p>`;
  const anos = [...new Set(sel.flatMap((c) => Object.keys(c.anos).map(Number)))].filter((a) => a > 1950).sort((a, b) => a - b);
  if (anos.length < 2) return `<p class="muted">Poucos anos com registros pontuados para traçar a evolução.</p>`;
  const a0 = anos[0], a1 = anos[anos.length - 1];
  const todos = [];
  for (let a = a0; a <= a1; a++) todos.push(a);
  const maxV = Math.max(...sel.flatMap((c) => todos.map((a) => c.anos[a] || 0)), 1e-9);
  const W = 560, H = 300, L = 44, Rm = 14, T = 14, B = 34;
  const x = (a) => L + ((W - L - Rm) * (a - a0)) / Math.max(1, a1 - a0);
  const y = (v) => H - B - ((H - B - T) * v) / maxV;
  let g = "";
  for (const f of [0, 0.5, 1]) g += `<line class="gx-grid" x1="${L}" y1="${y(maxV * f)}" x2="${W - Rm}" y2="${y(maxV * f)}"/><text class="gx-tick" x="${L - 6}" y="${y(maxV * f) + 4}" text-anchor="end">${fmt(maxV * f, 0)}</text>`;
  const passoAno = Math.ceil(todos.length / 10);
  todos.forEach((a, k) => {
    if (k % passoAno === 0 || a === a1) g += `<text class="gx-tick" x="${x(a)}" y="${H - 12}" text-anchor="middle">${a}</text>`;
  });
  for (const c of [...sel].reverse()) {
    g += `<polyline class="gx-line" points="${todos.map((a) => `${x(a)},${y(c.anos[a] || 0)}`).join(" ")}" style="stroke:${corDe(c)}"/>`;
    for (const a of todos) {
      const v = c.anos[a] || 0;
      if (!v) continue;
      const tip = `${c.nome}\n${a}: ${fmt(v)} pts`;
      g += `<circle class="gx-dot" cx="${x(a)}" cy="${y(v)}" r="4" style="fill:${corDe(c)}" data-tip="${escapeHtml(tip)}"/><circle class="gx-hit" cx="${x(a)}" cy="${y(v)}" r="10" data-tip="${escapeHtml(tip)}"/>`;
    }
  }
  return `${legenda(sel.map((c) => [corDe(c), c.nome]))}
    <svg class="gx-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pontos por ano de atividade">${g}</svg>`;
}

// ---------------------------------------------------------------------------
// interação: escolha dos candidatos e dica ao passar o mouse
// ---------------------------------------------------------------------------
export function bindGraficos(o, st, rerender) {
  o.querySelectorAll("[data-gx-cand]").forEach((b) =>
    b.addEventListener("click", () => {
      const id = b.dataset.gxCand;
      st.grafSel ||= {};
      if (st.grafSel[id]) {
        if (Object.keys(st.grafSel).length === 1) return; // ao menos um
        delete st.grafSel[id];
      } else {
        const usados = new Set(Object.values(st.grafSel));
        const livre = [1, 2, 3].find((k) => !usados.has(k));
        if (!livre) return;
        st.grafSel[id] = livre; // os outros mantêm a cor
      }
      rerender();
    })
  );
  const wrap = o.querySelector(".gx-wrap");
  const tip = o.querySelector(".gx-tip");
  if (!wrap || !tip) return;
  wrap.addEventListener("mousemove", (e) => {
    const alvo = e.target.closest?.("[data-tip]");
    if (!alvo) {
      tip.hidden = true;
      return;
    }
    tip.textContent = alvo.getAttribute("data-tip");
    tip.hidden = false;
    const r = wrap.getBoundingClientRect();
    const tx = Math.min(e.clientX - r.left + 14, r.width - tip.offsetWidth - 6);
    tip.style.left = `${Math.max(4, tx)}px`;
    tip.style.top = `${e.clientY - r.top + 14}px`;
  });
  wrap.addEventListener("mouseleave", () => (tip.hidden = true));
}
