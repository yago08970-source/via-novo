// Teste AO VIVO estilo Uber: carro se movendo, ETA caindo, surge, parada,
// taxa de cancelamento, meta/aceitação do motorista. Uso: node test-live.mjs [baseUrl]
const BASE = process.argv[2] || 'http://localhost:3108';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
// motorista longe do embarque + passageiro
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista Ao Vivo', phone: '15991110001', email: 'aovivo@teste.com', password: 'senha123', cpf: '55566677788', cnh: '555', carModel: 'HB20 branco', plate: 'LIVE1', vehicleType: 'carro' });
const driverId = d.driver.id;
await api(`/api/admin/drivers/${driverId}/approve`, 'POST');
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 10000, method: 'Pix' });
// motorista a ~3 km do Centro (embarque)
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2600, lng: -47.6950, heading: 90 });
let p = await api('/api/passengers/register', 'POST', { name: 'Passageira Ao Vivo', cpf: '88877766655', phone: '15991110002', email: 'passaovivo@teste.com', password: 'senha123' });
const paxId = p.passenger.id;

// cotação sem surge (1 motorista online, 0 pedidos aguardando)
let q1 = await api('/api/quote', 'POST', { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645 });
check('cotação sem dinâmico', q1.surge && q1.surge.multiplier === 100, JSON.stringify(q1.surge));
check('cotação traz 4 categorias com preço', q1.categories && q1.categories.length === 4 && q1.categories[0].fareCents > 0);

// corrida COM parada
let ride = await api('/api/rides/request', 'POST', {
  passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645,
  fromLabel: 'Centro, Boituva', toLabel: 'Bairro Teste, Boituva', payment: 'pix',
  stops: [{ lat: -23.295, lng: -47.660, label: 'Parada do meio' }]
});
check('corrida com parada criada', ride.status === 201 && ride.stops && ride.stops.length === 1, 'dist=' + ride.ride.distanceKm.toFixed(2) + 'km');
const rideId = ride.ride.id;
const offerId = ride.dispatched && ride.dispatched.id;
check('despachada p/ o motorista', ride.dispatched && ride.dispatched.driverId === driverId);
let acc = await api(`/api/offers/${offerId}/accept`, 'POST');
check('motorista aceitou', acc.status === 200 && acc.ride.status === 'accepted');

// ETA ao vivo: longe -> perto -> chegando
let live1 = await api(`/api/rides/${rideId}/live`);
check('live: estado a caminho', live1.ride.state === 'enroute' || live1.ride.state === 'arriving', live1.ride.state);
check('live: ETA inicial > 0', live1.etaMin > 0 && live1.distanceM > 500, `eta=${live1.etaMin}min dist=${live1.distanceM}m heading=${live1.heading}`);
check('live: carro com posição e direção', live1.driver && live1.driver.lat != null && live1.heading != null);
check('live: sem passwordHash', !JSON.stringify(live1).includes('passwordHash'));
const etaAntes = live1.etaMinFloat, distAntes = live1.distanceM;
// motorista anda em direção ao embarque (simula o carrinho andando)
for (const [lat, lng] of [[-23.2700, -47.6850], [-23.2780, -47.6770], [-23.2820, -47.6735]]) {
  const pos = await api(`/api/drivers/${driverId}/position`, 'POST', { lat, lng, heading: 135, speedKmh: 32 });
  check('posição enviada ' + lat, pos.ok === true && pos.activeRideId === rideId);
}
let live2 = await api(`/api/rides/${rideId}/live`);
check('ETA caiu com o carro andando', live2.etaMinFloat < etaAntes && live2.distanceM < distAntes,
  `antes eta=${etaAntes}min/${distAntes}m -> depois eta=${live2.etaMinFloat}min/${live2.distanceM}m`);
check('live: rota restante desenhável', !!(live2.routeGeometry || live2.routeSource));
await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.2830, lng: -47.6724, heading: 140, speedKmh: 8 });
let live3 = await api(`/api/rides/${rideId}/live`);
check('live: chegando (<300m)', live3.ride.state === 'arriving' && live3.distanceM <= 300, `estado=${live3.ride.state} dist=${live3.distanceM}m eta=${live3.etaMin}min`);
await api(`/api/rides/${rideId}/arrived`, 'POST');
let live4 = await api(`/api/rides/${rideId}/live`);
check('live: motorista chegou', live4.ride.state === 'arrived');
let start = await api(`/api/rides/${rideId}/start`, 'POST', { code: ride.ride.boardingCode });
check('viagem iniciou com código', start.status === 200);
await api(`/api/drivers/${driverId}/position`, 'POST', { lat: -23.295, lng: -47.660, heading: 150, speedKmh: 40 });
let live5 = await api(`/api/rides/${rideId}/live`);
check('live em viagem: ETA ao destino/parada + progresso', live5.ride.state === 'in_progress' && live5.etaMin != null && live5.progressPct >= 0,
  `eta=${live5.etaMin}min chegada=${live5.arrivalAt} progresso=${live5.progressPct}% alvo=${live5.target && live5.target.kind}`);
let done = await api(`/api/rides/${rideId}/complete`, 'POST');
check('viagem concluída', done.status === 200 && done.ride.status === 'completed');

// ganhos: meta, horas online, aceitação
await api(`/api/drivers/${driverId}/goal`, 'POST', { goalCents: 20000 });
let earn = await api(`/api/drivers/${driverId}/earnings`);
check('ganhos: meta/horas/aceitação', earn.goalCents === 20000 && earn.onlineHoursToday >= 0 && earn.acceptanceRate > 0,
  `meta=${earn.goalCents} onlineHoje=${earn.onlineHoursToday}h aceitacao=${earn.acceptanceRate}%`);

// preço dinâmico: vários pedidos aguardando > motoristas online
for (let i = 0; i < 3; i++) {
  await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.30, toLng: -47.66, fromLabel: 'Centro', toLabel: 'Perto', payment: 'pix' });
}
let q2 = await api('/api/quote', 'POST', { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645 });
check('preço dinâmico sobe com demanda', q2.surge.multiplier > 100 && q2.categories[0].fareCents > q2.categories[0].baseFareCents,
  `surge=${q2.surge.multiplier} demanda=${q2.surge.demand} oferta=${q2.surge.supply} preco=${q2.categories[0].fareCents} base=${q2.categories[0].baseFareCents}`);
let heat = await api('/api/demand/heatmap');
check('calor da demanda tem pontos', Array.isArray(heat.points) && heat.points.length > 0, 'pontos=' + heat.points.length);

// taxa de cancelamento: grátis desligado (0 min) -> cancelar após aceite cobra
await api('/api/admin/settings', 'POST', { cancelFreeMin: 0, cancelFeeCents: 700 });
let ride2 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.30, toLng: -47.66, fromLabel: 'Centro', toLabel: 'Perto', payment: 'cash' });
const off2 = ride2.dispatched && ride2.dispatched.id;
if (off2) await api(`/api/offers/${off2}/accept`, 'POST');
await new Promise(r => setTimeout(r, 1100));
let canc = await api(`/api/rides/${ride2.ride.id}/cancel`, 'POST', { by: 'passageiro', reason: 'teste' });
check('taxa de cancelamento cobrada', canc.cancelFeeCents === 700, 'taxa=' + canc.cancelFeeCents);
await api('/api/admin/settings', 'POST', { cancelFreeMin: 2, cancelFeeCents: 500 });

// overview sem hash
let ov = await api('/api/overview');
check('overview sem passwordHash/resetToken', !JSON.stringify(ov).includes('passwordHash') && !JSON.stringify(ov).includes('resetToken'));
console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
