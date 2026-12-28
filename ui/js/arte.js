// Produção artística/cultural: campos do formulário por tipo de registro. Os nomes dos campos
// (sem o prefixo "arte_") e as naturezas são os mesmos de src/arte.rs, que lê e grava o XML.

const foldTipo = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

const NATUREZAS = {
  cenicas: ["Audiovisual", "Circense", "Coreográfica", "Diversas", "Operística", "Performática", "Radialística", "Teatral", "Outra"],
  visuais: ["Animação", "Computação gráfica", "Desenho", "Diversas", "Escultura", "Filme", "Fotografia", "Gravura", "Ilustração", "Instalação", "Intervenção urbana", "Livro de artista", "Performance", "Pintura", "Programação visual", "Vídeo", "Webart", "Outra"],
  musica: ["Apresentação de obra", "Arranjo", "Audiovisual", "Composição", "Diversas", "Interpretação", "Publicação de partitura", "Registro fonográfico", "Trilha sonora", "Outra"],
  outra: [],
};

const ATIVIDADES = {
  cenicas: ["Atuação", "Cenografia", "Coreografia", "Criação", "Direção", "Dramaturgia", "Figurino", "Iluminação", "Produção", "Sonoplastia"],
  visuais: ["Criação", "Curadoria", "Execução", "Montagem"],
  musica: ["Arranjo", "Composição", "Interpretação", "Regência"],
};

const TIPOS_EVENTO = ["Apresentação única", "Concurso", "Festival", "Temporada", "Turnê", "Outra"];

/** "cenicas", "visuais", "musica", "outra" ou null (não é produção artística). */
export function arteDoTipo(tipo) {
  return {
    "artes cenicas": "cenicas",
    "artes visuais": "visuais",
    musica: "musica",
    "outra producao artistica/cultural": "outra",
    "producao artistica/cultural": "outra",
  }[foldTipo(tipo)] || null;
}

/** Valor de um campo `arte_*` de um registro (a coluna `arte` é um JSON). */
export function valorArte(record, nome) {
  try {
    return JSON.parse(record?.arte || "{}")[nome.replace(/^arte_/, "")] ?? "";
  } catch {
    return "";
  }
}

const TODOS = ["cenicas", "visuais", "musica", "outra"];
const CENA = ["cenicas", "musica"];
const campo = (nome, label, tipos, extra = {}) => ({
  name: `arte_${nome}`,
  label,
  type: "text",
  required: false,
  width: "half",
  arte: true,
  showFor: (t) => tipos.includes(arteDoTipo(t)),
  ...extra,
});
const sugestoes = (lista) => ({ type: "suggest", suggest: (t) => lista[arteDoTipo(t)] || [] });

export const CAMPOS_ARTE = [
  campo("natureza", "Natureza", TODOS, { ...sugestoes(NATUREZAS), placeholder: "Escolha na lista" }),
  campo("atividade", "Atividade dos autores (sua função)", ["cenicas", "visuais", "musica"], { ...sugestoes(ATIVIDADES), placeholder: "Ex: Cenografia" }),
  campo("tipo_evento", "Tipo de evento", CENA, { type: "suggest", suggest: () => TIPOS_EVENTO, placeholder: "Ex: Temporada" }),
  campo("formacao_instrumental", "Formação instrumental", ["musica"]),
  campo("data_estreia", "Data da estreia", CENA, { type: "date" }),
  campo("data_encerramento", "Data de encerramento", CENA, { type: "date" }),
  campo("local_estreia", "Local da estreia", CENA, { placeholder: "Ex: Teatro Municipal" }),
  campo("temporada", "Temporada", ["cenicas", "visuais", "musica"], { placeholder: "Ex: 17/07 a 30/08/2025" }),
  campo("local", "Local do evento", TODOS),
  campo("cidade", "Cidade", TODOS, { placeholder: "Ex: São Paulo" }),
  campo("duracao", "Duração (minutos)", CENA, { placeholder: "Ex: 70" }),
  campo("itinerante", "Itinerante", ["cenicas"], { type: "select", options: [{ value: "", label: "—" }, "Sim", "Não"] }),
  campo("obra_ref", "Obra de referência", CENA),
  campo("autor_ref", "Autor da obra de referência", CENA),
  campo("ano_ref", "Ano da obra de referência", CENA),
  campo("premiacao", "Premiação", TODOS),
  campo("promotora_premio", "Instituição promotora do prêmio", CENA),
  campo("pais", "País", TODOS, { placeholder: "Ex: Brasil" }),
  campo("idioma", "Idioma", TODOS, { placeholder: "Ex: Português" }),
];
