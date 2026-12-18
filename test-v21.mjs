// Teste v21: FOTO REAL de todos os modelos (Wikimedia Commons), sem desenho
// no cartão do passageiro / Veículos / cadastro / acompanhar.
// Uso: PORT=3131 APP_DB_PATH=/tmp/x.db node server.js & node test-v21.mjs
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3131';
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
const credits = JSON.parse(fs.readFileSync(new URL('./public/vehicles/credits.json', import.meta.url), 'utf8'));

check('assets v22 / SW via-v22', html.includes('/app.js?v=23') && html.includes('/styles.css?v=23') &&
  sw.includes("const CACHE = 'via-v22'") && sw.includes('/app.js?v=23'));
const health = await api('/api/health');
check('health 22.0.0', health.ok && health.version === '22.0.0' && health.db === 'ok');

// manifesto: 118/118 com foto real, arquivo existe, tamanho são, crédito
check('manifesto 118 modelos', credits.count === 118 && credits.totalModels === 118 && credits.missing.length === 0,
  credits.count + '/' + credits.totalModels);
let filesOk = 0, totalBytes = 0, creditsOk = 0;
for (const v of Object.values(credits.photos)) {
  const p = new URL('./public' + v.photo, import.meta.url);
  if (fs.existsSync(p) && fs.statSync(p).size > 8000) filesOk++;
  totalBytes += v.bytes || 0;
  if (v.license && v.source) creditsOk++;
}
check('118 arquivos de foto existem >8KB', filesOk === 118, String(filesOk));
check('118 créditos com licença+fonte', creditsOk === 118, String(creditsOk));
check('total fotos < 30MB', totalBytes < 30 * 1048576, (totalBytes / 1048576).toFixed(2) + 'MB');

// catálogo API traz photo em todos os modelos
const cat = await api('/api/vehicles/catalog');
const allModels = (cat.brands || []).flatMap(b => b.models);
check('catálogo 22 marcas/118 modelos com photo', cat.brandCount === 22 && cat.modelCount === 118 &&
  allModels.every(m => (m.photo || '').includes('Special:FilePath') || /^\/vehicles\/[a-z0-9-]+\.jpg$/.test(m.photo || '')), allModels.length + ' modelos');
const hb20 = allModels.find(m => m.brand === 'Hyundai' && m.model === 'HB20');
check('HB20 photo slug', hb20 && hb20.photo.includes('Special:FilePath'));

// foto servida de verdade (JPEG)
const img = await fetch(BASE + '/vehicles/hyundai-hb20.jpg');
const buf = Buffer.from(await img.arrayBuffer());
check('GET foto HB20 200 JPEG', img.status === 200 && (img.headers.get('content-type') || '').includes('image/jpeg') &&
  buf[0] === 0xff && buf[1] === 0xd8 && buf.length > 8000, buf.length + ' bytes');
const cred = await api('/vehicles/credits.json');
check('credits.json servido', cred.count === 118);

// fluxo: motorista com veículo do catálogo -> passageiro vê foto real no live/share
const d = await api('/api/drivers/register', 'POST', { name: 'Foto Teste', phone: '15999990021', email: 'foto@teste.com',
  password: 'senha123', cpf: '11122233355', cnh: '12345678901', carModel: 'Hyundai HB20', plate: 'FOTO1',
  vehicleBrand: 'Hyundai', vehicleModel: 'HB20', vehicleYear: 2023, vehicleColor: 'Branco' });
check('cadastro motorista com veículo', d.status === 201 && d.driver && d.driver.vehicle &&
  d.driver.vehicle.photo.includes('Special:FilePath'), JSON.stringify(d.driver && d.driver.vehicle));
const driverId = d.driver.id;
await api(`/api/admin/drivers/${driverId}/approve`, 'POST');
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 5000, method: 'Pix' });
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
const p = await api('/api/passengers/register', 'POST', { name: 'Pax Foto', cpf: '99988877755', phone: '15999990022',
  email: 'paxfoto@teste.com', password: 'senha123' });
const ride = await api('/api/rides/request', 'POST', { passengerId: p.passenger.id, categoryId: 1,
  fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2887, toLng: -47.6707,
  fromLabel: 'Centro, Boituva', toLabel: 'Praça, Boituva', payment: 'pix' });
check('corrida despachada', ride.status === 201 && ride.dispatched && ride.dispatched.driverId === driverId);
const offers = await api(`/api/drivers/${driverId}/offers`);
const offer = (Array.isArray(offers) ? offers : offers.offers || []).find(o => o.status === 'pending');
await api(`/api/offers/${offer.id}/accept`, 'POST', {});
const live = await api(`/api/rides/${ride.ride.id}/live`);
check('live: passageiro vê foto real + placa + cor + modelo',
  live.driver && live.driver.vehicle && live.driver.vehicle.photo.includes('Special:FilePath') &&
  live.driver.vehicle.plate === 'FOTO1' && live.driver.vehicle.color === 'Branco' &&
  live.driver.vehicle.model === 'HB20', JSON.stringify(live.driver && live.driver.vehicle));
const share = await api(`/api/share/${ride.ride.shareCode}`);
check('share/acompanhar: foto real no payload', share.driver && share.driver.vehicle &&
  share.driver.vehicle.photo.includes('Special:FilePath'));

// frontend usa foto (não desenho) nos cartões
check('app.js vehiclePhotoHtml no cartão passageiro', appJs.includes('function vehiclePhotoHtml') &&
  appJs.includes('pax-vehicle-card') && appJs.includes('vehicle-photo'));
check('app.js foto na tela Veículos + crédito', appJs.includes('veh-hero') &&
  appJs.includes('Foto: Wikimedia Commons'));
check('acompanhar usa foto real', track.includes('vehicle-photo-real') && track.includes('v.photo'));
check('overview sem hash', !(await api('/api/overview'))._raw.includes('passwordHash'));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
