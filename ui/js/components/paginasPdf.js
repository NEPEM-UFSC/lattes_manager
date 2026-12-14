// ✂️ Usar só algumas páginas de um PDF como comprovante (ex.: primeira e última do artigo).

import { api } from "../api.js";
import { escapeHtml } from "../utils.js";

const MAX_MINIATURAS = 12;

/** "1, 3-5" → [1, 3, 4, 5]; lança uma mensagem se algo não for página do documento. */
export function lerPaginas(texto, total) {
  const out = new Set();
  for (const parte of String(texto).split(/[,;\s]+(?![-–])/).map((s) => s.trim()).filter(Boolean)) {
    const m = parte.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!m) throw new Error(`Não entendi “${parte}”. Use números separados por vírgula, como 1, 15 ou 1, 3-5.`);
    const de = Number(m[1]);
    const ate = Number(m[2] ?? m[1]);
    if (de < 1 || ate < de || ate > total) throw new Error(`“${parte}” não vale: o PDF tem ${total} página(s).`);
    for (let p = de; p <= ate; p++) out.add(p);
  }
  if (!out.size) throw new Error("Escolha ao menos uma página.");
  return [...out].sort((a, b) => a - b);
}

/**
 * Abre o seletor de páginas dentro de `box`. `path` é o caminho absoluto do PDF.
 * `onUsar({ path, paginas, manterNome })` recebe o PDF novo, gravado numa pasta temporária,
 * e `manterNome`: true se o arquivo deve continuar com o nome do original.
 */
export async function escolherPaginas(box, path, { onUsar, onCancelar, manterNome = false }) {
  box.innerHTML = `<div class="pgx"><span class="pgx-info">Abrindo o PDF…</span></div>`;
  let pdf = null;
  const fechar = () => {
    pdf?.close?.();
    pdf = null;
    box.innerHTML = "";
  };
  try {
    const { openPdf } = await import("../pdf/pdfRender.js");
    pdf = await openPdf(await api.readPdfFile(path), { maxSide: 260 });
  } catch (e) {
    console.warn("Falha ao abrir o PDF:", e);
    box.innerHTML = `<div class="pgx"><span class="pgx-erro">Não foi possível abrir este PDF. Ele pode estar protegido por senha ou danificado.</span></div>`;
    return;
  }
  // o formulário pode ter sido fechado ou redesenhado enquanto o PDF abria
  if (!box.isConnected) return fechar();
  const total = pdf.pages;
  if (total < 2) {
    box.innerHTML = `<div class="pgx"><span class="pgx-info">Este PDF tem só uma página: já é o comprovante.</span></div>`;
    pdf.close();
    return;
  }

  box.innerHTML = `
    <div class="pgx">
      <div class="pgx-linha">
        <label>Páginas (de 1 a ${total}) <input type="text" class="form-input pgx-in" value="1, ${total}" autocomplete="off" /></label>
        <button type="button" class="btn btn-secondary btn-xs" data-pg="1, ${total}">Primeira e última</button>
        <button type="button" class="btn btn-secondary btn-xs" data-pg="1">Só a primeira</button>
      </div>
      <div class="pgx-minis"></div>
      <span class="pgx-erro" role="alert"></span>
      <label class="pgx-nome" title="Desmarcado, o comprovante recebe um nome novo, conforme Configurações › Pasta de dados. Se o original estiver na mesma pasta, só o número inicial (001_) muda."><input type="checkbox" class="pgx-manter" ${manterNome ? "checked" : ""} /> Manter o nome do arquivo original</label>
      <div class="pgx-linha">
        <span class="pgx-info">O arquivo original não é alterado.</span>
        <button type="button" class="btn btn-secondary btn-sm" data-pgx="cancelar">Cancelar</button>
        <button type="button" class="btn btn-primary btn-sm" data-pgx="usar"></button>
      </div>
    </div>`;
  const inp = box.querySelector(".pgx-in");
  const minis = box.querySelector(".pgx-minis");
  const erro = box.querySelector(".pgx-erro");
  const usar = box.querySelector('[data-pgx="usar"]');
  const cache = new Map();
  let vez = 0;

  const miniatura = async (n) => {
    if (!cache.has(n)) {
      const png = await pdf.render(n);
      let bin = "";
      for (let i = 0; i < png.length; i += 8192) bin += String.fromCharCode(...png.subarray(i, i + 8192));
      cache.set(n, `data:image/png;base64,${btoa(bin)}`);
    }
    return cache.get(n);
  };

  const atualizar = async () => {
    const minha = ++vez;
    let paginas;
    try {
      paginas = lerPaginas(inp.value, total);
    } catch (e) {
      erro.textContent = e.message;
      minis.innerHTML = "";
      usar.disabled = true;
      usar.textContent = "Usar estas páginas";
      return;
    }
    erro.textContent = "";
    usar.disabled = false;
    usar.textContent = paginas.length === 1 ? "Usar esta página" : `Usar estas ${paginas.length} páginas`;
    const mostra = paginas.slice(0, MAX_MINIATURAS);
    minis.innerHTML =
      mostra.map((n) => `<figure><div data-mini="${n}"></div><figcaption>${n}</figcaption></figure>`).join("") +
      (paginas.length > mostra.length ? `<span class="pgx-info">+ ${paginas.length - mostra.length}</span>` : "");
    for (const n of mostra) {
      const src = await miniatura(n).catch(() => null);
      if (minha !== vez || !pdf) return;
      const el = minis.querySelector(`[data-mini="${n}"]`);
      if (el && src) el.innerHTML = `<img src="${src}" alt="Página ${n}" />`;
    }
  };

  let espera;
  inp.addEventListener("input", () => {
    clearTimeout(espera);
    espera = setTimeout(atualizar, 250);
  });
  box.querySelectorAll("[data-pg]").forEach((b) =>
    b.addEventListener("click", () => {
      inp.value = b.dataset.pg;
      atualizar();
    })
  );
  const confirmar = async () => {
    clearTimeout(espera);
    let paginas;
    try {
      paginas = lerPaginas(inp.value, total);
    } catch {
      return atualizar();
    }
    usar.disabled = true;
    usar.textContent = "Gerando…";
    try {
      const novo = await api.extrairPaginasPdf(path, paginas);
      const manter = box.querySelector(".pgx-manter").checked;
      fechar();
      onUsar({ path: novo, paginas, manterNome: manter });
    } catch (e) {
      await atualizar();
      erro.innerHTML = escapeHtml(String(e));
    }
  };
  usar.addEventListener("click", confirmar);
  inp.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault(); // não salva o registro
    confirmar();
  });
  box.querySelector('[data-pgx="cancelar"]').addEventListener("click", () => {
    fechar();
    onCancelar?.();
  });
  inp.focus();
  atualizar();
}
