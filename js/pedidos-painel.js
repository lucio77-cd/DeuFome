// Deu Fome — pedidos recebidos pelo restaurante, em tempo real.
// "Em andamento" é escutado ao vivo; o histórico (pedidos encerrados) é carregado por dia.
// A tela só mostra/esconde; quem protege os dados é o firestore.rules.
import { auth, db } from "./firebase-config.js";
import { restauranteUnico, contaGestora } from "./restaurante-unico.js";
import { $, criar, formatarMoeda, formatarDataHora, formatarTelefone, ROTULO_STATUS, STATUS_PEDIDO, executar, mensagemErroFirebase, toast, chamarApi } from "./utils.js";
import { suportado, permissao, ativar, desativar, sincronizar } from "./notificacoes.js";
import { acaoAlerta, deveTocarAlerta, estadoBotaoSom } from "./nao-perder-pedido.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, getDocs, limit, onSnapshot, orderBy, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const lista = $("#lista");
const listaHistorico = $("#listaHistorico");
const FUSO = "America/Sao_Paulo";

// Próximo passo de cada status (cancelar é um botão à parte). Os status internos são os mesmos
// na retirada; só os textos mudam (o cliente busca no balcão em vez de receber em casa).
const PROXIMO = {
  novo: { status: STATUS_PEDIDO.PREPARANDO, rotulo: "Aceitar e preparar" },
  preparando: { status: STATUS_PEDIDO.SAIU, rotulo: "Saiu para entrega" },
  saiu_para_entrega: { status: STATUS_PEDIDO.ENTREGUE, rotulo: "Marcar como entregue" }
};
const PROXIMO_RETIRADA = {
  novo: { status: STATUS_PEDIDO.PREPARANDO, rotulo: "Aceitar e preparar" },
  preparando: { status: STATUS_PEDIDO.SAIU, rotulo: "Pronto para retirar" },
  saiu_para_entrega: { status: STATUS_PEDIDO.ENTREGUE, rotulo: "Marcar como retirado" }
};
const ROTULO_RETIRADA = {
  novo: "Novo", preparando: "Preparando", saiu_para_entrega: "Pronto p/ retirar",
  entregue: "Retirado", cancelado: "Cancelado"
};
const EM_ANDAMENTO = [STATUS_PEDIDO.NOVO, STATUS_PEDIDO.PREPARANDO, STATUS_PEDIDO.SAIU];
const SELO = { novo: "selo-aviso", preparando: "", saiu_para_entrega: "", entregue: "selo-ok", cancelado: "selo-erro" };
const FORMAS = { dinheiro: "Dinheiro", cartao: "Cartão (maquininha)", pix: "Pix" };

let carga = 0;          // descarta respostas antigas ao trocar de conta
let escutaId = 0;       // descarta respostas antigas ao trocar de restaurante
let historicoId = 0;    // descarta respostas antigas do histórico
let cancelarEscuta = null;
let restauranteAtual = "";
let pedidos = [];       // só os em andamento
let primeiraCarga = true;
let avisosAtivos = false;

// Data de hoje no fuso de Brasília (AAAA-MM-DD)
// Desconto do cupom neste pedido (pedidos novos separam cupom e pontos; os antigos só têm descontoCentavos)
function descontoDoCupom(p) {
  return Number.isFinite(p.descontoCupomCentavos) ? p.descontoCupomCentavos : (p.descontoCentavos || 0) - (p.descontoPontosCentavos || 0);
}

function hoje() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: FUSO }).format(new Date());
}

function pararEscuta() {
  escutaId++;
  historicoId++;
  pararAlertaPedidos();
  if (cancelarEscuta) cancelarEscuta();
  cancelarEscuta = null;
  restauranteAtual = "";
  pedidos = [];
  avisosAtivos = false;
}

// ---------- Alerta sonoro de pedido novo (repete até aceitar) ----------
// Um bipe só passa batido numa cozinha. Enquanto houver pedido com status "novo", o painel toca
// 3 bipes curtos a cada 5 segundos (e vibra no celular). Aceitou/cancelou o último novo, para sozinho.
// A decisão de tocar/parar é pura e testada (js/nao-perder-pedido.js).
const INTERVALO_ALERTA_MS = 5000;
let alertaTimer = null;
let ultimoToqueAlerta = 0;

