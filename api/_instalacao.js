/* global fetch */
// Deu Fome — passos do primeiro acesso que dependem da conta de serviço (criar o banco, publicar as regras).
// Tudo aqui é "melhor esforço": se o Google recusar (permissão), o primeiro acesso avisa o que falta fazer no Console.

const fs = require("fs");
const path = require("path");
const { tokenDeAcesso } = require("./_comum");

const PROJETO_RE = /^[a-z0-9-]{4,40}$/;
const LOCAL_BANCO = "southamerica-east1";

function projetoDaConta() {
  try {
    const id = String(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || "").project_id || "");
    return PROJETO_RE.test(id) ? id : "";
  } catch (erro) { return ""; }
}

// O banco ainda não existe? (o Firestore responde NOT_FOUND / código 5)
function bancoNaoExiste(erro) {
  return !!erro && (erro.code === 5 || /NOT_FOUND|database .* does not exist/i.test(String(erro.message || "")));
}

// Pede ao Google para criar o banco "(default)" em modo produção, em São Paulo. Devolve "criando" ou "ja_existe";
// lança erro se o Google recusar. O banco leva alguns segundos para ficar pronto.
async function criarBanco() {
  const projeto = projetoDaConta();
  if (!projeto) throw new Error("project_id ausente na conta de serviço");
  const token = await tokenDeAcesso();
  const resposta = await fetch(`https://firestore.googleapis.com/v1/projects/${projeto}/databases?databaseId=(default)`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ locationId: LOCAL_BANCO, type: "FIRESTORE_NATIVE" })
  });
  if (resposta.status === 409) return "ja_existe";
  if (!resposta.ok) throw new Error(`criar banco: HTTP ${resposta.status}`);
  return "criando";
}

// Publica o firestore.rules do projeto. Devolve true se publicou.
async function publicarRegras() {
  try {
    const { getSecurityRules } = require("firebase-admin/security-rules");
    const fonte = fs.readFileSync(path.join(process.cwd(), "firestore.rules"), "utf8");
    await getSecurityRules().releaseFirestoreRulesetFromSource(fonte);
    return true;
  } catch (erro) {
    console.error("publicarRegras:", erro && erro.message);
    return false;
  }
}

module.exports = { bancoNaoExiste, criarBanco, publicarRegras };
