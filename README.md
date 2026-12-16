# Via (novo) — app de corrida, estilo TruHail

App de corrida **novo, do zero e separado do Via** (não mexe no Via nem no
banco dele). Marca "Via" (mesma marca do app antigo, mas código novo e separado), para Boituva/SP, com os comandos
do TruHail: tarifa negociada/contraproposta, código de embarque, categorias,
despacho automático para o motorista mais próximo, painel admin com mapa ao
vivo, Pix/cartão/dinheiro, carteira do motorista e chat no app.

## Como rodar (grátis, sem mensalidade)

Só Node.js 22+ — **nenhuma dependência npm**. O servidor usa só módulos
embutidos (`node:http`, `node:sqlite`, `node:crypto`).

```bash
cd novo-app-corrida
node server.js
# abre http://localhost:3000
# outra porta: PORT=8080 node server.js
```

Banco SQLite próprio: `app.db` nesta pasta (criado sozinho na 1ª vez).
Mapa: Leaflet + OpenStreetMap (sem chave de API). Rota de rua real via
OSRM (grátis); se o OSRM falhar, usa estimativa (linha reta × 1,3).
Endereço: busca e reverso via Nominatim/OpenStreetMap (sem chave).

## Os 3 lados (mesmo sistema, painéis separados)

- **Passageiro:** cadastro (nome, CPF, telefone, foto), origem pelo GPS com
  endereço de rua real, destino digitado com sugestões, preço ANTES de pedir,
  tela "Escolher uma viagem" com categorias, código de embarque de 4 dígitos,
  chat com o motorista (sem mostrar telefone), avaliação por estrelas.
- **Motorista:** cadastro (nome, telefone, e-mail + senha, CPF, CNH, carro,
  placa, CRLV e foto do carro), login por e-mail OU telefone + senha
  (senha com scrypt+salt, nunca devolvida na API), sessão salva no celular,
  admin precisa aprovar antes de ficar online, online/offline com GPS ao
  vivo (atualiza a cada 4 s), oferta toca (som + vibração) com contagem de
  30 s, carteira com recarga e histórico.
- **Admin:** estatísticas, aprovar/rejeitar motoristas com documentos,
  bloquear/desbloquear passageiros, definir tarifa base e por km, gerenciar
  categorias, mapa ao vivo da frota + calor da demanda (embarques recentes),
  lista de corridas e movimentações, importar motoristas/passageiros por CSV.

## Recursos estilo TruHail

| Recurso | Como funciona aqui |
|---|---|
| Tarifa negociada | Motorista aceita o valor sugerido ou faz contraproposta em 1 toque; o passageiro vê as ofertas e escolhe uma (`POST /api/rides/:id/counteroffer`, `POST /api/offers/:id/accept`) |
| Código de embarque | Cada corrida gera um código de 4 dígitos; a viagem só inicia com o código certo (`POST /api/rides/:id/start` — código errado = 403) |
| Categorias | Econômico (R$ 5,00 + R$ 2,00/km) e Conforto (×1,5). Admin pode criar/editar |
| Despacho automático | O pedido vai primeiro para o motorista online aprovado mais próximo (haversine); sem resposta em 30 s, despacha para o próximo (`POST /api/rides/:id/dispatch-next`) |
| Carteira do motorista | Recarga (Pix registrado), valor da corrida abatido do crédito ao concluir; sem crédito suficiente o aceite é bloqueado (402) |
| Chat no app | Mensagens por corrida, passageiro ↔ motorista, sem expor telefone |
| Emergência | Botões 190 Polícia e 192 SAMU no passageiro e no motorista |
| Pagamentos | Pix, dinheiro e cartão (registrados; sem gateway real) |

## Fluxo da corrida

`pedido → oferta/contraproposta → aceita → motorista a caminho (mapa ao
vivo, ETA) → chegou → código de embarque → em andamento → concluída →
valor abatido do crédito → avaliação mútua (estrelas)`

## Lista completa (v2)

