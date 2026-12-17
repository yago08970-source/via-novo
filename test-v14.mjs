// Teste v14: redesenho visual padrão dos prints reais (Uber Driver + passageiro).
// Estrutural (sem navegador headless na VM) + fluxo real da oferta/categorias.
// Uso: node server.js & node test-v14.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3123';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  if (Array.isArray(j)) { j.status = r.status; return j; }
  return { status: r.status, ...j, _raw: t };
}
const appJs = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
const idx = (s, sub) => s.indexOf(sub);

// assets / versão
check('assets v16 / SW via-v18', html.includes('/app.js?v=22') && html.includes('/styles.css?v=22') &&
  sw.includes("const CACHE = 'via-v21'") && sw.includes('/app.js?v=22'));

// ---------- MOTORISTA: home offline ----------
check('headline home offline + subtexto (previsão real)',
  html.includes('id="drv-home-headline"') && html.includes('id="drv-home-sub"') &&
  appJs.includes('function renderDriverHomeV14') && appJs.includes('Boituva: ganhos altos hoje') &&
  css.includes('.drv-home-headline{font-size:clamp(30px'));
check('card de mapa inset offline + bolhas rosa de dinâmico',
  css.includes('body.driver-offline-home .map-wrap{height:min(38dvh,340px);margin:0 16px;border-radius:20px') &&
  html.includes('id="surge-bubbles"') && css.includes('.surge-bubble{') && css.includes('background:var(--via-pink)') &&
  appJs.includes('surge-bubble') && css.includes("'circle-color': '#ec4899'") === false && appJs.includes("'circle-color': '#ec4899'"));
check('Oportunidades + pill azul Ficar online',
  html.includes('>Oportunidades</h2>') && html.includes('id="drv-opps"') &&
  html.includes('drv-online-pill') && css.includes('--via-blue:#276EF1') &&
  css.includes('.drv-online-pill{background:var(--via-blue)!important'));
check('nav motorista 5 abas (Página inicial/Descubra/Ganhos/Entrada/Menu)',
  ['Página inicial', 'Descubra', 'Ganhos', 'Entrada', 'Menu'].every(l => html.includes('</span>' + l + '</button>')) &&
  html.includes('data-dtab="discover"') && html.includes('data-dpane="discover"') &&
  appJs.includes("if (tab === 'discover')"));

// ---------- MOTORISTA: mapa online ----------
check('topo online: home circular + pill Via Ouro + busca',
  html.includes('id="drv-map-top"') && html.includes('id="drv-level-pill"') &&
  html.includes('Via Ouro') && appJs.includes('function driverLevel()'));
check('barra mínima Você está online (sliders + lista)',
  html.includes('id="drv-online-bar"') && html.includes('<b>Você está online</b>') &&
  css.includes('.drv-online-bar{'));
check('puck de seta da própria posição (anel branco, centro preto)',
  appJs.includes('function navPuckSvg()') && appJs.includes('function ensureOwnPuck') &&
  appJs.includes('ensureOwnPuck(lat, lng') && css.includes('.nav-puck{'));
check('v18 passageiro vê carro preto teto branco de cima',
  appJs.includes('ensureCarMarker(d.lat, d.lng') && appJs.includes('stop-color="#05070a"'));

// ---------- MOTORISTA: oferta ----------
const offerFn = appJs.slice(idx(appJs, 'function renderDriverOffers'), idx(appJs, 'async function declineOffer'));
check('oferta: chips categoria + Exclusivo + X recusar',
  offerFn.includes('offer-cat-chip') && offerFn.includes('offer-exclusive-chip') &&
  offerFn.includes('>Exclusivo</span>') && offerFn.includes('class="offer-x"') &&
  offerFn.includes('aria-label="Recusar corrida"'));
check('oferta: hierarquia preço enorme > R$/km > chips > divisor > timeline > Aceitar',
  idx(offerFn, 'offer-chips-row') < idx(offerFn, 'offer-fare') &&
  idx(offerFn, 'offer-fare') < idx(offerFn, 'offer-perkm') &&
  idx(offerFn, 'offer-perkm') < idx(offerFn, 'offer-chips"') &&
  idx(offerFn, 'offer-chips"') < idx(offerFn, 'offer-divider') &&
  idx(offerFn, 'offer-divider') < idx(offerFn, 'offer-timeline') &&
  idx(offerFn, 'offer-timeline') < idx(offerFn, 'offer-accept') &&
  offerFn.includes('Est. de ${perKm}/km') && css.includes('.offer-fare{font-size:52px'));
