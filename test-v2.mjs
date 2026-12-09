// Testes v2 (lista completa) no Via (novo). Uso: node test-flahscar.mjs [baseUrl]
const BASE = process.argv[2] || 'http://localhost:3102';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (Array.isArray(j)) return { status: r.status, items: j };
  return { status: r.status, ...j };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// categorias SUV/Moto
let ov0 = await api('/api/overview');
check('categorias: 4 (Economico, Conforto, SUV, Moto)', ov0.categories?.length === 4, JSON.stringify(ov0.categories?.map(c => c.name + ' x' + c.multiplier / 100)));
const suv = ov0.categories.find(c => c.name === 'SUV'), moto = ov0.categories.find(c => c.name === 'Moto');
check('SUV x1.8 e Moto x0.7', suv?.multiplier === 180 && moto?.multiplier === 70);

// passageiro com login + indicação
let p1 = await api('/api/passengers/register', 'POST', { name: 'Ana Passageira', cpf: '11111111111', phone: '15990000001', email: 'ana@teste.com', password: 'senha123' });
check('passageiro com email+senha 201', p1.status === 201 && !!p1.passenger?.referralCode, 'ref=' + p1.passenger?.referralCode);
const paxId = p1.passenger.id, refCode = p1.passenger.referralCode;
let login = await api('/api/passengers/login', 'POST', { identifier: 'ana@teste.com', password: 'senha123' });
check('login passageiro ok', login.status === 200 && login.passenger?.id === paxId);
let forgot = await api('/api/passengers/forgot', 'POST', { identifier: 'ana@teste.com' });
check('recuperacao gera codigo 6 digitos', forgot.status === 200 && /^\d{6}$/.test(forgot.recoveryCode || ''), 'code=' + forgot.recoveryCode);
let reset = await api('/api/passengers/reset', 'POST', { identifier: 'ana@teste.com', code: forgot.recoveryCode, newPassword: 'nova123' });
check('reset de senha ok', reset.status === 200);
let login2 = await api('/api/passengers/login', 'POST', { identifier: 'ana@teste.com', password: 'nova123' });
check('login com senha nova ok', login2.status === 200);
// indicação: novo passageiro usando código da Ana ganha cupom
let p2 = await api('/api/passengers/register', 'POST', { name: 'Bruno Indicado', cpf: '22222222222', phone: '15990000002', email: 'bruno@teste.com', password: 'senha123', referralCode: refCode });
check('cadastro com indicacao 201', p2.status === 201);
let coupons = await api('/api/admin/coupons');
const indCoupons = coupons.items.filter(c => c.code.startsWith('IND'));
check('indicacao gerou cupons R$ 5 p/ ambos', indCoupons.length >= 2 && indCoupons.every(c => c.value === 500), JSON.stringify(indCoupons.map(c => c.code)));
// favoritos
let fav = await api(`/api/passengers/${paxId}/favorites`, 'POST', { label: 'Casa', address: 'Rua Teste, Boituva', lat: -23.2833, lng: -47.6722 });
check('favorito salvo', fav.status === 201);
let favs = await api(`/api/passengers/${paxId}/favorites`);
check('favoritos listados', favs.items.length === 1 && favs.items[0].label === 'Casa');
// cupom admin 10%
let cp = await api('/api/admin/coupons', 'POST', { code: 'BOITUVA10', kind: 'percent', value: 10 });
check('cupom admin criado', cp.status === 201 && cp.coupon?.code === 'BOITUVA10');

