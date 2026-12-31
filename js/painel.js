// Deu Fome — painel do restaurante (Etapa 1)
// Dados isolados em restaurantes/{restauranteId}. Quem protege os dados é o firestore.rules;
// aqui ficam as validações de tela e o cuidado para nunca misturar dados de dois restaurantes.

import { auth, db } from "./firebase-config.js";
import { restauranteUnico, contaGestora } from "./restaurante-unico.js";
import { $, criar, botaoDe, executar, mensagemErroFirebase, paraCentavos, centavosParaTexto, formatarMoeda, toast, chamarApi } from "./utils.js";
import { removerAparelho } from "./notificacoes.js";
import { GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Mesmos tetos do firestore.rules (em centavos)
const PRECO_MAXIMO = 1000000; // R$ 10.000,00
const TAXA_MAXIMA = 100000;   // R$ 1.000,00

let carga = 0;          // muda a cada login/logout/troca de restaurante: respostas antigas são descartadas
let restauranteId = "";
let categorias = [];
let produtos = [];
// Editor de adicionais do produto: [{ id, nome, minimo, maximo, opcoes: [{ id, nome, precoTexto }] }]
// O id de grupo/opção existente é preservado ao editar (o custo da opção aponta para ele).
let gruposEditor = [];
// Editor de taxa por bairro: [{ id, bairro, taxaTexto }] — id preservado ao editar
let bairrosEditor = [];

// ---------- Utilitários de tela ----------
// Enquanto carrega, o conteúdo fica bloqueado: ninguém salva com dados de outro restaurante na tela
function ocupado(ligado) {
  const area = $("#conteudo");
  area.inert = ligado;
  area.classList.toggle("carregando", ligado);
  area.setAttribute("aria-busy", String(ligado));
}

function mostrarConteudo(visivel) {
  $("#conteudo").classList.toggle("oculto", !visivel);
}

function caminho(id, nomeColecao) {
  return collection(db, "restaurantes", id, nomeColecao);
}

function limparDados() {
  categorias = [];
  produtos = [];
  $("#listaCategorias").replaceChildren();
  $("#listaProdutos").replaceChildren();
  $("#configForm").reset();
  bairrosEditor = [];
  renderBairros();
  $("#categoriaForm").reset();
  limparProdutoForm();
  $("#dicaHorario").textContent = "";
  $("#tituloRestaurante").textContent = "Seu estabelecimento";
}

function limparTela() {
  restauranteId = "";
  limparDados();
  $("#semVinculo").classList.add("oculto");
  $("#cadastroRestaurante").classList.add("oculto");
  $("#erroCarga").classList.add("oculto");
  mostrarConteudo(false);
}

// ---------- Login ----------
$("#entrarGoogle").addEventListener("click", (evento) => {
  $("#loginErro").textContent = "";
  executar(evento.currentTarget, async () => {
    try {
      const provedor = new GoogleAuthProvider();
      provedor.setCustomParameters({ prompt: "select_account" });
      await signInWithPopup(auth, provedor);
    } catch (erro) {
      if (erro && (erro.code === "auth/popup-closed-by-user" || erro.code === "auth/cancelled-popup-request")) return;
      $("#loginErro").textContent = mensagemErroFirebase(erro);
    }
  });
});

// Ao sair, tira este aparelho dos avisos de pedido (no máximo 4 segundos de espera: nunca trava a saída)
$("#sair").addEventListener("click", async () => {
  const usuarioAtual = auth.currentUser;
  if (usuarioAtual) {
    const limpar = removerAparelho(restauranteId ? [restauranteId] : []).catch(() => {});
    await Promise.race([limpar, new Promise((resolve) => setTimeout(resolve, 4000))]);
  }
  signOut(auth);
});

onAuthStateChanged(auth, async (user) => {
  const minha = ++carga;
  limparTela(); // troca de conta ou logout: nada da conta anterior pode ficar na tela
  $("#loginCard").classList.toggle("oculto", !!user);
  $("#app").classList.toggle("oculto", !user);
  if (!user) return;
  await carregarVinculos(user, minha);
});

// ---------- Restaurante único ----------
async function carregarVinculos(user, minha) {
  $("#erroCarga").classList.add("oculto");
  try {
    let id;
    try {
      id = await restauranteUnico();
    } catch (erro) {
      // Primeiro acesso: ainda não há restaurante. Quem entra com o Google pode cadastrar (o servidor só aceita uma vez).
      if (erro.codigo === "sem_restaurante") {
        if (minha === carga) $("#cadastroRestaurante").classList.remove("oculto");
        return;
      }
      throw erro;
    }
    if (minha !== carga) return;
    if (!(await contaGestora(user))) {
      if (minha !== carga) return;
      $("#tituloRestaurante").textContent = "Conta não é a do dono";
      $("#semVinculo").classList.remove("oculto");
      return;
    }
    if (minha !== carga) return;
    restauranteId = id;
    await carregarPainel(minha);
  } catch (erro) {
    if (minha !== carga) return;
    toast(mensagemErroFirebase(erro), "erro");
    $("#erroCarga").classList.remove("oculto");
  }
}

// Primeiro acesso: o servidor cria o restaurante e grava esta conta como a do dono (só funciona uma vez)
$("#cadastroForm").addEventListener("submit", (evento) => {
  evento.preventDefault();
  const user = auth.currentUser;
  if (!user) return;
  const aviso = $("#cadastroAviso");
  aviso.classList.add("oculto");
  executar(botaoDe(evento), async () => {
    const nome = $("#cadNome").value.trim();
    const taxa = paraCentavos($("#cadTaxa").value || "0");
    if (nome.length < 2) { toast("Informe o nome do restaurante.", "erro"); return; }
    if (!Number.isInteger(taxa) || taxa < 0 || taxa > TAXA_MAXIMA) { toast("Taxa de entrega inválida (de R$ 0,00 a R$ 1.000,00).", "erro"); return; }
    const endereco = $("#cadEndereco").value.trim();
    const aceitaRetirada = $("#cadAceitaRetirada").checked;
    if (aceitaRetirada && endereco.length < 5) { toast("Para aceitar retirada no balcão, informe o endereço do restaurante (rua, número, bairro).", "erro"); return; }
    try {
      const resposta = await chamarApi("/api/instalar", {
        nome, taxaEntregaCentavos: taxa, horarioAbertura: $("#cadAbertura").value, horarioFechamento: $("#cadFechamento").value,
        endereco, aceitaRetirada
      }, await user.getIdToken());
      toast(resposta.regrasPublicadas ? "Restaurante cadastrado!" : "Restaurante cadastrado. Falta publicar as regras (veja o aviso).");
      $("#cadastroRestaurante").classList.add("oculto");
      const minha = ++carga;
      await carregarVinculos(user, minha);
      if (!resposta.regrasPublicadas) toast("Publique o firestore.rules no Firebase (Firestore → Regras), senão o site não carrega os dados.", "aviso", 9000);
    } catch (erro) {
      aviso.textContent = erro.message;
      aviso.classList.remove("oculto");
    }
  });
});

$("#tentarDeNovo").addEventListener("click", () => {
  if (!auth.currentUser) return;
  const minha = ++carga;
  if (restauranteId) carregarPainel(minha);
  else carregarVinculos(auth.currentUser, minha);
});

// ---------- Carga do restaurante selecionado ----------
async function carregarPainel(minha) {
  if (!restauranteId) return;
  const id = restauranteId;
  $("#erroCarga").classList.add("oculto");
  mostrarConteudo(true);
  ocupado(true);
  limparDados(); // some o que era do restaurante anterior antes de qualquer resposta chegar
  try {
    const [restaurante, cats, prods] = await Promise.all([
      getDoc(doc(db, "restaurantes", id)),
      getDocs(caminho(id, "categorias")),
      getDocs(caminho(id, "produtos"))
    ]);
    if (minha !== carga) return; // o usuário já trocou de restaurante ou de conta
    if (!restaurante.exists()) throw new Error("Restaurante não encontrado.");

    const dados = restaurante.data();
    $("#tituloRestaurante").textContent = dados.nome || "Restaurante";
    $("#nomeRestaurante").value = dados.nome || "";
    $("#taxa").value = centavosParaTexto(dados.taxaEntregaCentavos);
    $("#abertura").value = dados.horarioAbertura || "09:00";
    $("#fechamento").value = dados.horarioFechamento || "22:00";
    $("#aberto").checked = dados.aberto === true;
    $("#enderecoRestaurante").value = dados.endereco || ""; // restaurantes antigos podem não ter o campo
    $("#aceitaRetirada").checked = dados.aceitaRetirada === true;
    $("#tempoPreparo").value = dados.tempoPreparoMin || "";
    $("#tempoEntrega").value = dados.tempoEntregaMin || "";
    $("#pedidoMinimo").value = dados.pedidoMinimoCentavos ? centavosParaTexto(dados.pedidoMinimoCentavos) : "";
    bairrosEditor = (Array.isArray(dados.taxasBairro) ? dados.taxasBairro : [])
      .filter((b) => b && b.id && b.bairro)
      .map((b) => ({ id: b.id, bairro: b.bairro, taxaTexto: centavosParaTexto(b.taxaCentavos || 0) }));
    renderBairros();
    atualizarDicaHorario();

    categorias = cats.docs.map((item) => ({ id: item.id, ...item.data() }));
    produtos = prods.docs.map((item) => ({ id: item.id, ...item.data() }));
    renderizar();
    ocupado(false);
  } catch (erro) {
    if (minha !== carga) return;
    toast(mensagemErroFirebase(erro), "erro");
    mostrarConteudo(false);
    $("#erroCarga").classList.remove("oculto"); // o conteúdo continua bloqueado até carregar de verdade
  }
}

async function recarregarCardapio() {
  const minha = carga;
  const id = restauranteId;
  const [cats, prods] = await Promise.all([getDocs(caminho(id, "categorias")), getDocs(caminho(id, "produtos"))]);
  if (minha !== carga) return;
  categorias = cats.docs.map((item) => ({ id: item.id, ...item.data() }));
  produtos = prods.docs.map((item) => ({ id: item.id, ...item.data() }));
  renderizar();
}

function renderizar() {
  renderCategorias();
  renderProdutos();
}

// ---------- Configurações ----------
function atualizarDicaHorario() {
  const abre = $("#abertura").value;
  const fecha = $("#fechamento").value;
  $("#dicaHorario").textContent = abre && fecha && abre === fecha ? "Abertura igual ao fechamento: aberto 24 horas."
    : abre && fecha && fecha < abre ? `Fecha às ${fecha} do dia seguinte.` : "";
}
$("#abertura").addEventListener("input", atualizarDicaHorario);
$("#fechamento").addEventListener("input", atualizarDicaHorario);

// ---------- Taxa por bairro (editor nas Configurações) ----------
function renderBairros() {
  const lista = $("#listaBairros");
  if (!lista) return;
  lista.replaceChildren(...bairrosEditor.map((b, i) => criar("div", { class: "form-linha" },
    criar("div", { class: "campo" },
      criar("label", { texto: "Bairro" }),
      criar("input", { maxlength: "60", placeholder: "Ex.: Centro", value: b.bairro, "data-bairro-nome": String(i) })),
    criar("div", { class: "campo" },
      criar("label", { texto: "Taxa (R$)" }),
      criar("input", { inputmode: "decimal", placeholder: "0,00", value: b.taxaTexto, "data-bairro-taxa": String(i) })),
    criar("button", { class: "btn btn-secundario btn-pequeno", type: "button", texto: "Remover", "data-bairro-remover": String(i) })
  )));
}
// Lê o editor conferindo tudo: nome, taxa, bairro repetido e teto de 50
function lerBairrosEditor() {
  document.querySelectorAll("[data-bairro-nome]").forEach((el) => { bairrosEditor[Number(el.dataset.bairroNome)].bairro = el.value; });
  document.querySelectorAll("[data-bairro-taxa]").forEach((el) => { bairrosEditor[Number(el.dataset.bairroTaxa)].taxaTexto = el.value; });
  if (bairrosEditor.length > 50) throw new Error("No máximo 50 bairros com taxa própria.");
  const nomes = new Set();
  return bairrosEditor.map((b) => {
    const bairro = String(b.bairro || "").replace(/\s+/g, " ").trim();
    if (bairro.length < 1 || bairro.length > 60) throw new Error("Informe o nome de cada bairro da lista (ou remova a linha).");
    const chave = bairro.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (nomes.has(chave)) throw new Error(`O bairro "${bairro}" está repetido na lista.`);
    nomes.add(chave);
    const taxaCentavos = paraCentavos(b.taxaTexto || "0");
    if (taxaCentavos === null || taxaCentavos > TAXA_MAXIMA) throw new Error(`Taxa do bairro "${bairro}" inválida (de R$ 0,00 a R$ 1.000,00).`);
    return { id: b.id, bairro, taxaCentavos };
  });
}
$("#addBairro").addEventListener("click", () => {
  // Guarda o que já foi digitado antes de redesenhar
  document.querySelectorAll("[data-bairro-nome]").forEach((el) => { bairrosEditor[Number(el.dataset.bairroNome)].bairro = el.value; });
  document.querySelectorAll("[data-bairro-taxa]").forEach((el) => { bairrosEditor[Number(el.dataset.bairroTaxa)].taxaTexto = el.value; });
  if (bairrosEditor.length >= 50) { toast("No máximo 50 bairros com taxa própria.", "erro"); return; }
  bairrosEditor.push({ id: novoIdOpcao("b_"), bairro: "", taxaTexto: "" });
  renderBairros();
});
$("#listaBairros").addEventListener("click", (evento) => {
  const botao = evento.target.closest("button[data-bairro-remover]");
  if (!botao) return;
  document.querySelectorAll("[data-bairro-nome]").forEach((el) => { bairrosEditor[Number(el.dataset.bairroNome)].bairro = el.value; });
  document.querySelectorAll("[data-bairro-taxa]").forEach((el) => { bairrosEditor[Number(el.dataset.bairroTaxa)].taxaTexto = el.value; });
  bairrosEditor.splice(Number(botao.dataset.bairroRemover), 1);
  renderBairros();
});
function lerTempo(id, rotulo) {
  const texto = $(id).value.trim();
  if (!texto) return 0;
  const valor = Number(texto);
  if (!Number.isInteger(valor) || valor < 0 || valor > 240) throw new Error(`${rotulo} inválido (de 0 a 240 minutos).`);
  return valor;
}

$("#configForm").addEventListener("submit", (evento) => {
  evento.preventDefault();
  const id = restauranteId;
  if (!id) return;
  executar(botaoDe(evento), async () => {
    const nome = $("#nomeRestaurante").value.trim();
    const taxa = paraCentavos($("#taxa").value || "0");
    const abertura = $("#abertura").value;
    const fechamento = $("#fechamento").value;
    if (nome.length < 2 || nome.length > 80) throw new Error("O nome precisa ter de 2 a 80 caracteres.");
    if (taxa === null || taxa > TAXA_MAXIMA) throw new Error("Taxa de entrega inválida (de R$ 0,00 a R$ 1.000,00).");
    if (!abertura || !fechamento) throw new Error("Informe o horário de abertura e de fechamento.");
    const endereco = $("#enderecoRestaurante").value.trim();
    const aceitaRetirada = $("#aceitaRetirada").checked;
    // Sem endereço o cliente não sabe onde buscar: não salva a retirada ligada (o servidor e as regras conferem de novo)
    if (aceitaRetirada && endereco.length < 5) {
      throw new Error("Para aceitar retirada no balcão, informe o endereço do restaurante (rua, número, bairro).");
    }

    const tempoPreparoMin = lerTempo("#tempoPreparo", "Tempo de preparo");
    const tempoEntregaMin = lerTempo("#tempoEntrega", "Tempo de entrega");
    const pedidoMinimoCentavos = paraCentavos($("#pedidoMinimo").value || "0");
    if (pedidoMinimoCentavos === null || pedidoMinimoCentavos > PRECO_MAXIMO) {
      throw new Error("Pedido mínimo inválido (de R$ 0,00 a R$ 10.000,00).");
    }
    const taxasBairro = lerBairrosEditor();

    await updateDoc(doc(db, "restaurantes", id), {
      nome,
      taxaEntregaCentavos: taxa,
      horarioAbertura: abertura,
      horarioFechamento: fechamento,
      endereco,
      aceitaRetirada,
      tempoPreparoMin,
      tempoEntregaMin,
      pedidoMinimoCentavos,
      taxasBairro,
      aberto: $("#aberto").checked,
      atualizadoEm: serverTimestamp()
    });

    if (id === restauranteId) {
      $("#tituloRestaurante").textContent = nome;
      $("#taxa").value = centavosParaTexto(taxa);
    }
    toast("Configurações salvas.", "sucesso");
  });
});

// ---------- Categorias ----------
$("#categoriaForm").addEventListener("submit", (evento) => {
  evento.preventDefault();
  const id = restauranteId;
  if (!id) return;
  executar(botaoDe(evento), async () => {
    const nome = $("#categoriaNome").value.trim();
    if (nome.length < 2 || nome.length > 45) throw new Error("O nome da categoria precisa ter de 2 a 45 caracteres.");
    if (categorias.some((cat) => cat.nome.toLocaleLowerCase("pt-BR") === nome.toLocaleLowerCase("pt-BR"))) {
      throw new Error("Já existe uma categoria com esse nome.");
    }
    // max + 1 (e não a quantidade): apagar uma categoria do meio não repete a ordem
    const ordem = categorias.reduce((maior, cat) => Math.max(maior, Number(cat.ordem) || 0), -1) + 1;
    await setDoc(doc(caminho(id, "categorias")), { nome, ativo: true, ordem, criadoEm: serverTimestamp() });
    $("#categoriaNome").value = "";
    await recarregarCardapio();
    toast("Categoria adicionada.", "sucesso");
  });
});

function ordenarCategorias() {
  return [...categorias].sort((a, b) =>
    (Number(a.ordem) || 0) - (Number(b.ordem) || 0) || String(a.nome).localeCompare(String(b.nome), "pt-BR"));
}

function renderCategorias() {
  const area = $("#listaCategorias");
  area.replaceChildren();
  const ordenadas = ordenarCategorias();
  if (!ordenadas.length) {
    area.append(criar("p", { class: "texto-suave", texto: "Cadastre uma categoria para começar." }));
  }
  ordenadas.forEach((cat) => {
    const quantos = produtos.filter((p) => p.categoriaId === cat.id && p.ativo !== false).length;
    area.append(criar("div", { class: "item-lista" },
      criar("div", {}, criar("strong", { texto: cat.nome }),
        criar("small", { texto: quantos === 1 ? "1 produto" : `${quantos} produtos` })),
      criar("button", { class: "btn btn-secundario btn-pequeno", type: "button", texto: "Excluir", "data-id": cat.id })
    ));
  });

  const seletor = $("#produtoCategoria");
  const anterior = seletor.value;
  seletor.replaceChildren(...ordenadas.map((cat) => criar("option", { value: cat.id, texto: cat.nome })));
  if (anterior && ordenadas.some((cat) => cat.id === anterior)) seletor.value = anterior;
  seletor.disabled = !ordenadas.length;
  $("#salvarProduto").disabled = !ordenadas.length;
}

$("#listaCategorias").addEventListener("click", (evento) => {
  const botao = evento.target.closest("button[data-id]");
  if (!botao) return;
  const id = restauranteId;
  const cat = categorias.find((item) => item.id === botao.dataset.id);
  if (!id || !cat) return;
  // Conta também os arquivados: um produto arquivado ainda aponta para a categoria
  const vinculados = produtos.filter((produto) => produto.categoriaId === cat.id).length;
  if (vinculados) {
    toast(`Não dá para excluir "${cat.nome}": há ${vinculados} produto(s) nela (incluindo arquivados).`, "aviso");
    return;
  }
  if (!confirm(`Excluir a categoria "${cat.nome}"?`)) return;
  executar(botao, async () => {
    await deleteDoc(doc(db, "restaurantes", id, "categorias", cat.id));
    await recarregarCardapio();
    toast("Categoria excluída.", "sucesso");
  });
});

// ---------- Produtos ----------
function limparProdutoForm() {
  $("#produtoForm").reset();
  $("#produtoId").value = "";
  gruposEditor = [];
  desenharGrupos();
  $("#produtoDisponivel").checked = true;
  $("#salvarProduto").textContent = "Salvar produto";
  $("#cancelarEdicao").classList.add("oculto");
}


// ---------- Adicionais: editor de grupos/opções do produto ----------
function novoIdOpcao(prefixo) {
  const bytes = new Uint8Array(6);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return prefixo + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function desenharGrupos() {
  const area = $("#listaGrupos");
  if (!gruposEditor.length) {
    area.replaceChildren(criar("p", { class: "texto-suave", texto: "Nenhum grupo de opções neste produto." }));
    return;
  }
  area.replaceChildren(...gruposEditor.map((grupo, g) => criar("div", { class: "grupo-editor" },
    criar("div", { class: "grupo-editor-cabecalho" },
      criar("div", { class: "campo" },
        criar("label", { texto: "Nome do grupo" }),
        criar("input", {
          value: grupo.nome, maxlength: "60", placeholder: "Ex.: Ponto da carne",
          "data-grupo-campo": "nome", "data-grupo": String(g), "aria-label": "Nome do grupo"
        })),
      criar("button", {
        class: "btn btn-perigo btn-pequeno", type: "button", texto: "Remover grupo",
        "data-remover-grupo": String(g)
      })),
    criar("div", { class: "grade-dois" },
      criar("div", { class: "campo" },
        criar("label", { texto: "Mínimo de escolhas" }),
        criar("input", {
          value: String(grupo.minimo), inputmode: "numeric", type: "number", min: "0", max: "30",
          "data-grupo-campo": "minimo", "data-grupo": String(g), "aria-label": "Mínimo de escolhas"
        })),
      criar("div", { class: "campo" },
        criar("label", { texto: "Máximo de escolhas" }),
        criar("input", {
          value: String(grupo.maximo), inputmode: "numeric", type: "number", min: "1", max: "30",
          "data-grupo-campo": "maximo", "data-grupo": String(g), "aria-label": "Máximo de escolhas"
        }))),
    ...grupo.opcoes.map((opcao, o) => criar("div", { class: "opcao-editor" },
      criar("input", {
        value: opcao.nome, maxlength: "60", placeholder: "Opção (ex.: Bacon)",
        "data-opcao-campo": "nome", "data-grupo": String(g), "data-opcao": String(o), "aria-label": "Nome da opção"
      }),
      criar("input", {
        value: opcao.precoTexto, inputmode: "decimal", placeholder: "Preço R$ (0 = grátis)",
        "data-opcao-campo": "precoTexto", "data-grupo": String(g), "data-opcao": String(o), "aria-label": "Preço da opção em reais"
      }),
      criar("button", {
        class: "btn btn-perigo btn-pequeno", type: "button", texto: "✕",
        "data-remover-opcao": String(o), "data-grupo": String(g), "aria-label": "Remover opção"
      }))),
    criar("button", {
      class: "btn btn-secundario btn-pequeno", type: "button", texto: "+ Adicionar opção",
      "data-add-opcao": String(g)
    }))));
}

// Grupos do editor -> formato gravado no produto, validado. Erro vira mensagem clara.
// ATENÇÃO: mesmos limites de gruposDoProduto() em api/_preco.js.
function gruposParaSalvar() {
  if (gruposEditor.length > 10) throw new Error("No máximo 10 grupos de opções por produto.");
  return gruposEditor.map((grupo) => {
    const nome = grupo.nome.trim();
    if (!nome || nome.length > 60) throw new Error("Cada grupo de opções precisa de um nome (até 60 letras).");
    const minimo = Number(grupo.minimo);
    const maximo = Number(grupo.maximo);
    if (!Number.isInteger(minimo) || !Number.isInteger(maximo) || minimo < 0 || maximo < 1 || maximo > 30) {
      throw new Error(`Grupo "${nome}": mínimo e máximo precisam ser números inteiros (máximo de 1 a 30).`);
    }
    if (minimo > maximo) throw new Error(`Grupo "${nome}": o mínimo não pode ser maior que o máximo.`);
    if (!grupo.opcoes.length || grupo.opcoes.length > 30) {
      throw new Error(`Grupo "${nome}": precisa de 1 a 30 opções.`);
    }
    if (minimo > grupo.opcoes.length) {
      throw new Error(`Grupo "${nome}": o mínimo (${minimo}) é maior que o número de opções (${grupo.opcoes.length}).`);
    }
    const opcoes = grupo.opcoes.map((opcao) => {
      const nomeOpcao = opcao.nome.trim();
      if (!nomeOpcao || nomeOpcao.length > 60) throw new Error(`Grupo "${nome}": cada opção precisa de um nome.`);
      const precoCentavos = opcao.precoTexto.trim() === "" ? 0 : paraCentavos(opcao.precoTexto);
      if (precoCentavos === null || precoCentavos < 0 || precoCentavos > PRECO_MAXIMO) {
        throw new Error(`Opção "${nomeOpcao}": preço inválido (de R$ 0,00 a R$ 10.000,00).`);
      }
      return { id: opcao.id, nome: nomeOpcao, precoCentavos };
    });
    return { id: grupo.id, nome, minimo, maximo, opcoes };
  });
}

$("#addGrupo").addEventListener("click", () => {
  if (gruposEditor.length >= 10) { toast("No máximo 10 grupos de opções por produto.", "aviso"); return; }
  gruposEditor.push({
    id: novoIdOpcao("g_"), nome: "", minimo: 0, maximo: 1,
    opcoes: [{ id: novoIdOpcao("o_"), nome: "", precoTexto: "" }]
  });
  desenharGrupos();
});
$("#listaGrupos").addEventListener("input", (evento) => {
  const campoGrupo = evento.target.dataset.grupoCampo;
  const campoOpcao = evento.target.dataset.opcaoCampo;
  const grupo = gruposEditor[Number(evento.target.dataset.grupo)];
  if (!grupo) return;
  // Atualiza o estado sem redesenhar: redesenhar tiraria o foco de quem está digitando
  if (campoGrupo) grupo[campoGrupo] = evento.target.value;
  else if (campoOpcao) {
    const opcao = grupo.opcoes[Number(evento.target.dataset.opcao)];
    if (opcao) opcao[campoOpcao] = evento.target.value;
  }
});
$("#listaGrupos").addEventListener("click", (evento) => {
  const removerGrupo = evento.target.closest("button[data-remover-grupo]");
  const removerOpcao = evento.target.closest("button[data-remover-opcao]");
  const addOpcao = evento.target.closest("button[data-add-opcao]");
  if (removerGrupo) {
    gruposEditor.splice(Number(removerGrupo.dataset.removerGrupo), 1);
    return desenharGrupos();
  }
  if (removerOpcao) {
    const grupo = gruposEditor[Number(removerOpcao.dataset.grupo)];
    if (grupo) grupo.opcoes.splice(Number(removerOpcao.dataset.removerOpcao), 1);
    return desenharGrupos();
  }
  if (addOpcao) {
    const grupo = gruposEditor[Number(addOpcao.dataset.addOpcao)];
    if (!grupo) return;
    if (grupo.opcoes.length >= 30) { toast("No máximo 30 opções por grupo.", "aviso"); return; }
    grupo.opcoes.push({ id: novoIdOpcao("o_"), nome: "", precoTexto: "" });
    desenharGrupos();
  }
});

$("#produtoForm").addEventListener("submit", (evento) => {
  evento.preventDefault();
  const id = restauranteId;
  if (!id) return;
  executar(botaoDe(evento), async () => {
    const produtoId = $("#produtoId").value;
    const nome = $("#produtoNome").value.trim();
    const descricao = $("#produtoDescricao").value.trim();
    const categoriaId = $("#produtoCategoria").value;
    const precoCentavos = paraCentavos($("#produtoPreco").value);

    if (nome.length < 1 || nome.length > 80) throw new Error("O nome do produto precisa ter de 1 a 80 caracteres.");
    if (descricao.length > 240) throw new Error("A descrição pode ter no máximo 240 caracteres.");
    if (!categoriaId || !categorias.some((cat) => cat.id === categoriaId)) throw new Error("Escolha uma categoria.");
    if (precoCentavos === null || precoCentavos <= 0 || precoCentavos > PRECO_MAXIMO) {
      throw new Error("Preço inválido (de R$ 0,01 a R$ 10.000,00).");
    }

    const grupos = gruposParaSalvar(); // valida; erro mostra a mensagem e não salva
    const dados = {
      nome, descricao, precoCentavos, categoriaId,
      disponivel: $("#produtoDisponivel").checked,
      ativo: true,
      // Lista vazia apaga os adicionais de um produto que tinha grupos
      grupos,
      atualizadoEm: serverTimestamp()
    };
    if (produtoId) {
      await updateDoc(doc(db, "restaurantes", id, "produtos", produtoId), dados);
    } else {
      await setDoc(doc(caminho(id, "produtos")), { ...dados, criadoEm: serverTimestamp() });
    }
    limparProdutoForm();
    await recarregarCardapio();
    toast(produtoId ? "Produto atualizado." : "Produto cadastrado.", "sucesso");
  });
});

function botaoAcao(rotulo, acao, produtoId) {
  return criar("button", {
    class: "btn btn-secundario btn-pequeno", type: "button", texto: rotulo,
    "data-acao": acao, "data-id": produtoId
  });
}

function renderProdutos() {
  const area = $("#listaProdutos");
  area.replaceChildren();

  const ativos = produtos.filter((p) => p.ativo !== false);
  const arquivados = produtos.filter((p) => p.ativo === false);
  $("#rotuloArquivados").textContent = `Mostrar arquivados (${arquivados.length})`;
  $("#blocoArquivados").classList.toggle("oculto", !arquivados.length);

  const ordemCategoria = new Map(ordenarCategorias().map((cat, i) => [cat.id, i]));
  const ordenar = (lista) => [...lista].sort((a, b) =>
    (ordemCategoria.get(a.categoriaId) ?? 999) - (ordemCategoria.get(b.categoriaId) ?? 999)
    || String(a.nome).localeCompare(String(b.nome), "pt-BR"));

  const visiveis = $("#mostrarArquivados").checked && arquivados.length
    ? [...ordenar(ativos), ...ordenar(arquivados)]
    : ordenar(ativos);

  if (!visiveis.length) {
    area.append(criar("p", { class: "texto-suave", texto: "Nenhum produto cadastrado." }));
    return;
  }

  visiveis.forEach((produto) => {
    const arquivado = produto.ativo === false;
    const cat = categorias.find((item) => item.id === produto.categoriaId);
    const titulo = criar("strong", { texto: produto.nome });
    const selos = [];
    if (arquivado) selos.push(criar("span", { class: "selo", texto: "Arquivado" }));
    else if (produto.disponivel === false) selos.push(criar("span", { class: "selo selo-aviso", texto: "Indisponível" }));

    const acoes = arquivado
      ? [botaoAcao("Restaurar", "restaurar", produto.id)]
      : [
          botaoAcao("Editar", "editar", produto.id),
          botaoAcao(produto.disponivel === false ? "Retomar" : "Pausar", "alternar", produto.id),
          botaoAcao("Arquivar", "arquivar", produto.id)
        ];

    area.append(criar("article", { class: "item-lista produto-linha" },
      criar("div", {}, titulo, " ", ...selos,
        criar("small", { texto: `${cat ? cat.nome : "Sem categoria"} · ${formatarMoeda(produto.precoCentavos)}${Array.isArray(produto.grupos) && produto.grupos.length ? " · com adicionais" : ""}` })),
      criar("div", { class: "acoes-item" }, ...acoes)
    ));
  });
}

$("#mostrarArquivados").addEventListener("change", renderProdutos);

function editarProduto(produto) {
  $("#produtoId").value = produto.id;
  $("#produtoNome").value = produto.nome || "";
  $("#produtoDescricao").value = produto.descricao || "";
  $("#produtoPreco").value = centavosParaTexto(produto.precoCentavos);
  $("#produtoCategoria").value = produto.categoriaId || "";
  $("#produtoDisponivel").checked = produto.disponivel !== false;
  gruposEditor = (Array.isArray(produto.grupos) ? produto.grupos : []).map((grupo) => ({
    id: grupo.id, nome: grupo.nome || "", minimo: grupo.minimo ?? 0, maximo: grupo.maximo ?? 1,
    opcoes: (Array.isArray(grupo.opcoes) ? grupo.opcoes : []).map((opcao) => ({
      id: opcao.id, nome: opcao.nome || "",
      precoTexto: opcao.precoCentavos ? centavosParaTexto(opcao.precoCentavos) : ""
    }))
  }));
  desenharGrupos();
  $("#salvarProduto").textContent = "Salvar alterações";
  $("#cancelarEdicao").classList.remove("oculto");
  $("#produtoNome").focus();
}

$("#cancelarEdicao").addEventListener("click", limparProdutoForm);

$("#listaProdutos").addEventListener("click", (evento) => {
  const botao = evento.target.closest("button[data-acao]");
  if (!botao) return;
  const id = restauranteId;
  const produto = produtos.find((item) => item.id === botao.dataset.id);
  if (!id || !produto) return;
  const acao = botao.dataset.acao;

  if (acao === "editar") return editarProduto(produto);
  if (acao === "arquivar" && !confirm(`Arquivar "${produto.nome}"? Ele sai do cardápio, mas o histórico é mantido.`)) return;

  executar(botao, async () => {
    let mudancas;
    if (acao === "arquivar") mudancas = { ativo: false, disponivel: false };
    else if (acao === "restaurar") mudancas = { ativo: true };
    else mudancas = { disponivel: produto.disponivel === false }; // pausar / retomar
    // "ativo" vai sempre junto: produtos antigos não tinham o campo e as regras exigem
    await updateDoc(doc(db, "restaurantes", id, "produtos", produto.id), {
      ativo: produto.ativo !== false, ...mudancas, atualizadoEm: serverTimestamp()
    });
    if (acao === "arquivar" && $("#produtoId").value === produto.id) limparProdutoForm();
    await recarregarCardapio();
    toast(
      acao === "arquivar" ? "Produto arquivado." : acao === "restaurar" ? "Produto restaurado." :
      mudancas.disponivel ? "Produto disponível de novo." : "Produto pausado.",
      "sucesso"
    );
  });
});
