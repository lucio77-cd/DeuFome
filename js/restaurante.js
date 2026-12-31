// Deu Fome — cardápio público de um restaurante, com botão Adicionar e barra do carrinho (Etapa 3)
// Endereço: /restaurante?r=ID
import { db } from "./firebase-config.js";
import { $, criar, formatarMoeda, mensagemErroFirebase, toast } from "./utils.js";
import { statusRestaurante, textoTaxa, textoHorario, textoTempo } from "./cliente.js";
import { avisarSeNavegadorEmbutido } from "./aviso-navegador.js";
import { lerFavoritos, alternarFavorito } from "./favoritos.js";
import { lerCarrinho, adicionar, carrinhoDeOutroRestaurante, totalDeItens, subtotalCentavos, gruposValidos, chaveLinha, MAX_POR_ITEM, MAX_UNIDADES } from "./carrinho.js";
import { collection, doc, getDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const conteudo = $("#conteudo");
// A home redireciona para cá: o aviso precisa aparecer antes de a pessoa montar o carrinho.
avisarSeNavegadorEmbutido(conteudo);
let contexto = null; // cardápio na tela: { id, nome, produtos: Map(id -> produto) }

function aviso(texto) {
  conteudo.replaceChildren(
    criar("p", { class: "mensagem erro card", texto }),
    criar("a", { class: "btn btn-secundario btn-bloco", href: "/", texto: "Ver todos os restaurantes" })
  );
}

// Barra fixa no rodapé com o resumo do carrinho (some quando o carrinho está vazio)
function atualizarBarra() {
  let barra = document.getElementById("barraCarrinho");
  const carrinho = lerCarrinho();
  const quantidade = totalDeItens(carrinho);
  if (!quantidade) {
    if (barra) barra.remove();
    document.body.classList.remove("body-com-barra");
    return;
  }
  if (!barra) {
    barra = criar("a", { id: "barraCarrinho", class: "barra-carrinho", href: "/carrinho" });
    document.body.append(barra);
  }
  barra.replaceChildren(
    criar("span", { texto: `🛒 Ver carrinho (${quantidade} ${quantidade === 1 ? "item" : "itens"})` }),
    criar("strong", { texto: formatarMoeda(subtotalCentavos(carrinho)) })
  );
  document.body.classList.add("body-com-barra");
}

function desenhar(id, restaurante, categorias, produtos) {
  const status = statusRestaurante(restaurante);
  document.title = `${restaurante.nome} — Deu Fome`;
  contexto = { id, nome: restaurante.nome, produtos: new Map(produtos.map((p) => [p.id, p])) };

  categorias.sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0)
    || String(a.nome).localeCompare(String(b.nome), "pt-BR"));

  // Produto de categoria inativa (ou inexistente) não aparece; disponíveis vêm antes dos pausados
  const porCategoria = new Map(categorias.map((c) => [c.id, []]));
  for (const p of produtos) {
    const grupo = porCategoria.get(p.categoriaId);
    if (grupo) grupo.push(p);
  }
  for (const grupo of porCategoria.values()) {
    grupo.sort((a, b) => Number(b.disponivel !== false) - Number(a.disponivel !== false)
      || String(a.nome).localeCompare(String(b.nome), "pt-BR"));
  }
  const secoes = categorias.filter((c) => porCategoria.get(c.id).length > 0);
  const favoritos = new Set(lerFavoritos(id));

  const cabecalho = criar("section", { class: "card cardapio-cabecalho" },
    criar("h1", { texto: restaurante.nome }),
    criar("span", { class: `selo ${status.classe}`, texto: status.texto }),
    criar("p", { class: "texto-suave", style: "margin-top:10px", texto: [textoTaxa(restaurante), textoTempo(restaurante), textoHorario(restaurante)].filter(Boolean).join(" · ") })
  );
  if (status.aberto) {
    cabecalho.append(criar("p", { class: "texto-suave", texto: "Toque em Adicionar para montar seu pedido." }));
  } else {
    cabecalho.append(criar("p", { class: "mensagem aviso", texto: `Fechado agora. ${status.detalhe} Você pode ver o cardápio, mas só dá para pedir com o restaurante aberto.` }));
  }

  const blocos = [cabecalho];

  if (!secoes.length) {
    blocos.push(criar("p", { class: "texto-suave centro", texto: "O cardápio deste restaurante está sendo preparado." }));
  } else {
    if (secoes.length > 1) {
      blocos.push(criar("nav", { class: "chips" },
        ...secoes.map((c) => criar("a", { class: "chip", href: `#cat-${c.id}`, texto: c.nome }))));
    }
    for (const c of secoes) {
      blocos.push(criar("section", { class: "card categoria", id: `cat-${c.id}` },
        criar("h2", { texto: c.nome }),
        ...porCategoria.get(c.id).map((p) => {
          const pausado = p.disponivel === false;
          let acao = "";
          if (pausado) acao = criar("span", { class: "selo selo-aviso", texto: "Indisponível" });
          else if (status.aberto) acao = criar("button", { class: "btn btn-pequeno", type: "button", texto: (gruposValidos(p) || []).length ? "Escolher" : "Adicionar", "data-produto": p.id });
          const favorito = favoritos.has(p.id);
          return criar("div", { class: "produto" + (pausado ? " indisponivel" : "") },
            criar("div", { class: "produto-info" },
              criar("div", { class: "produto-titulo" },
                criar("strong", { texto: p.nome }),
                criar("button", {
                  class: "coracao" + (favorito ? " ativo" : ""), type: "button", "data-favorito": p.id,
                  "aria-pressed": String(favorito), "aria-label": `${favorito ? "Tirar dos" : "Adicionar aos"} favoritos: ${p.nome}`,
                  texto: favorito ? "♥" : "♡"
                })),
              p.descricao ? criar("p", { class: "texto-suave", texto: p.descricao }) : "",
              (gruposValidos(p) || []).length
                ? criar("p", { class: "texto-suave produto-adicionais", texto: "Com adicionais para escolher" }) : ""),
            criar("div", { class: "produto-preco" },
              criar("span", { texto: formatarMoeda(p.precoCentavos) }),
              acao));
        })));
    }
  }
  conteudo.replaceChildren(...blocos);
  atualizarBarra();
}

