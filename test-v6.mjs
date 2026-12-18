// Teste v6 do Via (novo): linha tracejada da rota + redesign profissional.
// Regressão do bug "mapa do motorista sem linha tracejada":
//  - geometria da rota NUNCA volta null (fallback linha reta sem OSRM)
//  - oferta do motorista traz coordenadas p/ desenhar a prévia tracejada
//  - live traz routeGeometry (trecho) + tripGeometry (embarque->destino) + leg
//  - app.js tem camada tracejada, reaplica no style.load e desenha no motorista
//  - interface sem emoji, com ícones SVG
// Uso: node test-v6.mjs [baseUrl]  (banco fresco)
import { readFileSync } from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3108';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = {}; try { j = JSON.parse(text); } catch {}
  return Array.isArray(j) ? Object.assign(j, { status: r.status, text }) : { status: r.status, text, ...j };
}
const isLine = g => g && g.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2;

// ---- estático: camada tracejada + reaplicação + desenho no motorista ----
const appJs = readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const styles = readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');
check('app.js tem camada tracejada (line-dasharray)', appJs.includes("'line-dasharray'") && appJs.includes('via-route-dashed'));
check('app.js reaplica rotas no style.load', appJs.includes("map.on('style.load'") && appJs.includes('applyRouteState()'));
check('app.js desenha rota da oferta no motorista', appJs.includes('drawOfferRoute(offers[0])'));
check('app.js desenha rotas ao vivo (tracejada + viagem)', appJs.includes('drawLiveRoutes(live)') && appJs.includes('tripGeometry'));
check('fallback Leaflet tracejado (dashArray)', appJs.includes("dashArray: '14 5'"));
check('marcadores embarque/destino', appJs.includes('ensureRideMarkers') && appJs.includes('ride-pin-dot'));
const emojiCount = s => [...s].filter(c => c.codePointAt(0) >= 0x1F000 || (c.codePointAt(0) >= 0x2600 && c.codePointAt(0) <= 0x27BF)).length;
check('index.html sem emoji de interface', emojiCount(indexHtml) === 0, 'emoji=' + emojiCount(indexHtml));
check('app.js sem emoji de interface', emojiCount(appJs) === 0, 'emoji=' + emojiCount(appJs));
check('ícones SVG na navegação', indexHtml.includes('<svg class="ic"') && appJs.includes('ICON_PATHS'));
check('design system v6 no CSS', styles.includes('Design System v6') && styles.includes('.offer-card') && styles.includes('.cat-row') && styles.includes('.earn-hero'));
check('assets versionados v15 (fura cache)', indexHtml.includes('/styles.css?v=23') && indexHtml.includes('/app.js?v=23'));
check('oferta é overlay sobre o mapa (não embaixo)', appJs.includes("box.classList.toggle('map-overlay'") && styles.includes('.map-overlay{') && styles.includes('position:fixed'));
check('oferta com Aceitar/Recusar fortes + anel de contagem', appJs.includes('offer-accept') && appJs.includes('declineOffer') && appJs.includes('offer-ring'));
check('corrida ativa e passageiro também em overlay', appJs.includes("'map-overlay', 'active-overlay'") && appJs.includes('searching-sheet'));

// ---- API: geometria sempre presente ----
const FROM = { fromLat: -23.2833, fromLng: -47.6722, fromLabel: 'Centro, Boituva' };
const TO = { toLat: -23.305, toLng: -47.645, toLabel: 'Bairro Teste, Boituva' };
let q = await api('/api/quote', 'POST', { ...FROM, ...TO });
check('cotação traz geometria desenhável', isLine(q.geometry), 'source=' + q.routeSource + ' pontos=' + (q.geometry?.coordinates?.length || 0));
let route = await api(`/api/route?fromLat=${FROM.fromLat}&fromLng=${FROM.fromLng}&toLat=${TO.toLat}&toLng=${TO.toLng}`);
check('/api/route traz geometria desenhável', isLine(route.geometry), 'source=' + route.source);

// motorista longe do embarque + passageira
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista V6', phone: '15992220001', email: 'v6motorista@teste.com', password: 'senha123', cpf: '10120230355', cnh: '456', carModel: 'HB20 branco', plate: 'V6A1234', vehicleType: 'carro' });
check('cadastro motorista sem hash', d.status === 201 && !d.text.includes('passwordHash'));
const driverId = d.driver.id;
await api(`/api/admin/drivers/${driverId}/approve`, 'POST', {});
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 10000, method: 'Pix' });
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2600, lng: -47.6950, heading: 90 });
let p = await api('/api/passengers/register', 'POST', { name: 'Passageira V6', cpf: '50560670799', phone: '15992220002', email: 'v6passageira@teste.com', password: 'senha123' });
const paxId = p.passenger.id;

