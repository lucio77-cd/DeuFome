// Deu Fome — carrinho e finalização do pedido (Etapa 3)
// O navegador envia só IDs e quantidades; o servidor (/api/criar-pedido) calcula preço e total.
import { db } from "./firebase-config.js";
import { $, criar, chamarApi, formatarMoeda, formatarTelefone, soDigitos, paraCentavos, telefoneValido, botaoDe, executar, mensagemErroFirebase } from "./utils.js";
import { statusRestaurante, textoTempo } from "./cliente.js";
import { descontoDePontos } from "./indicacao-calculo.js";
import { lerIndicacao } from "./indicacao-link.js";
import { aoMudarLogin, entrarComGoogle, sairDaConta, tokenDoCliente } from "./cliente-auth.js";
import { avisarSeNavegadorEmbutido, mensagemSePrecisaAbrirNoNavegador } from "./aviso-navegador.js";
import {
  lerCarrinho, alterarQuantidade, removerItem, limparCarrinho, substituirItens,
  subtotalCentavos, lerCliente, salvarCliente, novoPedidoId, chaveLinha, opcoesConferidas
} from "./carrinho.js";
import { collection, doc, getDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const avisos = $("#avisos");
let restaurante = null;      // dados do restaurante (com id) para taxa e horário
let totalAtual = 0;          // total mostrado na tela (confirmado pelo servidor ao enviar)
let pedidoIdPendente = null; // mesmo código em reenvios após falha de rede (evita pedido duplicado)
let impressaoPendente = ""; // "foto" dos dados enviados com esse código: se mudarem, o reenvio é um pedido novo

// A chave de reenvio também fica guardada neste aparelho por 30 minutos: se a resposta do servidor se perder e o
// cliente recarregar a página, o reenvio usa a MESMA chave e o servidor devolve o pedido já criado (sem duplicar).
const CHAVE_PENDENTE = "deufome-pedido-pendente";
const VALIDADE_PENDENTE_MS = 30 * 60 * 1000;

function esquecerPedido() {
  pedidoIdPendente = null;
  impressaoPendente = "";
  try { localStorage.removeItem(CHAVE_PENDENTE); } catch (erro) { /* sem armazenamento */ }
}

function guardarPedidoPendente() {
  try {
    localStorage.setItem(CHAVE_PENDENTE, JSON.stringify({ chave: pedidoIdPendente, impressao: impressaoPendente, quando: Date.now() }));
  } catch (erro) { /* sem armazenamento: vale só até recarregar */ }
}

function restaurarPedidoPendente() {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_PENDENTE) || "null");
    if (salvo && /^[A-Za-z0-9]{20,40}$/.test(String(salvo.chave)) && typeof salvo.impressao === "string"
      && Date.now() - Number(salvo.quando) < VALIDADE_PENDENTE_MS) {
      pedidoIdPendente = salvo.chave;
      impressaoPendente = salvo.impressao;
      return;
    }
    localStorage.removeItem(CHAVE_PENDENTE);
  } catch (erro) { /* dado corrompido: ignora */ }
}
restaurarPedidoPendente();
// Quando o carrinho, o cupom ou os pontos mudam, a "impressão" dos dados muda e enviar() gera uma chave nova sozinho.
// Cupom aplicado: { codigo, subtotalCentavos (do carrinho quando foi conferido), descontoCentavos, taxaCentavos }.
// O desconto vem do SERVIDOR (/api/validar-cupom) e é conferido de novo ao enviar o pedido.
let cupom = null;
let tipoPedido = "entrega";
let bairroEntregaId = "";    // bairro escolhido para a taxa ("" = ainda não escolheu; "outro" = fora da lista)  // "entrega" ou "retirada" (só aparece se o restaurante aceita retirada)
let versaoCupom = 0;         // descarta respostas antigas da conferência de cupom
let versaoEmConferencia = 0; // igual a versaoCupom enquanto a resposta do servidor não chegou
let cupomAguardandoBairro = ""; // código digitado antes de escolher o bairro: conferido assim que escolher
let usuario = null;          // conta Google do cliente (sem login não dá para enviar o pedido)
// Pontos de indicação do cliente neste restaurante: { saldo, percentualMaximo } (só se o programa está ligado e há saldo)
let infoPontos = null;
let usarPontos = false;

function mostrarAviso(texto, tipo = "aviso") {
  avisos.replaceChildren(criar("p", { class: `mensagem ${tipo}`, texto }));
}

function mostrarVazio() {
  $("#conteudo").classList.add("oculto");
  $("#vazio").classList.remove("oculto");
}

// Retirada disponível de verdade: chave ligada E endereço do restaurante cadastrado (igual ao servidor)
function aceitaRetirada() {
  return !!restaurante && restaurante.aceitaRetirada === true && String(restaurante.endereco || "").trim().length > 0;
}

