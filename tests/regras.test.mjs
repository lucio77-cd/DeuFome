// Deu Fome — testes do firestore.rules no emulador do Firestore.
// Rodar (precisa de Java e Node): cd tests && npm install && npm test
// O que cobre: o pedido completo (com telefone e endereço) é privado, o acompanhamento é público
// sem listagem, NINGUÉM grava pedido/acompanhamento/resumo pelo navegador (só as funções /api), o resumo
// diário é lido só pelo restaurante certo, e os aparelhos de push.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp } from "firebase/firestore";

const MESTRE = "contaComumQualquer0000000001"; // antigo Mestre: agora é só uma conta comum, sem acesso
const DONO_A = "donoDoRestaurante00000000001";   // conta do dono (gravada em config/gestor)
const DONO_B = "contaComumQualquer0000000002";   // qualquer outra conta: sem acesso ao painel
const REST_A = "restA";
const REST_B = "restB";
const PEDIDO = "abcdef0123456789abcdef01"; // 24 caracteres

let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-deufome",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") }
  });
});
after(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "config", "gestor"), { uid: DONO_A });
    for (const id of [REST_A, REST_B]) {
      await setDoc(doc(db, "restaurantes", id), { nome: id, ativo: true, aberto: true });
      await setDoc(doc(db, "restaurantes", id, "pedidos", PEDIDO), {
        numero: 1, status: "novo", cliente: { nome: "Ana", telefone: "49999999999" },
        entrega: { endereco: "Rua A, 1" }, totalCentavos: 1000
      });
      await setDoc(doc(db, "restaurantes", id, "acompanhamento", PEDIDO), {
        numero: 1, status: "novo", primeiroNome: "Ana", totalCentavos: 1000
      });
    }
  });
});

const anonimo = () => env.unauthenticatedContext().firestore();
const como = (uid) => env.authenticatedContext(uid).firestore();
const pedidoRef = (db, r = REST_A) => doc(db, "restaurantes", r, "pedidos", PEDIDO);
const acompRef = (db, r = REST_A) => doc(db, "restaurantes", r, "acompanhamento", PEDIDO);

async function mudar(db, restaurante, dados) {
  const lote = writeBatch(db);
  lote.update(pedidoRef(db, restaurante), { ...dados, atualizadoEm: serverTimestamp() });
  lote.update(acompRef(db, restaurante), { ...dados, atualizadoEm: serverTimestamp() });
  return lote.commit();
}

test("pedido completo (dados pessoais) é privado", async () => {
  await assertFails(getDoc(pedidoRef(anonimo())));
  await assertFails(getDoc(pedidoRef(como(DONO_B)))); // dono de OUTRO restaurante
  await assertFails(getDocs(collection(anonimo(), "restaurantes", REST_A, "pedidos")));
  await assertSucceeds(getDoc(pedidoRef(como(DONO_A))));
  await assertSucceeds(getDocs(collection(como(DONO_A), "restaurantes", REST_A, "pedidos")));
  await assertFails(getDoc(pedidoRef(como(MESTRE))));
});

test("acompanhamento: qualquer um lê um, ninguém lista nem cria", async () => {
  await assertSucceeds(getDoc(acompRef(anonimo())));
  await assertFails(getDocs(collection(anonimo(), "restaurantes", REST_A, "acompanhamento")));
  await assertFails(setDoc(doc(anonimo(), "restaurantes", REST_A, "acompanhamento", "novoIdNovoIdNovoIdNovo1"), { status: "novo" }));
  await assertFails(setDoc(doc(como(DONO_A), "restaurantes", REST_A, "acompanhamento", "novoIdNovoIdNovoIdNovo1"), { status: "novo" }));
});

test("pedido nunca é criado nem apagado pelo navegador", async () => {
  await assertFails(setDoc(doc(como(DONO_A), "restaurantes", REST_A, "pedidos", "outroIdOutroIdOutroId001"), { status: "novo" }));
  await assertFails(deleteDoc(pedidoRef(como(DONO_A))));
  await assertFails(deleteDoc(acompRef(como(DONO_A))));
});