- **Passageiro:** login e-mail/telefone + senha, recuperação por código de 6 dígitos (30 min, sem envio de e-mail — o código aparece no app), favoritos (Casa/Trabalho), motoristas próximos no mapa, compartilhar viagem por link, comprovante por corrida (imprimível), cupons, central de ajuda, denúncia por corrida, exclusão de conta (anonimiza, LGPD).
- **Motorista:** ganhos do dia/semana/mês, navegação até o passageiro (link Google Maps), confirmar chegada/início (código de embarque)/fim, cancelar com motivo, histórico de pagamentos, avaliações recebidas, suporte e notificações.
- **Corridas:** aceite atômico (2º aceite = 409), tempo de resposta registrado, re-despacho após 30 s, motivos de cancelamento, distância/duração no histórico.
- **Financeiro:** comissão do app configurável (padrão 0%), relatórios por dia/pagamento/categoria, valores pendentes, estorno (devolve tarifa + comissão ao crédito).
- **Admin:** totais (passageiros, motoristas online/offline, corridas em andamento/concluídas/canceladas, faturamento, comissão), denúncias, histórico de ações, cupons, configurações gerais. Senha do admin opcional via `ADMIN_PASSWORD` (sem ela, o painel fica aberto como antes).
- **Categorias:** Econômico (1,0x), Conforto (1,5x), SUV (1,8x) e Moto (0,7x); Moto só despacha para motoristas de moto.
- **Extras:** indicação (R$ 5 em cupom para quem indica e para quem usa), corridas agendadas, corridas para terceiros, suporte por mensagens, Política de Privacidade e Termos de Uso no app.
- **Limites honestos:** sem notificações push de verdade (só som/vibração com o app aberto — push real precisa de um serviço de push), sem Pix/cartão automático (precisa de Mercado Pago), sem entregas/frete.

## Teste (dados falsos, já rodado)

```bash
PORT=3101 node server.js   # em um terminal
node test-flow.mjs http://localhost:3101   # em outro
node test-v2.mjs http://localhost:3102     # lista completa (v2)
```

Resultado da última rodada: **22 PASS, 0 FAIL** (test-flow) e **43 PASS, 0 FAIL** (test-v2).

- Motorista cadastrado → aprovado pelo admin → recarga R$ 50 (crédito 5.000)
- Senha errada = **401**; login por telefone OK
- Corrida Centro → Bairro Teste, Boituva: **6,91 km, 13 min, rota OSRM**,
  tarifa sugerida **R$ 18,81** (Econômico: 500 + 200×6,91)
- Despacho automático para o motorista mais próximo (0 km)
- Contraproposta do motorista: **R$ 23,81** → passageiro aceitou
- Código de embarque errado = **403**; código certo (**3879**) iniciou a viagem
- Chat passageiro → motorista OK; avaliação 5★ OK
- Conclusão: crédito **R$ 50,00 → R$ 26,19** (abatidos exatos R$ 23,81)
- 2ª corrida (Conforto, 4,28 km, R$ 20,33) com motorista de crédito R$ 0:
  aceite bloqueado = **402** "Crédito insuficiente"
- Import CSV: 2 passageiros importados; overview final: 2 motoristas,
  3 passageiros, 1 corrida concluída, R$ 50,00 recarregados, R$ 23,81 abatidos

## Mapa 3D (estilo Uber)

Mapa vetorial 3D com **MapLibre GL JS 4.7.1** (grátis, sem chave de API), estilos
do **OpenFreeMap** (`liberty` claro para o passageiro/admin, `dark` escuro para
o motorista): visão inclinada (~60°), prédios em 3D (camada `building-3d`, que
já vem no estilo claro e é criada no escuro), névoa/atmosfera, rota com a
câmera girando na direção da viagem e botões **3D/2D** e **Norte** no mapa. O
mapa do admin também é 3D, com motoristas online e calor da demanda. Se o CDN
do MapLibre não carregar, o app cai para o mapa 2D antigo (Leaflet + OSM) para
o mapa nunca ficar em branco. Limite honesto: Boituva é uma cidade pequena e
tem poucos prédios mapeados com altura no OpenStreetMap, então o 3D aparece
mais nas ruas e construções do centro do que nos bairros — em São Paulo, por
exemplo, os prédios 3D são bem mais densos.

## O que ainda falta / limites (honesto)

- **Sem gateway real de Pix/cartão:** a recarga e o pagamento são só
  registros no app; o dinheiro real precisa ir para a chave Pix do dono
  (igual ao Via hoje). Para Pix automático, falta integrar Mercado Pago.
- **Sem notificações push:** a oferta toca/vibra só com o app aberto.
- **Sem APK na Play Store:** é um PWA instalável pelo navegador; o APK
  precisa de conta de desenvolvedor Google (US$ 25, uma vez) e build Android.
