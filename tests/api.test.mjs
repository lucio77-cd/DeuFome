// Deu Fome — testes de integração das funções /api com um Firestore FALSO em memória (sem emulador).
// Conferem a lógica das transações: criar pedido, mudar status, cancelar e o resumo diário.
// NÃO conferem as regras de segurança do Firestore (isso é o regras.test.mjs, no emulador).
// Rodar: node --test tests/api.test.mjs
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { banco, chamar, Ts, DONO_UID } = require("./_firebase-falso.cjs"); // ANTES de carregar as funções
const criarPedido = require("../api/criar-pedido.js");
const atualizarStatus = require("../api/atualizar-status.js");
const cancelarPedido = require("../api/cancelar-pedido.js");
const validarCupom = require("../api/validar-cupom.js");
const instalar = require("../api/instalar.js");

const { diaSP } = require("../api/_status-regras.js");

const R = "restaurantes/r1";

function semear() {
  banco.limpar();
  banco.gravar(R, { nome: "Lanchonete Teste", ativo: true, aberto: true, horarioAbertura: "00:00", horarioFechamento: "00:00", taxaEntregaCentavos: 500 });
  banco.gravar(`${R}/categorias/cat1`, { ativo: true, nome: "Lanches" });
  banco.gravar(`${R}/produtos/p1`, { nome: "X-Salada", precoCentavos: 1500, ativo: true, disponivel: true, categoriaId: "cat1" });
  banco.gravar(`${R}/produtos/p2`, { nome: "Suco", precoCentavos: 600, ativo: true, disponivel: true, categoriaId: "cat1" });
  banco.gravar("restaurantes/r2", { nome: "Outro", ativo: true, aberto: true, horarioAbertura: "00:00", horarioFechamento: "00:00", taxaEntregaCentavos: 0 });
}
beforeEach(semear);

const chaveDe = (n) => String(n).padStart(24, "a");
const corpoPedido = (chave = chaveDe(1), extra = {}) => ({
  restauranteId: "r1", chave,
  itens: [{ produtoId: "p1", quantidade: 2 }, { produtoId: "p2", quantidade: 1 }],
  cliente: { nome: "Ana Silva", telefone: "(49) 99999-9999" },
  entrega: { endereco: "Rua A, 10", referencia: "" },
  observacao: "", pagamento: { forma: "pix" }, totalEsperadoCentavos: 4100, ...extra
});

async function novoPedido(n = 1) {
  const r = await chamar(criarPedido, { corpo: corpoPedido(chaveDe(n)), ip: `10.0.0.${n}`, token: `cli${n}` });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  return r.corpo.pedidoId;
}
const status = (token, pedidoId, novo, motivo) =>
  chamar(atualizarStatus, { token, corpo: { restauranteId: "r1", pedidoId, status: novo, motivo } });
const resumo = () => banco.ler(`${R}/resumos/${diaSP(new Date())}`);
const pedidoDoc = (id) => banco.ler(`${R}/pedidos/${id}`);
const acompDoc = (id) => banco.ler(`${R}/acompanhamento/${id}`);

async function ate(pedidoId, ...passos) {
  for (const p of passos) {
    const r = await status(DONO_UID, pedidoId, p);
    assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
  }
}

test("criar pedido: gera código de 32 caracteres, grava pedido, acompanhamento e conta no resumo", async () => {
  const id = await novoPedido();
  assert.match(id, /^[0-9a-f]{32}$/);
  const p = pedidoDoc(id);
  assert.equal(p.totalCentavos, 4100);
  assert.equal(p.resumoContado, true);
  assert.equal(p.resumoDia, diaSP(new Date()));
  assert.equal(acompDoc(id).primeiroNome, "Ana");
  assert.equal(acompDoc(id).cliente, undefined); // sem dados pessoais no documento público
  const r = resumo();
  assert.equal(r.pedidos, 1);
  assert.equal(Object.values(r.porHora).reduce((a, b) => a + b, 0), 1);
});

test("reenviar a mesma chave não duplica o pedido nem o resumo", async () => {
  const a = await chamar(criarPedido, { corpo: corpoPedido(chaveDe(1)), ip: "10.0.0.1", token: "cli1" });
  const b = await chamar(criarPedido, { corpo: corpoPedido(chaveDe(1)), ip: "10.0.0.1", token: "cli1" });
  assert.equal(a.codigo, 201);
  assert.equal(b.codigo, 200);
  assert.equal(b.corpo.duplicado, true);
  assert.equal(a.corpo.pedidoId, b.corpo.pedidoId);
  assert.equal(resumo().pedidos, 1);
});

test("preço adulterado no navegador é recusado (409) e nada é gravado", async () => {
  const r = await chamar(criarPedido, { corpo: corpoPedido(chaveDe(1), { totalEsperadoCentavos: 100 }), ip: "10.0.0.1", token: "cli1" });
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, "preco_mudou");
  assert.equal(r.corpo.totalCentavos, 4100);
  assert.equal(resumo(), undefined);
});

test("fluxo completo até entregue soma faturamento, produtos e pagamento no resumo", async () => {
  const id = await novoPedido();
  await ate(id, "preparando", "saiu_para_entrega", "entregue");
  assert.equal(pedidoDoc(id).status, "entregue");
  assert.equal(acompDoc(id).status, "entregue");
  const r = resumo();
  assert.equal(r.entregues, 1);
  assert.equal(r.faturamentoCentavos, 4100);
  assert.equal(r.produtosCentavos, 3600);
  assert.equal(r.taxaEntregaCentavos, 500);
  assert.deepEqual(r.pagamentos, { pix: 1 });
  assert.deepEqual(r.produtos.p1, { nome: "X-Salada", quantidade: 2, receitaCentavos: 3000 });
  assert.equal(r.cancelados, undefined);
});

test("repetir 'entregue' (duplo toque) não soma duas vezes", async () => {
  const id = await novoPedido();
  await ate(id, "preparando", "saiu_para_entrega", "entregue");
  const de_novo = await status(DONO_UID, id, "entregue");
  assert.equal(de_novo.codigo, 200);
  assert.equal(de_novo.corpo.jaEstava, true);
  assert.equal(resumo().entregues, 1);
  assert.equal(resumo().faturamentoCentavos, 4100);
});

test("transição inválida é recusada (409) e não altera nada", async () => {
  const id = await novoPedido();
  const r = await status(DONO_UID, id, "entregue"); // novo > entregue pula etapas
  assert.equal(r.codigo, 409);
  assert.equal(pedidoDoc(id).status, "novo");
  assert.equal(resumo().entregues, undefined);
  await ate(id, "cancelado");
  assert.equal((await status(DONO_UID, id, "preparando")).codigo, 409); // cancelado é final
});

test("cancelar com motivo: conta cancelamento, não conta faturamento, cliente vê o motivo", async () => {
  const id = await novoPedido();
  const r = await status(DONO_UID, id, "cancelado", "Sem ingrediente");
  assert.equal(r.codigo, 200);
  assert.equal(pedidoDoc(id).motivoCancelamento, "Sem ingrediente");
  assert.equal(acompDoc(id).motivoCancelamento, "Sem ingrediente");
  assert.equal(acompDoc(id).status, "cancelado");
  const s = resumo();
  assert.equal(s.cancelados, 1);
  assert.equal(s.canceladosCentavos, 4100);
  assert.equal(s.faturamentoCentavos, undefined);
});

test("motivo muito longo é recusado (400)", async () => {
  const id = await novoPedido();
  const r = await status(DONO_UID, id, "cancelado", "x".repeat(121));
  assert.equal(r.codigo, 400);
  assert.equal(pedidoDoc(id).status, "novo");
});

test("sem login, sessão inválida, conta que não é do restaurante: negados", async () => {
  const id = await novoPedido();
  assert.equal((await status(undefined, id, "preparando")).codigo, 401);
  assert.equal((await status("invalido", id, "preparando")).codigo, 401);
  assert.equal((await status("outroUsuario", id, "preparando")).codigo, 403);
  assert.equal((await status("desconhecido", id, "preparando")).codigo, 403);
  assert.equal(pedidoDoc(id).status, "novo");
});

