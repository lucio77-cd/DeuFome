# Checklist do beta — 1 restaurante, 1 semana

Marque cada item no celular. Só começa a semana real quando as partes 1 a 4 estiverem completas.

## 1. Antes de tudo (uma vez só)

- [ ] O último deploy na Vercel está **verde** (Deployments → o mais recente com "Ready").
- [ ] Variável `FIREBASE_SERVICE_ACCOUNT` está na Vercel (Settings → Environment Variables).
- [ ] **Depois** do deploy verde e do primeiro acesso: confira em Firebase Console → Firestore Database → **Regras** que o conteúdo do `firestore.rules` do GitHub está publicado (o primeiro acesso tenta publicar sozinho).
- [ ] Firebase Authentication → Settings → **Authorized domains** tem o endereço do site (o da Vercel e, se tiver, o domínio próprio).
- [ ] Firebase Authentication → Sign-in method → **Google** está **ativado** (sem isso o cliente não consegue entrar nem pedir).
- [ ] Primeiro acesso feito em `/painel` (Google + cadastro do restaurante): o restaurante e o dono existem, e o banco e as regras foram criados/publicados (a tela avisa se faltou algo no Console).
- [ ] Cardápio real cadastrado: categorias, todos os produtos, preços, **taxa de entrega** e **horário**.
- [ ] **Retirada no balcão** (se for usar): em `/painel` → Configurações, preencher o **endereço do restaurante** e marcar **"Aceita retirada no balcão"**. Se o primeiro acesso foi feito antes desta versão, **publicar as regras novas** do `firestore.rules` no Firebase Console (Firestore → Regras) antes de salvar, senão o salvamento falha.
- [ ] Restaurante aberto e dentro do horário.

## 2. Teste completo no celular (15 minutos)

Use dois aparelhos, ou o mesmo com a janela anônima para o cliente.

