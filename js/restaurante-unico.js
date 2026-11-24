// Deu Fome — o projeto atende UM restaurante só. Este módulo diz qual é e quem pode gerenciá-lo.
// Substitui o antigo "índice de vínculos" (usuarios/{uid}/restaurantes) e o seletor de restaurante dos painéis.
import { db, RESTAURANTE_ID, MASTER_UID, DONO_UID } from "./firebase-config.js";
import { collection, getDocs, limit, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Só mostra/esconde telas: quem protege os dados é o firestore.rules (isMaster() e isDono()).
export function contaGestora(user) {
  return !!user && (user.uid === DONO_UID || user.uid === MASTER_UID);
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
