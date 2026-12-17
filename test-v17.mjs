// Teste v17: caça a bugs com screenshots reais (Chrome headless) —
// estado terminal não vaza pra próxima busca, clique no mapa do
// motorista sem corrida não desenha linha, rota no Escolher viagem.
// Uso: node server.js & node test-v17.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3127';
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

check('assets v18 / SW via-v18', html.includes('/app.js?v=22') && html.includes('/styles.css?v=22') &&
  sw.includes("const CACHE = 'via-v21'") && sw.includes('/app.js?v=22'));

// bug do print: cartão velho sobreposto no Escolher viagem
check('limpeza de estado terminal existe e é usada',
  appJs.includes('function clearPassengerRideState()') && appJs.includes('function clearLiveOverlay()') &&
  (appJs.match(/clearPassengerRideState\(\)/g) || []).length >= 3 &&
  (appJs.match(/clearLiveOverlay\(\)/g) || []).length >= 4);
check('renderLive não redesenha cartão de corrida encerrada',
  appJs.includes("['completed', 'cancelled'].includes(live.ride.status)") &&
  appJs.includes('corrida encerrada/cancelada não redesenha cartão'));
check('avaliar volta pra home limpa (rideId limpo)',
  appJs.includes("if (r === 'passenger') clearPassengerRideState()") &&
  appJs.includes('setRideId(null)'));
check('nova busca limpa resíduo antes de mostrar preços',
  /async function showCategories\(\) \{\s*\/\/ v17[^\n]*\n\s*clearLiveOverlay\(\);/.test(appJs));
check('cancelada limpa overlay/código/chat e rideId',
  appJs.includes("if (rideId === ride.id) setRideId(null)"));
check('motorista finalizar limpa rota/banner/rideId',
  appJs.includes("clearRouteData(); hideNavBanner(); setRideId(null);"));

// bug novo: clique no mapa do motorista sem corrida
check('clique no mapa só marca ponto no passageiro (MapLibre+Leaflet)',
  (appJs.match(/appMode !== 'passenger'\) return;/g) || []).length >= 2);

// defeitos visuais dos screenshots
check('onboarding título/Pular visíveis no escuro',
  css.includes('.onboard-card h2{color:#111}') && css.includes('.onboard-card .btn.ghost{color:#111'));
check('categorias alinhadas à esquerda com detalhamento largo',
  css.includes('.cat-row{text-align:left') && css.includes('.cat-row .price-breakdown{max-width:none'));
check('chat não espia sob o cartão e ofertas do motorista não vazam',
  css.includes('body.pax-ride-active #pax-chat{display:none!important}') &&
  css.includes('body:not(.mode-driver) #drv-offers'));
check('banner de navegação só no motorista',
  appJs.includes("role !== 'driver'"));

// fluxo real: corrida completa -> live terminal -> nova cotação com rota
const health = await api('/api/health');
check('health 18.0.0', health.ok && health.version === '21.0.0' && health.db === 'ok');
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista V17', phone: '15999991701', email: 'v17@teste.com', password: 'senha123', cpf: '11122233355', cnh: '12345678901', carModel: 'HB20 branco', plate: 'V17A17' });
const driverId = d.driver.id;
await api(`/api/admin/drivers/${driverId}/approve`, 'POST');
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 20000, method: 'Pix' });
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2745, lng: -47.6635 });
let p = await api('/api/passengers/register', 'POST', { name: 'Passageiro V17', cpf: '99988877755', phone: '15999991702', email: 'paxv17@teste.com', password: 'senha123' });
const paxId = p.passenger.id;
let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2887, toLng: -47.6707, fromLabel: 'Centro, Boituva', toLabel: 'Praça Professor, Boituva', payment: 'pix' });
check('corrida pedida e despachada', ride.status === 201 && ride.dispatched?.driverId === driverId);
const rideId = ride.ride.id;
let offers = await api(`/api/rides/${rideId}`);
const offer = offers.offers.find(o => o.status === 'pending');
let acc = await api(`/api/offers/${offer.id}/accept`, 'POST', {});
check('motorista aceita oferta', acc.status === 200 && acc.ride?.status === 'accepted');
// deslocamento simulado até o embarque
for (let i = 1; i <= 3; i++) {
  const t = i / 3;
  await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.2745 + (-23.2833 + 23.2745) * t, lng: -47.6635 + (-47.6722 + 47.6635) * t, heading: 225, speedKmh: 32 });
}
let live = await api(`/api/rides/${rideId}/live`);
check('live a caminho com rota/ETA', live.ride?.status === 'accepted' && (live.routeGeometry || live.tripGeometry) && live.etaMin != null);
await api(`/api/rides/${rideId}/arrived`, 'POST');
let start = await api(`/api/rides/${rideId}/start`, 'POST', { code: ride.ride.boardingCode });
check('código inicia viagem', start.status === 200 && start.ride?.status === 'in_progress');
await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.2887, lng: -47.6707, heading: 180, speedKmh: 0 });
let done = await api(`/api/rides/${rideId}/complete`, 'POST', {});
check('finalizar conclui', done.status === 200 && done.ride?.status === 'completed');
let liveDone = await api(`/api/rides/${rideId}/live`);
check('live terminal sinaliza completed (cliente limpa cartão)', liveDone.ride?.status === 'completed');
let rate = await api(`/api/rides/${rideId}/rate`, 'POST', { role: 'passenger', stars: 5 });
check('avaliação registrada', rate.status === 200);
let quote = await api('/api/quote', 'POST', { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2887, toLng: -47.6707, stops: [] });
check('nova cotação traz geometria da rota (Escolher viagem)', quote.status === 200 && !!quote.geometry && quote.geometry.coordinates.length >= 2);
// cancelar no meio
let ride2 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.29, toLng: -47.66, fromLabel: 'Centro', toLabel: 'Destino 2', payment: 'cash' });
let cancel = await api(`/api/rides/${ride2.ride.id}/cancel`, 'POST', { by: 'passageiro' });
check('cancelar no meio funciona', cancel.status === 200);
let liveCancel = await api(`/api/rides/${ride2.ride.id}/live`);
check('live cancelada sinaliza cancelled (cliente limpa tudo)', liveCancel.ride?.status === 'cancelled');
const ov = await api('/api/overview');
check('overview sem hash', !JSON.stringify(ov).includes('passwordHash'));

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
