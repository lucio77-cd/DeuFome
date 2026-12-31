# Deu Fome

Plataforma beta de pedidos para restaurantes de Treze Tílias (SC), construída com HTML, CSS e JavaScript modular, Firebase Authentication, Firestore e Vercel (com uma função serverless para criar pedidos).

## Etapa 1 — Painéis e cardápio

- **Baixar o app**: botão "📲 Baixar o app" na home e no cardápio do cliente e "📲 Baixar o app do painel" em `/painel` e `/painel/pedidos` (o app do painel abre direto nos pedidos). Quando o navegador oferece a instalação, o botão abre a janela dele; senão mostra a instrução do aparelho (Android: três pontinhos → Instalar app; iPhone: Compartilhar → Adicionar à Tela de Início; dentro do Instagram/WhatsApp: abrir no navegador primeiro). Já aberto como app instalado, o botão some. As páginas do botão registram o `firebase-messaging-sw.js` (o mesmo do push, sem cache de código) para o Chrome oferecer a instalação.
- Navegação do cliente: barra fixa embaixo (Início, Carrinho, Pedidos). Restaurante e administração **não têm link nas telas do cliente**: entre direto por `/painel`.
- O projeto atende **um restaurante só**. O gestor é a conta Google que faz o **primeiro acesso** em `/painel`: o servidor (`api/instalar.js`) grava o UID dela em `config/gestor` e é isso que as regras (`isGestor()`) e as funções `/api` consultam. Não há UID escrito no código nem tela `/admin`.
- Área do restaurante (`/painel`): configura nome, taxa, horário, se está aceitando pedidos e a **retirada no balcão** (chave "Aceita retirada no balcão" + endereço do restaurante, obrigatório para ligar; desligada por padrão).
- Cardápio: categorias e produtos. Produto não é apagado: é **arquivado** (e pode ser restaurado), para não perder o histórico dos pedidos. Também dá para **pausar** um produto (indisponível) com um toque.
- **Adicionais**: no formulário do produto, grupos de opções que o cliente escolhe ao pedir — nome do grupo, mínimo e máximo de escolhas e opções com preço (0 = grátis). Exemplos de lanchonete: "Ponto da carne" (escolher 1: malpassada/ao ponto/bem passada, grátis), "Tirar ingrediente" (grátis), "Extras" (queijo, bacon, ovo, com preço, até 2 ou 3), "Molho"; combo é um produto com o grupo "Escolha a bebida" (escolher 1). Produto sem grupo é vendido direto, como antes. **Se o primeiro acesso já foi feito** numa versão anterior, publique as regras novas do `firestore.rules` (liberam `grupos` no produto e `custosOpcoes` na receita) antes de salvar produto com adicionais, senão o salvamento falha.
- Só o dono (gestor) acessa os painéis. A home leva direto ao cardápio do restaurante (`RESTAURANTE_ID` em `js/firebase-config.js`; vazio = usa o único restaurante ativo).
- Valores monetários armazenados em centavos (inteiros). O campo de preço aceita `12,50`, `12.50` e `1.250,50`.

## Etapa 2 — Praça e cardápio público (sem login)

- Praça (`/`): lista os restaurantes ativos, com selo **Aberto agora / Fechado**, taxa de entrega e horário. Abertos aparecem primeiro.
- Cardápio (`/restaurante?r=ID`): categorias em ordem, produtos com preço e descrição. Produto pausado aparece como **Indisponível**; produto arquivado e categoria inativa não aparecem.
- "Aberto agora" exige o botão **Aceitando pedidos** ligado no painel **e** o horário atual (Brasília) dentro do funcionamento. Aceita a virada da meia-noite (abre 18:00, fecha 02:00). Abertura igual ao fechamento significa 24 horas.
- Restaurantes cadastrados antes da Etapa 1 que não tenham o campo `ativo` não aparecem na praça (desative e reative pelo Console para gravar o campo).