// Um único AudioContext reaproveitado: criar um novo a cada bipe vaza recurso (o navegador limita a quantidade)
let audio = null;
let audioLiberado = false; // true depois do primeiro toque que destravou o som

function contextoAudio() {
  const Contexto = window.AudioContext || window.webkitAudioContext;
  if (!Contexto) return null;
  // Contexto fechado não reabre: cria outro, senão o som nunca volta.
  if (audio && audio.state === "closed") { audio = null; audioLiberado = false; }
  if (!audio) {
    audio = new Contexto();
    // Se o som voltar a ficar suspenso/interrompido (iPhone, ligação, tela bloqueada),
    // o botão volta a pedir ativação em vez de fingir que está ligado.
    audio.addEventListener("statechange", () => {
      if (audio && audio.state !== "running") audioLiberado = false;
      atualizarBotaoSom();
    });
  }
  return audio;
}

// Botão "Ativar som": mostra o estado real do áudio. Sem toque, o navegador deixa o painel
// mudo e nada avisava; agora quem está na cozinha vê e ativa com um toque.
function atualizarBotaoSom() {
  const botao = $("#btnSom");
  if (!botao) return;
  const suportado = !!(window.AudioContext || window.webkitAudioContext);
  const estado = estadoBotaoSom(audio ? audio.state : null, suportado);
  botao.textContent = estado.rotulo;
  botao.disabled = estado.desabilitado;
  botao.setAttribute("aria-pressed", estado.ativo ? "true" : "false");
}

function pararAlertaPedidos() {
  if (alertaTimer !== null) clearInterval(alertaTimer);
  alertaTimer = null;
  try { if (navigator.vibrate) navigator.vibrate(0); } catch (erro) { /* sem vibração neste aparelho */ }
}

// Um ciclo do alerta: 3 bipes curtos. Se o navegador ainda não liberou o áudio (ninguém tocou na tela),
// não agenda nada: o primeiro toque chama liberarAudio(), que toca na hora se houver pedido esperando.
function tocarCicloAlerta() {
  if (!deveTocarAlerta(pedidos)) return;
  const agora = Date.now();
  if (agora - ultimoToqueAlerta < 2000) return; // evita ciclo dobrado (toque + temporizador juntos)
  try {
    const ctx = contextoAudio();
    if (!ctx) return;
    if (ctx.state !== "running") { // "suspended" ou "interrupted" (iPhone, após ligação ou tela bloqueada)
      ctx.resume().then(() => { if (ctx.state === "running") tocarCicloAlerta(); }).catch(() => {});
      return;
    }
    ultimoToqueAlerta = agora;
    tocarBipes(ctx, [880, 880, 1174]);
    try { if (navigator.vibrate) navigator.vibrate([250, 120, 250, 120, 250]); } catch (erro) { /* idem */ }
  } catch (erro) { /* o navegador pode bloquear som sem toque na tela */ }
}

function tocarBipes(ctx, frequencias) {
  frequencias.forEach((frequencia, i) => {
    const inicio = ctx.currentTime + i * 0.35;
    const oscilador = ctx.createOscillator();
    const volume = ctx.createGain();
    oscilador.connect(volume);
    volume.connect(ctx.destination);
    oscilador.frequency.value = frequencia;
    volume.gain.setValueAtTime(0.0001, inicio);
    volume.gain.exponentialRampToValueAtTime(0.18, inicio + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.24);
    oscilador.start(inicio);
    oscilador.stop(inicio + 0.26);
  });
}

// Liga/desliga o temporizador conforme os pedidos em andamento. Chamado a cada desenho da lista,
// então pedido novo já presente ao abrir o painel também alerta, e aceitar o último para o som.
function atualizarAlertaPedidos() {
  const acao = acaoAlerta(pedidos, alertaTimer !== null);
  if (acao === "iniciar") {
    tocarCicloAlerta();
    alertaTimer = setInterval(() => {
      if (!deveTocarAlerta(pedidos)) { pararAlertaPedidos(); return; }
      tocarCicloAlerta();
    }, INTERVALO_ALERTA_MS);
  } else if (acao === "parar") {
    pararAlertaPedidos();
  }
}

