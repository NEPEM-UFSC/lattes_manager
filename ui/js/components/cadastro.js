// Cadastro de usuários (obrigatório na primeira abertura): nome, e-mail, categoria, instituição e
// localização. A lista de instituições (ui/data/instituicoes.json) vem do Censo da Educação Superior
// (INEP) e do ROR; é gerada por scripts/gerar_instituicoes.py.
// Os dados ficam no config.json deste computador e são enviados ao servidor do projeto a cada
// abertura, com a versão do app (ver src/cadastro.rs e supabase/schema.sql).

import { api } from "../api.js";
import { escapeHtml, showToast } from "../utils.js";

const PAISES = "AF AL DE AD AO AG SA DZ AR AM AU AT AZ BS BD BB BH BE BZ BJ BY BO BA BW BR BN BG BF BI BT CV CM KH CA QA KZ TD CL CN CY CO KM CG CD KP KR CI CR HR CU DK DJ DM EG SV AE EC ER SK SI ES US EE SZ ET FJ PH FI FR GA GM GH GE GD GR GT GY GN GQ GW HT HN HU YE IN ID IQ IR IE IS IL IT JM JP JO KW LA LS LV LB LR LY LI LT LU MK MG MY MW MV ML MT MA MH MU MR MX MM FM MZ MD MC MN ME NA NR NP NI NE NG NO NZ OM NL PW PA PG PK PY PE PL PT KE KG GB CF CZ DO RO RW RU SB WS SM LC KN ST VC SN SL RS SC SG SY SO LK SD SS SE CH SR TH TW TJ TZ TL TG TO TT TN TM TR TV UA UG UY UZ VU VA VE VN ZM ZW PS XK HK MO PR".split(" ");

function nomesPaises() {
  let dn = null;
  try {
    dn = new Intl.DisplayNames(["pt-BR"], { type: "region" });
  } catch {
    /* navegador sem Intl.DisplayNames: usa os códigos */
  }
  return PAISES.map((c) => (dn ? dn.of(c) : c))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
}

const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

let municipiosCache = null;
async function municipios() {
  if (!municipiosCache) {
    municipiosCache = fetch("data/municipios.json")
      .then((r) => r.json())
      .catch(() => ({ estados: {} }));
  }
  return municipiosCache;
}

let instituicoesCache = null;
async function instituicoes() {
  if (!instituicoesCache) {
    instituicoesCache = fetch("data/instituicoes.json")
      .then((r) => r.json())
      .then((d) => {
        const tipos = d.tipos || {};
        const lista = (d.lista || []).map(([nome, sigla, uf, cidade, tipo, id, outros]) => ({
          nome,
          sigla: sigla || "",
          uf: uf || "",
          cidade: cidade || "",
          tipo: tipos[tipo] || "",
          id,
          kNome: fold(nome),
          kSigla: fold(sigla),
          kTudo: fold(`${nome} ${sigla} ${outros || ""} ${cidade}`),
        }));
        return { lista, porId: new Map(lista.map((x) => [x.id, x])) };
      })
      .catch(() => ({ lista: [], porId: new Map() }));
  }
  return instituicoesCache;
}

/** Categorias (o código vai para o servidor; ver CATEGORIAS em src/cadastro.rs). */
const CATEGORIAS = [
  ["graduacao", "Estudante de graduação"],
  ["mestrado", "Estudante de mestrado"],
  ["doutorado", "Estudante de doutorado"],
  ["posdoc", "Pós-doutorando(a)"],
  ["professor_superior", "Professor(a) do ensino superior"],
  ["professor_basica", "Professor(a) da educação básica ou técnica"],
  ["pesquisador", "Pesquisador(a)"],
  ["tecnico", "Técnico(a) ou servidor(a)"],
  ["outra", "Outra"],
];

/** Busca na lista de instituições: todas as palavras digitadas precisam aparecer (nome, sigla,
 *  outros nomes ou cidade). Sigla exata vem primeiro, depois as do estado escolhido. */
