// Deu Fome — tempo estimado, taxa por bairro e pedido mínimo (puros, sem Firebase: testáveis).
// O nome começa com "_" para a Vercel NÃO expor este arquivo como endereço.
//
// Tudo é OPCIONAL e desligado por padrão: restaurante antigo, sem os campos, continua igual.
//   tempoPreparoMin / tempoEntregaMin — minutos (0 ou ausente = não mostrar previsão)
//   taxasBairro — [{ id, bairro, taxaCentavos }] (ausente/vazia = taxa única taxaEntregaCentavos)
//   pedidoMinimoCentavos — mínimo de produtos (0 ou ausente = sem mínimo)
// Quem decide é o servidor: criar-pedido e validar-cupom usam estas mesmas funções.

const MAX_BAIRROS = 50;
const TEMPO_MAXIMO_MIN = 240;
const TAXA_MAXIMA_CENTAVOS = 100000;      // R$ 1.000,00 (mesmo teto da taxa única nas regras)
const MINIMO_MAXIMO_CENTAVOS = 1000000;   // R$ 10.000,00

const inteiroEntre = (valor, min, max) =>
  Number.isInteger(valor) && valor >= min && valor <= max ? valor : 0;

// Comparação de nome de bairro sem acento/caixa/espaço repetido ("São José" = "sao  jose")
function normalizarBairro(nome) {
  return String(nome == null ? "" : nome).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

// Lista de bairros válida do restaurante: entradas malformadas são ignoradas (o painel valida ao
// salvar; aqui é defesa para dado gravado à mão no Console não quebrar a venda). Id repetido: vale o primeiro.
function lerTaxasBairro(rest) {
  const bruto = rest && Array.isArray(rest.taxasBairro) ? rest.taxasBairro : [];
  const vistos = new Set();
  const lista = [];
  for (const item of bruto.slice(0, MAX_BAIRROS)) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || "");
    const bairro = String(item.bairro || "").replace(/\s+/g, " ").trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || vistos.has(id)) continue;
    if (bairro.length < 1 || bairro.length > 60) continue;
    if (!Number.isInteger(item.taxaCentavos) || item.taxaCentavos < 0 || item.taxaCentavos > TAXA_MAXIMA_CENTAVOS) continue;
    vistos.add(id);
    lista.push({ id, bairro, taxaCentavos: item.taxaCentavos });
  }
  return lista;
}

// Taxa do pedido conforme o tipo e o bairro escolhido.
// Retirada: zero, bairro ignorado. Sem lista de bairros: taxa única de sempre.
// Com lista: o cliente precisa escolher um bairro da lista (por id, ou pelo nome — páginas
// antigas e o campo de análise mandam nome). "Outro bairro"/não informado = fora da área,
// com saída na mensagem (retirada, se aceita) em vez de só bloquear a venda.
function taxaDoPedido(rest, { tipoPedido, bairroId, bairroNome }) {
  if (tipoPedido === "retirada") return { ok: true, taxaCentavos: 0, bairro: null };
  const lista = lerTaxasBairro(rest);
  if (!lista.length) {
    return {
      ok: true, bairro: null,
      taxaCentavos: Number.isInteger(rest.taxaEntregaCentavos) ? rest.taxaEntregaCentavos : 0
    };
  }
  const id = String(bairroId || "");
  let achado = id ? lista.find((b) => b.id === id) : null;
  if (!achado && bairroNome) {
    const alvo = normalizarBairro(bairroNome);
    if (alvo) achado = lista.find((b) => normalizarBairro(b.bairro) === alvo) || null;
  }
  if (!achado) {
    const saida = rest.aceitaRetirada === true && String(rest.endereco || "").trim()
      ? " Você pode pedir para retirar no balcão ou falar com o restaurante."
      : " Fale com o restaurante para combinar a entrega.";
    return {
      ok: false, codigo: "bairro_fora_da_area",
      motivo: `Este restaurante não entrega no seu bairro no momento. Escolha um bairro da lista.${saida}`
    };
  }
  return { ok: true, taxaCentavos: achado.taxaCentavos, bairro: { id: achado.id, nome: achado.bairro } };
}

// Previsão em minutos gravada no pedido: preparo (+ entrega, se entrega).
// Sem tempo de preparo cadastrado não há previsão (null): a tela simplesmente não mostra.
function tempoEstimadoMin(rest, tipoPedido) {
  const preparo = inteiroEntre(rest && rest.tempoPreparoMin, 0, TEMPO_MAXIMO_MIN);
  if (!preparo) return null;
  const entrega = tipoPedido === "retirada" ? 0 : inteiroEntre(rest.tempoEntregaMin, 0, TEMPO_MAXIMO_MIN);
  return preparo + entrega;
}

// Pedido mínimo da loja, sobre o subtotal de produtos (com adicionais), antes de cupom/pontos.
function pedidoMinimoCentavos(rest) {
  return inteiroEntre(rest && rest.pedidoMinimoCentavos, 0, MINIMO_MAXIMO_CENTAVOS);
}

module.exports = {
  MAX_BAIRROS, TEMPO_MAXIMO_MIN, TAXA_MAXIMA_CENTAVOS, MINIMO_MAXIMO_CENTAVOS,
  normalizarBairro, lerTaxasBairro, taxaDoPedido, tempoEstimadoMin, pedidoMinimoCentavos
};
