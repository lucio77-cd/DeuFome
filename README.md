# Deu Fome

Plataforma beta de pedidos para restaurantes de Treze Tílias (SC), construída com HTML, CSS e JavaScript modular, Firebase Authentication, Firestore e Vercel (com uma função serverless para criar pedidos).

## Etapa 1 — Painéis e cardápio

- Navegação do cliente: barra fixa embaixo (Início, Carrinho, Pedidos). Restaurante e administração **não têm link nas telas do cliente**: entre direto por `/painel`.
- O projeto atende **um restaurante só**. Gestores: o Mestre e a conta do dono, identificados pelo UID (`MASTER_UID`, `DONO_UID` em `js/firebase-config.js` e `api/_comum.js`; `isMaster()` e `isDono()` em `firestore.rules` — mantenha os mesmos UIDs nos três lugares). Não há mais `/admin`: o restaurante é criado/ativado/desativado direto no Console do Firebase.
- Área do restaurante (`/painel`): configura nome, taxa, horário e se está aceitando pedidos.
- Cardápio: categorias e produtos. Produto não é apagado: é **arquivado** (e pode ser restaurado), para não perder o histórico dos pedidos. Também dá para **pausar** um produto (indisponível) com um toque.
- Só o Mestre e o dono acessam os painéis. A home leva direto ao cardápio do restaurante (`RESTAURANTE_ID` em `js/firebase-config.js`; vazio = usa o único restaurante ativo).
- Valores monetários armazenados em centavos (inteiros). O campo de preço aceita `12,50`, `12.50` e `1.250,50`.

## Etapa 2 — Praça e cardápio público (sem login)

- Praça (`/`): lista os restaurantes ativos, com selo **Aberto agora / Fechado**, taxa de entrega e horário. Abertos aparecem primeiro.
- Cardápio (`/restaurante?r=ID`): categorias em ordem, produtos com preço e descrição. Produto pausado aparece como **Indisponível**; produto arquivado e categoria inativa não aparecem.
- "Aberto agora" exige o botão **Aceitando pedidos** ligado no painel **e** o horário atual (Brasília) dentro do funcionamento. Aceita a virada da meia-noite (abre 18:00, fecha 02:00). Abertura igual ao fechamento significa 24 horas.
- Restaurantes cadastrados antes da Etapa 1 que não tenham o campo `ativo` não aparecem na praça (o Mestre pode desativar e reativar para gravar o campo).

## Etapa 3 — Carrinho e pedidos

**Cliente (sem criar conta)**
- No cardápio, **Adicionar** põe o item no carrinho (guardado no aparelho). Um restaurante por vez: ao trocar de restaurante, o app pergunta antes de esvaziar o carrinho.
- `/carrinho`: altera quantidades e finaliza com nome, telefone, endereço, referência, observação e forma de pagamento (**na entrega**: dinheiro, cartão na maquininha ou Pix). Nome, telefone e endereço ficam lembrados neste aparelho para o próximo pedido.
- `/pedido?r=RESTAURANTE&p=PEDIDO`: acompanhamento em tempo real (recebido, em preparo, saiu para entrega, entregue ou cancelado). O código do pedido é aleatório e funciona como endereço secreto: quem tem o link vê o andamento, os itens e o valor, **sem telefone nem endereço** (esses ficam só no pedido completo, que só o restaurante lê).

**Restaurante**
- `/painel/pedidos`: pedidos chegando em tempo real, com aviso (mensagem, som se o navegador permitir e contador no título da aba). Botões para avançar o status (`novo → preparando → saiu para entrega → entregue`) ou cancelar. Mostra telefone, link do WhatsApp, endereço, itens, observação, pagamento e troco. **Deixe a página aberta** para receber os pedidos.

**Servidor (`api/criar-pedido.js`)**
- O navegador envia apenas IDs e quantidades. O servidor lê preço, taxa e disponibilidade no Firestore, confere se o restaurante está aberto, calcula o total e grava o pedido com o nome e o preço de cada item copiados (o histórico não muda se o cardápio mudar depois).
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

## Etapa 7 — Resultados (`/painel/dashboard`)

- Período (hoje, 7, 30, 90 dias): faturamento, ticket médio, lucro e margem, pedidos e cancelados, descontos dados, faturamento por dia, mais vendidos, horários de pico, formas de pagamento e cupons usados.
- Lê **só os resumos diários** (poucos documentos), então continua barato mesmo com milhares de pedidos.
- Conta pedidos **entregues**. A margem só considera entregas com custo cadastrado (o painel mostra a cobertura); pedidos antigos à Etapa 4 não têm resumo.

## Etapa 6 — Cupons (`/painel/cupons`)

