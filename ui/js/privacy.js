// Dados sensíveis (CPF, RG, nascimento, telefone, endereço...) ficam ocultos por padrão, para
// apresentações e lives. O estado vale para o app inteiro e NÃO é lembrado: a cada abertura,
// volta a ficar oculto.
//
// Como ocultar: marque o elemento com a classe "sens" (texto ou campo de formulário). Enquanto
// <body> não tiver a classe "sens-revealed", o CSS troca os caracteres por bolinhas.

const listeners = new Set();

export function isRevealed() {
  return document.body.classList.contains("sens-revealed");
}

export function setRevealed(on) {
  document.body.classList.toggle("sens-revealed", Boolean(on));
  for (const fn of listeners) fn(isRevealed());
}

export function toggleRevealed() {
  setRevealed(!isRevealed());
}

/** Avisa quando o estado muda (para atualizar rótulos de botões). Devolve a função de remover. */
export function onPrivacyChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Botão padrão de mostrar/ocultar (HTML); ligue com bindPrivacyButtons(container). */
export function privacyButtonHtml(extraClass = "") {
  const on = isRevealed();
  return `<button type="button" class="btn btn-secondary btn-sm sens-toggle ${extraClass}" data-sens-toggle aria-pressed="${on}" title="Mostrar ou ocultar dados sensíveis (CPF, RG, nascimento, telefone, endereço). Ficam ocultos a cada abertura do app.">${on ? "🙈 Ocultar dados sensíveis" : "👁 Mostrar dados sensíveis"}</button>`;
}

export function bindPrivacyButtons(root) {
  root.querySelectorAll("[data-sens-toggle]").forEach((b) => {
    b.addEventListener("click", () => toggleRevealed());
  });
}

// atualiza todos os botões da tela quando o estado muda
onPrivacyChange((on) => {
  document.querySelectorAll("[data-sens-toggle]").forEach((b) => {
    b.setAttribute("aria-pressed", String(on));
    b.textContent = on ? "🙈 Ocultar dados sensíveis" : "👁 Mostrar dados sensíveis";
  });
});

const CPF = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const TELEFONE = /(?:\+?55\s?)?\(?\b\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/g;
const RG = /\b(?:RG|R\.G\.|identidade)\s*(?:n[º°o.]*\s*)?[:\s]*[\dXx.\-/]{5,}/gi;
const NASCIMENTO = /\b(?:nascid[oa]|nascimento|data de nasc\.?)\s*(?:em|:)?\s*\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/gi;

/**
 * HTML de um texto livre com os trechos sensíveis (CPF, telefone, RG, data de nascimento)
 * envoltos em <span class="sens">. `escape` é a função de escapar HTML.
 */
export function maskSensitiveHtml(text, escape) {
  const s = String(text ?? "");
  const marks = [];
  for (const re of [CPF, RG, NASCIMENTO, TELEFONE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s))) {
      const a = m.index;
      const b = a + m[0].length;
      if (!marks.some(([x, y]) => a < y && b > x)) marks.push([a, b]);
    }
  }
  if (!marks.length) return escape(s);
  marks.sort((x, y) => x[0] - y[0]);
  let out = "";
  let pos = 0;
  for (const [a, b] of marks) {
    out += escape(s.slice(pos, a)) + `<span class="sens">${escape(s.slice(a, b))}</span>`;
    pos = b;
  }
  return out + escape(s.slice(pos));
}