// motoristas: carro e moto
let dCar = await api('/api/drivers/register', 'POST', { name: 'Carlos Carro', phone: '15990000010', email: 'carlos@teste.com', password: 'senha123', cpf: '33333333333', cnh: '111', carModel: 'HB20 branco', plate: 'CAR1234', vehicleType: 'carro' });
let dMoto = await api('/api/drivers/register', 'POST', { name: 'Marcos Moto', phone: '15990000011', email: 'marcos@teste.com', password: 'senha123', cpf: '44444444444', cnh: '222', carModel: 'Honda CG', plate: 'MOT1234', vehicleType: 'moto' });
check('motoristas carro+moto cadastrados', dCar.status === 201 && dMoto.status === 201);
const carId = dCar.driver.id, motoId = dMoto.driver.id;
await api(`/api/admin/drivers/${carId}/approve`, 'POST');
await api(`/api/admin/drivers/${motoId}/approve`, 'POST');
let ver = await api(`/api/admin/drivers/${carId}/verify`, 'POST', { verified: true });
check('identidade verificada', ver.driver?.identityVerified === 1);
await api(`/api/drivers/${carId}/recharge`, 'POST', { amountCents: 10000, method: 'Pix' });
await api(`/api/drivers/${motoId}/recharge`, 'POST', { amountCents: 10000, method: 'Pix' });
await api(`/api/drivers/${carId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
await api(`/api/drivers/${motoId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
// Moto só despacha p/ moto
let rideMoto = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: moto.id, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645, fromLabel: 'Centro', toLabel: 'Bairro', payment: 'pix' });
check('corrida Moto despacha p/ moto', rideMoto.dispatched?.driverId === motoId, JSON.stringify(rideMoto.dispatched));
await api(`/api/rides/${rideMoto.ride.id}/cancel`, 'POST', { reason: 'teste', by: 'passenger' });
// SUV preço x1.8
let rideSuv = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: suv.id, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645, fromLabel: 'Centro', toLabel: 'Bairro', payment: 'pix' });
const ecoFare = Math.round((500 + 200 * rideSuv.ride.distanceKm));
check('SUV = 1.8x do Economico', Math.abs(rideSuv.ride.fareCents - Math.round(ecoFare * 1.8)) <= 2, `suv=${rideSuv.ride.fareCents} eco~${ecoFare}`);

// corrida com cupom 10% + terceiro
let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645, fromLabel: 'Centro, Boituva', toLabel: 'Bairro Teste, Boituva', payment: 'pix', couponCode: 'BOITUVA10', thirdPartyName: 'Tia Maria', thirdPartyPhone: '15990000099' });
check('cupom 10% aplicado', ride.discountCents > 0 && ride.ride.fareCents === ride.ride.suggestedFareCents - ride.discountCents, `desconto=${ride.discountCents} fare=${ride.ride.fareCents} sugerido=${ride.ride.suggestedFareCents}`);
check('corrida p/ terceiro registrada', ride.ride.thirdPartyName === 'Tia Maria');
check('codigo de compartilhamento gerado', !!ride.ride.shareCode);
const rideId = ride.ride.id;
let share = await api(`/api/share/${ride.ride.shareCode}`);
check('link compartilhar mostra status', share.rideId === rideId && share.status === 'requesting');
// corrida agendada
let sched = await api('/api/rides/schedule', 'POST', { passengerId: paxId, categoryId: 1, fromLat: -23.2833, fromLng: -47.6722, toLat: -23.30, toLng: -47.66, fromLabel: 'Centro', toLabel: 'Perto', payment: 'cash', scheduledFor: new Date(Date.now() + 3600000).toISOString() });
check('corrida agendada criada', sched.status === 201 && sched.ride?.status === 'scheduled');
let schedAct = await api(`/api/rides/${sched.ride.id}/activate-scheduled`, 'POST');
check('agendada ativada e despachada', schedAct.status === 200 && schedAct.ride?.status === 'requesting' && !!schedAct.dispatched);
await api(`/api/rides/${sched.ride.id}/cancel`, 'POST', { reason: 'teste', by: 'passenger' });