// Bairros com taxa própria (lista do painel). Vazia = taxa única de sempre.
function taxasBairro() {
  const lista = restaurante && Array.isArray(restaurante.taxasBairro) ? restaurante.taxasBairro : [];
  return lista.filter((b) => b && b.id && b.bairro && Number.isInteger(b.taxaCentavos));
}
function bairroEscolhido() {
  return taxasBairro().find((b) => b.id === bairroEntregaId) || null;
}
// Taxa de entrega mostrada: a do bairro escolhido; sem escolha (ou "outro") ainda não dá para
// fechar o total — usa 0 na tela e o envio é bloqueado com a explicação (servidor confere de novo).
function taxaEntregaAtual() {
  const lista = taxasBairro();
  if (!lista.length) return Number(restaurante.taxaEntregaCentavos || 0);
  const bairro = bairroEscolhido();
  return bairro ? bairro.taxaCentavos : 0;
}
// Entrega com taxa por bairro e sem bairro válido escolhido: a taxa (e o total) ainda não existem
function faltaBairro() {
  const retirada = tipoPedido === "retirada" && aceitaRetirada();
  return !retirada && taxasBairro().length > 0 && !bairroEscolhido();
}
function pedidoMinimo() {
  const v = restaurante && restaurante.pedidoMinimoCentavos;
  return Number.isInteger(v) && v > 0 ? v : 0;
}

// Itens no formato que vai para o servidor: só IDs (produto + opções). A ordem não importa.
function itensParaServidor(carrinho) {
  return carrinho.itens.map((i) => ({
    produtoId: i.produtoId, quantidade: i.quantidade,
    opcoes: (i.opcoes || []).map((o) => ({ grupoId: o.grupoId, opcaoId: o.opcaoId }))
  }));
}
// "Foto" das linhas (produto + opções + quantidade): cupom reconfere quando ela muda,
// mesmo trocando uma opção grátis por outra (subtotal igual, escolha diferente).
function impressaoItens(carrinho) {
  return JSON.stringify(carrinho.itens.map((i) => [chaveLinha(i), i.quantidade]).sort());
}
function textoOpcoes(opcoes) {
  return (opcoes || []).map((o) => o.precoCentavos > 0 ? `${o.nome} (+ ${formatarMoeda(o.precoCentavos)})` : o.nome).join(" · ");
}

