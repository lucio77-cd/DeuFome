// Deu Fome — testes do programa de indicação (pontos) com o Firestore FALSO em memória.
// Rodar: node --test tests/indicacao.test.mjs
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { banco, chamar } = require("./_firebase-falso.cjs"); // ANTES de carregar as funções
const criarPedido = require("../api/criar-pedido.js");
const atualizarStatus = require("../api/atualizar-status.js");
const cancelarPedido = require("../api/cancelar-pedido.js");
const indicacao = require("../api/indicacao.js");
const { DONO_UID } = require("../api/_comum.js");
const { descontoDePontos, lerConfig, normalizarCodigo } = require("../api/_indicacao.js");

const R = "restaurantes/r1";
const chaveDe = (n) => String(n).padStart(24, "b");

function semear(config) {
  banco.limpar();
  banco.gravar(R, { nome: "Lanchonete Teste", ativo: true, aberto: true, horarioAbertura: "00:00", horarioFechamento: "00:00", taxaEntregaCentavos: 500 });
  banco.gravar(`${R}/categorias/cat1`, { ativo: true, nome: "Lanches" });
  banco.gravar(`${R}/produtos/p1`, { nome: "X-Salada", precoCentavos: 1500, ativo: true, disponivel: true, categoriaId: "cat1" });
  if (config !== null) {
    banco.gravar(`${R}/config/indicacao`, {
      ativa: true, pontosPorIndicacao: 500, percentualMaximo: 50, pedidoMinimoCentavos: 2000, limiteIndicacoes: 50, ...(config || {})
    });
  }
}
beforeEach(() => semear());

const consultar = (token, ip = "9.9.9.9") => chamar(indicacao, { token, ip, corpo: { restauranteId: "r1" } });
const codigoDe = async (token) => (await consultar(token)).corpo.codigo;

// 2 X-Salada = R$ 30,00 de produtos + R$ 5,00 de taxa = R$ 35,00
const pedir = (token, n, extra = {}) => chamar(criarPedido, {
  token, ip: `10.0.1.${n}`,
  corpo: {
    restauranteId: "r1", chave: chaveDe(n), itens: [{ produtoId: "p1", quantidade: 2 }],
    cliente: { nome: "Cliente Teste", telefone: "(49) 99999-99" + String(10 + n) },
    entrega: { endereco: "Rua A, 10", referencia: "" }, observacao: "", pagamento: { forma: "pix" }, ...extra
  }
});
const mudar = (id, novo) => chamar(atualizarStatus, { token: DONO_UID, corpo: { restauranteId: "r1", pedidoId: id, status: novo } });
const pontosDe = (uid) => banco.ler(`${R}/pontos/${uid}`) || {};
const entregar = async (id) => { for (const s of ["preparando", "saiu_para_entrega", "entregue"]) assert.equal((await mudar(id, s)).codigo, 200); };

test("conta pura: 1 ponto = 1 centavo, limitado pelo saldo e pelo percentual dos produtos", () => {
  const base = { subtotalCentavos: 3000, descontoCupomCentavos: 0, percentualMaximo: 50 };
  assert.equal(descontoDePontos({ ...base, saldo: 10000 }), 1500); // teto 50%
  assert.equal(descontoDePontos({ ...base, saldo: 400 }), 400);    // só o saldo
  assert.equal(descontoDePontos({ ...base, saldo: 0 }), 0);
  assert.equal(descontoDePontos({ ...base, saldo: 10000, descontoCupomCentavos: 1000 }), 1000); // 50% de 2000
  assert.equal(descontoDePontos({ ...base, saldo: -5 }), 0);
});

test("configuração: valores fora do limite voltam ao padrão e o programa nasce desligado", () => {
  assert.equal(lerConfig(null).ativa, false);
  const c = lerConfig({ ativa: true, pontosPorIndicacao: 0, percentualMaximo: 500, pedidoMinimoCentavos: -1, limiteIndicacoes: 1.5 });
  assert.deepEqual(c, { ativa: true, pontosPorIndicacao: 500, percentualMaximo: 50, pedidoMinimoCentavos: 2000, limiteIndicacoes: 50 });
  assert.equal(normalizarCodigo("abc"), null);
  assert.equal(normalizarCodigo(" 0123456789 "), "0123456789");
  assert.equal(normalizarCodigo("0123456789ZZ"), null);
});

test("/api/indicacao: exige login Google, devolve código fixo e saldo zerado", async () => {
  assert.equal((await chamar(indicacao, { corpo: { restauranteId: "r1" } })).codigo, 401);
  assert.equal((await chamar(indicacao, { token: "senha-dono", corpo: { restauranteId: "r1" } })).codigo, 403);
  const a = await consultar("ana");
  assert.equal(a.codigo, 200);
  assert.match(a.corpo.codigo, /^[A-F0-9]{10}$/);
  assert.equal(a.corpo.ativa, true);
  assert.equal(a.corpo.saldo, 0);
  assert.equal((await consultar("ana")).corpo.codigo, a.corpo.codigo); // sempre o mesmo
  assert.notEqual((await consultar("bia")).corpo.codigo, a.corpo.codigo);
  assert.equal((await chamar(indicacao, { token: "ana", corpo: { restauranteId: "../x" } })).codigo, 400);
  assert.equal((await chamar(indicacao, { token: "ana", corpo: { restauranteId: "naoexiste" } })).codigo, 404);
});