test("NINGUÉM muda pedido nem acompanhamento pelo navegador (só o servidor, via /api/atualizar-status)", async () => {
  await assertFails(mudar(como(DONO_A), REST_A, { status: "preparando" })); // nem o dono, nem com transição válida
  await assertFails(mudar(como(MESTRE), REST_A, { status: "preparando" }));
  await assertFails(mudar(como(DONO_A), REST_A, { status: "cancelado", motivoCancelamento: "x" }));
  await assertFails(updateDoc(pedidoRef(como(DONO_A)), { status: "preparando", atualizadoEm: serverTimestamp() }));
  await assertFails(updateDoc(acompRef(como(DONO_A)), { status: "preparando", atualizadoEm: serverTimestamp() }));
  await assertFails(updateDoc(pedidoRef(como(DONO_A)), { totalCentavos: 1 }));
  await assertFails(mudar(anonimo(), REST_A, { status: "preparando" }));
});

test("resumos diários: o restaurante só lê; ninguém grava; outro restaurante e anônimo não leem", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "restaurantes", REST_A, "resumos", "2026-11-17"), { dia: "2026-11-17", pedidos: 3 });
  });
  const resumo = (db, r = REST_A) => doc(db, "restaurantes", r, "resumos", "2026-11-17");
  await assertSucceeds(getDoc(resumo(como(DONO_A))));
  await assertFails(getDoc(resumo(como(MESTRE))));
  await assertSucceeds(getDocs(collection(como(DONO_A), "restaurantes", REST_A, "resumos")));
  await assertFails(getDoc(resumo(como(DONO_B))));
  await assertFails(getDoc(resumo(anonimo())));
  await assertFails(setDoc(resumo(como(DONO_A)), { dia: "2026-11-17", pedidos: 999 }));
  await assertFails(updateDoc(resumo(como(DONO_A)), { pedidos: 999 }));
  await assertFails(deleteDoc(resumo(como(DONO_A))));
});

test("dispositivos de push: o dono cadastra o próprio aparelho; ninguém lê", async () => {
  const token = "tokenFCM:APA91bExemplo";
  const ref = (db, r = REST_A, t = token) => doc(db, "restaurantes", r, "dispositivos", t);
  const dados = (uid, t = token) => ({ token: t, uid, atualizadoEm: serverTimestamp() });

  await assertSucceeds(setDoc(ref(como(DONO_A)), dados(DONO_A)));
  await assertSucceeds(setDoc(ref(como(DONO_A)), dados(DONO_A))); // renovação (update)
  await assertFails(setDoc(ref(como(DONO_A)), dados(DONO_B)));          // uid de outra pessoa
  await assertFails(setDoc(ref(como(DONO_A)), dados(DONO_A, "outro"))); // token diferente do ID
  await assertFails(setDoc(ref(como(DONO_B)), dados(DONO_B)));          // dono de outro restaurante
  await assertFails(setDoc(ref(anonimo()), dados(DONO_A)));
  await assertFails(getDoc(ref(como(DONO_A))));                         // só o servidor lê
  await assertSucceeds(deleteDoc(ref(como(DONO_A))));
});

// ---------- Cupons (Etapa 6) ----------
const cupomRef = (db, r = REST_A, codigo = "PROMO10") => doc(db, "restaurantes", r, "cupons", codigo);
const cupomDados = (extra = {}) => ({
  codigo: "PROMO10", tipo: "percentual", valor: 10, minimoCentavos: 0, validadeAte: null, limiteUsos: null,
  usos: 0, ativo: true, criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), ...extra
});

test("cupons são privados: o cliente não lê nem lista; só o restaurante certo", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(cupomRef(ctx.firestore()), { codigo: "PROMO10", tipo: "percentual", valor: 10, usos: 0, ativo: true });
  });
  await assertFails(getDoc(cupomRef(anonimo())));
  await assertFails(getDocs(collection(anonimo(), "restaurantes", REST_A, "cupons")));
  await assertFails(getDoc(cupomRef(como(DONO_B)))); // dono de OUTRO restaurante
  await assertSucceeds(getDoc(cupomRef(como(DONO_A))));
  await assertSucceeds(getDocs(collection(como(DONO_A), "restaurantes", REST_A, "cupons")));
});