// Desenha lista, totais e aviso de restaurante fechado a partir do carrinho guardado
function desenhar() {
  const carrinho = lerCarrinho();
  if (!carrinho.itens.length || !restaurante) return mostrarVazio();

  $("#vazio").classList.add("oculto");
  $("#conteudo").classList.remove("oculto");
  $("#nomeRestaurante").textContent = restaurante.nome;
  $("#voltar").href = `/restaurante?r=${encodeURIComponent(carrinho.restauranteId)}`;

  $("#listaItens").replaceChildren(...carrinho.itens.map((i) => criar("div", { class: "item-carrinho" },
    criar("div", { class: "item-carrinho-info" },
      criar("strong", { texto: i.nome }),
      (i.opcoes || []).length ? criar("span", { class: "item-opcoes", texto: textoOpcoes(i.opcoes) }) : "",
      criar("small", { texto: `${formatarMoeda(i.precoCentavos)} cada` })),
    criar("div", { class: "quantidade" },
      criar("button", {
        class: "btn btn-secundario", type: "button", title: i.quantidade === 1 ? "Remover" : "Diminuir",
        texto: i.quantidade === 1 ? "🗑" : "−", "data-acao": i.quantidade === 1 ? "remover" : "menos", "data-chave": chaveLinha(i)
      }),
      criar("span", { texto: String(i.quantidade) }),
      criar("button", { class: "btn btn-secundario", type: "button", title: "Aumentar", texto: "+", "data-acao": "mais", "data-chave": chaveLinha(i) })),
    criar("strong", { texto: formatarMoeda(i.precoCentavos * i.quantidade) })
  )));

  // Escolha entrega x retirada (só quando o restaurante aceita): sincroniza os botões e os textos.
  // Esconder o endereço NÃO apaga o que estava digitado nem o que está salvo no aparelho.
  const retirada = tipoPedido === "retirada" && aceitaRetirada();
  $("#blocoTipo").classList.toggle("oculto", !aceitaRetirada());
  $("#tipoEntrega").checked = !retirada;
  $("#tipoRetirada").checked = retirada;
  const avisoEndereco = $("#enderecoRetirada");
  avisoEndereco.textContent = retirada ? `🏪 Buscar em: ${String(restaurante.endereco).trim()}` : "";
  avisoEndereco.classList.toggle("oculto", !retirada);
  // Bairro de entrega (só quando há taxa por bairro e é entrega): select com a taxa de cada um
  const listaBairros = taxasBairro();
  const mostrarBairro = !retirada && listaBairros.length > 0;
  $("#campoBairroEntrega").classList.toggle("oculto", !mostrarBairro);
  // A lista mudou e o bairro escolhido saiu dela: volta a pedir a escolha
  if (bairroEntregaId && bairroEntregaId !== "outro" && listaBairros.length && !bairroEscolhido()) bairroEntregaId = "";
  if (mostrarBairro) {
    const select = $("#bairroEntrega");
    const assinaturaLista = listaBairros.map((b) => b.id).join(",");
    if (select.dataset.lista !== assinaturaLista) {
      select.dataset.lista = assinaturaLista;
      select.replaceChildren(
        criar("option", { value: "", texto: "Escolha o seu bairro" }),
        ...listaBairros.map((b) => criar("option", {
          value: b.id, texto: `${b.bairro} — ${b.taxaCentavos > 0 ? formatarMoeda(b.taxaCentavos) : "grátis"}`
        })),
        criar("option", { value: "outro", texto: "Outro bairro" }));
      // Bairro lembrado do último pedido, se ainda estiver na lista
      const lembrado = lerCliente().bairroEntregaId;
      if (!bairroEntregaId && listaBairros.some((b) => b.id === lembrado)) bairroEntregaId = lembrado;
    }
    select.value = bairroEntregaId;
  }
  const outroBairro = mostrarBairro && bairroEntregaId === "outro";
  $("#campoBairroOutro").classList.toggle("oculto", !outroBairro);
  const avisoBairro = $("#avisoBairro");
  const foraDaArea = mostrarBairro && !bairroEscolhido();
  avisoBairro.textContent = !foraDaArea ? ""
    : outroBairro
      ? `Este restaurante ainda não entrega em outros bairros.${aceitaRetirada() ? " Você pode pedir para retirar no balcão." : ""}`
      : "Escolha o bairro para ver a taxa de entrega.";
  avisoBairro.classList.toggle("oculto", !foraDaArea);
  $("#campoEndereco").classList.toggle("oculto", retirada);
  $("#campoReferencia").classList.toggle("oculto", retirada);
  $("#endereco").disabled = retirada;   // desabilitado não trava o envio nem perde o texto digitado
  $("#referencia").disabled = retirada;
  $("#tituloPagamento").textContent = retirada ? "Pagamento na retirada" : "Pagamento na entrega";
  $("#textoFinal").textContent = retirada
    ? "O valor final é confirmado pelo restaurante e pago na retirada."
    : "O valor final é confirmado pelo restaurante e pago na entrega.";

  const subtotal = subtotalCentavos(carrinho);
  const taxaBase = retirada ? 0 : taxaEntregaAtual();
  // O desconto depende do subtotal, do tipo E das linhas: trocou entrega <-> retirada ou
  // mexeu numa opção, confere o cupom de novo
  // (senão a taxa antiga fica na tela e o cupom de frete grátis continuaria "aplicado" na retirada)
  if (cupom && (cupom.subtotalCentavos !== subtotal || cupom.tipoPedido !== tipoPedido
    || cupom.bairroEntregaId !== bairroEntregaId
    || cupom.impressaoItens !== impressaoItens(carrinho))) {
    const codigo = cupom.codigo;
    cupom = null;
    conferirCupom(codigo);
  }
  const desconto = cupom ? cupom.descontoCentavos : 0;
  const taxa = cupom ? cupom.taxaCentavos : taxaBase;
  // Pontos de indicação (1 ponto = R$ 0,01): o servidor refaz a conta ao enviar
  const conta = infoPontos ? { subtotalCentavos: subtotal, descontoCupomCentavos: desconto, saldo: infoPontos.saldo, percentualMaximo: infoPontos.percentualMaximo } : null;
  const usavel = conta ? descontoDePontos(conta) : 0;
  const descontoPontos = usarPontos ? usavel : 0;
  $("#blocoPontos").classList.toggle("oculto", !(infoPontos && usavel > 0));
  $("#usarPontos").checked = usarPontos && usavel > 0;
  if (conta) $("#textoPontos").textContent = `Usar meus pontos de indicação (− ${formatarMoeda(usavel)})`;
  $("#linhaPontos").classList.toggle("oculto", !(usarPontos && descontoPontos > 0));
  $("#valorPontos").textContent = `− ${formatarMoeda(descontoPontos)}`;
  totalAtual = subtotal - desconto - descontoPontos + taxa;
  $("#subtotal").textContent = formatarMoeda(subtotal);
  $("#linhaDesconto").classList.toggle("oculto", !(cupom && desconto > 0));
  if (cupom && desconto > 0) {
    $("#rotuloDesconto").textContent = `Desconto (${cupom.codigo})`;
    $("#valorDesconto").textContent = `− ${formatarMoeda(desconto)}`;
  }
  $("#rotuloTaxa").textContent = retirada ? "Retirada" : "Entrega";
  const semBairro = faltaBairro();
  $("#taxa").textContent = retirada ? "Grátis"
    : semBairro ? (bairroEntregaId === "outro" ? "Fora da área" : "Escolha o bairro")
    : taxa > 0 ? formatarMoeda(taxa) : (cupom && taxaBase > 0 ? `Grátis (${cupom.codigo})` : "Grátis");
  $("#total").textContent = semBairro ? `${formatarMoeda(totalAtual)} + entrega` : formatarMoeda(totalAtual);
  // Total no próprio botão: a pessoa confirma sabendo quanto vai pagar (sem surpresa)
  $("#enviar").textContent = semBairro ? "Enviar pedido" : `Enviar pedido · ${formatarMoeda(totalAtual)}`;
  $("#aplicarCupom").textContent = cupom ? "Remover" : "Aplicar";
  // Previsão e pedido mínimo (o servidor confere os dois de novo ao enviar)
  const tempo = textoTempo(restaurante, retirada ? "retirada" : "entrega");
  $("#avisoTempo").textContent = tempo ? `${tempo} (${retirada ? "para ficar pronto" : "preparo + entrega"})` : "";
  $("#avisoTempo").classList.toggle("oculto", !tempo);
  const minimo = pedidoMinimo();
  const abaixoMinimo = minimo > 0 && subtotal < minimo;
  $("#avisoMinimo").textContent = abaixoMinimo
    ? `Pedido mínimo de ${formatarMoeda(minimo)} em produtos. Faltam ${formatarMoeda(minimo - subtotal)}.` : "";
  $("#avisoMinimo").classList.toggle("oculto", !abaixoMinimo);

  // Cupom que esperava o bairro (ou a troca para retirada): agora dá para conferir
  if (cupomAguardandoBairro && !semBairro) {
    const codigo = cupomAguardandoBairro;
    cupomAguardandoBairro = "";
    conferirCupom(codigo);
  }

  const status = statusRestaurante(restaurante);
  const avisoStatus = $("#avisoStatus");
  avisoStatus.textContent = status.aberto ? "" : `Este restaurante está fechado agora. ${status.detalhe} Você só consegue enviar o pedido quando ele abrir.`;
  avisoStatus.classList.toggle("oculto", status.aberto);
}

