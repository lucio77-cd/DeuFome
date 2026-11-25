// Deu Fome — o projeto atende UM restaurante só. Este módulo diz qual é e quem pode gerenciá-lo.
// Substitui o antigo "índice de vínculos" (usuarios/{uid}/restaurantes) e o seletor de restaurante dos painéis.
import { db, RESTAURANTE_ID } from "./firebase-config.js";
import { collection, doc, getDoc, getDocs, limit, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Esta conta é a do gestor? O UID dele fica em config/gestor (gravado no primeiro acesso). Só mostra/esconde telas:
// quem protege os dados é o firestore.rules (isGestor()), que só deixa o gestor ler esse documento.
export async function contaGestora(user) {
  if (!user) return false;
  try {
    const gestor = await getDoc(doc(db, "config", "gestor"));
    return gestor.exists() && gestor.data().uid === user.uid;
  } catch (erro) {
    return false; // negado pelas regras = não é o gestor
  }
}

let achado = null;

// ID do restaurante. Se RESTAURANTE_ID (js/firebase-config.js) estiver preenchido, usa ele sem consultar o banco.
// Vazio: usa o único restaurante ativo. Com zero ou mais de um ativo, falha com uma mensagem clara.
export async function restauranteUnico() {
  if (RESTAURANTE_ID) return RESTAURANTE_ID;
  if (achado) return achado;
  const snapshot = await getDocs(query(collection(db, "restaurantes"), where("ativo", "==", true), limit(2)));
  if (snapshot.empty) {
    const erro = new Error("Nenhum restaurante ativo encontrado.");
    erro.codigo = "sem_restaurante";
    throw erro;
  }
  if (snapshot.size > 1) {
    throw new Error("Há mais de um restaurante ativo. Preencha RESTAURANTE_ID em js/firebase-config.js.");
  }
  achado = snapshot.docs[0].id;
  return achado;
}