- [ ] Cliente: abre o site, escolhe o restaurante, adiciona itens, **fecha o navegador e abre de novo** → o carrinho continua.
- [ ] Cliente: no carrinho aparece **Entrar com o Google** (o formulário só abre depois de entrar). Entrar com uma conta Google comum e confirmar que o nome vem preenchido.
- [ ] Cliente: marcar "Ajude o restaurante", preencher bairro, faixa etária e como conheceu, e enviar. Fazer outro pedido **sem marcar** → nada disso é enviado.
- [ ] Cliente: abrir **Meus pedidos** → os pedidos aparecem com o status. Abrir o link de **Privacidade** do carrinho.
- [ ] Cliente: na tela do pedido, **Cancelar pedido** enquanto está "Pedido recebido"; depois, com outro pedido já "Em preparo", **Pedir cancelamento** → no painel aparece "O cliente pediu o cancelamento".
- [ ] Testar o cliente em **janela anônima** (ou outro navegador) enquanto o painel do restaurante fica aberto. No iPhone, abrir pelo Safari (o login por janela pode falhar no app instalado na tela inicial).
- [ ] Cliente: abrir o link **pelo WhatsApp e pelo Instagram** (Android e iPhone) → aparece o aviso para abrir no navegador, com botão de copiar o link; seguindo o aviso, o login com o Google funciona.
- [ ] Cliente: envia o pedido pagando em **dinheiro com troco**, depois outro em **Pix** e outro em **cartão**.
- [ ] Painel: o pedido aparece em até alguns segundos, com aviso na tela e **som repetido** (3 bipes a cada 5 segundos) enquanto estiver "novo"; ao **Aceitar**, o som para.
- [ ] Painel: ao abrir/recarregar, o botão mostra **"🔇 Som desligado — toque para ativar"**; tocar nele apita uma vez e vira **"🔊 Som ativado"**. Repetir abrindo o painel já com um pedido novo esperando: ao ativar o som, o alerta toca. No iPhone, bloquear e desbloquear a tela com o painel aberto → se o som cair, o botão volta a pedir ativação.
- [ ] Painel: avançar **Aceitar → Saiu para entrega → Entregue**. O cliente vê cada mudança sem recarregar.
- [ ] **Retirada:** cliente escolhe **Retirada no balcão** no carrinho → total sem taxa, sem pedir endereço, pagamento "na retirada" e endereço do restaurante na tela. No painel o pedido mostra **"🏪 RETIRADA no balcão"** (conferir também no **Imprimir**); avançar **Aceitar → Pronto para retirar → Marcar como retirado** e conferir o acompanhamento do cliente ("Pronto! Busque em ..."). Lembrar: o cliente **não recebe push de "pronto"** — ele vê no acompanhamento ou o dono avisa pelo WhatsApp do pedido.
- [ ] **Retirada + cupom:** aplicar cupom de frete grátis, trocar para retirada → o cupom é removido com aviso e o uso não é gasto; cupom de porcentagem continua valendo na retirada. Trocar de volta para entrega → total com taxa de novo.
- [ ] **Retirada desligada no meio:** com retirada escolhida no carrinho, desmarcar "Aceita retirada" no painel e recarregar o carrinho → volta para entrega com aviso e o endereço digitado continua lá.
- [ ] **Adicionais — cadastrar:** em `/painel`, editar um lanche e criar os grupos "Ponto da carne" (mín. 1, máx. 1, opções grátis), "Tirar ingrediente" (grátis) e "Extras" (queijo/bacon/ovo com preço, máx. 2). Salvar e conferir que o produto mostra "com adicionais". Se o primeiro acesso foi feito antes desta versão, **publicar as regras novas** do `firestore.rules` antes de salvar.
- [ ] **Adicionais — pedir:** no cardápio, tocar **Escolher** → sem escolher o ponto o botão fica travado; marcar ao ponto + sem cebola + bacon → preço sobe na janela; adicionar. Adicionar o mesmo lanche bem passada, sem extras → **duas linhas** no carrinho. Aplicar cupom de porcentagem → desconto sobre o total já com adicionais. Enviar e conferir no painel (opções embaixo do item, também no **Imprimir**) e no acompanhamento do cliente.
- [ ] **Adicionais — custo:** em `/painel/custos`, informar o custo do bacon na receita e salvar. Pedido com bacon entra na margem; apagar o custo do bacon → pedido com bacon fica fora da margem (opção paga sem custo), pedido só com opções grátis continua dentro.
- [ ] Painel: **cancelar** um pedido com motivo → o cliente vê o motivo.
- [ ] Painel: botão **Imprimir** → sai só aquele pedido, em uma página.
- [ ] Cliente: abrir o carrinho com o restaurante **fechado** (desmarque "Aceitando pedidos agora") → não deixa enviar.
- [ ] Tocar duas vezes rápido em "Enviar pedido" → cria **um** pedido só.

## 3. Segurança (10 minutos)

- [ ] O link de acompanhamento do cliente **não mostra telefone nem endereço**.
- [ ] Entrar com outra conta de restaurante → **não** vê os pedidos do piloto.
- [ ] Sem login, `/painel/pedidos` mostra só o pedido de entrar.
- [ ] Mudar o status de um pedido continua funcionando depois de publicar as regras novas.
- [ ] Publicar as regras novas do `firestore.rules` (inclui `clientes/{uid}/pedidos`) e conferir que **Meus pedidos** carrega só para quem está logado.
- [ ] Depois de entregar pedidos de teste, abrir `/painel/dashboard` → **Dias da semana**, **Combinações mais pedidas** e **Perfil dos clientes** mostram os números (o perfil só conta pedidos entregues cujo cliente consentiu).

## 4. App instalado e avisos