// Busca restaurante e cardápio atuais: atualiza preços, tira itens indisponíveis e avisa o cliente
async function atualizarDoServidor() {
  const carrinho = lerCarrinho();
  if (!carrinho.itens.length) {
    restaurante = null;
    return mostrarVazio();
  }
  try {
    const ref = doc(db, "restaurantes", carrinho.restauranteId);
    let snapshot = null;
    try {
      snapshot = await getDoc(ref);
    } catch (erro) {
      if (!erro || erro.code !== "permission-denied") throw erro;
    }
    if (!snapshot || !snapshot.exists() || snapshot.data().ativo !== true) {
      limparCarrinho();
      restaurante = null;
      mostrarVazio();
      return mostrarAviso("Este restaurante não está mais disponível. Seu carrinho foi esvaziado.", "erro");
    }

    const [cats, prods] = await Promise.all([
      getDocs(query(collection(ref, "categorias"), where("ativo", "==", true))),
      getDocs(query(collection(ref, "produtos"), where("ativo", "==", true)))
    ]);
    const categoriasAtivas = new Set(cats.docs.map((d) => d.id));
    const atuais = new Map(prods.docs
      .filter((d) => categoriasAtivas.has(d.data().categoriaId))
      .map((d) => [d.id, d.data()]));

    const itens = [];
    const removidos = [];
    const opcoesMudaram = [];
    let precoMudou = false;
    for (const item of carrinho.itens) {
      const p = atuais.get(item.produtoId);
      if (!p || p.disponivel !== true) { // igual ao servidor: só "disponivel: true" vale
        removidos.push(item.nome);
        continue;
      }
      // Opções conferidas contra os grupos atuais: opção que sumiu ou grupo que virou
      // obrigatório tira a linha (o servidor recusaria); o cliente monta de novo no cardápio.
      const opcoes = opcoesConferidas(p, item.opcoes);
      if (opcoes === null) {
        opcoesMudaram.push(item.nome);
        continue;
      }
      const precoFinal = p.precoCentavos + opcoes.reduce((soma, o) => soma + o.precoCentavos, 0);
      if (precoFinal !== item.precoCentavos) precoMudou = true;
      itens.push({ produtoId: item.produtoId, nome: p.nome, precoCentavos: precoFinal, opcoes, quantidade: item.quantidade });
    }
    substituirItens(itens);

    restaurante = { ...snapshot.data(), id: carrinho.restauranteId };
    const mensagens = [];
    if (removidos.length) mensagens.push(`Saíram do carrinho por não estarem mais disponíveis: ${removidos.join(", ")}.`);
    if (opcoesMudaram.length) mensagens.push(`As opções de ${opcoesMudaram.join(", ")} mudaram no cardápio e saíram do carrinho. Volte ao cardápio e escolha de novo.`);
    if (precoMudou) mensagens.push("Alguns preços mudaram. Confira o total.");
    // A retirada foi desligada (ou o endereço sumiu) com ela escolhida: volta para entrega e avisa,
    // em vez de deixar o cliente enviar e só descobrir na recusa do servidor.
    if (tipoPedido === "retirada" && !aceitaRetirada()) {
      tipoPedido = "entrega";
      mensagens.push("A retirada no balcão não está mais disponível. Seu pedido voltou para entrega: confira o total.");
    }
    if (mensagens.length) mostrarAviso(mensagens.join(" "));
    desenhar();
  } catch (erro) {
    mostrarAviso(mensagemErroFirebase(erro), "erro");
  }
}

