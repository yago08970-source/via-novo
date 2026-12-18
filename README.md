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
Endereço: busca e reverso via Photon/OpenStreetMap (sem chave), Nominatim de reserva.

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

## v9 — MÁXIMO: mapa livre, carro premium e tecnologia além da Uber

Pedido do Yago (2026-12-15): "o carro tá muito feio", "ao aceitar não consigo
ver o mapa porque fica o negócio de iniciar viagem na tela" e "tecnologia mais
avançada que a Uber, o máximo possível".

- **Mapa livre na corrida ativa:** ao aceitar, o painel vira uma **barra
  compacta** no rodapé (máx. 24% da tela) com ETA, destino e o próximo botão
  (Cheguei → código compacto + Iniciar → Finalizar). Detalhes (chat, cancelar,
  segurança) só expandindo pela alça. Passageiro igual. O mapa ganha padding
  para rota e carro ficarem na área visível; **banner de navegação no topo**
  (seta da manobra + distância + rua) e **velocímetro** com alerta.
- **Carro premium novo:** sedã esportivo visto de cima desenhado do zero —
  carroceria grafite metálica com gradiente, cabine de vidro panorâmica com
  reflexo, faixa de LED na frente, barra de luz traseira inteira, rodas com
  aro, sombra suave. Sem halo cartoon, sem anel pulsante. 52px ao vivo,
  36px em próximos/admin, mesmo desenho no fallback Leaflet.
- **Voz (Web Speech API, PT-BR):** motorista comanda sem tirar a mão do
  volante — "aceitar", "recusar", "cheguei", "iniciar", "finalizar",
  "navegar" (botão de microfone + indicador de escuta); aviso falado de nova
  corrida ("Nova corrida, R$ X, Y minutos até o passageiro"); passageiro fala
  o destino. Tudo com toggle nas configurações e fallback gracioso quando o
  navegador não suporta (botões continuam funcionando).
- **Navegação interna de verdade:** instruções passo a passo do OSRM dentro do
  app (próxima curva, nome da rua, distância), guia por voz opcional,
  velocímetro e alerta de velocidade. Google/Waze externo continua opção.
  Sem fingir faixa de rolamento nem trânsito ao vivo.
- **IA de demanda/ganhos:** previsão das próximas 3 horas por zona/hora
  (histórico real quando existe; curva típica de cidade pequena quando não),
  card "onde ganhar mais agora" com melhor zona e surge esperado, otimizador
  de meta (quantas corridas/horas faltam) e dica ao passageiro de "melhor
  hora pra pedir" quando o dinâmico está alto.
- **Rotas alternativas:** OSRM `alternatives=3` — 2–3 opções com tempo,
  distância e preço por categoria; o passageiro escolhe e o preço recalcula
  no servidor pela distância da rota escolhida.
- **Embarque inteligente:** ponto sugerido encaixado na rua mais próxima
  (OSRM Nearest) com distância a pé e "encontre-me aqui"; nota da entrada do
  destino (portão, bloco) vai para o motorista.
- **Confiança/antifraude:** score de risco por corrida (conta nova, madrugada,
  viagem longa, dinheiro, corrida para terceiro, conta sinalizada) visível no
  admin com os motivos; código de embarque continua obrigatório e risco alto
  é sinalizado na oferta. Teleporte de GPS (velocidade implícita > 180 km/h)
  gera flag antifraude e alerta no admin.
- **Acessibilidade:** texto grande, alto contraste (salvos no aparelho),
  rótulos para leitor de tela nos fluxos principais e flag de
  cadeira de rodas/assistência no pedido, visível ao motorista na oferta e
  na corrida.
- **Admin IA:** resumo do dia gerado automaticamente (corridas, faturamento,
  match médio, zonas de surge, alertas, top motoristas), lista de anomalias,
  corridas de risco, sinais antifraude e exportação do resumo em CSV.
- Assets `v10`, service worker `via-v9`, teste novo `test-v9.mjs`.

