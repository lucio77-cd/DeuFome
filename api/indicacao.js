// Deu Fome — POST /api/indicacao (função serverless da Vercel)
// Devolve ao cliente logado (Google) o que ele precisa para a aba "Indicação" e para o carrinho:
// se o programa está ligado, as regras, o código de indicação dele e o saldo de pontos.
// Corpo: { restauranteId }   Cabeçalho: Authorization: Bearer <token do Google>
// Resposta: { ok, ativa, codigo, pontosPorIndicacao, percentualMaximo, pedidoMinimoCentavos, limiteIndicacoes,
//             saldo, ganhoTotal, usadoTotal, indicacoesPagas, indicacoesPendentes }

const { ErroPedido, iniciarFirebase, hash, limitarPorJanela, clienteDaRequisicao, lerCorpo } = require("./_comum");
const { lerConfig, garantirCodigo } = require("./_indicacao");

const ID_RE = /^[A-Za-z0-9]{1,64}$/;
const JANELA_MS = 10 * 60 * 1000;
const MAX_CONSULTAS = 60; // por conta, a cada 10 minutos

async function consultar(db, uid, corpo) {
  const restauranteId = String(corpo.restauranteId || "");
  if (!ID_RE.test(restauranteId)) throw new ErroPedido(400, "Restaurante inválido.");

  await limitarPorJanela(db, "ind_" + hash(uid), MAX_CONSULTAS, JANELA_MS,
    "Muitas consultas. Aguarde alguns minutos e tente de novo.");

  const restRef = db.collection("restaurantes").doc(restauranteId);
  const [restSnap, configSnap, pontosSnap] = await Promise.all([
    restRef.get(), restRef.collection("config").doc("indicacao").get(), restRef.collection("pontos").doc(uid).get()
  ]);
  if (!restSnap.exists || restSnap.data().ativo !== true) {
    throw new ErroPedido(404, "Restaurante não encontrado ou indisponível.");
  }
  const config = lerConfig(configSnap.exists ? configSnap.data() : null);
  const p = pontosSnap.exists ? pontosSnap.data() : {};
  const num = (v) => Math.max(0, Number(v) || 0);
  const codigo = await garantirCodigo(db, hash, uid);
  return {
    ...config,
    codigo,
    saldo: num(p.saldo),
    ganhoTotal: num(p.ganhoTotal),
    usadoTotal: num(p.usadoTotal),
    indicacoesPagas: num(p.indicacoesPagas),
    indicacoesPendentes: num(p.pendentes)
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
    const cliente = await clienteDaRequisicao(req);
    const resultado = await consultar(db, cliente.uid, lerCorpo(req));
    return res.status(200).json({ ok: true, ...resultado });
  } catch (erro) {
    if (erro instanceof ErroPedido) {
      return res.status(erro.status).json({ erro: erro.message, ...erro.extra });
    }
    console.error("indicacao:", erro);
    return res.status(500).json({ erro: "Não foi possível carregar a indicação. Tente novamente." });
  }
};
