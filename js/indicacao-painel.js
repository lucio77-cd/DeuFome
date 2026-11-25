// Deu Fome — configuração do programa de indicação (painel do restaurante).
// Fica em restaurantes/{id}/config/indicacao. As regras do Firestore validam os limites; o cliente só lê pela API.
// Documento ausente = programa DESLIGADO (o restaurante precisa ligar de propósito).
import { auth, db } from "./firebase-config.js";
import { restauranteUnico, contaGestora } from "./restaurante-unico.js";
import { $, formatarMoeda, paraCentavos, centavosParaTexto, executar, mensagemErroFirebase, toast } from "./utils.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, serverTimestamp, setDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Mesmos padrões e limites de api/_indicacao.js e validIndicacao() em firestore.rules
const PADRAO = { ativa: false, pontosPorIndicacao: 500, percentualMaximo: 50, pedidoMinimoCentavos: 2000, limiteIndicacoes: 50 };

let carga = 0;
let restauranteId = "";

const inteiro = (texto) => (/^\d{1,7}$/.test(String(texto).trim()) ? Number(texto) : null);

function preencher(c) {
  $("#ativa").checked = c.ativa === true;
  $("#pontosPorIndicacao").value = String(c.pontosPorIndicacao);
  $("#percentualMaximo").value = String(c.percentualMaximo);
  $("#pedidoMinimo").value = centavosParaTexto(c.pedidoMinimoCentavos);
  $("#limiteIndicacoes").value = String(c.limiteIndicacoes);
  dica();
}

function dica() {
  const p = inteiro($("#pontosPorIndicacao").value);
  $("#dicaPontos").textContent = p ? `1 ponto = R$ 0,01 → ${formatarMoeda(p)} de desconto para quem indica.` : "";
}

async function carregarRestaurante(id) {
  restauranteId = id;
  $("#erroCarga").classList.add("oculto");
  try {
    const snap = await getDoc(doc(db, "restaurantes", id, "config", "indicacao"));
    const d = snap.exists() ? snap.data() : {};
    preencher({ ...PADRAO, ...d });
    $("#conteudo").classList.remove("oculto");
  } catch (erro) {
    $("#erroCarga").textContent = mensagemErroFirebase(erro);
    $("#erroCarga").classList.remove("oculto");
  }
}

$("#pontosPorIndicacao").addEventListener("input", dica);

$("#indicacaoForm").addEventListener("submit", (evento) => {
  evento.preventDefault();
  executar($("#salvar"), async () => {
    if (!restauranteId) return;
    const pontos = inteiro($("#pontosPorIndicacao").value);
    const percentual = inteiro($("#percentualMaximo").value);
    const limite = inteiro($("#limiteIndicacoes").value);
    const minimo = paraCentavos($("#pedidoMinimo").value);
    if (!pontos || pontos < 1 || pontos > 100000) return toast("Pontos por indicação: de 1 a 100000.", "erro");
    if (!percentual || percentual < 1 || percentual > 100) return toast("Percentual máximo: de 1 a 100.", "erro");
    if (!limite || limite < 1 || limite > 1000) return toast("Máximo de indicações: de 1 a 1000.", "erro");
    if (minimo === null || minimo < 0 || minimo > 1000000) return toast("Pedido mínimo inválido. Exemplo: 20,00.", "erro");
    await setDoc(doc(db, "restaurantes", restauranteId, "config", "indicacao"), {
      ativa: $("#ativa").checked,
      pontosPorIndicacao: pontos,
      percentualMaximo: percentual,
      pedidoMinimoCentavos: minimo,
      limiteIndicacoes: limite,
      atualizadoEm: serverTimestamp()
    });
    toast($("#ativa").checked ? "Programa de indicação ligado." : "Programa de indicação desligado.", "sucesso");
  });
});

onAuthStateChanged(auth, async (user) => {
  const minha = ++carga;
  $("#semLogin").classList.toggle("oculto", !!user);
  $("#app").classList.toggle("oculto", !user);
  $("#semVinculo").classList.add("oculto");
  $("#conteudo").classList.add("oculto");
  restauranteId = "";
  if (!user) return;
  if (!(await contaGestora(user))) { $("#semVinculo").classList.remove("oculto"); return; }
  try {
    const id = await restauranteUnico();
    if (minha !== carga) return;
    carregarRestaurante(id);
  } catch (erro) {
    if (minha !== carga) return;
    $("#erroCarga").textContent = mensagemErroFirebase(erro);
    $("#erroCarga").classList.remove("oculto");
  }
});
