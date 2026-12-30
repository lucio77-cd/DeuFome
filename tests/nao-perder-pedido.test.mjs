// Deu Fome — testes do pacote "não perder pedido" (js/nao-perder-pedido.js).
// Rodar: node --test tests/nao-perder-pedido.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as N from "../js/nao-perder-pedido.js";

// User-agents de exemplo, no formato que cada aplicativo/navegador manda de verdade.
const UA = {
  instagramAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-A155M Build/UP1A.231005.007; wv) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 Instagram 312.0.0.46.110 Android",
  instagramIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Mobile/15E148 Instagram 312.0.0.33.111 (iPhone15,2; iOS 17_4; pt_BR)",
  facebookIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/452.0.0.40.111;FBBV/567890123]",
  facebookAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-A155M Build/UP1A.231005.007; wv) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/452.0.0.40.111;]",
  whatsappAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-A155M Build/UP1A.231005.007; wv) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 WhatsApp/2.24.5.78",
  webviewIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Mobile/15E148",
  webviewAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-A155M Build/UP1A.231005.007; wv) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-A155M) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36",
  safariIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  chromeIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1",
  chromeDesktop:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
};

test("detecta Instagram, Facebook e WhatsApp pelo nome no user-agent", () => {
  assert.deepEqual(N.detectarNavegadorEmbutido(UA.instagramAndroid), { embutido: true, app: "Instagram" });
  assert.deepEqual(N.detectarNavegadorEmbutido(UA.instagramIOS), { embutido: true, app: "Instagram" });
  assert.deepEqual(N.detectarNavegadorEmbutido(UA.facebookIOS), { embutido: true, app: "Facebook" });
  assert.deepEqual(N.detectarNavegadorEmbutido(UA.facebookAndroid), { embutido: true, app: "Facebook" });
  assert.deepEqual(N.detectarNavegadorEmbutido(UA.whatsappAndroid), { embutido: true, app: "WhatsApp" });
});

test("detecta webview genérica do iOS (sem Safari) e do Android (marca wv)", () => {
  assert.equal(N.detectarNavegadorEmbutido(UA.webviewIOS).embutido, true);
  assert.equal(N.detectarNavegadorEmbutido(UA.webviewAndroid).embutido, true);
});

test("não acusa Chrome Android, Safari iOS, Chrome iOS nem Chrome de computador", () => {
  for (const ua of [UA.chromeAndroid, UA.safariIOS, UA.chromeIOS, UA.chromeDesktop]) {
    assert.deepEqual(N.detectarNavegadorEmbutido(ua), { embutido: false, app: "" }, ua);
  }
});

test("app instalado (standalone) não é acusado como webview do iOS", () => {
  assert.equal(N.detectarNavegadorEmbutido(UA.webviewIOS, { standalone: true }).embutido, false);
  // Mas aplicativo conhecido continua detectado mesmo com standalone.
  assert.equal(N.detectarNavegadorEmbutido(UA.instagramIOS, { standalone: true }).embutido, true);
});

test("user-agent vazio ou ausente não é navegador embutido", () => {
  for (const ua of ["", null, undefined]) {
    assert.deepEqual(N.detectarNavegadorEmbutido(ua), { embutido: false, app: "" });
  }
});

test("erro de ambiente pede abrir no navegador; pop-up bloqueado e erro comum, não", () => {
  assert.equal(N.erroPrecisaAbrirNoNavegador({ code: "auth/popup-blocked" }), false);
  assert.equal(N.erroPrecisaAbrirNoNavegador({ code: "auth/operation-not-supported-in-this-environment" }), true);
  assert.equal(N.erroPrecisaAbrirNoNavegador({ code: "auth/web-storage-unsupported" }), true);
  assert.equal(N.erroPrecisaAbrirNoNavegador({ message: "Error 403: disallowed_useragent" }), true);
  assert.equal(N.erroPrecisaAbrirNoNavegador({ code: "auth/network-request-failed" }), false);
  assert.equal(N.erroPrecisaAbrirNoNavegador({ code: "auth/popup-closed-by-user" }), false);
  assert.equal(N.erroPrecisaAbrirNoNavegador(null), false);
});

const pedido = (status) => ({ status });

test("alerta toca só enquanto houver pedido novo", () => {
  assert.equal(N.deveTocarAlerta([pedido("novo")]), true);
  assert.equal(N.deveTocarAlerta([pedido("preparando"), pedido("novo")]), true);
  assert.equal(N.deveTocarAlerta([pedido("preparando")]), false);
  assert.equal(N.deveTocarAlerta([pedido("saiu_para_entrega"), pedido("entregue")]), false);
  assert.equal(N.deveTocarAlerta([]), false);
  assert.equal(N.deveTocarAlerta(null), false);
  assert.equal(N.contarPedidosNovos([pedido("novo"), pedido("novo"), pedido("preparando")]), 2);
});

test("ação do alerta: iniciar, manter, parar ou nada", () => {
  assert.equal(N.acaoAlerta([pedido("novo")], false), "iniciar");
  assert.equal(N.acaoAlerta([pedido("novo")], true), "manter");
  assert.equal(N.acaoAlerta([pedido("preparando")], true), "parar");
  assert.equal(N.acaoAlerta([], true), "parar");
  assert.equal(N.acaoAlerta([], false), "nada");
});

test("link para o navegador vai para a entrada do site e leva o convite", () => {
  assert.equal(N.linkParaNavegador("https://x.app", ""), "https://x.app/");
  assert.equal(N.linkParaNavegador("https://x.app", "ABCDEF0123"), "https://x.app/?ref=ABCDEF0123");
});