// O navegador só libera som depois de um toque do usuário. Preparamos o áudio no primeiro toque em
// qualquer lugar do painel e, se já houver pedido novo esperando, o alerta toca assim que liberar.
async function liberarAudio() {
  try {
    const ctx = contextoAudio();
    if (!ctx) { atualizarBotaoSom(); return; }
    if (ctx.state !== "running") await ctx.resume();
    // Só no destravamento: depois disso quem toca é o temporizador, não cada clique no painel.
    if (ctx.state === "running" && !audioLiberado) {
      audioLiberado = true;
      tocarCicloAlerta(); // pedido novo já esperando: o alerta toca assim que o som libera
    }
  } catch (erro) { /* sem áudio neste navegador */ }
  atualizarBotaoSom();
}
["pointerdown", "keydown"].forEach((nome) => window.addEventListener(nome, liberarAudio, { passive: true }));

// Toque no botão: libera o áudio e confirma com um bipe (se houver pedido novo esperando,
// quem toca é o alerta repetido, via liberarAudio). Se não liberar, o botão continua pedindo
// ativação e o aviso diz a saída, em vez de fingir que ligou.
$("#btnSom").addEventListener("click", async () => {
  await liberarAudio();
  const ctx = audio;
  if (ctx && ctx.state === "running") {
    if (!deveTocarAlerta(pedidos)) tocarBipes(ctx, [880]);
    toast("Som ativado. Pedido novo vai apitar até você aceitar.", "sucesso");
  } else {
    toast("Não consegui ativar o som neste navegador. Toque de novo ou recarregue a página.", "erro");
  }
  atualizarBotaoSom();
});
atualizarBotaoSom();
// Voltou para a aba/app: confere o estado de verdade (o iPhone pode ter interrompido o áudio).
document.addEventListener("visibilitychange", () => { if (!document.hidden) atualizarBotaoSom(); });

const milissegundos = (p) => (p.criadoEm && typeof p.criadoEm.toMillis === "function" ? p.criadoEm.toMillis() : 0);

