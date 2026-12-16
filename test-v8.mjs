// Teste v8 tecnologia estilo Uber: matching por score, batch, surge por zona,
// ETA aprendido, preço fechado, compartilhar ao vivo, RideCheck, gorjeta,
// telemetria, fila, heartbeat e idempotência. Uso: node test-v8.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3118';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
const FROM = { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645, fromLabel: 'Centro', toLabel: 'Bairro' };
async function makeDriver(name, phone, email, plate, lat, lng) {
  const d = await api('/api/drivers/register', 'POST', { name, phone, email, password: 'senha123', cpf: '11122233344', cnh: '123', carModel: 'HB20 branco', plate, vehicleType: 'carro' });
  await api(`/api/admin/drivers/${d.driver.id}/approve`, 'POST');
  await api(`/api/drivers/${d.driver.id}/recharge`, 'POST', { amountCents: 20000, method: 'Pix' });
  await api(`/api/drivers/${d.driver.id}/online`, 'POST', { online: true, lat, lng, heading: 90 });
  return d.driver.id;
}
let p = await api('/api/passengers/register', 'POST', { name: 'Passageira V8', cpf: '99988877766', phone: '15992220002', email: 'v8@teste.com', password: 'senha123' });
const paxId = p.passenger.id;
const nearId = await makeDriver('Perto Bom', '15992220001', 'perto@v8.com', 'V8A01', -23.2840, -47.6728);
const farId = await makeDriver('Longe', '15992220003', 'longe@v8.com', 'V8B02', -23.2400, -47.7200);

// 1. matching por score: perto vence longe, log explica
let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'pix' });
check('matching escolhe o melhor score (perto)', ride.dispatched?.driverId === nearId && ride.dispatched.score != null, JSON.stringify(ride.dispatched));
let ops = await api('/api/admin/operations');
check('admin operações: log de matching com motivo', Array.isArray(ops.matchLog) && ops.matchLog.length > 0 && /score/.test(ops.matchLog[0].reason || ''), ops.matchLog[0]?.reason);
check('admin operações: estados/aceitação/ETA', !!ops.ridesByState && ops.acceptanceRate >= 0 && !!ops.etaFactor);

// aceite idempotente com chave
let acc = await api(`/api/offers/${ride.dispatched.id}/accept`, 'POST', { idempotencyKey: 'acc-v8-1' });
let acc2 = await api(`/api/offers/${ride.dispatched.id}/accept`, 'POST', { idempotencyKey: 'acc-v8-1' });
check('aceite idempotente (duplo toque)', acc.status === 200 && acc2.status === 200 && acc2.idempotent === true);

// compartilhar ao vivo
const track = await fetch(BASE + '/acompanhar/' + ride.ride.shareCode);
const trackHtml = await track.text();
check('página /acompanhar ao vivo 200', track.status === 200 && trackHtml.includes('ao vivo'));
let share = await api('/api/share/' + ride.ride.shareCode);
check('share API mostra motorista', share.rideId === ride.ride.id && share.driver?.plate === 'V8A01', JSON.stringify(share));
let safety = await api(`/api/rides/${ride.ride.id}/safety`);
check('escudo de segurança (toolkit)', safety.shareUrl?.startsWith('/acompanhar/') && safety.emergency?.length === 2 && !!safety.boardingCode);
let audio = await api(`/api/rides/${ride.ride.id}/audio-record`, 'POST', { role: 'passenger', userId: paxId, durationSec: 12, sizeBytes: 12345 });
check('áudio registrado como guardado no aparelho', audio.status === 201 && audio.storedLocally === true);

// RideCheck: desvio + parada longa + telemetria
await api(`/api/rides/${ride.ride.id}/arrived`, 'POST');
await api(`/api/rides/${ride.ride.id}/start`, 'POST', { code: ride.ride.boardingCode });
let posDev = await api(`/api/drivers/${nearId}/position`, 'POST', { lat: -23.2200, lng: -47.6000, heading: 90, speedKmh: 40 });
check('RideCheck desvio grande alerta', (posDev.safetyAlerts || []).some(a => a.kind === 'route_deviation'), JSON.stringify(posDev.safetyAlerts));
let posStop = await api(`/api/drivers/${nearId}/position`, 'POST', { lat: -23.295, lng: -47.660, heading: 90, speedKmh: 0, stoppedForSec: 240 });
check('RideCheck parada longa alerta', (posStop.safetyAlerts || []).some(a => a.kind === 'long_stop'), JSON.stringify(posStop.safetyAlerts));
let posFast = await api(`/api/drivers/${nearId}/position`, 'POST', { lat: -23.300, lng: -47.650, heading: 90, speedKmh: 105 });
check('telemetria excesso de velocidade', (posFast.safetyAlerts || []).some(a => a.kind === 'speeding'));
let earn = await api(`/api/drivers/${nearId}/earnings`);
check('score de direção segura caiu', earn.safetyScore < 100 && earn.speedingEvents >= 1, 'score=' + earn.safetyScore);

// concluir idempotente + gorjeta + share expira
let done = await api(`/api/rides/${ride.ride.id}/complete`, 'POST', { lat: FROM.toLat, lng: FROM.toLng });
const creditAfter = done.driver.creditCents;
let done2 = await api(`/api/rides/${ride.ride.id}/complete`, 'POST', {});
check('concluir idempotente sem cobrar 2x', done2.status === 200 && done2.idempotent === true && done2.driver.creditCents === creditAfter);
let tip = await api(`/api/rides/${ride.ride.id}/tip`, 'POST', { amountCents: 500, method: 'pix' });
check('gorjeta creditada ao motorista', tip.status === 200 && tip.tipCents === 500 && tip.driver.creditCents === creditAfter + 500);
let shareAfter = await api('/api/share/' + ride.ride.shareCode);
check('share expira ao concluir', shareAfter.expired === true, JSON.stringify(shareAfter));
await api(`/api/rides/${ride.ride.id}/rate`, 'POST', { role: 'passenger', stars: 5 });