function buscarInstituicoes(lista, termo, uf, max = 40) {
  const t = fold(termo);
  if (t.length < 2) return [];
  const palavras = t.split(/\s+/).filter(Boolean);
  const out = [];
  for (const x of lista) {
    if (!palavras.every((p) => x.kTudo.includes(p))) continue;
    let nota = 0;
    if (x.kSigla && x.kSigla === t) nota += 100;
    else if (x.kSigla && x.kSigla.startsWith(t)) nota += 40;
    if (x.kNome.startsWith(t)) nota += 30;
    if (uf && x.uf === uf) nota += 20;
    out.push([nota, x]);
  }
  out.sort((a, b) => b[0] - a[0] || a[1].nome.localeCompare(b[1].nome, "pt-BR"));
  return out.slice(0, max).map((p) => p[1]);
}

const rotuloInst = (x) => (x.sigla ? `${x.nome} (${x.sigla})` : x.nome);

export class Cadastro {
  /** Na abertura do app: se não há cadastro, abre a tela (obrigatória) e espera o envio. */
  async ensure() {
    if (!api.hasTauri()) return;
    let info;
    try {
      info = await api.getCadastro();
    } catch (e) {
      console.warn("Cadastro:", e);
      return;
    }
    if (!info?.cadastro) {
      await this.open({ obrigatorio: true });
    } else if (info.incompleto) {
      // cadastro feito antes dos campos de categoria e instituição: pede para completar
      await this.open({ obrigatorio: true, completar: true });
    } else {
      // abertura do app: atualiza versão e último uso no servidor (silencioso)
      api.registrarUso().catch(() => {});
    }
  }

