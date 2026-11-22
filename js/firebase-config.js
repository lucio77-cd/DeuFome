// Deu Fome — Firebase Web SDK modular via CDN.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const FIREBASE_VERSION = "10.12.2";
export const firebaseConfig = {
  apiKey: "AIzaSyB39VIqF1uG_V7qqAHdKU4yTe0900jRs7o",
  authDomain: "deu-fome-fd2e8.firebaseapp.com",
  projectId: "deu-fome-fd2e8",
  storageBucket: "deu-fome-fd2e8.firebasestorage.app",
  messagingSenderId: "620829388215",
  appId: "1:620829388215:web:220cec303d26f2da3c0c32",
  measurementId: "G-GCV527ESZD"
};
export const configPreenchida = true;
// UID da conta Mestre. Só serve para mostrar/esconder telas: quem protege os dados é o
// firestore.rules (mantenha o mesmo UID lá, na função isMaster()).
export const MASTER_UID = "KZhENlWEtPNO5w2t6pgh8NTE0wW2";
// ID do restaurante único (o projeto agora atende um restaurante só). Cole aqui o ID do documento do restaurante (Firebase Console > Firestore > restaurantes).
// Vazio = a home usa o único restaurante ativo que encontrar (funciona igual, só faz uma leitura a mais).
export const RESTAURANTE_ID = "";
// UID da conta do dono do restaurante (mesmo UID de isDono() em firestore.rules). Só serve para mostrar/esconder telas.
export const DONO_UID = "VnchvHyeG2WeD1kikVKKsOEzx4V2";
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
