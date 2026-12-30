// Deu Fome — lógica pura do botão "Baixar o app" (sem window/document: dá para testar no Node).
// Decide o que mostrar conforme o aparelho: já instalado (esconde), navegador embutido de
// aplicativo (abrir no navegador primeiro), instalação oferecida pelo navegador (prompt direto)
// ou instrução manual por plataforma (Android, iPhone/iPad, computador).
import { detectarNavegadorEmbutido } from "./nao-perder-pedido.js";

// opcoes: { userAgent, standalone, temPrompt }
// Retorna { mostrar, tipo, texto } — tipo: "oculto" | "prompt" | "embutido" | "ios" | "android" | "outro".
// O texto é a instrução que aparece ao tocar no botão quando não há prompt direto.
export function instrucaoInstalacao(opcoes = {}) {
  const ua = String(opcoes.userAgent ?? "");

  // Já aberto como app instalado: baixar de novo não faz sentido.
  if (opcoes.standalone) return { mostrar: false, tipo: "oculto", texto: "" };

  // Dentro do Instagram/WhatsApp/Facebook não dá para instalar: primeiro abrir no navegador.
  const embutido = detectarNavegadorEmbutido(ua, { standalone: false });
  if (embutido.embutido) {
    const deOnde = embutido.app === "outro aplicativo" ? "por outro aplicativo" : `pelo ${embutido.app}`;
    return {
      mostrar: true,
      tipo: "embutido",
      texto: `Você abriu o Deu Fome ${deOnde}, e aqui dentro não dá para baixar o app. ` +
        "Toque nos três pontinhos (ou em Compartilhar), escolha “Abrir no navegador” (Chrome ou Safari) " +
        "e lá toque em “Baixar o app”. Se não achar essa opção, copie o link abaixo e cole no navegador."
    };
  }

  // O navegador ofereceu a instalação (beforeinstallprompt): o botão abre a janela dele.
  if (opcoes.temPrompt) return { mostrar: true, tipo: "prompt", texto: "" };

  // iPhone/iPad: o Safari não oferece prompt; é pelo menu Compartilhar.
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return {
      mostrar: true,
      tipo: "ios",
      texto: "No iPhone/iPad: toque em Compartilhar (o quadrado com a seta para cima) e escolha " +
        "“Adicionar à Tela de Início”. Depois abra o Deu Fome pelo ícone novo."
    };
  }

  // Android sem prompt (Chrome ainda não ofereceu, ou outro navegador): pelo menu.
  if (/Android/i.test(ua)) {
    return {
      mostrar: true,
      tipo: "android",
      texto: "No Android: toque nos três pontinhos do navegador (⋮) e escolha “Instalar app” " +
        "(ou “Adicionar à tela inicial”). Depois abra o Deu Fome pelo ícone novo."
    };
  }

  // Computador e demais navegadores.
  return {
    mostrar: true,
    tipo: "outro",
    texto: "Neste navegador: abra o menu (⋮ ou ☰) e escolha “Instalar app” ou “Adicionar à tela inicial”. " +
      "No Chrome, também pode aparecer um ícone de instalar na barra de endereço."
  };
}
