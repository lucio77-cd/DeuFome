// Deu Fome — aba Indicação: o cliente divulga o link dele; quando o amigo faz o primeiro pedido e ele é ENTREGUE,
// o cliente ganha pontos que viram desconto no carrinho. O restaurante liga/desliga o programa no painel.
import { $, criar, formatarMoeda, chamarApi, executar, mensagemErroFirebase, toast } from "./utils.js";
import { aoMudarLogin, entrarComGoogle, tokenDoCliente } from "./cliente-auth.js";
import { restauranteUnico } from "./restaurante-unico.js";

const conteudo = $("#conteudo");
let rodada = 0;

const pontosEmReais = (pontos) => formatarMoeda(Number(pontos) || 0); // 1 ponto = R$ 0,01
const pt = (n) => Number(n || 0).toLocaleString("pt-BR");

function mensagem(texto, classe = "texto-suave centro") {
  conteudo.replaceChildren(criar("p", { class: classe, texto }));
}

function telaDeLogin() {
  const msg = criar("p", { class: "mensagem erro", "aria-live": "polite" });
  conteudo.replaceChildren(criar("section", { class: "card centro" },
    criar("h2", { texto: "Entre para indicar" }),
    criar("p", { class: "texto-suave", texto: "Entre com a sua conta Google para ter o seu link de indicação e ver seus pontos." }),
    msg,
    criar("button", {
      class: "btn btn-google btn-bloco", type: "button", texto: "Entrar com o Google",
      onclick: (e) => executar(e.currentTarget, async () => {
        msg.textContent = "";
        try { await entrarComGoogle(); } catch (erro) { msg.textContent = mensagemErroFirebase(erro); }
      })
    })));
}

async function copiar(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    toast("Link copiado!", "sucesso", 1800);
  } catch (erro) {
    toast("Não deu para copiar. Selecione o link e copie à mão.", "aviso");
  }
}

function desenhar(d) {
  if (!d.ativa) {
    return mensagem("O programa de indicação não está ativo no momento. Volte em breve!", "mensagem aviso card");
  }
  const link = `${location.origin}/?ref=${d.codigo}`;
  const campoLink = criar("input", { type: "text", value: link, readOnly: true, "aria-label": "Seu link de indicação" });
  campoLink.addEventListener("focus", () => campoLink.select());
  const botoes = [criar("button", { class: "btn", type: "button", texto: "Copiar", onclick: () => copiar(link) })];
  if (navigator.share) {
    botoes.push(criar("button", {
      class: "btn btn-secundario", type: "button", texto: "Compartilhar",
      onclick: () => navigator.share({ title: "Deu Fome", text: "Peça no Deu Fome pelo meu convite!", url: link }).catch(() => {})
    }));
  }
  conteudo.replaceChildren(
    criar("section", { class: "card" },
      criar("h2", { texto: "Seus pontos" }),
      criar("div", { class: "indicacao-numeros" },
        criar("div", {}, criar("strong", { texto: pt(d.saldo) }), criar("span", { texto: `pontos (${pontosEmReais(d.saldo)})` })),
        criar("div", {}, criar("strong", { texto: pt(d.indicacoesPagas) }), criar("span", { texto: "amigos que pediram" })),
        criar("div", {}, criar("strong", { texto: pt(d.indicacoesPendentes) }), criar("span", { texto: "aguardando entrega" }))),
      criar("p", { class: "texto-suave texto-pequeno", texto: "Use seus pontos como desconto no carrinho, na hora de fechar o pedido." })),
    criar("section", { class: "card" },
      criar("h2", { texto: "Seu link de indicação" }),
      criar("div", { class: "indicacao-codigo" }, campoLink),
      criar("div", { class: "botoes-form" }, ...botoes)),
    criar("section", { class: "card" },
      criar("h2", { texto: "Como funciona" }),
      criar("ol", { class: "indicacao-passos" },
        criar("li", { texto: "Envie seu link para um amigo que ainda não pediu aqui." }),
        criar("li", { texto: `O amigo faz o primeiro pedido com pelo menos ${formatarMoeda(d.pedidoMinimoCentavos)} em produtos.` }),
        criar("li", { texto: `Quando o pedido dele for entregue, você ganha ${pt(d.pontosPorIndicacao)} pontos (${pontosEmReais(d.pontosPorIndicacao)}).` }),
        criar("li", { texto: `Cada ponto vale R$ 0,01 e cobre até ${d.percentualMaximo}% dos produtos de um pedido.` })),
      criar("p", { class: "texto-suave texto-pequeno", texto: `Vale para até ${pt(d.limiteIndicacoes)} indicações por pessoa. Pedido cancelado não gera pontos e não vale indicar a si mesmo.` })));
}

async function carregar(user) {
  const minha = ++rodada;
  if (!user) return telaDeLogin();
  mensagem("Carregando...");
  try {
    const restauranteId = await restauranteUnico();
    const dados = await chamarApi("/api/indicacao", { restauranteId }, await tokenDoCliente());
    if (minha === rodada) desenhar(dados);
  } catch (erro) {
    if (minha === rodada) mensagem(erro && erro.message ? erro.message : "Não foi possível carregar.", "mensagem erro card");
  }
}

aoMudarLogin(carregar);