## Etapa 3 — Carrinho e pedidos

**Cliente (sem criar conta)**
- No cardápio, **Adicionar** põe o item no carrinho (guardado no aparelho). Produto com adicionais mostra **Escolher**: abre a janela das opções (radio quando o máximo é 1, checkbox quando é mais), o preço atualiza a cada toque e o botão só libera com mínimo/máximo respeitados. O mesmo produto com opções diferentes são **linhas separadas** no carrinho; opções iguais agrupam. Um restaurante por vez: ao trocar de restaurante, o app pergunta antes de esvaziar o carrinho.
- `/carrinho`: altera quantidades e finaliza com nome, telefone, endereço, referência, observação e forma de pagamento (**na entrega**: dinheiro, cartão na maquininha ou Pix). Se o restaurante aceita **retirada no balcão**, o cliente escolhe Entrega ou Retirada: na retirada não há taxa, o endereço do cliente não é pedido nem gravado, o pagamento é **na retirada** e a tela mostra o endereço do restaurante para buscar. Nome, telefone e endereço ficam lembrados neste aparelho para o próximo pedido (pedir retirada não apaga o endereço salvo).
- `/pedido?r=RESTAURANTE&p=PEDIDO`: acompanhamento em tempo real (recebido, em preparo, saiu para entrega, entregue ou cancelado; na retirada: pronto para retirar e retirado). O cliente **não recebe push de "pronto"**: ele vê no acompanhamento, ou o restaurante avisa pelo WhatsApp do pedido. O código do pedido é aleatório e funciona como endereço secreto: quem tem o link vê o andamento, os itens e o valor, **sem telefone nem endereço** (esses ficam só no pedido completo, que só o restaurante lê).

**Restaurante**
- `/painel/pedidos`: pedidos chegando em tempo real, com aviso (mensagem, contador no título da aba e **som repetido até aceitar**: 3 bipes a cada 5 segundos, com vibração no celular, enquanto houver pedido "novo"). O navegador bloqueia áudio sem toque, então a área de avisos tem o botão **Ativar som**, que mostra o estado real ("🔇 Som desligado — toque para ativar" / "🔊 Som ativado") e volta a pedir ativação se o áudio for interrompido (ex.: iPhone). Ative ao abrir o painel. Botões para avançar o status (`novo → preparando → saiu para entrega → entregue`) ou cancelar. Mostra telefone, link do WhatsApp, endereço, itens **com os adicionais escolhidos embaixo de cada item** (também na impressão), observação, pagamento e troco. Pedido de retirada aparece com **"🏪 RETIRADA no balcão"** em destaque (também na impressão), sem endereço do cliente, e os botões viram "Pronto para retirar" / "Marcar como retirado". **Deixe a página aberta** para receber os pedidos.