Limites honestos (continuam): trânsito ao vivo e navegação com faixas exigem
chave paga (Google/Mapbox); push com app fechado exige Firebase/VAPID;
Pix/cartão automáticos exigem gateway com conta do dono; APK/Play Store
exige conta de desenvolvedor; voz depende do navegador/aparelho e de
permissão de microfone. Nada disso é fingido no app.

## v10 — toda a tecnologia possível + layout profissional + zero erros

- **Auditoria/zero erros:** JSON inválido e payload gigante com erro claro (400/413), validação de coordenadas, rate-limit em login/cotação/busca/assistente, erro interno sem vazar detalhe, `GET /api/health` (versão/uptime/banco), erro do cliente reportado para `POST /api/client-error`, anti-XSS (escape) nos templates e no link de acompanhamento, upload de foto com tipo/magic-bytes/teto de tamanho, path traversal bloqueado nos estáticos/uploads, categorias/importação do admin agora passam pela senha do admin quando configurada.
- **Layout:** splash com logo, onboarding de 3 telas por app, tema escuro opcional do passageiro, idiomas PT-BR/EN/ES nas telas principais, animações de sheet/botão, skeleton, count-up, atalhos de PWA nos manifests (Pedir corrida, Entregas, Ficar online, Ganhos).
- **Foto de perfil/veículo:** comprimida no aparelho (canvas) e enviada com teto de 350 KB; selo de veículo elétrico.
- **Ligação no app:** áudio passageiro↔motorista via WebRTC (sinalização por SSE/polling + STUN público), sem mostrar número; se o navegador/rede não suportar, o chat continua.
- **Via Entregas:** encomenda com tamanho/peso, código de coleta e de entrega, foto de comprovação, reusando matching/ETA/preço dinâmico.
- **GPS inteligente:** suavização Kalman + snap-to-road (OSRM Nearest) + precisão exibida.
- **Fidelidade:** pontos por corrida, níveis Bronze/Prata/Ouro, cupom automático (regra no admin: pontos por real, meta e valor do cupom).
- **Assistente Via:** respostas por regra com contexto da corrida (motorista/placa/preço), ações rápidas e escalação para suporte humano registrado.
- **Agendamento inteligente:** recorrência (diária/semana/dias úteis), preço travado, pré-motorista quando houver online e lembrete no app.
- **Admin avançado:** funil pedidos→aceitos→concluídos, demanda por hora, coortes, alertas (segurança/antifraude/erros do app), backup JSON/CSV pelo painel (com senha do admin quando configurada, sem hashes).
- **CO₂:** estimativa por corrida no recibo/conclusão; veículo elétrico com selo e economia estimada.
- Assets `v11`, service worker `via-v10`, teste novo `test-v10.mjs`.

Limites honestos: trânsito ao vivo/faixas de navegação exigem chave paga Google/Mapbox; push com app fechado exige Firebase/VAPID; Pix/cartão automáticos exigem gateway com conta do dono; APK/Play Store exige conta de desenvolvedor; ligação WebRTC depende de microfone/navegador e pode falhar em rede muito fechada sem TURN pago (chat é o fallback). Visual sem screenshot na VM — julgamento final no celular.

## v11 — correção da tela do motorista (print real)

- **Mapa nunca preto:** o véu escuro do onboarding cobria o mapa (z-index 190
  abaixo do sheet/nav) e o estilo dark do OpenFreeMap tem ruas quase pretas
  (`#181818` sobre fundo `#0c0c0c`). Agora: escala de z-index única
  (onboarding 3900, splash 4000, modal 3800, assistente 3700), ruas/rótulos
  do tema escuro clareados, loading "Carregando mapa…", estilo certo desde o
  primeiro frame, fallback automático escuro → claro → Leaflet (erro ou
  watchdog de 8s), `resize` após splash/onboarding/rotação.
- **Splash/onboarding:** splash some sozinho em ~1s (ou no toque); onboarding
  em tela cheia centrado com Pular/Continuar sempre visíveis; quem já viu ou
  está online/em corrida nunca fica preso nele.
- **Controles do mapa:** círculos de 44px só com ícone (3D mantém rótulo
  curto), com `aria-label`/`aria-pressed`.
