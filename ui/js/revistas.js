// Métricas das revistas para a pontuação pelos baremas: Qualis (declarado no registro ou oficial
// da CAPES), CiteScore/percentil/SJR (Scopus, consultados pela chave da Elsevier) e fator de
// impacto (JCR, informado pela banca, ou a média de citações em 2 anos da OpenAlex como
// referência). O fator de impacto informado vale para a revista em qualquer currículo e fica na
// configuração "revistas_fi": { [chave]: { fi, fonte, nome, qualis, oa2, oaH } }.

import { api } from "./api.js";

export const FI_KEY = "revistas_fi";

const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** ISSN no formato 0000-0000, ou null. */
export function normIssn(raw) {
  const d = String(raw || "").toUpperCase().replace(/[^0-9X]/g, "");
  return d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4)}` : null;
}

/** Chave da revista: o ISSN ou, sem ele, o nome sem acentos, pontuação e "(online)/(impresso)". */
export function chaveRevista(issn, journal) {
  const i = normIssn(issn);
  if (i) return `issn:${i}`;
  const t = fold(journal).replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  return t ? `t:${t}` : null;
}

/** É um artigo em periódico (as métricas da revista só valem para eles)? */
export const ehArtigo = (rec) => /^artigo/i.test(String(rec?.tipo || "").trim());

/** Entrada da revista no cadastro de fatores de impacto (pelo ISSN e, se não houver, pelo nome). */
export function revistaDe(fiMap, rec, met) {
  if (!fiMap) return null;
  const a = chaveRevista(met?.issn || rec?.issn, null);
  const b = chaveRevista(null, rec?.journal);
  return (a && fiMap[a]) || (b && fiMap[b]) || null;
}

/** Chave onde gravar os dados da revista (prefere o ISSN). */
export const chaveGravar = (rec, met) => chaveRevista(met?.issn || rec?.issn, rec?.journal);

/**
 * Valores efetivos da revista de um artigo.
 *  - qualisFonte "oficial" (padrão): Qualis informado pela banca > tabela oficial da CAPES > declarado;
 *    "declarado": Qualis informado pela banca > declarado no currículo.
 *  - fiOpenAlex: sem FI informado, usa a média de citações em 2 anos da OpenAlex.
 */
export function metricasEfetivas(rec, met, fiMap, { qualisFonte = "oficial", fiOpenAlex = false } = {}) {
  const rv = revistaDe(fiMap, rec, met);
  const declarado = String(rec?.qualis || "").trim().toUpperCase() || null;
  const capes = met?.qualis_capes || null;
  const banca = rv?.qualis ? String(rv.qualis).toUpperCase() : null;
  const qualis = banca || (qualisFonte === "declarado" ? declarado : capes || declarado);
  const fiInf = rv?.fi != null && rv.fi !== "" && Number.isFinite(Number(rv.fi)) ? Number(rv.fi) : null;
  const fi = fiInf ?? (fiOpenAlex && rv?.oa2 != null ? Number(rv.oa2) : null);
  return {
    qualis,
    qualisFonte: banca ? "banca" : qualis && qualis === capes && qualisFonte !== "declarado" ? "capes" : qualis ? "declarado" : null,
    declarado,
    capes,
    fi,
    fiFonte: fiInf != null ? rv.fonte || "informado" : fi != null ? "OpenAlex (2 anos)" : null,
    oa2: rv?.oa2 ?? null,
    percentil: met?.percentil ?? null,
    citescore: met?.citescore ?? null,
    sjr: met?.sjr ?? null,
    snip: met?.snip ?? null,
    area: met?.area ?? null,
    ano: met?.ano ?? null,
    url: met?.url ?? null,
    foraScopus: Boolean(met?.fora_scopus),
    issn: met?.issn || normIssn(rec?.issn),
  };
}

/**
 * Cópia dos registros com as métricas das revistas nos artigos (`rec.metricas`) e o Qualis
 * efetivo em `rec.qualis` (o declarado fica em `rec.qualisDeclarado`).
 * `metPorId`: { [id do registro]: MetricasRevista } (do backend).
 */
export function comMetricas(recordsByCat, metPorId, fiMap, opts = {}) {
  if (!recordsByCat?.producoes) return recordsByCat || {};
  const producoes = recordsByCat.producoes.map((r) => {
    if (!ehArtigo(r)) return r;
    const e = metricasEfetivas(r, metPorId?.[r.id], fiMap, opts);
    return { ...r, qualisDeclarado: r.qualis, qualis: opts.manterQualis ? r.qualis : e.qualis || "", metricas: e };
  });
  return { ...recordsByCat, producoes };
}

export async function carregarFi() {
  const v = await api.getSetting(FI_KEY).catch(() => null);
  return v && typeof v === "object" ? v : {};
}

export const salvarFi = (fiMap) => api.setSetting(FI_KEY, fiMap);

/** Links de busca da revista (o JCR e o Qualis não têm API aberta). */
export function linksBusca(nome, issn) {
  const q = encodeURIComponent([issn, nome].filter(Boolean).join(" "));
  return {
    jcr: `https://www.google.com/search?q=${encodeURIComponent(`${nome || issn} journal impact factor JCR`)}`,
    scimago: `https://www.scimagojr.com/journalsearch.php?q=${encodeURIComponent(issn || nome || "")}`,
    sucupira: "https://sucupira-legado.capes.gov.br/sucupira/public/consultas/coleta/veiculoPublicacaoQualis/listaConsultaGeralPeriodicos.jsf",
    google: `https://www.google.com/search?q=${q}`,
  };
}