function cartao(p) {
  const retirada = p.tipo === "retirada"; // pedido antigo, sem o campo, é entrega
  const proximo = (retirada ? PROXIMO_RETIRADA : PROXIMO)[p.status];
  const itens = Array.isArray(p.itens) ? p.itens : [];
  const cliente = p.cliente || {};
  const entrega = p.entrega || {};
  const pagamento = p.pagamento || {};
  const telefone = String(cliente.telefone || "");
  const troco = pagamento.forma === "dinheiro" && pagamento.trocoParaCentavos
    ? ` · troco para ${formatarMoeda(pagamento.trocoParaCentavos)}` : "";
  const pediuCancelar = p.cancelamentoSolicitado === true && EM_ANDAMENTO.includes(p.status);

  return criar("article", { class: "card pedido-cartao" + (p.status === STATUS_PEDIDO.NOVO ? " pedido-novo" : "") },
    criar("div", { class: "pedido-cabecalho" },
      criar("strong", { texto: `Pedido #${p.numero ?? "?"}` }),
      criar("span", { class: `selo ${SELO[p.status] || ""}`.trim(), texto: p.status === STATUS_PEDIDO.NOVO ? "🔔 NOVO — aceitar" : ((retirada ? ROTULO_RETIRADA : ROTULO_STATUS)[p.status] || p.status) })),
    criar("small", { class: "texto-suave", texto: formatarDataHora(p.criadoEm) }),
    retirada ? criar("p", { class: "pedido-retirada", texto: "🏪 RETIRADA no balcão" }) : "",
    pediuCancelar ? criar("p", { class: "mensagem erro", texto: "⚠️ O cliente pediu o cancelamento deste pedido." }) : "",
    criar("p", {},
      criar("strong", { texto: cliente.nome || "Cliente" }), " · ",
      criar("a", { href: `tel:${telefone}`, texto: formatarTelefone(telefone) }), " · ",
      criar("a", { href: `https://wa.me/55${telefone}`, target: "_blank", rel: "noopener", texto: "WhatsApp" })),
    // Na retirada não há endereço do cliente (o servidor nem grava): nada de linha vazia com 📍
    retirada ? "" : criar("p", { texto: `📍 ${entrega.endereco || ""}${entrega.bairro ? ` · Bairro: ${entrega.bairro}` : ""}${entrega.referencia ? ` — ${entrega.referencia}` : ""}` }),
    criar("ul", { class: "pedido-itens" },
      ...itens.map((i) => criar("li", {},
        `${i.quantidade}× ${i.nome} — ${formatarMoeda(i.subtotalCentavos)}`,
        // Adicionais escolhidos, um por linha embaixo do item: é o que a cozinha precisa ver
        ...(Array.isArray(i.opcoes) ? i.opcoes : []).map((o) => criar("div", {
          class: "pedido-item-opcoes",
          texto: `+ ${o.grupoNome ? `${o.grupoNome}: ` : ""}${o.nome}${o.precoCentavos > 0 ? ` (${formatarMoeda(o.precoCentavos)})` : ""}`
        }))))),
    p.observacao ? criar("p", { class: "mensagem aviso", texto: `Obs.: ${p.observacao}` }) : "",
    p.cupom && p.cupom.codigo
      ? criar("p", { class: "pedido-cupom", texto: `🎟️ Cupom ${p.cupom.codigo}${descontoDoCupom(p) > 0 ? `: − ${formatarMoeda(descontoDoCupom(p))}` : ""}${p.taxaOriginalCentavos > 0 && p.taxaEntregaCentavos === 0 ? " · frete grátis" : ""}` }) : "",
    p.descontoPontosCentavos > 0
      ? criar("p", { class: "pedido-cupom", texto: `⭐ Pontos de indicação: − ${formatarMoeda(p.descontoPontosCentavos)}` }) : "",
    p.indicacao && p.indicacao.status === "pendente"
      ? criar("p", { class: "pedido-cupom", texto: "🤝 Primeiro pedido por indicação: quem indicou ganha os pontos quando você marcar como entregue/retirado." }) : "",
    criar("p", { texto: retirada
      ? `Retirada: grátis · Total: ${formatarMoeda(p.totalCentavos)}`
      : `Entrega: ${formatarMoeda(p.taxaEntregaCentavos)} · Total: ${formatarMoeda(p.totalCentavos)}` }),
    criar("p", { texto: `💳 ${FORMAS[pagamento.forma] || "—"}${troco}` }),
    p.status === STATUS_PEDIDO.CANCELADO && p.motivoCancelamento
      ? criar("p", { class: "pedido-motivo", texto: `Motivo do cancelamento: ${p.motivoCancelamento}` }) : "",
    criar("div", { class: "pedido-acoes" },
      ...(proximo ? [
        criar("button", { class: "btn", type: "button", texto: proximo.rotulo, "data-pedido": p.id, "data-status": proximo.status }),
        criar("button", { class: "btn btn-perigo", type: "button", texto: "Cancelar", "data-pedido": p.id, "data-status": STATUS_PEDIDO.CANCELADO })
      ] : []),
      criar("button", { class: "btn btn-secundario", type: "button", texto: "🖨️ Imprimir", "data-imprimir": "1" }))
  );
}

// ---------- Em andamento (ao vivo) ----------
function desenhar() {
  // O mais antigo primeiro (quem pediu antes é atendido antes)
  const ativos = pedidos.slice().sort((a, b) => milissegundos(a) - milissegundos(b));
  const novos = ativos.filter((p) => p.status === STATUS_PEDIDO.NOVO).length;
  document.title = novos ? `(${novos}) Pedidos — Deu Fome` : "Pedidos — Deu Fome";

  const blocos = [criar("h2", { texto: `Em andamento (${ativos.length})` })];
  if (!ativos.length) blocos.push(criar("p", { class: "texto-suave", texto: "Nenhum pedido em andamento. Quando chegar um, ele aparece aqui." }));
  ativos.forEach((p) => blocos.push(cartao(p)));
  lista.replaceChildren(...blocos);
  atualizarAlertaPedidos();
}

