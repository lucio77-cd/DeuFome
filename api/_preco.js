// Deu Fome — preço da linha do pedido com adicionais (puro, sem Firebase: dá para testar no Node).
// O nome começa com "_" para a Vercel NÃO expor este arquivo como endereço.
//
// Adicionais moram DENTRO do produto: produto.grupos = [{ id, nome, minimo, maximo,
// opcoes: [{ id, nome, precoCentavos }] }]. Ex.: "Ponto da carne" (1 de 1, grátis),
// "Tirar ingrediente" (0 a N, grátis), "Extras" (0 a 3, pagos), combo com "Escolha a bebida".
// O carrinho manda só IDs: item = { produtoId, quantidade, opcoes: [{ grupoId, opcaoId }] }.
// Linha do pedido = produto + conjunto de opções: o mesmo produto com opções diferentes
// são linhas separadas; opções iguais agrupam. /api/criar-pedido e /api/validar-cupom usam
// ESTAS funções, para o preço da prévia do cupom ser o mesmo do pedido.
//
// Fora desta versão (decisão do Claude): meio a meio, repetir a mesma opção ("2x bacon")
// e observação por item.

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_GRUPOS = 10;          // grupos por produto
const MAX_OPCOES_GRUPO = 30;    // opções por grupo
const MAX_OPCOES_ITEM = 40;     // opções escolhidas numa linha
const MAX_LINHAS = 40;          // linhas do carrinho
const PRECO_OPCAO_MAXIMO = 1000000; // R$ 10.000,00 por opção (mesmo teto do preço do produto)

const textoValido = (v, max) => typeof v === "string" && v.trim().length >= 1 && v.trim().length <= max;

// Grupos do produto, validados e normalizados. Produto sem grupos -> [].
// Grupo malformado (cadastro quebrado) -> null: o servidor recusa com "opcoes_invalidas"
// em vez de vender pelo preço errado. IDs de opção são únicos no produto inteiro,
// porque o custo da opção é guardado por opcaoId na receita privada.
function gruposDoProduto(produto) {
  const bruto = produto ? produto.grupos : undefined;
  if (bruto == null) return [];
  if (!Array.isArray(bruto) || bruto.length > MAX_GRUPOS) return null;
  const idsGrupos = new Set();
  const idsOpcoes = new Set();
  const grupos = [];
  for (const g of bruto) {
    if (!g || typeof g !== "object" || !ID_RE.test(String(g.id || "")) || idsGrupos.has(g.id)) return null;
    if (!textoValido(g.nome, 60)) return null;
    if (!Number.isInteger(g.minimo) || !Number.isInteger(g.maximo)) return null;
    if (g.minimo < 0 || g.maximo < 1 || g.maximo > MAX_OPCOES_GRUPO || g.minimo > g.maximo) return null;
    if (!Array.isArray(g.opcoes) || g.opcoes.length < 1 || g.opcoes.length > MAX_OPCOES_GRUPO) return null;
    if (g.minimo > g.opcoes.length) return null;
    const opcoes = [];
    for (const o of g.opcoes) {
      if (!o || typeof o !== "object" || !ID_RE.test(String(o.id || "")) || idsOpcoes.has(o.id)) return null;
      if (!textoValido(o.nome, 60)) return null;
      if (!Number.isInteger(o.precoCentavos) || o.precoCentavos < 0 || o.precoCentavos > PRECO_OPCAO_MAXIMO) return null;
      idsOpcoes.add(o.id);
      opcoes.push({ id: o.id, nome: o.nome.trim(), precoCentavos: o.precoCentavos });
    }
    idsGrupos.add(g.id);
    grupos.push({ id: g.id, nome: g.nome.trim(), minimo: g.minimo, maximo: g.maximo, opcoes });
  }
  return grupos;
}

// Chave da linha: produto + opções ordenadas (a ordem em que o cliente tocou não importa)
function chaveLinha(produtoId, opcoes) {
  const partes = (opcoes || []).map((o) => `${o.grupoId}:${o.opcaoId}`).sort();
  return `${produtoId}|${partes.join(",")}`;
}

// Itens brutos do corpo -> linhas agrupadas [{ produtoId, quantidade, opcoes }].
// opcoes ausente = nenhuma (páginas antigas em cache). Devolve { ok: true, linhas }
// ou { ok: false, motivo } (dado malformado: quem chama responde 400).
function agruparItens(itensBrutos, { maxPorItem = 20, maxUnidades = 60 } = {}) {
  if (!Array.isArray(itensBrutos) || itensBrutos.length < 1 || itensBrutos.length > MAX_LINHAS) {
    return { ok: false, motivo: "O carrinho está vazio ou grande demais." };
  }
  const porChave = new Map();
  for (const item of itensBrutos) {
    const produtoId = String((item && item.produtoId) || "");
    const quantidade = item && item.quantidade;
    if (!ID_RE.test(produtoId) || !Number.isInteger(quantidade) || quantidade < 1 || quantidade > maxPorItem) {
      return { ok: false, motivo: "Item inválido no carrinho." };
    }
    const opcoesBrutas = item.opcoes == null ? [] : item.opcoes;
    if (!Array.isArray(opcoesBrutas) || opcoesBrutas.length > MAX_OPCOES_ITEM) {
      return { ok: false, motivo: "Opções inválidas no carrinho. Recarregue o cardápio e monte o pedido de novo." };
    }
    const opcoes = [];
    const vistas = new Set();
    for (const o of opcoesBrutas) {
      const grupoId = String((o && o.grupoId) || "");
      const opcaoId = String((o && o.opcaoId) || "");
      if (!ID_RE.test(grupoId) || !ID_RE.test(opcaoId)) {
        return { ok: false, motivo: "Opções inválidas no carrinho. Recarregue o cardápio e monte o pedido de novo." };
      }
      const chave = `${grupoId}:${opcaoId}`;
      if (vistas.has(chave)) {
        return { ok: false, motivo: "Opção repetida no carrinho. Recarregue o cardápio e monte o pedido de novo." };
      }
      vistas.add(chave);
      opcoes.push({ grupoId, opcaoId });
    }
    opcoes.sort((a, b) => (a.grupoId < b.grupoId ? -1 : a.grupoId > b.grupoId ? 1
      : a.opcaoId < b.opcaoId ? -1 : a.opcaoId > b.opcaoId ? 1 : 0));
    const chave = chaveLinha(produtoId, opcoes);
    const existente = porChave.get(chave);
    if (existente) existente.quantidade += quantidade;
    else porChave.set(chave, { produtoId, quantidade, opcoes });
  }
  const linhas = [...porChave.values()];
  let unidades = 0;
  for (const linha of linhas) {
    if (linha.quantidade > maxPorItem) return { ok: false, motivo: `Máximo de ${maxPorItem} unidades por item.` };
    unidades += linha.quantidade;
  }
  if (unidades > maxUnidades) return { ok: false, motivo: "Quantidade de itens acima do permitido." };
  return { ok: true, linhas };
}