test("restaurante desativado: o dono ainda atende os pedidos que já existem", async () => {
  const id = await novoPedido();
  banco.gravar(R, { nome: "Lanchonete Teste", ativo: false, aberto: true, horarioAbertura: "00:00", horarioFechamento: "00:00", taxaEntregaCentavos: 500 });
  assert.equal((await status(DONO_UID, id, "preparando")).codigo, 200);
  assert.equal((await status("outroUsuario", id, "entregue")).codigo, 403);
});

test("limite por conta: só 2 pedidos novos ao mesmo tempo; outras contas não são afetadas", async () => {
  const pedir = (n, conta) => chamar(criarPedido, { corpo: corpoPedido(chaveDe(n)), ip: `10.9.0.${n}`, token: conta });
  assert.equal((await pedir(11, "abusador")).codigo, 201);
  assert.equal((await pedir(12, "abusador")).codigo, 201);
  const barrado = await pedir(13, "abusador");
  assert.equal(barrado.codigo, 429);
  assert.equal(barrado.corpo.codigo, "muitos_pendentes");
  assert.equal((await pedir(14, "cliente-normal")).codigo, 201); // o resto do movimento continua
  // Quando o restaurante responde, a conta volta a poder pedir
  const primeiro = banco.caminhos().find((c) => c.startsWith(`${R}/pedidos/`));
  await status(DONO_UID, primeiro.split("/").pop(), "preparando");
  assert.equal((await pedir(15, "abusador")).codigo, 201);
});

// ---------- Primeiro acesso (/api/instalar) ----------
const dadosRestaurante = (extra = {}) => ({ nome: "Pizzaria da Ana", taxaEntregaCentavos: 700, horarioAbertura: "18:00", horarioFechamento: "23:30", ...extra });

test("primeiro acesso: cria o restaurante, grava o dono e só funciona uma vez", async () => {
  banco.limparTudo();
  assert.equal((await chamar(instalar, { corpo: dadosRestaurante() })).codigo, 401); // sem login
  assert.equal((await chamar(instalar, { token: "senhaAna", corpo: dadosRestaurante() })).codigo, 403); // só com o Google
  assert.equal((await chamar(instalar, { token: "ana", corpo: dadosRestaurante({ nome: "x" }) })).codigo, 400);
  assert.equal((await chamar(instalar, { token: "ana", corpo: dadosRestaurante({ taxaEntregaCentavos: -1 }) })).codigo, 400);
  assert.equal((await chamar(instalar, { token: "ana", corpo: dadosRestaurante({ horarioAbertura: "25:00" }) })).codigo, 400);

  const r = await chamar(instalar, { token: "ana", corpo: dadosRestaurante() });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.regrasPublicadas, true);
  assert.equal(banco.ler("config/gestor").uid, "ana");
  const rest = banco.ler(`restaurantes/${r.corpo.restauranteId}`);
  assert.equal(rest.nome, "Pizzaria da Ana");
  assert.equal(rest.ativo, true);
  assert.equal(rest.aberto, false); // começa fechado até o dono abrir

  const outra = await chamar(instalar, { token: "intruso", corpo: dadosRestaurante({ nome: "Invasor" }) });
  assert.equal(outra.codigo, 409);
  assert.equal(banco.ler("config/gestor").uid, "ana");
  assert.equal(banco.caminhos().filter((c) => /^restaurantes\/[^/]+$/.test(c)).length, 1);
});

test("depois do primeiro acesso, só a dona muda o status dos pedidos", async () => {
  banco.limparTudo();
  const inst = await chamar(instalar, { token: "ana", corpo: dadosRestaurante() });
  const rid = inst.corpo.restauranteId;
  const falta = await chamar(atualizarStatus, { token: "intruso", corpo: { restauranteId: rid, pedidoId: "a".repeat(24), status: "preparando" } });
  assert.equal(falta.codigo, 403);
  const dona = await chamar(atualizarStatus, { token: "ana", corpo: { restauranteId: rid, pedidoId: "a".repeat(24), status: "preparando" } });
  assert.equal(dona.codigo, 404); // passou da checagem de permissão (o pedido é que não existe)
});

test("status inexistente, pedido inexistente e método errado", async () => {
  const id = await novoPedido();
  assert.equal((await status(DONO_UID, id, "voando")).codigo, 400);
  assert.equal((await status(DONO_UID, "z".repeat(32), "preparando")).codigo, 404);
  assert.equal((await chamar(atualizarStatus, { metodo: "GET" })).codigo, 405);
});

test("cliente cancela pedido novo: cancela na hora e conta no resumo", async () => {
  const id = await novoPedido();
  const r = await chamar(cancelarPedido, { corpo: { restauranteId: "r1", pedidoId: id } });
  assert.equal(r.codigo, 200);
  assert.equal(r.corpo.resultado, "cancelado");
  assert.equal(pedidoDoc(id).canceladoPor, "cliente");
  assert.equal(resumo().cancelados, 1);
});

test("cliente pede cancelamento de pedido em preparo: só registra o pedido, não conta cancelamento", async () => {
  const id = await novoPedido();
  await ate(id, "preparando");
  const r = await chamar(cancelarPedido, { corpo: { restauranteId: "r1", pedidoId: id } });
  assert.equal(r.corpo.resultado, "solicitado");
  assert.equal(pedidoDoc(id).cancelamentoSolicitado, true);
  assert.equal(pedidoDoc(id).status, "preparando");
  assert.equal(resumo().cancelados, undefined);
  // o restaurante então aceita o cancelamento
  await ate(id, "cancelado");
  assert.equal(resumo().cancelados, 1);
});

test("pedido antigo (sem resumoContado) muda de status sem criar nem mexer no resumo", async () => {
  banco.gravar(`${R}/pedidos/${"b".repeat(24)}`, {
    numero: 7, status: "preparando", totalCentavos: 2000, subtotalCentavos: 1500, taxaEntregaCentavos: 500,
    itens: [], pagamento: { forma: "dinheiro" }
  }); // sem acompanhamento e sem resumoContado
  const r = await status(DONO_UID, "b".repeat(24), "saiu_para_entrega");
  assert.equal(r.codigo, 200);
  assert.equal((await status(DONO_UID, "b".repeat(24), "entregue")).codigo, 200);
  assert.equal(banco.ler(`${R}/pedidos/${"b".repeat(24)}`).status, "entregue");
  assert.equal(banco.ler(`${R}/acompanhamento/${"b".repeat(24)}`), undefined);
  assert.equal(banco.caminhos().some((c) => c.includes("/resumos/")), false);
});

test("vários pedidos no mesmo dia acumulam no mesmo resumo", async () => {
  const a = await novoPedido(1);
  const b = await novoPedido(2);
  await ate(a, "preparando", "saiu_para_entrega", "entregue");
  await ate(b, "preparando", "saiu_para_entrega", "entregue");
  const r = resumo();
  assert.equal(r.pedidos, 2);
  assert.equal(r.entregues, 2);
  assert.equal(r.faturamentoCentavos, 8200);
  assert.equal(r.produtos.p1.quantidade, 4);
});

// ---------- Etapa 5: custo congelado no pedido ----------
const receita = (produtoId, custoMicro) => banco.gravar(`${R}/receitas/${produtoId}`, { itens: [], custoExtraMicro: 0, custoMicro });

test("o pedido grava o custo de cada item no momento da venda, e o cliente não vê custo nenhum", async () => {
  receita("p1", 4500000); // X-Salada custa R$ 4,50
  receita("p2", 1200000); // Suco custa R$ 1,20
  const id = await novoPedido();
  const p = pedidoDoc(id);
  assert.equal(p.custoCompleto, true);
  assert.equal(p.custoTotalMicro, 2 * 4500000 + 1200000);
  assert.deepEqual(p.itens.map((i) => i.custoUnitarioMicro), [4500000, 1200000]);
  const publico = JSON.stringify(acompDoc(id));
  assert.ok(!/custo/i.test(publico), "o acompanhamento público não pode ter custo");
});

test("subir o preço do ingrediente NÃO muda o lucro dos pedidos antigos (teste do queijo)", async () => {
  receita("p1", 4500000);
  receita("p2", 1200000);
  const antigo = await novoPedido(1);
  receita("p1", 9000000); // o queijo subiu: o X-Salada passou a custar R$ 9,00
  const novo = await novoPedido(2);
  assert.equal(pedidoDoc(antigo).custoTotalMicro, 2 * 4500000 + 1200000); // continua o custo da época
  assert.equal(pedidoDoc(novo).custoTotalMicro, 2 * 9000000 + 1200000);
  await ate(antigo, "preparando", "saiu_para_entrega", "entregue");
  await ate(novo, "preparando", "saiu_para_entrega", "entregue");
  const r = resumo();
  assert.equal(r.custoMicro, (2 * 4500000 + 1200000) + (2 * 9000000 + 1200000));
  assert.equal(r.pedidosComCusto, 2);
});