- **Sem entregas/frete:** só corridas de passageiro (o TruHail tem também).
- **Rota:** depende do OSRM gratuito; se ele cair, o preço usa a estimativa.
- **Publicado:** repositório https://github.com/yago08970-source/via-novo e
  Railway https://via-novo-production-91550f18.up.railway.app/ (volume
  persistente `via-novo-db` em `/data`, `APP_DB_PATH=/data/app.db`).

## Ao vivo estilo Uber (v4)

- **Carrinho andando**: o motorista online envia o GPS a cada ~2,5s
  (`POST /api/drivers/:id/position` com lat/lng/direção/velocidade); o
  passageiro acompanha em `GET /api/rides/:id/live` (poll leve a cada 2,5s)
  com o carro SVG animado por interpolação (sem teleportar), girando na
  direção do movimento, rota restante desenhada e câmera seguindo o carro
  (botão 🎯 Seguir; arrastar o mapa desliga o seguir).
- **ETA ao vivo**: "Motorista a X min • Y km", estado "chegando" a menos de
  300 m, "motorista chegou", e durante a viagem "Chegada às HH:MM • faltam
  X min" com barra de progresso. ETA pela rota de rua (OSRM, com cache de
  10s por posição) e fallback por distância/velocidade média.
- **Linha do tempo**: Procurando → A caminho → Chegou → Em viagem →
  Concluída, com cartão do motorista (nome, avaliação, carro, placa),
  código de embarque, chat, compartilhar (link + WhatsApp) e emergência.
- **Preço dinâmico**: quando há mais pedidos aguardando do que motoristas
  online, o preço sobe (admin liga/desliga e define o máximo, padrão 2x);
  o passageiro vê o aviso ⚡ na cotação antes de confirmar (`POST /api/quote`).
- **Paradas**: até 2 paradas no caminho; a rota e o preço incluem as paradas.
- **Cancelamento e espera**: cancelamento grátis nos primeiros minutos
  (admin configura; padrão 2 min, depois taxa padrão R$ 5,00 creditada ao
  motorista); espera no embarque grátis por 2 min, depois por minuto
  (admin configura) somada à tarifa ao concluir.
- **Motorista**: calor da demanda no mapa (botão 🔥), meta do dia com
  progresso, horas online hoje e taxa de aceitação nos Ganhos.
- **Cadastros salvos**: contas, corridas e crédito ficam no SQLite em volume
  persistente (`APP_DB_PATH=/data/app.db` no Railway) e sobrevivem a
  redeploy/restart; a sessão fica salva no aparelho (localStorage), inclusive
  a corrida ativa, então reabrir o app continua logado e acompanhando.
- **PWA instalável**: manifest com ícones (PNG gerado pelo servidor em
  `/icon-192.png` e `/icon-512.png`, sem binário no repo), botão "Instalar
  o Via" quando o navegador oferece, aviso de sem conexão e service worker
  `via-v4` com o shell em cache.

### O que o mapa da Uber usa (e o que usamos aqui)

A Uber usa base de mapas própria sobre dados de provedores (Google/Mapbox/
OpenStreetMap) com trânsito em tempo real e navegação turn-by-turn pagos.
Aqui usamos **MapLibre GL + OpenFreeMap/OpenStreetMap, grátis e sem chave**:
mapa 3D inclinado com prédios, rota de rua real via OSRM e ETA calculado
pela rota. Sem chave paga **não** há trânsito ao vivo nem navegação por voz
dentro do app (o botão de navegar abre o Google Maps). Para isso no futuro:
chave do Google Maps Platform ou Mapbox (exige cartão) — opcional, não
configurado. Push com o app fechado (Firebase) e Pix/cartão automáticos
(Mercado Pago) também continuam pendentes e não são fingidos.

## v5 — app completo estilo Uber/99 (telas de app + tempo real)

- **Telas de app de verdade**: tela de entrada (Passageiro ou Motorista,
  lembrada no aparelho), login/cadastro em tela própria, passageiro com
  navegação inferior (Início/Atividade/Carteira/Conta), motorista escuro
  com navegação inferior (Início/Ganhos/Caixa de entrada/Conta) e admin
  como dashboard com barra lateral, KPIs, gráficos, busca/filtros e
  configurações completas.
- **Tempo real por SSE** (`GET /api/events?role=&id=`): ofertas, status da
  corrida, chat, posição do carro, notificações e avisos do admin chegam
  na hora, sem esperar o poll (que continua como reserva). GPS do
  motorista a cada ~2s, carrinho animado girando na direção, ETA ao vivo.