// ---------- Cupom ----------
function mensagemCupom(texto, tipo = "") {
  const el = $("#cupomMsg");
  el.textContent = texto;
  el.className = `mensagem ${tipo}`.trim();
}

// Pergunta ao servidor se o cupom vale para este carrinho e quanto desconta
async function conferirCupom(codigoDigitado) {
  const carrinho = lerCarrinho();
  if (!restaurante || !carrinho.itens.length) return;
  // Sem o bairro o servidor responderia "não entrega no seu bairro", o que é falso: só falta escolher
  if (faltaBairro()) {
    versaoCupom++; // descarta resposta antiga que ainda esteja a caminho
    cupomAguardandoBairro = codigoDigitado;
    mensagemCupom("Escolha o bairro de entrega para aplicar o cupom.");
    return;
  }
  cupomAguardandoBairro = "";
  const subtotalNoEnvio = subtotalCentavos(carrinho);
  const tipoNoEnvio = tipoPedido;
  const bairroNoEnvio = bairroEntregaId;
  const minhaVersao = ++versaoCupom;
  versaoEmConferencia = minhaVersao;
  mensagemCupom("Conferindo o cupom...");
  let resposta;
  try {
    resposta = await fetch("/api/validar-cupom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        restauranteId: carrinho.restauranteId,
        codigo: codigoDigitado,
        tipo: tipoNoEnvio,
        bairroId: tipoNoEnvio === "retirada" ? undefined : bairroNoEnvio || undefined,
        bairro: tipoNoEnvio !== "retirada" && bairroNoEnvio === "outro" ? $("#bairroOutro").value.trim() : undefined,
        itens: itensParaServidor(carrinho)
      })
    });
  } catch (erro) {
    if (minhaVersao === versaoCupom) {
      versaoEmConferencia = 0;
      mensagemCupom("Sem conexão. Verifique a internet e tente de novo.", "erro");
    }
    return;
  }
  let dados = {};
  try { dados = await resposta.json(); } catch (erro) { /* resposta sem JSON */ }
  if (minhaVersao !== versaoCupom) return; // chegou depois de o carrinho ou o cupom mudarem
  versaoEmConferencia = 0;

  if (!resposta.ok) {
    const tinha = cupom !== null;
    cupom = null;
    desenhar();
    mensagemCupom(`${tinha ? "Cupom removido: " : ""}${dados.erro || "Não foi possível conferir o cupom."}`, "erro");
    if (["produto_indisponivel", "retirada_indisponivel", "opcoes_invalidas", "bairro_fora_da_area"].includes(dados.codigo)) atualizarDoServidor();
    return;
  }
  cupom = {
    codigo: dados.codigo, subtotalCentavos: subtotalNoEnvio, tipoPedido: tipoNoEnvio, bairroEntregaId: bairroNoEnvio,
    impressaoItens: impressaoItens(carrinho),
    descontoCentavos: Number(dados.descontoCentavos) || 0, taxaCentavos: Number(dados.taxaCentavos) || 0
  };
  $("#cupomCodigo").value = dados.codigo;
  desenhar();
  mensagemCupom(`Cupom ${dados.codigo} aplicado.`, "sucesso");
}