test("produto sem receita: pedido fica com custo incompleto e fora da margem", async () => {
  receita("p1", 4500000); // p2 (Suco) sem receita
  const id = await novoPedido();
  const p = pedidoDoc(id);
  assert.equal(p.custoCompleto, false);
  assert.equal(p.custoTotalMicro, null);
  assert.equal(p.itens[1].custoUnitarioMicro, null);
  await ate(id, "preparando", "saiu_para_entrega", "entregue");
  assert.equal(resumo().entregues, 1);
  assert.equal(resumo().pedidosComCusto, undefined);
  assert.equal(resumo().custoMicro, undefined);
});

test("receita com custo inválido (texto, negativo, quebrado) é ignorada em vez de quebrar o pedido", async () => {
  banco.gravar(`${R}/receitas/p1`, { custoMicro: "caro" });
  banco.gravar(`${R}/receitas/p2`, { custoMicro: -5 });
  const id = await novoPedido();
  assert.equal(pedidoDoc(id).custoCompleto, false);
  assert.equal(pedidoDoc(id).itens[0].custoUnitarioMicro, null);
});

// ---------- Cupons (Etapa 6) ----------
const CUPOM = (extra = {}) => ({ codigo: "PROMO10", tipo: "percentual", valor: 10, minimoCentavos: 0, validadeAte: null, limiteUsos: null, usos: 0, ativo: true, ...extra });
const semearCupom = (extra) => banco.gravar(`${R}/cupons/PROMO10`, CUPOM(extra));
const usos = () => banco.ler(`${R}/cupons/PROMO10`).usos;
const pedidosGravados = () => banco.caminhos().filter((c) => c.startsWith(`${R}/pedidos/`)).length;
// Subtotal 3600 (2 x 1500 + 600) + entrega 500. Com 10%: 3600 - 360 + 500 = 3740.
const comCupom = (n, extra = {}, total = 3740) => chamar(criarPedido, {
  corpo: corpoPedido(chaveDe(n), { cupom: "promo10", totalEsperadoCentavos: total, ...extra }), ip: `10.0.1.${n}`, token: `cli${n}`
});

test("cupom percentual: servidor calcula o desconto, grava no pedido e soma 1 uso", async () => {
  semearCupom();
  const r = await comCupom(1);
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.totalCentavos, 3740);
  const p = pedidoDoc(r.corpo.pedidoId);
  assert.equal(p.descontoCentavos, 360);
  assert.equal(p.taxaEntregaCentavos, 500);
  assert.deepEqual(p.cupom, { codigo: "PROMO10", tipo: "percentual", valor: 10 });
  assert.equal(acompDoc(r.corpo.pedidoId).cupomCodigo, "PROMO10");
  assert.equal(acompDoc(r.corpo.pedidoId).descontoCentavos, 360);
  assert.equal(usos(), 1);
});

test("desconto adulterado no navegador é recusado: o total esperado precisa bater com o do servidor", async () => {
  semearCupom();
  const r = await comCupom(1, {}, 100); // cliente "calculou" um total qualquer
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, "preco_mudou");
  assert.equal(r.corpo.totalCentavos, 3740);
  assert.equal(usos(), 0);
  assert.equal(pedidosGravados(), 0);
});

test("pedido sem cupom continua igual: sem desconto e sem tocar em cupom algum", async () => {
  semearCupom();
  const id = await novoPedido();
  assert.equal(pedidoDoc(id).descontoCentavos, 0);
  assert.equal(pedidoDoc(id).cupom, null);
  assert.equal(usos(), 0);
});

test("limite de usos: depois do último uso o cupom é recusado e nenhum pedido novo é gravado", async () => {
  semearCupom({ limiteUsos: 1 });
  assert.equal((await comCupom(1)).codigo, 201);
  const segundo = await comCupom(2);
  assert.equal(segundo.codigo, 409);
  assert.equal(segundo.corpo.codigo, "cupom_invalido");
  assert.match(segundo.corpo.erro, /limite/);
  assert.equal(usos(), 1);
  assert.equal(pedidosGravados(), 1);
});

test("cancelar pelo restaurante devolve o uso do cupom, e o cupom volta a valer", async () => {
  semearCupom({ limiteUsos: 1 });
  const a = await comCupom(1);
  assert.equal(usos(), 1);
  assert.equal((await status(DONO_UID, a.corpo.pedidoId, "cancelado", "Sem ingrediente")).codigo, 200);
  assert.equal(usos(), 0);
  assert.equal((await comCupom(2)).codigo, 201); // o uso devolvido está livre de novo
  assert.equal(usos(), 1);
});

test("cancelar pelo cliente devolve o uso do cupom", async () => {
  semearCupom({ limiteUsos: 5 });
  const a = await comCupom(1);
  assert.equal(usos(), 1);
  const c = await chamar(cancelarPedido, { corpo: { restauranteId: "r1", pedidoId: a.corpo.pedidoId } });
  assert.equal(c.corpo.resultado, "cancelado");
  assert.equal(usos(), 0);
});

test("cancelar duas vezes não devolve o uso duas vezes", async () => {
  semearCupom({ limiteUsos: 5 });
  const a = await comCupom(1);
  await comCupom(2);
  assert.equal(usos(), 2);
  await status(DONO_UID, a.corpo.pedidoId, "cancelado");
  const de_novo = await status(DONO_UID, a.corpo.pedidoId, "cancelado");
  assert.equal(de_novo.corpo.jaEstava, true);
  assert.equal(usos(), 1);
});

test("cupom vencido, abaixo do mínimo, inexistente e desativado são recusados", async () => {
  semearCupom({ validadeAte: new Ts(Date.now() - 60000) });
  let r = await comCupom(1);
  assert.equal(r.codigo, 409);
  assert.match(r.corpo.erro, /vencido/);

  semearCupom({ minimoCentavos: 5000 });
  r = await comCupom(2);
  assert.equal(r.codigo, 409);
  assert.match(r.corpo.erro, /a partir de R\$ 50,00/);

  semearCupom({ ativo: false });
  r = await comCupom(3);
  assert.equal(r.corpo.erro, "Cupom inválido.");

  banco.limpar(); semear();
  r = await comCupom(4);
  assert.equal(r.corpo.erro, "Cupom inválido.");
  assert.equal(pedidosGravados(), 0);
});

test("cupom fixo maior que os produtos zera os produtos, mas a entrega continua cobrada", async () => {
  semearCupom({ tipo: "fixo", valor: 9000 });
  const r = await comCupom(1, {}, 500);
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(pedidoDoc(r.corpo.pedidoId).descontoCentavos, 3600);
});

test("frete grátis: taxa cobrada vira 0, a original fica registrada e o resumo mostra o frete perdoado", async () => {
  semearCupom({ tipo: "frete_gratis", valor: 0 });
  const r = await comCupom(1, {}, 3600);
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const p = pedidoDoc(r.corpo.pedidoId);
  assert.equal(p.taxaEntregaCentavos, 0);
  assert.equal(p.taxaOriginalCentavos, 500);
  await ate(r.corpo.pedidoId, "preparando", "saiu_para_entrega", "entregue");
  assert.equal(resumo().descontoEntregaCentavos, 500);
  assert.equal(resumo().faturamentoCentavos, 3600);
});

test("resumo diário registra desconto e uso do cupom só quando entrega; cancelado não conta como cupom usado", async () => {
  semearCupom();
  const entregue = await comCupom(1);
  const cancelado = await comCupom(2);
  await ate(entregue.corpo.pedidoId, "preparando", "saiu_para_entrega", "entregue");
  await status(DONO_UID, cancelado.corpo.pedidoId, "cancelado");
  const r = resumo();
  assert.equal(r.entregues, 1);
  assert.equal(r.cancelados, 1);
  assert.equal(r.descontoCentavos, 360);
  assert.equal(r.produtosCentavos, 3240); // 3600 - 360
  assert.equal(r.faturamentoCentavos, 3740);
  assert.deepEqual(r.cupons, { PROMO10: 1 });
  assert.equal(usos(), 1); // o cancelado devolveu o uso
});

