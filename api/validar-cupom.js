// Deu Fome — POST /api/validar-cupom (função serverless da Vercel)
// O cliente digita o código no carrinho e esta função diz se vale, quanto desconta e o novo total.
// É só uma PRÉVIA: quem decide de verdade é /api/criar-pedido, que valida o cupom de novo e soma o uso
// dentro da transação do pedido. O desconto é sempre calculado aqui no servidor, com preços do Firestore.
//
// Corpo: { restauranteId, codigo, itens: [{ produtoId, quantidade, opcoes?: [{ grupoId, opcaoId }] }],
//          tipo?: "entrega" | "retirada", bairroId?: string, bairro?: string } — o subtotal já inclui os adicionais (api/_preco.js, mesma
//          função do criar-pedido), então cupom percentual/fixo incide sobre base + opções.
// Resposta 200: { ok, codigo, tipo, valor, subtotalCentavos, descontoCentavos, taxaCentavos, totalCentavos }
// Erros: 400 (dados), 409 { codigo: "cupom_invalido" | "produto_indisponivel" | "opcoes_invalidas" }, 429

const { ErroPedido, iniciarFirebase, hash, limitarPorJanela, janelaEsgotada, ipDoCliente, lerCorpo } = require("./_comum");
const { normalizarCodigo, avaliarCupom } = require("./_cupom");
const { agruparItens, precoDaLinha } = require("./_preco");
const { taxaDoPedido } = require("./_entrega");

const ID_RE = /^[A-Za-z0-9]{1,64}$/;
const JANELA_MS = 10 * 60 * 1000;
const MAX_CONFERENCIAS_IP = 20; // por IP, a cada 10 minutos: só as tentativas que FALHAM contam (impede adivinhar códigos)
const MAX_CONSULTAS_IP = 300;   // por IP, a cada 10 minutos: teto geral (inclui as que dão certo, ex.: mexer na quantidade do carrinho)
const MAX_POR_ITEM = 20;

