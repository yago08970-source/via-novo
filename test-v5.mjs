// Teste v5 do Via (novo): SSE, configurações reais, missões, despacho manual,
// CSV, ganhos detalhados, carteira, destino, saque, broadcast e sem hashes.
// Uso: node test-v5.mjs [baseUrl]  (banco fresco)
const BASE = process.argv[2] || 'http://localhost:3108';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = {}; try { j = JSON.parse(text); } catch {}
  return { status: r.status, text, headers: r.headers, ...j };
}
const FROM = { fromLat: -23.2833, fromLng: -47.6722, fromLabel: 'Centro, Boituva' };
const TO = { toLat: -23.305, toLng: -47.645, toLabel: 'Bairro Teste, Boituva' };

// cadastros
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista V5', phone: '15991110001', email: 'v5motorista@teste.com', password: 'senha123', cpf: '10120230344', cnh: '123', carModel: 'HB20 branco', plate: 'V5A1234', vehicleType: 'carro' });
check('cadastro motorista sem hash', d.status === 201 && !d.text.includes('passwordHash'), 'status=' + d.status);
const driverId = d.driver.id;
await api(`/api/admin/drivers/${driverId}/approve`, 'POST', {});
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 5000, method: 'Pix' });
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: FROM.fromLat, lng: FROM.fromLng });
let p = await api('/api/passengers/register', 'POST', { name: 'Passageira V5', cpf: '50560670788', phone: '15991110002', email: 'v5passageira@teste.com', password: 'senha123' });
check('cadastro passageira sem hash', p.status === 201 && !p.text.includes('passwordHash') && !p.text.includes('resetToken'));
const paxId = p.passenger.id;
let login = await api('/api/passengers/login', 'POST', { identifier: 'v5passageira@teste.com', password: 'senha123' });
check('login passageira sem hash', login.status === 200 && !login.text.includes('passwordHash'));

// configurações afetam tarifa: mínimo e base/km
let set1 = await api('/api/admin/settings', 'POST', { minFareCents: 900, baseCents: 500, perKmCents: 200, missionEnabled: 1, missionRides: 1, missionBonusCents: 1500, ownerPixKey: 'via@pix.teste', cityName: 'Boituva', dispatchRadiusKm: 15, offerTimeoutSec: 30 });
check('config salva (mínimo/missão/pix)', set1.settings?.minFareCents === 900 && set1.settings?.missionBonusCents === 1500 && set1.settings?.ownerPixKey === 'via@pix.teste' && !set1.text.includes('adminPasswordHash'));
let qShort = await api('/api/quote', 'POST', { ...FROM, toLat: -23.284, toLng: -47.673, });
const ecoShort = qShort.categories.find(c => c.name === 'Econômico');
check('tarifa mínima aplicada na cotação', ecoShort.fareCents >= 900, 'fare=' + ecoShort.fareCents);
check('cotação com detalhamento', ecoShort.breakdown && ecoShort.breakdown.baseCents === 500 && ecoShort.breakdown.totalCents === ecoShort.fareCents, JSON.stringify(ecoShort.breakdown));
let q1 = await api('/api/quote', 'POST', { ...FROM, ...TO });
const eco1 = q1.categories.find(c => c.name === 'Econômico').fareCents;
await api('/api/admin/settings', 'POST', { baseCents: 1000, perKmCents: 300 });
let q2 = await api('/api/quote', 'POST', { ...FROM, ...TO });
const eco2 = q2.categories.find(c => c.name === 'Econômico').fareCents;
check('mudar base/km muda a tarifa', eco2 > eco1, `antes=${eco1} depois=${eco2}`);
await api('/api/admin/settings', 'POST', { baseCents: 500, perKmCents: 200, minFareCents: 700, commissionPct: 0, cancelFeeCents: 700, cancelFreeMin: 0 });

// SSE: conectar como motorista e receber evento de oferta ao pedir corrida
const ac = new AbortController();
const sseRes = await fetch(`${BASE}/api/events?role=driver&id=${driverId}`, { signal: ac.signal });
check('SSE conecta (200 text/event-stream)', sseRes.status === 200 && (sseRes.headers.get('content-type') || '').includes('text/event-stream'));
let sseText = '';
const reader = sseRes.body.getReader();
const decoder = new TextDecoder();
const ssePump = (async () => { try { while (true) { const { done, value } = await reader.read(); if (done) break; sseText += decoder.decode(value, { stream: true }); } } catch {} })();
await new Promise(r => setTimeout(r, 300));
check('SSE hello recebido', sseText.includes('event: hello'));

let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, ...TO, payment: 'pix' });
check('corrida pedida e despachada', ride.status === 201 && ride.dispatched?.driverId === driverId, JSON.stringify(ride.dispatched));
await new Promise(r => setTimeout(r, 600));
check('SSE entregou evento de oferta', sseText.includes('event: offer') && sseText.includes('"rideId":' + ride.ride.id), sseText.slice(-300));
ac.abort(); await ssePump.catch(() => {});

