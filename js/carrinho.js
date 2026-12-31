// Deu Fome — carrinho e dados do cliente, guardados só neste aparelho (localStorage).
// Os preços aqui servem apenas para mostrar na tela: o servidor recalcula tudo ao receber o pedido.
// Linha do carrinho = produto + conjunto de opções de adicionais: o mesmo produto com opções
// diferentes são linhas separadas; opções iguais agrupam. precoCentavos da linha é o unitário
// FINAL (base + opções); opcoes guarda a cópia [{ grupoId, grupoNome, opcaoId, nome, precoCentavos }]
// só para mostrar na tela — ao enviar, vão só os IDs e o servidor precifica de novo.

const CHAVE_CARRINHO = "deufome-carrinho";
const CHAVE_CLIENTE = "deufome-cliente";
export const MAX_POR_ITEM = 20;
export const MAX_UNIDADES = 60; // mesmo limite de api/criar-pedido.js: o servidor recusa pedido com mais unidades

function carrinhoVazio() {
  return { restauranteId: "", restauranteNome: "", itens: [] };
}

export function lerCarrinho() {
  try {
    const bruto = JSON.parse(localStorage.getItem(CHAVE_CARRINHO) || "null");
    if (bruto && typeof bruto.restauranteId === "string" && Array.isArray(bruto.itens)) {
      const itens = bruto.itens.filter((i) => i && typeof i.produtoId === "string"
        && Number.isInteger(i.quantidade) && i.quantidade > 0
        && Number.isInteger(i.precoCentavos) && i.precoCentavos > 0)
        .map((i) => ({ ...i, opcoes: opcoesValidas(i.opcoes) }));
      if (itens.length) {
        return { restauranteId: bruto.restauranteId, restauranteNome: String(bruto.restauranteNome || ""), itens };
      }
    }
  } catch (erro) { /* sem armazenamento ou dado corrompido: começa vazio */ }
  return carrinhoVazio();
}

// Opções guardadas no aparelho, saneadas (carrinho antigo, sem opcoes, vira lista vazia)
function opcoesValidas(opcoes) {
  if (!Array.isArray(opcoes)) return [];
  return opcoes.filter((o) => o && typeof o.grupoId === "string" && typeof o.opcaoId === "string")
    .slice(0, 40)
    .map((o) => ({
      grupoId: o.grupoId, grupoNome: String(o.grupoNome || ""), opcaoId: o.opcaoId,
      nome: String(o.nome || ""), precoCentavos: Number.isInteger(o.precoCentavos) && o.precoCentavos > 0 ? o.precoCentavos : 0
    }));
}

// Chave da linha (produto + opções): identifica a linha nos botões +/−/remover.
// ATENÇÃO: mesma ideia de chaveLinha() em api/_preco.js.
export function chaveLinha(item) {
  const partes = opcoesValidas(item && item.opcoes).map((o) => `${o.grupoId}:${o.opcaoId}`).sort();
  return `${item ? item.produtoId : ""}|${partes.join(",")}`;
}