test("validar-cupom: devolve o desconto e o total calculados no servidor, sem gastar um uso", async () => {
  semearCupom({ limiteUsos: 1 });
  const itens = [{ produtoId: "p1", quantidade: 2 }, { produtoId: "p2", quantidade: 1 }];
  const r = await chamar(validarCupom, { corpo: { restauranteId: "r1", codigo: "promo10", itens } });
  assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.codigo, "PROMO10");
  assert.equal(r.corpo.subtotalCentavos, 3600);
  assert.equal(r.corpo.descontoCentavos, 360);
  assert.equal(r.corpo.taxaCentavos, 500);
  assert.equal(r.corpo.totalCentavos, 3740);
  assert.equal(usos(), 0); // conferir não consome o cupom
});

test("validar-cupom: código inexistente, item indisponível e método errado", async () => {
  semearCupom();
  const itens = [{ produtoId: "p1", quantidade: 1 }];
  let r = await chamar(validarCupom, { corpo: { restauranteId: "r1", codigo: "naoexiste", itens } });
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, "cupom_invalido");

  banco.gravar(`${R}/produtos/p2`, { nome: "Suco", precoCentavos: 600, ativo: true, disponivel: false, categoriaId: "cat1" });
  r = await chamar(validarCupom, { corpo: { restauranteId: "r1", codigo: "promo10", itens: [{ produtoId: "p2", quantidade: 1 }] } });
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, "produto_indisponivel");

  r = await chamar(validarCupom, { metodo: "GET" });
  assert.equal(r.codigo, 405);
});

test("validar-cupom: depois de 20 tentativas em 10 minutos o mesmo IP é bloqueado (impede adivinhar códigos)", async () => {
  semearCupom();
  const corpo = { restauranteId: "r1", codigo: "chute", itens: [{ produtoId: "p1", quantidade: 1 }] };
  for (let i = 0; i < 20; i++) {
    const r = await chamar(validarCupom, { corpo, ip: "9.9.9.9" });
    assert.equal(r.codigo, 409, `tentativa ${i + 1}`);
  }
  const r = await chamar(validarCupom, { corpo, ip: "9.9.9.9" });
  assert.equal(r.codigo, 429);
  const outro = await chamar(validarCupom, { corpo, ip: "8.8.8.8" }); // outro IP não é afetado
  assert.equal(outro.codigo, 409);
});

test("validar-cupom: conferir um cupom que vale não gasta o limite de chutes (mexer na quantidade do carrinho)", async () => {
  semearCupom();
  const corpo = { restauranteId: "r1", codigo: "promo10", itens: [{ produtoId: "p1", quantidade: 1 }] };
  for (let i = 0; i < 30; i++) {
    const r = await chamar(validarCupom, { corpo, ip: "7.7.7.7" });
    assert.equal(r.codigo, 200, `conferência ${i + 1}: ${JSON.stringify(r.corpo)}`);
  }
  // os chutes errados continuam contando: 20 passam, o 21º é barrado
  const chute = { ...corpo, codigo: "chute" };
  for (let i = 0; i < 20; i++) assert.equal((await chamar(validarCupom, { corpo: chute, ip: "7.7.7.7" })).codigo, 409);
  assert.equal((await chamar(validarCupom, { corpo: chute, ip: "7.7.7.7" })).codigo, 429);
});

// ---------- Login Google obrigatório, dados de análise e "Meus pedidos" ----------
const pedirComo = (token, n, extra = {}) =>
  chamar(criarPedido, { corpo: corpoPedido(chaveDe(n), extra), ip: `10.9.${n}.1`, token });
const pedidosCriados = () => banco.caminhos().filter((c) => c.startsWith(`${R}/pedidos/`)).length;

test("criar pedido exige login Google: sem token, sessão expirada, e-mail/senha e e-mail não verificado são recusados", async () => {
  const sem = await chamar(criarPedido, { corpo: corpoPedido(chaveDe(1)), ip: "10.9.0.1" });
  assert.equal(sem.codigo, 401);
  assert.equal(sem.corpo.codigo, "login_necessario");
  assert.equal((await pedirComo("invalido", 1)).codigo, 401);   // sessão expirada
  const senha = await pedirComo("senha-dono", 1);               // conta do painel (e-mail/senha), não é Google
  assert.equal(senha.codigo, 403);
  assert.equal(senha.corpo.codigo, "login_necessario");
  assert.equal((await pedirComo("naover-ana", 1)).codigo, 403); // e-mail do Google não verificado
  assert.equal(pedidosCriados(), 0);
  assert.equal(resumo(), undefined);
});

test("pedido guarda só o UID do cliente, cria o índice 'Meus pedidos' e o acompanhamento público não tem o UID", async () => {
  const r = await pedirComo("cliAna", 1);
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const id = r.corpo.pedidoId;
  assert.equal(pedidoDoc(id).clienteUid, "cliAna");
  assert.equal(pedidoDoc(id).cliente.email, undefined); // e-mail do Google não é guardado
  assert.equal(acompDoc(id).clienteUid, undefined);
  const indice = banco.ler(`clientes/cliAna/pedidos/${id}`);
  assert.deepEqual({ ...indice, criadoEm: undefined }, {
    restauranteId: "r1", restauranteNome: "Lanchonete Teste", numero: 1, tipo: "entrega", totalCentavos: 4100, criadoEm: undefined
  });
  assert.equal(indice.entrega, undefined); // sem endereço nem telefone no índice
  assert.equal(banco.ler(`clientes/outraPessoa/pedidos/${id}`), undefined);
});

test("análise: com consentimento grava bairro, faixa etária e origem; no 'entregue' entra no resumo (e combinações)", async () => {
  const analise = { consentimento: true, bairro: "  São José ", faixaEtaria: "25a34", comoConheceu: "instagram" };
  const r = await pedirComo("cli1", 1, { analise });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const id = r.corpo.pedidoId;
  assert.deepEqual(pedidoDoc(id).analise, { bairro: "São José", bairroChave: "sao_jose", faixaEtaria: "25a34", comoConheceu: "instagram" });
  assert.equal(pedidoDoc(id).consentimentoAnalise, true);
  assert.equal(resumo().pedidosComAnalise, undefined); // só conta quando o pedido é entregue
  assert.equal(Object.values(resumo().porDiaSemana).reduce((a, b) => a + b, 0), 1);

  await ate(id, "preparando", "saiu_para_entrega", "entregue");
  const s = resumo();
  assert.equal(s.pedidosComAnalise, 1);
  assert.deepEqual(s.bairros, { sao_jose: { nome: "São José", qtd: 1 } });
  assert.deepEqual(s.faixasEtarias, { "25a34": 1 });
  assert.deepEqual(s.comoConheceu, { instagram: 1 });
  assert.deepEqual(s.combos, { p1_p2: { nomes: "X-Salada + Suco", qtd: 1 } });
});

test("análise: sem marcar o consentimento, nada é gravado mesmo que o navegador mande os campos", async () => {
  const r = await pedirComo("cli1", 1, { analise: { consentimento: false, bairro: "Centro", faixaEtaria: "25a34", comoConheceu: "google" } });
  assert.equal(r.codigo, 201);
  assert.equal(pedidoDoc(r.corpo.pedidoId).analise, null);
  assert.equal(pedidoDoc(r.corpo.pedidoId).consentimentoAnalise, false);
  await ate(r.corpo.pedidoId, "preparando", "saiu_para_entrega", "entregue");
  assert.equal(resumo().pedidosComAnalise, undefined);
  assert.equal(resumo().bairros, undefined);
});

test("análise: faixa etária de menor de idade e origem inventada são descartadas; bairro enorme é recusado", async () => {
  const r = await pedirComo("cli1", 1, { analise: { consentimento: true, faixaEtaria: "ate17", comoConheceu: "hack", bairro: "Centro" } });
  assert.equal(r.codigo, 201);
  assert.deepEqual(pedidoDoc(r.corpo.pedidoId).analise, { bairro: "Centro", bairroChave: "centro" });
  const enorme = await pedirComo("cli2", 2, { analise: { consentimento: true, bairro: "x".repeat(41) } });
  assert.equal(enorme.codigo, 400);
});