- [ ] Cliente: na home/cardápio, tocar em **📲 Baixar o app** → instala (janela do navegador) ou mostra a instrução do aparelho. Abrir pelo ícone novo: o botão de baixar **some** dentro do app.
- [ ] Painel: em `/painel` ou `/painel/pedidos`, tocar em **📲 Baixar o app do painel** → instala e o ícone abre direto nos pedidos.
- [ ] **Android (Chrome):** se o botão só mostrar instrução, menu ⋮ → **Instalar app** (ou "Adicionar à tela inicial") também funciona.
- [ ] **iPhone (Safari):** Compartilhar → **Adicionar à Tela de Início**. Abrir o Deu Fome **por esse ícone** (o iPhone só recebe avisos assim).
- [ ] Abrir o link **pelo Instagram/WhatsApp** e tocar em Baixar o app → orienta abrir no navegador primeiro, com botão de copiar o link.
- [ ] Em Pedidos, tocar em **Ativar avisos** e permitir.
- [ ] Fechar o app por completo, fazer um pedido de outro aparelho → o celular **toca**.
- [ ] Deixar o celular do restaurante **carregando** e com o volume alto durante o expediente.

## 5. Durante a semana

Anote todo dia (um caderno ou o WhatsApp do dono serve):

| O que anotar | Por quê |
|---|---|
| Quantos pedidos pelo app | mede se o cliente usa |
| Pedido que chegou sem avisar / atrasou | testa o push |
| Cliente que reclamou ou não conseguiu pedir | acha problema de tela |
| Pedido errado (preço, taxa, item) | testa a conta do servidor |
| O que o dono sentiu falta | decide o que vem depois |

**Plano B se algo falhar:** o dono desmarca "Aceitando pedidos agora" e atende pelo WhatsApp como antes. Nenhum pedido se perde, porque o app só mostra o que o servidor gravou.

## 6. Como saber se deu certo (sugestão de metas)

- [ ] Nenhum pedido perdido (todo pedido que o cliente enviou apareceu no painel).
- [ ] O aviso chegou com o app fechado na maioria dos pedidos.
- [ ] Nenhum preço ou total errado.
- [ ] O dono quer continuar usando depois da semana.

## 7. No fim da semana

- [ ] Conversar 15 minutos com o dono: o que ajudou, o que atrapalhou.
- [x] Custo, cupons e dashboard já estão prontos (`/painel/custos`, `/painel/cupons`, `/painel/dashboard`). Peça ao dono: cadastrar ingredientes e receitas, criar 1 cupom de porcentagem (ex.: BEMVINDO10) e testar com 2 celulares o uso do **último** cupom do limite.
- [ ] Revisar o `PLANO-PAGO.md` antes de abrir para o restaurante 2.
- [ ] **Tempo estimado:** em Configurações, preparo 30 e entrega 20 → cardápio e carrinho mostram "⏱ cerca de 50 min"; trocar para retirada → cerca de 30 min. Enviar e conferir "Previsão: cerca de 50 min" no acompanhamento. Zerar o preparo → previsão some das telas.
- [ ] **Taxa por bairro:** cadastrar Centro R$ 3,00 e outro bairro R$ 8,00 → no carrinho, escolher cada bairro e conferir taxa/total mudando (com cupom aplicado, ele reconfere); escolher **Outro bairro** → aviso de fora da área com saída para retirada e envio bloqueado. Enviar no Centro e conferir o bairro no cartão do painel (e a ausência dele no acompanhamento público). Apagar todos os bairros → volta a taxa única.
- [ ] **Pedido mínimo:** mínimo de R$ 40,00 → carrinho abaixo disso avisa quanto falta e não envia (entrega e retirada); completar com adicionais até passar → envia. Lembrar de publicar as regras novas antes de salvar essas configurações se o primeiro acesso foi feito antes desta versão.
- [ ] **Entrada animada:** abrir o app mostra a água em círculo formando o nome e some sozinha (~2 s); tocar pula; voltar à home na mesma sessão não repete; painel abre sem animação.
- [ ] **Design no celular:** home/carrinho com brilho baixo à noite e no sol — botão principal e "Atualizar" legíveis; pedir com uma mão só (polegar alcança Enviar com total, Adicionar/Escolher e +/−); simulador de daltonismo (vermelho-verde) — aberto/fechado, etapas do acompanhamento e pedido NOVO no painel se entendem pela palavra/ícone, não só pela cor; teclado (Tab) mostra foco visível.