// Grupos de adicionais do produto, validados para a tela. Sem grupos -> [].
// Grupo malformado -> null (não oferece escolha: o servidor recusaria de qualquer jeito).
// ATENÇÃO: mesmos limites de gruposDoProduto() em api/_preco.js.
export function gruposValidos(produto) {
  const bruto = produto ? produto.grupos : undefined;
  if (bruto == null) return [];
  if (!Array.isArray(bruto) || bruto.length > 10) return null;
  const idsGrupos = new Set();
  const idsOpcoes = new Set();
  const grupos = [];
  for (const g of bruto) {
    if (!g || typeof g.id !== "string" || !g.id || idsGrupos.has(g.id)) return null;
    if (typeof g.nome !== "string" || !g.nome.trim() || g.nome.trim().length > 60) return null;
    if (!Number.isInteger(g.minimo) || !Number.isInteger(g.maximo)) return null;
    if (g.minimo < 0 || g.maximo < 1 || g.maximo > 30 || g.minimo > g.maximo) return null;
    if (!Array.isArray(g.opcoes) || g.opcoes.length < 1 || g.opcoes.length > 30) return null;
    if (g.minimo > g.opcoes.length) return null;
    const opcoes = [];
    for (const o of g.opcoes) {
      if (!o || typeof o.id !== "string" || !o.id || idsOpcoes.has(o.id)) return null;
      if (typeof o.nome !== "string" || !o.nome.trim() || o.nome.trim().length > 60) return null;
      if (!Number.isInteger(o.precoCentavos) || o.precoCentavos < 0 || o.precoCentavos > 1000000) return null;
      idsOpcoes.add(o.id);
      opcoes.push({ id: o.id, nome: o.nome.trim(), precoCentavos: o.precoCentavos });
    }
    idsGrupos.add(g.id);
    grupos.push({ id: g.id, nome: g.nome.trim(), minimo: g.minimo, maximo: g.maximo, opcoes });
  }
  return grupos;
}

// Confere as opções de uma linha contra os grupos ATUAIS do produto e devolve a cópia
// atualizada (nomes/preços de agora) ou null se a escolha não vale mais (opção sumiu,
// grupo obrigatório sem escolha, acima do máximo...). Usado ao abrir o carrinho.
export function opcoesConferidas(produto, opcoes) {
  const grupos = gruposValidos(produto);
  if (grupos === null) return null;
  const pedidas = opcoesValidas(opcoes);
  if (!grupos.length) return pedidas.length ? null : [];
  const copia = [];
  const porGrupo = new Map();
  for (const pedida of pedidas) {
    const grupo = grupos.find((g) => g.id === pedida.grupoId);
    const opcao = grupo ? grupo.opcoes.find((o) => o.id === pedida.opcaoId) : null;
    if (!grupo || !opcao) return null;
    if (copia.some((o) => o.grupoId === grupo.id && o.opcaoId === opcao.id)) return null;
    porGrupo.set(grupo.id, (porGrupo.get(grupo.id) || 0) + 1);
    copia.push({
      grupoId: grupo.id, grupoNome: grupo.nome,
      opcaoId: opcao.id, nome: opcao.nome, precoCentavos: opcao.precoCentavos
    });
  }
  for (const grupo of grupos) {
    const quantas = porGrupo.get(grupo.id) || 0;
    if (quantas < grupo.minimo || quantas > grupo.maximo) return null;
  }
  const ordem = new Map(grupos.map((g, i) => [g.id, i]));
  copia.sort((a, b) => ordem.get(a.grupoId) - ordem.get(b.grupoId));
  return copia;
}

function salvar(carrinho) {
  try { localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(carrinho)); } catch (erro) { /* ignora */ }
  return carrinho;
}

export function limparCarrinho() {
  try { localStorage.removeItem(CHAVE_CARRINHO); } catch (erro) { /* ignora */ }
}

// Há itens de OUTRO restaurante no carrinho? (só um restaurante por pedido)
export function carrinhoDeOutroRestaurante(restauranteId) {
  const carrinho = lerCarrinho();
  return carrinho.itens.length > 0 && carrinho.restauranteId !== restauranteId;
}

// Adiciona 1 unidade, com as opções escolhidas (cópia com nome/preço, para a tela).
// Se o carrinho era de outro restaurante, começa um novo (quem chama pergunta antes).
export function adicionar(restaurante, produto, opcoes = []) {
  let carrinho = lerCarrinho();
  if (carrinho.restauranteId !== restaurante.id) {
    carrinho = { restauranteId: restaurante.id, restauranteNome: restaurante.nome, itens: [] };
  }
  if (carrinho.itens.reduce((soma, i) => soma + i.quantidade, 0) >= MAX_UNIDADES) return carrinho; // cheio: nada é adicionado
  const copia = opcoesValidas(opcoes);
  const precoFinal = produto.precoCentavos + copia.reduce((soma, o) => soma + o.precoCentavos, 0);
  const chave = chaveLinha({ produtoId: produto.id, opcoes: copia });
  const existente = carrinho.itens.find((i) => chaveLinha(i) === chave);
  if (existente) {
    existente.quantidade = Math.min(existente.quantidade + 1, MAX_POR_ITEM);
    existente.nome = produto.nome;
    existente.precoCentavos = precoFinal;
    existente.opcoes = copia;
  } else {
    carrinho.itens.push({
      produtoId: produto.id, nome: produto.nome, precoCentavos: precoFinal,
      opcoes: copia, quantidade: 1
    });
  }
  return salvar(carrinho);
}