test("reenvio com a MESMA chave e dados DIFERENTES é recusado (409) em vez de devolver o pedido antigo", async () => {
  const a = await pedirComo("cli1", 1);
  assert.equal(a.codigo, 201);
  const b = await pedirComo("cli1", 1, { entrega: { endereco: "Rua B, 99", referencia: "" } });
  assert.equal(b.codigo, 409);
  assert.equal(b.corpo.codigo, "reenvio_diferente");
  assert.equal(pedidoDoc(a.corpo.pedidoId).entrega.endereco, "Rua A, 10"); // o pedido original continua como estava
  assert.equal(pedidosCriados(), 1);
  const igual = await pedirComo("cli1", 1); // o reenvio idêntico continua devolvendo o mesmo pedido
  assert.equal(igual.codigo, 200);
  assert.equal(igual.corpo.duplicado, true);
});

test("outra conta usando a chave de um pedido existente não recebe o pedido dos outros", async () => {
  const a = await pedirComo("cliAna", 1);
  assert.equal(a.codigo, 201);
  const b = await pedirComo("cliBia", 1);
  assert.equal(b.codigo, 409);
  assert.equal(b.corpo.pedidoId, undefined);
  assert.equal(banco.ler(`clientes/cliBia/pedidos/${a.corpo.pedidoId}`), undefined);
});

test("limite por conta: a mesma conta Google não faz mais de 5 pedidos em 10 minutos, mesmo trocando IP e telefone", async () => {
  let codigos = [];
  for (let n = 1; n <= 7; n++) {
    const r = await chamar(criarPedido, {
      corpo: corpoPedido(chaveDe(n), { cliente: { nome: "Ana Silva", telefone: `(49) 9999-000${n}` } }),
      ip: `10.8.${n}.1`, token: "cliSpam"
    });
    codigos.push(r.codigo);
    // O restaurante responde cada pedido: assim só o limite de 5 por 10 minutos entra em jogo (e não o de 2 abertos)
    if (r.codigo === 201) await status(DONO_UID, r.corpo.pedidoId, "preparando");
  }
  assert.deepEqual(codigos, [201, 201, 201, 201, 201, 429, 429]);
  const outra = await chamar(criarPedido, { corpo: corpoPedido(chaveDe(20)), ip: "10.8.20.1", token: "cliOutra" });
  assert.equal(outra.codigo, 201); // outra conta não é afetada
});

// ---------- Retirada no balcão ----------
// Subtotal 3600 (2 x 1500 + 600). Entrega: +500 = 4100. Retirada: 3600, sem taxa e sem endereço do cliente.
const ENDERECO_RESTAURANTE = "Rua do Comércio, 123, Centro";
const ligarRetirada = (extra = {}) => banco.gravar(R, {
  nome: "Lanchonete Teste", ativo: true, aberto: true, horarioAbertura: "00:00", horarioFechamento: "00:00",
  taxaEntregaCentavos: 500, aceitaRetirada: true, endereco: ENDERECO_RESTAURANTE, ...extra
});
const pedirRetirada = (n, extra = {}, token = `cli${n}`) => chamar(criarPedido, {
  corpo: corpoPedido(chaveDe(n), { tipo: "retirada", totalEsperadoCentavos: 3600, ...extra }),
  ip: `10.7.0.${n}`, token
});

test("retirada: taxa zero, total sem taxa, tipo gravado nos três documentos e endereço do cliente NÃO gravado", async () => {
  ligarRetirada();
  // O navegador manda endereço mesmo assim (página antiga em cache): o servidor ignora e não grava
  const r = await pedirRetirada(1, { entrega: { endereco: "Rua Secreta do Cliente, 999", referencia: "portão azul" } });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.totalCentavos, 3600);
  const p = pedidoDoc(r.corpo.pedidoId);
  assert.equal(p.tipo, "retirada");
  assert.equal(p.taxaEntregaCentavos, 0);
  assert.equal(p.taxaOriginalCentavos, 0); // não finge frete grátis no resumo nem no painel
  assert.deepEqual(p.entrega, { endereco: "", referencia: "" });
  assert.equal(p.enderecoRetirada, ENDERECO_RESTAURANTE);
  const acomp = acompDoc(r.corpo.pedidoId);
  assert.equal(acomp.tipo, "retirada");
  assert.equal(acomp.enderecoRetirada, ENDERECO_RESTAURANTE); // endereço do restaurante: público, é onde busca
  assert.ok(!JSON.stringify(acomp).includes("Rua Secreta"), "endereço do cliente não pode vazar");
  assert.equal(banco.ler(`clientes/cli1/pedidos/${r.corpo.pedidoId}`).tipo, "retirada");
  // Conta no resumo igual a uma entrega, mas sem taxa e sem "frete perdoado"
  await ate(r.corpo.pedidoId, "preparando", "saiu_para_entrega", "entregue");
  const s = resumo();
  assert.equal(s.entregues, 1);
  assert.equal(s.faturamentoCentavos, 3600);
  assert.equal(s.taxaEntregaCentavos, 0);
  assert.equal(s.descontoEntregaCentavos, 0); // nenhum frete foi perdoado: retirada não tem taxa
});

test("retirada sem endereço do cliente no corpo é aceita; entrega sem endereço continua recusada", async () => {
  ligarRetirada();
  const semEndereco = corpoPedido(chaveDe(1), { tipo: "retirada", totalEsperadoCentavos: 3600 });
  delete semEndereco.entrega;
  const r = await chamar(criarPedido, { corpo: semEndereco, ip: "10.7.1.1", token: "cli1" });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));

  const entregaSemEndereco = corpoPedido(chaveDe(2), { entrega: { endereco: "", referencia: "" } });
  const recusada = await chamar(criarPedido, { corpo: entregaSemEndereco, ip: "10.7.1.2", token: "cli2" });
  assert.equal(recusada.codigo, 400);
  assert.equal(pedidosCriados(), 1);
});

test("retirada desligada (campo ausente ou false): 409 retirada_indisponivel e nada é gravado", async () => {
  // semear() não grava aceitaRetirada: ausente = desligado
  let r = await pedirRetirada(1);
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, "retirada_indisponivel");
  ligarRetirada({ aceitaRetirada: false });
  r = await pedirRetirada(2);
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, "retirada_indisponivel");
  assert.equal(pedidosCriados(), 0);
  assert.equal(resumo(), undefined);
});

test("retirada ligada mas sem endereço do restaurante: 409 (o cliente não saberia onde buscar)", async () => {
  ligarRetirada({ endereco: "" });
  const r = await pedirRetirada(1);
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, "retirada_indisponivel");
  assert.equal(pedidosCriados(), 0);
});

test("tipo inválido é recusado (400); sem tipo no corpo grava entrega (compatibilidade)", async () => {
  ligarRetirada();
  const invalido = await pedirRetirada(1, { tipo: "balcao" });
  assert.equal(invalido.codigo, 400);
  assert.equal(pedidosCriados(), 0);
  const id = await novoPedido(2); // corpoPedido não manda tipo
  assert.equal(pedidoDoc(id).tipo, "entrega");
  assert.equal(acompDoc(id).tipo, "entrega");
  assert.equal(acompDoc(id).enderecoRetirada, undefined);
  assert.equal(pedidoDoc(id).taxaEntregaCentavos, 500);
});

test("cupom de frete grátis na retirada: recusado no validar-cupom e no criar-pedido, sem gastar uso", async () => {
  ligarRetirada();
  semearCupom({ tipo: "frete_gratis", valor: 0 });
  const itens = [{ produtoId: "p1", quantidade: 2 }, { produtoId: "p2", quantidade: 1 }];
  const previa = await chamar(validarCupom, { corpo: { restauranteId: "r1", codigo: "promo10", itens, tipo: "retirada" } });
  assert.equal(previa.codigo, 409);
  assert.equal(previa.corpo.codigo, "cupom_invalido");
  assert.match(previa.corpo.erro, /frete grátis/);
  const pedido = await pedirRetirada(1, { cupom: "promo10" });
  assert.equal(pedido.codigo, 409);
  assert.equal(pedido.corpo.codigo, "cupom_invalido");
  assert.equal(pedido.corpo.erro, previa.corpo.erro); // mesma mensagem nos dois caminhos
  assert.equal(usos(), 0);
  assert.equal(pedidosCriados(), 0);
  // Na entrega o mesmo cupom continua valendo
  const entrega = await comCupom(2, {}, 3600);
  assert.equal(entrega.codigo, 201, JSON.stringify(entrega.corpo));
  assert.equal(usos(), 1);
});

