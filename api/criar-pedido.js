// Deu Fome — POST /api/criar-pedido (função serverless da Vercel)
// O cliente manda só IDs, quantidades e IDs das opções de adicionais. Preço (base + opções, via
// api/_preco.js), taxa e total são calculados AQUI, lendo o Firestore
// com a conta de serviço (variável de ambiente FIREBASE_SERVICE_ACCOUNT). As regras do Firestore
// negam a criação de pedido pelo navegador: só esta função grava pedidos.
//
// Grava DOIS documentos na mesma transação:
//   pedidos/{id}         — completo (nome, telefone, endereço...): só o restaurante lê
//   acompanhamento/{id}  — público, SEM dados pessoais: é o que o cliente vê em /pedido
//
// O {id} (código secreto do link de acompanhamento) é gerado AQUI, derivado da "chave" de reenvio que o
// navegador manda (campo "chave"; "pedidoId" ainda é aceito por compatibilidade com páginas antigas em cache).
// O navegador nunca escolhe o código; a resposta traz o código para o cliente abrir /pedido.

const { FieldValue } = require("firebase-admin/firestore");
const {
  ErroPedido, iniciarFirebase, hash, idPublicoDoPedido, emSegundoPlano, clienteDaRequisicao,
  ipDoCliente, origemDe, texto, lerCorpo, moeda, enviarAviso, expiraEm
} = require("./_comum");
const { gravarResumo } = require("./_status");
const { diaSP, FAIXAS_ETARIAS, COMO_CONHECEU } = require("./_status-regras");
const { normalizarCodigo, avaliarCupom } = require("./_cupom");
const { agruparItens, precoDaLinha, custoDaLinha, chaveLinha } = require("./_preco");
const { taxaDoPedido, tempoEstimadoMin, pedidoMinimoCentavos } = require("./_entrega");
const { lerConfig, normalizarCodigo: normalizarCodigoIndicacao, descontoDePontos } = require("./_indicacao");

const FUSO = "America/Sao_Paulo";
const FORMAS_PAGAMENTO = ["dinheiro", "cartao", "pix"];
const ID_RE = /^[A-Za-z0-9]{1,64}$/;
const PEDIDO_ID_RE = /^[A-Za-z0-9]{20,40}$/;
const JANELA_MS = 10 * 60 * 1000;     // janela dos limites contra abuso
const MAX_PEDIDOS_TELEFONE = 5;       // por telefone, a cada 10 minutos
const MAX_PEDIDOS_IP = 12;            // por IP, a cada 10 minutos (vários clientes podem dividir o mesmo Wi-Fi)
const MAX_PEDIDOS_CONTA = 5;          // por conta Google, a cada 10 minutos
const MAX_NOVOS_POR_CONTA = 2;        // pedidos "novos" (sem resposta do restaurante) ao mesmo tempo, por conta Google
const MAX_POR_ITEM = 20;
const MAX_UNIDADES = 60;
const LIMITE_TOTAL_CENTAVOS = 2000000; // R$ 20.000,00

// ---------- Horário de funcionamento (fuso de Brasília) ----------
// ATENÇÃO: mesma regra de statusRestaurante() em js/cliente.js. Se mudar uma, mude a outra.
function paraMinutos(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  return Number.isInteger(h) && Number.isInteger(m) ? h * 60 + m : null;
}

function minutosAgora() {
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO, hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const h = Number(partes.find((p) => p.type === "hour").value);
  const m = Number(partes.find((p) => p.type === "minute").value);
  return h * 60 + m;
}

function dentroDoHorario(abertura, fechamento) {
  const a = paraMinutos(abertura);
  const f = paraMinutos(fechamento);
  if (a === null || f === null) return false;
  if (a === f) return true; // 24 horas
  const n = minutosAgora();
  return a < f ? n >= a && n < f : n >= a || n < f;
}

