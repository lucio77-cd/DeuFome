// Deu Fome — testes da função pura de preço com adicionais (api/_preco.js).
// Rodar: node --test tests/preco.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { gruposDoProduto, chaveLinha, agruparItens, precoDaLinha, custoDaLinha } = require("../api/_preco.js");

const LANCHE = {
  nome: "X-Salada", precoCentavos: 1500,
  grupos: [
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
  ]
};
const escolha = [
  { grupoId: "g_extras", opcaoId: "o_bacon" },
  { grupoId: "g_ponto", opcaoId: "o_ponto" },
  { grupoId: "g_tirar", opcaoId: "o_semcebola" }
];

test("preço da linha: base + opções, cópia na ordem dos grupos do produto", () => {
  const r = precoDaLinha(LANCHE, escolha);
  assert.equal(r.ok, true);
  assert.equal(r.precoBaseCentavos, 1500);
  assert.equal(r.precoUnitarioCentavos, 2000);
  assert.deepEqual(r.opcoes.map((o) => o.nome), ["Ao ponto", "Sem cebola", "Bacon"]);
  assert.deepEqual(r.opcoes[2], {
    grupoId: "g_extras", grupoNome: "Extras", opcaoId: "o_bacon", nome: "Bacon", precoCentavos: 500
  });
});

test("produto sem grupos: preço é a base e opção pedida é recusada", () => {
  const simples = { nome: "Suco", precoCentavos: 600 };
  assert.deepEqual(precoDaLinha(simples, []), {
    ok: true, precoBaseCentavos: 600, precoUnitarioCentavos: 600, opcoes: []
  });
  assert.equal(precoDaLinha(simples, escolha).ok, false);
  assert.deepEqual(gruposDoProduto(simples), []);
  assert.deepEqual(gruposDoProduto({ ...simples, grupos: [] }), []);
});

test("grupo obrigatório sem escolha, acima do máximo e opção inexistente são recusados", () => {
  assert.equal(precoDaLinha(LANCHE, []).ok, false); // faltou o ponto da carne
  assert.match(precoDaLinha(LANCHE, []).motivo, /Ponto da carne/);
  const tresExtras = [
    { grupoId: "g_ponto", opcaoId: "o_ponto" },
    { grupoId: "g_extras", opcaoId: "o_queijo" },
    { grupoId: "g_extras", opcaoId: "o_bacon" },
    { grupoId: "g_extras", opcaoId: "o_ovo" }
  ];
  assert.equal(precoDaLinha(LANCHE, tresExtras).ok, false);
  assert.equal(precoDaLinha(LANCHE, [{ grupoId: "g_ponto", opcaoId: "o_sumiu" }]).ok, false);
  assert.equal(precoDaLinha(LANCHE, [{ grupoId: "g_sumiu", opcaoId: "o_ponto" }]).ok, false);
  // opção certa no grupo errado também não vale
  assert.equal(precoDaLinha(LANCHE, [{ grupoId: "g_extras", opcaoId: "o_ponto" }]).ok, false);
});

test("grupo malformado no cadastro é recusado em vez de vender pelo preço errado", () => {
  const quebrado = (grupos) => precoDaLinha({ nome: "X", precoCentavos: 100, grupos }, []).ok;
  assert.equal(quebrado("não é lista"), false);
  assert.equal(quebrado([{ id: "g1", nome: "G", minimo: 2, maximo: 1, opcoes: [{ id: "o1", nome: "A", precoCentavos: 0 }] }]), false);
  assert.equal(quebrado([{ id: "g1", nome: "G", minimo: 0, maximo: 1, opcoes: [{ id: "o1", nome: "A", precoCentavos: -1 }] }]), false);
  assert.equal(quebrado([{ id: "g1", nome: "G", minimo: 0, maximo: 1, opcoes: [] }]), false);
  // id de opção repetido em grupos diferentes quebra o custo por opcaoId: recusado
  assert.equal(quebrado([
    { id: "g1", nome: "G1", minimo: 0, maximo: 1, opcoes: [{ id: "o1", nome: "A", precoCentavos: 0 }] },
    { id: "g2", nome: "G2", minimo: 0, maximo: 1, opcoes: [{ id: "o1", nome: "B", precoCentavos: 0 }] }
  ]), false);
});

test("agrupar: mesmo produto com opções diferentes são linhas separadas; iguais agrupam", () => {
  const r = agruparItens([
    { produtoId: "p1", quantidade: 1, opcoes: escolha },
    { produtoId: "p1", quantidade: 2, opcoes: [...escolha].reverse() }, // mesma escolha, outra ordem
    { produtoId: "p1", quantidade: 1, opcoes: [{ grupoId: "g_ponto", opcaoId: "o_bem" }] },
    { produtoId: "p2", quantidade: 1 } // corpo antigo, sem opcoes
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.linhas.length, 3);
  assert.equal(r.linhas[0].quantidade, 3);
  assert.equal(r.linhas[1].quantidade, 1);
  assert.deepEqual(r.linhas[2].opcoes, []);
  assert.notEqual(chaveLinha("p1", escolha), chaveLinha("p1", []));
  assert.equal(chaveLinha("p1", escolha), chaveLinha("p1", [...escolha].reverse()));
});

test("agrupar: opção repetida, quantidade estourada e formato errado são recusados", () => {
  assert.equal(agruparItens([{ produtoId: "p1", quantidade: 1, opcoes: [escolha[0], escolha[0]] }]).ok, false);
  assert.equal(agruparItens([{ produtoId: "p1", quantidade: 21 }]).ok, false);
  assert.equal(agruparItens([
    { produtoId: "p1", quantidade: 15, opcoes: escolha },
    { produtoId: "p1", quantidade: 10, opcoes: escolha }
  ]).ok, false); // mesma linha passa de 20 ao agrupar
  assert.equal(agruparItens([{ produtoId: "p1", quantidade: 1, opcoes: "bacon" }]).ok, false);
  assert.equal(agruparItens([]).ok, false);
  assert.equal(agruparItens([{ produtoId: "p1", quantidade: 1, opcoes: [{ grupoId: "g" }] }]).ok, false);
});

test("custo da linha: base + opções; paga sem custo sai da margem, grátis sem custo vale 0", () => {
  const copia = precoDaLinha(LANCHE, escolha).opcoes;
  const receita = { custoMicro: 6000000, custosOpcoes: { o_bacon: 1800000 } };
  assert.equal(custoDaLinha(receita, copia), 7800000);
  // bacon pago sem custo cadastrado: null (pedido fora da margem)
  assert.equal(custoDaLinha({ custoMicro: 6000000 }, copia), null);
  assert.equal(custoDaLinha({ custoMicro: 6000000, custosOpcoes: { o_bacon: "caro" } }, copia), null);
  // só opções grátis, sem custo nenhum: margem continua
  const soGratis = precoDaLinha(LANCHE, [
    { grupoId: "g_ponto", opcaoId: "o_bem" },
    { grupoId: "g_tirar", opcaoId: "o_semalface" }
  ]).opcoes;
  assert.equal(custoDaLinha({ custoMicro: 6000000 }, soGratis), 6000000);
  // grátis com custo cadastrado soma (ex.: molho da casa)
  assert.equal(custoDaLinha({ custoMicro: 6000000, custosOpcoes: { o_bem: 100000 } }, soGratis), 6100000);
  // sem receita ou receita inválida: null, igual a hoje
  assert.equal(custoDaLinha(null, copia), null);
  assert.equal(custoDaLinha({ custoMicro: -1 }, copia), null);
  assert.equal(custoDaLinha({ custoMicro: 0 }, []), 0);
});