- **PT-BR:** status/pagamento/veículo traduzidos em toda a UI (nada de
  "approved" cru); cabeçalho do motorista compacto (nome + sublinha).
- **Sem sobreposições:** badge fora do motorista/mobile, idioma/tema dentro
  do topbar, assistente acessível pela Conta (sem FAB sobre sheet/nav).
- Assets `v12`, service worker `via-v11`, versão `11.0.0`, teste `test-v11.mjs`.

## v12 — IA e segurança (clima, impacto, fadiga, identidade, ops)

- **Clima inteligente:** Open-Meteo (grátis, sem chave) para Boituva, cache de
  15 min, fallback honesto sem derrubar o app. Chuva entra na previsão de
  demanda (`rainFactor`); dinâmico de chuva só se o admin ligar
  (`rainSurgeEnabled`, teto configurável) — sugestão sempre visível.
- **Impacto/acidente:** acelerômetro (opt-in, só em corrida) + queda de
  velocidade → "Você está bem?" com 15s → sem resposta ou pedido de ajuda
  alerta o admin com localização, link de acompanhamento e contatos de
  confiança. Incidentes no painel admin.
- **Fadiga:** horas contínuas/hoje/semana, aviso e limite configuráveis,
  pausa com cronômetro que zera a jornada contínua, auto-checagem de sono.
- **Identidade sem biometria:** selfie em 2 quadros com movimento pedido e
  documento (CNH/CRLV/RG) vão para revisão humana do admin — sem
  reconhecimento facial nem template biométrico. Selo de verificado,
  validade do documento e pedido de nova verificação.
- **Chat seguro:** bloqueio de telefone/WhatsApp/e-mail antes da viagem
  (configurável), toxicidade/ameaça/assédio marcados e avisados ao admin,
  sentimento das avaliações por regras no admin.
- **Modo segurança reforçada (opt-in):** preferência por motoristas bem
  avaliados/experientes/verificados no matching (transparente no log),
  código obrigatório, compartilhamento automático, RideCheck mais sensível
  e nota preventiva ao motorista. Nunca infere gênero.
- **IA de operação:** falta de motoristas por zona, sugestão de incentivo
  com aplicação em 1 toque (bônus creditado 1×/corrida na zona), auto-pausa
  de conta com sinais antifraude repetidos, briefing diário com ações,
  previsão de aceitação/risco de cancelamento por oferta e reposicionamento
  inteligente com rota.
- **Manutenção e lucro real:** odômetro alimentado pelas corridas,
  vencimentos óleo/pneu/freio/revisão, custos do veículo, custo/km e lucro
  real (bruto − combustível − manutenção) hoje/semana/mês.
- **Personalização:** destinos/horários frequentes do passageiro, plano de
  turno do motorista e notificações inteligentes (chuva, meta, documento,
  fadiga, dinâmico perto).
- **Socorro por voz (opt-in):** reconhecimento no aparelho/navegador só
  durante a viagem procura frases de socorro e alerta o admin em silêncio;
  a transcrição não é guardada e não há gravação contínua enviada.
- Assets `v13`, service worker `via-v12`, versão `12.0.0`, teste `test-v12.mjs`.

Limites honestos: biometria/reconhecimento facial real e checagem
criminal/Senatran/Serasa exigem serviço contratado (aqui é revisão humana);
trânsito ao vivo exige chave paga; push com app fechado exige Firebase/VAPID;
Pix/cartão automáticos exigem gateway; APK exige conta de desenvolvedor;
ligação WebRTC pode precisar de TURN pago em rede fechada; clima, voz e
acelerômetro dependem de rede/navegador/permissões do aparelho.

## v13 — Modo prático e profissional (estilo Uber)

A tecnologia na prática é o layout: fácil de usar, calmo, profissional.
Uma tela = uma decisão. Mapa manda, sheet só com o próximo passo, no
máximo 1 botão primário visível, texto mínimo. Nada foi removido — o
avançado saiu da superfície e mora atrás de **Opções** (corrida),
**Conta** (lista estilo Uber) e expansíveis fechados.