$("#cupomCodigo").addEventListener("input", (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); });
$("#cupomCodigo").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("#aplicarCupom").click(); }
});
$("#aplicarCupom").addEventListener("click", () => {
  if (cupom) {
    cupom = null;
    versaoCupom++;
    $("#cupomCodigo").value = "";
    mensagemCupom("");
    return desenhar();
  }
  const codigo = $("#cupomCodigo").value.trim();
  if (codigo.length < 3) return mensagemCupom("Digite o código do cupom.", "erro");
  executar($("#aplicarCupom"), () => conferirCupom(codigo));
});

// ---------- Pontos de indicação ----------
// Pergunta ao servidor o saldo e as regras. Falhou ou programa desligado: simplesmente não mostra a opção.
async function carregarPontos() {
  infoPontos = null;
  const carrinho = lerCarrinho();
  const redesenhar = () => { if (restaurante) desenhar(); }; // antes de o restaurante carregar, quem desenha é atualizarDoServidor
  if (!usuario || !carrinho.restauranteId) { usarPontos = false; return redesenhar(); }
  try {
    const d = await chamarApi("/api/indicacao", { restauranteId: carrinho.restauranteId }, await tokenDoCliente());
    infoPontos = d.ativa && d.saldo > 0 ? { saldo: d.saldo, percentualMaximo: d.percentualMaximo } : null;
  } catch (erro) { infoPontos = null; }
  if (!infoPontos) usarPontos = false;
  redesenhar();
}
// Trocar entrega <-> retirada redesenha tudo (total sem/com taxa) e o desenhar() reconfere o cupom
document.querySelectorAll('input[name="tipoPedido"]').forEach((radio) => {
  radio.addEventListener("change", (e) => {
    if (!e.target.checked) return;
    tipoPedido = e.target.value === "retirada" ? "retirada" : "entrega";
    desenhar();
  });
});
// Trocar o bairro muda a taxa: redesenha e o desenhar() reconfere o cupom
$("#bairroEntrega").addEventListener("change", (e) => {
  bairroEntregaId = e.target.value;
  desenhar();
});
$("#usarPontos").addEventListener("change", (e) => {
  usarPontos = e.target.checked;
  desenhar();
});

// Botões + / − / lixeira
$("#listaItens").addEventListener("click", (evento) => {
  const botao = evento.target.closest("button[data-acao]");
  if (!botao) return;
  const chave = botao.dataset.chave;
  if (botao.dataset.acao === "mais") alterarQuantidade(chave, 1);
  else if (botao.dataset.acao === "menos") alterarQuantidade(chave, -1);
  else removerItem(chave);
  desenhar();
});

// Formulário
const salvo = lerCliente();
$("#nome").value = salvo.nome;
$("#telefone").value = formatarTelefone(salvo.telefone);
$("#endereco").value = salvo.endereco;
$("#referencia").value = salvo.referencia;
$("#bairro").value = salvo.bairro;
$("#faixaEtaria").value = salvo.faixaEtaria;
$("#comoConheceu").value = salvo.comoConheceu;
$("#consentimento").checked = salvo.consentimentoAnalise;
$("#blocoAnalise").classList.toggle("oculto", !salvo.consentimentoAnalise);
$("#consentimento").addEventListener("change", (evento) => {
  $("#blocoAnalise").classList.toggle("oculto", !evento.target.checked);
});

// ---------- Login com o Google ----------
// Sem login o formulário nem aparece: o servidor também recusa pedido sem conta Google.
// Link aberto pelo Instagram/WhatsApp/Facebook: avisa antes de tentar o login (o Google bloqueia lá dentro).
avisarSeNavegadorEmbutido($("#entrarGoogle"));
function atualizarLogin(user) {
  const mudouConta = !user || !usuario || user.uid !== usuario.uid;
  usuario = user;
  if (mudouConta) carregarPontos();
  $("#loginCliente").classList.toggle("oculto", !!user);
  $("#pedidoForm").classList.toggle("oculto", !user);
  if (!user) return;
  $("#loginMsg").textContent = "";
  $("#nomeGoogle").textContent = user.displayName || "sua conta Google";
  if (!$("#nome").value.trim() && user.displayName) $("#nome").value = user.displayName.slice(0, 60);
}
$("#entrarGoogle").addEventListener("click", (evento) => {
  executar(evento.currentTarget, async () => {
    $("#loginMsg").textContent = "";
    try {
      await entrarComGoogle();
    } catch (erro) {
      $("#loginMsg").textContent =
        mensagemSePrecisaAbrirNoNavegador(erro, $("#entrarGoogle")) || mensagemErroFirebase(erro);
    }
  });
});
$("#sairConta").addEventListener("click", () => { sairDaConta().catch(() => {}); });
$("#telefone").addEventListener("input", (evento) => { evento.target.value = formatarTelefone(evento.target.value); });
$("#pagamento").addEventListener("change", () => {
  $("#blocoTroco").classList.toggle("oculto", $("#pagamento").value !== "dinheiro");
});