const rideId = ride.ride.id, fare = ride.ride.fareCents;
let offers = await api(`/api/drivers/${driverId}/offers`);
const offer = offers.find ? null : null;
let rideDetail = await api(`/api/rides/${rideId}`);
const pending = rideDetail.offers.find(o => o.status === 'pending');
let acc = await api(`/api/offers/${pending.id}/accept`, 'POST');
check('aceite da oferta', acc.status === 200 && acc.ride?.status === 'accepted');
let split = await api(`/api/rides/${rideId}/split`, 'POST', { people: 2, names: ['Ana', 'Bia'] });
check('dividir tarifa registrado', split.split?.perPersonCents === Math.ceil(fare / 2), JSON.stringify(split.split));
await api(`/api/rides/${rideId}/arrived`, 'POST');
let start = await api(`/api/rides/${rideId}/start`, 'POST', { code: ride.ride.boardingCode });
check('início com código', start.status === 200);
let done = await api(`/api/rides/${rideId}/complete`, 'POST');
check('conclusão com detalhamento', done.status === 200 && done.breakdown?.driverNetCents === fare - (done.breakdown?.commissionCents || 0), JSON.stringify(done.breakdown));
check('missão pagou bônus em crédito', done.mission?.bonusCents === 1500, JSON.stringify(done.mission));
check('crédito = 5000 - tarifa + bônus', done.driver?.creditCents === 5000 - fare + 1500, 'credito=' + done.driver?.creditCents + ' fare=' + fare);
let rate = await api(`/api/rides/${rideId}/rate`, 'POST', { role: 'passenger', stars: 5, tags: ['carro limpo', 'pontual'], comment: 'Ótimo!' });
check('avaliação com tags/comentário', rate.status === 200 && rate.tags?.length === 2);
let lost = await api(`/api/rides/${rideId}/lost-item`, 'POST', { text: 'Guarda-chuva preto' });
check('item esquecido registrado', lost.status === 201);

// ganhos detalhados somam
let earn = await api(`/api/drivers/${driverId}/earnings`);
check('ganhos: breakdown líquido soma', earn.breakdown?.length >= 1 && earn.breakdown[0].netCents === earn.breakdown[0].fareCents - earn.breakdown[0].commissionCents, JSON.stringify(earn.breakdown?.[0]));
check('ganhos: gráfico por dia', Array.isArray(earn.byDay) && earn.byDay.some(x => x.netCents === fare), JSON.stringify(earn.byDay));
check('missão marcada como recebida', earn.missions?.claimed === true && earn.missions?.progress >= 1, JSON.stringify(earn.missions));

// taxa de cancelamento pela configuração (700, grátis 0 min)
let ride2 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, ...TO, payment: 'cash' });
let detail2 = await api(`/api/rides/${ride2.ride.id}`);
let acc2 = await api(`/api/offers/${detail2.offers.find(o => o.status === 'pending').id}/accept`, 'POST');
check('2ª corrida aceita p/ testar cancelamento', acc2.status === 200);
const creditBeforeCancel = (await api('/api/overview')).drivers.find(x => x.id === driverId).creditCents;
let cancel = await api(`/api/rides/${ride2.ride.id}/cancel`, 'POST', { by: 'passageiro', reason: 'mudei de ideia' });
check('taxa de cancelamento da config cobrada', cancel.cancelFeeCents === 700, 'fee=' + cancel.cancelFeeCents);
const creditAfterCancel = (await api('/api/overview')).drivers.find(x => x.id === driverId).creditCents;
check('taxa creditada ao motorista', creditAfterCancel === creditBeforeCancel + 700, `${creditBeforeCancel}->${creditAfterCancel}`);

// despacho manual do admin
let d2 = await api('/api/drivers/register', 'POST', { name: 'Motorista Manual', phone: '15991110003', email: 'manual@teste.com', password: 'senha123', cpf: '90980870766', cnh: '456', carModel: 'Onix prata', plate: 'MAN1234', vehicleType: 'carro' });
await api(`/api/admin/drivers/${d2.driver.id}/approve`, 'POST', {});
await api(`/api/drivers/${d2.driver.id}/recharge`, 'POST', { amountCents: 5000 });
await api(`/api/drivers/${d2.driver.id}/online`, 'POST', { online: true, lat: -23.29, lng: -47.68 });
let ride3 = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, ...TO, payment: 'pix' });
let manual = await api(`/api/admin/rides/${ride3.ride.id}/dispatch-manual`, 'POST', { driverId: d2.driver.id });
check('despacho manual do admin', manual.status === 201 && manual.dispatched?.driverId === d2.driver.id && manual.dispatched?.manual === true, JSON.stringify(manual.dispatched));
let manualOffers = await (await fetch(`${BASE}/api/drivers/${d2.driver.id}/offers`)).json();
check('oferta manual chegou ao motorista', Array.isArray(manualOffers) && manualOffers.some(o => o.rideId === ride3.ride.id && o.kind === 'manual'));