- **Passageiro:** home = mapa + "Para onde?" + até 2 atalhos
  (favoritos/recentes/sugestões) + nav inferior. Clima vira selinho
  discreto só com chuva. Fluxo em passos: destino → **Ver preços** →
  categorias (preço limpo; detalhamento só na selecionada;
  pagamento numa linha, tocar abre Opções) → **Confirmar** →
  procurando → motorista a caminho (ETA + placa) → viagem →
  avaliação. Parada, cupom, agendar, terceiro, assistência, modo
  seguro, rotas alternativas, salvar favorito e dividir tarifa ficam
  em **Opções**, fechado por padrão.
- **Motorista:** home = mapa + ganho de hoje numa linha + botão grande
  **Ficar online** (online: "Você está online", aguardando corridas).
  No máximo 1 dica contextual fina (chuva ou onde se posicionar).
  Oferta enxuta: valor, tempo até o passageiro, destino,
  **Aceitar/Recusar** — previsão, risco e contraproposta em
  **Mais opções**. Corrida ativa mantém a barra compacta v9.
  Ganhos: número de hoje grande, gráfico e lista; lucro real,
  manutenção, previsão/turno/descanso, desempenho/fila, detalhe por
  corrida e extrato em expansíveis fechados.
- **Contas em lista** (ícone + título + chevron): passageiro —
  Carteira, Fidelidade, Segurança, Via Entregas, Assistente,
  Idioma/tema/configurações, Ajuda; motorista — Veículo,
  Documentos, Modo destino, Configurações, Segurança e identidade,
  Assistente.
- **Admin:** primeira tela = operação ao vivo limpa (KPIs +
  operação + mapa da frota); resumo, gráficos, identidade e
  histórico em **Mais análises**.
- Hierarquia Uber: título 26px bold, secundário cinza, números
  tabulares, primário 56px, alvos 48px+, transições suaves,
  acessibilidade e idiomas mantidos. Regressão do print v11
  (sobreposições, controles 44px, mapa visível) travada por teste.

### Auditoria de toques

- **Pedir corrida: ≤4 toques** a partir da home — tocar no destino
  (ou atalho) → **Ver preços** → categoria → **Confirmar Via …**.
  Origem por GPS/mapa não conta como passo extra de formulário.
- **Ficar online: 1 toque** no botão grande da home do motorista.
- **Aceitar corrida: 1 toque** em **Aceitar** na oferta sobre o mapa.
- Recusar, cancelar, cheguei/iniciar/finalizar: 1 toque cada, sem
  rolar a tela nem abrir menu.

Assets `v15`, service worker `via-v14`, versão `14.0.0`,
teste `test-v13.mjs`. Publicar v12+v13 juntos.

## v14 — padrão visual dos prints reais (motorista + passageiro)

Redesenho visual/UX a partir dos 7 prints do app real no celular do
dono (5 do motorista, 2 do passageiro). Marca continua **Via**;
nenhum asset/nome de terceiro. Funções e APIs preservadas.

**Motorista:** home offline near-black com headline grande da
previsão real de Boituva, card de mapa escuro inset com bolhas
rosa de dinâmico (só com zona quente real; valor = estimativa do
extra sobre a corrida média), **Oportunidades**, pill azul
**Ficar online** e nav de 5 abas (Página inicial / Descubra /
Ganhos / Entrada / Menu). Ficar online abre o mapa com o círculo
azul **COMEÇAR** + banner dourado do nível (**Via Ouro** =
aprovado + identidade verificada; senão Via Prata/Parceiro).
Online: mapa escuro tela cheia, topo com home circular + pill
**◆ Via Ouro ▾** + busca, posição própria como **puck de seta**
(anel branco, centro preto), barra mínima **Você está online**.
Oferta sobre o mapa na hierarquia do print: chips categoria +
**Exclusivo** + **X** recusar, preço enorme, **Est. de R$/km**,
chips avaliação/verificado/bônus real, divisor, timeline
ponto-linha-quadrado com tempos/endereços, **Aceitar** azul com
preenchimento de contagem drenando. Sheet **Recomendado para
você** com linhas, link azul e **FICAR OFFLINE** (círculo
vermelho com mão). Corrida ativa mantém barra compacta + banner
de navegação.