- Tipos: **porcentagem** (padrão), valor fixo e frete grátis. Opções: pedido mínimo, validade, limite de usos, pausar.
- O desconto vale só sobre os produtos (nunca sobre a taxa de entrega); o frete grátis zera a taxa.
- O cliente digita o código no carrinho. `api/validar-cupom.js` mostra o desconto (limite de 20 conferências por IP a cada 10 min, para ninguém adivinhar códigos) e `api/criar-pedido.js` **confere de novo e soma o uso na mesma transação** do pedido.
- Pedido cancelado (pelo restaurante ou pelo cliente) **devolve o uso** do cupom.
- Cupons são privados; o restaurante edita as regras mas não consegue alterar o contador de usos (só o servidor).

## Etapa 8 — Conta do cliente (Google) e dados para análise

- **Login Google obrigatório para pedir.** `js/cliente-auth.js` usa um app Firebase separado ("cliente"), então a sessão do cliente não derruba a do dono no mesmo navegador. O servidor (`api/_comum.js › clienteDaRequisicao`) só aceita token do provedor `google.com` com e-mail verificado; guarda no pedido só o `clienteUid` (sem e-mail nem nome do Google).
- **Meus pedidos** (`/meus-pedidos`): lê o índice privado `clientes/{uid}/pedidos/{id}`, gravado só pelo servidor ao criar o pedido (sem telefone nem endereço).
- **Dados para análise, sempre opcionais e só com consentimento marcado no carrinho:** bairro, faixa etária (só maiores de 18) e como conheceu o restaurante. O servidor ignora tudo se `consentimento` não for `true`. Dia da semana, horário e combinações de produtos são calculados dos próprios pedidos.
- Os números entram no **resumo diário** quando o pedido é **entregue** e aparecem em `/painel/dashboard` (dias da semana, combinações, perfil). O restaurante vê contagens somadas, não a ficha de cada cliente.
- **Limites:** além de telefone e IP, agora também por conta Google (5 pedidos a cada 10 minutos).
- `privacidade.html`: aviso de privacidade (texto inicial do beta; revisar antes de abrir ao público).
- Pagamento continua **na entrega** (dinheiro, cartão na maquininha, Pix). Pagamento online é uma etapa futura.

## Configuração necessária

1. Em Authentication → Sign-in method, ative **E-mail/senha** (donos de restaurante) e **Google** (clientes: sem isso ninguém consegue enviar pedido). Ao ativar o Google, escolha o e-mail de suporte do projeto.
2. Em Authentication → Users, crie a conta do responsável por cada restaurante. Copie o UID e cole no painel Mestre.
3. **Publique o conteúdo de `firestore.rules`** (`firebase deploy --only firestore:rules`, usando o `firebase.json` do projeto, ou colando em Firestore Database → Regras). Sempre que o código mudar, publique as regras junto. **Ordem importante:** primeiro o deploy do código (Vercel), depois as regras. As regras atuais negam a mudança de status direto pelo navegador; se forem publicadas antes do código novo, o painel antigo para de mudar status.
4. Confira se o UID Mestre em `js/firebase-config.js` (`MASTER_UID`) e em `firestore.rules` (função `isMaster()`) corresponde à conta principal.
5. **Chave do servidor (Etapa 3):** no Firebase Console → Configurações do projeto → Contas de serviço → **Gerar nova chave privada** (baixa um JSON). Na Vercel → Settings → Environment Variables, crie `FIREBASE_SERVICE_ACCOUNT` e cole o conteúdo inteiro do JSON. Depois faça um novo deploy. **Essa chave dá acesso total ao banco: nunca coloque no GitHub nem em mensagens.** Se o pedido falhar com "Servidor sem configuração", a variável está ausente ou inválida.
6. Faça deploy na Vercel e teste antes de divulgar. O `package.json` instala o `firebase-admin` para a função.

## Como testar (sem terminal)

1. Abra `/diagnostico` **sem login**: os três testes de bloqueio devem dar OK. Depois entre com a conta Mestre e com a de um restaurante.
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

1. No Console do Firebase, crie a conta do dono (Authentication, e-mail/senha) e confira que o UID dela é o `DONO_UID` configurado.
2. Crie o documento `restaurantes/{id}` (nome, taxa, horários, `ativo: true`) e, se quiser, cole o `{id}` em `RESTAURANTE_ID`.
3. O dono entra em `/painel/` e administra cardápio e pedidos.
4. Para tirar o acesso, ponha `ativo: false` no restaurante (o dono perde acesso; o Mestre continua).

## Estrutura Firestore