test("sem configuração o programa está desligado e a indicação é ignorada", async () => {
  semear(null);
  assert.equal((await consultar("ana")).corpo.ativa, false);
  const codigo = await codigoDe("ana");
  const r = await pedir("bia", 1, { indicacao: codigo });
  assert.equal(r.codigo, 201);
  assert.equal(banco.ler(`${R}/pedidos/${r.corpo.pedidoId}`).indicacao, null);
  assert.equal(pontosDe("ana").pendentes, undefined);
});

test("amigo indicado: fica pendente, e os pontos só entram quando o pedido é ENTREGUE", async () => {
  const codigo = await codigoDe("ana");
  const r = await pedir("bia", 1, { indicacao: codigo });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const id = r.corpo.pedidoId;
  assert.equal(banco.ler(`${R}/pedidos/${id}`).indicacao.status, "pendente");
  assert.equal(banco.ler(`${R}/pedidos/${id}`).indicacao.indicadorUid, "ana");
  assert.equal(pontosDe("ana").pendentes, 1);
  assert.equal(pontosDe("ana").saldo, undefined); // ainda sem pontos

  await entregar(id);
  assert.equal(banco.ler(`${R}/pedidos/${id}`).indicacao.status, "paga");
  const p = pontosDe("ana");
  assert.equal(p.saldo, 500);
  assert.equal(p.ganhoTotal, 500);
  assert.equal(p.pendentes, 0);
  assert.equal(p.indicacoesPagas, 1);
  const c = (await consultar("ana")).corpo;
  assert.equal(c.saldo, 500);
  assert.equal(c.indicacoesPagas, 1);
});

test("entregar de novo (duplo toque) não paga duas vezes", async () => {
  const id = (await pedir("bia", 1, { indicacao: await codigoDe("ana") })).corpo.pedidoId;
  await entregar(id);
  assert.equal((await mudar(id, "entregue")).codigo, 200); // já estava: não faz nada
  assert.equal(pontosDe("ana").saldo, 500);
});

test("pedido do amigo CANCELADO: quem indicou não ganha nada e a indicação deixa de estar pendente", async () => {
  const id = (await pedir("bia", 1, { indicacao: await codigoDe("ana") })).corpo.pedidoId;
  assert.equal((await mudar(id, "cancelado")).codigo, 200);
  assert.equal(banco.ler(`${R}/pedidos/${id}`).indicacao.status, "cancelada");
  assert.equal(pontosDe("ana").pendentes, 0);
  assert.equal(pontosDe("ana").saldo, undefined);
});

test("cliente cancelando o próprio pedido novo também zera a indicação pendente", async () => {
  const id = (await pedir("bia", 1, { indicacao: await codigoDe("ana") })).corpo.pedidoId;
  const r = await chamar(cancelarPedido, { corpo: { restauranteId: "r1", pedidoId: id } });
  assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
  assert.equal(pontosDe("ana").pendentes, 0);
});

test("regras da indicação: não vale de si mesmo, nem código inventado, nem pedido pequeno, nem segundo pedido", async () => {
  const codigoAna = await codigoDe("ana");
  // De si mesmo
  let r = await pedir("ana", 1, { indicacao: codigoAna });
  assert.equal(r.codigo, 201);
  assert.equal(banco.ler(`${R}/pedidos/${r.corpo.pedidoId}`).indicacao, null);
  // Código que não existe
  r = await pedir("bia", 2, { indicacao: "0000000000" });
  assert.equal(r.codigo, 201);
  assert.equal(banco.ler(`${R}/pedidos/${r.corpo.pedidoId}`).indicacao, null);
  // Pedido abaixo do mínimo (R$ 15,00 < R$ 20,00)
  r = await pedir("caio", 3, { indicacao: codigoAna, itens: [{ produtoId: "p1", quantidade: 1 }] });
  assert.equal(r.codigo, 201);
  assert.equal(banco.ler(`${R}/pedidos/${r.corpo.pedidoId}`).indicacao, null);
  // Quem já tem pedido não é "amigo novo"
  r = await pedir("duda", 4);
  assert.equal(r.codigo, 201);
  r = await pedir("duda", 5, { indicacao: codigoAna });
  assert.equal(r.codigo, 201);
  assert.equal(banco.ler(`${R}/pedidos/${r.corpo.pedidoId}`).indicacao, null);
  assert.equal(pontosDe("ana").pendentes, undefined);
});

test("limite de indicações pagas: passou do limite, o pedido entrega mas não paga pontos", async () => {
  semear({ limiteIndicacoes: 1 });
  const codigo = await codigoDe("ana");
  const a = (await pedir("bia", 1, { indicacao: codigo })).corpo.pedidoId;
  const b = (await pedir("caio", 2, { indicacao: codigo })).corpo.pedidoId;
  await entregar(a);
  await entregar(b);
  assert.equal(banco.ler(`${R}/pedidos/${b}`).indicacao.status, "limite");
  assert.equal(pontosDe("ana").saldo, 500);
  assert.equal(pontosDe("ana").indicacoesPagas, 1);
  assert.equal(pontosDe("ana").pendentes, 0);
});