test("cupom percentual na retirada funciona (desconto sobre os produtos, taxa zero)", async () => {
  ligarRetirada();
  semearCupom();
  const itens = [{ produtoId: "p1", quantidade: 2 }, { produtoId: "p2", quantidade: 1 }];
  const previa = await chamar(validarCupom, { corpo: { restauranteId: "r1", codigo: "promo10", itens, tipo: "retirada" } });
  assert.equal(previa.codigo, 200, JSON.stringify(previa.corpo));
  assert.equal(previa.corpo.descontoCentavos, 360);
  assert.equal(previa.corpo.taxaCentavos, 0);
  assert.equal(previa.corpo.totalCentavos, 3240);
  const r = await pedirRetirada(1, { cupom: "promo10", totalEsperadoCentavos: 3240 });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(pedidoDoc(r.corpo.pedidoId).descontoCentavos, 360);
  assert.equal(usos(), 1);
});

test("validar-cupom: tipo inválido (400) e retirada desligada (409) não mostram total que o pedido recusaria", async () => {
  semearCupom();
  const itens = [{ produtoId: "p1", quantidade: 1 }];
  const invalido = await chamar(validarCupom, { corpo: { restauranteId: "r1", codigo: "promo10", itens, tipo: "balcao" } });
  assert.equal(invalido.codigo, 400);
  const desligada = await chamar(validarCupom, { corpo: { restauranteId: "r1", codigo: "promo10", itens, tipo: "retirada" } });
  assert.equal(desligada.codigo, 409);
  assert.equal(desligada.corpo.codigo, "retirada_indisponivel");
  assert.equal(usos(), 0);
});

test("reenvio com a mesma chave mudando só o tipo é recusado (o tipo entra na assinatura)", async () => {
  ligarRetirada();
  const semTotal = { totalEsperadoCentavos: undefined };
  const a = await chamar(criarPedido, { corpo: corpoPedido(chaveDe(1), semTotal), ip: "10.7.2.1", token: "cli1" });
  assert.equal(a.codigo, 201, JSON.stringify(a.corpo));
  const b = await chamar(criarPedido, {
    corpo: corpoPedido(chaveDe(1), { ...semTotal, tipo: "retirada", entrega: { endereco: "", referencia: "" } }),
    ip: "10.7.2.1", token: "cli1"
  });
  assert.equal(b.codigo, 409);
  assert.equal(b.corpo.codigo, "reenvio_diferente");
  assert.equal(pedidoDoc(a.corpo.pedidoId).tipo, "entrega"); // o pedido original continua como estava
  assert.equal(pedidosCriados(), 1);
});

test("troco na retirada é conferido contra o total SEM taxa", async () => {
  ligarRetirada();
  const pouco = await pedirRetirada(1, { pagamento: { forma: "dinheiro", trocoParaCentavos: 3500 } });
  assert.equal(pouco.codigo, 400); // 35,00 < 36,00 mesmo sem taxa
  assert.match(pouco.corpo.erro, /troco/);
  const certo = await pedirRetirada(2, { pagamento: { forma: "dinheiro", trocoParaCentavos: 4000 } });
  assert.equal(certo.codigo, 201, JSON.stringify(certo.corpo));
  assert.equal(pedidoDoc(certo.corpo.pedidoId).pagamento.trocoParaCentavos, 4000);
});

test("primeiro acesso com retirada: grava endereço e chave; ligada sem endereço é recusada", async () => {
  banco.limparTudo();
  const semEndereco = await chamar(instalar, { token: "ana", corpo: dadosRestaurante({ aceitaRetirada: true }) });
  assert.equal(semEndereco.codigo, 400);
  assert.match(semEndereco.corpo.erro, /retirada/);
  assert.equal(banco.ler("config/gestor"), undefined); // nada foi criado
  const r = await chamar(instalar, { token: "ana", corpo: dadosRestaurante({ aceitaRetirada: true, endereco: ENDERECO_RESTAURANTE }) });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const rest = banco.ler(`restaurantes/${r.corpo.restauranteId}`);
  assert.equal(rest.aceitaRetirada, true);
  assert.equal(rest.endereco, ENDERECO_RESTAURANTE);
});

test("primeiro acesso sem falar de retirada: nasce desligada e sem endereço", async () => {
  banco.limparTudo();
  const r = await chamar(instalar, { token: "ana", corpo: dadosRestaurante() });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const rest = banco.ler(`restaurantes/${r.corpo.restauranteId}`);
  assert.equal(rest.aceitaRetirada, false);
  assert.equal(rest.endereco, "");
});

// ---------- Adicionais da lanchonete ----------
// X-Salada (p1) 1500 com ponto da carne (1 de 1, grátis), tirar ingrediente (grátis) e
// extras pagos (máx. 2): queijo 300, bacon 500, ovo 200. Suco (p2) 600, sem grupos.
const GRUPOS_LANCHE = [
  {
    id: "g_ponto", nome: "Ponto da carne", minimo: 1, maximo: 1,
    opcoes: [
      { id: "o_mal", nome: "Malpassada", precoCentavos: 0 },
      { id: "o_ponto", nome: "Ao ponto", precoCentavos: 0 },
      { id: "o_bem", nome: "Bem passada", precoCentavos: 0 }
    ]
  },
  {
    id: "g_tirar", nome: "Tirar ingrediente", minimo: 0, maximo: 3,
    opcoes: [
      { id: "o_semcebola", nome: "Sem cebola", precoCentavos: 0 },
      { id: "o_semalface", nome: "Sem alface", precoCentavos: 0 }
    ]
  },
  {
    id: "g_extras", nome: "Extras", minimo: 0, maximo: 2,
    opcoes: [
      { id: "o_queijo", nome: "Queijo extra", precoCentavos: 300 },
      { id: "o_bacon", nome: "Bacon", precoCentavos: 500 },
      { id: "o_ovo", nome: "Ovo", precoCentavos: 200 }
    ]
  }
];
const semearAdicionais = () => banco.gravar(`${R}/produtos/p1`, {
  nome: "X-Salada", precoCentavos: 1500, ativo: true, disponivel: true, categoriaId: "cat1", grupos: GRUPOS_LANCHE
});
const ESCOLHA = [
  { grupoId: "g_ponto", opcaoId: "o_ponto" },
  { grupoId: "g_tirar", opcaoId: "o_semcebola" },
  { grupoId: "g_extras", opcaoId: "o_bacon" }
]; // 1500 + 500 = 2000 por unidade
const pedirCom = (n, itens, total, extra = {}) => chamar(criarPedido, {
  corpo: corpoPedido(chaveDe(n), { itens, totalEsperadoCentavos: total, ...extra }),
  ip: `10.8.0.${n}`, token: `cli${n}`
});

test("adicionais: ponto + tirar + bacon precificam no servidor e a cópia fica no pedido e no acompanhamento", async () => {
  semearAdicionais();
  banco.gravar(`${R}/receitas/p1`, { itens: [], custoExtraMicro: 0, custoMicro: 6000000, custosOpcoes: { o_bacon: 1800000 } });
  banco.gravar(`${R}/receitas/p2`, { itens: [], custoExtraMicro: 0, custoMicro: 2000000 });
  // 1 x (1500+500) + 1 suco 600 + entrega 500 = 3100
  const r = await pedirCom(1, [
    { produtoId: "p1", quantidade: 1, opcoes: ESCOLHA },
    { produtoId: "p2", quantidade: 1 }
  ], 3100);
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.totalCentavos, 3100);
  const p = pedidoDoc(r.corpo.pedidoId);
  assert.equal(p.subtotalCentavos, 2600);
  const lanche = p.itens.find((i) => i.produtoId === "p1");
  assert.equal(lanche.precoBaseCentavos, 1500);
  assert.equal(lanche.precoCentavos, 2000); // unitário final da linha
  assert.equal(lanche.subtotalCentavos, 2000);
  assert.deepEqual(lanche.opcoes.map((o) => o.nome), ["Ao ponto", "Sem cebola", "Bacon"]);
  assert.equal(lanche.custoUnitarioMicro, 7800000); // base 6,00 + bacon 1,80; grátis sem custo = 0
  assert.equal(p.custoCompleto, true);
  const acomp = acompDoc(r.corpo.pedidoId);
  assert.deepEqual(acomp.itens.find((i) => i.nome === "X-Salada").opcoes.map((o) => o.nome),
    ["Ao ponto", "Sem cebola", "Bacon"]);
  assert.ok(!JSON.stringify(acomp).includes("custo"), "custo não vaza para o acompanhamento público");
});

