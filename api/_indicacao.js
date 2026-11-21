// Deu Fome — programa de INDICAÇÃO (pontos). O restaurante liga/desliga e define os valores em
// restaurantes/{id}/config/indicacao. O nome começa com "_" para a Vercel NÃO expor este arquivo como endereço.
//
// Como funciona:
//  - Cada cliente (conta Google) tem um código de indicação fixo, derivado do UID (codigosIndicacao/{codigo}).
//  - O amigo abre o link /?ref=CODIGO e faz o PRIMEIRO pedido. O pedido guarda a indicação como "pendente".
//  - Quando o restaurante marca o pedido como ENTREGUE, quem indicou ganha os pontos. Cancelado: não ganha nada.
//  - 1 ponto = R$ 0,01 de desconto. No carrinho, os pontos abatem até "percentualMaximo" % do valor dos produtos.
//  - Pontos usados num pedido que depois é cancelado voltam para o saldo.
// Saldo e contadores: restaurantes/{id}/pontos/{uid} (só o servidor lê e grava).

const { FieldValue } = require("firebase-admin/firestore");

const PADRAO = {
  ativa: false,
  pontosPorIndicacao: 500,     // R$ 5,00 para quem indica
  percentualMaximo: 50,        // pontos cobrem no máximo 50% dos produtos do pedido
  pedidoMinimoCentavos: 2000,  // o primeiro pedido do amigo precisa ter pelo menos R$ 20,00 em produtos
  limiteIndicacoes: 50         // máximo de indicações pagas por pessoa
};

const CODIGO_RE = /^[A-F0-9]{10}$/;

const inteiroEntre = (v, min, max, padrao) => (Number.isInteger(v) && v >= min && v <= max ? v : padrao);

// Lê o documento de configuração (ou nada) e devolve valores sempre válidos.
// ATENÇÃO: os limites daqui são os mesmos de validIndicacao() em firestore.rules.
function lerConfig(dados) {
  const d = dados && typeof dados === "object" ? dados : {};
  return {
    ativa: d.ativa === true,
    pontosPorIndicacao: inteiroEntre(d.pontosPorIndicacao, 1, 100000, PADRAO.pontosPorIndicacao),
    percentualMaximo: inteiroEntre(d.percentualMaximo, 1, 100, PADRAO.percentualMaximo),
    pedidoMinimoCentavos: inteiroEntre(d.pedidoMinimoCentavos, 0, 1000000, PADRAO.pedidoMinimoCentavos),
    limiteIndicacoes: inteiroEntre(d.limiteIndicacoes, 1, 1000, PADRAO.limiteIndicacoes)
  };
}

// Código fixo do cliente: 10 caracteres hexadecimais maiúsculos derivados do UID (HMAC com o segredo do servidor)
function codigoDoUsuario(hash, uid) {
  return hash("ind_" + uid).slice(0, 10).toUpperCase();
}

function normalizarCodigo(valor) {
  const c = String(valor == null ? "" : valor).trim().toUpperCase();
  return CODIGO_RE.test(c) ? c : null;
}

// Quanto de desconto os pontos dão. 1 ponto = 1 centavo.
// ATENÇÃO: mesma conta de descontoDePontos() em js/indicacao-calculo.js. Se mudar uma, mude a outra.
function descontoDePontos({ subtotalCentavos, descontoCupomCentavos, saldo, percentualMaximo }) {
  const base = Math.max(0, subtotalCentavos - descontoCupomCentavos);
  const teto = Math.floor((base * percentualMaximo) / 100);
  return Math.max(0, Math.min(Math.floor(saldo) || 0, teto));
}

// Consulta (e cria, se faltar) o código do cliente. Em transação: dois cliques juntos não criam dois documentos.
async function garantirCodigo(db, hash, uid) {
  const codigo = codigoDoUsuario(hash, uid);
  const ref = db.collection("codigosIndicacao").doc(codigo);
  await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (snap.exists) return;
    t.create(ref, { uid, criadoEm: FieldValue.serverTimestamp() });
  });
  return codigo;
}

// Efeitos de uma mudança de status sobre os pontos. As LEITURAS acontecem aqui; as gravações só em escrever(t).
// Chamar ANTES de qualquer t.update/t.set da transação e depois chamar escrever(t) junto com as gravações.
// Devolve { dadosPedido, escrever } ou null se não há nada a fazer.
async function prepararEfeitosDePontos(t, restRef, pedido, novoStatus) {
  const pontosDe = (uid) => restRef.collection("pontos").doc(uid);
  const ind = pedido.indicacao && pedido.indicacao.status === "pendente" ? pedido.indicacao : null;

  if (novoStatus === "cancelado") {
    const usados = Number(pedido.pontosUsados) || 0;
    if (!ind && usados <= 0) return null;
    return {
      dadosPedido: ind ? { indicacao: { ...pedido.indicacao, status: "cancelada" } } : {},
      escrever(tx) {
        // Pontos gastos neste pedido voltam para quem gastou
        if (usados > 0 && pedido.clienteUid) {
          tx.set(pontosDe(pedido.clienteUid),
            { saldo: FieldValue.increment(usados), usadoTotal: FieldValue.increment(-usados) }, { merge: true });
        }
        // A indicação deixa de estar pendente, sem pontos
        if (ind) tx.set(pontosDe(ind.indicadorUid), { pendentes: FieldValue.increment(-1) }, { merge: true });
      }
    };
  }

  if (novoStatus === "entregue" && ind) {
    const indicadorSnap = await t.get(pontosDe(ind.indicadorUid));
    const pagas = indicadorSnap.exists ? Number(indicadorSnap.data().indicacoesPagas) || 0 : 0;
    const limite = Number.isInteger(ind.limite) ? ind.limite : PADRAO.limiteIndicacoes;
    const pontos = Number.isInteger(ind.pontos) ? ind.pontos : 0;
    if (pagas >= limite || pontos <= 0) {
      return {
        dadosPedido: { indicacao: { ...pedido.indicacao, status: "limite" } },
        escrever(tx) { tx.set(pontosDe(ind.indicadorUid), { pendentes: FieldValue.increment(-1) }, { merge: true }); }
      };
    }
    return {
      dadosPedido: { indicacao: { ...pedido.indicacao, status: "paga" } },
      escrever(tx) {
        tx.set(pontosDe(ind.indicadorUid), {
          pendentes: FieldValue.increment(-1),
          indicacoesPagas: FieldValue.increment(1),
          saldo: FieldValue.increment(pontos),
          ganhoTotal: FieldValue.increment(pontos),
          atualizadoEm: FieldValue.serverTimestamp()
        }, { merge: true });
      }
    };
  }
  return null;
}

module.exports = {
  PADRAO, lerConfig, codigoDoUsuario, normalizarCodigo, descontoDePontos, garantirCodigo, prepararEfeitosDePontos
};