**Servidor (`api/criar-pedido.js`)**
- O navegador envia apenas IDs, quantidades e os IDs das opções escolhidas. O servidor lê preço, taxa e disponibilidade no Firestore, confere se o restaurante está aberto, precifica cada linha (**base + opções**, pela mesma função `api/_preco.js` que a prévia do cupom usa — cupom e pontos incidem sobre o subtotal já com adicionais), calcula o total e grava o pedido com nome, preço e opções de cada item copiados (o histórico não muda se o cardápio mudar depois). Escolha que não vale mais (opção que sumiu, grupo obrigatório sem escolha, acima do máximo) é recusada com `opcoes_invalidas` e o cliente recarrega o cardápio.
- Recusa produto arquivado, pausado ou de categoria inativa, e total diferente do que o cliente viu (`preco_mudou`).
- Número sequencial por restaurante (Pedido #1, #2...).
- O aparelho manda uma chave de reenvio: se a rede falhar e o cliente reenviar, o pedido **não duplica**. O código secreto do pedido (o do link de acompanhamento) é **gerado pelo servidor** a partir dessa chave com um segredo só dele; o navegador não escolhe nem adivinha o código.
- O aviso push ao restaurante segue em segundo plano (`waitUntil` da Vercel) e não atrasa a resposta ao cliente.
- Limite de **5 pedidos por telefone a cada 10 minutos**.
- As regras do Firestore **negam** a criação de pedido pelo navegador; só o servidor grava.

Ainda não inclui: pagamento online e captcha contra pedidos falsos (veja `PLANO-PAGO.md`).

## Etapa 4 — Operação em tempo real

- O restaurante muda o status **pelo servidor** (`api/atualizar-status.js`, com o login do painel): o navegador não grava mais em `pedidos` nem em `acompanhamento`. Isso mantém o resumo diário sempre correto.
- Cada pedido soma num **resumo diário** (`restaurantes/{id}/resumos/{AAAA-MM-DD}`, dia de Brasília): pedidos, entregues, cancelados, faturamento, produtos mais vendidos, horários e formas de pagamento. O dashboard lê só esses documentos.
- Botão **Imprimir** em cada pedido (impressão simples, só aquele pedido).
- Cancelamento pelo cliente (`api/cancelar-pedido.js`) também passa pelo resumo.

## Etapa 5 — Custos e margem (`/painel/custos`)

- O restaurante escolhe a unidade de cada ingrediente (g, kg, ml, l ou unidade), monta a receita de cada produto e vê lucro e margem.
- Custos ficam em `ingredientes` e `receitas`, **privados** (o cliente nunca lê).
- O servidor **copia o custo da receita para o pedido** na hora da venda. Subir o preço do queijo depois não muda o lucro dos pedidos antigos.
- Custo é guardado em "micro" (1 real = 1.000.000) porque 1 grama de ingrediente custa frações de centavo.
- **Custo dos adicionais**: em `/painel/custos`, na receita do produto, dá para informar quanto cada opção custa (guardado só na receita privada, em `custosOpcoes`, nunca no produto público). O custo da linha do pedido é base + opções escolhidas. **Opção paga sem custo cadastrado deixa o pedido fora da margem**; opção grátis sem custo vale 0 (ponto da carne e tirar ingrediente não quebram a margem).
- Fora desta versão dos adicionais: meio a meio, repetir a mesma opção ("2x bacon") e observação por item (vale a observação geral do pedido).
- **Tempo estimado** (Configurações): tempo de preparo e tempo de entrega em minutos, opcionais (0 = não mostrar). O cliente vê "⏱ cerca de X min" no cardápio e no carrinho (preparo + entrega; na retirada, só o preparo) e a previsão fica gravada no pedido, aparecendo no acompanhamento. É previsão, não promessa de horário: não há contagem regressiva nem aviso de atraso nesta versão.
- **Taxa por bairro** (Configurações): lista opcional de bairros com taxa própria (até 50). Com a lista, o cliente escolhe o bairro no carrinho e paga a taxa dele (cupom de frete grátis zera a taxa do bairro); bairro fora da lista não recebe entrega — a tela e o servidor avisam e oferecem a retirada, se aceita. Sem lista, vale a taxa única de sempre. O bairro escolhido fica gravado só no pedido completo (o painel mostra; o acompanhamento público não). Não há taxa por distância/CEP nem tempo por bairro nesta versão.
- **Pedido mínimo** (Configurações): valor mínimo em produtos (com adicionais, antes de cupom/pontos), valendo para entrega e retirada; 0 = sem mínimo. O carrinho avisa quanto falta e o servidor recusa abaixo do mínimo (`pedido_minimo`). É diferente do mínimo próprio de cada cupom.
- **Regras novas:** se o primeiro acesso já foi feito numa versão anterior, publique o `firestore.rules` atualizado antes de salvar tempo/bairros/mínimo nas Configurações — o painel sempre grava esses campos e, sem a regra publicada, **nenhuma configuração salva** (nem abrir/fechar a loja). No primeiro acesso, tempo/bairros/mínimo são configurados depois, no painel.

## Etapa 7 — Resultados (`/painel/dashboard`)

- Período (hoje, 7, 30, 90 dias): faturamento, ticket médio, lucro e margem, pedidos e cancelados, descontos dados, faturamento por dia, mais vendidos, horários de pico, formas de pagamento e cupons usados.
- Lê **só os resumos diários** (poucos documentos), então continua barato mesmo com milhares de pedidos.
- Conta pedidos **entregues**. A margem só considera entregas com custo cadastrado (o painel mostra a cobertura); pedidos antigos à Etapa 4 não têm resumo.

## Etapa 6 — Cupons (`/painel/cupons`)

- Tipos: **porcentagem** (padrão), valor fixo e frete grátis. Opções: pedido mínimo, validade, limite de usos, pausar.
- O desconto vale só sobre os produtos (nunca sobre a taxa de entrega); o frete grátis zera a taxa e **só vale para entrega**: na retirada ele é recusado (sem gastar uso), porque a retirada já não paga taxa. Cupom percentual/fixo e pontos funcionam igual nos dois tipos.
- O cliente digita o código no carrinho. `api/validar-cupom.js` mostra o desconto (limite de 20 conferências por IP a cada 10 min, para ninguém adivinhar códigos) e `api/criar-pedido.js` **confere de novo e soma o uso na mesma transação** do pedido.
- Pedido cancelado (pelo restaurante ou pelo cliente) **devolve o uso** do cupom.
- Cupons são privados; o restaurante edita as regras mas não consegue alterar o contador de usos (só o servidor).

## Etapa 8 — Conta do cliente (Google) e dados para análise

- **Login Google obrigatório para pedir.** Se o link for aberto dentro do Instagram, WhatsApp ou Facebook (navegador embutido, onde o Google costuma bloquear o login), o cardápio, a praça e o carrinho mostram o aviso para abrir no navegador (Chrome/Safari) pelos três pontinhos/compartilhar, com botão de copiar o link da entrada do site, sem o carrinho (`js/nao-perder-pedido.js` + `js/aviso-navegador.js`). `js/cliente-auth.js` usa um app Firebase separado ("cliente"), então a sessão do cliente não derruba a do dono no mesmo navegador. O servidor (`api/_comum.js › clienteDaRequisicao`) só aceita token do provedor `google.com` com e-mail verificado; guarda no pedido só o `clienteUid` (sem e-mail nem nome do Google).
- **Meus pedidos** (`/meus-pedidos`): lê o índice privado `clientes/{uid}/pedidos/{id}`, gravado só pelo servidor ao criar o pedido (sem telefone nem endereço).
- **Dados para análise, sempre opcionais e só com consentimento marcado no carrinho:** bairro, faixa etária (só maiores de 18) e como conheceu o restaurante. O servidor ignora tudo se `consentimento` não for `true`. Dia da semana, horário e combinações de produtos são calculados dos próprios pedidos.
- Os números entram no **resumo diário** quando o pedido é **entregue** e aparecem em `/painel/dashboard` (dias da semana, combinações, perfil). O restaurante vê contagens somadas, não a ficha de cada cliente.
- **Limites:** além de telefone e IP, por conta Google (5 pedidos a cada 10 minutos e no máximo 2 pedidos "novos" aguardando resposta do restaurante ao mesmo tempo).
- `privacidade.html`: aviso de privacidade (texto inicial do beta; revisar antes de abrir ao público).
- Pagamento continua **na entrega ou na retirada** (dinheiro, cartão na maquininha, Pix). Pagamento online é uma etapa futura.

## Configuração necessária (uma vez, pelo celular)

1. Firebase → Authentication → Sign-in method: ative o **Google** (clientes **e** dono entram por ele). Em Settings → **Authorized domains**, confira o endereço do site.
2. Firebase → Configurações do projeto → Contas de serviço → **Gerar nova chave privada**. Na Vercel → Settings → Environment Variables, crie `FIREBASE_SERVICE_ACCOUNT` (conteúdo inteiro do JSON) e `SITE_URL` (ex.: `https://deufome.vercel.app`). Faça um novo deploy. **A chave dá acesso total ao banco: nunca coloque no GitHub nem em mensagens.**
3. Abra `/painel`, toque em **Entrar com o Google** e preencha **Cadastrar o restaurante** (já dá para informar o endereço e ligar a retirada no balcão; depois ajusta em Configurações). **Se o primeiro acesso já foi feito** numa versão anterior, as regras novas do `firestore.rules` (que liberam gravar `endereco`/`aceitaRetirada` nas Configurações) precisam ser **publicadas à mão** no Firebase Console → Firestore → Regras, senão salvar as configurações com retirada falha. O sistema cria o restaurante, grava a sua conta como a do dono, tenta **criar o banco Firestore** (se ainda não existir) e **publicar o `firestore.rules`**. Se o Google não permitir algum desses dois, o aviso na tela diz o que fazer no Console (Firestore Database → Criar banco de dados, modo produção; depois Regras → colar o `firestore.rules` → Publicar).
4. Cadastre categorias e produtos no painel e ligue "Aceitando pedidos agora".

> Cuidado: quem fizer o primeiro acesso vira o dono. Faça-o logo depois do deploy. Depois disso `/api/instalar` responde 409 e a tela de cadastro some.

## Como testar (sem terminal)

1. Abra `/diagnostico` **sem login**: os três testes de bloqueio devem dar OK. Depois entre com a conta do dono e com uma conta Google comum.
2. **Praça pública:** abra `/` em aba anônima. Deve listar os restaurantes ativos.
3. **Pedido:** com o restaurante aberto (botão "Aceitando pedidos" ligado e dentro do horário), adicione produtos, vá em `/carrinho`, preencha e envie. Você deve cair em `/pedido?...` com o status "Pedido recebido".
4. **Painel:** em outra aba, entre no `/painel/pedidos` com a conta do restaurante. O pedido aparece sozinho. Avance o status e veja a página do cliente mudar.
5. **Segurança:** em um carrinho, pause o produto no `/painel` e tente enviar: deve recusar e tirar o item do carrinho. Confira também que `/pedido?r=...&p=` com um código inventado mostra "Pedido não encontrado".
6. Para conferir uma regra isolada, use o **Rules Playground** no Console do Firebase.
7. **Testes automáticos das regras** (precisam de Java e Node): `cd tests && npm install && npm test`. Eles sobem o emulador do Firestore e conferem pedido privado, acompanhamento público, custos e cupons privados, contador de usos protegido e aparelhos de push. Rode antes de publicar qualquer mudança em `firestore.rules`.
8. **Testes das funções `/api`** (sem emulador, só Node 22): `npm install && npm test`. Usam um Firestore falso em memória e conferem criar pedido, preço adulterado, cupons (limite, devolução ao cancelar), resumo diário e custos. **Não** conferem as regras de segurança (isso é o item 7).
   Também há `tests/simulado.test.mjs`: um dia inteiro de restaurante (pedidos, cupons, cancelamentos, tentativas de fraude) conferido contra o dashboard.
9. **Testes automáticos no GitHub** (`.github/workflows/testes.yml`): a cada envio para o `main`, o GitHub roda os testes das funções **e** das regras (com emulador e Java). Veja o resultado na aba **Actions** do repositório; não precisa instalar nada.

## Favoritos e Indicação (abas do cliente)

- **Favoritos** (`/favoritos`): o cliente toca no coração ♡ ao lado de um lanche no cardápio. A lista fica só no aparelho (localStorage, `js/favoritos.js`); a aba mostra preço e disponibilidade de agora e tem botão Adicionar.
- **Indicação** (`/indicacao`): cada cliente (login Google) tem um link `/?ref=CODIGO`. O amigo faz o **primeiro pedido** pelo link; quando o restaurante marca o pedido como **entregue**, quem indicou ganha pontos. **1 ponto = R$ 0,01**; no carrinho os pontos abatem até X% dos produtos.
- **Liga/desliga e valores** no painel: `/painel/indicacao` (documento `restaurantes/{id}/config/indicacao`: `ativa`, `pontosPorIndicacao`, `percentualMaximo`, `pedidoMinimoCentavos`, `limiteIndicacoes`). Sem o documento, o programa fica **desligado**.
- Regras (todas no servidor: `api/_indicacao.js`, `api/criar-pedido.js`, `api/atualizar-status.js`, `api/cancelar-pedido.js`): não vale indicar a si mesmo; só o primeiro pedido da conta; pedido mínimo; limite de indicações pagas por pessoa; pedido cancelado não gera pontos; pontos gastos num pedido cancelado voltam ao saldo; reenvio do pedido não gasta duas vezes.
- Dados: `restaurantes/{id}/pontos/{uid}` (saldo, ganhoTotal, usadoTotal, indicacoesPagas, pendentes) e `codigosIndicacao/{codigo}` — **só o servidor** lê e grava (negados no `firestore.rules`). `/api/indicacao` entrega ao cliente o que ele pode ver.
- Limitação conhecida: o servidor não consegue saber se duas contas Google são da mesma pessoa. O pedido mínimo, o "só o primeiro pedido" e o limite por pessoa reduzem o abuso; confira os pedidos no painel (aparece "Primeiro pedido por indicação").

## Fluxo de cadastro

1. O dono entra em `/painel` com o Google e preenche o cadastro (primeiro acesso, uma vez).
2. Depois, `/painel` mostra Configurações, categorias e produtos; `/painel/pedidos` recebe os pedidos.
3. Para trocar o dono ou desativar o restaurante, edite `config/gestor` ou `ativo` direto no Console do Firebase.

## Estrutura Firestore

- `restaurantes/{restauranteId}` — dados gerais e configurações (criado só pelo servidor; `ativo` só se muda pelo Console). Leitura pública só se `ativo == true`.
- `restaurantes/{restauranteId}/categorias/{categoriaId}` — categorias do cardápio (`nome`, `ativo`, `ordem`). Leitura pública só das ativas.
- `restaurantes/{restauranteId}/produtos/{produtoId}` — produtos: `nome`, `descricao`, `precoCentavos`, `categoriaId`, `disponivel`, `ativo` (falso = arquivado). Leitura pública só dos ativos.
- `restaurantes/{restauranteId}/pedidos/{pedidoId}` — pedidos (criados e alterados só pelo servidor): `numero`, `tipo` (`entrega` ou `retirada`; ausente em pedidos antigos = entrega), `status`, `itens` (nome, preço base, preço final da linha, opções escolhidas e custo copiados), `subtotalCentavos`, `descontoCentavos`, `cupom`, `taxaEntregaCentavos`, `totalCentavos`, `custoTotalMicro`, `cliente`, `entrega` (vazia na retirada), `enderecoRetirada` (só na retirada), `pagamento`, `observacao`. **Só o gestor lê.** O restaurante guarda `endereco` e `aceitaRetirada` (ausentes = retirada desligada).
- `restaurantes/{restauranteId}/ingredientes/{id}` e `receitas/{produtoId}` — custos (**privados**). `cupons/{CODIGO}` — cupons (**privados**; `usos` só o servidor altera). `resumos/{AAAA-MM-DD}` — resumo diário somado pelo servidor (o restaurante só lê).
- `restaurantes/{restauranteId}/acompanhamento/{pedidoId}` — versão pública do pedido, sem dados pessoais (`numero`, `status`, `primeiroNome`, `itens` com nome/quantidade/subtotal, valores, `pagamento`, `motivoCancelamento`). Criada junto com o pedido; o cliente lê só pelo ID (sem listagem) e o painel atualiza o status nos dois documentos no mesmo lote.
- `restaurantes/{restauranteId}/dispositivos/{token}` — aparelhos do restaurante que recebem push. O painel cadastra e remove; só o servidor lê.
- `restaurantes/{restauranteId}/contadores/pedidos` e `_limites/{hash}` — uso interno do servidor (negados ao navegador).

As regras negam as coleções antigas e qualquer caminho não listado.

## Limites das regras

Preço até R$ 10.000,00, taxa de entrega até R$ 1.000,00, horários no formato `HH:MM` (abertura maior que fechamento significa que fecha no dia seguinte), `criadoEm`/`atualizadoEm` presos ao horário do servidor, produto só com categoria existente. Restaurantes nunca são apagados pelo app (desative em vez de excluir) e produtos nunca são apagados pelo navegador (só arquivados). Pedido nunca é apagado nem alterado pelo navegador: o status muda pelo servidor, seguindo o andamento válido (novo, preparando, saiu para entrega, entregue; cancelar até sair entregue).

## Segurança e limites desta versão

- Há um só gestor: o UID em `config/gestor` (gravado no primeiro acesso; só o servidor escreve). Para trocar o dono, apague esse documento e o restaurante pelo Console e refaça o primeiro acesso, ou edite o campo `uid`.
- Variável opcional na Vercel: `SITE_URL` (ex.: `https://seu-site.vercel.app`). Quando existe, o link dos avisos push usa sempre ela, sem depender de cabeçalhos da requisição.
- Controle de abuso: os documentos de `_limites` têm o campo `expiraEm`. No Firebase Console > Firestore > TTL, crie uma política para a coleção `_limites` no campo `expiraEm` e o banco apaga esses documentos sozinho.
- Os códigos de acompanhamento e de indicação são derivados (HMAC) da `private_key` da conta de serviço. Se você trocar essa chave, os códigos de indicação novos mudam; pedidos já criados continuam funcionando.
- Cupom: só as conferências que falham contam no limite de 20 por IP a cada 10 minutos; conferir um cupom válido (ao mudar a quantidade no carrinho) não gasta esse limite.
- O documento público do restaurante inclui o campo `criadoPor` (UID do dono). Não coloque dados privados nele.
- **Pedido:** quem tem o link do pedido vê só o acompanhamento (itens, valores, status e primeiro nome), nunca telefone nem endereço. O código tem 32 caracteres, gerado pelo servidor e impossível de adivinhar, mas não compartilhe o link publicamente. Pedidos criados antes dessa versão mantêm o código antigo (de 24 caracteres) e continuam funcionando.
- **Pedidos antigos** (criados antes do acompanhamento público) não têm a versão pública: o cliente deles não vê mais o andamento, e o painel atualiza só o pedido completo.
- Limites contra abuso: 5 pedidos por telefone e 12 por IP a cada 10 minutos, no máximo 15 pedidos "novos" parados em 30 minutos, e 20 conferências de cupom por IP a cada 10 minutos. **Não há captcha**: um trote com telefones diferentes ainda é possível (veja `PLANO-PAGO.md`).
- Cada cupom pode ser usado várias vezes pela mesma pessoa; não existe "um uso por telefone" nesta versão. Use o limite total de usos para controlar o custo.
- Os preços do carrinho no aparelho servem só para exibição: o servidor recalcula tudo.
- A chave `FIREBASE_SERVICE_ACCOUNT` fica somente na Vercel.

## Estrutura principal

- `index.html` — Praça de alimentação (pública).
- `restaurante.html` — Cardápio público (`/restaurante?r=ID`).
- `carrinho.html` — Carrinho e finalização.
- `pedido.html` — Acompanhamento do pedido.
- `painel/` — Painel do restaurante (`painel/pedidos.html` = pedidos recebidos).
- `diagnostico.html` — Testes de configuração, regras e isolamento.
- `api/criar-pedido.js` — Função serverless que cria o pedido (preço calculado no servidor).
- `css/` — `base.css`, `painel.css`, `cliente.css`, `pedidos.css`.
- `js/` — `firebase-config.js`, `utils.js`, `cliente.js`, `carrinho.js`, `praca.js`, `restaurante.js`, `carrinho-pagina.js`, `pedido.js`, `pedidos-painel.js`, `restaurante-unico.js`, `painel.js`, `diagnostico.js`.
- `package.json` — dependência `firebase-admin` da função.
- `firestore.rules` — Regras de segurança. `firebase.json` e `firestore.indexes.json` — deploy das regras e emulador.
- `tests/` — Testes: das regras no emulador (`regras.test.mjs`, `package.json` próprio) e das funções `/api` e cálculos, sem emulador (`npm test` na raiz).
- `api/atualizar-status.js` (status pelo restaurante), `api/cancelar-pedido.js` (cancelamento pelo cliente, botão em `/pedido`), `api/validar-cupom.js`.
- `api/_comum.js`, `api/_id-pedido.js`, `api/_status.js`, `api/_status-regras.js`, `api/_cupom.js` — utilidades, código público do pedido, resumo diário e regras de cupom (o `_` impede a Vercel de expor como endereço).
- `painel/custos.html`, `painel/cupons.html`, `painel/dashboard.html` — custos, cupons e resultados. `js/custos.js`, `js/custo-calculo.js`, `js/cupons.js`, `js/dashboard.js`, `js/dashboard-calculo.js`.
- `CHECKLIST-BETA.md`, `PLANO-PAGO.md` — roteiro do beta e o que muda ao ativar o plano pago.
- `js/cliente-auth.js`, `meus-pedidos.html`, `js/meus-pedidos.js`, `privacidade.html` — login Google do cliente, histórico e aviso de privacidade.
- `js/nao-perder-pedido.js` (lógica pura testada em `tests/nao-perder-pedido.test.mjs`), `js/aviso-navegador.js` — detecção de navegador embutido, aviso de abrir no navegador e decisão do alerta sonoro repetido do painel.
- `vercel.json` — Cabeçalhos de segurança (CSP sem script inline), URLs limpas e região das funções (`gru1`, São Paulo).

> As páginas públicas usam caminhos absolutos (`/js/...`, `/css/...`), que funcionam com `cleanUrls` e sem barra final. O painel `painel/` carrega os scripts com `../js/...`, e os links para `/painel/pedidos` são absolutos pelo mesmo motivo.

## Design (neuromarketing/neurocolor com base)

Entrada animada do cliente: ao abrir o app, movimento circular como água formando o nome "deu fome" (~2 s, toque pula, uma vez por sessão, respeita `prefers-reduced-motion`; painel da cozinha sem animação).

Base pesquisada em 30/12/2026 (relatório fora do repo): o que tem evidência é foto real e apetitosa, tela entendida em segundos, preço total claro, um botão principal óbvio e confiança — não existe cor mágica nem percentual de venda por cor. Paleta da marca (laranja `#F56A12`, creme, café) mantida; laranja saturado só em superfície grande/logo/alerta, nunca texto pequeno (branco sobre ele = 3,0:1). Botão principal usa `#BF4A05` (branco 5,0:1, WCAG AA), hover `#A83E03` (6,3:1); texto café/creme 14,8:1, suave 5,7:1, verde de texto `#146C3C`. Tokens e contrastes comentados em `css/base.css`. Um CTA dominante por tela (enviar fixo com total no carrinho), restaurantes/cardápio antes do login (login só para enviar), status sempre palavra+ícone (nunca só cor — daltonismo), alvos de toque ≥44px, foco visível e `prefers-reduced-motion` respeitado. **Não fazer:** escassez/cronômetro falso, prova social inventada, foto falsa ou de IA, preço escondido, extra pago pré-marcado sem o cliente perceber.
