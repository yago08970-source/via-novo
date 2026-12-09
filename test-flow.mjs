// Teste end-to-end do Via (novo) com dados falsos. Uso: node test-flow.mjs [baseUrl]
const BASE = process.argv[2] || 'http://localhost:3101';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
// 1. motorista
let d = await api('/api/drivers/register', 'POST', { name: 'Teste Motorista', phone: '15999990001', email: 'motorista@teste.com', password: 'senha123', cpf: '11122233344', cnh: '12345678900', carModel: 'HB20 branco', plate: 'TESTE1' });
check('cadastro motorista 201', d.status === 201, JSON.stringify(d.driver || d));
const driverId = d.driver.id;
let a = await api(`/api/admin/drivers/${driverId}/approve`, 'POST');
check('admin aprova motorista', a.driver?.status === 'approved');
let rec = await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 5000, method: 'Pix' });
check('recarga R$ 50 -> credito 5000', rec.driver?.creditCents === 5000, 'credito=' + rec.driver?.creditCents);
let on = await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
check('motorista online', on.driver?.online === 1);
// senha errada
let wrong = await api('/api/drivers/login', 'POST', { identifier: 'motorista@teste.com', password: 'errada' });
check('senha errada = 401', wrong.status === 401, 'status=' + wrong.status);
let login = await api('/api/drivers/login', 'POST', { identifier: '15999990001', password: 'senha123' });
check('login por telefone ok', login.status === 200 && login.driver?.id === driverId);
// 2. passageiro
let p = await api('/api/passengers/register', 'POST', { name: 'Teste Passageiro', cpf: '99988877766', phone: '15999990002' });
check('cadastro passageiro 201', p.status === 201);
const paxId = p.passenger.id;
// 3. corrida ~5 km em Boituva
let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645, fromLabel: 'Centro, Boituva', toLabel: 'Bairro Teste, Boituva', payment: 'pix' });
check('pedido corrida 201', ride.status === 201, JSON.stringify(ride.ride || ride));
const rideId = ride.ride.id;
console.log('  distancia_km=', ride.ride.distanceKm.toFixed(2), 'duracao_min=', ride.ride.durationMin, 'tarifa_sugerida_cents=', ride.ride.suggestedFareCents, 'codigo=', ride.ride.boardingCode, 'fonte_rota=', ride.routeSource);
check('despacho automatico p/ motorista mais proximo', ride.dispatched?.driverId === driverId, JSON.stringify(ride.dispatched));
check('distancia entre 4 e 9 km', ride.ride.distanceKm > 4 && ride.ride.distanceKm < 9);
// 4. contraproposta
const suggested = ride.ride.suggestedFareCents;
let counter = await api(`/api/rides/${rideId}/counteroffer`, 'POST', { driverId, fareCents: suggested + 500 });
check('contraproposta 201', counter.status === 201, JSON.stringify(counter.offer || counter));
const offerId = counter.offer.id;
// 5. passageiro aceita a contraproposta
let acc = await api(`/api/offers/${offerId}/accept`, 'POST');
check('aceitar contraproposta 200', acc.status === 200 && acc.ride?.status === 'accepted' && acc.ride?.fareCents === suggested + 500, 'fare=' + acc.ride?.fareCents);
const fare = acc.ride.fareCents;
// 6. codigo errado bloqueia inicio
let badCode = await api(`/api/rides/${rideId}/start`, 'POST', { code: '0000' });
check('codigo errado = 403', badCode.status === 403, 'status=' + badCode.status);
// chat
let msg = await api(`/api/rides/${rideId}/messages`, 'POST', { senderRole: 'passenger', senderId: paxId, text: 'Estou na porta, de camiseta azul.' });
check('chat passageiro->motorista 201', msg.status === 201);
// 7. codigo certo inicia, concluir abate credito
let start = await api(`/api/rides/${rideId}/start`, 'POST', { code: ride.ride.boardingCode });
check('codigo certo inicia viagem', start.status === 200 && start.ride?.status === 'in_progress');
let done = await api(`/api/rides/${rideId}/complete`, 'POST');
check('concluir viagem', done.status === 200 && done.ride?.status === 'completed');
console.log('  tarifa_cents=', fare, 'credito_antes=5000 credito_depois=', done.driver?.creditCents, 'esperado=', 5000 - fare);
check('credito caiu exatamente pela tarifa', done.driver?.creditCents === 5000 - fare);
// avaliacao mutua
let rate = await api(`/api/rides/${rideId}/rate`, 'POST', { role: 'passenger', stars: 5 });
check('avaliacao 5 estrelas', rate.status === 200);
// 8. credito insuficiente bloqueia aceite
let d2 = await api('/api/drivers/register', 'POST', { name: 'Sem Credito', phone: '15999990003', email: 'semcredito@teste.com', password: 'senha123', cpf: '22233344455', cnh: '999', carModel: 'Onix', plate: 'TESTE2' });
await api(`/api/admin/drivers/${d2.driver.id}/approve`, 'POST');
await api(`/api/drivers/${driverId}/online`, 'POST', { online: false }); // tira o 1o da disputa
await api(`/api/drivers/${d2.driver.id}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
let ride2 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 2, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.30, toLng: -47.66, fromLabel: 'Centro', toLabel: 'Perto', payment: 'cash' });
check('2a corrida categoria Conforto despachada p/ motorista sem credito', ride2.dispatched?.driverId === d2.driver.id, JSON.stringify(ride2.dispatched));
let offers2 = await api(`/api/rides/${ride2.ride.id}`);
const pendingOffer = offers2.offers.find(o => o.status === 'pending');
let noCredit = await api(`/api/offers/${pendingOffer.id}/accept`, 'POST');
check('credito insuficiente = 402', noCredit.status === 402, 'status=' + noCredit.status + ' ' + (noCredit.error || ''));
console.log('  tarifa_conforto_cents=', ride2.ride.fareCents, 'distancia_km=', ride2.ride.distanceKm.toFixed(2));
// 9. import CSV
let imp = await api('/api/admin/import', 'POST', { kind: 'passengers', csv: 'nome,cpf,telefone\nImportado Um,12345678901,15999990010\nImportado Dois,12345678902,15999990011' });
check('import CSV 2 passageiros', imp.imported === 2, JSON.stringify(imp));
// 10. overview
let ov = await api('/api/overview');
check('overview: 2 motoristas, 3 passageiros, 1 concluida', ov.stats?.totalDrivers === 2 && ov.stats?.totalPassengers === 3 && ov.stats?.completedRides === 1, JSON.stringify(ov.stats));
console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
