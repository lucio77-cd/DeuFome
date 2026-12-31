// Deu Fome — aba Favoritos: os lanches marcados com o coração, com preço e disponibilidade de AGORA.
import { db } from "./firebase-config.js";
import { $, criar, formatarMoeda, mensagemErroFirebase, toast } from "./utils.js";
import { statusRestaurante } from "./cliente.js";
import { adicionar, carrinhoDeOutroRestaurante, lerCarrinho, totalDeItens, gruposValidos, chaveLinha, MAX_POR_ITEM, MAX_UNIDADES } from "./carrinho.js";
import { lerFavoritos, alternarFavorito } from "./favoritos.js";
import { restauranteUnico } from "./restaurante-unico.js";
import { collection, doc, getDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const conteudo = $("#conteudo");
let contexto = null; // { id, nome, aberto, produtos: Map }

function mensagem(texto, classe = "texto-suave centro") {
  conteudo.replaceChildren(criar("p", { class: classe, texto }),
    criar("a", { class: "btn btn-secundario btn-bloco", href: "/", texto: "Ver o cardápio" }));
}

function desenhar() {
  const { id, produtos, aberto } = contexto;
  const ids = lerFavoritos(id).filter((p) => produtos.has(p));
  if (!ids.length) return mensagem("Você ainda não tem favoritos. Toque no coração ♡ ao lado de um lanche no cardápio.");
  conteudo.replaceChildren(
    aberto ? "" : criar("p", { class: "mensagem aviso", texto: "O restaurante está fechado agora. Você só consegue pedir quando ele abrir." }),
    criar("section", { class: "card categoria" },
      ...ids.map((pid) => {
        const p = produtos.get(pid);
        const pausado = p.disponivel === false;
        let acao = "";
        if (pausado) acao = criar("span", { class: "selo selo-aviso", texto: "Indisponível" });
        // Com adicionais, a escolha é no cardápio (janela de opções): aqui só leva para lá
        else if (aberto && (gruposValidos(p) || []).length) {
          acao = criar("a", { class: "btn btn-pequeno", href: `/restaurante?r=${encodeURIComponent(id)}`, texto: "Escolher" });
        }
        else if (aberto) acao = criar("button", { class: "btn btn-pequeno", type: "button", texto: "Adicionar", "data-produto": pid });
        return criar("div", { class: "produto" + (pausado ? " indisponivel" : "") },
          criar("div", { class: "produto-info" },
            criar("div", { class: "produto-titulo" },
              criar("strong", { texto: p.nome }),
              criar("button", { class: "coracao ativo", type: "button", "data-favorito": pid, "aria-label": `Tirar dos favoritos: ${p.nome}`, texto: "♥" })),
            p.descricao ? criar("p", { class: "texto-suave", texto: p.descricao }) : ""),
          criar("div", { class: "produto-preco" }, criar("span", { texto: formatarMoeda(p.precoCentavos) }), acao));
      })));
}

conteudo.addEventListener("click", (evento) => {
  if (!contexto) return;
  const coracao = evento.target.closest("button[data-favorito]");
  if (coracao) {
    alternarFavorito(contexto.id, coracao.dataset.favorito);
    toast("Removido dos favoritos.", "sucesso", 1200);
    return desenhar();
  }
  const botao = evento.target.closest("button[data-produto]");
  if (!botao) return;
  const produto = contexto.produtos.get(botao.dataset.produto);
  if (!produto) return;
  if (carrinhoDeOutroRestaurante(contexto.id)) {
    const outro = lerCarrinho().restauranteNome || "outro restaurante";
    if (!confirm(`Seu carrinho tem itens de "${outro}". Esvaziar e começar um carrinho em "${contexto.nome}"?`)) return;
  }
  const atual = lerCarrinho();
  const linha = atual.restauranteId === contexto.id
    ? atual.itens.find((i) => chaveLinha(i) === chaveLinha({ produtoId: botao.dataset.produto, opcoes: [] })) : null;
  if (atual.restauranteId === contexto.id && (totalDeItens(atual) >= MAX_UNIDADES || (linha && linha.quantidade >= MAX_POR_ITEM))) {
    toast(`Limite do pedido: até ${MAX_POR_ITEM} unidades por item e ${MAX_UNIDADES} no total.`, "aviso", 3000);
    return;
  }
  adicionar({ id: contexto.id, nome: contexto.nome }, { ...produto, id: botao.dataset.produto });
  toast(`${produto.nome} adicionado.`, "sucesso", 1500);
});

async function carregar() {
  try {
    const id = await restauranteUnico();
    if (!lerFavoritos(id).length) return mensagem("Você ainda não tem favoritos. Toque no coração ♡ ao lado de um lanche no cardápio.");
    const ref = doc(db, "restaurantes", id);
    const snapshot = await getDoc(ref);
    if (!snapshot.exists() || snapshot.data().ativo !== true) return mensagem("Restaurante indisponível no momento.", "mensagem erro card");
    const [cats, prods] = await Promise.all([
      getDocs(query(collection(ref, "categorias"), where("ativo", "==", true))),
      getDocs(query(collection(ref, "produtos"), where("ativo", "==", true)))
    ]);
    const categoriasAtivas = new Set(cats.docs.map((d) => d.id));
    const produtos = new Map(prods.docs.filter((d) => categoriasAtivas.has(d.data().categoriaId)).map((d) => [d.id, d.data()]));
    const rest = snapshot.data();
    contexto = { id, nome: rest.nome, aberto: statusRestaurante(rest).aberto, produtos };
    desenhar();
  } catch (erro) {
    mensagem(erro && erro.code ? mensagemErroFirebase(erro) : String(erro.message || erro), "mensagem erro card");
  }
}

carregar();
