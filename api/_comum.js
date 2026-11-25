// Deu Fome — utilidades compartilhadas das funções serverless (/api).
// O nome começa com "_" para a Vercel NÃO expor este arquivo como endereço.

const crypto = require("crypto");
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { getAuth } = require("firebase-admin/auth");
const { waitUntil } = require("@vercel/functions");
const { derivarIdPedido } = require("./_id-pedido");

class ErroPedido extends Error {
  constructor(status, mensagem, extra = {}) {
    super(mensagem);
    this.status = status;
    this.extra = extra;
  }
}

// Chave secreta usada para gerar "hashes" (telefone e IP). Vem da própria conta de serviço,
// então não precisa de variável nova na Vercel.
let segredo = "";
let credencialAtual = null;

function iniciarFirebase() {
  if (segredo && getApps().length) return getFirestore();
  let credencial;
  try {
    credencial = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || "");
  } catch (erro) {
    throw new ErroPedido(500, "Servidor sem configuração: a variável FIREBASE_SERVICE_ACCOUNT está ausente ou inválida.");
  }
  if (credencial.private_key) credencial.private_key = credencial.private_key.replace(/\\n/g, "\n");
  if (!credencial.private_key) {
    throw new ErroPedido(500, "Servidor sem configuração: a variável FIREBASE_SERVICE_ACCOUNT está ausente ou inválida.");
  }
  segredo = credencial.private_key;
  credencialAtual = cert(credencial);
  if (!getApps().length) initializeApp({ credential: credencialAtual });
  return getFirestore();
}

// Token de acesso do Google (conta de serviço) para chamar APIs REST do projeto, como criar o banco no primeiro acesso.
async function tokenDeAcesso() {
  if (!credencialAtual || typeof credencialAtual.getAccessToken !== "function") {
    throw new ErroPedido(500, "Servidor sem configuração.");
  }
  return (await credencialAtual.getAccessToken()).access_token;
}

// HMAC com a chave secreta: quem copiar o banco não consegue descobrir o telefone/IP por força bruta
function hash(valor) {
  if (!segredo) throw new ErroPedido(500, "Servidor sem configuração.");
  return crypto.createHmac("sha256", segredo).update(String(valor)).digest("hex");
}

// Código público do pedido (o que vai na URL de acompanhamento), gerado aqui e não no aparelho do cliente.
// A mesma chave de reenvio dá sempre o mesmo código, então reenviar não duplica o pedido.
function idPublicoDoPedido(restauranteId, chave) {
  if (!segredo) throw new ErroPedido(500, "Servidor sem configuração.");
  return derivarIdPedido(segredo, restauranteId, chave);
}

// Roda uma tarefa de segundo plano (ex.: push) sem atrasar a resposta ao cliente.
// Na Vercel usa waitUntil: volta na hora e a função fica viva até a tarefa terminar, mesmo depois da resposta.
// Se o ambiente não oferecer waitUntil, esta função espera a tarefa terminar (quem chama deve responder
// só depois): fica mais lento, mas nenhum aviso se perde. Chame ANTES de enviar a resposta HTTP.
async function emSegundoPlano(tarefa) {
  const promessa = Promise.resolve(tarefa).catch((erro) => console.error("segundo plano:", erro && erro.message));
  let temWaitUntil = false;
  try {
    const contexto = globalThis[Symbol.for("@vercel/request-context")];
    temWaitUntil = typeof (contexto && contexto.get && contexto.get() && contexto.get().waitUntil) === "function";
  } catch (erro) { /* sem contexto da Vercel */ }
  if (temWaitUntil) waitUntil(promessa);
  else await promessa;
}

// ---------- Quem está chamando (painel do restaurante) ----------
// O gestor (único) é o UID gravado em config/gestor no primeiro acesso (api/instalar.js). Nada fixo no código.

// Confere o login (token do Firebase Auth enviado em "Authorization: Bearer ...") e devolve o UID.
async function usuarioDaRequisicao(req) {
  const m = /^Bearer (.+)$/.exec(String((req.headers || {}).authorization || ""));
  if (!m) throw new ErroPedido(401, "Entre na conta do restaurante para continuar.");
  try {
    return (await getAuth().verifyIdToken(m[1])).uid;
  } catch (erro) {
    throw new ErroPedido(401, "Sua sessão expirou. Entre de novo no painel.");
  }
}

// ---------- Quem está pedindo (cliente) ----------
// O cliente PRECISA estar logado com o Google (Firebase Auth) para fazer pedido: o navegador manda o token em
// "Authorization: Bearer ...". Exigimos o provedor google.com e e-mail verificado, para não aceitar contas
// anônimas nem as contas de e-mail/senha do painel. Devolve só o UID: e-mail e nome do Google NÃO são gravados nos pedidos.
async function clienteDaRequisicao(req) {
  const m = /^Bearer (.+)$/.exec(String((req.headers || {}).authorization || ""));
  if (!m) throw new ErroPedido(401, "Entre com a sua conta Google para fazer o pedido.", { codigo: "login_necessario" });
  let token;
  try {
    token = await getAuth().verifyIdToken(m[1]);
  } catch (erro) {
    throw new ErroPedido(401, "Sua sessão expirou. Entre de novo com o Google.", { codigo: "login_necessario" });
  }
  const provedor = token.firebase && token.firebase.sign_in_provider;
  if (provedor !== "google.com" || token.email_verified !== true) {
    throw new ErroPedido(403, "Para pedir, entre com uma conta Google.", { codigo: "login_necessario" });
  }
  return { uid: token.uid };
}