check('oferta: chips avaliação/verificado/bônus reais',
  offerFn.includes('Verificado') && offerFn.includes('passengerRating') &&
  offerFn.includes('incentiveBonusCents') && offerFn.includes('de bônus'));
check('oferta: timeline ponto-linha-quadrado com tempos e endereços',
  offerFn.includes('leg-dot pickup') && offerFn.includes('leg-dot dest') &&
  offerFn.includes('minutos (') && css.includes('.offer-timeline::before'));
check('oferta: Aceitar azul com preenchimento de contagem drenando',
  offerFn.includes('offer-countdown-fill') && offerFn.includes('offer-count-num') &&
  css.includes('.offer-countdown-fill{') && css.includes('background:var(--via-blue)') &&
  appJs.includes("fill.style.width"));

// ---------- MOTORISTA: Recomendado + COMEÇAR ----------
check('sheet Recomendado: handle, título, linhas, link azul',
  html.includes('id="drv-recommended"') && html.includes('Recomendado para você') &&
  html.includes('Registro de viagens') && appJs.includes('function renderRecommended()') &&
  css.includes('.rec-link{') && css.includes('color:var(--via-blue)'));
check('FICAR OFFLINE: círculo vermelho com mão',
  html.includes('FICAR OFFLINE') && html.includes('class="rec-hand"') &&
  css.includes('.rec-hand{') && css.includes('background:var(--via-red)') &&
  appJs.includes('function goOfflineFromSheet()'));
check('COMEÇAR: círculo azul grande + banner dourado',
  html.includes('id="drv-start-btn"') && html.includes('>COMEÇAR</button>') &&
  html.includes('drv-gold-banner') && css.includes('.drv-start-btn{') &&
  css.includes('width:128px;height:128px;border-radius:50%') &&
  appJs.includes('function confirmStartOnline()'));
check('cores v14: near-black, azul, rosa, vermelho, dourado',
  css.includes('--via-black:#121212') && css.includes('--via-pink:#e75480') &&
  css.includes('--via-red:#e11900') && css.includes('--via-gold:#c9a227'));

// ---------- PASSAGEIRO: home branca ----------
check('home passageiro branca sem mapa (feed)',
  css.includes('body.pax-home .map-wrap,body.pax-search .map-wrap{display:none}') &&
  appJs.includes("__paxStage = 'home'") && html.includes('id="pax-feed"'));
check('topo: Localização atual + Caixa de entrada; abas Via/Envios',
  html.includes('Localização atual') && html.includes('Caixa de entrada') &&
  html.includes('pax-service-tab active') && html.includes('</span> Via</button>') &&
  html.includes('</span> Envios</button>'));
check('barra Para onde? em pílula + Mais tarde',
  html.includes('pax-where-pill') && html.includes('<span>Para onde?</span>') &&
  html.includes('Mais tarde') && css.includes('.pax-where-pill{') &&
  css.includes('border-radius:999px'));
check('recentes: miniatura de mapa + relógio + nome bold + endereço + chevron',
  appJs.includes('recent-thumb') && appJs.includes('recent-clock') &&
  appJs.includes('recent-text') && css.includes('.recent-thumb{'));
check('Para você: círculos Viagem/Enviar itens/Reserve/Promoções',
  html.includes('>Para você</h3>') && html.includes('for-you-circle') &&
  ['Viagem', 'Enviar itens', 'Reserve', 'Promoções'].every(l => html.includes('<span>' + l + '</span>')));
check('nav flutuante em pílula: Início/Opções/Atividade/Conta',
  html.includes('pax-floatnav') && ['Início', 'Opções', 'Atividade', 'Conta']
    .every(l => html.includes('</span>' + l + '</button>')) &&
  css.includes('.pax-floatnav{') && css.includes('border-radius:999px') &&
  html.includes('data-ppane="options"'));

// ---------- PASSAGEIRO: escolher viagem ----------
check('mapa claro metade superior + pílula destino + voltar circular',
  css.includes('body.pax-choose .map-wrap') && html.includes('id="pax-map-top"') &&
  html.includes('pax-dest-pill') && html.includes('id="pax-dest-name"') &&
  appJs.includes("__paxStage = 'choose'"));
