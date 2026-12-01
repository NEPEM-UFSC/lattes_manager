// Designs do PDF de comprovantes. Cada tema define cores, fontes, cantos e o estilo da capa,
// da abertura das seções, dos cabeçalhos de página, do sumário e do rodapé (ver buildReport.js).
//
// Fontes: nomes lógicos lidos pelo backend (read_system_font): Segoe UI, Georgia, Palatino e
// Arial no Windows, com equivalentes no macOS e no Linux. Sem elas, cai na fonte padrão do PDF
// indicada em `std` (Helvetica ou Times).

const ROMAN = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
  [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];
export function roman(n) {
  let out = "";
  for (const [v, s] of ROMAN) while (n >= v) { out += s; n -= v; }
  return out;
}
const pad2 = (n) => String(n).padStart(2, "0");
const cycle = (list) => (i) => list[i % list.length];

const SANS = { reg: "sans-regular", semi: "sans-semibold", bold: "sans-bold", std: "Helvetica" };

export const REPORT_THEMES = [
  {
    id: "moderno",
    name: "Moderno",
    desc: "Degradê vibrante, cartões arredondados e ícones das categorias",
    swatch: ["#4f46e5", "#06b6d4", "#7c3aed"],
    colors: {},
    fonts: SANS,
    round: 1,
    flat: false,
    emoji: true,
    cover: "moderno",
    section: "band",
    header: "moderno",
    toc: "chip",
    footer: "default",
    num: pad2,
    sectionColor: null, // cores de cada categoria
  },
  {
    id: "clean",
    name: "Clean",
    desc: "Muito branco, tipografia leve e um único tom de destaque",
    swatch: ["#0f766e", "#e2e8f0", "#0f172a"],
    colors: { indigo: "#0f766e", violet: "#115e59", cyan: "#14b8a6", line: "#e5e7eb", soft: "#f6f7f8" },
    fonts: { ...SANS, light: "sans-light" },
    round: 0.35,
    flat: true,
    emoji: false,
    cover: "clean",
    section: "rule",
    header: "clean",
    toc: "plain",
    footer: "minimal",
    num: pad2,
    sectionColor: () => "#0f766e",
  },
  {
    id: "academico",
    name: "Acadêmico",
    desc: "Serifa clássica, capa de tese, filetes duplos e numeração romana",
    swatch: ["#1e3a5f", "#7f1d1d", "#f5f1e8"],
    colors: { ink: "#1c1917", text: "#292524", muted: "#57534e", faint: "#a8a29e", line: "#d6d3d1", soft: "#f5f1e8", indigo: "#1e3a5f", violet: "#7f1d1d", cyan: "#1e3a5f" },
    fonts: { reg: "book-regular", semi: "book-bold", bold: "book-bold", italic: "book-italic", std: "Times" },
    round: 0,
    flat: true,
    emoji: false,
    cover: "academico",
    section: "academico",
    header: "academico",
    toc: "roman",
    footer: "centered",
    num: roman,
    sectionColor: cycle(["#1e3a5f", "#7f1d1d", "#14532d", "#78350f", "#312e81", "#701a75"]),
  },
  {
    id: "executivo",
    name: "Executivo",
    desc: "Capa azul-marinho com dourado, faixas escuras e ar de relatório anual",
    swatch: ["#0b1730", "#c9a227", "#f8fafc"],
    colors: { indigo: "#0b1730", violet: "#1d3461", cyan: "#c9a227", gold: "#c9a227", navy: "#0b1730" },
    fonts: { reg: "sans-regular", semi: "sans-semibold", bold: "sans-bold", display: "serif-bold", italic: "serif-italic", std: "Helvetica" },
    round: 0.25,
    flat: true,
    emoji: false,
    cover: "executivo",
    section: "sidebar",
    header: "executivo",
    toc: "chip",
    footer: "default",
    coverDark: true,
    num: pad2,
    sectionColor: cycle(["#1d3461", "#7c5e10", "#0f5257", "#5b2333", "#3b3f7a", "#4a5a23"]),
  },
  {
    id: "editorial",
    name: "Editorial",
    desc: "Tipografia enorme, preto e coral, foto em preto e branco: cara de revista",
    swatch: ["#111111", "#ff5a36", "#ffffff"],
    colors: { ink: "#111111", text: "#262626", muted: "#525252", faint: "#a3a3a3", line: "#e5e5e5", soft: "#f5f5f5", indigo: "#ff5a36", violet: "#111111", cyan: "#ff5a36", coral: "#ff5a36" },
    fonts: { reg: "sans-regular", semi: "sans-semibold", bold: "sans-bold", display: "sans-black", italic: "serif-italic", std: "Helvetica" },
    round: 0,
    flat: true,
    emoji: false,
    grayPhoto: true,
    cover: "editorial",
    section: "editorial",
    header: "editorial",
    toc: "plain",
    footer: "minimal",
    num: pad2,
    sectionColor: cycle(["#ff5a36", "#111111", "#2563eb", "#0d9488", "#d97706", "#7c3aed"]),
  },
  {
    id: "oficio",
    name: "Ofício",
    desc: "Preto e branco, tabelas com bordas e ar de documento oficial (econômico para imprimir)",
    swatch: ["#111827", "#9ca3af", "#ffffff"],
    colors: { ink: "#111111", text: "#1f2937", muted: "#4b5563", faint: "#6b7280", line: "#9ca3af", soft: "#f3f4f6", indigo: "#111111", violet: "#374151", cyan: "#111111", warn: "#111111", warnBg: "#e5e7eb" },
    fonts: { reg: "arial-regular", semi: "arial-bold", bold: "arial-bold", std: "Helvetica" },
    round: 0,
    flat: true,
    emoji: false,
    grayPhoto: true,
    cover: "oficio",
    section: "box",
    header: "oficio",
    toc: "plain",
    footer: "default",
    num: (n) => String(n),
    sectionColor: () => "#111111",
  },
];

export const DEFAULT_THEME = "moderno";

export function getTheme(id) {
  return REPORT_THEMES.find((t) => t.id === id) || REPORT_THEMES[0];
}