// Clique no coração (favorito)
conteudo.addEventListener("click", (evento) => {
  const coracao = evento.target.closest("button[data-favorito]");
  if (!coracao || !contexto) return;
  const produto = contexto.produtos.get(coracao.dataset.favorito);
  const ligado = alternarFavorito(contexto.id, coracao.dataset.favorito);
  coracao.classList.toggle("ativo", ligado);
  coracao.textContent = ligado ? "♥" : "♡";
  coracao.setAttribute("aria-pressed", String(ligado));
  coracao.setAttribute("aria-label", `${ligado ? "Tirar dos" : "Adicionar aos"} favoritos: ${produto ? produto.nome : ""}`);
  toast(ligado ? "Adicionado aos favoritos." : "Removido dos favoritos.", "sucesso", 1200);
});

// ---------- Adicionais: escolha das opções do produto ----------
// Produto com grupos abre esta janela: radio só no "escolha exatamente 1"; o resto é checkbox
// (radio marcado não desmarca: num grupo opcional o cliente ficaria preso à escolha).
// O preço atualiza a cada toque e o botão só libera com mínimo/máximo respeitados.
let escolhaAtual = null; // { produto, grupos, dialogo }

function opcoesEscolhidas(dialogo) {
  return [...dialogo.querySelectorAll("input[data-opcao]:checked")].map((input) => ({
    grupoId: input.dataset.grupo, grupoNome: input.dataset.grupoNome,
    opcaoId: input.dataset.opcao, nome: input.dataset.nome,
    precoCentavos: Number(input.dataset.preco) || 0
  }));
}

