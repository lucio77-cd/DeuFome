// Deu Fome — lógica pura do pacote "não perder pedido" (sem window/document: dá para testar no Node).
// 1) Detecta navegador embutido de aplicativo (Instagram, Facebook, WhatsApp, webview), onde o Google
//    costuma bloquear o login. A detecção é conservadora: Chrome Android e Safari iOS normais não entram.
// 2) Decide se o painel deve tocar o alerta sonoro repetido: só enquanto houver pedido com status "novo".

// Aplicativos conhecidos pelo nome que eles mesmos colocam no user-agent.
const APLICATIVOS = [
  { app: "Instagram", padrao: /Instagram/i },
  { app: "WhatsApp", padrao: /WhatsApp/i },
  // Facebook e Messenger: FBAN/FBAV/FB_IAB/FBIOS/FB4A são as marcas dos navegadores internos deles.
  { app: "Facebook", padrao: /FBAN|FBAV|FB_IAB|FBIOS|FB4A|Messenger/i }
];

// Navegadores iOS "de verdade" (têm nome próprio no user-agent e não são webview genérica).
const NAVEGADOR_IOS = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo/i;

// userAgent -> { embutido: boolean, app: string }
// opcoes.standalone: true quando o Deu Fome está aberto como app instalado (tela inicial). Nesse caso a
// webview genérica do iOS não é acusada, porque o app instalado tem o mesmo formato de user-agent.
export function detectarNavegadorEmbutido(userAgent, opcoes = {}) {
  const ua = String(userAgent ?? "");
  if (!ua) return { embutido: false, app: "" };

  for (const { app, padrao } of APLICATIVOS) {
    if (padrao.test(ua)) return { embutido: true, app };
  }

  // Android WebView marca "; wv)" no user-agent; o Chrome normal não tem essa marca.
  if (/;\s*wv\)/i.test(ua)) return { embutido: true, app: "outro aplicativo" };

  // iOS: a webview dentro de aplicativo não traz o token "Safari/"; o Safari de verdade traz.
  const ehIOS = /iPhone|iPad|iPod/i.test(ua);
  if (ehIOS && !opcoes.standalone && /AppleWebKit/i.test(ua) &&
      !/Safari\//i.test(ua) && !NAVEGADOR_IOS.test(ua)) {
    return { embutido: true, app: "outro aplicativo" };
  }

  return { embutido: false, app: "" };
}

// Erros de login que indicam ambiente sem suporte: a orientação certa é "abra no navegador".
// "popup-blocked" fica de fora: no Chrome/Safari normal a saída é permitir pop-ups (mensagemErroFirebase).
const CODIGOS_ABRIR_NO_NAVEGADOR = new Set([
  "auth/operation-not-supported-in-this-environment",
  "auth/web-storage-unsupported"
]);

export function erroPrecisaAbrirNoNavegador(erro) {
  if (!erro) return false;
  if (CODIGOS_ABRIR_NO_NAVEGADOR.has(erro.code || "")) return true;
  // O Google responde "disallowed_useragent" quando recusa login em navegador embutido.
  return /disallowed_useragent|secure browser/i.test(String(erro.message || ""));
}

// Link para levar ao navegador: a porta de entrada do site (nunca a página atual, porque o carrinho fica
// no aparelho e não passa de um navegador para outro). O convite de indicação vai junto.
export function linkParaNavegador(origem, codigoIndicacao) {
  return `${origem}/${codigoIndicacao ? `?ref=${encodeURIComponent(codigoIndicacao)}` : ""}`;
}

export function contarPedidosNovos(pedidos) {
  if (!Array.isArray(pedidos)) return 0;
  return pedidos.filter((p) => p && p.status === "novo").length;
}

// O alerta repetido toca só enquanto houver pedido novo esperando aceite.
export function deveTocarAlerta(pedidos) {
  return contarPedidosNovos(pedidos) > 0;
}

// O que o painel deve fazer com o temporizador do alerta:
// "iniciar" (há pedido novo e o alerta está parado), "manter" (já tocando), "parar" (não há mais
// pedido novo) ou "nada" (sem pedido novo e alerta já parado).
export function acaoAlerta(pedidos, alertaAtivo) {
  const tocar = deveTocarAlerta(pedidos);
  if (tocar && !alertaAtivo) return "iniciar";
  if (tocar && alertaAtivo) return "manter";
  if (!tocar && alertaAtivo) return "parar";
  return "nada";
}

// Estado do botão "Ativar som" do painel, a partir do estado do AudioContext.
// Só "running" é som ligado: "suspended", "interrupted" (iPhone), "closed" ou ainda nem criado
// (null) significam mudo, e o botão tem de pedir o toque. Sem suporte a áudio, não adianta tocar.
export function estadoBotaoSom(estadoAudio, suportado = true) {
  if (!suportado) {
    return { ativo: false, desabilitado: true, rotulo: "🔇 Este navegador não toca som de aviso" };
  }
  if (estadoAudio === "running") {
    // Continua clicável: desabilitar no meio do toque/clique cancela o "click" (e o bipe de teste).
    return { ativo: true, desabilitado: false, rotulo: "🔊 Som ativado — toque para testar" };
  }
  return { ativo: false, desabilitado: false, rotulo: "🔇 Som desligado — toque para ativar" };
}
