// Deu Fome — testes puros de api/_entrega.js (tempo, taxa por bairro, pedido mínimo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { lerTaxasBairro, taxaDoPedido, tempoEstimadoMin, pedidoMinimoCentavos } = require("../api/_entrega.js");

const BASE = { taxaEntregaCentavos: 500 };
const COM_BAIRROS = {
  ...BASE,
  taxasBairro: [
    { id: "b_centro", bairro: "Centro", taxaCentavos: 300 },
    { id: "b_saojose", bairro: "São José", taxaCentavos: 800 }
  ]
};

test("sem lista de bairros: taxa única de sempre; retirada zero", () => {
  assert.deepEqual(taxaDoPedido(BASE, { tipoPedido: "entrega" }), { ok: true, bairro: null, taxaCentavos: 500 });
  assert.deepEqual(taxaDoPedido(COM_BAIRROS, { tipoPedido: "retirada", bairroId: "b_saojose" }),
    { ok: true, taxaCentavos: 0, bairro: null });
  assert.equal(taxaDoPedido({}, { tipoPedido: "entrega" }).taxaCentavos, 0);
});

test("taxa por bairro: por id e pelo nome sem acento/caixa", () => {
  assert.equal(taxaDoPedido(COM_BAIRROS, { tipoPedido: "entrega", bairroId: "b_centro" }).taxaCentavos, 300);
  const porNome = taxaDoPedido(COM_BAIRROS, { tipoPedido: "entrega", bairroNome: "sao  jose" });
  assert.equal(porNome.taxaCentavos, 800);
  assert.deepEqual(porNome.bairro, { id: "b_saojose", nome: "São José" });
});

test("bairro fora da lista: recusado com saída (retirada quando aceita)", () => {
  const semRetirada = taxaDoPedido(COM_BAIRROS, { tipoPedido: "entrega", bairroId: "outro" });
  assert.equal(semRetirada.ok, false);
  assert.equal(semRetirada.codigo, "bairro_fora_da_area");
  assert.match(semRetirada.motivo, /Fale com o restaurante/);
  const comRetirada = taxaDoPedido(
    { ...COM_BAIRROS, aceitaRetirada: true, endereco: "Rua X, 1" },
    { tipoPedido: "entrega" }); // nem escolheu bairro
  assert.equal(comRetirada.ok, false);
  assert.match(comRetirada.motivo, /retirar no balcão/);
});

test("lista malformada é ignorada entrada a entrada; id repetido vale o primeiro", () => {
  const lista = lerTaxasBairro({
    taxasBairro: [
      { id: "b1", bairro: "Centro", taxaCentavos: 300 },
      { id: "b1", bairro: "Outro", taxaCentavos: 999 },
      { id: "b2", bairro: "", taxaCentavos: 100 },
      { id: "b3", bairro: "Longe", taxaCentavos: -5 },
      "lixo", null
    ]
  });
  assert.deepEqual(lista, [{ id: "b1", bairro: "Centro", taxaCentavos: 300 }]);
});

test("tempo estimado: preparo + entrega; retirada só preparo; sem preparo, null", () => {
  const rest = { tempoPreparoMin: 30, tempoEntregaMin: 20 };
  assert.equal(tempoEstimadoMin(rest, "entrega"), 50);
  assert.equal(tempoEstimadoMin(rest, "retirada"), 30);
  assert.equal(tempoEstimadoMin({ tempoEntregaMin: 20 }, "entrega"), null);
  assert.equal(tempoEstimadoMin({}, "entrega"), null);
  assert.equal(tempoEstimadoMin({ tempoPreparoMin: 999 }, "entrega"), null); // fora do teto: não promete
});

test("pedido mínimo: ausente/zero/inválido = sem mínimo", () => {
  assert.equal(pedidoMinimoCentavos({ pedidoMinimoCentavos: 2500 }), 2500);
  assert.equal(pedidoMinimoCentavos({}), 0);
  assert.equal(pedidoMinimoCentavos({ pedidoMinimoCentavos: -1 }), 0);
  assert.equal(pedidoMinimoCentavos({ pedidoMinimoCentavos: 10.5 }), 0);
});