function erroNoFormulario(texto) {
  $("#msg").textContent = texto;
}

async function enviar() {
  erroNoFormulario("");
  avisos.replaceChildren();
  const carrinho = lerCarrinho();
  if (!restaurante || !carrinho.itens.length) return;
  if (!usuario) return mostrarAviso("Entre com o Google para enviar o pedido.", "erro");
  // Durante a reconferência o total na tela está SEM o cupom: enviar agora cobraria o preço cheio
  if (versaoEmConferencia && versaoEmConferencia === versaoCupom) {
    return erroNoFormulario("Aguarde: conferindo o cupom. Veja o total e toque em Enviar pedido de novo.");
  }
  if (!statusRestaurante(restaurante).aberto) return erroNoFormulario("O restaurante está fechado no momento.");

  const nome = $("#nome").value.trim();
  const telefone = soDigitos($("#telefone").value);
  const endereco = $("#endereco").value.trim();
  const referencia = $("#referencia").value.trim();
  const observacao = $("#observacao").value.trim();
  const forma = $("#pagamento").value;
  const retirada = tipoPedido === "retirada";
  if (nome.length < 2) return erroNoFormulario("Informe seu nome.");
  if (!telefoneValido(telefone)) return erroNoFormulario("Telefone inválido. Informe o DDD e o número.");
  if (!retirada && endereco.length < 5) return erroNoFormulario("Informe o endereço de entrega.");
  const listaBairros = taxasBairro();
  if (!retirada && listaBairros.length && !bairroEscolhido()) {
    return erroNoFormulario(bairroEntregaId === "outro"
      ? `Este restaurante ainda não entrega no seu bairro.${aceitaRetirada() ? " Você pode pedir para retirar no balcão." : " Fale com o restaurante para combinar."}`
      : "Escolha o bairro de entrega para ver a taxa.");
  }
  const minimo = pedidoMinimo();
  if (minimo > 0 && subtotalCentavos(carrinho) < minimo) {
    return erroNoFormulario(`O pedido mínimo é ${formatarMoeda(minimo)} em produtos. Adicione mais itens para continuar.`);
  }

  let trocoParaCentavos = null;
  if (forma === "dinheiro" && $("#trocoPara").value.trim()) {
    trocoParaCentavos = paraCentavos($("#trocoPara").value);
    if (trocoParaCentavos === null || trocoParaCentavos <= 0) return erroNoFormulario("Valor do troco inválido. Exemplo: 50,00.");
    if (trocoParaCentavos < totalAtual) return erroNoFormulario(`O troco precisa ser para ${formatarMoeda(totalAtual)} ou mais.`);
  }

  // Dados opcionais de análise: só vão se o cliente marcou o consentimento (o servidor confere de novo)
  const consentimento = $("#consentimento").checked;
  const analise = consentimento
    ? { consentimento: true, bairro: $("#bairro").value.trim(), faixaEtaria: $("#faixaEtaria").value, comoConheceu: $("#comoConheceu").value }
    : { consentimento: false };

  // Reenvio após falha de rede reaproveita o código (não duplica). Mas se o cliente CORRIGIU algum dado
  // (endereço, pagamento, troco, cupom...), o servidor devolveria o pedido antigo com os dados velhos:
  // por isso, dado diferente = código novo.
  const impressao = JSON.stringify([
    carrinho.restauranteId, carrinho.itens.map((i) => [chaveLinha(i), i.quantidade]),
    nome, telefone, tipoPedido, retirada ? "" : endereco, retirada ? "" : referencia, retirada ? "" : bairroEntregaId, observacao, forma, trocoParaCentavos,
    cupom ? cupom.codigo : "", totalAtual, analise, usarPontos, lerIndicacao()
  ]);
  if (!pedidoIdPendente || impressao !== impressaoPendente) {
    pedidoIdPendente = novoPedidoId();
    impressaoPendente = impressao;
    guardarPedidoPendente();
  }

  let token;
  try {
    token = await tokenDoCliente();
  } catch (erro) {
    return mostrarAviso("Sua sessão expirou. Entre de novo com o Google.", "erro");
  }

  let resposta;
  try {
    resposta = await fetch("/api/criar-pedido", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        chave: pedidoIdPendente, // só evita duplicar no reenvio; o código do pedido vem do servidor na resposta
        restauranteId: carrinho.restauranteId,
        itens: itensParaServidor(carrinho),
        tipo: tipoPedido,
        cliente: { nome, telefone },
        entrega: retirada ? { endereco: "", referencia: "" }
          : { endereco, referencia, bairroId: bairroEntregaId || undefined, bairro: bairroEscolhido() ? bairroEscolhido().bairro : undefined },
        observacao,
        pagamento: { forma, trocoParaCentavos },
        analise,
        cupom: cupom ? cupom.codigo : undefined, // o servidor confere o cupom e calcula o desconto de novo
        usarPontos: usarPontos && infoPontos !== null, // o servidor calcula o desconto dos pontos de novo
        indicacao: lerIndicacao() || undefined,        // código do amigo que indicou (só vale no primeiro pedido)
        totalEsperadoCentavos: totalAtual
      })
    });
  } catch (erro) {
    // Sem resposta: não sabemos se o pedido chegou. Mantém o código: reenviar não duplica.
    return erroNoFormulario("Sem conexão. Verifique a internet e toque em Enviar pedido de novo (não será duplicado).");
  }

  let dados = {};
  try { dados = await resposta.json(); } catch (erro) { /* resposta sem JSON */ }

  if (!resposta.ok) {
    if (resposta.status >= 500) return erroNoFormulario(dados.erro || "O servidor não conseguiu registrar o pedido. Tente de novo em instantes.");
    esquecerPedido(); // o servidor recusou: nada foi criado
    if (dados.codigo === "login_necessario") {
      sairDaConta().catch(() => {}); // sessão inválida: volta para a tela de entrar com o Google
      return mostrarAviso(dados.erro || "Entre com o Google para enviar o pedido.", "erro");
    }
    if (dados.codigo === "opcoes_invalidas") {
      await atualizarDoServidor();
      return mostrarAviso(dados.erro || "As opções de um item mudaram. Confira o carrinho e monte de novo no cardápio.", "erro");
    }
    if (dados.codigo === "produto_indisponivel" && Array.isArray(dados.produtoIds)) {
      substituirItens(lerCarrinho().itens.filter((i) => !dados.produtoIds.includes(i.produtoId)));
      await atualizarDoServidor();
      return mostrarAviso(dados.erro || "Alguns itens não estão mais disponíveis e saíram do carrinho.", "erro");
    }
    if (dados.codigo === "cupom_invalido") {
      cupom = null;
      versaoCupom++;
      desenhar();
      mensagemCupom("");
      return mostrarAviso(`${dados.erro || "O cupom não vale mais."} O cupom foi removido: confira o novo total.`, "erro");
    }
    if (dados.codigo === "pontos_indisponiveis") {
      usarPontos = false;
      infoPontos = null;
      desenhar();
      return mostrarAviso(`${dados.erro || "Os pontos não estão disponíveis."} Confira o novo total.`, "erro");
    }
    if (dados.codigo === "bairro_fora_da_area" || dados.codigo === "pedido_minimo") {
      await atualizarDoServidor(); // lista de bairros/mínimo podem ter mudado: redesenha com o aviso certo
      return mostrarAviso(dados.erro, "erro");
    }
    if (dados.codigo === "retirada_indisponivel") {
      await atualizarDoServidor(); // volta para entrega e avisa (o endereço digitado continua no formulário)
      return mostrarAviso(dados.erro || "A retirada no balcão não está mais disponível. Confira o total com entrega.", "erro");
    }
    if (dados.codigo === "preco_mudou" || dados.codigo === "fechado") {
      carregarPontos(); // o saldo pode ter mudado
      await atualizarDoServidor();
      return mostrarAviso(dados.erro, "erro");
    }
    return erroNoFormulario(dados.erro || "Não foi possível enviar o pedido.");
  }

  if (!dados.pedidoId) return erroNoFormulario("Resposta inesperada do servidor. Tente de novo.");
  // Pedir retirada não apaga o endereço salvo: o próximo pedido de entrega já vem preenchido
  const salvoAntes = lerCliente();
  salvarCliente({
    nome, telefone,
    endereco: retirada ? salvoAntes.endereco : endereco,
    bairroEntregaId: retirada ? salvoAntes.bairroEntregaId : bairroEntregaId,
    referencia: retirada ? salvoAntes.referencia : referencia,
    consentimentoAnalise: consentimento,
    bairro: consentimento ? $("#bairro").value.trim() : "", faixaEtaria: consentimento ? $("#faixaEtaria").value : "",
    comoConheceu: consentimento ? $("#comoConheceu").value : ""
  });
  esquecerPedido();
  limparCarrinho();
  location.assign(`/pedido?r=${encodeURIComponent(carrinho.restauranteId)}&p=${encodeURIComponent(dados.pedidoId)}`);
}

$("#pedidoForm").addEventListener("submit", (evento) => {
  evento.preventDefault();
  executar(botaoDe(evento), enviar);
});

aoMudarLogin(atualizarLogin);
atualizarDoServidor().finally(() => $("#carregando").classList.add("oculto"));