check('aviso dinâmico cinza Preços maiores do que o normal',
  appJs.includes('Preços maiores do que o normal') && appJs.includes('surge-note-line'));
check('categorias: carro lateral branco, nome+lugares, hora·min, preço direita',
  appJs.includes('function carSideSvg()') && appJs.includes("'<span class=\"cat-car\">' + carSideSvg()") &&
  appJs.includes('cat-seats') && appJs.includes('· ${q.durationMin} min'));
check('categoria selecionada com borda preta grossa',
  css.includes('.cat-row.selected{border-color:#111;background:#fff}') &&
  css.includes('border:2.5px solid transparent'));
check('selos coloridos com dado real (Excelentes ofertas/Mais conforto)',
  appJs.includes('Excelentes ofertas') && appJs.includes('cat-badge green') &&
  appJs.includes('cat-badge blue'));
check('pagamento com ícone verde + chevron; botão preto Escolher + calendário',
  appJs.includes('pay-ico') && appJs.includes('pay-chev') &&
  appJs.includes("'Escolher Via ' + name") && appJs.includes('choose-cal-btn') &&
  css.includes('.choose-actions .confirm-ride'));
check('360px: ajustes de largura pequena sem truncar hierarquia',
  css.includes('@media (max-width:380px)') && css.includes('.offer-fare{font-size:44px}'));

// ---------- fluxo real ----------
const suf = Date.now().toString().slice(-6);
let drv = await api('/api/drivers/register', 'POST', { name: 'Motorista V14', phone: '1598' + suf, email: 'drv14' + suf + '@t.com', password: 'senha123', cpf: '111', cnh: '222', carModel: 'HB20 branco', plate: 'V14' + suf.slice(0, 3) });
const drvId = drv.driver.id;
await api(`/api/admin/drivers/${drvId}/approve`, 'POST', {});
await api(`/api/drivers/${drvId}/recharge`, 'POST', { amountCents: 5000 });
const on = await api(`/api/drivers/${drvId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
check('motorista online (fluxo COMEÇAR confirma na API)', on.status === 200 && !!on.driver.online);
let pax = await api('/api/passengers/register', 'POST', { name: 'Passageira V14', phone: '1597' + suf, cpf: '333', email: 'pax14' + suf + '@t.com', password: 'senha123' });
const paxId = pax.passenger.id;
const quote = await api('/api/quote', 'POST', { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.30, toLng: -47.69 });
check('cotação com categorias p/ escolher viagem', quote.status === 200 && quote.categories.length >= 3,
  (quote.categories || []).map(c => c.name).join('/'));
const req = await api('/api/rides/request', 'POST', {
  passengerId: paxId, categoryId: quote.categories[0].id,
  fromLat: -23.2833, fromLng: -47.6722, toLat: -23.30, toLng: -47.69,
  fromLabel: 'Alameda dos Tucanos, Portal dos Pássaros, Boituva', toLabel: 'R. Jose Soares Rosa, Centro, Boituva',
  payment: 'cash', quoteToken: quote.quoteToken
});
check('corrida pedida', req.status === 201 || req.status === 200, 'status=' + req.status);
const offers = await api(`/api/drivers/${drvId}/offers`);
const offerList = Array.isArray(offers) ? offers : (offers.offers || []);
check('oferta com dados da hierarquia (categoria/tempo/distância/endereços)',
  offerList.length >= 1 && !!offerList[0].categoryName && offerList[0].pickupMin != null &&
  offerList[0].distanceKm > 0 && !!offerList[0].fromLabel && !!offerList[0].toLabel);
if (offerList.length) {
  const rej = await api(`/api/offers/${offerList[0].id}/reject`, 'POST', {});
  check('X recusar funciona (reject)', rej.status === 200);
}
const earn = await api(`/api/drivers/${drvId}/earnings`);
check('ganhos trazem forecast p/ headline/oportunidades',
  !!earn.forecast && Array.isArray(earn.forecast.next3Hours) && Array.isArray(earn.forecast.zones));

// health / apps / sem hash
const health = await api('/api/health');
check('health 18.0.0', health.ok && health.version === '21.0.0');
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path); const t = await r.text();
  check(path + ' 200 assets v16', r.status === 200 && t.includes('/app.js?v=22'));
}
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem hash/token', !ov.includes('passwordHash') && !ov.includes('resetToken') && !ov.includes('adminPasswordHash'));

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