test("criar cupom: percentual, fixo e frete grátis válidos; sempre com 0 usos", async () => {
  const db = como(DONO_A);
  await assertSucceeds(setDoc(cupomRef(db), cupomDados()));
  await assertSucceeds(setDoc(cupomRef(db, REST_A, "MENOS5"), cupomDados({ codigo: "MENOS5", tipo: "fixo", valor: 500, limiteUsos: 50 })));
  await assertSucceeds(setDoc(cupomRef(db, REST_A, "FRETE"), cupomDados({ codigo: "FRETE", tipo: "frete_gratis", valor: 0, minimoCentavos: 3000 })));
  await assertFails(setDoc(cupomRef(db, REST_A, "TRAPACA"), cupomDados({ codigo: "TRAPACA", usos: -50 })));
  await assertFails(setDoc(cupomRef(db, REST_A, "JAUSADO"), cupomDados({ codigo: "JAUSADO", usos: 3 })));
});

test("cupom inválido é negado: valor fora da faixa, código em minúscula, campo extra, dono de outro restaurante", async () => {
  const db = como(DONO_A);
  await assertFails(setDoc(cupomRef(db, REST_A, "ZERO"), cupomDados({ codigo: "ZERO", valor: 0 })));
  await assertFails(setDoc(cupomRef(db, REST_A, "MUITO"), cupomDados({ codigo: "MUITO", valor: 101 })));
  await assertFails(setDoc(cupomRef(db, REST_A, "FRETEX"), cupomDados({ codigo: "FRETEX", tipo: "frete_gratis", valor: 5 })));
  await assertFails(setDoc(cupomRef(db, REST_A, "minuscula"), cupomDados({ codigo: "minuscula" })));
  await assertFails(setDoc(cupomRef(db, REST_A, "AB"), cupomDados({ codigo: "AB" }))); // curto demais
  await assertFails(setDoc(cupomRef(db, REST_A, "OUTRO"), cupomDados({ codigo: "DIFERENTE" }))); // código != id
  await assertFails(setDoc(cupomRef(db, REST_A, "EXTRA"), cupomDados({ codigo: "EXTRA", desconto: 99 })));
  await assertFails(setDoc(cupomRef(como(DONO_B)), cupomDados())); // restaurante errado
  await assertFails(setDoc(cupomRef(anonimo()), cupomDados()));
});

test("editar cupom: o restaurante muda as regras mas NÃO consegue alterar os usos", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(cupomRef(ctx.firestore()), { codigo: "PROMO10", tipo: "percentual", valor: 10, minimoCentavos: 0, validadeAte: null, limiteUsos: 5, usos: 3, ativo: true, criadoEm: new Date(), atualizadoEm: new Date() });
  });
  const db = como(DONO_A);
  await assertSucceeds(updateDoc(cupomRef(db), { valor: 15, ativo: false, limiteUsos: 10, atualizadoEm: serverTimestamp() }));
  await assertFails(updateDoc(cupomRef(db), { usos: 0, atualizadoEm: serverTimestamp() }));  // zerar para burlar o limite
  await assertFails(updateDoc(cupomRef(db), { usos: 99, atualizadoEm: serverTimestamp() }));
  await assertFails(updateDoc(cupomRef(db), { criadoEm: new Date(), atualizadoEm: serverTimestamp() }));
  await assertSucceeds(deleteDoc(cupomRef(db)));
});

// ---------- Custos (Etapa 5): ingredientes e receitas são PRIVADOS ----------
const ingRef = (db, r = REST_A, id = "queijo") => doc(db, "restaurantes", r, "ingredientes", id);
const recRef = (db, r = REST_A, id = "p1") => doc(db, "restaurantes", r, "receitas", id);
const ingDados = (extra = {}) => ({
  nome: "Queijo", unidade: "kg", precoMicro: 50000000, base: "g", custoMicroPorBase: 50000, ativo: true,
  criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), ...extra
});
const recDados = (extra = {}) => ({
  itens: [{ ingredienteId: "queijo", nome: "Queijo", quantidadeBase: 40, unidadeBase: "g" }],
  custoExtraMicro: 0, custoMicro: 2000000, atualizadoEm: serverTimestamp(), ...extra
});