// Só o gestor do restaurante (UID gravado em config/gestor) e só em restaurante que existe.
async function exigirGestor(db, uid, restauranteId) {
  const [gestor, rest] = await Promise.all([
    db.collection("config").doc("gestor").get(),
    db.collection("restaurantes").doc(restauranteId).get()
  ]);
  if (!gestor.exists || gestor.data().uid !== uid || !rest.exists) {
    throw new ErroPedido(403, "Esta conta não tem permissão neste restaurante.");
  }
}

// IP do cliente. Na Vercel, x-vercel-forwarded-for / x-forwarded-for são definidos pela própria Vercel.
function ipDoCliente(req) {
  const h = req.headers || {};
  const vercel = String(h["x-vercel-forwarded-for"] || "").split(",")[0].trim();
  const real = String(h["x-real-ip"] || "").trim();
  const encaminhado = String(h["x-forwarded-for"] || "").split(",")[0].trim();
  return vercel || real || encaminhado || (req.socket && req.socket.remoteAddress) || "desconhecido";
}

// https://dominio do site (para o link da notificação). Retorna "" se o host for estranho.
// Se a variável SITE_URL (ex.: https://deufome.vercel.app) existir na Vercel, ela vale sempre: o link do aviso
// não depende de cabeçalho enviado por quem faz a requisição.
function origemDe(req) {
  const fixa = String(process.env.SITE_URL || "").trim().replace(/\/+$/, "");
  if (/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(fixa)) return fixa;
  const h = req.headers || {};
  const host = String(h["x-forwarded-host"] || h.host || "").split(",")[0].trim();
  return /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host) ? `https://${host}` : "";
}

function texto(valor, campo, min, max) {
  const t = String(valor == null ? "" : valor)
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length < min || t.length > max) throw new ErroPedido(400, `Verifique o campo: ${campo}.`);
  return t;
}

function lerCorpo(req) {
  const corpo = req.body;
  if (corpo && typeof corpo === "object") return corpo;
  if (typeof corpo === "string") {
    try { return JSON.parse(corpo); } catch (erro) { return {}; }
  }
  return {};
}

function moeda(centavos) {
  return "R$ " + (Number(centavos || 0) / 100).toFixed(2).replace(".", ",");
}

const TOKENS_INVALIDOS = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];

// Envia uma notificação push para os aparelhos cadastrados do restaurante.
// NUNCA lança erro: se o aviso falhar, o pedido já foi gravado e segue normalmente.
async function enviarAviso(db, restauranteId, titulo, mensagem, origem) {
  const tarefa = (async () => {
    // Os 20 aparelhos mais recentes: tokens velhos e esquecidos não ocupam o lugar dos ativos
    const snap = await db.collection("restaurantes").doc(restauranteId).collection("dispositivos")
      .orderBy("atualizadoEm", "desc").limit(20).get();
    const docs = snap.docs.filter((d) => typeof d.data().token === "string" && d.data().token);
    if (!docs.length) return;
    const webpush = {
      notification: { title: titulo, body: mensagem, tag: "deufome-pedido", renotify: true, requireInteraction: true, icon: "/icones/icone-192.png" }
    };
    if (origem) webpush.fcmOptions = { link: `${origem}/painel/pedidos` };
    const resposta = await getMessaging().sendEachForMulticast({ tokens: docs.map((d) => d.data().token), webpush });
    const apagar = [];
    resposta.responses.forEach((r, i) => {
      if (!r.success && r.error && TOKENS_INVALIDOS.includes(r.error.code)) apagar.push(docs[i].ref.delete());
    });
    await Promise.all(apagar);
  })();
  const limite = new Promise((resolve) => setTimeout(resolve, 5000));
  try {
    await Promise.race([tarefa, limite]);
  } catch (erro) {
    console.error("enviarAviso:", erro && erro.message);
  }
}

// Limite de tentativas por janela de tempo (ex.: 20 conferências de cupom a cada 10 min por IP).
// Guarda o contador em _limites/{chave} (só o servidor lê e grava). Estourou -> erro 429.
async function limitarPorJanela(db, chave, maximo, janelaMs, mensagem) {
  const ref = db.collection("_limites").doc(chave);
  await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const agora = Date.now();
    let inicio = agora;
    let contagem = 1;
    if (snap.exists) {
      const atual = snap.data();
      if (agora - Number(atual.janelaInicio) < janelaMs) {
        inicio = Number(atual.janelaInicio);
        contagem = Number(atual.contagem) + 1;
        if (contagem > maximo) throw new ErroPedido(429, mensagem);
      }
    }
    t.set(ref, { janelaInicio: inicio, contagem, atualizadoEm: FieldValue.serverTimestamp(), expiraEm: expiraEm() });
  });
}

// Só CONFERE (sem contar) se a chave já estourou o limite na janela atual. Estourou -> erro 429.
// Usado quando só as tentativas que FALHAM devem contar (ex.: chutes de cupom).
async function janelaEsgotada(db, chave, maximo, janelaMs, mensagem) {
  const snap = await db.collection("_limites").doc(chave).get();
  if (!snap.exists) return;
  const atual = snap.data();
  if (Date.now() - Number(atual.janelaInicio) < janelaMs && Number(atual.contagem) >= maximo) {
    throw new ErroPedido(429, mensagem);
  }
}

// Data em que o controle de abuso pode ser apagado (1 dia). Ative a política de TTL do Firestore no campo "expiraEm"
// da coleção _limites (veja o README) para o banco limpar esses documentos sozinho.
function expiraEm() {
  return new Date(Date.now() + 24 * 60 * 60 * 1000);
}

module.exports = {
  ErroPedido, iniciarFirebase, tokenDeAcesso, hash, idPublicoDoPedido, emSegundoPlano, limitarPorJanela, janelaEsgotada, expiraEm,
  usuarioDaRequisicao, clienteDaRequisicao, exigirGestor,
  ipDoCliente, origemDe, texto, lerCorpo, moeda, enviarAviso
};