function iniciarEscuta(restauranteId) {
  pararEscuta();
  const minha = escutaId;
  restauranteAtual = restauranteId;
  primeiraCarga = true;
  lista.replaceChildren(criar("p", { class: "texto-suave", texto: "Carregando pedidos..." }));
  $("#historicoArea").classList.remove("oculto");
  $("#avisosArea").classList.remove("oculto"); // o botão de som não espera o cadastro do push
  if (!$("#dataHistorico").value) $("#dataHistorico").value = hoje();
  $("#dataHistorico").max = hoje();
  carregarHistorico();

  cancelarEscuta = onSnapshot(
    query(collection(db, "restaurantes", restauranteId, "pedidos"), where("status", "in", EM_ANDAMENTO), limit(100)),
    (snapshot) => {
      if (minha !== escutaId) return;
      if (snapshot.metadata.fromCache && primeiraCarga) return; // espera os dados do servidor
      pedidos = snapshot.docs.map((d) => ({ ...d.data(), id: d.id }));
      const mudancas = snapshot.docChanges();
      if (!primeiraCarga) {
        const chegaram = mudancas.filter((c) => c.type === "added");
        if (chegaram.length) {
          toast(`Novo pedido #${chegaram[0].doc.data().numero}!`, "sucesso", 6000);
          // O som repetido é ligado pelo desenhar() abaixo, enquanto o pedido estiver "novo".
        }
        // Um pedido saiu de "em andamento" (entregue/cancelado): atualiza o histórico de hoje
        if (mudancas.some((c) => c.type === "removed") && $("#dataHistorico").value === hoje()) carregarHistorico();
      }
      primeiraCarga = false;
      desenhar();
    },
    (erro) => {
      if (minha !== escutaId) return;
      pararAlertaPedidos(); // sem escuta confiável, não fica apitando sobre dado velho
      lista.replaceChildren(criar("p", { class: "mensagem erro", texto: mensagemErroFirebase(erro) }));
    }
  );
  prepararAvisos(restauranteId);
}

// ---------- Histórico por dia ----------
async function carregarHistorico() {
  if (!restauranteAtual) return;
  const minha = ++historicoId;
  const restauranteId = restauranteAtual;
  const data = $("#dataHistorico").value || hoje();
  const inicio = new Date(`${data}T00:00:00-03:00`);
  if (Number.isNaN(inicio.getTime())) return;
  const fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
  $("#resumoHistorico").textContent = "Carregando...";
  try {
    const snapshot = await getDocs(query(
      collection(db, "restaurantes", restauranteId, "pedidos"),
      where("criadoEm", ">=", inicio), where("criadoEm", "<", fim),
      orderBy("criadoEm", "desc"), limit(200)));
    if (minha !== historicoId) return;
    const dia = snapshot.docs.map((d) => ({ ...d.data(), id: d.id }));
    const encerrados = dia.filter((p) => !EM_ANDAMENTO.includes(p.status));
    const entregues = encerrados.filter((p) => p.status === STATUS_PEDIDO.ENTREGUE);
    const cancelados = encerrados.filter((p) => p.status === STATUS_PEDIDO.CANCELADO);
    const faturado = entregues.reduce((soma, p) => soma + (Number(p.totalCentavos) || 0), 0);
    const emAndamento = dia.length - encerrados.length;
    $("#resumoHistorico").textContent = dia.length
      ? `${entregues.length} entregue(s) · ${formatarMoeda(faturado)} · ${cancelados.length} cancelado(s)` +
        (emAndamento ? ` · ${emAndamento} ainda em andamento` : "") +
        (snapshot.size >= 200 ? " · mostrando os 200 mais recentes" : "")
      : "Nenhum pedido neste dia.";
    listaHistorico.replaceChildren(...encerrados.map(cartao));
  } catch (erro) {
    if (minha !== historicoId) return;
    $("#resumoHistorico").textContent = "";
    listaHistorico.replaceChildren(criar("p", { class: "mensagem erro", texto: mensagemErroFirebase(erro) }));
  }
}

// ---------- Avisos no celular (push) ----------
async function atualizarAvisos() {
  const area = $("#avisosArea");
  const texto = $("#estadoAvisos");
  const botao = $("#btnAvisos");
  area.classList.remove("oculto");
  if (!(await suportado())) {
    texto.textContent = "Este navegador não recebe avisos com o app fechado. No iPhone: abra este endereço no Safari, toque em Compartilhar › Adicionar à Tela de Início e abra o Deu Fome por lá.";
    botao.classList.add("oculto");
    return;
  }
  const estado = permissao();
  if (estado === "denied") {
    texto.textContent = "Os avisos estão bloqueados neste navegador. Libere as notificações deste site nas configurações do navegador e recarregue a página.";
    botao.classList.add("oculto");
  } else if (estado === "granted" && avisosAtivos) {
    texto.textContent = "🔔 Avisos ativados neste aparelho: o celular toca quando chegar pedido, mesmo com o app fechado.";
    botao.textContent = "Desativar avisos";
    botao.dataset.acao = "desativar";
    botao.classList.remove("oculto");
  } else {
    texto.textContent = "Ative os avisos para receber o pedido mesmo com o app fechado. Se você só deixar a página aberta, o celular pode suspender e você perde o pedido.";
    botao.textContent = "🔔 Ativar avisos de novos pedidos";
    botao.dataset.acao = "ativar";
    botao.classList.remove("oculto");
  }
}