// Conta mais um pedido na janela de 10 minutos. Estoura o limite -> erro 429.
function contarJanela(snap, agora, maximo, mensagem) {
  let janelaInicio = agora;
  let contagem = 1;
  if (snap.exists) {
    const limite = snap.data();
    if (agora - Number(limite.janelaInicio) < JANELA_MS) {
      janelaInicio = Number(limite.janelaInicio);
      contagem = Number(limite.contagem) + 1;
      if (contagem > maximo) throw new ErroPedido(429, mensagem);
    }
  }
  return { janelaInicio, contagem };
}

// "Bairro" vira chave do mapa do resumo: sem acento, minúsculo, só letras, números e "_"
function chaveDoBairro(nome) {
  return nome.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30);
}

// Dados de análise (bairro, faixa etária, como conheceu): todos opcionais e SÓ guardados se o cliente marcou o
// consentimento. Sem "consentimento: true", nada disso é lido nem gravado.
function lerAnalise(bruto) {
  const a = bruto && typeof bruto === "object" ? bruto : {};
  if (a.consentimento !== true) return { consentimento: false, analise: null };
  const analise = {};
  const bairro = texto(a.bairro, "bairro", 0, 40);
  const chave = bairro ? chaveDoBairro(bairro) : "";
  if (chave) { analise.bairro = bairro; analise.bairroChave = chave; }
  if (FAIXAS_ETARIAS.includes(a.faixaEtaria)) analise.faixaEtaria = a.faixaEtaria;
  if (COMO_CONHECEU.includes(a.comoConheceu)) analise.comoConheceu = a.comoConheceu;
  return { consentimento: true, analise: Object.keys(analise).length ? analise : null };
}

