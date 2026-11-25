// Deu Fome — página de diagnóstico: confere configuração, regras e isolamento entre contas.
// Rode sem login, depois com a conta do dono e depois com uma conta comum.

import { configPreenchida, firebaseConfig, auth, db, FIREBASE_VERSION } from "./firebase-config.js";
import { contaGestora } from "./restaurante-unico.js";
import { GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, doc, getDocs, setDoc, deleteDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, criar, toast, mensagemErroFirebase } from "./utils.js";

const lista = $("#lista");
let rodada = 0;

function mostrar(nome, estado, detalhe) {
  const selo = estado === "ok" ? ["selo-ok", "OK"] : estado === "aviso" ? ["selo-aviso", "ATENÇÃO"] : ["selo-erro", "FALHA"];
  lista.append(criar("div", { class: "teste" },
    criar("div", {}, criar("strong", { texto: nome }), criar("small", { texto: detalhe || "" })),
    criar("span", { class: `selo ${selo[0]}`, texto: selo[1] })
  ));
}

// A operação TEM que ser negada pelas regras
async function exigirNegado(nome, operacao, detalheOk) {
  try {
    await operacao();
    mostrar(nome, "erro", "As regras PERMITIRAM esta operação. Revise o firestore.rules publicado.");
  } catch (erro) {
    if (erro.code === "permission-denied") mostrar(nome, "ok", detalheOk);
    else mostrar(nome, "aviso", mensagemErroFirebase(erro));
  }
}

// A operação TEM que ser permitida
async function exigirPermitido(nome, operacao, detalheOk) {
  try {
    await operacao();
    mostrar(nome, "ok", detalheOk);
  } catch (erro) {
    mostrar(nome, "erro", mensagemErroFirebase(erro));
  }
}

async function rodarTestes() {
  const minha = ++rodada;
  lista.replaceChildren();
  if (!configPreenchida) {
    mostrar("Configuração Firebase", "erro", "Preencha os dados em js/firebase-config.js.");
    return;
  }
  mostrar("Configuração Firebase", "ok", `Projeto ${firebaseConfig.projectId} · SDK ${FIREBASE_VERSION}`);

  const usuario = auth.currentUser;
  const gravarDiagnostico = () => setDoc(doc(db, "_diagnostico", "teste"), { criadoEm: serverTimestamp() });
  const listarRestaurantes = () => getDocs(collection(db, "restaurantes"));

  if (!usuario) {
    await exigirNegado("Sem login: gravar", gravarDiagnostico, "Gravação anônima negada, como esperado.");
    await exigirNegado("Sem login: listar restaurantes", listarRestaurantes, "Lista de restaurantes negada.");
    if (minha === rodada) mostrar("Contas autorizadas", "aviso", "Entre abaixo com a conta do dono e depois com uma conta comum para testar o resto.");
    return;
  }

  if (await contaGestora(usuario)) {
    await exigirPermitido("Dono: gravar diagnóstico", async () => {
      await gravarDiagnostico();
      await deleteDoc(doc(db, "_diagnostico", "teste"));
    }, "Gravou e removeu o documento temporário.");
    await exigirPermitido("Dono: listar restaurantes", listarRestaurantes, "Lista de restaurantes permitida.");
    return;
  }

  // Conta comum (cliente): não pode gravar nem listar a plataforma
  mostrar("Conta conectada", "ok", "Não é a conta do dono: testando o isolamento.");
  await exigirNegado("Conta comum: gravar diagnóstico", gravarDiagnostico, "Só o dono grava aqui.");
  await exigirNegado("Conta comum: listar todos os restaurantes", listarRestaurantes, "Só o dono lista a plataforma.");
}

$("#btnEntrar").addEventListener("click", async () => {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    toast("Login realizado.", "sucesso");
  } catch (erro) {
    toast(mensagemErroFirebase(erro), "erro");
  }
});
$("#btnSair").addEventListener("click", () => signOut(auth));
$("#btnRodar").addEventListener("click", rodarTestes);

onAuthStateChanged(auth, (user) => {
  $("#areaLogin").classList.toggle("oculto", !!user);
  $("#areaLogado").classList.toggle("oculto", !user);
  if (user) {
    $("#usuarioEmail").textContent = user.email || "(sem e-mail)";
    $("#usuarioUid").textContent = user.uid;
  }
  rodarTestes();
});
