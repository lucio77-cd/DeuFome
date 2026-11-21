// Deu Fome — guarda o código de indicação que vem no link (?ref=CODIGO) para usar no primeiro pedido.
// Só guarda neste aparelho (localStorage); o servidor confere tudo de novo ao receber o pedido.
// Importar este módulo já captura o código da página aberta.
const CHAVE = "deufome-indicacao";
const VALIDADE_MS = 30 * 24 * 60 * 60 * 1000; // o convite vale por 30 dias neste aparelho
const CODIGO_RE = /^[A-F0-9]{10}$/;

export function capturarIndicacao() {
  try {
    const codigo = String(new URLSearchParams(location.search).get("ref") || "").trim().toUpperCase();
    if (CODIGO_RE.test(codigo)) localStorage.setItem(CHAVE, JSON.stringify({ codigo, quando: Date.now() }));
  } catch (erro) { /* sem armazenamento: o convite simplesmente não é guardado */ }
}

// Código guardado (ou "" se não há ou venceu)
export function lerIndicacao() {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE) || "null");
    if (salvo && CODIGO_RE.test(salvo.codigo) && Date.now() - Number(salvo.quando) < VALIDADE_MS) return salvo.codigo;
  } catch (erro) { /* dado corrompido */ }
  return "";
}

capturarIndicacao();