**Passageiro:** home branca em feed, **sem mapa** — Localização
atual / Caixa de entrada, abas **Via / Envios**, pílula
**Para onde?** com **Mais tarde**, card de recentes (miniatura
de mapa + relógio), **Para você** (Viagem / Enviar itens /
Reserve / Promoções), cards de conforto e nav flutuante em
pílula (Início / Opções / Atividade / Conta). Escolher viagem:
mapa claro na metade superior com rota preta grossa e carros
brancos de cima, pílula do destino + voltar circular, aviso
**Preços maiores do que o normal** só com dinâmico real,
categorias com ilustração lateral de carro branco (SVG próprio),
nome + lugares, hora · min, selos com dado real, selecionada
com borda preta grossa, linha de pagamento com ícone verde e
botão preto **Escolher Via …** + botão calendário.

Cores: near-black `#121212`, azul primário `#276EF1`, rosa
dinâmico, vermelho offline, dourado nível; verde Via só em
acentos pequenos. Verificação visual: sem navegador headless na
VM — testes estruturais `test-v14.mjs` + checklist print→Via;
o aceite visual é o print do dono no celular após publicar.

Assets `v15`, service worker `via-v14`, versão `14.0.0`,
teste `test-v14.mjs`.

## v15 — correção dos prints reais (motorista bugado / endereço não vai)

Causas raiz e correções:

- **Passageiro digitava endereço e nada acontecia:** o Nominatim passou a
  bloquear o servidor (HTML "Access blocked"), o JSON estourava e o erro era
  engolido em silêncio. Busca agora usa **Photon** (OSM, sem chave, feito
  para autocomplete, viés Boituva) com Nominatim de reserva, cache de 10 min
  e nunca 500. Origem virou campo digitável com sugestões; os dois campos
  têm sugestões ao vivo (debounce 300 ms), Enter pega a primeira, tocar
  avança para Escolher viagem, e todo estado mostra aviso na tela
  ("Buscando endereço…", "Não achei esse endereço em Boituva…").
  Origem auto-preenche do GPS; "Ver preços" com origem vazia pede o GPS e,
  sem permissão, usa o Centro de Boituva com rótulo claro — nunca beco.
  Conferido ao vivo: "Augusto vicentim" → Rua Augusto Vicentim, Boituva.
- **Corrida ativa empilhada e código cortado:** corrida ativa força a tela
  ao vivo (mapa + cartão), nav flutuante some, formulário/clima/favoritos/
  hábito/timeline somem e o código de embarque aparece grande (40 px)
  dentro do cartão.
- **Barra de ação do motorista invisível:** `#drv-active` morava dentro de
  `#panel-driver`, que vira `display:none` no mapa tela cheia — filho de
  pai escondido some mesmo `position:fixed`. Overlays (corrida, oferta,
  cartão do passageiro) agora moram no `<body>`; ação seguinte é botão
  azul gigante acima da safe-area.
- **Mapa do motorista quase preto:** fundo/ruas/rótulos escuros clareados
  de verdade (fundo `#232b36`, ruas `#5a6675`/`#7c8a9c`).
- **Puck achatado de lado + carrinho duplicado:** puck com
  `pitchAlignment/rotationAlignment: viewport` (sempre circular) e rotação
  compensando o bearing; carro do passageiro idem no pitch; marcador
  duplicado escondido por papel e o próprio motorista fora dos "próximos".
- **Rota de pérolas:** traço grosso visível (`line-dasharray [1.8, 0.55]`,
  largura 7 + casing 11; Leaflet `14 5`).
- **Controles sobrepostos:** zoom +/- embutido removido, atribuição legal
  mínima no canto oposto, botão 3D some no motorista (máx. 3 círculos,
  sem círculo vazio), velocímetro menor acima da barra de ação e pitch de
  navegação 60° → 45°.

Assets `v16`, service worker `via-v15`, versão `15.0.0`,
teste `test-v15.mjs` (35 checks; total 577 PASS, 0 FAIL).
Verificação visual: sem navegador headless na VM — o aceite é o novo
print do dono no celular após publicar.

