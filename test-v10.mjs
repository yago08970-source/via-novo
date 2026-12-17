// Teste v10: zero erros, layout premium, entregas, fidelidade, chamada WebRTC,
// assistente, idiomas/tema, avatar, GPS Kalman, admin avançado/backup.
// Uso: node test-v10.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3120';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body, raw) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' },
    body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch {}
  return { status: r.status, text, ...j };
}
const FROM = { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645, fromLabel: 'Centro <script>', toLabel: 'Bairro' };
const appJs = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const styles = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
const manifestP = JSON.parse(fs.readFileSync(new URL('./public/manifest-passageiro.webmanifest', import.meta.url), 'utf8'));
const manifestD = JSON.parse(fs.readFileSync(new URL('./public/manifest-motorista.webmanifest', import.meta.url), 'utf8'));

// layout / cliente
check('splash + onboarding 3 telas', appJs.includes('via-splash') && appJs.includes('viaOnboarding') && appJs.includes('Peça em segundos') && appJs.includes('Fique online'));
check('tema escuro do passageiro + toggle', appJs.includes('toggleViaTheme') && styles.includes('body.via-dark'));
check('i18n PT/EN/ES com persistência', appJs.includes('VIA_I18N') && appJs.includes("via_lang") && appJs.includes('Where to?') && appJs.includes('¿A dónde?'));
check('assistente Via no cliente', appJs.includes('via-assistant-panel') && appJs.includes('askAssistant'));
check('entregas no cliente', appJs.includes('via-delivery-modal') && appJs.includes('submitDelivery'));
check('chamada WebRTC no cliente (STUN, sem número)', appJs.includes('RTCPeerConnection') && appJs.includes('stun.l.google.com') && appJs.includes('startViaCall'));
check('avatar comprimido no aparelho', appJs.includes('compressImageFile') && appJs.includes('uploadAvatar') && appJs.includes('uploadVehiclePhoto'));
check('erro global reportado ao servidor', appJs.includes("addEventListener('error'") && appJs.includes('/api/client-error') && appJs.includes('unhandledrejection'));
check('zero alert() e zero emoji de UI', !appJs.includes('alert(') && !/[\u{1F300}-\u{1FAFF}]/u.test(appJs));
check('escHtml anti-XSS nos templates', appJs.includes('const escHtml') && appJs.includes('escHtml(r.fromLabel)'));
check('animações/skeleton/reduced-motion', styles.includes('@keyframes viaSheetIn') && styles.includes('.skeleton') && styles.includes('prefers-reduced-motion'));
check('shortcuts PWA passageiro/motorista', manifestP.shortcuts?.length >= 2 && manifestD.shortcuts?.length >= 2);
check('assets v15 / SW via-v14', indexHtml.includes('/app.js?v=15') && sw.includes("const CACHE = 'via-v14'"));

// saúde e validação
let health = await api('/api/health');
check('health com versão/uptime/db', health.status === 200 && health.ok && health.version === '14.0.0' && health.db === 'ok' && typeof health.uptimeSec === 'number');
let badJson = await api('/api/quote', 'POST', null, '{quebrado');
check('JSON inválido retorna 400 (não silencia)', badJson.status === 400 && /JSON/.test(badJson.error || ''));
let badCoord = await api('/api/quote', 'POST', { fromLat: 999, fromLng: 0, toLat: 0, toLng: 0 });
check('coordenada inválida retorna 400', badCoord.status === 400);
let big = await api('/api/client-error', 'POST', null, JSON.stringify({ message: 'x'.repeat(200000) }));
check('payload gigante retorna 413', big.status === 413, 'status=' + big.status);
let ce = await api('/api/client-error', 'POST', { message: 'erro teste v10', appMode: 'passenger' });
check('client-error registrado', ce.status === 201 && ce.ok);
let notFound = await api('/api/nao-existe', 'POST', {});
check('rota inexistente 404 sem stack', notFound.status === 404 && !notFound.text.includes('at Object'));

// contas
let p = await api('/api/passengers/register', 'POST', { name: 'Passageira V10 😀', cpf: '99988877766', phone: '15994440002', email: 'v10@teste.com', password: 'senha123' });
const paxId = p.passenger.id;
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista V10', phone: '15994440001', email: 'mot@v10.com', password: 'senha123', cpf: '11122233366', cnh: '123', carModel: 'HB20 branco', plate: 'V10A1', vehicleType: 'carro' });
const drvId = d.driver.id;
await api(`/api/admin/drivers/${drvId}/approve`, 'POST');
await api(`/api/drivers/${drvId}/recharge`, 'POST', { amountCents: 50000, method: 'Pix' });
await api(`/api/drivers/${drvId}/online`, 'POST', { online: true, lat: -23.2840, lng: -47.6728, heading: 90 });
check('nome com emoji/unicode aceito', p.status === 201 && /V10/.test(p.passenger.name));