function atualizarEscolha() {
  if (!escolhaAtual) return;
  const { produto, grupos, dialogo } = escolhaAtual;
  const escolhidas = opcoesEscolhidas(dialogo);
  let valido = true;
  for (const grupo of grupos) {
    const quantas = escolhidas.filter((o) => o.grupoId === grupo.id).length;
    if (quantas < grupo.minimo || quantas > grupo.maximo) valido = false;
    const aviso = dialogo.querySelector(`[data-aviso-grupo="${grupo.id}"]`);
    if (aviso) {
      aviso.textContent = quantas < grupo.minimo
        ? `Escolha ${grupo.minimo === 1 ? "1 opção" : `${grupo.minimo} opções`}`
        : grupo.maximo > 1 ? `Até ${grupo.maximo}` : "";
    }
  }
  const total = produto.precoCentavos + escolhidas.reduce((soma, o) => soma + o.precoCentavos, 0);
  dialogo.querySelector("[data-total-escolha]").textContent = formatarMoeda(total);
  dialogo.querySelector("[data-confirmar-escolha]").disabled = !valido;
}

function abrirEscolha(produto, grupos) {
  fecharEscolha();
  const dialogo = criar("dialog", { class: "dialogo-opcoes", "aria-label": `Opções de ${produto.nome}` },
    criar("form", { method: "dialog", class: "dialogo-conteudo" },
      criar("div", { class: "dialogo-cabecalho" },
        criar("div", {},
          criar("strong", { texto: produto.nome }),
          produto.descricao ? criar("p", { class: "texto-suave", texto: produto.descricao }) : ""),
        criar("button", { class: "btn btn-secundario btn-pequeno", type: "button", texto: "✕", "data-fechar-escolha": "1", "aria-label": "Fechar" })),
      ...grupos.map((grupo) => criar("fieldset", { class: "grupo-opcoes" },
        criar("legend", {},
          criar("strong", { texto: grupo.nome }), " ",
          criar("small", { class: "texto-suave", "data-aviso-grupo": grupo.id, texto: "" })),
        ...grupo.opcoes.map((opcao) => criar("label", { class: "opcao-linha" },
          criar("input", {
            type: grupo.minimo === 1 && grupo.maximo === 1 ? "radio" : "checkbox",
            name: `grupo-${grupo.id}`,
            "data-grupo": grupo.id, "data-grupo-nome": grupo.nome,
            "data-opcao": opcao.id, "data-nome": opcao.nome, "data-preco": String(opcao.precoCentavos)
          }),
          criar("span", { class: "opcao-nome", texto: opcao.nome }),
          criar("span", { class: "opcao-preco", texto: opcao.precoCentavos > 0 ? `+ ${formatarMoeda(opcao.precoCentavos)}` : "Grátis" }))))),
      criar("button", {
        class: "btn btn-bloco", type: "button", "data-confirmar-escolha": "1"
      }, "Adicionar · ", criar("span", { "data-total-escolha": "1", texto: formatarMoeda(produto.precoCentavos) }))));
  document.body.append(dialogo);
  escolhaAtual = { produto, grupos, dialogo };
  dialogo.addEventListener("change", (evento) => {
    const input = evento.target.closest("input[data-opcao]");
    if (!input) return;
    // Acima do máximo: desfaz o toque e avisa, em vez de deixar o botão travado sem explicação
    const grupo = grupos.find((g) => g.id === input.dataset.grupo);
    // Opcional de no máximo 1: marcar outra troca a escolha (tocar na marcada desmarca)
    if (grupo && input.checked && grupo.maximo === 1) {
      dialogo.querySelectorAll(`input[data-grupo="${grupo.id}"]`).forEach((outro) => { outro.checked = outro === input; });
    }
    if (grupo && input.checked && grupo.maximo > 1) {
      const marcadas = dialogo.querySelectorAll(`input[data-grupo="${grupo.id}"]:checked`).length;
      if (marcadas > grupo.maximo) {
        input.checked = false;
        toast(`Em "${grupo.nome}" dá para escolher no máximo ${grupo.maximo}.`, "aviso", 2500);
      }
    }
    atualizarEscolha();
  });
  dialogo.addEventListener("click", (evento) => {
    if (evento.target.closest("[data-fechar-escolha]")) return fecharEscolha();
    if (evento.target.closest("[data-confirmar-escolha]")) {
      const escolhidas = opcoesEscolhidas(dialogo);
      fecharEscolha();
      adicionarAoCarrinho(produto, escolhidas);
    }
  });
  dialogo.addEventListener("close", () => { if (escolhaAtual && escolhaAtual.dialogo === dialogo) escolhaAtual = null; dialogo.remove(); });
  atualizarEscolha();
  if (typeof dialogo.showModal === "function") dialogo.showModal();
  else dialogo.setAttribute("open", "");
}