// corrida dupla: dois motoristas tentam aceitar a mesma oferta
// usa a oferta despachada da corrida principal (carro)
let detail = await api(`/api/rides/${rideId}`);
const offer = detail.offers.find(o => o.status === 'pending');
check('oferta pendente existe', !!offer, JSON.stringify(detail.offers));
let [a1, a2] = await Promise.all([
  api(`/api/offers/${offer.id}/accept`, 'POST'),
  api(`/api/offers/${offer.id}/accept`, 'POST'),
]);
const oks = [a1, a2].filter(x => x.status === 200).length;
const conflicts = [a1, a2].filter(x => x.status === 409).length;
check('aceite duplo: 1 ok + 1 conflito 409', oks === 1 && conflicts === 1, `status=${a1.status},${a2.status}`);
let accepted = a1.status === 200 ? a1 : a2;
check('tempo de resposta registrado', accepted.ride?.responseMs != null && accepted.ride.responseMs >= 0, 'responseMs=' + accepted.ride?.responseMs);
// chegada, inicio com codigo, concluir
await api(`/api/rides/${rideId}/arrived`, 'POST');
let start = await api(`/api/rides/${rideId}/start`, 'POST', { code: accepted.ride.boardingCode });
check('inicio com codigo ok', start.status === 200);
// comissão 10% no admin
await api('/api/admin/settings', 'POST', { baseCents: 500, perKmCents: 200, commissionPct: 10 });
let done = await api(`/api/rides/${rideId}/complete`, 'POST');
const fare = accepted.ride.fareCents;
const expectedCommission = Math.round(fare * 0.10);
check('conclusao com comissao 10%', done.status === 200, JSON.stringify(done.ride || done));
let rc = await api(`/api/rides/${rideId}/receipt`);
check('comprovante: desconto + comissao + total', rc.discountCents === ride.discountCents && rc.commissionCents === expectedCommission && rc.totalDebitedCents === fare + expectedCommission, JSON.stringify({ d: rc.discountCents, c: rc.commissionCents, t: rc.totalDebitedCents }));
const creditAfter = done.driver.creditCents;
check('credito = 10000 - fare - comissao', creditAfter === 10000 - fare - expectedCommission, `credito=${creditAfter} esperado=${10000 - fare - expectedCommission}`);
// ganhos motorista
let earn = await api(`/api/drivers/${carId}/earnings`);
check('ganhos dia/semana/mes', earn.day === fare && earn.week === fare && earn.month === fare, JSON.stringify({ day: earn.day, week: earn.week, month: earn.month }));
// notificações
let notif = await api(`/api/drivers/${carId}/notifications`);
check('notificacao de corrida p/ motorista', notif.items.length >= 1);
// denúncia + suporte
let comp = await api(`/api/rides/${rideId}/complaint`, 'POST', { role: 'passenger', reporterId: paxId, text: 'Motorista demorou muito.' });
check('denuncia criada', comp.status === 201);
let sup = await api('/api/support', 'POST', { role: 'passenger', senderId: paxId, text: 'Preciso de ajuda com a corrida.' });
check('mensagem de suporte criada', sup.status === 201);
let supList = await api('/api/admin/support');
check('admin ve suporte', supList.items.length >= 1);
let reply = await api(`/api/admin/support/${sup.message.id}/reply`, 'POST', { text: 'Vamos verificar.' });
check('admin responde suporte', reply.status === 201);
let compRes = await api(`/api/admin/complaints/${comp.complaint.id}/resolve`, 'POST');
check('denuncia resolvida', compRes.status === 200);
// relatórios
let rep = await api('/api/admin/reports');
check('relatorios por dia/pagamento/categoria', rep.byDay?.length >= 1 && rep.byPayment?.length >= 1 && rep.byCategory?.length >= 1, JSON.stringify(rep));
// estorno devolve crédito
let refund = await api(`/api/admin/rides/${rideId}/refund`, 'POST');
check('estorno devolve fare+comissao', refund.status === 200 && refund.refundedCents === fare + expectedCommission && refund.driver?.creditCents === 10000, JSON.stringify(refund));
let refund2 = await api(`/api/admin/rides/${rideId}/refund`, 'POST');
check('2o estorno bloqueado 409', refund2.status === 409);
// admin totais incluem canceladas
let ov = await api('/api/overview');
check('overview: canceladas e em andamento', ov.stats?.cancelledRides >= 2, JSON.stringify(ov.stats));
check('admin log registrado', (ov.adminLog || []).length >= 3, 'log=' + (ov.adminLog || []).length);
// exclusão de conta
let del = await api(`/api/passengers/${paxId}/delete`, 'POST');
check('excluir conta anonimiza', del.status === 200);
let login3 = await api('/api/passengers/login', 'POST', { identifier: 'ana@teste.com', password: 'nova123' });
check('login apos exclusao falha', login3.status === 401);

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