async function criarPedido(db, corpo, ip, clienteUid) {
  // ----- Dados enviados pelo cliente (tudo é validado de novo aqui) -----
  const restauranteId = String(corpo.restauranteId || "");
  if (!ID_RE.test(restauranteId)) throw new ErroPedido(400, "Restaurante inválido.");

  // Chave de reenvio vinda do navegador (só evita pedido duplicado). O código público é derivado dela no servidor.
  const chave = String(corpo.chave || corpo.pedidoId || "");
  if (!PEDIDO_ID_RE.test(chave)) throw new ErroPedido(400, "Código do pedido inválido. Recarregue a página.");
  const pedidoId = idPublicoDoPedido(restauranteId, chave);

  // Linha = produto + conjunto de opções: o mesmo produto com opções diferentes são linhas
  // separadas; linhas repetidas com as mesmas opções agrupam (api/_preco.js).
  const agrupado = agruparItens(corpo.itens, { maxPorItem: MAX_POR_ITEM, maxUnidades: MAX_UNIDADES });
  if (!agrupado.ok) throw new ErroPedido(400, agrupado.motivo);
  const linhasPedidas = agrupado.linhas;

  const cliente = corpo.cliente || {};
  const entrega = corpo.entrega || {};
  const pagamento = corpo.pagamento || {};
  const nome = texto(cliente.nome, "nome", 2, 60);
  const telefone = String(cliente.telefone == null ? "" : cliente.telefone).replace(/\D/g, "");
  if (telefone.length !== 10 && telefone.length !== 11) {
    throw new ErroPedido(400, "Telefone inválido. Informe o DDD e o número.");
  }
  // Tipo do pedido: "entrega" (padrão, inclusive páginas antigas em cache) ou "retirada" no balcão.
  // Os status internos não mudam; o tipo só muda taxa, endereço e os textos das telas.
  const tipoPedido = corpo.tipo == null ? "entrega" : String(corpo.tipo);
  if (tipoPedido !== "entrega" && tipoPedido !== "retirada") throw new ErroPedido(400, "Tipo de pedido inválido.");
  const retirada = tipoPedido === "retirada";
  // Na retirada o endereço do cliente não é exigido nem gravado, mesmo se o navegador mandar um
  // (página antiga em cache ou cliente trocando de opção): o pedido guarda vazio.
  const endereco = retirada ? "" : texto(entrega.endereco, "endereço", 5, 160);
  const referencia = retirada ? "" : texto(entrega.referencia, "referência", 0, 80);
  // Bairro de ENTREGA (operacional, define a taxa quando há taxa por bairro): é outra coisa que
  // o bairro de análise do consentimento. Na retirada é ignorado e não é gravado.
  const bairroId = retirada ? "" : String(entrega.bairroId || "").slice(0, 64);
  const bairroNome = retirada ? "" : texto(entrega.bairro, "bairro", 0, 60);
  const observacao = texto(corpo.observacao, "observação", 0, 200);

  const forma = String(pagamento.forma || "");
  if (!FORMAS_PAGAMENTO.includes(forma)) throw new ErroPedido(400, "Escolha a forma de pagamento.");
  let trocoPara = null;
  if (forma === "dinheiro" && pagamento.trocoParaCentavos != null) {
    const valor = pagamento.trocoParaCentavos;
    if (!Number.isInteger(valor) || valor <= 0 || valor > LIMITE_TOTAL_CENTAVOS) {
      throw new ErroPedido(400, "Valor do troco inválido.");
    }
    trocoPara = valor;
  }
  const totalEsperado = Number.isInteger(corpo.totalEsperadoCentavos) ? corpo.totalEsperadoCentavos : null;

  // Cupom (opcional): o servidor confere de novo e calcula o desconto; o navegador só informa o código
  let codigoCupom = null;
  if (corpo.cupom != null && String(corpo.cupom).trim() !== "") {
    codigoCupom = normalizarCodigo(corpo.cupom);
    if (!codigoCupom) throw new ErroPedido(409, "Cupom inválido.", { codigo: "cupom_invalido" });
  }

  // Indicação (opcional): código do amigo que indicou (vem do link ?ref=) e uso dos pontos do próprio cliente
  const codigoIndicacao = normalizarCodigoIndicacao(corpo.indicacao);
  const usarPontos = corpo.usarPontos === true;

  const { consentimento, analise } = lerAnalise(corpo.analise);

  // "Impressão" do conteúdo do pedido: um reenvio com a MESMA chave mas dados diferentes não pode devolver
  // o pedido antigo como se fosse o novo (o navegador já troca a chave, isto é a defesa do servidor).
  const assinatura = hash(JSON.stringify([
    restauranteId,
    linhasPedidas.map((l) => [chaveLinha(l.produtoId, l.opcoes), l.quantidade])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    nome, telefone, tipoPedido, endereco, referencia, bairroId, bairroNome, observacao, forma, trocoPara, codigoCupom, totalEsperado, consentimento, analise,
    codigoIndicacao, usarPontos
  ]));

  // ----- Referências -----
  const restRef = db.collection("restaurantes").doc(restauranteId);
  const pedidoRef = restRef.collection("pedidos").doc(pedidoId);
  const acompRef = restRef.collection("acompanhamento").doc(pedidoId);
  const contadorRef = restRef.collection("contadores").doc("pedidos");
  const limiteTelRef = db.collection("_limites").doc("tel_" + hash(telefone));
  const limiteIpRef = db.collection("_limites").doc("ip_" + hash(ip));
  const limiteContaRef = db.collection("_limites").doc("uid_" + hash(clienteUid));
  // Índice privado "Meus pedidos" do cliente (só o link do pedido; sem endereço nem telefone)
  const indiceRef = db.collection("clientes").doc(clienteUid).collection("pedidos").doc(pedidoId);
  const produtoIds = [...new Set(linhasPedidas.map((l) => l.produtoId))];
  const produtoRefs = produtoIds.map((id) => restRef.collection("produtos").doc(id));
  // Receitas (privadas) guardam o custo de cada produto; o custo é COPIADO para o pedido na hora da venda
  const receitaRefs = produtoRefs.map((ref) => restRef.collection("receitas").doc(ref.id));
  const cupomRef = codigoCupom ? restRef.collection("cupons").doc(codigoCupom) : null;
  const configIndRef = restRef.collection("config").doc("indicacao");
  const pontosRef = restRef.collection("pontos").doc(clienteUid);
  const codigoIndRef = codigoIndicacao ? db.collection("codigosIndicacao").doc(codigoIndicacao) : null;

  // ----- Tudo em uma transação: lê preços atuais, confere regras e grava o pedido -----
  return db.runTransaction(async (t) => {
    const [restSnap, pedidoSnap, contadorSnap, limiteTelSnap, limiteIpSnap, limiteContaSnap, ...outrosSnaps] =
      await t.getAll(restRef, pedidoRef, contadorRef, limiteTelRef, limiteIpRef, limiteContaRef, ...produtoRefs, ...receitaRefs,
        ...(cupomRef ? [cupomRef] : []));
    const produtoSnaps = outrosSnaps.slice(0, produtoRefs.length);
    const receitaSnaps = outrosSnaps.slice(produtoRefs.length, produtoRefs.length * 2);
    const cupomSnap = cupomRef ? outrosSnaps[produtoRefs.length * 2] : null;
    // Indicação: configuração, saldo de pontos do cliente e (se veio código) quem indicou
    const [configIndSnap, pontosSnap, codigoIndSnap] = await t.getAll(configIndRef, pontosRef, ...(codigoIndRef ? [codigoIndRef] : []));

    // Mesmo código de pedido enviado de novo (rede ruim): devolve o pedido já criado, sem duplicar
    if (pedidoSnap.exists) {
      const antigo = pedidoSnap.data();
      // Outra conta usando a mesma chave, ou os dados mudaram: não devolve o pedido antigo
      if (antigo.clienteUid && antigo.clienteUid !== clienteUid) {
        throw new ErroPedido(409, "Código do pedido inválido. Recarregue a página.");
      }
      if (antigo.assinatura && antigo.assinatura !== assinatura) {
        throw new ErroPedido(409, "Os dados do pedido mudaram. Toque em Enviar pedido de novo.", { codigo: "reenvio_diferente" });
      }
      return { duplicado: true, pedidoId, numero: antigo.numero, totalCentavos: antigo.totalCentavos };
    }

    if (!restSnap.exists || restSnap.data().ativo !== true) {
      throw new ErroPedido(404, "Restaurante não encontrado ou indisponível.");
    }
    const rest = restSnap.data();
    if (rest.aberto !== true || !dentroDoHorario(rest.horarioAbertura, rest.horarioFechamento)) {
      throw new ErroPedido(409, "O restaurante está fechado no momento.", { codigo: "fechado" });
    }
    // Retirada só com a chave ligada no painel E endereço do restaurante cadastrado (o cliente
    // precisa saber onde buscar). Desligou no meio do caminho: o cliente escolhe entrega e reenvia.
    const enderecoRetirada = retirada ? String(rest.endereco || "").replace(/\s+/g, " ").trim() : "";
    if (retirada && (rest.aceitaRetirada !== true || !enderecoRetirada)) {
      throw new ErroPedido(409, "Este restaurante não está aceitando retirada no balcão no momento. Escolha entrega para continuar.", {
        codigo: "retirada_indisponivel"
      });
    }

    // ----- Proteção contra abuso -----
    const agora = Date.now();
    const janelaTel = contarJanela(limiteTelSnap, agora, MAX_PEDIDOS_TELEFONE,
      "Muitos pedidos em pouco tempo. Aguarde alguns minutos e tente de novo.");
    const janelaIp = contarJanela(limiteIpSnap, agora, MAX_PEDIDOS_IP,
      "Muitos pedidos vindos desta conexão. Aguarde alguns minutos e tente de novo.");
    const janelaConta = contarJanela(limiteContaSnap, agora, MAX_PEDIDOS_CONTA,
      "Muitos pedidos desta conta em pouco tempo. Aguarde alguns minutos e tente de novo.");

    // Cada conta pode ter poucos pedidos "novos" ao mesmo tempo: quem cria contas só para entupir o painel não
    // consegue travar os outros clientes (o freio é por conta, não geral).
    const abertos = await t.get(db.collection("restaurantes").doc(restauranteId).collection("pedidos")
      .where("clienteUid", "==", clienteUid).where("status", "==", "novo").limit(MAX_NOVOS_POR_CONTA));
    if (abertos.docs.length >= MAX_NOVOS_POR_CONTA) {
      throw new ErroPedido(429, "Você já tem pedidos aguardando confirmação do restaurante. Espere a resposta antes de pedir de novo.", {
        codigo: "muitos_pendentes"
      });
    }

    // Produtos: precisam existir, estar ativos (não arquivados) e disponíveis (não pausados).
    // Cada linha pedida é precificada com as opções atuais do produto (api/_preco.js).
    const produtoPorId = new Map();
    const receitaPorId = new Map();
    produtoSnaps.forEach((snap, i) => {
      produtoPorId.set(produtoRefs[i].id, snap.exists ? snap.data() : null);
      receitaPorId.set(produtoRefs[i].id, receitaSnaps[i].exists ? receitaSnaps[i].data() : null);
    });
    const naoDisponiveis = [];
    const linhas = [];
    for (const pedida of linhasPedidas) {
      const p = produtoPorId.get(pedida.produtoId);
      if (!p || p.ativo !== true || p.disponivel !== true || !Number.isInteger(p.precoCentavos) || p.precoCentavos <= 0) {
        if (!naoDisponiveis.includes(pedida.produtoId)) naoDisponiveis.push(pedida.produtoId);
        continue;
      }
      const preco = precoDaLinha(p, pedida.opcoes);
      if (!preco.ok) throw new ErroPedido(409, preco.motivo, { codigo: "opcoes_invalidas" });
      // Custo unitário (micro) congelado agora: base + opções escolhidas. Opção paga sem custo
      // cadastrado na receita privada deixa a linha sem custo (pedido fora da margem).
      const custoUnitarioMicro = custoDaLinha(receitaPorId.get(pedida.produtoId), preco.opcoes);
      linhas.push({
        produtoId: pedida.produtoId, nome: p.nome,
        precoBaseCentavos: preco.precoBaseCentavos, precoCentavos: preco.precoUnitarioCentavos,
        opcoes: preco.opcoes, custoUnitarioMicro,
        quantidade: pedida.quantidade, categoriaId: p.categoriaId
      });
    }

    // A categoria do produto também precisa estar ativa (senão ele nem aparece no cardápio)
    const categoriaIds = [...new Set(linhas.map((l) => l.categoriaId))];
    const categoriasInativas = new Set();
    if (categoriaIds.length) {
      const catSnaps = await t.getAll(...categoriaIds.map((id) => restRef.collection("categorias").doc(id)));
      catSnaps.forEach((snap) => {
        if (!snap.exists || snap.data().ativo !== true) categoriasInativas.add(snap.id);
      });
    }
    const validas = [];
    for (const linha of linhas) {
      if (categoriasInativas.has(linha.categoriaId)) {
        if (!naoDisponiveis.includes(linha.produtoId)) naoDisponiveis.push(linha.produtoId);
      } else validas.push(linha);
    }
    if (naoDisponiveis.length) {
      throw new ErroPedido(409, "Alguns itens não estão mais disponíveis.", {
        codigo: "produto_indisponivel", produtoIds: naoDisponiveis
      });
    }

    // Preços SEMPRE vêm do Firestore
    // precoCentavos é o unitário FINAL da linha (base + opções); precoBaseCentavos guarda a base
    // e opcoes é a cópia do que foi escolhido (nomes e preços congelados na venda).
    const itens = validas.map((l) => ({
      produtoId: l.produtoId, nome: l.nome,
      precoBaseCentavos: l.precoBaseCentavos, precoCentavos: l.precoCentavos,
      opcoes: l.opcoes,
      quantidade: l.quantidade, subtotalCentavos: l.precoCentavos * l.quantidade,
      custoUnitarioMicro: l.custoUnitarioMicro // null sem receita ou com opção paga sem custo (só o restaurante vê)
    }));
    const custoCompleto = itens.every((i) => i.custoUnitarioMicro !== null);
    const custoTotalMicro = custoCompleto
      ? itens.reduce((soma, i) => soma + i.custoUnitarioMicro * i.quantidade, 0) : null;
    const subtotal = itens.reduce((soma, i) => soma + i.subtotalCentavos, 0);
    // Na retirada a taxa é zero — inclusive a "original": guardar a taxa de entrega aqui faria o
    // resumo contar um frete grátis que ninguém deu (descontoEntrega = original − cobrada) e o
    // painel mostraria "frete grátis" num pedido que nunca teve entrega.
    // Taxa: retirada zero; com taxa por bairro, a do bairro escolhido (fora da lista = recusa
    // com saída na mensagem); sem lista, a taxa única de sempre. Inclusive a "original" zero na
    // retirada, para o resumo não contar um frete grátis que ninguém deu.
    const taxaInfo = taxaDoPedido(rest, { tipoPedido, bairroId, bairroNome });
    if (!taxaInfo.ok) throw new ErroPedido(409, taxaInfo.motivo, { codigo: taxaInfo.codigo });
    const taxaOriginal = taxaInfo.taxaCentavos;
    // Pedido mínimo da loja: sobre os produtos (com adicionais), antes de cupom/pontos, nos dois tipos
    const minimoLoja = pedidoMinimoCentavos(rest);
    if (minimoLoja > 0 && subtotal < minimoLoja) {
      throw new ErroPedido(409,
        `O pedido mínimo deste restaurante é ${moeda(minimoLoja)} em produtos. Adicione mais itens para continuar.`,
        { codigo: "pedido_minimo", pedidoMinimoCentavos: minimoLoja });
    }
    const tempoEstimado = tempoEstimadoMin(rest, tipoPedido); // null = restaurante não cadastrou previsão

    // Cupom: validado AQUI, dentro da transação, com o contador de usos lido no mesmo instante.
    // Dois pedidos simultâneos com o último uso: o Firestore repete o segundo, que então vê o limite
    // atingido e é recusado. (O desconto só incide sobre os produtos; o frete grátis zera a taxa.)
    let desconto = 0;
    let taxa = taxaOriginal;
    let cupomUsado = null;
    if (cupomRef) {
      const av = avaliarCupom(cupomSnap.exists ? cupomSnap.data() : null,
        { subtotalCentavos: subtotal, taxaCentavos: taxaOriginal, agora, tipoPedido });
      if (!av.ok) throw new ErroPedido(409, av.motivo, { codigo: "cupom_invalido" });
      desconto = av.descontoCentavos;
      taxa = av.taxaFinalCentavos;
      cupomUsado = { ...av.cupom, codigo: codigoCupom };
    }

    // Pontos de indicação: 1 ponto = R$ 0,01, até o percentual máximo dos produtos (cupom já descontado)
    const configInd = lerConfig(configIndSnap.exists ? configIndSnap.data() : null);
    let descontoPontos = 0;
    if (usarPontos) {
      if (!configInd.ativa) {
        throw new ErroPedido(409, "O programa de indicação não está ativo no momento.", { codigo: "pontos_indisponiveis" });
      }
      descontoPontos = descontoDePontos({
        subtotalCentavos: subtotal, descontoCupomCentavos: desconto,
        saldo: pontosSnap.exists ? Number(pontosSnap.data().saldo) || 0 : 0,
        percentualMaximo: configInd.percentualMaximo
      });
    }

    // Indicação do amigo: só no PRIMEIRO pedido da conta, nunca de si mesmo, com o programa ligado e pedido mínimo.
    // Os pontos de quem indicou só entram quando este pedido for ENTREGUE (veja atualizar-status).
    let indicacao = null;
    if (codigoIndSnap && codigoIndSnap.exists && configInd.ativa) {
      const indicadorUid = String(codigoIndSnap.data().uid || "");
      const produtosLiquidos = subtotal - desconto - descontoPontos;
      if (indicadorUid && indicadorUid !== clienteUid && produtosLiquidos >= configInd.pedidoMinimoCentavos) {
        const anteriores = await t.get(db.collection("clientes").doc(clienteUid).collection("pedidos").limit(1));
        if (anteriores.docs.length === 0) {
          indicacao = {
            indicadorUid, codigo: codigoIndicacao, pontos: configInd.pontosPorIndicacao,
            limite: configInd.limiteIndicacoes, status: "pendente"
          };
        }
      }
    }

    const descontoTotal = desconto + descontoPontos; // o que sai do preço dos produtos (cupom + pontos)
    const total = subtotal - descontoTotal + taxa;
    if (total > LIMITE_TOTAL_CENTAVOS) throw new ErroPedido(400, "Pedido acima do limite permitido.");
    if (totalEsperado !== null && totalEsperado !== total) {
      throw new ErroPedido(409, "Os preços mudaram. Confira o novo total antes de enviar.", {
        codigo: "preco_mudou", totalCentavos: total
      });
    }
    if (trocoPara !== null && trocoPara < total) {
      throw new ErroPedido(400, "O valor do troco precisa ser maior ou igual ao total do pedido.");
    }

    // ----- Gravações (só depois de todas as leituras) -----
    const numero = (contadorSnap.exists ? Number(contadorSnap.data().ultimo) || 0 : 0) + 1;
    t.set(contadorRef, { ultimo: numero });
    t.set(limiteTelRef, { janelaInicio: janelaTel.janelaInicio, contagem: janelaTel.contagem, atualizadoEm: FieldValue.serverTimestamp(), expiraEm: expiraEm() });
    t.set(limiteIpRef, { janelaInicio: janelaIp.janelaInicio, contagem: janelaIp.contagem, atualizadoEm: FieldValue.serverTimestamp(), expiraEm: expiraEm() });
    t.set(limiteContaRef, { janelaInicio: janelaConta.janelaInicio, contagem: janelaConta.contagem, atualizadoEm: FieldValue.serverTimestamp(), expiraEm: expiraEm() });
    // Soma o uso do cupom na MESMA transação (cancelar o pedido devolve o uso: veja _status.js)
    if (cupomRef) t.update(cupomRef, { usos: FieldValue.increment(1) });
    // Gasta os pontos agora (se o pedido for cancelado, eles voltam) e conta a indicação como pendente
    if (descontoPontos > 0) {
      t.set(pontosRef, { saldo: FieldValue.increment(-descontoPontos), usadoTotal: FieldValue.increment(descontoPontos) }, { merge: true });
    }
    if (indicacao) {
      t.set(restRef.collection("pontos").doc(indicacao.indicadorUid), { pendentes: FieldValue.increment(1) }, { merge: true });
    }

    // Pedido completo: só o restaurante lê.
    // resumoContado: este pedido entra no resumo diário (pedidos antigos, sem a marca, ficam de fora).
    // resumoDia: o dia (Brasília) do resumo onde ele foi contado; entrega e cancelamento somam no mesmo dia.
    const criadoEmData = new Date();
    const resumoDia = diaSP(criadoEmData);
    t.create(pedidoRef, {
      numero,
      tipo: tipoPedido,                 // "entrega" ou "retirada" (pedidos antigos, sem o campo, são entrega)
      ...(retirada ? { enderecoRetirada } : {}), // onde o cliente busca (endereço do restaurante, público)
      ...(tempoEstimado ? { tempoEstimadoMin: tempoEstimado } : {}), // previsão congelada na criação
      status: "novo",
      restauranteId,
      restauranteNome: rest.nome,
      itens,
      subtotalCentavos: subtotal,
      descontoCentavos: descontoTotal,  // desconto total sobre os produtos (cupom + pontos)
      descontoCupomCentavos: desconto,  // parte do cupom (percentual ou fixo)
      descontoPontosCentavos: descontoPontos, // parte dos pontos de indicação
      pontosUsados: descontoPontos,     // 1 ponto = 1 centavo; voltam ao saldo se o pedido for cancelado
      indicacao,                        // { indicadorUid, codigo, pontos, limite, status } ou null
      taxaOriginalCentavos: taxaOriginal,
      taxaEntregaCentavos: taxa,        // taxa cobrada (0 com frete grátis ou na retirada)
      cupom: cupomUsado,                // { codigo, tipo, valor } ou null
      totalCentavos: total,
      cliente: { nome, telefone },
      entrega: { endereco, referencia, ...(taxaInfo.bairro ? { bairroId: taxaInfo.bairro.id, bairro: taxaInfo.bairro.nome } : {}) }, // retirada: vazios, nada do cliente é gravado
      observacao,
      pagamento: { forma, trocoParaCentavos: trocoPara },
      custoCompleto,
      custoTotalMicro,
      clienteUid,                       // conta Google do cliente (só o UID: sem e-mail nem nome do Google)
      assinatura,                       // impressão do conteúdo, para recusar reenvio com dados diferentes
      consentimentoAnalise: consentimento,
      analise,                          // { bairro, faixaEtaria, comoConheceu } ou null (só com consentimento)
      cancelamentoSolicitado: false,
      resumoContado: true,
      resumoDia,
      criadoEm: FieldValue.serverTimestamp(),
      atualizadoEm: FieldValue.serverTimestamp()
    });
    gravarResumo(t, restRef, { resumoContado: true, resumoDia }, { tipo: "criado" }, criadoEmData);
    t.create(indiceRef, {
      restauranteId, restauranteNome: rest.nome, numero, tipo: tipoPedido, totalCentavos: total, criadoEm: FieldValue.serverTimestamp()
    });

    // Acompanhamento público: sem telefone, sem endereço, sem observação
    t.create(acompRef, {
      numero,
      tipo: tipoPedido,
      ...(retirada ? { enderecoRetirada } : {}), // endereço do RESTAURANTE (público): é onde o cliente busca
      ...(tempoEstimado ? { tempoEstimadoMin: tempoEstimado } : {}), // previsão (sem bairro: dado do cliente não vai ao público)
      status: "novo",
      restauranteNome: rest.nome,
      primeiroNome: nome.split(" ")[0].slice(0, 30),
      itens: itens.map((i) => ({
        nome: i.nome, quantidade: i.quantidade, subtotalCentavos: i.subtotalCentavos,
        opcoes: i.opcoes // nomes/preços das opções (público, igual ao cardápio): sem custo, sem dados pessoais
      })),
      subtotalCentavos: subtotal,
      descontoCentavos: descontoTotal,
      descontoCupomCentavos: desconto,
      descontoPontosCentavos: descontoPontos,
      cupomCodigo: cupomUsado ? cupomUsado.codigo : null,
      taxaOriginalCentavos: taxaOriginal,
      taxaEntregaCentavos: taxa,
      totalCentavos: total,
      pagamento: { forma, trocoParaCentavos: trocoPara },
      cancelamentoSolicitado: false,
      criadoEm: FieldValue.serverTimestamp(),
      atualizadoEm: FieldValue.serverTimestamp()
    });
    return { duplicado: false, pedidoId, numero, totalCentavos: total };
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ erro: "Método não permitido." });
  }
  try {
    const db = iniciarFirebase();
    const cliente = await clienteDaRequisicao(req); // sem login Google: 401 antes de qualquer leitura
    const corpo = lerCorpo(req);
    const resultado = await criarPedido(db, corpo, ipDoCliente(req), cliente.uid);
    if (!resultado.duplicado) {
      // Avisa o celular do restaurante (mesmo com o app fechado). Na Vercel, o aviso segue em segundo plano
      // enquanto o cliente já recebe a resposta; sem waitUntil, espera terminar antes de responder.
      // Nunca derruba o pedido: erros do aviso só vão para o log.
      await emSegundoPlano(enviarAviso(db, String(corpo.restauranteId), `Novo pedido #${resultado.numero}`,
        `Total ${moeda(resultado.totalCentavos)}. Toque para abrir.`, origemDe(req)));
    }
    return res.status(resultado.duplicado ? 200 : 201).json({ ok: true, ...resultado });
  } catch (erro) {
    if (erro instanceof ErroPedido) {
      return res.status(erro.status).json({ erro: erro.message, ...erro.extra });
    }
    console.error("criar-pedido:", erro);
    return res.status(500).json({ erro: "Não foi possível registrar o pedido. Tente novamente." });
  }
};
