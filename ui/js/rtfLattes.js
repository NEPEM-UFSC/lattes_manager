// Leitura do currículo exportado pela Plataforma Lattes em RTF ("Gerar RTF" ou regravado pelo
// Word) e conversão nas seções/itens do gerador de PDF (buildReport, modo currículo).
//
// O leitor não depende de uma lista fixa de seções: os níveis de título são deduzidos do próprio
// documento (parágrafos em negrito com fonte maior que a do texto comum), e cada item é
// reconhecido pelo formato da linha (numerado "1. ...", com período em negrito "2017 - 2019 →",
// rótulo e valor "Nome → ..."). Assim funciona com currículos de qualquer área e com as seções
// que cada um tiver.

// ---------------------------------------------------------------------------
// 1. RTF → parágrafos com trechos (negrito, itálico, tamanho)
// ---------------------------------------------------------------------------

/** Destinos que não são texto do documento. */
const PULAR = new Set([
  "fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "headerl", "headerr", "headerf",
  "footer", "footerl", "footerr", "footerf", "listtable", "listoverridetable", "rsidtbl", "generator",
  "latentstyles", "themedata", "colorschememapping", "datastore", "xmlnstbl", "mmathPr", "fldinst",
  "pgdsctbl", "revtbl", "filetbl", "nonshppict", "shppict", "shp", "sp", "sv", "picprop", "blipuid",
  "wgrffmtfilter", "defchp", "defpap", "pnseclvl", "pntext", "pntxta", "pntxtb", "ftnsep", "ftnsepc",
  "aftnsep", "aftnsepc", "footnote", "annotation", "atnid", "atnauthor", "bkmkstart", "bkmkend", "xe", "tc",
]);

const cp1252 = new TextDecoder("windows-1252");
const byteChar = (n) => cp1252.decode(new Uint8Array([n]));

/**
 * @param {Uint8Array|ArrayBuffer|string} entrada
 * @returns {{ texto: string, runs: {t:string,b:boolean,i:boolean,fs:number}[], li: number, fi: number }[]}
 */