test("ingredientes e receitas: o cliente não lê, o dono de outro restaurante não lê nem grava", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "restaurantes", REST_A, "produtos", "p1"), { nome: "X", precoCentavos: 1000, ativo: true });
    await setDoc(ingRef(db), { nome: "Queijo", unidade: "kg", base: "g", custoMicroPorBase: 50000 });
    await setDoc(recRef(db), { itens: [], custoMicro: 0 });
  });
  await assertFails(getDoc(ingRef(anonimo())));
  await assertFails(getDoc(recRef(anonimo())));
  await assertFails(getDocs(collection(anonimo(), "restaurantes", REST_A, "ingredientes")));
  await assertFails(getDoc(ingRef(como(DONO_B))));
  await assertFails(getDoc(recRef(como(DONO_B))));
  await assertFails(setDoc(ingRef(como(DONO_B)), ingDados()));
  await assertSucceeds(getDoc(ingRef(como(DONO_A))));
  await assertSucceeds(getDoc(recRef(como(DONO_A))));
});

test("ingrediente: unidades g, kg, ml, l e un; preço negativo ou unidade inventada é negado", async () => {
  const db = como(DONO_A);
  await assertSucceeds(setDoc(ingRef(db), ingDados()));
  await assertSucceeds(setDoc(ingRef(db, REST_A, "leite"), ingDados({ nome: "Leite", unidade: "l", base: "ml", precoMicro: 5800000, custoMicroPorBase: 5800 })));
  await assertSucceeds(setDoc(ingRef(db, REST_A, "ovo"), ingDados({ nome: "Ovo", unidade: "un", base: "un", precoMicro: 800000, custoMicroPorBase: 800000 })));
  await assertFails(setDoc(ingRef(db, REST_A, "ruim1"), ingDados({ precoMicro: -1 })));
  await assertFails(setDoc(ingRef(db, REST_A, "ruim2"), ingDados({ unidade: "colher" })));
  await assertFails(setDoc(ingRef(db, REST_A, "ruim3"), ingDados({ nome: "" })));
});

test("ingrediente: editar com updateDoc preserva criadoEm; mandar criadoEm diferente é negado", async () => {
  const db = como(DONO_A);
  await assertSucceeds(setDoc(ingRef(db), ingDados()));
  await assertSucceeds(updateDoc(ingRef(db), { precoMicro: 60000000, custoMicroPorBase: 60000, atualizadoEm: serverTimestamp() }));
  await assertFails(updateDoc(ingRef(db), { criadoEm: new Date(0), atualizadoEm: serverTimestamp() }));
});

test("receita: só de produto que existe no restaurante, com custo válido", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "restaurantes", REST_A, "produtos", "p1"), { nome: "X", precoCentavos: 1000, ativo: true });
  });
  const db = como(DONO_A);
  await assertSucceeds(setDoc(recRef(db), recDados()));
  await assertFails(setDoc(recRef(db, REST_A, "produtoQueNaoExiste"), recDados()));
  await assertFails(setDoc(recRef(db), recDados({ custoMicro: -5 })));
  await assertFails(setDoc(recRef(db), recDados({ custoExtraMicro: -1 })));
  await assertFails(setDoc(recRef(db), recDados({ itens: "não é lista" })));
});

// ---------- Meus pedidos (cliente logado com o Google) ----------
const CLIENTE_ANA = "clienteAna000000000000000001";
const CLIENTE_BIA = "clienteBia000000000000000002";
const meuPedidoRef = (db, uid = CLIENTE_ANA) => doc(db, "clientes", uid, "pedidos", PEDIDO);
const meusPedidosRef = (db, uid = CLIENTE_ANA) => collection(db, "clientes", uid, "pedidos");

test("meus pedidos: só o próprio cliente lê o seu índice (um a um e em lista)", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(meuPedidoRef(ctx.firestore()), { restauranteId: REST_A, numero: 1, totalCentavos: 1000 });
  });
  await assertSucceeds(getDoc(meuPedidoRef(como(CLIENTE_ANA))));
  await assertSucceeds(getDocs(meusPedidosRef(como(CLIENTE_ANA))));
  await assertFails(getDoc(meuPedidoRef(como(CLIENTE_BIA))));      // outro cliente
  await assertFails(getDocs(meusPedidosRef(como(CLIENTE_BIA), CLIENTE_ANA)));
  await assertFails(getDoc(meuPedidoRef(como(DONO_A))));            // nem o dono do restaurante
  await assertFails(getDoc(meuPedidoRef(como(MESTRE))));            // nem o Mestre
  await assertFails(getDoc(meuPedidoRef(anonimo())));
  await assertFails(getDocs(meusPedidosRef(anonimo())));
});

