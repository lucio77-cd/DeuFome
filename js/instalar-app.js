// Deu Fome — botão "Baixar o app" (instalar na tela inicial) nas telas do cliente e do painel.
// Cada página põe um <div data-baixar-app></div> (data-rotulo muda o texto do botão) e carrega
// este módulo; ele monta o botão, registra o service worker e trata a instalação.
// A decisão do que mostrar é pura e testada (js/instalar-app-calculo.js).
import { instrucaoInstalacao } from "./instalar-app-calculo.js";
import { linkParaNavegador } from "./nao-perder-pedido.js";
import { lerIndicacao } from "./indicacao-link.js";
import { criar } from "./utils.js";

function estaComoAppInstalado() {
  try {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  } catch (erro) {
    return false;
  }
}

// Para o Chrome oferecer a instalação, a página precisa de um service worker registrado.
// Reaproveitamos o do push (firebase-messaging-sw.js, na raiz): ele não guarda cache de código
// (o fetch dele é só rede), então registrar aqui não serve versão velha nem quebra os avisos —
// o token de push continua sendo pedido só no painel, ao ativar os avisos.
function registrarServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/firebase-messaging-sw.js").catch(() => {
    // Sem service worker o botão continua mostrando a instrução manual.
  });
}

async function copiarLink(botao) {
  // Cliente: entrada do site com o convite (igual ao aviso de login). Painel: a própria página.
  const link = window.location.pathname.startsWith("/painel")
    ? window.location.href : linkParaNavegador(window.location.origin, lerIndicacao());
  try {
    await window.navigator.clipboard.writeText(link);
    botao.textContent = "Link copiado ✓";
  } catch (erro) {
    // Sem permissão de área de transferência: mostra o link para a pessoa copiar na mão.
    const campo = criar("input", { type: "text", value: link, readOnly: true, class: "baixar-app-link" });
    botao.replaceWith(campo);
    campo.focus();
    campo.select();
  }
}

function montarBotao(caixa) {
  const rotulo = caixa.dataset.rotulo || "📲 Baixar o app";
  let eventoInstalacao = null; // beforeinstallprompt guardado; só pode ser usado uma vez

  const botao = criar("button", { class: "btn btn-secundario btn-bloco", type: "button", texto: rotulo });
  const instrucao = criar("div", { class: "baixar-app-instrucao oculto", "aria-live": "polite" });
  caixa.classList.add("baixar-app");
  caixa.replaceChildren(botao, instrucao);

  const estadoAtual = () => instrucaoInstalacao({
    userAgent: window.navigator.userAgent,
    standalone: estaComoAppInstalado(),
    temPrompt: !!eventoInstalacao
  });

  function esconder() {
    caixa.classList.add("oculto");
    caixa.replaceChildren();
  }

  // Já aberto como app instalado: nem mostra o botão.
  if (!estadoAtual().mostrar) return esconder();

  function mostrarInstrucao() {
    const estado = estadoAtual();
    if (!estado.mostrar) return esconder();
    const filhos = [criar("p", { class: "texto-suave", texto: estado.texto })];
    if (estado.tipo === "embutido") {
      const botaoCopiar = criar("button", {
        class: "btn btn-secundario btn-bloco", type: "button", texto: "Copiar link para abrir no navegador"
      });
      botaoCopiar.addEventListener("click", () => copiarLink(botaoCopiar));
      filhos.push(botaoCopiar);
    }
    instrucao.replaceChildren(...filhos);
    instrucao.classList.remove("oculto");
  }

  botao.addEventListener("click", async () => {
    if (!eventoInstalacao) return mostrarInstrucao();
    const evento = eventoInstalacao;
    eventoInstalacao = null; // o prompt só pode ser chamado uma vez por evento
    try {
      await evento.prompt();
      const escolha = await evento.userChoice;
      if (escolha && escolha.outcome === "accepted") {
        botao.disabled = true;
        botao.textContent = "Instalando o app…";
        instrucao.classList.add("oculto");
        return; // o appinstalled esconde a caixa quando terminar
      }
    } catch (erro) { /* janela não abriu: cai na instrução manual abaixo */ }
    // Recusou ou a janela falhou: mostra o caminho manual, sem insistir com outra janela.
    mostrarInstrucao();
  });

  window.addEventListener("beforeinstallprompt", (evento) => {
    evento.preventDefault(); // segura a janela do navegador para abrir no toque do botão
    eventoInstalacao = evento;
    instrucao.classList.add("oculto");
  });

  window.addEventListener("appinstalled", () => {
    eventoInstalacao = null;
    esconder();
  });
}

registrarServiceWorker();
document.querySelectorAll("[data-baixar-app]").forEach(montarBotao);
