// Teste v18: carro branco do passageiro (print Uber) + rota preta grossa
// + sheet "Localizando o motorista parceiro".
// Uso: node server.js & node test-v18.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3128';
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

check('assets v19 / SW via-v18', html.includes('/app.js?v=22') && html.includes('/styles.css?v=22') &&
  sw.includes("const CACHE = 'via-v21'") && sw.includes('/app.js?v=22'));

// carro PRETO teto BRANCO (correção do usuário sobre o print)
for (const part of ['car-body', 'car-windshield', 'car-glass-canopy', 'car-roof', 'car-glass-reflection',
  'car-mirrors', 'car-wheels', 'car-headlights', 'car-taillights', 'car-shadow', 'car-hood-line', 'car-trunk-line']) {
  check('carro tem ' + part, appJs.includes(part));
}
check('carroceria PRETA brilhante com teto BRANCO (correção do usuário)', appJs.includes('stop-color="#05070a"') && appJs.includes('class="car-roof"') && appJs.includes('fill="#ffffff" stroke="#d4dbe6"'));
check('cabine preta brilhante', appJs.includes('stop-color="#05080c"'));
check('sem faixa verde, cone, halo ou LED amarelo',
  !appJs.includes('car-stripe') && !appJs.includes('car-cone') && !appJs.includes('#fef9c3') &&
  css.includes('.car-live .car-cone{display:none!important}'));
check('sombra elíptica suave com blur', appJs.includes('feGaussianBlur') && appJs.includes('class="car-shadow"'));
check('tamanho 54px ao vivo / 40px próximos',
  appJs.includes('makeCarEl(heading || 0, 54)') && appJs.includes('makeCarIcon(heading || 0, 54)') &&
  (appJs.match(/makeCarEl\(d\.heading \|\| 0, 40\)/g) || []).length === 2);
check('rotação suave pelo menor ângulo mantida', appJs.includes('shortestAngle(fromPos.heading, target.heading)'));
check('motorista mantém puck de seta', appJs.includes('function navPuckSvg()') && appJs.includes('ensureOwnPuck'));

// rota preta grossa casing branco no mapa claro
check('rota sólida preta + casing branco', appJs.includes("solid: '#000000'") && appJs.includes("solidCase: 'rgba(255,255,255,.92)'"));
check('rota grossa 7/11 MapLibre e Leaflet',
  appJs.includes("'line-width': 7") && appJs.includes("'line-width': 11") &&
  appJs.includes('weight: 7') && appJs.includes('weight: 11'));

// sheet localizando padrão print
check('sheet Localizando o motorista parceiro',
  appJs.includes('Localizando o motorista parceiro') && appJs.includes('Teremos mais informações em breve'));
check('barra de progresso azul animada', css.includes('.searching-progress span') && css.includes('#276ef1') && css.includes('@keyframes searching-slide'));
check('card Detalhes + Espere no local de partida',
  appJs.includes('Detalhes de Via ') && appJs.includes('Espere no local de partida no endereço '));
check('selo pagamento verde', css.includes('.searching-pay') && css.includes('#e7f6ec'));
check('cancelar acessível no sheet', appJs.includes('searching-cancel') && appJs.includes('onclick="cancelRide()"'));

// toque de chamada em loop (adicional do usuário)
check('toque WebAudio gerado em loop 1,6s', appJs.includes('function startOfferRingtone') &&
  appJs.includes('__ringTimer = setInterval(ringCycle, 1600)') && appJs.includes('1318.5') && appJs.includes('2093'));
check('toque para ao aceitar/recusar/expirar/cancelar/offline',
  ["stopOfferRingtone('aceitou')", "stopOfferRingtone('recusou')", "stopOfferRingtone('expirou')",
   "stopOfferRingtone('cancelou')", "stopOfferRingtone('offline')", "stopOfferRingtone('sem-oferta')"].every(x => appJs.includes(x)));
check('desbloqueio de áudio no ficar online/COMEÇAR',
  appJs.includes('function unlockOfferAudio') && (appJs.match(/unlockOfferAudio\(\)/g) || []).length >= 3);
check('vibração repetida junto e para com vibrate(0)',
  appJs.includes('__ringVibTimer = setInterval') && appJs.includes('navigator.vibrate(0)'));