test("meus pedidos: ninguém grava pelo navegador (só o servidor), nem o próprio cliente", async () => {
  const falso = { restauranteId: REST_A, numero: 99, totalCentavos: 1 };
  await assertFails(setDoc(meuPedidoRef(como(CLIENTE_ANA)), falso));
  await assertFails(setDoc(meuPedidoRef(anonimo()), falso));
  await assertFails(setDoc(meuPedidoRef(como(MESTRE)), falso));
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(meuPedidoRef(ctx.firestore()), falso); });
  await assertFails(updateDoc(meuPedidoRef(como(CLIENTE_ANA)), { totalCentavos: 2 }));
  await assertFails(deleteDoc(meuPedidoRef(como(CLIENTE_ANA))));
});

test("indicação: só o restaurante lê e grava a configuração (validada); pontos e códigos só o servidor", async () => {
  const cfg = (extra = {}) => ({
    ativa: true, pontosPorIndicacao: 500, percentualMaximo: 50, pedidoMinimoCentavos: 2000, limiteIndicacoes: 50,
    atualizadoEm: serverTimestamp(), ...extra
  });
  const ref = (db, r = REST_A) => doc(db, "restaurantes", r, "config", "indicacao");
  await assertSucceeds(setDoc(ref(como(DONO_A)), cfg()));
  await assertFails(setDoc(ref(como(MESTRE)), cfg({ ativa: false })));
  await assertSucceeds(getDoc(ref(como(DONO_A))));
  await assertFails(getDoc(ref(anonimo())));
  await assertFails(getDoc(ref(como(DONO_B))));            // conta comum
  await assertFails(setDoc(ref(como(DONO_B)), cfg()));
  await assertFails(setDoc(ref(anonimo()), cfg()));
  await assertFails(setDoc(ref(como(DONO_A)), cfg({ pontosPorIndicacao: 0 })));
  await assertFails(setDoc(ref(como(DONO_A)), cfg({ pontosPorIndicacao: 100001 })));
  await assertFails(setDoc(ref(como(DONO_A)), cfg({ percentualMaximo: 101 })));
  await assertFails(setDoc(ref(como(DONO_A)), cfg({ ativa: "sim" })));
  await assertFails(setDoc(ref(como(DONO_A)), cfg({ extra: 1 })));
  await assertFails(setDoc(ref(como(DONO_A)), cfg({ atualizadoEm: new Date("2020-01-01") })));
  await assertFails(setDoc(doc(como(DONO_A), "restaurantes", REST_A, "config", "outra"), cfg()));
  await assertFails(deleteDoc(ref(como(DONO_A))));
  // Pontos e códigos: nem o dono nem o Mestre pelo navegador (só o servidor)
  for (const quem of [anonimo(), como(DONO_A), como(MESTRE), como(DONO_B)]) {
    await assertFails(getDoc(doc(quem, "restaurantes", REST_A, "pontos", DONO_B)));
    await assertFails(setDoc(doc(quem, "restaurantes", REST_A, "pontos", DONO_B), { saldo: 99999 }));
    await assertFails(getDoc(doc(quem, "codigosIndicacao", "0123456789")));
    await assertFails(setDoc(doc(quem, "codigosIndicacao", "0123456789"), { uid: DONO_B }));
  }
});

test("quem gerencia: só o dono em config/gestor; ninguém grava gestor nem cria restaurante pelo navegador", async () => {
  const gestor = (db) => doc(db, "config", "gestor");
  await assertSucceeds(getDoc(gestor(como(DONO_A))));
  await assertFails(getDoc(gestor(como(DONO_B))));
  await assertFails(getDoc(gestor(anonimo())));
  await assertFails(setDoc(gestor(como(DONO_B)), { uid: DONO_B }));
  await assertFails(setDoc(gestor(como(DONO_A)), { uid: DONO_B }));
  await assertFails(setDoc(doc(como(DONO_A), "restaurantes", "novo"), { nome: "Outro", ativo: true, aberto: true }));
  await assertFails(setDoc(doc(como(DONO_B), "restaurantes", "novo"), { nome: "Outro", ativo: true, aberto: true }));
});