let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, ...TO, payment: 'pix' });
check('corrida pedida e despachada', ride.status === 201 && ride.dispatched?.driverId === driverId);
const rideId = ride.ride.id;

// oferta com coordenadas (prévia tracejada no mapa do motorista)
let offers = await api(`/api/drivers/${driverId}/offers`);
const offer = Array.isArray(offers) ? offers.find(o => o.rideId === rideId) : null;
check('oferta traz coordenadas embarque/destino', !!offer && offer.fromLat === FROM.fromLat && offer.toLng === TO.toLng,
  offer ? `${offer.fromLat},${offer.fromLng} -> ${offer.toLat},${offer.toLng}` : 'sem oferta');

let acc = await api(`/api/offers/${ride.dispatched.id}/accept`, 'POST');
check('motorista aceitou', acc.status === 200 && acc.ride.status === 'accepted');

// live a caminho: tracejada até o embarque + rota da viagem
let live1 = await api(`/api/rides/${rideId}/live`);
check('live leg=pickup', live1.leg === 'pickup' && live1.target?.kind === 'pickup', 'leg=' + live1.leg);
check('live routeGeometry (tracejada até embarque) desenhável', isLine(live1.routeGeometry),
  'source=' + live1.routeSource + ' pontos=' + (live1.routeGeometry?.coordinates?.length || 0));
check('live tripGeometry (embarque->destino) desenhável', isLine(live1.tripGeometry),
  'pontos=' + (live1.tripGeometry?.coordinates?.length || 0));
check('live sem passwordHash', !live1.text.includes('passwordHash'));

// motorista colado no embarque: geometria curta, nunca null
await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.2832, lng: -47.6721, heading: 140, speedKmh: 5 });
let live2 = await api(`/api/rides/${rideId}/live`);
check('live perto do embarque mantém geometria', isLine(live2.routeGeometry), 'source=' + live2.routeSource);

await api(`/api/rides/${rideId}/arrived`, 'POST');
let start = await api(`/api/rides/${rideId}/start`, 'POST', { code: ride.ride.boardingCode });
check('viagem iniciou com código', start.status === 200);
await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.295, lng: -47.660, heading: 150, speedKmh: 40 });
let live3 = await api(`/api/rides/${rideId}/live`);
check('live em viagem leg=destination', live3.leg === 'destination', 'leg=' + live3.leg);
check('live em viagem routeGeometry desenhável', isLine(live3.routeGeometry) && isLine(live3.tripGeometry));
let done = await api(`/api/rides/${rideId}/complete`, 'POST');
check('viagem concluída', done.status === 200 && done.ride.status === 'completed');

// recusar oferta: sai da tela e a corrida volta a procurar
let ride2 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, ...TO, payment: 'cash' });
check('2ª corrida despachada p/ recusar', ride2.status === 201 && !!ride2.dispatched);
let offers2 = await api(`/api/drivers/${driverId}/offers`);
const offer2 = Array.isArray(offers2) ? offers2.find(o => o.rideId === ride2.ride.id) : null;
check('oferta traz passageiro/categoria/tempo até embarque', !!offer2 && !!offer2.passengerName && !!offer2.categoryName && offer2.pickupMin >= 1,
  offer2 ? offer2.passengerName + ' • ' + offer2.categoryName + ' • ' + offer2.pickupMin + ' min' : 'sem oferta');
let rej = await api(`/api/offers/${offer2.id}/reject`, 'POST', {});
check('recusar oferta funciona', rej.status === 200 && rej.ok === true);
let offers3 = await api(`/api/drivers/${driverId}/offers`);
check('oferta recusada some da tela do motorista', Array.isArray(offers3) && !offers3.some(o => o.id === offer2.id));
let rej2 = await api(`/api/offers/${offer2.id}/reject`, 'POST', {});
check('recusar de novo retorna 409', rej2.status === 409);

// páginas dos 3 apps servem com assets v7
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path);
  const t = await r.text();
  check(path + ' serve 200 com design v6', r.status === 200 && t.includes('/styles.css?v=23'));
}
let ov = await api('/api/overview');
check('overview sem passwordHash/resetToken', !ov.text.includes('passwordHash') && !ov.text.includes('resetToken'));
console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