async function prepararAvisos(restauranteId) {
  const minha = escutaId;
  avisosAtivos = false;
  try {
    if (await suportado() && permissao() === "granted") avisosAtivos = await sincronizar(restauranteId);
  } catch (erro) { avisosAtivos = false; }
  if (minha !== escutaId) return;
  atualizarAvisos();
}

$("#btnAvisos").addEventListener("click", (evento) => {
  const botao = evento.currentTarget;
  if (!restauranteAtual) return;
  executar(botao, async () => {
    if (botao.dataset.acao === "desativar") {
      await desativar(restauranteAtual);
      avisosAtivos = false;
      toast("Avisos desativados neste aparelho.", "info");
    } else {
      await ativar(restauranteAtual);
      avisosAtivos = true;
      toast("Avisos ativados!", "sucesso");
    }
    await atualizarAvisos();
  });
});

// ---------- Mudar status / cancelar ----------
// Quem muda o status é o SERVIDOR (/api/atualizar-status): ele atualiza o pedido, o acompanhamento público
// e o resumo diário na mesma transação. O navegador não grava mais nessas coleções (firestore.rules nega).
async function mudarStatus(restauranteId, pedidoId, status, motivo) {
  if (!auth.currentUser) throw new Error("Entre de novo no painel.");
  const token = await auth.currentUser.getIdToken();
  await chamarApi("/api/atualizar-status", { restauranteId, pedidoId, status, motivo }, token);
}

// Imprime só este pedido (o CSS de impressão esconde o resto da página). Funciona em impressora comum
// e em impressora térmica instalada no celular/computador.
function imprimirPedido(cartaoPedido) {
  cartaoPedido.classList.add("imprimir");
  document.body.classList.add("imprimindo");
  const limpar = () => {
    cartaoPedido.classList.remove("imprimir");
    document.body.classList.remove("imprimindo");
    window.removeEventListener("afterprint", limpar);
  };
  window.addEventListener("afterprint", limpar);
  window.print();
}

function aoClicarNosPedidos(evento) {
  const imprimir = evento.target.closest("button[data-imprimir]");
  if (imprimir) {
    imprimirPedido(imprimir.closest(".pedido-cartao"));
    return;
  }
  const botao = evento.target.closest("button[data-pedido]");
  if (!botao || !restauranteAtual) return;
  const { pedido, status } = botao.dataset;
  let motivo = "";
  if (status === STATUS_PEDIDO.CANCELADO) {
    const resposta = prompt("Cancelar este pedido? Essa ação não pode ser desfeita.\n\nMotivo (o cliente vai ver; pode deixar em branco):");
    if (resposta === null) return; // apertou Cancelar na janela
    motivo = resposta.replace(/\s+/g, " ").trim().slice(0, 120);
  }
  const restauranteId = restauranteAtual;
  executar(botao, () => mudarStatus(restauranteId, pedido, status, motivo));
}
lista.addEventListener("click", aoClicarNosPedidos);
listaHistorico.addEventListener("click", aoClicarNosPedidos);

$("#btnHistorico").addEventListener("click", carregarHistorico);
$("#dataHistorico").addEventListener("change", carregarHistorico);

onAuthStateChanged(auth, async (user) => {
  const minha = ++carga;
  pararEscuta();
  lista.replaceChildren();
  listaHistorico.replaceChildren();
  $("#semLogin").classList.toggle("oculto", !!user);
  $("#app").classList.toggle("oculto", !user);
  $("#semVinculo").classList.add("oculto");
  $("#avisosArea").classList.add("oculto");
  $("#historicoArea").classList.add("oculto");
  if (!user) return;
  if (!(await contaGestora(user))) {
    $("#semVinculo").classList.remove("oculto");
    return;
  }

  try {
    const id = await restauranteUnico();
    if (minha !== carga) return;
    iniciarEscuta(id);
  } catch (erro) {
    if (minha !== carga) return;
    lista.replaceChildren(criar("p", { class: "mensagem erro", texto: mensagemErroFirebase(erro) }));
  }
});