- **Configurações que afetam o sistema**: tarifa base/por km/mínima,
  categorias e multiplicadores, comissão %, preço dinâmico e máximo,
  taxa/tempo de cancelamento, espera, raio de despacho, tempo de oferta,
  cidade/área, chave Pix do dono, missões e senha do admin (guardada com
  hash; nenhuma resposta da API devolve hash/token).
- **Passageiro**: preço detalhado antes de confirmar (base + km +
  dinâmico − cupom = total), recentes, favoritos, carteira com saldo e
  recarga registrada, dividir tarifa, contatos de confiança, kit de
  segurança, avaliação com tags/comentário, item esquecido, ajuda.
- **Motorista**: ganhos com gráfico por dia e detalhamento por corrida
  (tarifa/comissão/líquido), meta, horas online, aceitação/cancelamento,
  carteira/recarga/extrato/saque registrado, missões com bônus em
  crédito (admin configura; paga de verdade no crédito, 1x/dia),
  documentos com aviso de validade, categorias aceitas, som/vibração,
  app de navegação e modo destino (2 usos/dia, só corridas na direção).
- **Admin**: exportar CSV (corridas/motoristas/financeiro), despacho
  manual, mensagem para todos (broadcast), busca/filtros, relatórios,
  cupons, denúncias/suporte, log de ações.
- **Despacho v2**: motorista mais próximo dentro do raio configurado,
  ocupado fora da disputa, categorias aceitas e modo destino respeitados,
  re-despacho automático após o tempo de oferta configurado.

### Limites honestos (exigem serviço/chave pagos ou conta de desenvolvedor)

- **Trânsito ao vivo**: precisa Google Maps Platform ou Mapbox (cartão).
- **Navegação por voz dentro do app**: precisa SDK pago (Mapbox/Google);
  hoje o botão abre Google Maps/Waze.
- **Push com o app fechado**: precisa Firebase Cloud Messaging + chaves
  VAPID e servidor de push; hoje há notificação no app aberto (SSE +
  Notification API + som/vibração), sem fingir push fechado.
- **Pix/cartão automáticos**: precisa gateway (ex.: Mercado Pago) com
  conta e chaves do dono; hoje Pix/dinheiro/cartão são registrados e a
  recarga/saque são registros para o admin conferir/pagar na chave Pix.
- **APK/Play Store**: precisa conta de desenvolvedor Google (US$ 25) e
  build Android; hoje é PWA instalável pelo navegador.
- **Entregas/frete**: não incluído nesta leva (só corridas de passageiro).

### Apps separados, um sistema só

- `/passageiro` — **Via Passageiro** (PWA instalável próprio, tema claro)
- `/motorista` — **Via Motorista** (PWA instalável próprio, tema escuro)
- `/admin` — **Via Admin** (painel com barra lateral)
- `/` — entrada do Via com os três acessos

Cada app instala como aplicativo diferente no celular (manifest e service
worker próprios por escopo), com sessão separada, mas todos ligados no
mesmo servidor/banco: a corrida pedida no Via Passageiro toca na hora no
Via Motorista (SSE), e posição/ETA/chat/status ficam sincronizados.

## v6 — redesign profissional + linha tracejada + oferta sobre o mapa

- **Linha da rota corrigida**: tracejada verde = trecho até o embarque (e
  prévia da oferta embarque → destino); sólida = rota da viagem. O estado
  das rotas é reaplicado a cada troca de estilo do mapa (claro/escuro), a
  geometria nunca volta vazia (sem OSRM, desenha a linha reta) e a oferta
  do motorista traz coordenadas, passageiro, categoria e tempo até o
  embarque. Marcadores de embarque (ponto verde) e destino (quadrado).
- **Oferta sobre o mapa**: quando toca corrida, o card flutua sobre o mapa
  (bottom sheet estilo Uber Driver) com valor em destaque, anel de
  contagem regressiva, tempo até o passageiro, endereços e botões grandes
  **Aceitar** (verde) e **Recusar** — recusar despacha para o próximo
  motorista (`POST /api/offers/:id/reject`). Corrida ativa do motorista e
  acompanhamento do passageiro (procurando/a caminho) também são overlay
  sobre o mapa.
- **Visual sério**: design system neutro (preto/cinzas/branco, verde Via só
  como destaque), ícones SVG no lugar de emoji, categorias em linhas estilo
  Uber, ganhos com número-herói e grade de estatísticas, admin como
  dashboard SaaS com pills de status. Assets `?v=7` + service worker
  `via-v6` para furar o cache antigo.