## v16 — telas internas padrão Uber (prints reais do motorista e do passageiro)

Motorista (escuro): aba **Menu** com foto/iniciais + selo dourado do nível,
nome e avaliação, itens grandes **Indicações, Descubra, Via Pro, Carteira,
Conta** e, abaixo do divisor, **Ajuda** e **Dicas e informações**.
**Perfil** (toque na foto/nome): card com anel dourado e selo do nível,
"Ver perfil público", cards 2 colunas de **Viagens** (avaliação, cancelamento,
aceitação, com selo **✓ Via Pro** quando dentro da meta), **Entregas**
(cancelamento/aceitação/satisfação/pontualidade, `--` sem dado), **Relatórios**
e **Destaques da trajetória** (total, tempo no Via desde o cadastro, viagens,
entregas). **Conta**: Veículos (modelo/placa reais) e lista completa
(Portal de oportunidades, Documentos, Repasse de ganhos, Informações fiscais,
Gerenciar conta do Via, Editar endereço, Sobre, Seguro, Privacidade,
Configurações do app), **Trocar conta** e **Sair** em vermelho.
**Carteira**: saldo enorme, pill **⚡ Transferir**, repasses reais e forma de
repasse com chave Pix **mascarada** (nunca inteira na API). **Via Pro**:
nível atual, metas (avaliação ≥4,8, aceitação ≥70%, cancelamento ≤15%,
identidade) com progresso real e benefícios existentes. Badge de não lidas
na aba **Entrada**. Endpoint novo `GET /api/drivers/:id/profile-stats` —
todas as taxas calculadas das corridas/ofertas reais; sem dado = `null`
(`--` na tela), nunca número inventado.

Passageiro (branco): **Conta** com nome grande, chips de avaliação e
Verificado/Não verificado reais, avatar à direita, grade 2×2
**Ajuda/Carteira/Segurança/Mensagens**, cartões **Via Fidelidade** (pontos/
nível reais), **Checagem de segurança** com anel X/6 real (PIN, contato de
confiança, compartilhar, emergência, verificação, modo seguro), **CO₂**
estimado das viagens reais e **Traga amigos** (indicação real), lista completa
(Família, Configurações, Idosos com selo Novidade, Enviar um presente,
Contatos, Ganhe dinheiro dirigindo, Grupos salvos, Perfil Corporativo, Via
para Empresas, Vantagens de parceiros, Gerenciar conta do Via, Jurídico) e
versão no rodapé. Endpoint novo `GET /api/passengers/:id/account-summary`.
Linhas sem serviço externo abrem tela honesta simples.

Assets `v17`, service worker `via-v16`, versão `16.0.0`,
teste `test-v16.mjs` (25 checks; total 602 PASS — v8 batch é flake de timing
pré-existente, 34/34 ao repetir).

## v17 — caça a bugs com teste visual real (Chrome headless)

Simulação E2E andando no mapa (passageiro + motorista em duas páginas
headless 390×844, GPS simulado ao longo da rota) com screenshots em
`qa-v17/` (não vai no push). Bugs achados e corrigidos:

- **Cartão de corrida antiga grudado** no Escolher viagem (print do
  usuário): `pollLive` redesenhava cartão/alerta de corrida
  concluída/cancelada e `rideId` nunca limpava. Agora estado terminal
  limpa overlay/código/chat/rota, avaliar volta pra home limpa e nova
  busca nunca herda resíduo (`clearPassengerRideState`).
- **Clique no mapa do motorista sem corrida** desenhava linha: toque só
  marca origem/destino no passageiro; tracejada só com oferta/corrida.
- Onboarding do motorista com título/Pular brancos no branco; categorias
  desalinhadas; chat espiando sob o cartão; "Nenhuma oferta" vazando no
  passageiro; banner de navegação só no motorista.