export function lerRtf(entrada) {
  const src =
    typeof entrada === "string" ? entrada : cp1252.decode(entrada instanceof Uint8Array ? entrada : new Uint8Array(entrada));
  // quebras de linha do arquivo: no RTF do Lattes separam palavras; no regravado pelo Word
  // (que quebra as linhas a cada ~255 caracteres, até no meio das palavras) não são nada
  const quebraEspaco = !/\\rsid|\\generator|\\stshf/.test(src.slice(0, 20000));
  const pars = [];
  let runs = [];
  let li = 0, fi = 0;
  // estado de caracteres por grupo
  let st = { b: false, i: false, fs: 24, skip: false, uc: 1 };
  const pilha = [];
  let pularUnicode = 0;
  const add = (t) => {
    if (st.skip || !t) return;
    const ult = runs[runs.length - 1];
    if (ult && ult.b === st.b && ult.i === st.i && ult.fs === st.fs) ult.t += t;
    else runs.push({ t, b: st.b, i: st.i, fs: st.fs });
  };
  const fechaPar = () => {
    if (st.skip) return;
    pars.push({ runs, li, fi });
    runs = [];
  };
  let i = 0;
  const n = src.length;
  let inicioGrupo = false; // a próxima palavra de controle é a primeira do grupo
  while (i < n) {
    const c = src[i];
    if (c === "{") {
      pilha.push(st);
      st = { ...st };
      inicioGrupo = true;
      i++;
      continue;
    }
    if (c === "}") {
      st = pilha.pop() || st;
      inicioGrupo = false;
      i++;
      continue;
    }
    if (c === "\\") {
      const d = src[i + 1];
      // símbolos
      if (d === "\\" || d === "{" || d === "}") {
        add(d);
        i += 2;
        inicioGrupo = false;
        continue;
      }
      if (d === "'") {
        const h = parseInt(src.substr(i + 2, 2), 16);
        if (pularUnicode > 0) pularUnicode--;
        else if (Number.isFinite(h)) add(byteChar(h));
        i += 4;
        inicioGrupo = false;
        continue;
      }
      if (d === "*") {
        // destino opcional: ignora o grupo inteiro
        if (inicioGrupo) st.skip = true;
        i += 2;
        continue;
      }
      if (d === "~") { add(" "); i += 2; continue; }
      if (d === "-" || d === "_") { if (d === "_") add("-"); i += 2; continue; }
      if (d === "\n" || d === "\r") { fechaPar(); i += 2; continue; }
      // palavra de controle
      const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(src.slice(i + 1, i + 40));
      if (!m) { i += 2; continue; }
      const w = m[1];
      const num = m[2] != null ? Number(m[2]) : null;
      i += 1 + m[0].length;
      if (inicioGrupo && PULAR.has(w)) st.skip = true;
      inicioGrupo = false;
      switch (w) {
        case "par":
        case "sect":
        case "row":
          fechaPar();
          break;
        case "line":
          add(" ");
          break;
        case "tab":
        case "cell":
          add("\t");
          break;
        case "pard":
          if (runs.some((r) => /\S/.test(r.t))) fechaPar();
          li = 0;
          fi = 0;
          break;
        case "plain":
          st.b = false;
          st.i = false;
          st.fs = 24;
          break;
        case "b":
          st.b = num !== 0;
          break;
        case "i":
          st.i = num !== 0;
          break;
        case "fs":
          st.fs = num ?? 24;
          break;
        case "li":
          li = num ?? 0;
          break;
        case "fi":
          fi = num ?? 0;
          break;
        case "uc":
          st.uc = num ?? 1;
          break;
        case "u": {
          const cp = num < 0 ? num + 65536 : num;
          add(String.fromCharCode(cp));
          pularUnicode = st.uc;
          break;
        }
        case "emdash": add("—"); break;
        case "endash": add("–"); break;
        case "bullet": add("•"); break;
        case "lquote": add("‘"); break;
        case "rquote": add("’"); break;
        case "ldblquote": add("“"); break;
        case "rdblquote": add("”"); break;
        default:
          break;
      }
      continue;
    }
    // quebras de linha do arquivo não são texto, mas podem separar palavras
    if (c === "\r" || c === "\n") {
      if (quebraEspaco) add(" ");
      i++;
      continue;
    }
    if (pularUnicode > 0) {
      pularUnicode--;
      i++;
      continue;
    }
    // trecho de texto até o próximo caractere especial
    let j = i;
    while (j < n && !"{}\\\r\n".includes(src[j])) j++;
    add(src.slice(i, j));
    inicioGrupo = false;
    i = j;
  }
  if (runs.length) fechaPar();
  return pars.map((p) => {
    p.runs = p.runs.map((r) => ({ ...r, t: limparHtml(r.t) })).filter((r) => r.t);
    p.texto = p.runs.map((r) => r.t).join("");
    return p;
  });
}

/** O Lattes deixa pedaços de HTML no RTF (<img>, <a>, &nbsp;, &#146;...). */
function limparHtml(t) {
  return t
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<script[^>]*>/gi, "")
    .replace(/<\/?(?:a|img|i|b|u|br|span|font|sup|sub|em|strong)\b[^>]*>/gi, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => (Number(d) < 256 ? byteChar(Number(d)) : String.fromCharCode(Number(d))));
}

// ---------------------------------------------------------------------------
// 2. Parágrafos → estrutura do currículo
// ---------------------------------------------------------------------------

const limpo = (s) => String(s || "").replace(/[  ]+/g, " ").replace(/\s*\t\s*/g, "\t").trim();
const semTabs = (s) => limpo(s).replace(/\t+/g, " ").replace(/\s+/g, " ").trim();
const ehSeparador = (t) => /^[_\-–—=.\s]{6,}$/.test(t) || /^_{4,}/.test(t.trim());
const ehPeriodo = (s) => /^(\d{1,2}\/)?(19|20)\d{2}(\s*[-–]\s*((\d{1,2}\/)?(19|20)\d{2}|Atual|atual|o momento))?\s*$/.test(s.trim());
const anoFinal = (s) => {
  const m = String(s).match(/(19|20)\d{2}/g);
  return m ? Number(m[m.length - 1]) : null;
};
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Parágrafo todo (ou quase) em negrito: fração de letras em negrito. */
function fracNegrito(p) {
  let tot = 0, neg = 0;
  for (const r of p.runs) {
    const n = (r.t.match(/[A-Za-zÀ-ÿ0-9]/g) || []).length;
    tot += n;
    if (r.b) neg += n;
  }
  return tot ? neg / tot : 0;
}