check('config liga/desliga + volume padrão ligado 80',
  appJs.includes('ringtone: true, ringVolume: 80') && html.includes('set-drv-ringtone') && html.includes('set-drv-ring-volume'));
check('não vaza entre ofertas (mesma oferta não reinicia, troca para)',
  appJs.includes('if (__ringTimer && __ringOfferId === offerId) return') && appJs.includes("stopOfferRingtone('troca-de-oferta')"));
// simulação do ciclo start/stop com mocks (log QA)
{
  const src = appJs.slice(appJs.indexOf('let __ringCtx'), appJs.indexOf('// ---- mapa 3D'));
  let cycles = 0, vib = [];
  const ctxMock = { state: 'running', currentTime: 0, destination: {},
    createOscillator: () => ({ type: '', frequency: { value: 0 }, connect() {}, start() { cycles++; }, stop() {} }),
    createGain: () => ({ gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }),
    resume() {} };
  const timers = [];
  const fn = new Function('window', 'navigator', 'driverSettings', 'setInterval', 'clearInterval',
    src + '; return { startOfferRingtone, stopOfferRingtone, log: window.__viaRingtoneLog };');
  const ring = fn({ AudioContext: function () { return ctxMock; } },
    { vibrate: p => vib.push(p) }, { ringtone: true, sound: true, vibration: true, ringVolume: 80 },
    (cb, ms) => { timers.push({ cb, ms }); return timers.length; }, () => {});
  ring.startOfferRingtone(42);
  const notesAtStart = cycles;
  timers.filter(t => t.ms === 1600).forEach(t => { t.cb(); t.cb(); }); // 2 ciclos do loop
  check('QA toque inicia na oferta e repete em loop', notesAtStart >= 5 && cycles > notesAtStart &&
    ring.log.some(l => l.action === 'start' && l.offerId === 42), `notas=${cycles}`);
  ring.stopOfferRingtone('aceitou');
  check('QA toque para no aceite (log + vibração zerada)',
    ring.log.some(l => l.action === 'stop:aceitou') && vib[vib.length - 1] === 0);
}

// fluxo real: searching expõe categoria/origem/pagamento; aceita e anda
const health = await api('/api/health');
check('health 18.0.0', health.ok && health.version === '21.0.0' && health.db === 'ok');
let p = await api('/api/passengers/register', 'POST', { name: 'Passageiro V18', cpf: '99988877766', phone: '15999991802', email: 'paxv18@teste.com', password: 'senha123' });
const paxId = p.passenger.id;
let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2887, toLng: -47.6707, fromLabel: 'Vedax Equipamentos Hidraulicos, Boituva', toLabel: 'Praça Professor, Boituva', payment: 'cash' });
check('corrida pedida (searching, sem motorista ainda)', ride.status === 201);
let liveSearch = await api(`/api/rides/${ride.ride.id}/live`);
check('live searching com categoryName/origem/pagamento p/ sheet',
  liveSearch.ride?.state === 'searching' && liveSearch.ride?.categoryName === 'Econômico' &&
  liveSearch.ride?.fromLabel.includes('Vedax') && liveSearch.ride?.payment === 'cash');
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista V18', phone: '15999991801', email: 'v18@teste.com', password: 'senha123', cpf: '11122233366', cnh: '12345678902', carModel: 'HB20 branco', plate: 'V18A18' });
const driverId = d.driver.id;
await api(`/api/admin/drivers/${driverId}/approve`, 'POST');
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 20000, method: 'Pix' });
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2745, lng: -47.6635 });
let ride2 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2887, toLng: -47.6707, fromLabel: 'Centro, Boituva', toLabel: 'Praça Professor, Boituva', payment: 'cash' });
const offers = await api(`/api/rides/${ride2.ride.id}`);
const offer = offers.offers.find(o => o.status === 'pending');
let acc = await api(`/api/offers/${offer.id}/accept`, 'POST', {});
check('motorista aceita', acc.status === 200 && acc.ride?.status === 'accepted');
await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.279, lng: -47.668, heading: 225, speedKmh: 32 });
let live = await api(`/api/rides/${ride2.ride.id}/live`);
check('live a caminho com posição/heading/rota p/ carrinho',
  live.driver?.lat != null && live.heading != null && (live.routeGeometry || live.tripGeometry));
const ov = await api('/api/overview');
check('overview sem hash', !JSON.stringify(ov).includes('passwordHash'));

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
