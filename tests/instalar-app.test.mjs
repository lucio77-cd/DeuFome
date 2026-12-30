// Deu Fome — testes do botão "Baixar o app" (js/instalar-app-calculo.js) e do estado do
// botão "Ativar som" (js/nao-perder-pedido.js).
// Rodar: node --test tests/instalar-app.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { instrucaoInstalacao } from "../js/instalar-app-calculo.js";
import { estadoBotaoSom } from "../js/nao-perder-pedido.js";

const UA = {
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-A155M) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36",
  safariIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
  chromeIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1",
  instagramAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-A155M Build/UP1A.231005.007; wv) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 Instagram 312.0.0.46.110 Android",
  whatsappIOS:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Mobile/15E148 WhatsApp/24.5.78",
  chromeDesktop:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
};

test("app já instalado (standalone) esconde o botão, mesmo com prompt", () => {
  for (const ua of [UA.chromeAndroid, UA.safariIOS]) {
    assert.deepEqual(
      instrucaoInstalacao({ userAgent: ua, standalone: true, temPrompt: true }),
      { mostrar: false, tipo: "oculto", texto: "" });
  }
});

test("navegador embutido orienta abrir no navegador antes de baixar", () => {
  const insta = instrucaoInstalacao({ userAgent: UA.instagramAndroid });
  assert.equal(insta.mostrar, true);
  assert.equal(insta.tipo, "embutido");
  assert.match(insta.texto, /pelo Instagram/);
  assert.match(insta.texto, /Abrir no navegador/);

  const whats = instrucaoInstalacao({ userAgent: UA.whatsappIOS });
  assert.equal(whats.tipo, "embutido");
  assert.match(whats.texto, /pelo WhatsApp/);
});

test("com prompt do navegador, o botão instala direto (sem instrução)", () => {
  assert.deepEqual(
    instrucaoInstalacao({ userAgent: UA.chromeAndroid, temPrompt: true }),
    { mostrar: true, tipo: "prompt", texto: "" });
  assert.equal(instrucaoInstalacao({ userAgent: UA.chromeDesktop, temPrompt: true }).tipo, "prompt");
});

test("iPhone/iPad sem prompt: Compartilhar → Adicionar à Tela de Início", () => {
  for (const ua of [UA.safariIOS, UA.chromeIOS]) {
    const r = instrucaoInstalacao({ userAgent: ua });
    assert.equal(r.tipo, "ios", ua);
    assert.match(r.texto, /Compartilhar/);
    assert.match(r.texto, /Adicionar à Tela de Início/);
  }
});

test("Android sem prompt: três pontinhos → Instalar app", () => {
  const r = instrucaoInstalacao({ userAgent: UA.chromeAndroid });
  assert.equal(r.tipo, "android");
  assert.match(r.texto, /três pontinhos/);
  assert.match(r.texto, /Instalar app/);
});

test("computador sem prompt: instrução pelo menu do navegador", () => {
  const r = instrucaoInstalacao({ userAgent: UA.chromeDesktop });
  assert.equal(r.mostrar, true);
  assert.equal(r.tipo, "outro");
  assert.match(r.texto, /Instalar app/);
  // Sem user-agent também mostra o botão com instrução genérica, nunca some.
  assert.equal(instrucaoInstalacao({}).mostrar, true);
  assert.equal(instrucaoInstalacao().tipo, "outro");
});

test("botão de som: só 'running' é ativado; o resto pede toque", () => {
  assert.deepEqual(estadoBotaoSom("running"),
    { ativo: true, desabilitado: false, rotulo: "🔊 Som ativado — toque para testar" });
  for (const estado of ["suspended", "interrupted", "closed", null, undefined, ""]) {
    const r = estadoBotaoSom(estado);
    assert.equal(r.ativo, false, String(estado));
    assert.equal(r.desabilitado, false, String(estado));
    assert.match(r.rotulo, /Som desligado — toque para ativar/);
  }
});

test("botão de som sem suporte a áudio fica desabilitado e explica", () => {
  const r = estadoBotaoSom(null, false);
  assert.equal(r.ativo, false);
  assert.equal(r.desabilitado, true);
  assert.match(r.rotulo, /não toca som/);
});

// Ligação com a tela: o pacote 1 passou nos testes com o aviso fora do caminho real.
// Aqui conferimos que cada página tem o lugar do botão E carrega o módulo que o monta.
test("páginas com botão de baixar carregam o módulo e têm o lugar do botão", () => {
  const paginas = ["index.html", "restaurante.html", "painel/index.html", "painel/pedidos.html"];
  for (const pagina of paginas) {
    const html = readFileSync(new URL(`../${pagina}`, import.meta.url), "utf8");
    assert.match(html, /data-baixar-app/, `${pagina}: falta o lugar do botão`);
    assert.match(html, /js\/instalar-app\.js/, `${pagina}: falta o módulo instalar-app.js`);
    assert.match(html, /rel="manifest"/, `${pagina}: falta o manifest`);
  }
});

test("painel de pedidos tem o botão Ativar som ligado no pedidos-painel.js", () => {
  const html = readFileSync(new URL("../painel/pedidos.html", import.meta.url), "utf8");
  assert.match(html, /id="btnSom"/);
  const js = readFileSync(new URL("../js/pedidos-painel.js", import.meta.url), "utf8");
  assert.match(js, /\$\("#btnSom"\)\.addEventListener\("click"/);
  assert.match(js, /estadoBotaoSom\(/);
});

test("service worker de instalar não guarda cache de código", () => {
  const sw = readFileSync(new URL("../firebase-messaging-sw.js", import.meta.url), "utf8");
  assert.match(sw, /addEventListener\("fetch"/);
  assert.doesNotMatch(sw, /caches\.(open|match|put)/);
  assert.doesNotMatch(sw, /\.respondWith\(/);
});

test("copiar link no lado do cliente leva à entrada com o convite, não à página atual", () => {
  const js = readFileSync(new URL("../js/instalar-app.js", import.meta.url), "utf8");
  assert.match(js, /linkParaNavegador\(window\.location\.origin, lerIndicacao\(\)\)/);
});