test("o dono muda só a configuração do restaurante (não o campo ativo)", async () => {
  const ref = doc(como(DONO_A), "restaurantes", REST_A);
  const ok = { nome: "Novo nome", taxaEntregaCentavos: 500, horarioAbertura: "10:00", horarioFechamento: "22:00", aberto: true, atualizadoEm: serverTimestamp() };
  await assertSucceeds(updateDoc(ref, ok));
  await assertFails(updateDoc(ref, { ...ok, ativo: false }));
  await assertFails(updateDoc(doc(como(DONO_B), "restaurantes", REST_A), ok));
});

// ---------- Retirada no balcão (endereco + aceitaRetirada nas configurações) ----------
test("retirada: o dono grava endereço e chave; outra conta e anônimo não; tipos errados são negados", async () => {
  const ref = (db) => doc(db, "restaurantes", REST_A);
  const ok = {
    nome: "Lanchonete", taxaEntregaCentavos: 500, horarioAbertura: "10:00", horarioFechamento: "22:00",
    aberto: true, endereco: "Rua do Comércio, 123, Centro", aceitaRetirada: true, atualizadoEm: serverTimestamp()
  };
  await assertSucceeds(updateDoc(ref(como(DONO_A)), ok));
  await assertSucceeds(updateDoc(ref(como(DONO_A)), { ...ok, aceitaRetirada: false })); // desligar também pode
  await assertFails(updateDoc(ref(como(DONO_B)), ok));  // outra conta
  await assertFails(updateDoc(ref(anonimo()), ok));
  await assertFails(updateDoc(ref(como(DONO_A)), { ...ok, aceitaRetirada: "sim" }));   // tipo errado
  await assertFails(updateDoc(ref(como(DONO_A)), { ...ok, endereco: 123 }));           // tipo errado
  await assertFails(updateDoc(ref(como(DONO_A)), { ...ok, endereco: "x".repeat(161) })); // longo demais
});

test("retirada ligada exige endereço do restaurante; restaurante antigo sem os campos continua salvando", async () => {
  const ref = doc(como(DONO_A), "restaurantes", REST_A);
  const base = {
    nome: "Lanchonete", taxaEntregaCentavos: 500, horarioAbertura: "10:00", horarioFechamento: "22:00",
    aberto: true, atualizadoEm: serverTimestamp()
  };
  // Documento semeado sem endereco/aceitaRetirada (restaurante antigo): salvar a configuração continua valendo
  await assertSucceeds(updateDoc(ref, base));
  // Ligar a retirada sem endereço (ou com endereço curto demais) é negado: o cliente não saberia onde buscar
  await assertFails(updateDoc(ref, { ...base, aceitaRetirada: true }));
  await assertFails(updateDoc(ref, { ...base, aceitaRetirada: true, endereco: "" }));
  await assertFails(updateDoc(ref, { ...base, aceitaRetirada: true, endereco: "Rua" }));
  await assertSucceeds(updateDoc(ref, { ...base, aceitaRetirada: true, endereco: "Rua A, 10" }));
});

// ---------- Adicionais (grupos no produto, custo da opção na receita) ----------
const GRUPOS = [{
  id: "g_ponto", nome: "Ponto da carne", minimo: 1, maximo: 1,
  opcoes: [
    { id: "o_ponto", nome: "Ao ponto", precoCentavos: 0 },
    { id: "o_bem", nome: "Bem passada", precoCentavos: 0 }
  ]
}, {
  id: "g_extras", nome: "Extras", minimo: 0, maximo: 2,
  opcoes: [{ id: "o_bacon", nome: "Bacon", precoCentavos: 500 }]
}];
const prodDados = (extra = {}) => ({
  nome: "X-Salada", descricao: "", precoCentavos: 1500, categoriaId: "cat1",
  disponivel: true, ativo: true, criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp(), ...extra
});