- `restaurantes/{restauranteId}` — dados gerais e configurações (`ativo` só o Mestre altera). Leitura pública só se `ativo == true`.
- `restaurantes/{restauranteId}/categorias/{categoriaId}` — categorias do cardápio (`nome`, `ativo`, `ordem`). Leitura pública só das ativas.
- `restaurantes/{restauranteId}/produtos/{produtoId}` — produtos: `nome`, `descricao`, `precoCentavos`, `categoriaId`, `disponivel`, `ativo` (falso = arquivado). Leitura pública só dos ativos.
- `restaurantes/{restauranteId}/pedidos/{pedidoId}` — pedidos (criados e alterados só pelo servidor): `numero`, `status`, `itens` (nome, preço e custo copiados), `subtotalCentavos`, `descontoCentavos`, `cupom`, `taxaEntregaCentavos`, `totalCentavos`, `custoTotalMicro`, `cliente`, `entrega`, `pagamento`, `observacao`. **Só o restaurante (e o Mestre) lê.**
- `restaurantes/{restauranteId}/ingredientes/{id}` e `receitas/{produtoId}` — custos (**privados**). `cupons/{CODIGO}` — cupons (**privados**; `usos` só o servidor altera). `resumos/{AAAA-MM-DD}` — resumo diário somado pelo servidor (o restaurante só lê).
- `restaurantes/{restauranteId}/acompanhamento/{pedidoId}` — versão pública do pedido, sem dados pessoais (`numero`, `status`, `primeiroNome`, `itens` com nome/quantidade/subtotal, valores, `pagamento`, `motivoCancelamento`). Criada junto com o pedido; o cliente lê só pelo ID (sem listagem) e o painel atualiza o status nos dois documentos no mesmo lote.
- `restaurantes/{restauranteId}/dispositivos/{token}` — aparelhos do restaurante que recebem push. O painel cadastra e remove; só o servidor lê.
- `restaurantes/{restauranteId}/contadores/pedidos` e `_limites/{hash}` — uso interno do servidor (negados ao navegador).

As regras negam as coleções antigas e qualquer caminho não listado.

## Limites das regras

Preço até R$ 10.000,00, taxa de entrega até R$ 1.000,00, horários no formato `HH:MM` (abertura maior que fechamento significa que fecha no dia seguinte), `criadoEm`/`atualizadoEm` presos ao horário do servidor, produto só com categoria existente. Restaurantes nunca são apagados pelo app (desative em vez de excluir) e produtos só são apagados pelo Mestre. Pedido nunca é apagado nem alterado pelo navegador: o status muda pelo servidor, seguindo o andamento válido (novo, preparando, saiu para entrega, entregue; cancelar até sair entregue).

## Segurança e limites desta versão

- O UID Mestre está fixado nas regras e em `js/firebase-config.js`; no cliente ele só mostra/esconde telas.
- As contas gestoras são só duas, fixadas por UID (Mestre e dono). Os UIDs ficam em `firestore.rules`, `api/_comum.js` e `js/firebase-config.js`: se trocar um, troque os três. Use para o dono um e-mail que ele controla (o "Esqueci minha senha" do painel envia o link para ele).
- Variável opcional na Vercel: `SITE_URL` (ex.: `https://seu-site.vercel.app`). Quando existe, o link dos avisos push usa sempre ela, sem depender de cabeçalhos da requisição.
- Controle de abuso: os documentos de `_limites` têm o campo `expiraEm`. No Firebase Console > Firestore > TTL, crie uma política para a coleção `_limites` no campo `expiraEm` e o banco apaga esses documentos sozinho.
- Os códigos de acompanhamento e de indicação são derivados (HMAC) da `private_key` da conta de serviço. Se você trocar essa chave, os códigos de indicação novos mudam; pedidos já criados continuam funcionando.
- Cupom: só as conferências que falham contam no limite de 20 por IP a cada 10 minutos; conferir um cupom válido (ao mudar a quantidade no carrinho) não gasta esse limite.
- O Mestre e o restaurante compartilham a mesma sessão do navegador.
- O documento público do restaurante inclui o campo `criadoPor` (UID do Mestre, que já aparece no código do site). Não coloque dados privados nele.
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
- `vercel.json` — Cabeçalhos de segurança (CSP sem script inline), URLs limpas e região das funções (`gru1`, São Paulo).

> As páginas públicas usam caminhos absolutos (`/js/...`, `/css/...`), que funcionam com `cleanUrls` e sem barra final. O painel `painel/` carrega os scripts com `../js/...`, e os links para `/painel/pedidos` são absolutos pelo mesmo motivo.

## Primeiro restaurante (sem Console)

Entre em `/painel` com a conta do Mestre (`MASTER_UID`). Se ainda não existir restaurante, aparece o formulário **Cadastrar o restaurante** (nome, taxa, horário). Contas que não são do Mestre nem do dono veem o próprio código (UID) na tela, para colocar em `js/firebase-config.js`, `api/_comum.js` e `firestore.rules`.
O Firestore (criar o banco), a publicação das regras e os provedores de login continuam sendo passos únicos no Firebase Console.