- Testes: `test-v6.mjs` (38) + suítes anteriores = 180 PASS, 0 FAIL.

## v7 — Carrinho estilo Waze/Google + layout padrão Uber

- **Carrinho novo** (SVG próprio, sem asset copiado): carro visto de cima com
  carroceria afunilada branca e halo branco, para-brisa e vidro traseiro
  azul-acinzentados com brilho, teto com faixa verde Via, retrovisores,
  4 rodas aparecendo, faróis amarelos na frente, lanternas vermelhas atrás
  e sombra embaixo. Ao vivo e no motorista: 50 px com cone de farol e anel
  pulsante; próximos e frota do admin: 38 px. Rotação pelo menor ângulo,
  interpolação suave; mesmo desenho no fallback Leaflet (`divIcon`).
- **Layout padrão Uber**: mapa herói (68dvh), barra branca "Para onde?"
  flutuando sobre o mapa com botão de agendar, campos de origem/destino
  cinza preenchidos sem borda (ponto-linha-quadrado), sugestões com ícone
  de lugar, categorias em linhas selecionáveis (borda preta 2 px, fundo
  #f6f6f6, lugares + chegada + preço bold), linha de pagamento e botão
  primário preto "Confirmar Via …" fixo. Monocromático: preto/branco/
  cinzas; verde só sinal (online, aceitar, chegou). Motorista: online em
  pill gigante, oferta com valor manchete, uma ação gigante por vez.
  Assets `?v=8` + service worker `via-v7`.
- Testes: `test-v7.mjs` + suítes anteriores (ver relatório da leva).

## Tecnologia estilo Uber (v8)

- **Matching por score**: grade geográfica (~550 m) dos motoristas online, anéis
  de raio expansivos (1→2→4→8→máx. configurado) e score = ETA até o embarque
  (peso maior) + avaliação + aceitação − cancelamento + direção + tempo ocioso
  + fila do ponto. Pedidos simultâneos podem ser atribuídos em lote
  (`POST /api/matching/run-batch`, e um varredor a cada 2 s pega pedidos sem
  oferta) sem duplicar motorista. Toda decisão fica em `match_log` e aparece
  no admin (Operação ao vivo) com o motivo.
- **Surge por zona**: Boituva dividida em células; demanda (pedidos aguardando)
  vs oferta (motoristas online) por célula, com suavização/decay e teto do
  admin. O calor do motorista mostra as zonas com o multiplicador (ex.: 1,50x).
- **ETA aprendido**: cada viagem concluída grava estimado vs real; o fator por
  hora do dia corrige cotações e ETA ao vivo. Admin vê erro médio e fator.
- **Preço fechado**: a cotação gera um token (5 min); confirmar com o token
  trava o preço mesmo se o dinâmico subir depois.
- **Segurança**: escudo durante a corrida (compartilhar ao vivo em
  `/acompanhar/:código`, somente leitura, expira ao concluir; emergência
  190/192 com dados da corrida; contatos de confiança; PIN de embarque),
  gravação de áudio no aparelho (MediaRecorder; o servidor registra só o
  metadado — sem fingir upload), RideCheck (parada longa, desvio grande,
  encerramento longe do destino) com alerta nos dois apps e no admin.
- **Telemetria**: excesso de velocidade (limite configurável, padrão 80 km/h)
  e frenagem/aceleração brusca alimentam o score de direção segura.
- **Passageiro**: pin de embarque arrastável com endereço atualizando,
  sugestões por frequência, espera do motorista em contagem, gorjeta
  pós-corrida creditada ao motorista.
- **Motorista**: calor com multiplicador por zona, previsão de demanda por
  hora, fila do ponto (zona/raio configuráveis, posição na fila), ganhos por
  hora online e relatório semanal.
- **Confiabilidade**: fila offline no cliente (ações de status reenviadas ao
  reconectar), SSE com reconexão e backoff, heartbeat do motorista (sem ping
  > 30 s cai o online, exceto em corrida), aceite/concluir idempotentes.

Limites honestos: trânsito ao vivo e navegação por voz interna precisam de
chave paga (Google/Mapbox); push com app fechado precisa Firebase/VAPID;
Pix/cartão automáticos precisam gateway com conta do dono; APK/Play Store
precisa conta de desenvolvedor Google; checagem criminal/Senatran/Serasa
precisa serviço contratado e consentimento. Nada disso é fingido.