// chave = chaveLinha(item). Produto sem opções: a chave é "produtoId|".
export function alterarQuantidade(chave, delta) {
  const carrinho = lerCarrinho();
  const item = carrinho.itens.find((i) => chaveLinha(i) === chave);
  if (!item) return carrinho;
  if (delta > 0 && carrinho.itens.reduce((soma, i) => soma + i.quantidade, 0) >= MAX_UNIDADES) return carrinho;
  item.quantidade = Math.min(item.quantidade + delta, MAX_POR_ITEM);
  carrinho.itens = carrinho.itens.filter((i) => i.quantidade > 0);
  if (!carrinho.itens.length) {
    limparCarrinho();
    return carrinhoVazio();
  }
  return salvar(carrinho);
}

export function removerItem(chave) {
  const carrinho = lerCarrinho();
  carrinho.itens = carrinho.itens.filter((i) => chaveLinha(i) !== chave);
  if (!carrinho.itens.length) {
    limparCarrinho();
    return carrinhoVazio();
  }
  return salvar(carrinho);
}

// Troca a lista de itens (usado quando preços/disponibilidade mudaram)
export function substituirItens(itens) {
  const carrinho = lerCarrinho();
  if (!itens.length) {
    limparCarrinho();
    return carrinhoVazio();
  }
  carrinho.itens = itens;
  return salvar(carrinho);
}

export function totalDeItens(carrinho) {
  return carrinho.itens.reduce((soma, i) => soma + i.quantidade, 0);
}

export function subtotalCentavos(carrinho) {
  return carrinho.itens.reduce((soma, i) => soma + i.precoCentavos * i.quantidade, 0);
}

// Dados do cliente lembrados para o próximo pedido (só neste aparelho)
export function lerCliente() {
  try {
    const bruto = JSON.parse(localStorage.getItem(CHAVE_CLIENTE) || "null");
    if (bruto && typeof bruto === "object") {
      return {
        nome: String(bruto.nome || ""), telefone: String(bruto.telefone || ""),
        endereco: String(bruto.endereco || ""), referencia: String(bruto.referencia || ""),
        bairroEntregaId: String(bruto.bairroEntregaId || ""), // bairro da taxa de entrega (operacional)
        // Campos opcionais de análise (só mudam se o cliente marcar o consentimento no carrinho)
        bairro: String(bruto.bairro || ""), faixaEtaria: String(bruto.faixaEtaria || ""),
        comoConheceu: String(bruto.comoConheceu || ""), consentimentoAnalise: bruto.consentimentoAnalise === true
      };
    }
  } catch (erro) { /* ignora */ }
  return { nome: "", telefone: "", endereco: "", referencia: "", bairroEntregaId: "", bairro: "", faixaEtaria: "", comoConheceu: "", consentimentoAnalise: false };
}

export function salvarCliente(dados) {
  try { localStorage.setItem(CHAVE_CLIENTE, JSON.stringify(dados)); } catch (erro) { /* ignora */ }
}

// Chave de reenvio do pedido (24 caracteres aleatórios): evita pedido duplicado se a rede falhar.
// NÃO é o endereço do pedido: o código secreto de acompanhamento é gerado pelo servidor (api/_id-pedido.js).
export function novoPedidoId() {
  const bytes = new Uint8Array(12);
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