async function validar(db, corpo, ip) {
  const restauranteId = String(corpo.restauranteId || "");
  if (!ID_RE.test(restauranteId)) throw new ErroPedido(400, "Restaurante inválido.");
  // Tipo do pedido: ausente = entrega (páginas antigas em cache); outro valor é erro do cliente
  const tipoPedido = corpo.tipo == null ? "entrega" : String(corpo.tipo);
  if (tipoPedido !== "entrega" && tipoPedido !== "retirada") throw new ErroPedido(400, "Tipo de pedido inválido.");

  // Conferir um cupom que vale NÃO gasta o limite de chutes: o cliente refaz esta conferência a cada + ou − no carrinho.
  const chaveChutes = "cup_" + hash(ip);
  const msgChutes = "Muitas tentativas de cupom. Aguarde alguns minutos e tente de novo.";
  await janelaEsgotada(db, chaveChutes, MAX_CONFERENCIAS_IP, JANELA_MS, msgChutes);
  const registrarFalha = () => limitarPorJanela(db, chaveChutes, MAX_CONFERENCIAS_IP, JANELA_MS, msgChutes);

  const codigo = normalizarCodigo(corpo.codigo);
  if (!codigo) {
    await registrarFalha();
    throw new ErroPedido(409, "Cupom inválido.", { codigo: "cupom_invalido" });
  }

  // Linha = produto + opções (mesmo agrupamento do criar-pedido)
  const agrupado = agruparItens(corpo.itens, { maxPorItem: MAX_POR_ITEM });
  if (!agrupado.ok) throw new ErroPedido(400, agrupado.motivo);
  const linhasPedidas = agrupado.linhas;

  await limitarPorJanela(db, "cupt_" + hash(ip), MAX_CONSULTAS_IP, JANELA_MS,
    "Muitas consultas de cupom. Aguarde alguns minutos e tente de novo.");

  const restRef = db.collection("restaurantes").doc(restauranteId);
  const produtoRefs = [...new Set(linhasPedidas.map((l) => l.produtoId))].map((id) => restRef.collection("produtos").doc(id));
  const [restSnap, cupomSnap, ...produtoSnaps] = await Promise.all([
    restRef.get(), restRef.collection("cupons").doc(codigo).get(), ...produtoRefs.map((r) => r.get())
  ]);
  if (!restSnap.exists || restSnap.data().ativo !== true) {
    throw new ErroPedido(404, "Restaurante não encontrado ou indisponível.");
  }
  const rest = restSnap.data();

  const produtoPorId = new Map(produtoSnaps.map((snap, i) => [produtoRefs[i].id, snap.exists ? snap.data() : null]));
  let subtotal = 0;
  const naoDisponiveis = [];
  for (const pedida of linhasPedidas) {
    const produto = produtoPorId.get(pedida.produtoId);
    if (!produto || produto.ativo !== true || produto.disponivel !== true
      || !Number.isInteger(produto.precoCentavos) || produto.precoCentavos <= 0) {
      if (!naoDisponiveis.includes(pedida.produtoId)) naoDisponiveis.push(pedida.produtoId);
      continue;
    }
    const preco = precoDaLinha(produto, pedida.opcoes);
    // Opção que não vale mais não é chute de cupom: não conta no limite de tentativas
    if (!preco.ok) throw new ErroPedido(409, preco.motivo, { codigo: "opcoes_invalidas" });
    subtotal += preco.precoUnitarioCentavos * pedida.quantidade;
  }
  if (naoDisponiveis.length) {
    throw new ErroPedido(409, "Alguns itens não estão mais disponíveis.", { codigo: "produto_indisponivel", produtoIds: naoDisponiveis });
  }

  // Retirada: taxa zero e cupom de frete grátis recusado (mesma regra do criar-pedido, em _cupom.js).
  // Se a retirada foi desligada, avisa já na prévia em vez de mostrar um total que o pedido vai recusar.
  if (tipoPedido === "retirada" && !(rest.aceitaRetirada === true && String(rest.endereco || "").trim())) {
    throw new ErroPedido(409, "Este restaurante não está aceitando retirada no balcão no momento. Escolha entrega para continuar.", { codigo: "retirada_indisponivel" });
  }
  // Taxa igual à do criar-pedido: retirada zero, taxa do bairro escolhido ou taxa única.
  // Bairro fora da área não é chute de cupom: avisa já na prévia, sem contar tentativa.
  const taxaInfo = taxaDoPedido(rest, {
    tipoPedido, bairroId: String(corpo.bairroId || "").slice(0, 64),
    bairroNome: String(corpo.bairro || "").slice(0, 60)
  });
  if (!taxaInfo.ok) throw new ErroPedido(409, taxaInfo.motivo, { codigo: taxaInfo.codigo });
  const taxa = taxaInfo.taxaCentavos;
  const av = avaliarCupom(cupomSnap.exists ? cupomSnap.data() : null, { subtotalCentavos: subtotal, taxaCentavos: taxa, agora: Date.now(), tipoPedido });
  if (!av.ok) {
    await registrarFalha(); // cupom inexistente, vencido, esgotado ou abaixo do mínimo: conta como tentativa
    throw new ErroPedido(409, av.motivo, { codigo: "cupom_invalido" });
  }

  return {
    codigo, tipo: av.cupom.tipo, valor: av.cupom.valor,
    subtotalCentavos: subtotal, descontoCentavos: av.descontoCentavos,
    taxaCentavos: av.taxaFinalCentavos, totalCentavos: av.totalCentavos
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ erro: "Método não permitido." });
  }
  try {
    const db = iniciarFirebase();
    const resultado = await validar(db, lerCorpo(req), ipDoCliente(req));
    return res.status(200).json({ ok: true, ...resultado });
  } catch (erro) {
    if (erro instanceof ErroPedido) {
      return res.status(erro.status).json({ erro: erro.message, ...erro.extra });
    }
    console.error("validar-cupom:", erro);
    return res.status(500).json({ erro: "Não foi possível conferir o cupom. Tente novamente." });
  }
};