test("adicionais: mesmo produto com opções diferentes são 2 linhas; iguais agrupam", async () => {
  semearAdicionais();
  const bemPassada = [{ grupoId: "g_ponto", opcaoId: "o_bem" }];
  // 2 x 2000 (escolha completa) + 1 x 1500 (só ponto) + entrega 500 = 6000
  const r = await pedirCom(1, [
    { produtoId: "p1", quantidade: 1, opcoes: ESCOLHA },
    { produtoId: "p1", quantidade: 1, opcoes: [...ESCOLHA].reverse() },
    { produtoId: "p1", quantidade: 1, opcoes: bemPassada }
  ], 6000);
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const p = pedidoDoc(r.corpo.pedidoId);
  assert.equal(p.itens.length, 2);
  assert.equal(p.itens[0].quantidade, 2);
  assert.equal(p.itens[0].subtotalCentavos, 4000);
  assert.equal(p.itens[1].quantidade, 1);
  // Resumo: receita do produto soma as linhas com adicionais
  await ate(r.corpo.pedidoId, "preparando", "saiu_para_entrega", "entregue");
  assert.deepEqual(resumo().produtos.p1, { nome: "X-Salada", quantidade: 3, receitaCentavos: 5500 });
});

test("adicionais: obrigatório sem escolha, acima do máximo, inexistente, repetida e em produto sem grupos são recusados", async () => {
  semearAdicionais();
  const casos = [
    [{ produtoId: "p1", quantidade: 1 }], // faltou o ponto da carne (corpo antigo, sem opcoes)
    [{ produtoId: "p1", quantidade: 1, opcoes: [] }],
    [{ produtoId: "p1", quantidade: 1, opcoes: [...ESCOLHA,
      { grupoId: "g_extras", opcaoId: "o_queijo" }, { grupoId: "g_extras", opcaoId: "o_ovo" }] }], // 3 extras, máx. 2
    [{ produtoId: "p1", quantidade: 1, opcoes: [{ grupoId: "g_ponto", opcaoId: "o_sumiu" }] }],
    [{ produtoId: "p2", quantidade: 1, opcoes: ESCOLHA }] // suco não tem grupos
  ];
  for (const [n, itens] of casos.entries()) {
    const r = await pedirCom(n + 1, itens, 999999);
    assert.equal(r.codigo, 409, JSON.stringify(r.corpo));
    assert.equal(r.corpo.codigo, "opcoes_invalidas");
  }
  const repetida = await pedirCom(9, [
    { produtoId: "p1", quantidade: 1, opcoes: [ESCOLHA[0], ESCOLHA[0]] }
  ], 999999);
  assert.equal(repetida.codigo, 400);
  assert.equal(pedidosGravados(), 0);
});

test("adicionais: cupom percentual incide sobre o subtotal já com adicionais (prévia e pedido iguais)", async () => {
  semearAdicionais();
  semearCupom();
  const itens = [{ produtoId: "p1", quantidade: 1, opcoes: ESCOLHA }]; // subtotal 2000
  const previa = await chamar(validarCupom, {
    corpo: { restauranteId: "r1", codigo: "promo10", itens }, ip: "10.8.1.1"
  });
  assert.equal(previa.codigo, 200, JSON.stringify(previa.corpo));
  assert.equal(previa.corpo.subtotalCentavos, 2000);
  assert.equal(previa.corpo.descontoCentavos, 200);
  assert.equal(previa.corpo.totalCentavos, 2300); // 2000 - 200 + entrega 500
  const r = await pedirCom(1, itens, 2300, { cupom: "promo10" });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(pedidoDoc(r.corpo.pedidoId).descontoCupomCentavos, 200);
  // Prévia com opção inválida: 409 opcoes_invalidas, sem contar como chute de cupom
  const invalida = await chamar(validarCupom, {
    corpo: { restauranteId: "r1", codigo: "promo10", itens: [{ produtoId: "p1", quantidade: 1 }] }, ip: "10.8.1.2"
  });
  assert.equal(invalida.codigo, 409);
  assert.equal(invalida.corpo.codigo, "opcoes_invalidas");
});

test("adicionais: opção paga sem custo deixa o pedido fora da margem; só grátis mantém", async () => {
  semearAdicionais();
  banco.gravar(`${R}/receitas/p1`, { itens: [], custoExtraMicro: 0, custoMicro: 6000000 }); // sem custosOpcoes
  const comBacon = await pedirCom(1, [{ produtoId: "p1", quantidade: 1, opcoes: ESCOLHA }], 2500);
  assert.equal(comBacon.codigo, 201, JSON.stringify(comBacon.corpo));
  assert.equal(pedidoDoc(comBacon.corpo.pedidoId).custoCompleto, false);
  assert.equal(pedidoDoc(comBacon.corpo.pedidoId).itens[0].custoUnitarioMicro, null);

  const soGratis = await pedirCom(2, [{
    produtoId: "p1", quantidade: 1,
    opcoes: [{ grupoId: "g_ponto", opcaoId: "o_bem" }, { grupoId: "g_tirar", opcaoId: "o_semalface" }]
  }], 2000);
  assert.equal(soGratis.codigo, 201, JSON.stringify(soGratis.corpo));
  assert.equal(pedidoDoc(soGratis.corpo.pedidoId).custoCompleto, true);
  assert.equal(pedidoDoc(soGratis.corpo.pedidoId).itens[0].custoUnitarioMicro, 6000000);
});

test("adicionais: reenvio com a mesma chave mudando só a opção é recusado (opções na assinatura)", async () => {
  semearAdicionais();
  const a = await pedirCom(1, [{ produtoId: "p1", quantidade: 1, opcoes: ESCOLHA }], 2500);
  assert.equal(a.codigo, 201, JSON.stringify(a.corpo));
  const outraEscolha = ESCOLHA.map((o) => o.opcaoId === "o_bacon" ? { grupoId: "g_extras", opcaoId: "o_ovo" } : o);
  const b = await pedirCom(1, [{ produtoId: "p1", quantidade: 1, opcoes: outraEscolha }], 2200);
  assert.equal(b.codigo, 409);
  assert.equal(b.corpo.codigo, "reenvio_diferente");
  // Reenvio idêntico continua devolvendo o mesmo pedido, sem duplicar
  const c = await pedirCom(1, [{ produtoId: "p1", quantidade: 1, opcoes: [...ESCOLHA].reverse() }], 2500);
  assert.equal(c.codigo, 200);
  assert.equal(c.corpo.duplicado, true);
  assert.equal(c.corpo.pedidoId, a.corpo.pedidoId);
});

test("adicionais: produto sem grupos e corpo antigo sem opcoes continuam iguais (regressão)", async () => {
  const id = await novoPedido(); // 2 x p1 (sem grupos) + 1 x p2, corpo sem opcoes
  const p = pedidoDoc(id);
  assert.equal(p.totalCentavos, 4100);
  assert.deepEqual(p.itens[0].opcoes, []);
  assert.equal(p.itens[0].precoBaseCentavos, 1500);
  assert.equal(p.itens[0].precoCentavos, 1500);
});

// ---------- Tempo estimado, taxa por bairro e pedido mínimo ----------
// Subtotal 3600. Bairros: Centro 300, São José 800. Taxa única (sem lista): 500.
const BAIRROS = [
  { id: "b_centro", bairro: "Centro", taxaCentavos: 300 },
  { id: "b_saojose", bairro: "São José", taxaCentavos: 800 }
];
const configurarEntrega = (extra = {}) => banco.gravar(R, {
  nome: "Lanchonete Teste", ativo: true, aberto: true, horarioAbertura: "00:00", horarioFechamento: "00:00",
  taxaEntregaCentavos: 500, aceitaRetirada: true, endereco: ENDERECO_RESTAURANTE, ...extra
});
const pedirEntrega = (n, extra = {}, token = `cli${n}`) => chamar(criarPedido, {
  corpo: corpoPedido(chaveDe(n), extra), ip: `10.9.0.${n}`, token
});

