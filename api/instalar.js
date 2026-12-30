// Deu Fome — POST /api/instalar (função serverless da Vercel): PRIMEIRO ACESSO.
// Quem entra com o Google e preenche os dados do restaurante vira o gestor (config/gestor) e o restaurante é criado.
// Só funciona UMA vez: com o sistema já configurado, responde 409. Se o banco ainda não existir, tenta criá-lo;
// depois tenta publicar o firestore.rules. O que o Google não permitir volta em "faltaFazer".
//
// Corpo: { nome, taxaEntregaCentavos, horarioAbertura, horarioFechamento, endereco?, aceitaRetirada? }
// Cabeçalho: Authorization: Bearer <token Google>
// Resposta 201: { ok, restauranteId, regrasPublicadas }  | 503 { codigo: "banco_nao_pronto" }

const { FieldValue } = require("firebase-admin/firestore");
const {
  ErroPedido, iniciarFirebase, hash, clienteDaRequisicao, limitarPorJanela, ipDoCliente, lerCorpo, texto
} = require("./_comum");
const { bancoNaoExiste, criarBanco, publicarRegras } = require("./_instalacao");

const HORA_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const TAXA_MAXIMA = 100000;

async function instalar(db, uid, corpo) {
  const nome = texto(corpo.nome, "nome do restaurante", 2, 80);
  const taxa = corpo.taxaEntregaCentavos;
  if (!Number.isInteger(taxa) || taxa < 0 || taxa > TAXA_MAXIMA) throw new ErroPedido(400, "Verifique o campo: taxa de entrega.");
  const abertura = String(corpo.horarioAbertura || "");
  const fechamento = String(corpo.horarioFechamento || "");
  if (!HORA_RE.test(abertura) || !HORA_RE.test(fechamento)) throw new ErroPedido(400, "Verifique o campo: horário.");
  // Retirada no balcão (opcional no primeiro acesso; desligada por padrão). Ligada exige o endereço
  // do restaurante, senão o cliente não sabe onde buscar o pedido.
  const aceitaRetirada = corpo.aceitaRetirada === true;
  const endereco = texto(corpo.endereco, "endereço do restaurante", 0, 160);
  if (aceitaRetirada && endereco.length < 5) {
    throw new ErroPedido(400, "Para aceitar retirada no balcão, informe o endereço do restaurante (rua, número, bairro).");
  }

  const gestorRef = db.collection("config").doc("gestor");
  const restRef = db.collection("restaurantes").doc();
  return db.runTransaction(async (t) => {
    const [gestorSnap, existentes] = await Promise.all([t.get(gestorRef), t.get(db.collection("restaurantes").limit(1))]);
    if (gestorSnap.exists || existentes.docs.length > 0) {
      throw new ErroPedido(409, "O sistema já foi configurado. Entre com a conta do dono.", { codigo: "ja_instalado" });
    }
    t.create(restRef, {
      nome, taxaEntregaCentavos: taxa, horarioAbertura: abertura, horarioFechamento: fechamento,
      endereco, aceitaRetirada,
      aberto: false, ativo: true, criadoPor: uid, criadoEm: FieldValue.serverTimestamp(), atualizadoEm: FieldValue.serverTimestamp()
    });
    t.create(gestorRef, { uid, criadoEm: FieldValue.serverTimestamp() });
    return { restauranteId: restRef.id };
  });
}

// Tenta instalar; se o banco não existir, pede para o Google criar e avisa para tentar de novo em instantes.
async function instalarComBanco(db, uid, corpo) {
  try {
    return await instalar(db, uid, corpo);
  } catch (erro) {
    if (!bancoNaoExiste(erro)) throw erro;
    try {
      await criarBanco();
    } catch (falha) {
      console.error("instalar/criarBanco:", falha && falha.message);
      throw new ErroPedido(503, "O banco de dados ainda não existe e não consegui criá-lo sozinho. No Firebase, abra Firestore Database, toque em Criar banco de dados (modo produção) e depois toque aqui de novo.", { codigo: "banco_manual" });
    }
    throw new ErroPedido(503, "Estou criando o banco de dados. Aguarde cerca de 1 minuto e toque em Cadastrar de novo.", { codigo: "banco_nao_pronto" });
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ erro: "Método não permitido." });
  }
  try {
    const db = iniciarFirebase();
    const { uid } = await clienteDaRequisicao(req); // entrou com o Google (e-mail verificado)
    await limitarPorJanela(db, "inst_" + hash(ipDoCliente(req)), 10, 10 * 60 * 1000, "Muitas tentativas. Aguarde alguns minutos.");
    const resultado = await instalarComBanco(db, uid, lerCorpo(req));
    const regrasPublicadas = await publicarRegras();
    return res.status(201).json({ ok: true, ...resultado, regrasPublicadas });
  } catch (erro) {
    if (erro instanceof ErroPedido) {
      return res.status(erro.status).json({ erro: erro.message, ...erro.extra });
    }
    console.error("instalar:", erro);
    return res.status(500).json({ erro: "Não foi possível configurar o restaurante. Tente novamente." });
  }
};
