// Deu Fome — "lanche favorito": produtos marcados com o coração, guardados só neste aparelho (localStorage).
// Guarda o restaurante e a lista de IDs de produto. Quem mostra preço e disponibilidade é o cardápio atual.
const CHAVE = "deufome-favoritos";
const ID_RE = /^[A-Za-z0-9]{1,64}$/;
const MAX_FAVORITOS = 100;

function ler() {
  try {
    const bruto = JSON.parse(localStorage.getItem(CHAVE) || "null");
    if (bruto && typeof bruto === "object") {
      const ids = Array.isArray(bruto.ids) ? bruto.ids.filter((id) => typeof id === "string" && ID_RE.test(id)) : [];
      return { restauranteId: ID_RE.test(String(bruto.restauranteId || "")) ? bruto.restauranteId : "", ids: [...new Set(ids)] };
    }
  } catch (erro) { /* sem armazenamento ou dado corrompido */ }
  return { restauranteId: "", ids: [] };
}

function salvar(dados) {
  try { localStorage.setItem(CHAVE, JSON.stringify(dados)); } catch (erro) { /* ignora */ }
}

// Favoritos deste restaurante (se a lista guardada era de outro restaurante, vem vazia)
export function lerFavoritos(restauranteId) {
  const dados = ler();
  return dados.restauranteId === restauranteId ? dados.ids : [];
}

export function ehFavorito(restauranteId, produtoId) {
  return lerFavoritos(restauranteId).includes(produtoId);
}

// Liga/desliga o coração. Devolve true se ficou favorito.
export function alternarFavorito(restauranteId, produtoId) {
  if (!ID_RE.test(restauranteId) || !ID_RE.test(produtoId)) return false;
  const ids = lerFavoritos(restauranteId);
  const existe = ids.includes(produtoId);
  const novos = existe ? ids.filter((id) => id !== produtoId) : [...ids, produtoId].slice(-MAX_FAVORITOS);
  salvar({ restauranteId, ids: novos });
  return !existe;
}