function fecharEscolha() {
  if (!escolhaAtual) return;
  const { dialogo } = escolhaAtual;
  escolhaAtual = null;
  if (dialogo.open && typeof dialogo.close === "function") dialogo.close();
  dialogo.remove();
}

function adicionarAoCarrinho(produto, opcoes) {
  const atual = lerCarrinho();
  const chave = chaveLinha({ produtoId: produto.id, opcoes });
  const linha = atual.restauranteId === contexto.id ? atual.itens.find((i) => chaveLinha(i) === chave) : null;
  if (atual.restauranteId === contexto.id && (totalDeItens(atual) >= MAX_UNIDADES || (linha && linha.quantidade >= MAX_POR_ITEM))) {
    toast(`Limite do pedido: até ${MAX_POR_ITEM} unidades por item e ${MAX_UNIDADES} no total.`, "aviso", 3000);
    return;
  }
  adicionar({ id: contexto.id, nome: contexto.nome }, produto, opcoes);
  toast(`${produto.nome} adicionado.`, "sucesso", 1500);
  atualizarBarra();
}

// Clique em "Adicionar" / "Escolher"
conteudo.addEventListener("click", (evento) => {
  const botao = evento.target.closest("button[data-produto]");
  if (!botao || !contexto) return;
  const produto = contexto.produtos.get(botao.dataset.produto);
  if (!produto) return;
  if (carrinhoDeOutroRestaurante(contexto.id)) {
    const outro = lerCarrinho().restauranteNome || "outro restaurante";
    if (!confirm(`Seu carrinho tem itens de "${outro}". Esvaziar e começar um carrinho em "${contexto.nome}"?`)) return;
  }
  const grupos = gruposValidos(produto);
  if (grupos && grupos.length) return abrirEscolha(produto, grupos);
  adicionarAoCarrinho(produto, []);
});

async function carregar() {
  const id = new URLSearchParams(location.search).get("r") || "";
  if (!/^[A-Za-z0-9]{1,64}$/.test(id)) return aviso("Restaurante não encontrado.");

  try {
    const ref = doc(db, "restaurantes", id);
    let snapshot;
    try {
      snapshot = await getDoc(ref);
    } catch (erro) {
      // Restaurante inexistente ou desativado: as regras negam a leitura
      if (erro && erro.code === "permission-denied") return aviso("Restaurante não encontrado ou indisponível.");
      throw erro;
    }
    if (!snapshot.exists() || snapshot.data().ativo !== true) return aviso("Restaurante não encontrado ou indisponível.");

    // where ativo == true é exigido pelas regras (público não lê categoria inativa nem produto arquivado)
    const [cats, prods] = await Promise.all([
      getDocs(query(collection(ref, "categorias"), where("ativo", "==", true))),
      getDocs(query(collection(ref, "produtos"), where("ativo", "==", true)))
    ]);
    desenhar(
      id,
      snapshot.data(),
      cats.docs.map((d) => ({ ...d.data(), id: d.id })),
      prods.docs.map((d) => ({ ...d.data(), id: d.id }))
    );
  } catch (erro) {
    aviso(mensagemErroFirebase(erro));
  }
}

// Voltando pelo botão "voltar" do navegador, o carrinho pode ter mudado
window.addEventListener("pageshow", atualizarBarra);
carregar();
