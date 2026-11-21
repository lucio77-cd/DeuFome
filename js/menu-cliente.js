// Deu Fome — barra de navegação do cliente (fixa embaixo, como nos apps de delivery): Início, Favoritos, Indicação, Carrinho, Pedidos.
// O painel do restaurante não aparece aqui: entra pelo endereço direto (/painel).
import { lerCarrinho, totalDeItens } from "./carrinho.js";
import "./indicacao-link.js"; // guarda o ?ref= do convite em qualquer página do cliente

const ICONES = {
  inicio: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  favoritos: '<path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.600-7.500 10.200-7.500 10.200z"/>',
  indicacao: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.300 2.700-5.500 6-5.500s6 2.200 6 5.500"/><path d="M18 8v6M15 11h6"/>',
  carrinho: '<path d="M3 4h2.2l2.1 10.2a1 1 0 0 0 1 .8h8.4a1 1 0 0 0 1-.8L19.5 8H6.2"/><circle cx="9.5" cy="19" r="1.4"/><circle cx="16.5" cy="19" r="1.4"/>',
  pedidos: '<path d="M7 3h10a1 1 0 0 1 1 1v17l-3-2-3 2-3-2-3 2V4a1 1 0 0 1 1-1z"/><path d="M9 8h6M9 12h6"/>'
};
const ABAS = [
  { id: "inicio", texto: "Início", href: "/", rotas: ["/", "/index", "/restaurante"] },
  { id: "favoritos", texto: "Favoritos", href: "/favoritos", rotas: ["/favoritos"] },
  { id: "indicacao", texto: "Indicação", href: "/indicacao", rotas: ["/indicacao"] },
  { id: "carrinho", texto: "Carrinho", href: "/carrinho", rotas: ["/carrinho"] },
  { id: "pedidos", texto: "Pedidos", href: "/meus-pedidos", rotas: ["/meus-pedidos", "/pedido"] }
];

function quantidade() {
  try { return totalDeItens(lerCarrinho()); } catch (erro) { return 0; }
}

const caminho = location.pathname.replace(/\.html$/, "").replace(/(.)\/$/, "$1");
const nav = document.createElement("nav");
nav.className = "menu-cliente";
nav.setAttribute("aria-label", "Navegação principal");
for (const aba of ABAS) {
  const a = document.createElement("a");
  a.href = aba.href;
  if (aba.rotas.includes(caminho)) { a.className = "ativa"; a.setAttribute("aria-current", "page"); }
  a.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[aba.id]}</svg><span>${aba.texto}</span>`;
  if (aba.id === "carrinho" && quantidade() > 0) {
    const sel = document.createElement("b");
    sel.className = "menu-selo";
    sel.textContent = String(quantidade());
    a.append(sel);
  }
  nav.append(a);
}
document.body.append(nav);
document.body.classList.add("com-menu");