// carteira / recentes / contatos de confiança
let wrec = await api(`/api/passengers/${paxId}/wallet/recharge`, 'POST', { amountCents: 2000 });
check('carteira passageira recarregada', wrec.walletCents === 2000);
let wallet = await api(`/api/passengers/${paxId}/wallet`);
check('carteira lista pagamentos/cupons', wallet.walletCents === 2000 && wallet.payments.length >= 1 && Array.isArray(wallet.coupons));
let recents = await api(`/api/passengers/${paxId}/recents`);
check('destinos recentes', recents.recents?.some(r => r.label === TO.toLabel), JSON.stringify(recents.recents));
let trusted = await api(`/api/passengers/${paxId}/trusted-contacts`, 'POST', { contacts: [{ name: 'Mãe', phone: '15999998888' }] });
check('contatos de confiança salvos', trusted.trustedContacts?.[0]?.name === 'Mãe');
// pagamento com saldo Via debita a carteira ao concluir
let rideW = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, ...TO, payment: 'wallet' });
let detailW = await api(`/api/rides/${rideW.ride.id}`);
await api(`/api/offers/${detailW.offers.find(o => o.status === 'pending').id}/accept`, 'POST');
await api(`/api/rides/${rideW.ride.id}/start`, 'POST', { code: rideW.ride.boardingCode });
let doneW = await api(`/api/rides/${rideW.ride.id}/complete`, 'POST');
let walletAfter = await api(`/api/passengers/${paxId}/wallet`);
check('saldo Via debitado ao concluir', doneW.status === 200 && walletAfter.walletCents === 2000 - rideW.ride.fareCents, 'saldo=' + walletAfter.walletCents + ' fare=' + rideW.ride.fareCents);

// motorista: config, modo destino, saque
let dset = await api(`/api/drivers/${driverId}/settings`, 'POST', { soundOn: true, vibrationOn: false, navApp: 'waze', acceptedCategories: [1, 2], docExpiry: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10), goalCents: 30000 });
check('config do motorista salva + aviso documento', dset.driver?.navApp === 'waze' && dset.docWarning === true, JSON.stringify({ nav: dset.driver?.navApp, days: dset.docExpiryDays }));
let dest = await api(`/api/drivers/${driverId}/destination-mode`, 'POST', { lat: TO.toLat, lng: TO.toLng, label: 'Casa' });
check('modo destino ativado', dest.ok === true && dest.remainingToday === 1);
let wd = await api(`/api/drivers/${driverId}/withdraw`, 'POST', { amountCents: 1000, pixKey: 'motorista@pix.teste' });
check('saque registrado e debitado', wd.status === 201 && wd.withdrawal?.status === 'requested', JSON.stringify(wd.withdrawal));

// broadcast + CSV
let bc = await api('/api/admin/broadcast', 'POST', { audience: 'all', text: 'Promoção de sexta no Via!' });
check('broadcast enviado p/ todos', bc.status === 201 && bc.sent >= 3, 'sent=' + bc.sent);
for (const kind of ['rides', 'drivers', 'finance']) {
  const r = await fetch(`${BASE}/api/admin/export?kind=${kind}`);
  const csv = await r.text();
  check('CSV ' + kind, r.status === 200 && (r.headers.get('content-type') || '').includes('text/csv') && csv.includes(',') && csv.split('\n').length >= 2, csv.split('\n')[0]);
}

// apps separados: /passageiro /motorista /admin + manifests distintos
for (const [route, app, manifest] of [['/passageiro', 'passenger', 'manifest-passageiro'], ['/motorista', 'driver', 'manifest-motorista'], ['/admin', 'admin', 'manifest-admin']]) {
  const r = await fetch(BASE + route);
  const html = await r.text();
  check('app ' + route + ' serve 200 com manifest próprio', r.status === 200 && html.includes(manifest) && html.includes('window.__VIA_APP__="' + app + '"'), 'status=' + r.status);
  const m = await fetch(BASE + '/' + manifest + '.webmanifest');
  const mj = await m.json();
  check('manifest ' + route, m.status === 200 && mj.start_url === route && mj.scope === route && /Via/.test(mj.name), mj.name + ' ' + mj.start_url);
  const sw = await fetch(BASE + route + '/sw.js');
  const swText = await sw.text();
  check('service worker ' + route, sw.status === 200 && swText.includes('via-' + route.slice(1) + '-v10'));
}
let root = await fetch(BASE + '/');
check('raiz / serve 200', root.status === 200);

// overview sem hashes + senha do admin pela config (por último)
let ov = await api('/api/overview');
check('overview sem hashes/tokens', !ov.text.includes('passwordHash') && !ov.text.includes('resetToken') && !ov.text.includes('adminPasswordHash'));
await api('/api/admin/settings', 'POST', { adminPasswordNew: 'admin123' });
let ov2 = await api('/api/overview');
check('senha admin definida sem vazar hash', ov2.settings?.adminPasswordSet === true && !ov2.text.includes('adminPasswordHash'));
let bcNoPass = await api('/api/admin/broadcast', 'POST', { audience: 'drivers', text: 'sem senha' });
check('admin protegido sem senha = 403', bcNoPass.status === 403, 'status=' + bcNoPass.status);
let bcPass = await api('/api/admin/broadcast', 'POST', { audience: 'drivers', text: 'com senha', adminPassword: 'admin123' });
check('admin com senha funciona', bcPass.status === 201);

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