// avatar: jpeg mínimo válido + rejeição de arquivo falso e gigante
const tinyJpeg = Buffer.from([0xff,0xd8,0xff,0xe0,0,16,74,70,73,70,0,1,1,0,0,1,0,1,0,0,0xff,0xd9]).toString('base64');
let av = await api(`/api/passengers/${paxId}/avatar`, 'POST', { photo: { dataBase64: tinyJpeg, mimeType: 'image/jpeg' } });
check('avatar aceito e salvo', av.status === 200 && av.avatarUrl.startsWith('/uploads/'));
let avBad = await api(`/api/passengers/${paxId}/avatar`, 'POST', { photo: { dataBase64: Buffer.from('nao-e-imagem').toString('base64'), mimeType: 'image/jpeg' } });
check('avatar falso rejeitado', avBad.status === 400);
let avBig = await api(`/api/passengers/${paxId}/avatar`, 'POST', { photo: { dataBase64: Buffer.alloc(400 * 1024, 0xff).toString('base64'), mimeType: 'image/jpeg' } });
check('avatar acima do teto rejeitado', avBig.status === 400);
let veh = await api(`/api/drivers/${drvId}/vehicle`, 'POST', { photo: { dataBase64: tinyJpeg, mimeType: 'image/jpeg' }, electric: true });
check('foto do veículo + selo elétrico', veh.status === 200 && veh.driver.electric === 1 && !!veh.driver.vehiclePhotoUrl);

// GPS Kalman + snap
let pos1 = await api(`/api/drivers/${drvId}/position`, 'POST', { lat: -23.2840, lng: -47.6728, accuracyM: 40, speedKmh: 0 });
let pos2 = await api(`/api/drivers/${drvId}/position`, 'POST', { lat: -23.2845, lng: -47.6722, accuracyM: 40, speedKmh: 20 });
check('posição suavizada com precisão e snap', pos2.status === 200 && typeof pos2.accuracyM === 'number' && !!pos2.snapSource && pos2.rawLat === -23.2845,
  JSON.stringify({ acc: pos2.accuracyM, snap: pos2.snapSource }));
check('Kalman não teleporta (fica entre as leituras)', Math.abs(pos2.lat - (-23.2840)) < Math.abs(-23.2845 - (-23.2840)) + 0.002);

// fidelidade: regra baixa p/ gerar cupom numa corrida
await api('/api/admin/settings', 'POST', { loyaltyEnabled: true, loyaltyPointsPerReal: 10, loyaltyCouponPoints: 50, loyaltyCouponCents: 1000 });
let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'pix' });
check('corrida criada p/ fidelidade/chamada', ride.status === 201 && !!ride.dispatched);
let acc = await api(`/api/offers/${ride.dispatched.id}/accept`, 'POST', {});
check('aceite ok', acc.status === 200);

// chamada: sinalização
let ring = await api(`/api/rides/${ride.ride.id}/call/signal`, 'POST', { fromRole: 'passenger', fromId: paxId, kind: 'ring', payload: {} });
check('sinal de chamada criado com STUN', ring.status === 201 && /stun:/.test(ring.stun));
let sigs = await api(`/api/rides/${ride.ride.id}/call/signal?role=driver&since=0`);
check('motorista recebe sinal da chamada', sigs.signals?.some(s => s.kind === 'ring'));
let badSig = await api(`/api/rides/${ride.ride.id}/call/signal`, 'POST', { fromRole: 'passenger', kind: 'hack', payload: {} });
check('sinal inválido rejeitado', badSig.status === 400);

// assistente com contexto
let as1 = await api('/api/assistant', 'POST', { role: 'passenger', userId: paxId, rideId: ride.ride.id, question: 'Onde está meu motorista?' });
check('assistente responde com contexto da corrida', /Motorista V10/.test(as1.answer) && /V10A1/.test(as1.answer), as1.answer);
let as2 = await api('/api/assistant', 'POST', { role: 'passenger', userId: paxId, rideId: ride.ride.id, question: 'Quanto custa?' });
check('assistente responde preço fechado', /preço fechado/.test(as2.answer));
let as3 = await api('/api/assistant', 'POST', { role: 'passenger', userId: paxId, question: 'Quero falar com humano' });
check('assistente escala para suporte', as3.escalated === true);