- Revisão final dos screenshots: onboarding não aparece mais no
  admin/entrada (só motorista/passageiro), ícone Viagem e arte Via
  Conforto sem corte, texto solto "Fique online…" fora do Menu, km da
  oferta com 1 casa (1,1 km) e plural de CO₂. Simulação completa OK:
  pede → oferta → aceita → GPS andando (ETA 3 min/1,6 km) → cheguei →
  código → viagem andando (chegada 2 min) → finaliza → avalia 5 → home
  limpa → nova busca sem cartão velho → cancelamento limpo.
  **626 testes PASS, 0 FAIL** (602 antigos + 24 em `test-v17.mjs`).

Assets `v18`, service worker `via-v17`, versão `17.0.0`, teste
`test-v17.mjs`.

## v18 — carro preto teto branco + toque de chamada em loop
- Passageiro: marcador top-down realista PRETO brilhante com teto BRANCO (correção do usuário sobre o print Uber), vidros escuros com reflexo, sombra suave, 54px ao vivo/40px próximos, sem faixa/cone/halo; rota preta grossa (7) com casing branco (11) no mapa claro.
- Procurando: sheet "Localizando o motorista parceiro", barra de progresso azul animada, card Detalhes de Via {categoria} + "Espere no local de partida no endereço {origem}", selo de pagamento verde, cancelar acessível.
- Motorista: toque de chamada próprio (WebAudio gerado, melodia mi-sol-mi-dó) tocando SEGUIDO em loop de 1,6s enquanto a oferta estiver na tela, com vibração repetida; para ao aceitar/recusar/expirar/cancelar/offline; desbloqueio no ficar online/COMEÇAR; config liga/desliga + volume (padrão ligado, 80).
- QA: qa-v18/01-carro-preto-teto-branco.png (render SVG; Chrome headless bloqueado pela política WebGL do Hatch), log de toque start/stop simulado no test-v18. 666 testes PASS. Assets v19, SW via-v18, health 18.0.0.

## v19 — catálogo de veículos populares + tela Veículos (sobre a v18 local)
- Catálogo embutido (`GET /api/vehicles/catalog`): **22 marcas, 118 modelos**
  populares no Brasil (VW, Fiat, Chevrolet, Hyundai, Toyota, Honda, Renault,
  Nissan, Jeep, Ford, Peugeot, Citroën, Mitsubishi, Kia, Caoa Chery, BYD,
  GWM, Suzuki, Subaru, BMW, Mercedes-Benz, Audi), cada um com carroceria
  (hatch/sedan/SUV/picape/van), lugares, categoria sugerida e anos
  aproximados clampados em **2012–2026**; 14 cores com hex.
- "Foto": ilustração própria SVG 3/4 por carroceria pintada na **cor real**
  do carro (sem foto de fabricante), fundo escuro no motorista e claro no
  passageiro. Amostras em `qa-v19/` (não vão no push).
- Cadastro/edição: seletor **Marca → Modelo → Ano** (filtrado pelo modelo)
  **→ Cor → Placa**, com prévia da ilustração; salva
  `vehicleBrand/Model/Year/Color` + tabela `driver_vehicles` (migração
  aditiva; cadastro antigo `carModel` texto continua e ganha veículo via
  backfill que reconhece modelo/cor, ex.: "HB20 branco" → Hyundai HB20).
- Tela **Veículos** (Conta → Veículos) padrão print: voltar, título, botão
  **Adicionar**, ilustração grande na cor, "ANO Marca Modelo", placa,
  "Viagens + Entrega", **Gerenciar veículos**, card de oportunidades e
  "Mais formas de ganhar". Adicionar segundo veículo e trocar o ativo
  (endpoints `GET/POST /api/drivers/:id/vehicles`,
  `POST .../vehicles/:id` editar, `POST .../vehicles/:id/activate`).
- Passageiro: cartão do motorista com ilustração na cor +
  "Marca Modelo Ano · cor" + placa em selo (corrida ativa e avaliação;
  `/live` manda `driver.vehicle`). Admin lista veículo completo e busca
  por marca/modelo/ano/cor.
- **734 testes PASS, 0 FAIL** (666 antigos + 68 em `test-v19.mjs`), cada
  suíte com servidor/banco frescos (v12 mock chuva, v15 mock geocode);
  persistência conferida com restart. Assets `v20`, SW `via-v19`,
  health `19.0.0`. Publicação junta v18+v19 com aprovação do Yago.