/** Tamanho de fonte predominante (o do texto comum). */
function tamanhoCorpo(pars) {
  const cont = new Map();
  for (const p of pars) for (const r of p.runs) cont.set(r.fs, (cont.get(r.fs) || 0) + r.t.length);
  return [...cont.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 20;
}

const fsDe = (p) => Math.max(...p.runs.filter((r) => /\S/.test(r.t)).map((r) => r.fs), 0);

/** Rótulo em negrito no começo do parágrafo, seguido de tabulação: [rótulo, resto]. */
function rotuloInicial(p) {
  let rot = "";
  let k = 0;
  // trechos só de espaço antes do negrito (quebras de linha do arquivo) não contam
  while (k < p.runs.length && !/\S/.test(p.runs[k].t)) k++;
  for (; k < p.runs.length; k++) {
    const r = p.runs[k];
    if (!r.b) break;
    rot += r.t;
  }
  const resto = p.runs.slice(k).map((r) => r.t).join("");
  const rl = limpo(rot);
  // "2017 - 2019 \tDoutorado" com o tab dentro ou logo depois do negrito
  if (rl.includes("\t")) {
    const [a, ...b] = rl.split("\t");
    return [a.trim(), limpo(b.join("\t") + resto)];
  }
  if (rl && /^\s*\t/.test(resto)) return [rl.trim(), limpo(resto)];
  return null;
}

/**
 * Em várias seções o Lattes destaca o título em negrito ("OLIVOTO, T. <b>Pacote R metan</b>, 2020",
 * "Jorge Gonzalez. <b>Diversidade genética...</b>. 2026. Tese..."): { antes, titulo, depois }.
 * O nome do próprio autor também vem em negrito, mas é curto e tem a forma "SOBRENOME, I.".
 */
function tituloNegrito(p) {
  let melhor = -1;
  p.runs.forEach((r, k) => {
    const t = semTabs(r.t);
    if (!r.b || t.length < 12) return;
    if (/^[A-ZÀ-Ý' -]+,\s*([A-ZÀ-Ý][A-ZÀ-Ýa-zà-ÿ]*\.?\s*)+;?$/.test(t)) return; // "OLIVOTO, TIAGO" / "OLIVOTO, T."
    if (melhor < 0 || t.length > semTabs(p.runs[melhor].t).length) melhor = k;
  });
  if (melhor < 0) return null;
  const junta = (rs) => semTabs(rs.map((r) => r.t).join(""));
  let antes = junta(p.runs.slice(0, melhor)).replace(/^\d{1,4}\.\s*/, "");
  let titulo = semTabs(p.runs[melhor].t);
  // nome do autor grudado no título, no mesmo negrito: "OLIVOTO, T.Pacote R metan"
  const grudado = /^((?:[A-ZÀ-Ý' -]+,\s*(?:[A-ZÀ-Ý][A-ZÀ-Ýa-zà-ÿ]*\.?\s*)+;\s*)*[A-ZÀ-Ý' -]+,\s*(?:[A-ZÀ-Ý]\.\s*)+)(?=[A-ZÀ-Ýa-zà-ÿ0-9])/.exec(titulo);
  if (grudado && titulo.length - grudado[1].length >= 8) {
    antes = semTabs(`${antes} ${grudado[1]}`);
    titulo = titulo.slice(grudado[1].length).trim();
  }
  return { antes: antes.replace(/[.,;\s]+$/, ""), titulo: titulo.replace(/[.,;\s]+$/, ""), depois: junta(p.runs.slice(melhor + 1)).replace(/^[.,;\s]+/, "").replace(/\.$/, "") };
}

/**
 * @returns {{ nome: string, rows: [string,string][], resumo: string, secoes: object[] }}
 *   secoes: [{ name, parent, items: [{ tipo, title, meta, ano, texto }] }]
 */
export function estruturarLattes(pars) {
  const corpo = tamanhoCorpo(pars);
  const ps = pars.map((p) => ({ ...p, texto: limpo(p.texto) }));
  // títulos: parágrafos curtos, todos em negrito, com fonte maior que a do texto
  const cand = ps.filter((p) => p.texto && !ehSeparador(p.texto) && fracNegrito(p) > 0.9 && fsDe(p) > corpo && semTabs(p.texto).length <= 120);
  const tamanhos = [...new Set(cand.map(fsDe))].sort((a, b) => b - a);
  // o maior tamanho que aparece só 1–2 vezes é o nome no topo
  let nivel1 = tamanhos[0], nivel2 = tamanhos[1];
  const usosMaior = cand.filter((p) => fsDe(p) === tamanhos[0]).length;
  if (tamanhos.length > 1 && usosMaior <= 2) {
    nivel1 = tamanhos[1];
    nivel2 = tamanhos[2];
  }
  const nomeP = ps.find((p) => p.texto && fracNegrito(p) > 0.9 && fsDe(p) >= (tamanhos[0] || corpo + 1));
  const nome = nomeP ? semTabs(nomeP.texto) : "";

  const secoes = [];
  let sec = null; // seção atual
  let pai = ""; // título de nível 1 (quando a seção vem de um nível 2)
  let tipo = ""; // subtítulo atual (agrupa os itens)
  let tipoPai = ""; // subtítulo sem itens logo antes de outro (ex.: "Orientações concluídas" › "Mestrado")
  let tipoVazio = false;
  let item = null;
  let grupoOrg = ""; // "Atuação profissional": instituição atual
  const rows = [];
  let resumo = "";
  let antesDaPrimeira = true;

  const novaSecao = (name, parentName, retorno = null) => {
    sec = { name, parent: parentName || "", items: [], retorno };
    secoes.push(sec);
    tipo = "";
    tipoPai = "";
    tipoVazio = false;
    item = null;
    grupoOrg = "";
  };
  const tipoEfetivo = () => {
    const t = grupoOrg ? grupoOrg : tipo;
    return tipoPai && t && t !== tipoPai ? `${t} — ${tipoPai}` : t || "";
  };
  const novoItem = (dados) => {
    if (!sec) novaSecao("Informações", "");
    item = { tipo: tipoEfetivo(), ...dados, extras: [] };
    sec.items.push(item);
    tipoVazio = false;
  };

  for (const p of ps) {
    const t = p.texto;
    if (!t) {
      item = null; // linha em branco fecha o item
      continue;
    }
    if (ehSeparador(t) || p === nomeP) continue;
    const fs = fsDe(p);
    const neg = fracNegrito(p);
    const curto = semTabs(t).length <= 120;
    // ---- títulos ----
    if (neg > 0.9 && curto && fs > corpo) {
      const txt = semTabs(t);
      // instituição da atuação profissional: ". → Universidade..." ou "1. Universidade..."
      // (e, no formato antigo, cada periódico de "Revisor de periódico")
      if (/^\.\s/.test(txt) || /^\.\t/.test(t) || (sec && /^\d{1,3}\.\s/.test(txt) && fs < nivel1)) {
        grupoOrg = txt.replace(/^(\.|\d{1,3}\.)\s*/, "");
        item = null;
        continue;
      }
      if (/^curriculum vitae$/i.test(txt)) continue;
      antesDaPrimeira = false;
      if (fs >= nivel1) {
        // título de nível 1 logo depois de um nível 2 ainda sem itens (no Lattes, "Citações"
        // dentro de "Produção bibliográfica"): seção embutida; os subtítulos seguintes voltam
        // para a seção de nível 2
        const embutida = sec && sec.parent && !sec.items.length ? sec : null;
        if (!embutida) pai = txt;
        novaSecao(txt, embutida ? pai : "", embutida);
      } else {
        // nível 2: seção própria, filha do nível 1 atual
        novaSecao(txt, pai);
      }
      continue;
    }
    if (antesDaPrimeira) {
      // texto antes da primeira seção (ex.: resumo do currículo)
      if (!/curriculum vitae/i.test(t) && !/^p[áa]gina gerada/i.test(t) && semTabs(t).length > 40) resumo += (resumo ? "\n" : "") + semTabs(t);
      continue;
    }
    // ---- subtítulo do grupo (em negrito, na fonte do texto, sem tab) ----
    const rot = rotuloInicial(p);
    // (não é subtítulo o trecho em negrito de uma referência: "XIX Simpósio..., 2015.")
    if (neg > 0.9 && curto && !rot && !/^\d+\.?\s/.test(semTabs(t)) && !/\b(19|20)\d{2}\b/.test(t) && !/\.\s*$/.test(semTabs(t))) {
      const txt = semTabs(t).replace(/:$/, "");
      // dentro da instituição, "Atividades" e "Vínculo institucional" não mudam o grupo
      if (grupoOrg && /^(atividades|v[íi]nculos?( institucional)?)$/i.test(txt)) continue;
      // seção embutida que já tem itens: o subtítulo pertence à seção anterior
      if (sec?.retorno && sec.items.length) {
        const volta = sec.retorno;
        sec = volta;
        tipo = "";
        tipoPai = "";
        tipoVazio = false;
      }
      // dois subtítulos seguidos: o primeiro é o "pai" dos próximos ("Participação em banca
      // de trabalhos de conclusão" › "Mestrado", "Doutorado"...)
      if (tipoVazio && tipo) tipoPai = tipo;
      tipo = txt;
      tipoVazio = true;
      grupoOrg = "";
      item = null;
      continue;
    }
    // subtítulo sem negrito: linha curta isolada, sem pontuação final, seguida de itens
    // (ex.: "Projetos de pesquisa", "Projeto de extensão")
    // ---- itens ----
    const plano = semTabs(t);
    if (neg > 0.9 && plano.length > 120 && !/^\d{1,4}\.\s/.test(plano)) continue; // nota (ex.: aviso do INPI)
    if (/^(https?:\/\/|www\.)?[\w.-]+\.(org|com|br|net|edu)(\/\S*)?$/i.test(plano)) continue;
    // linha de tabela com pontilhado ("Artigos completos publicados..........  112"): um item por linha
    const lider = /^(.+?)\s*\.{4,}\s*(\d+)\s*$/.exec(plano);
    if (lider) {
      novoItem({ titulo: `${lider[1].trim()}: ${lider[2]}`, texto: plano });
      item = null;
      continue;
    }
    const num = /^(\d{1,4})\.?\s*\t?\s*(.+)$/.exec(limpo(t).replace(/^\s+/, ""));
    if (rot && ehPeriodo(rot[0])) {
      // "2017 - 2019 → Doutorado em Agronomia. Universidade..."
      const [titulo, ...resto] = rot[1].split("\t").map((x) => x.trim()).filter(Boolean);
      novoItem({ periodo: rot[0].replace(/\s+/g, " "), ano: anoFinal(rot[0]), titulo: titulo || "", texto: plano });
      if (resto.length) item.extras.push(resto.join(" · "));
      continue;
    }
    if (rot && /^\d{1,4}\.?$/.test(rot[0])) {
      // "1. → Estatística experimental" (linhas de pesquisa, áreas de atuação)
      novoItem({ titulo: rot[1].replace(/\t/g, " "), texto: plano });
      continue;
    }
    if (num && /^\d{1,4}\.\s/.test(plano) && p.li < 1000) {
      // referência numerada: "1. OLIVOTO, T.; NARDINO, M.. Título. Revista. v.1, p.1-9, 2021."
      novoItem({ ref: num[2].replace(/\t/g, " ").trim(), texto: plano, negrito: tituloNegrito(p) });
      continue;
    }
    if (rot && !ehPeriodo(rot[0])) {
      // rótulo → valor ("Nome → Tiago Olivoto", "Inglês → Compreende bem...")
      const val = rot[1].replace(/\t+/g, " ").trim();
      if (/^identifica|nome civil|dados pessoais/i.test(fold(sec?.name || ""))) rows.push([rot[0].replace(/:$/, ""), val]);
      novoItem({ titulo: rot[0].replace(/:$/, ""), valor: val, texto: plano });
      continue;
    }
    // continuação (linha com tab no começo, descrição, situação, integrantes...)
    if (item) {
      item.extras.push(plano);
      continue;
    }
    // linha solta curta sem ponto: subtítulo sem negrito
    if (plano.length <= 60 && !/[.;:]$/.test(plano) && !/\d{4}/.test(plano)) {
      tipo = plano;
      tipoPai = "";
      tipoVazio = true;
      grupoOrg = "";
      continue;
    }
    novoItem({ titulo: plano, texto: plano });
  }
  return { nome, rows, resumo, secoes: secoes.filter((s) => s.items.length) };
}

// ---------------------------------------------------------------------------
// 3. Referência bibliográfica do Lattes → autores, título e veículo
// ---------------------------------------------------------------------------

/**
 * "OLIVOTO, T.; LUCIO, A. D.. metan: an R package... Methods in Ecology and Evolution. v.11, p.783 - 789, 2020."
 * → { autores, titulo, veiculo, ano }. Se não reconhecer o formato, devolve o texto todo no título.
 */
export function partirReferencia(ref) {
  const s = String(ref || "").replace(/\s+/g, " ").trim();
  const ano = anoFinal(s);
  // fim da lista de autores: ".. " (inicial + ponto final) ou ". " depois de palavra com 2+ letras
  // na parte que tem vírgula de "SOBRENOME, Nome"
  let corte = -1;
  const re = /\.\s/g;
  let m;
  while ((m = re.exec(s))) {
    const antes = s.slice(0, m.index);
    if (!antes.includes(",") && !/^[A-ZÀ-Ý][\w'’ -]+$/.test(antes)) continue;
    const ultima = antes.split(/[\s;,]/).pop() || "";
    if (s[m.index - 1] === "." || ultima.replace(/[^A-Za-zÀ-ÿ]/g, "").length >= 2) {
      corte = m.index;
      break;
    }
  }
  if (corte < 0) return { autores: "", titulo: s, veiculo: "", ano };
  const autores = s.slice(0, corte).replace(/\.+$/, "").trim();
  let resto = s.slice(corte).replace(/^[.\s]+/, "");
  // capítulos e anais: "Título In: Evento..."
  const inn = resto.search(/\sIn:\s/);
  if (inn > 0) return { autores, titulo: resto.slice(0, inn).trim().replace(/\.$/, ""), veiculo: resto.slice(inn + 1).trim(), ano };
  // título até o próximo ". " depois de uma palavra de 2+ letras
  let fimTit = -1;
  const re2 = /\.\s/g;
  while ((m = re2.exec(resto))) {
    const ultima = resto.slice(0, m.index).split(/\s/).pop() || "";
    if (ultima.replace(/[^A-Za-zÀ-ÿ0-9]/g, "").length >= 2 || /\d/.test(ultima)) {
      fimTit = m.index;
      break;
    }
  }
  if (fimTit < 0) return { autores, titulo: resto.replace(/\.$/, ""), veiculo: "", ano };
  return { autores, titulo: resto.slice(0, fimTit).trim(), veiculo: resto.slice(fimTit + 1).trim().replace(/\.$/, ""), ano };
}

// ---------------------------------------------------------------------------
// 4. Estrutura → configuração do buildReport (modo currículo)
// ---------------------------------------------------------------------------

/** Cor de cada seção, pelo nome (ou pela posição). */
const CORES = ["#4f46e5", "#0891b2", "#059669", "#d97706", "#dc2626", "#7c3aed", "#db2777", "#2563eb", "#65a30d", "#0d9488"];

/** Seções de dados pessoais, que começam desmarcadas. */
export const PESSOAIS = /endere[cç]o|telefone|contato|e-?mail|documentos? pessoais|dados pessoais|nome civil/i;
/** Dados da identificação que podem ir para a capa (sem dados pessoais sensíveis). */
export const ROTULOS_CAPA = /lattes|orcid|cita[cç][oõ]es|researcher|scopus/i;
/** Seções de resumo numérico (totais), que começam desmarcadas. */
export const TOTAIS = /^totais|^indicadores/i;
/** Seção que vira a ficha da capa. */
export const IDENTIFICACAO = /^identifica/i;

const DESCRICAO = /^(descri[çc][ãa]o|objetivos?|resumo)\s*:/i;

/**
 * @param {ReturnType<typeof estruturarLattes>} cv
 * @param {{ incluir?: Set<number>, descricoes?: boolean }} opts — índices das seções marcadas
 */
export function paraRelatorio(cv, { incluir = null, descricoes = false } = {}) {
  const sections = [];
  cv.secoes.forEach((s, k) => {
    if (incluir && !incluir.has(k)) return;
    if (IDENTIFICACAO.test(s.name)) return; // vai para a capa
    const items = s.items.map((it) => {
      const extras = it.extras
        .filter((x) => descricoes || !DESCRICAO.test(x))
        .map((x) => x.replace(/^[.,;\s]+/, ""))
        .filter(Boolean);
      // título destacado em negrito (quando não é o próprio nome do autor)
      if (it.ref && it.negrito) {
        const n = it.negrito;
        return {
          tipo: it.tipo || s.name,
          ano: anoFinal(it.ref),
          title: n.titulo,
          meta: [n.antes, n.depois, ...extras].filter(Boolean).join(" · "),
        };
      }
      if (it.ref) {
        const r = partirReferencia(it.ref);
        return {
          tipo: it.tipo || s.name,
          ano: r.ano,
          title: r.titulo,
          meta: [r.autores, r.veiculo, ...extras].filter(Boolean).join(" · "),
        };
      }
      return {
        tipo: it.tipo || s.name,
        ano: it.ano ?? anoFinal(it.texto),
        title: it.titulo || it.valor || it.texto,
        meta: [it.periodo, it.titulo && it.valor ? it.valor : "", ...extras].filter(Boolean).join(" · "),
      };
    });
    sections.push({ name: s.name, color: CORES[sections.length % CORES.length], grouped: items.some((i) => i.tipo && i.tipo !== s.name), items });
  });
  return sections;
}