await api(`/api/rides/${ride.ride.id}/arrived`, 'POST');
await api(`/api/rides/${ride.ride.id}/start`, 'POST', { code: ride.ride.boardingCode });
let done = await api(`/api/rides/${ride.ride.id}/complete`, 'POST', { lat: FROM.toLat, lng: FROM.toLng });
check('conclusão credita fidelidade', done.status === 200 && done.loyalty && done.loyalty.earned > 0, JSON.stringify(done.loyalty));
check('cupom de fidelidade gerado ao atingir pontos', !!done.loyalty.couponCode, done.loyalty.couponCode);
check('CO2 elétrico menor com economia', done.co2 && done.co2.electric && done.co2.savedKg > 0, JSON.stringify(done.co2));
let loy = await api(`/api/passengers/${paxId}/loyalty`);
check('painel de fidelidade com nível/eventos', loy.level && Array.isArray(loy.events) && loy.events.length >= 2);
let receipt = await api(`/api/rides/${ride.ride.id}/receipt`);
check('recibo traz CO2', !!receipt.co2 && typeof receipt.co2.co2Kg === 'number');

// entregas ponta a ponta
await api(`/api/drivers/${drvId}/position`, 'POST', { lat: -23.2840, lng: -47.6728, accuracyM: 20, speedKmh: 0 });
let del = await api('/api/deliveries/request', 'POST', { passengerId: paxId, ...FROM, recipientName: 'Maria', recipientPhone: '15999990000', size: 'medio', weightKg: 8, description: 'caixa', payment: 'pix' });
check('entrega criada com códigos e taxas', del.status === 201 && del.collectCode && del.deliverCode && del.breakdown.sizeFeeCents === 800 && del.breakdown.weightFeeCents === 300,
  JSON.stringify(del));
let delAcc = await api(`/api/offers/${del.dispatched.id}/accept`, 'POST', {});
check('motorista aceita entrega', delAcc.status === 200);
let wrongCollect = await api(`/api/deliveries/${del.ride.id}/collect`, 'POST', { code: '0000' === del.collectCode ? '1111' : '0000' });
check('código de coleta errado bloqueia', wrongCollect.status === 403);
let collect = await api(`/api/deliveries/${del.ride.id}/collect`, 'POST', { code: del.collectCode });
check('coleta com código certo', collect.status === 200 && collect.ride.status === 'in_progress');
let deliver = await api(`/api/deliveries/${del.ride.id}/deliver`, 'POST', { code: del.deliverCode, proofPhoto: { dataBase64: tinyJpeg, mimeType: 'image/jpeg' } });
check('entrega concluída com foto de comprovação', deliver.status === 200 && deliver.ride.status === 'completed' && !!deliver.ride.proofPhotoUrl);

// agendamento recorrente + preço travado + pré-motorista
const when = new Date(Date.now() + 86400000).toISOString();
let sched = await api('/api/rides/schedule', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'pix', scheduledFor: when, recurring: { frequency: 'weekly' } });
check('agendamento recorrente com preço travado', sched.status === 201 && sched.recurring?.frequency === 'weekly' && sched.priceLocked === true && !!sched.reminder);

// admin avançado + backup protegido
let analytics = await api('/api/admin/analytics');
check('funil + calor por hora + coortes', analytics.funnel.requested >= 2 && analytics.funnel.deliveries >= 1 &&
  Array.isArray(analytics.heatByHour) && Array.isArray(analytics.cohorts.drivers));
check('alertas incluem erros do cliente', analytics.alerts.clientErrors >= 1);
let backup = await api('/api/admin/backup', 'POST', {});
check('backup JSON sem senhas', backup.status === 200 && !!backup.tables && !backup.text.includes('passwordHash') && !backup.text.includes('adminPasswordHash'));
let backupCsv = await fetch(BASE + '/api/admin/backup?format=csv', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
check('backup CSV de corridas', backupCsv.status === 200 && (await backupCsv.text()).includes('fareCents'));

// admin sem senha configurada segue aberto; categorias/import exigem requireAdmin (aberto sem senha, mas rota existe)
let cat = await api('/api/admin/categories', 'POST', { name: 'Teste V10', multiplier: 120, description: 'x' });
check('categoria admin responde', cat.status === 200 && cat.categories.some(c => c.name === 'Teste V10'));

// apps + vazamento
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path); const t = await r.text();
  check(path + ' 200 com assets v15', r.status === 200 && t.includes('/app.js?v=15'));
}
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem hash/token', !ov.includes('passwordHash') && !ov.includes('resetToken') && !ov.includes('adminPasswordHash'));
console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
