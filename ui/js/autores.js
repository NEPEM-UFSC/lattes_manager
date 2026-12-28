// Autores de uma referência nos formatos BibTeX/RIS, ABNT e Vancouver.

const PARTICULAS = new Set(["da", "das", "de", "do", "dos", "e", "di", "du", "del", "van", "von", "der", "le"]);
const SUFIXO = /^(Filho|Júnior|Junior|Neto|Sobrinho|Jr\.?)$/i;

const limpo = (s) => String(s || "").trim().replace(/\s+/g, " ");
const maiuscula = (s) => s.toLocaleUpperCase("pt-BR");
// "E" maiúsculo sozinho é inicial, não conjunção
const particula = (p) => p !== "E" && PARTICULAS.has(p.toLowerCase());

/** "VIEIRA" vira "Vieira". Só mexe em nome todo em maiúsculas; iniciais ("B. M.", "BM") ficam. */
function semCaixaAlta(s) {
  if (s !== maiuscula(s)) return s;
  return s
    .split(" ")
    .map((p) => (particula(p) ? p.toLowerCase() : p.toLocaleLowerCase("pt-BR").replace(/(^|[-'’])(\p{L})/gu, (_, a, l) => a + maiuscula(l))))
    .join(" ");
}

const soIniciais = (s) => s.split(" ").every((p) => p.includes(".") || (p.length <= 2 && !particula(p)));

/** "SILVA, J. G." ou "Junior Gonçalves da Silva" → { sobrenome, nome } */
function separar(raw) {
  // o Lattes guarda várias formas de citação separadas por ";": vale a primeira
  const s = limpo(String(raw || "").split(";")[0]);
  if (s.includes(",")) {
    const [sobrenome, ...resto] = s.split(",");
    const nome = limpo(resto.join(","));
    return { sobrenome: semCaixaAlta(sobrenome.trim()), nome: soIniciais(nome) ? nome : semCaixaAlta(nome) };
  }
  if (!s.includes(" ")) return { sobrenome: s, nome: "" }; // sigla de instituição ou nome único
  const partes = semCaixaAlta(s).split(" ").filter(Boolean);
  let sobrenome = partes.pop() || "";
  if (SUFIXO.test(sobrenome) && partes.length > 1) sobrenome = `${partes.pop()} ${sobrenome}`;
  return { sobrenome, nome: partes.join(" ") };
}

/** Autores do registro na ordem da publicação; sem lista, o autor padrão. */
export function autoresDoRegistro(rec, padrao = "") {
  let v = rec?.autores;
  if (typeof v === "string" && v.trim().startsWith("[")) {
    try {
      v = JSON.parse(v);
    } catch {
      // texto comum
    }
  }
  if (!Array.isArray(v)) v = String(v || "").split(/[;\n]/);
  const lista = v.map((a) => (typeof a === "string" ? a : a?.citacao || a?.nome || "")).filter((a) => limpo(a));
  return (lista.length ? lista : [limpo(padrao) || "Autor"]).map(separar);
}

const virgula = ({ sobrenome, nome }) => (nome ? `${sobrenome}, ${nome}` : sobrenome);

export const autoresBib = (lista) => lista.map(virgula);

export const autoresAbnt = (lista) => lista.map((a) => virgula({ sobrenome: maiuscula(a.sobrenome), nome: a.nome })).join("; ");

export const autoresVancouver = (lista) =>
  lista
    .map(({ sobrenome, nome }) => {
      const iniciais = nome.split(/[\s.-]+/).filter((p) => p && !particula(p)).map((p) => (p.length <= 2 && p === maiuscula(p) ? p : maiuscula(p[0]))).join("");
      return `${sobrenome} ${iniciais}`.trim();
    })
    .join(", ");
