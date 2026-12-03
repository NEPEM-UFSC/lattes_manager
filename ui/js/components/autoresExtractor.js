// Produções: extrai os autores dos comprovantes selecionados (Crossref pelo DOI, certificado ou
// texto da 1ª página) e mostra para revisão antes de gravar.

import { api } from "../api.js";
import { autoresLista, autoresTexto, escapeHtml, showToast } from "../utils.js";

const FONTE = {
  crossref: ["Crossref", "Pelo DOI, na Crossref"],
  certificado: ["certificado", "Lido do texto do certificado"],
  pdf: ["PDF", "Lido das linhas abaixo do título, na 1ª página do PDF"],
};

/**
 * @param {{ records: object[], onSaved?: () => void }} opts
 */
export function abrirExtratorAutores({ records, onSaved }) {
  const st = {
    online: true,
    rodando: false,
    parar: false,
    feito: 0,
    res: new Map(), // id → { autores: string, fonte, aviso, marcado }
  };
  const root = document.createElement("div");
  root.className = "ax-root";
  document.body.appendChild(root);

  const fechar = () => {
    st.parar = true;
    document.removeEventListener("keydown", onKey);
    root.remove();
  };
  const onKey = (e) => {
    if (e.key === "Escape" && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || "")) fechar();
  };
  document.addEventListener("keydown", onKey);

  const marcados = () => records.filter((r) => st.res.get(r.id)?.marcado && st.res.get(r.id)?.autores.trim());

  const linha = (r) => {
    const x = st.res.get(r.id);
    const atuais = autoresLista(r.autores);
    let estado = `<span class="muted">aguardando…</span>`;
    if (x?.lendo) estado = `<span class="muted"><span class="spinner sm"></span> lendo…</span>`;
    else if (x && !x.autores && x.aviso) estado = `<span class="bc-err">${escapeHtml(x.aviso)}</span>`;
    const f = x?.fonte && FONTE[x.fonte];
    return `<tr data-id="${r.id}" class="${x?.marcado ? "on" : ""}">
      <td><input type="checkbox" data-ax-sel="${r.id}" ${x?.marcado ? "checked" : ""} ${x?.autores ? "" : "disabled"} aria-label="Gravar os autores deste registro"/></td>
      <td class="ax-tit"><div>${escapeHtml(r.titulo || `Registro #${r.id}`)}</div><small class="muted">${escapeHtml([r.ano, r.tipo].filter(Boolean).join(" · "))}</small>
        ${atuais.length ? `<small class="ax-atual" title="${escapeHtml(atuais.join("; "))}">Atuais (${atuais.length}): ${escapeHtml(atuais.slice(0, 4).join("; "))}${atuais.length > 4 ? "…" : ""}</small>` : `<small class="ax-atual vazio">Sem autores cadastrados</small>`}</td>
      <td class="ax-res">${x?.autores ? `<textarea class="form-textarea" rows="2" data-ax-txt="${r.id}">${escapeHtml(x.autores)}</textarea>` : estado}
        ${f ? `<small class="ax-fonte" title="${escapeHtml(f[1])}">${escapeHtml(f[0])} · ${autoresLista(x.autores).length} autor(es)</small>` : ""}</td>
    </tr>`;
  };

  const desenhar = () => {
    const n = records.length;
    const achados = records.filter((r) => st.res.get(r.id)?.autores).length;
    const sel = marcados().length;
    root.innerHTML = `<div class="ax-bg" data-ax-fechar></div>
    <section class="ax" role="dialog" aria-label="Extrair autores">
      <header class="ax-head"><b>👥 Extrair autores dos comprovantes</b><span class="muted">${n} produção(ões)</span>
        <button type="button" class="btn-close-modal" data-ax-fechar aria-label="Fechar">&times;</button></header>
      <div class="ax-tools">
        <label class="rb-switch"><input type="checkbox" data-ax-online ${st.online ? "checked" : ""} ${st.rodando ? "disabled" : ""}/><i></i><span>Consultar a Crossref quando houver DOI (mais confiável)</span></label>
        <span class="rb-lb-spacer"></span>
        ${st.rodando
          ? `<span class="muted">${st.feito}/${n}</span><button type="button" class="btn btn-secondary btn-sm" data-ax-parar>Parar</button>`
          : `<button type="button" class="btn btn-secondary btn-sm" data-ax-ler>${st.feito ? "↻ Ler de novo" : "Ler comprovantes"}</button>`}
      </div>
      ${st.rodando ? `<div class="rb-bar ax-bar"><div class="rb-bar-fill" style="width:${Math.round((st.feito / Math.max(1, n)) * 100)}%"></div></div>` : ""}
      <div class="ax-body"><table class="data-table ax-table">
        <thead><tr><th><input type="checkbox" data-ax-todos aria-label="Marcar todos" ${sel && sel === achados ? "checked" : ""}/></th><th>Produção</th><th>Autores encontrados <small class="muted">(edite se precisar; separe com ;)</small></th></tr></thead>
        <tbody>${records.map(linha).join("")}</tbody>
      </table></div>
      <footer class="ax-foot">
        <small class="muted">${st.feito ? `${achados} de ${n} com autores encontrados. Já vêm marcados os que não tinham autores; os que já tinham ficam desmarcados.` : "Os autores são lidos do PDF anexado a cada produção (ou da Crossref, pelo DOI)."}</small>
        <span class="rb-lb-spacer"></span>
        <button type="button" class="btn btn-secondary" data-ax-fechar>Cancelar</button>
        <button type="button" class="btn btn-primary" data-ax-gravar ${sel && !st.rodando ? "" : "disabled"}>Gravar autores (${sel})</button>
      </footer>
    </section>`;
    ligar();
  };

  const pintarLinha = (r) => {
    const tr = root.querySelector(`tr[data-id="${r.id}"]`);
    if (!tr) return;
    const tmp = document.createElement("tbody");
    tmp.innerHTML = linha(r);
    tr.replaceWith(tmp.firstElementChild);
    ligarLinha(r.id);
    const prog = root.querySelector(".ax-bar .rb-bar-fill");
    if (prog) prog.style.width = `${Math.round((st.feito / Math.max(1, records.length)) * 100)}%`;
  };

  const ler = async () => {
    st.rodando = true;
    st.parar = false;
    st.feito = 0;
    st.res.clear();
    desenhar();
    for (const r of records) {
      if (st.parar) break;
      st.res.set(r.id, { lendo: true });
      pintarLinha(r);
      try {
        const [x] = (await api.extrairAutores([r.id], st.online)) || [];
        const txt = (x?.autores || []).join("; ");
        // já marcado se o registro não tinha autores (ou tinha uma lista diferente e vazia)
        const tinha = autoresLista(r.autores).length > 0;
        st.res.set(r.id, { autores: txt, fonte: x?.fonte || "", aviso: x?.aviso || null, marcado: Boolean(txt) && !tinha });
      } catch (e) {
        st.res.set(r.id, { autores: "", fonte: "", aviso: String(e), marcado: false });
      }
      st.feito++;
      if (!root.isConnected) return;
      pintarLinha(r);
    }
    st.rodando = false;
    if (root.isConnected) desenhar();
  };

  const ligarLinha = (id) => {
    const cb = root.querySelector(`[data-ax-sel="${id}"]`);
    cb?.addEventListener("change", () => {
      st.res.get(id).marcado = cb.checked;
      cb.closest("tr").classList.toggle("on", cb.checked);
      atualizarRodape();
    });
    const ta = root.querySelector(`[data-ax-txt="${id}"]`);
    ta?.addEventListener("input", () => {
      st.res.get(id).autores = ta.value;
    });
  };

  const atualizarRodape = () => {
    const b = root.querySelector("[data-ax-gravar]");
    const n = marcados().length;
    if (b) {
      b.textContent = `Gravar autores (${n})`;
      b.disabled = !n || st.rodando;
    }
  };

  const ligar = () => {
    root.querySelectorAll("[data-ax-fechar]").forEach((b) => b.addEventListener("click", fechar));
    root.querySelector("[data-ax-online]")?.addEventListener("change", (e) => (st.online = e.target.checked));
    root.querySelector("[data-ax-ler]")?.addEventListener("click", ler);
    root.querySelector("[data-ax-parar]")?.addEventListener("click", () => (st.parar = true));
    root.querySelector("[data-ax-todos]")?.addEventListener("change", (e) => {
      for (const r of records) {
        const x = st.res.get(r.id);
        if (x?.autores) x.marcado = e.target.checked;
      }
      desenhar();
    });
    for (const r of records) ligarLinha(r.id);
    root.querySelector("[data-ax-gravar]")?.addEventListener("click", async (e) => {
      const alvo = marcados();
      if (!alvo.length) return;
      e.target.disabled = true;
      let ok = 0;
      const erros = [];
      for (const r of alvo) {
        const txt = autoresTexto(st.res.get(r.id).autores);
        try {
          await api.updateRecord("producoes", r.id, { autores: txt });
          ok++;
        } catch (err) {
          erros.push(`#${r.id}: ${err}`);
        }
      }
      if (erros.length) showToast(`${ok} gravado(s). Erros:\n${erros.join("\n")}`, "error", 8000);
      else showToast(`Autores gravados em ${ok} produção(ões).`, "success");
      fechar();
      await onSaved?.();
    });
  };

  desenhar();
  ler();
}