test("tempo estimado: entrega soma preparo+entrega, retirada só preparo, ausente não grava", async () => {
  configurarEntrega({ tempoPreparoMin: 30, tempoEntregaMin: 20 });
  const entrega = await pedirEntrega(1, { totalEsperadoCentavos: 4100 });
  assert.equal(entrega.codigo, 201, JSON.stringify(entrega.corpo));
  assert.equal(pedidoDoc(entrega.corpo.pedidoId).tempoEstimadoMin, 50);
  assert.equal(acompDoc(entrega.corpo.pedidoId).tempoEstimadoMin, 50);
  const retirada = await pedirRetirada(2);
  assert.equal(retirada.codigo, 201, JSON.stringify(retirada.corpo));
  assert.equal(pedidoDoc(retirada.corpo.pedidoId).tempoEstimadoMin, 30);
  // Sem tempo cadastrado: campo ausente (a tela não mostra previsão)
  configurarEntrega();
  const semTempo = await pedirEntrega(3, { totalEsperadoCentavos: 4100 });
  assert.equal(semTempo.codigo, 201, JSON.stringify(semTempo.corpo));
  assert.equal(pedidoDoc(semTempo.corpo.pedidoId).tempoEstimadoMin, undefined);
  assert.equal(acompDoc(semTempo.corpo.pedidoId).tempoEstimadoMin, undefined);
});

test("taxa por bairro: taxa do bairro escolhido, bairro gravado só no pedido completo", async () => {
  configurarEntrega({ taxasBairro: BAIRROS });
  const r = await pedirEntrega(1, {
    totalEsperadoCentavos: 3900, // 3600 + 300 do Centro (não os 500 da taxa única)
    entrega: { endereco: "Rua A, 10", referencia: "", bairroId: "b_centro", bairro: "Centro" }
  });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const p = pedidoDoc(r.corpo.pedidoId);
  assert.equal(p.taxaEntregaCentavos, 300);
  assert.equal(p.taxaOriginalCentavos, 300);
  assert.equal(p.entrega.bairro, "Centro");
  assert.equal(p.entrega.bairroId, "b_centro");
  assert.ok(!JSON.stringify(acompDoc(r.corpo.pedidoId)).includes("Centro"), "bairro do cliente não vai ao público");
});

test("taxa por bairro: frete grátis zera a taxa do bairro (validar-cupom e criar-pedido)", async () => {
  configurarEntrega({ taxasBairro: BAIRROS });
  banco.gravar(`${R}/cupons/FRETE`, { codigo: "FRETE", tipo: "frete_gratis", valor: 0, minimoCentavos: 0, validadeAte: null, limiteUsos: null, usos: 0, ativo: true });
  const itens = [{ produtoId: "p1", quantidade: 2 }, { produtoId: "p2", quantidade: 1 }];
  const previa = await chamar(validarCupom, {
    corpo: { restauranteId: "r1", codigo: "FRETE", itens, bairroId: "b_saojose" }
  });
  assert.equal(previa.codigo, 200, JSON.stringify(previa.corpo));
  assert.equal(previa.corpo.taxaCentavos, 0);
  assert.equal(previa.corpo.totalCentavos, 3600);
  const r = await pedirEntrega(1, {
    totalEsperadoCentavos: 3600, cupom: "FRETE",
    entrega: { endereco: "Rua A, 10", referencia: "", bairroId: "b_saojose" }
  });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(pedidoDoc(r.corpo.pedidoId).taxaOriginalCentavos, 800); // a taxa do bairro, perdoada pelo cupom
  assert.equal(pedidoDoc(r.corpo.pedidoId).taxaEntregaCentavos, 0);
});

test("bairro fora da área ou não escolhido: 409 com saída, nada gravado; validar-cupom avisa igual", async () => {
  configurarEntrega({ taxasBairro: BAIRROS });
  const outro = await pedirEntrega(1, {
    totalEsperadoCentavos: 4100,
    entrega: { endereco: "Rua A, 10", referencia: "", bairroId: "outro", bairro: "Interior" }
  });
  assert.equal(outro.codigo, 409);
  assert.equal(outro.corpo.codigo, "bairro_fora_da_area");
  assert.match(outro.corpo.erro, /retirar no balcão/); // saída, não só bloqueio
  const semEscolha = await pedirEntrega(2, { totalEsperadoCentavos: 4100 });
  assert.equal(semEscolha.codigo, 409);
  assert.equal(semEscolha.corpo.codigo, "bairro_fora_da_area");
  assert.equal(resumo(), undefined);
  banco.gravar(`${R}/cupons/PROMO10`, { codigo: "PROMO10", tipo: "percentual", valor: 10, minimoCentavos: 0, validadeAte: null, limiteUsos: null, usos: 0, ativo: true });
  const previa = await chamar(validarCupom, {
    corpo: { restauranteId: "r1", codigo: "PROMO10", itens: [{ produtoId: "p1", quantidade: 1 }], bairroId: "outro" }
  });
  assert.equal(previa.codigo, 409);
  assert.equal(previa.corpo.codigo, "bairro_fora_da_area");
});

test("sem lista de bairros: taxa única atual e corpo antigo sem bairro (regressão); retirada ignora bairro", async () => {
  const id = await novoPedido(); // corpo antigo, sem bairroId: 3600 + 500
  assert.equal(pedidoDoc(id).taxaEntregaCentavos, 500);
  assert.equal(pedidoDoc(id).entrega.bairro, undefined);
  configurarEntrega({ taxasBairro: BAIRROS });
  const retirada = await pedirRetirada(2, { entrega: { endereco: "", referencia: "", bairroId: "outro" } });
  assert.equal(retirada.codigo, 201, JSON.stringify(retirada.corpo));
  assert.deepEqual(pedidoDoc(retirada.corpo.pedidoId).entrega, { endereco: "", referencia: "" });
});

test("pedido mínimo: abaixo recusa entrega e retirada; sobre o subtotal com adicionais", async () => {
  configurarEntrega({ pedidoMinimoCentavos: 4000 });
  const entrega = await pedirEntrega(1, { totalEsperadoCentavos: 4100 }); // subtotal 3600 < 4000
  assert.equal(entrega.codigo, 409);
  assert.equal(entrega.corpo.codigo, "pedido_minimo");
  assert.equal(entrega.corpo.pedidoMinimoCentavos, 4000);
  const retirada = await pedirRetirada(2);
  assert.equal(retirada.codigo, 409);
  assert.equal(retirada.corpo.codigo, "pedido_minimo");
  assert.equal(resumo(), undefined);
  // Com adicional o subtotal passa do mínimo (1500 + 500 bacon + 2x600... aqui: 2x(1500+500)=4000)
  semearAdicionais();
  const comAdicional = await pedirCom(3, [{ produtoId: "p1", quantidade: 2, opcoes: ESCOLHA }], 4500);
  assert.equal(comAdicional.codigo, 201, JSON.stringify(comAdicional.corpo));
  // Cupom não derruba o mínimo: ele é sobre os produtos, antes do desconto
  banco.gravar(`${R}/cupons/PROMO10`, { codigo: "PROMO10", tipo: "percentual", valor: 10, minimoCentavos: 0, validadeAte: null, limiteUsos: null, usos: 0, ativo: true });
  const comCupom = await pedirCom(4, [{ produtoId: "p1", quantidade: 2, opcoes: ESCOLHA }], 4100, { cupom: "PROMO10" });
  assert.equal(comCupom.codigo, 201, JSON.stringify(comCupom.corpo));
});

test("reenvio com a mesma chave mudando só o bairro é recusado (bairro na assinatura)", async () => {
  configurarEntrega({ taxasBairro: BAIRROS });
  const corpo = (bairroId, total) => corpoPedido(chaveDe(1), {
    totalEsperadoCentavos: total,
    entrega: { endereco: "Rua A, 10", referencia: "", bairroId }
  });
  const a = await chamar(criarPedido, { corpo: corpo("b_centro", 3900), ip: "10.9.9.1", token: "cli1" });
  assert.equal(a.codigo, 201, JSON.stringify(a.corpo));
  const b = await chamar(criarPedido, { corpo: corpo("b_saojose", 4400), ip: "10.9.9.1", token: "cli1" });
  assert.equal(b.codigo, 409);
  assert.equal(b.corpo.codigo, "reenvio_diferente");
  const c = await chamar(criarPedido, { corpo: corpo("b_centro", 3900), ip: "10.9.9.1", token: "cli1" });
  assert.equal(c.codigo, 200);
  assert.equal(c.corpo.duplicado, true);
});