// Preço de uma linha a partir do produto ATUAL do Firestore e das opções pedidas.
// Devolve { ok: true, precoBaseCentavos, precoUnitarioCentavos, opcoes } — opcoes é a
// cópia para gravar no pedido: [{ grupoId, grupoNome, opcaoId, nome, precoCentavos }].
// Ou { ok: false, motivo } quando a escolha não vale mais (grupo obrigatório sem
// escolha, acima do máximo, opção que sumiu...): quem chama responde 409
// "opcoes_invalidas" e o cliente recarrega o cardápio.
function precoDaLinha(produto, opcoesPedidas) {
  const grupos = gruposDoProduto(produto);
  if (grupos === null) {
    return { ok: false, motivo: "As opções deste produto mudaram. Recarregue o cardápio e monte o pedido de novo." };
  }
  const pedidas = opcoesPedidas || [];
  if (!grupos.length && pedidas.length) {
    return { ok: false, motivo: "Este produto não tem adicionais. Recarregue o cardápio e monte o pedido de novo." };
  }
  const porGrupo = new Map(grupos.map((g) => [g.id, g]));
  const escolhidasPorGrupo = new Map();
  const copia = [];
  for (const pedida of pedidas) {
    const grupo = porGrupo.get(pedida.grupoId);
    const opcao = grupo ? grupo.opcoes.find((o) => o.id === pedida.opcaoId) : null;
    if (!grupo || !opcao) {
      return { ok: false, motivo: "Uma opção escolhida não está mais disponível. Recarregue o cardápio e monte o pedido de novo." };
    }
    const lista = escolhidasPorGrupo.get(grupo.id) || [];
    lista.push(opcao);
    escolhidasPorGrupo.set(grupo.id, lista);
    copia.push({
      grupoId: grupo.id, grupoNome: grupo.nome,
      opcaoId: opcao.id, nome: opcao.nome, precoCentavos: opcao.precoCentavos
    });
  }
  for (const grupo of grupos) {
    const quantas = (escolhidasPorGrupo.get(grupo.id) || []).length;
    if (quantas < grupo.minimo) {
      return { ok: false, motivo: `Escolha ${grupo.minimo === 1 ? "uma opção" : `${grupo.minimo} opções`} em "${grupo.nome}". Recarregue o cardápio e monte o pedido de novo.` };
    }
    if (quantas > grupo.maximo) {
      return { ok: false, motivo: `Em "${grupo.nome}" dá para escolher no máximo ${grupo.maximo}. Recarregue o cardápio e monte o pedido de novo.` };
    }
  }
  // Cópia na ordem dos grupos do produto (cozinha lê sempre na mesma ordem)
  const ordemGrupo = new Map(grupos.map((g, i) => [g.id, i]));
  copia.sort((a, b) => ordemGrupo.get(a.grupoId) - ordemGrupo.get(b.grupoId));
  const precoBaseCentavos = produto.precoCentavos;
  const precoUnitarioCentavos = precoBaseCentavos + copia.reduce((soma, o) => soma + o.precoCentavos, 0);
  return { ok: true, precoBaseCentavos, precoUnitarioCentavos, opcoes: copia };
}

// Custo unitário da linha em micro, ou null quando não dá para saber (pedido fora da margem).
// Base: receita.custoMicro (privada). Opção paga sem custo cadastrado em
// receita.custosOpcoes[opcaoId] -> null. Opção grátis sem custo = 0 (ponto da carne e
// tirar ingrediente não quebram a margem); se tiver custo cadastrado, ele soma.
function custoDaLinha(receita, opcoesCopia) {
  if (!receita || !Number.isInteger(receita.custoMicro) || receita.custoMicro < 0) return null;
  const custos = receita.custosOpcoes && typeof receita.custosOpcoes === "object" ? receita.custosOpcoes : {};
  let total = receita.custoMicro;
  for (const opcao of opcoesCopia || []) {
    const custo = custos[opcao.opcaoId];
    if (Number.isInteger(custo) && custo >= 0) total += custo;
    else if (opcao.precoCentavos > 0) return null;
  }
  return total;
}

module.exports = {
  MAX_GRUPOS, MAX_OPCOES_GRUPO, MAX_OPCOES_ITEM, MAX_LINHAS,
  gruposDoProduto, chaveLinha, agruparItens, precoDaLinha, custoDaLinha
};