test("adicionais: o dono grava produto com grupos; outra conta e anônimo não; tipo/tamanho errados são negados", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "restaurantes", REST_A, "categorias", "cat1"),
      { nome: "Lanches", ativo: true, ordem: 0 });
  });
  const ref = (db, id = "p1") => doc(db, "restaurantes", REST_A, "produtos", id);
  await assertSucceeds(setDoc(ref(como(DONO_A)), prodDados({ grupos: GRUPOS })));
  // Editar preservando criadoEm: apagar os adicionais (lista vazia) também pode
  const criado = await getDoc(ref(como(DONO_A)));
  await assertSucceeds(updateDoc(ref(como(DONO_A)), { grupos: [], atualizadoEm: serverTimestamp() }));
  assert.ok(criado.exists());
  await assertSucceeds(setDoc(ref(como(DONO_A), "p2"), prodDados())); // produto sem grupos, igual a antes
  await assertFails(setDoc(ref(como(DONO_B), "p3"), prodDados({ grupos: GRUPOS })));
  await assertFails(setDoc(ref(anonimo(), "p3"), prodDados({ grupos: GRUPOS })));
  await assertFails(setDoc(ref(como(DONO_A), "p3"), prodDados({ grupos: "bacon" }))); // não é lista
  await assertFails(setDoc(ref(como(DONO_A), "p3"), prodDados({ grupos: Array(11).fill(GRUPOS[0]) }))); // mais de 10 grupos
  await assertFails(setDoc(ref(como(DONO_A), "p3"), prodDados({ custoBacon: 100 }))); // custo nunca no produto público
});

test("adicionais: custo da opção só na receita privada (custosOpcoes); tipo errado é negado", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "restaurantes", REST_A, "produtos", "p1"),
      { nome: "X-Salada", precoCentavos: 1500, ativo: true, grupos: GRUPOS });
  });
  const db = como(DONO_A);
  await assertSucceeds(setDoc(recRef(db), recDados({ custosOpcoes: { o_bacon: 1800000 } })));
  await assertSucceeds(setDoc(recRef(db), recDados())); // receita antiga, sem custosOpcoes
  await assertFails(setDoc(recRef(db), recDados({ custosOpcoes: "barato" }))); // não é mapa
  await assertFails(getDoc(recRef(anonimo()))); // custo continua privado
  await assertFails(setDoc(recRef(como(DONO_B)), recDados({ custosOpcoes: { o_bacon: 1 } })));
});

// ---------- Tempo estimado, taxa por bairro e pedido mínimo ----------
test("entrega: o dono grava tempo, mínimo e bairros; tipos/limites errados são negados", async () => {
  const ref = (db) => doc(db, "restaurantes", REST_A);
  const ok = {
    nome: "Lanchonete", taxaEntregaCentavos: 500, horarioAbertura: "10:00", horarioFechamento: "22:00",
    aberto: true, tempoPreparoMin: 30, tempoEntregaMin: 20, pedidoMinimoCentavos: 2500,
    taxasBairro: [{ id: "b_centro", bairro: "Centro", taxaCentavos: 300 }],
    atualizadoEm: serverTimestamp()
  };
  await assertSucceeds(updateDoc(ref(como(DONO_A)), ok));
  await assertFails(updateDoc(ref(como(DONO_B)), ok));
  await assertFails(updateDoc(ref(anonimo()), ok));
  await assertFails(updateDoc(ref(como(DONO_A)), { ...ok, tempoPreparoMin: 241 }));
  await assertFails(updateDoc(ref(como(DONO_A)), { ...ok, tempoEntregaMin: "20" }));
  await assertFails(updateDoc(ref(como(DONO_A)), { ...ok, pedidoMinimoCentavos: -1 }));
  await assertFails(updateDoc(ref(como(DONO_A)), { ...ok, taxasBairro: "Centro" })); // não é lista
  await assertFails(updateDoc(ref(como(DONO_A)), {
    ...ok, taxasBairro: Array(51).fill({ id: "b_x", bairro: "X", taxaCentavos: 100 })
  })); // mais de 50 bairros
  // Desligar tudo (zeros e lista vazia) também pode
  await assertSucceeds(updateDoc(ref(como(DONO_A)), {
    ...ok, tempoPreparoMin: 0, tempoEntregaMin: 0, pedidoMinimoCentavos: 0, taxasBairro: []
  }));
});
