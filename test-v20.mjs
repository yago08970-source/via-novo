// Teste v20: página /acompanhar profissional + passageiro/motorista abrem
// corrida ativa sozinhos. Uso: node server.js & node test-v20.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3130';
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
const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
const track = fs.readFileSync(new URL('./public/acompanhar.html', import.meta.url), 'utf8');

check('assets v21 / SW via-v22', html.includes('/app.js?v=23') && html.includes('/styles.css?v=23') &&
  sw.includes("const CACHE = 'via-v22'") && sw.includes('/app.js?v=23'));
const health = await api('/api/health');
check('health 22.0.0', health.ok && health.version === '22.0.0' && health.db === 'ok');

// página acompanhar: estrutura profissional, zero inglês cru de status
check('acompanhar: títulos PT por estado', ['Localizando o motorista parceiro', 'Motorista a caminho',
  'Motorista chegou', 'Em viagem', 'Viagem concluída', 'Viagem cancelada'].every(x => track.includes(x)));
check('acompanhar: sem Status: arrived cru', !track.includes('Status:') && !track.includes("'arrived'") === false || !track.includes('Status:'));
check('acompanhar: carro preto teto branco', track.includes('car-roof') && track.includes('#ffffff') &&
  track.includes('car-body') && track.includes('car-glass-canopy'));
check('acompanhar: mapa aproximado seguindo + recentrar', track.includes('zoom: 16') &&
  track.includes('setFollowing') && track.includes('recenter') && track.includes('dragstart'));
check('acompanhar: rota preta grossa + casing + pinos', track.includes('route-casing') &&
  track.includes("'line-width': 7") && track.includes('pin-pickup') && track.includes('pin-dest'));
check('acompanhar: polling 2,5s sem recarregar', track.includes('setTimeout(tick, 2500)') && track.includes('/api/share/'));
check('acompanhar: ETA grande + sheet Uber', track.includes('eta-big') && track.includes('Chegada às') &&
  track.includes('driver-row') && track.includes('vehicle-row') && track.includes('class="plate"'));
check('acompanhar: animação suave do carro', track.includes('requestAnimationFrame') && track.includes('menor ângulo'));

// descoberta de corrida ativa nos apps
check('passageiro descobre corrida ativa sozinho', appJs.includes('corrida ativa criada fora deste aparelho') &&
  appJs.includes("r.passengerId === passenger.id") && appJs.includes('__paxForcedRideId'));
check('motorista puxado pra oferta/corrida ativa', appJs.includes('__drvForcedOfferId') &&
  appJs.includes('__drvForcedRideId') && appJs.includes("showDrvTab('offers')"));

// fluxo real completo com share em cada estado
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista V20', phone: '15999992001', email: 'v20@teste.com',
  password: 'senha123', cpf: '11122233355', cnh: '12345678901', carModel: 'HB20 branco', plate: 'V20A20',
  vehicleBrand: 'Hyundai', vehicleModel: 'HB20', vehicleYear: 2018, vehicleColor: 'Branco' });
const driverId = d.driver.id;
await api(`/api/admin/drivers/${driverId}/approve`, 'POST');
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 5000, method: 'Pix' });
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2760, lng: -47.6780 });
let p = await api('/api/passengers/register', 'POST', { name: 'Passageiro V20', cpf: '99988877755', phone: '15999992002',
  email: 'paxv20@teste.com', password: 'senha123' });
const paxId = p.passenger.id;
let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1,
  fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2887, toLng: -47.6707,
  fromLabel: 'Centro, Boituva', toLabel: 'Praça Professor José Augusto, Boituva', payment: 'pix' });
check('corrida pedida e despachada', ride.status === 201 && ride.dispatched?.driverId === driverId);
const code = ride.ride.shareCode, rideId = ride.ride.id;
const page = await fetch(BASE + '/acompanhar/' + code);
const pageHtml = await page.text();
check('página /acompanhar 200 com código injetado', page.status === 200 &&
  pageHtml.includes("SHARE_CODE = '" + code + "'") && pageHtml.includes('ao vivo') && !pageHtml.includes('__SHARE_CODE__'));
const badPage = await fetch(BASE + '/acompanhar/naoexiste123');
check('página código inválido 404 PT', badPage.status === 404 && (await badPage.text()).includes('não existe'));
let share = await api('/api/share/' + code);
check('share procurando: estado PT mapeável + sem código embarque', share.ride.status === 'requesting' &&
  share.ride.state === 'searching' && !('boardingCode' in share.ride) && share.ride.categoryName === 'Econômico');
await api(`/api/offers/${ride.dispatched.id}/accept`, 'POST', {});
share = await api('/api/share/' + code);
check('share a caminho: ETA/rota/veículo/placa', share.ride.state === 'enroute' && share.etaMin != null &&
  share.routeGeometry?.coordinates?.length > 1 && share.tripGeometry?.coordinates?.length > 1 &&
  share.driver.plate === 'V20A20' && share.driver.vehicle.model === 'HB20' && share.driver.vehicle.year === 2018 &&
  share.driver.vehicle.color === 'Branco' && share.driver.rating != null, JSON.stringify(share.etaMin));
check('share legado preservado', share.rideId === rideId && share.status === 'accepted' && share.fromLabel === 'Centro, Boituva');
await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.2833, lng: -47.6722, heading: 180, speedKmh: 0 });
await api(`/api/rides/${rideId}/arrived`, 'POST', {});
share = await api('/api/share/' + code);
check('share chegou', share.ride.state === 'arrived' && share.waitingElapsedSec != null);
await api(`/api/rides/${rideId}/start`, 'POST', { code: ride.ride.boardingCode });
await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.2860, lng: -47.6715, heading: 170, speedKmh: 32 });
share = await api('/api/share/' + code);
check('share em viagem: chegada/progresso', share.ride.state === 'in_progress' && !!share.arrivalAt &&
  share.progressPct >= 0 && share.leg === 'destination');
let live = await api(`/api/rides/${rideId}/live`);
check('live dos apps mantém código embarque', live.ride.boardingCode === ride.ride.boardingCode && live.ride.state === 'in_progress');
await api(`/api/rides/${rideId}/complete`, 'POST', {});
share = await api('/api/share/' + code);
check('share concluída expira 410 com resumo', share.status === 'completed' && share.expired === true &&
  share.summary?.ride?.state === 'completed' && share.summary?.ride?.fareCents > 0 &&
  !('boardingCode' in (share.summary?.ride || {})), JSON.stringify(share.summary?.ride?.state));
const pageAfter = await fetch(BASE + '/acompanhar/' + code);
check('página após concluir abre resumo', pageAfter.status === 200 && (await pageAfter.text()).includes('Viagem concluída'));
const ov = await api('/api/overview');
check('overview sem hash', !JSON.stringify(ov).includes('passwordHash'));
console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
