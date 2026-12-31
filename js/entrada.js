// Deu Fome — tela de entrada: aparece uma vez por sessão, sai sozinha e pode ser pulada com um toque.
// Precisa ser um arquivo: a política de segurança do site (vercel.json) bloqueia script dentro do HTML.
// É carregado sem "defer", logo depois da camada, para não piscar a animação na segunda visita.
(function(){var e=document.getElementById('entradaAgua');if(!e)return;
try{if(sessionStorage.getItem('deufome-entrada')){e.remove();return;}sessionStorage.setItem('deufome-entrada','1');}catch(_){}
var fim=function(){e.classList.add('pulou');setTimeout(function(){e.remove();},300);};
// 'click' e não 'pointerdown': se a camada sumir no começo do toque, o clique cai no que está atrás
e.addEventListener('click',fim,{once:true});
setTimeout(function(){if(e.isConnected)e.remove();},3000);})();