  /** Abre a tela. Obrigatória: sem botão de fechar. Resolve quando o cadastro é salvo (ou fechado). */
  async open({ obrigatorio = false, completar = false } = {}) {
    const [info, perfil, dados, insts] = await Promise.all([
      api.getCadastro().catch(() => null),
      obrigatorio ? api.getLattesProfile().catch(() => null) : Promise.resolve(null),
      municipios(),
      instituicoes(),
    ]);
    const c = info?.cadastro || {
      nome: perfil?.nome || "",
      email: perfil?.email || "",
      pais: "Brasil",
      estado: "",
      cidade: "",
    };
    // instituição escolhida na lista (null = digitada ou ainda não escolhida)
    // (se a lista mudou e o id salvo não está mais nela, mantém o que foi salvo)
    let instEscolhida = c.instituicao_id
      ? insts.porId.get(c.instituicao_id) || {
          nome: c.instituicao,
          sigla: c.instituicao_sigla || "",
          id: c.instituicao_id,
          tipo: "",
          cidade: "",
          uf: "",
        }
      : null;
    const instForaLista = !!c.instituicao && !c.instituicao_id;
    const estados = dados?.estados || {};
    const paises = nomesPaises();

    return new Promise((resolve) => {
      const ov = document.createElement("div");
      ov.className = "modal-overlay cad-overlay";
      ov.innerHTML = `
        <form class="modal-dialog cad-dialog" role="dialog" aria-modal="true" aria-labelledby="cad-title" novalidate>
          <header class="modal-header">
            <h2 class="modal-title" id="cad-title">${completar ? "📝 Complete seu cadastro" : obrigatorio ? "👋 Bem-vindo! Conte quem você é" : "Meu cadastro"}</h2>
            ${obrigatorio ? "" : `<button type="button" class="btn-close-modal" data-cad="fechar" aria-label="Fechar">&times;</button>`}
          </header>
          <div class="modal-body">
            <p class="cad-intro">${
              completar
                ? "O cadastro ganhou dois campos: conte também a sua categoria e a sua instituição. É rapidinho."
                : obrigatorio
                  ? "Antes de começar, precisamos de alguns dados para saber quem usa o Lattes Manager e onde. É só uma vez."
                  : "Atualize seus dados de cadastro."
            }</p>
            <div class="form-grid">
              <div class="form-group form-group-full">
                <label class="form-label" for="cad-nome">Nome completo <span class="req">*</span></label>
                <input id="cad-nome" class="form-input" autocomplete="name" value="${escapeHtml(c.nome)}" required />
              </div>
              <div class="form-group form-group-full">
                <label class="form-label" for="cad-email">E-mail <span class="req">*</span></label>
                <input id="cad-email" type="email" class="form-input ${obrigatorio ? "" : "sens"}" autocomplete="email" value="${escapeHtml(c.email)}" required />
              </div>
              <div class="form-group form-group-full">
                <label class="form-label" for="cad-categoria">Categoria <span class="req">*</span></label>
                <select id="cad-categoria" class="form-select" required>
                  <option value="">Selecione…</option>
                  ${CATEGORIAS.map(([v, r]) => `<option value="${v}" ${v === c.categoria ? "selected" : ""}>${r}</option>`).join("")}
                </select>
                <input id="cad-categoria-outra" class="form-input cad-cat-outra" autocomplete="off" maxlength="100" placeholder="Qual? (ex.: extensionista, consultor, gestor)" value="${escapeHtml(c.categoria_outra || "")}" />
              </div>
              <div class="form-group form-group-full">
                <label class="form-label" for="cad-inst">Instituição <span class="req">*</span></label>
                <div class="cad-inst-wrap">
                  <input id="cad-inst" class="form-input" autocomplete="off" maxlength="250" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="cad-inst-lista"
                    placeholder="Digite o nome ou a sigla (ex.: UFSC, Embrapa, Fiocruz)"
                    value="${escapeHtml(instEscolhida ? rotuloInst(instEscolhida) : c.instituicao || "")}" />
                  <ul id="cad-inst-lista" class="cad-inst-lista" role="listbox" hidden></ul>
                </div>
                <label class="cad-inst-fora"><input type="checkbox" id="cad-inst-fora" ${instForaLista ? "checked" : ""} /> Minha instituição não está na lista (vale o nome digitado)</label>
                <small class="form-hint cad-inst-hint"></small>
              </div>
              <div class="form-group">
                <label class="form-label" for="cad-pais">País <span class="req">*</span></label>
                <input id="cad-pais" class="form-input" list="cad-paises" autocomplete="off" value="${escapeHtml(c.pais || "Brasil")}" required />
                <datalist id="cad-paises">${paises.map((p) => `<option value="${escapeHtml(p)}"></option>`).join("")}</datalist>
              </div>
              <div class="form-group">
                <label class="form-label" for="cad-estado">Estado</label>
                <select id="cad-estado" class="form-select cad-br"></select>
                <input id="cad-estado-txt" class="form-input cad-ext" autocomplete="off" placeholder="Estado / província" value="${escapeHtml(c.estado)}" />
              </div>
              <div class="form-group form-group-full">
                <label class="form-label" for="cad-cidade">Cidade <span class="req">*</span></label>
                <input id="cad-cidade" class="form-input" list="cad-cidades" autocomplete="off" value="${escapeHtml(c.cidade)}" placeholder="Comece a digitar" required />
                <datalist id="cad-cidades"></datalist>
                <small class="form-hint cad-hint"></small>
              </div>
            </div>
            <p class="cad-privacy">🔒 Enviamos seu nome, e-mail, categoria, instituição, cidade, a versão do app e o sistema (Windows/macOS/Linux) ao servidor do projeto (NEPEM/UFSC), a cada abertura, só para saber quem usa o app e em qual versão. Nada do seu currículo nem dos comprovantes é enviado, e os dados não são compartilhados (só totais anônimos, sem nomes, aparecem em Sobre › Usuários). Para corrigir, use Sobre › Meu cadastro; para pedir a exclusão, escreva ao desenvolvedor (contatos em Sobre).</p>
            <div class="cad-error" hidden></div>
          </div>
          <footer class="modal-footer">
            ${obrigatorio ? "" : `<button type="button" class="btn btn-secondary" data-cad="fechar">Cancelar</button>`}
            <button type="submit" class="btn btn-primary" data-cad="salvar">${obrigatorio ? "Salvar e começar" : "Salvar"}</button>
          </footer>
        </form>`;
      document.body.appendChild(ov);

      const $ = (s) => ov.querySelector(s);
      const selEstado = $("#cad-estado");
      const txtEstado = $("#cad-estado-txt");
      const cidade = $("#cad-cidade");
      const dl = $("#cad-cidades");
      const hint = $(".cad-hint");
      const erro = $(".cad-error");
      const isBrasil = () => fold($("#cad-pais").value) === "brasil" || fold($("#cad-pais").value) === "brazil";

      // ---- Categoria ----
      const selCat = $("#cad-categoria");
      const txtCat = $("#cad-categoria-outra");
      const atualizarCat = () => (txtCat.hidden = selCat.value !== "outra");
      selCat.addEventListener("change", () => {
        atualizarCat();
        if (selCat.value === "outra") txtCat.focus();
      });
      atualizarCat();

      // ---- Instituição (busca na lista, com teclado) ----
      const inst = $("#cad-inst");
      const instLista = $("#cad-inst-lista");
      const instFora = $("#cad-inst-fora");
      const instHint = $(".cad-inst-hint");
      let sugestoes = [];
      let ativa = -1;
      const fecharLista = () => {
        instLista.hidden = true;
        inst.setAttribute("aria-expanded", "false");
        ativa = -1;
      };
      const marcarAtiva = (i) => {
        ativa = i;
        instLista.querySelectorAll("li").forEach((li, j) => {
          li.classList.toggle("ativa", j === i);
          if (j === i) li.scrollIntoView({ block: "nearest" });
        });
      };
      const escolher = (x) => {
        instEscolhida = x;
        inst.value = rotuloInst(x);
        instFora.checked = false;
        fecharLista();
        atualizarInst();
      };
      const mostrarSugestoes = () => {
        if (!isBrasil()) return fecharLista();
        sugestoes = buscarInstituicoes(insts.lista, inst.value, isBrasil() ? selEstado.value : "");
        if (!sugestoes.length) return fecharLista();
        instLista.innerHTML = sugestoes
          .map(
            (x, i) => `<li role="option" data-i="${i}">
              <span class="cad-inst-nome">${escapeHtml(rotuloInst(x))}</span>
              <span class="cad-inst-meta">${escapeHtml([x.tipo, [x.cidade, x.uf].filter(Boolean).join(" – ")].filter(Boolean).join(" · "))}</span>
            </li>`
          )
          .join("");
        instLista.hidden = false;
        inst.setAttribute("aria-expanded", "true");
        ativa = -1;
      };
      const atualizarInst = () => {
        const v = inst.value.trim();
        $(".cad-inst-fora").hidden = !isBrasil() || !insts.lista.length;
        instHint.textContent = !isBrasil()
          ? ""
          : instEscolhida
          ? `✔ ${[instEscolhida.tipo, [instEscolhida.cidade, instEscolhida.uf].filter(Boolean).join(" – ")].filter(Boolean).join(" · ")}`
          : !insts.lista.length
            ? ""
            : v && !instFora.checked
              ? "Escolha uma opção da lista ou marque que a sua instituição não está nela."
              : "";
      };
      inst.addEventListener("input", () => {
        instEscolhida = null;
        mostrarSugestoes();
        atualizarInst();
      });
      inst.addEventListener("focus", () => {
        if (!instEscolhida && inst.value.trim()) mostrarSugestoes();
      });
      inst.addEventListener("keydown", (e) => {
        if (instLista.hidden) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          marcarAtiva(Math.min(ativa + 1, sugestoes.length - 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          marcarAtiva(Math.max(ativa - 1, 0));
        } else if (e.key === "Enter" && ativa >= 0) {
          e.preventDefault();
          escolher(sugestoes[ativa]);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          fecharLista();
        }
      });
      // mousedown (antes do blur do campo) para a escolha valer
      instLista.addEventListener("mousedown", (e) => {
        const li = e.target.closest("li[data-i]");
        if (!li) return;
        e.preventDefault();
        escolher(sugestoes[Number(li.dataset.i)]);
      });
      inst.addEventListener("blur", () => setTimeout(fecharLista, 120));
      instFora.addEventListener("change", () => {
        if (instFora.checked) instEscolhida = null;
        atualizarInst();
      });
      atualizarInst();

      selEstado.innerHTML =
        `<option value="">Selecione…</option>` +
        Object.entries(estados)
          .map(([uf, e]) => `<option value="${uf}" ${uf === c.estado ? "selected" : ""}>${escapeHtml(e.nome)} (${uf})</option>`)
          .join("");

      const achar = () => {
        if (!isBrasil()) return null;
        const lista = estados[selEstado.value]?.cidades || [];
        const alvo = fold(cidade.value);
        return lista.find((x) => fold(x[0]) === alvo) || null;
      };
      const atualizar = () => {
        const br = isBrasil();
        ov.querySelectorAll(".cad-br").forEach((el) => (el.hidden = !br));
        ov.querySelectorAll(".cad-ext").forEach((el) => (el.hidden = br));
        dl.innerHTML = br ? (estados[selEstado.value]?.cidades || []).map((x) => `<option value="${escapeHtml(x[0])}"></option>`).join("") : "";
        const m = achar();
        hint.textContent = br
          ? !selEstado.value
            ? "Escolha o estado para ver a lista de cidades."
            : m
              ? `📍 ${m[0]} – ${selEstado.value} (${m[1].toFixed(2)}, ${m[2].toFixed(2)})`
              : cidade.value.trim()
                ? "Cidade não encontrada na lista do IBGE para este estado."
                : ""
          : "";
        atualizarInst();
      };
      $("#cad-pais").addEventListener("input", atualizar);
      selEstado.addEventListener("change", () => {
        cidade.value = "";
        atualizar();
      });
      cidade.addEventListener("input", atualizar);
      atualizar();

      const fechar = (valor) => {
        ov.remove();
        resolve(valor);
      };
      ov.addEventListener("click", (e) => {
        if (e.target.closest('[data-cad="fechar"]')) fechar(false);
      });
      if (!obrigatorio) {
        ov.addEventListener("keydown", (e) => {
          if (e.key === "Escape") fechar(false);
        });
      }

      ov.querySelector("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        erro.hidden = true;
        const br = isBrasil();
        const m = achar();
        if (br && !selEstado.value) return mostrarErro("Escolha o estado.");
        if (br && !m) return mostrarErro("Escolha a cidade na lista (as sugestões aparecem ao digitar).");
        if (!selCat.value) return mostrarErro("Escolha a sua categoria.");
        if (selCat.value === "outra" && txtCat.value.trim().length < 2) return mostrarErro("Descreva a sua categoria.");
        // fora do Brasil (ou sem a lista) vale o nome digitado
        const instLivre = !insts.lista.length || !br || instFora.checked;
        if (!instEscolhida && !inst.value.trim()) return mostrarErro("Informe a sua instituição.");
        if (!instEscolhida && !instLivre)
          return mostrarErro("Escolha a instituição na lista (as sugestões aparecem ao digitar) ou marque que ela não está na lista.");
        const dadosCad = {
          nome: $("#cad-nome").value,
          email: $("#cad-email").value,
          pais: br ? "Brasil" : $("#cad-pais").value,
          estado: br ? selEstado.value : txtEstado.value,
          cidade: br ? m[0] : cidade.value,
          lat: br ? m[1] : null,
          lon: br ? m[2] : null,
          categoria: selCat.value,
          categoria_outra: selCat.value === "outra" ? txtCat.value : "",
          instituicao: instEscolhida ? instEscolhida.nome : inst.value,
          instituicao_sigla: instEscolhida ? instEscolhida.sigla : "",
          instituicao_id: instEscolhida ? instEscolhida.id : "",
        };
        const btn = $('[data-cad="salvar"]');
        btn.disabled = true;
        btn.textContent = "Salvando…";
        try {
          const enviado = await api.salvarCadastro(dadosCad);
          showToast(
            enviado ? "Cadastro salvo. Obrigado!" : "Cadastro salvo. O envio ao servidor será feito na próxima abertura com internet.",
            enviado ? "success" : "info",
            4500
          );
          fechar(true);
        } catch (err) {
          btn.disabled = false;
          btn.textContent = obrigatorio ? "Salvar e começar" : "Salvar";
          mostrarErro(String(err));
        }
      });
      function mostrarErro(msg) {
        erro.textContent = msg;
        erro.hidden = false;
      }
      setTimeout(() => (c.nome ? $("#cad-email") : $("#cad-nome")).focus(), 50);
    });
  }
}

export const cadastro = new Cadastro();
