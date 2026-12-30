// Deu Fome — aviso de navegador embutido nas telas de login do cliente.
// Quem abre o link pelo Instagram/WhatsApp/Facebook cai num navegador interno do aplicativo, onde o
// Google costuma bloquear o login. Aqui mostramos a saída: abrir no navegador (Chrome/Safari) ou
// copiar o link. A detecção em si é pura e testada (js/nao-perder-pedido.js).
import { detectarNavegadorEmbutido, erroPrecisaAbrirNoNavegador, linkParaNavegador } from "./nao-perder-pedido.js";
import { lerIndicacao } from "./indicacao-link.js";
import { criar } from "./utils.js";

function estaComoAppInstalado() {
  try {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  } catch (erro) {
    return false;
  }
}

export function navegadorEmbutidoAtual() {
  return detectarNavegadorEmbutido(window.navigator.userAgent, { standalone: estaComoAppInstalado() });
}

function textoDoAviso(app) {
  const inicio = !app ? "Este navegador pode bloquear o login com o Google. "
    : `Você abriu o Deu Fome ${app === "outro aplicativo" ? "por outro aplicativo" : `pelo ${app}`}, e o Google pode bloquear o login aqui dentro. `;
  return inicio +
    "Antes de montar o pedido (o carrinho não passa para o outro navegador), toque nos três pontinhos (ou em Compartilhar) e escolha “Abrir no navegador” " +
    "(Chrome ou Safari). Se não achar essa opção, copie o link abaixo e cole no navegador.";
}

async function copiarLink(botao) {
  const link = linkParaNavegador(window.location.origin, lerIndicacao());
  try {
    await window.navigator.clipboard.writeText(link);
    botao.textContent = "Link copiado ✓";
  } catch (erro) {
    // Sem permissão de área de transferência: mostra o link para a pessoa copiar na mão.
    const campo = criar("input", { type: "text", value: link, readOnly: true, class: "aviso-navegador-link" });
    botao.replaceWith(campo);
    campo.focus();
    campo.select();
  }
}

// Mostra o aviso logo antes do botão "Entrar com o Google" (uma vez só por tela).
// Retorna true se o aviso está na tela.
export function mostrarAvisoNavegadorEmbutido(botaoEntrar, app) {
  if (!botaoEntrar || !botaoEntrar.parentElement) return false;
  if (botaoEntrar.parentElement.querySelector(".aviso-navegador")) return true;
  const botaoCopiar = criar("button", {
    class: "btn btn-secundario btn-bloco", type: "button", texto: "Copiar link para abrir no navegador"
  });
  botaoCopiar.addEventListener("click", () => copiarLink(botaoCopiar));
  const aviso = criar("div", { class: "mensagem aviso aviso-navegador", role: "alert" },
    criar("p", { texto: textoDoAviso(app) }),
    botaoCopiar);
  botaoEntrar.before(aviso);
  return true;
}

// Chamar ao abrir a tela de login: se já estamos num navegador embutido, o aviso aparece antes
// de a pessoa tentar entrar e bater no bloqueio do Google.
export function avisarSeNavegadorEmbutido(botaoEntrar) {
  const deteccao = navegadorEmbutidoAtual();
  if (deteccao.embutido) mostrarAvisoNavegadorEmbutido(botaoEntrar, deteccao.app);
  return deteccao;
}

// Depois de um erro de login: se o erro é de ambiente/janela bloqueada (ou já sabemos que é
// navegador embutido), mostra a orientação em vez do erro cru. Retorna a mensagem para a tela,
// ou "" quando o erro não é desse tipo (aí quem chama mostra o erro normal).
export function mensagemSePrecisaAbrirNoNavegador(erro, botaoEntrar) {
  if (erro && erro.code === "auth/network-request-failed") return ""; // falta de internet não é bloqueio
  const deteccao = navegadorEmbutidoAtual();
  if (!deteccao.embutido && !erroPrecisaAbrirNoNavegador(erro)) return "";
  mostrarAvisoNavegadorEmbutido(botaoEntrar, deteccao.app);
  return "O login com o Google foi bloqueado neste navegador. Abra o Deu Fome no Chrome ou no Safari, como explicado acima, e tente de novo.";
}