// 2. batch: 2 pedidos simultâneos, nenhum motorista duplicado
await api(`/api/drivers/${nearId}/position`, 'POST', { lat: -23.2840, lng: -47.6728, heading: 90, speedKmh: 0 });
let b1 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'pix', deferDispatch: true });
let b2 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.245, fromLng: -47.715, toLat: -23.26, toLng: -47.70, fromLabel: 'Perto do longe', toLabel: 'X', payment: 'pix', deferDispatch: true });
let batch = await api('/api/matching/run-batch', 'POST', { rideIds: [b1.ride.id, b2.ride.id] });
const batchDrivers = (batch.assigned || []).map(a => a.driverId);
check('batch atribui 2 corridas sem duplicar motorista', batch.assigned?.length === 2 && new Set(batchDrivers).size === 2, JSON.stringify(batch.assigned));
await api(`/api/rides/${b1.ride.id}/cancel`, 'POST', { by: 'passageiro', reason: 'teste batch' });
await api(`/api/rides/${b2.ride.id}/cancel`, 'POST', { by: 'passageiro', reason: 'teste batch' });

// 3. surge por zona sobe e decai; preço fechado travado
await api(`/api/drivers/${nearId}/online`, 'POST', { online: false });
await api(`/api/drivers/${farId}/online`, 'POST', { online: false });
let q0 = await api('/api/quote', 'POST', { ...FROM });
check('cotação com token de preço fechado', !!q0.quoteToken && q0.upfront === true);
const lockedFare = q0.categories[0].fareCents;
const demandRides = [];
for (let i = 0; i < 3; i++) {
  const r = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'pix', deferDispatch: true });
  demandRides.push(r.ride.id);
}
let qHot = await api('/api/quote', 'POST', { ...FROM });
check('surge por zona sobe com demanda', qHot.surge.multiplier > 100 && !!qHot.surge.cellKey, JSON.stringify(qHot.surge));
let heat = await api('/api/demand/heatmap');
check('heatmap traz zonas com multiplicador', Array.isArray(heat.zones) && heat.zones.some(z => z.multiplier > 100 && z.label.includes('x')));
let locked = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'pix', quoteToken: q0.quoteToken, deferDispatch: true });
check('preço fechado travado mesmo com surge maior', locked.ride.fareCents === lockedFare && locked.upfrontFareCents === lockedFare,
  `travado=${locked.ride.fareCents} cotado=${lockedFare} surgeAgora=${qHot.surge.multiplier}`);
for (const id of [...demandRides, locked.ride.id]) await api(`/api/rides/${id}/cancel`, 'POST', { by: 'passageiro', reason: 'fim surge' });
let qCool1 = await api('/api/quote', 'POST', { ...FROM });
let qCool2 = await api('/api/quote', 'POST', { ...FROM });
let qCool3 = await api('/api/quote', 'POST', { ...FROM });
check('surge decai quando a demanda cai', qCool3.surge.multiplier < qHot.surge.multiplier && qCool3.surge.multiplier <= qCool1.surge.multiplier,
  `quente=${qHot.surge.multiplier} depois=${qCool1.surge.multiplier},${qCool2.surge.multiplier},${qCool3.surge.multiplier}`);

// 4. ETA aprendido
const hour = new Date().getHours();
for (let i = 0; i < 3; i++) await api('/api/admin/eta/sample', 'POST', { hour, estimatedMin: 10, actualMin: 14 });
let qEta = await api('/api/quote', 'POST', { ...FROM });
check('ETA aprendido aplica fator > 1', qEta.etaFactor.factor > 1.1 && qEta.durationMin >= qEta.rawDurationMin, JSON.stringify(qEta.etaFactor));

// 5. fila do ponto + heartbeat derruba online
await api(`/api/drivers/${nearId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722, heading: 90 });
let queue = await api(`/api/drivers/${nearId}/queue`, 'POST', { lat: -23.2833, lng: -47.6722 });
check('fila do ponto com posição', queue.position === 1 && queue.size >= 1 && !!queue.zoneName, JSON.stringify(queue));
let earn2 = await api(`/api/drivers/${nearId}/earnings`);
check('ganhos: por hora online + previsão + fila', earn2.earningsPerOnlineHourCents >= 0 && Array.isArray(earn2.forecastByHour) && earn2.queue.position === 1);
let hb = await api(`/api/drivers/${nearId}/heartbeat`, 'POST', { at: new Date(Date.now() - 60000).toISOString(), staleSec: 30 });
check('heartbeat vencido derruba o online', hb.online === false, JSON.stringify(hb));

// 6. frontend v8
const appJs = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
check('fila offline no cliente', appJs.includes('via_offline_queue') && appJs.includes('flushOfflineQueue'));
check('SSE com backoff', appJs.includes('sseBackoffMs'));
check('escudo de segurança + áudio MediaRecorder', indexHtml.includes('safety-shield-btn') && appJs.includes('MediaRecorder') && appJs.includes('openSafetyToolkit'));
check('pin de embarque arrastável', appJs.includes('draggable: true') && appJs.includes('dragend'));
check('assets v11 / SW via-v10', indexHtml.includes('/app.js?v=11') && sw.includes("const CACHE = 'via-v10'"));
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path);
  check(path + ' serve 200', r.status === 200);
}
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem passwordHash/resetToken', !ov.includes('passwordHash') && !ov.includes('resetToken'));
console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
