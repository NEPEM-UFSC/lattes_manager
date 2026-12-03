// Cadastro de usuários (obrigatório na primeira abertura): nome, e-mail e localização.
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
    } else {
      // abertura do app: atualiza versão e último uso no servidor (silencioso)
      api.registrarUso().catch(() => {});
    }
  }

  /** Abre a tela. Obrigatória: sem botão de fechar. Resolve quando o cadastro é salvo (ou fechado). */
  async open({ obrigatorio = false } = {}) {
    const [info, perfil, dados] = await Promise.all([
      api.getCadastro().catch(() => null),
      obrigatorio ? api.getLattesProfile().catch(() => null) : Promise.resolve(null),
      municipios(),
    ]);
    const c = info?.cadastro || {
      nome: perfil?.nome || "",
      email: perfil?.email || "",
      pais: "Brasil",
      estado: "",
      cidade: "",
    };
    const estados = dados?.estados || {};
    const paises = nomesPaises();

    return new Promise((resolve) => {
      const ov = document.createElement("div");
      ov.className = "modal-overlay cad-overlay";
      ov.innerHTML = `
        <form class="modal-dialog cad-dialog" role="dialog" aria-modal="true" aria-labelledby="cad-title" novalidate>
          <header class="modal-header">
            <h2 class="modal-title" id="cad-title">${obrigatorio ? "👋 Bem-vindo! Conte quem você é" : "Meu cadastro"}</h2>
            ${obrigatorio ? "" : `<button type="button" class="btn-close-modal" data-cad="fechar" aria-label="Fechar">&times;</button>`}
          </header>
          <div class="modal-body">
            <p class="cad-intro">${
              obrigatorio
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
            <p class="cad-privacy">🔒 Enviamos seu nome, e-mail, cidade, a versão do app e o sistema (Windows/macOS/Linux) ao servidor do projeto (NEPEM/UFSC), a cada abertura, só para saber quem usa o app e em qual versão. Nada do seu currículo nem dos comprovantes é enviado, e os dados não são compartilhados (só totais anônimos, sem nomes, aparecem em Sobre › Usuários). Para corrigir, use Sobre › Meu cadastro; para pedir a exclusão, escreva ao desenvolvedor (contatos em Sobre).</p>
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
        const dadosCad = {
          nome: $("#cad-nome").value,
          email: $("#cad-email").value,
          pais: br ? "Brasil" : $("#cad-pais").value,
          estado: br ? selEstado.value : txtEstado.value,
          cidade: br ? m[0] : cidade.value,
          lat: br ? m[1] : null,
          lon: br ? m[2] : null,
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