test("usar pontos: abate até 50% dos produtos, gasta o saldo e confere o total esperado", async () => {
  banco.gravar(`${R}/pontos/bia`, { saldo: 2000, ganhoTotal: 2000, usadoTotal: 0 });
  // Produtos R$ 30,00: teto 50% = R$ 15,00 (1500 pontos). Total = 3000 - 1500 + 500 = 2000
  const errado = await pedir("bia", 1, { usarPontos: true, totalEsperadoCentavos: 3500 });
  assert.equal(errado.codigo, 409);
  assert.equal(errado.corpo.codigo, "preco_mudou");
  assert.equal(errado.corpo.totalCentavos, 2000);
  assert.equal(pontosDe("bia").saldo, 2000); // recusado: nada foi gasto

  const r = await pedir("bia", 1, { usarPontos: true, totalEsperadoCentavos: 2000 });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const p = banco.ler(`${R}/pedidos/${r.corpo.pedidoId}`);
  assert.equal(p.totalCentavos, 2000);
  assert.equal(p.descontoCentavos, 1500);
  assert.equal(p.descontoPontosCentavos, 1500);
  assert.equal(p.pontosUsados, 1500);
  assert.equal(pontosDe("bia").saldo, 500);
  assert.equal(pontosDe("bia").usadoTotal, 1500);
  const acomp = banco.ler(`${R}/acompanhamento/${r.corpo.pedidoId}`);
  assert.equal(acomp.descontoPontosCentavos, 1500);
});

test("reenvio do mesmo pedido com pontos não gasta duas vezes", async () => {
  banco.gravar(`${R}/pontos/bia`, { saldo: 2000 });
  const a = await pedir("bia", 1, { usarPontos: true, totalEsperadoCentavos: 2000 });
  const b = await pedir("bia", 1, { usarPontos: true, totalEsperadoCentavos: 2000 });
  assert.equal(a.codigo, 201);
  assert.equal(b.codigo, 200);
  assert.equal(b.corpo.duplicado, true);
  assert.equal(pontosDe("bia").saldo, 500);
});

test("pedido cancelado devolve os pontos usados", async () => {
  banco.gravar(`${R}/pontos/bia`, { saldo: 2000, usadoTotal: 0 });
  const id = (await pedir("bia", 1, { usarPontos: true })).corpo.pedidoId;
  assert.equal(pontosDe("bia").saldo, 500);
  assert.equal((await mudar(id, "cancelado")).codigo, 200);
  assert.equal(pontosDe("bia").saldo, 2000);
  assert.equal(pontosDe("bia").usadoTotal, 0);
});

test("pontos com cupom: o teto de 50% vale sobre os produtos já com o desconto do cupom", async () => {
  banco.gravar(`${R}/cupons/DEZ`, { tipo: "fixo", valor: 1000, ativo: true, usos: 0 });
  banco.gravar(`${R}/pontos/bia`, { saldo: 5000 });
  // produtos 3000 - cupom 1000 = 2000; pontos até 1000; total = 3000 - 1000 - 1000 + 500 = 1500
  const r = await pedir("bia", 1, { cupom: "DEZ", usarPontos: true, totalEsperadoCentavos: 1500 });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  const p = banco.ler(`${R}/pedidos/${r.corpo.pedidoId}`);
  assert.equal(p.descontoCupomCentavos, 1000);
  assert.equal(p.descontoPontosCentavos, 1000);
  assert.equal(p.descontoCentavos, 2000);
});

test("pedir com pontos com o programa desligado é recusado; sem saldo o desconto é zero", async () => {
  banco.gravar(`${R}/pontos/bia`, { saldo: 2000 });
  semear({ ativa: false });
  banco.gravar(`${R}/pontos/bia`, { saldo: 2000 });
  const r = await pedir("bia", 1, { usarPontos: true });
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, "pontos_indisponiveis");
  semear();
  const sem = await pedir("caio", 2, { usarPontos: true, totalEsperadoCentavos: 3500 });
  assert.equal(sem.codigo, 201);
  assert.equal(banco.ler(`${R}/pedidos/${sem.corpo.pedidoId}`).descontoPontosCentavos, 0);
});

test("ganhar e usar: indicou, o amigo recebeu, entregou, e os pontos viram desconto no próximo pedido", async () => {
  const id = (await pedir("bia", 1, { indicacao: await codigoDe("ana") })).corpo.pedidoId;
  await entregar(id);
  // Ana tem 500 pontos = R$ 5,00. Total = 3000 - 500 + 500 = 3000
  const r = await pedir("ana", 2, { usarPontos: true, totalEsperadoCentavos: 3000 });
  assert.equal(r.codigo, 201, JSON.stringify(r.corpo));
  assert.equal(pontosDe("ana").saldo, 0);
  assert.equal(pontosDe("ana").ganhoTotal, 500);
});