## v20 — acompanhar profissional + corrida ativa abre sozinha
- `/acompanhar/:code` refeita (`public/acompanhar.html`): mapa claro
  aproximado (zoom de rua) seguindo o motorista a cada ~2,5 s, botão
  recentrar/seguir (arrastar pausa o seguimento), carro **preto com teto
  branco** andando/girando com interpolação, rota preta grossa com casing
  branco + pinos de embarque/destino.
- Sheet padrão Uber: título dinâmico em PT ("Motorista a caminho",
  "Motorista chegou", "Em viagem", "Viagem concluída"), ETA grande
  (min/km ou chegada HH:MM), progresso, motorista (foto/iniciais, nome,
  nota), veículo (foto/ilustração na cor, marca/modelo/ano/cor, placa em
  selo), origem→destino, categoria/pagamento/valor. Zero inglês cru.
- `/api/share/:code` devolve o mesmo payload ao vivo dos apps
  (`livePayload` compartilhado), sem código de embarque/risco; ao concluir
  expira **410** com `summary` e a página mostra o resumo da viagem.
- Passageiro logado com corrida ativa (qualquer estado, mesmo criada fora
  do aparelho) abre direto na tela ao vivo; motorista é puxado pra tela do
  mapa ao receber oferta/corrida ativa (1x por oferta/corrida).
- **758 testes PASS, 0 FAIL** (734 antigos + 24 em `test-v20.mjs`; v8
  flake de batch passou ao repetir, v15 com mock geocode); QA visual em
  `qa-v20/` (Chrome headless bloqueado pela política WebGL — renders
  estruturais, aceite é o print do Yago). Assets `v21`, SW `via-v20`,
  health `20.0.0`. Não publicada sem aprovação.

## v21 — foto REAL de todos os veículos
- 118/118 modelos do catálogo com foto real da Wikipedia/Wikimedia Commons
  (licenças livres) em `public/vehicles/<marca>-<modelo>.jpg` (~8,5 MB total),
  créditos completos em `public/vehicles/credits.json`.
- Cartão do passageiro, tela Veículos, prévia do cadastro e /acompanhar
  mostram a foto real do modelo + placa/cor/modelo; desenho só como reserva
  se a foto falhar. Crédito discreto "Foto: Wikimedia Commons".
- Assets v22, SW via-v21, health 21.0.0. Testes: test-v21.mjs.

## v22 — carro na rota + foto recortada na cor cadastrada
- Marcador do motorista (passageiro, motorista e `/acompanhar`) com **snap à
  geometria da rota ativa**: projeção no segmento mais próximo, heading pela
  direção da rota e interpolação **ao longo da polilinha** (vira nas esquinas,
  sem cortar quarteirão). GPS a mais de 60 m da rota mostra a posição real.
- Foto do veículo vira **cutout real sem fundo**: os 118 modelos recortados
  das fotos Wikimedia (rembg/isnet + alpha matting, WebP transparente 800 px,
  carro ~92% da largura, sombra suave via CSS), embutidos em base64 em
  `public/vehicles-cutout/<marca>.js` com lazy load só da marca necessária
  (push de código é texto e não carrega JPG/WebP binário).
- **Cor bate com o cadastro**: cada cutout traz máscara da carroceria
  pré-computada (segmentação offline que separa vidro/pneu/grade/farol) e o
  app pinta a carroceria em canvas na cor cadastrada preservando
  luz/sombra/reflexo, com cache por modelo+cor. Vale no cartão do passageiro,
  `/acompanhar`, tela Veículos e prévia do cadastro. Fallback: foto original.
  Crédito "Foto: Wikimedia Commons" mantido.
- Geração reproduzível: `.venv-bg/bin/python qa-v22/gen_cutouts.py [marcas]`
  (rembg em venv local; máscara em `qa-v22/body_mask.py`); QA visual em
  `qa-v22/amostras.png`. Assets v23, SW via-v22, health 22.0.0.
  Testes: test-v22.mjs.
