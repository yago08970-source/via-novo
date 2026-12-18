// Teste v22: carro NA rota (snap + interpolação pela polilinha) + foto real
// recortada sem fundo pintada na cor cadastrada (cutouts por marca, recolor).
// Uso: PORT=3132 APP_DB_PATH=/tmp/x.db node server.js & node test-v22.mjs
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3132';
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
const css = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');

check('assets v23 / SW via-v22', html.includes('/app.js?v=23') && html.includes('/styles.css?v=23') &&
  sw.includes("const CACHE = 'via-v22'") && sw.includes('/app.js?v=23'));
const health = await api('/api/health');
check('health 22.0.0', health.ok && health.version === '22.0.0' && health.db === 'ok');

// ---- A) snap na rota: extrai as funções reais do app.js e testa a lógica ----
const sliceStart = appJs.indexOf('const ROUTE_SNAP_MAX_M');
const sliceEnd = appJs.indexOf('// Move o marcador suavemente');
check('app.js tem bloco snap v22', sliceStart > 0 && sliceEnd > sliceStart);
const snapLib = new Function(appJs.slice(sliceStart, sliceEnd) +
  ';return { ROUTE_SNAP_MAX_M, snapToRoute, routePathPoints, pointAlongPath, resolveCarOnRoute };')();
check('snap máximo 60m', snapLib.ROUTE_SNAP_MAX_M === 60);
// rota em L (estilo OSRM): norte depois leste, esquina em (-23.2833,-47.6722)
const geoL = { type: 'LineString', coordinates: [
  [-47.6722, -23.2873], [-47.6722, -23.2853], [-47.6722, -23.2833],
  [-47.6702, -23.2833], [-47.6682, -23.2833]] };
// GPS ~22m a leste do trecho vertical
const near = snapLib.resolveCarOnRoute(geoL, -23.2853, -47.6720, 999);
check('GPS perto: snap sobre a linha', near.onRoute && Math.abs(near.lng - -47.6722) < 0.00005,
  JSON.stringify(near));
check('heading vem da rota (norte ~0)', near.heading < 5 || near.heading > 355, String(near.heading));
// GPS ~220m fora da rota: posição real preservada
const far = snapLib.resolveCarOnRoute(geoL, -23.2853, -47.6700, 123);
check('GPS longe (>60m): posição real', !far.onRoute && far.lat === -23.2853 && far.lng === -47.6700 && far.heading === 123);
// caminho de animação passa pela esquina (não corta o quarteirão)
const from = { lat: -23.2863, lng: -47.6722 };
const targetSnap = snapLib.snapToRoute(geoL, -23.2833, -47.6692);
const path = snapLib.routePathPoints(geoL, from, targetSnap);
check('path inclui vértice da esquina', !!path && path.points.some(p =>
  Math.abs(p.lat - -23.2833) < 1e-9 && Math.abs(p.lng - -47.6722) < 1e-9),
  path ? path.points.length + ' pontos, ' + Math.round(path.totalM) + 'm' : 'sem path');
// ponto no meio do caminho fica sobre a polilinha (distância ~0), não na diagonal
let maxOffM = 0;
for (let d = 0; d <= path.totalM; d += 15) {
  const p = snapLib.pointAlongPath(path, d);
  const s = snapLib.snapToRoute(geoL, p.lat, p.lng);
  maxOffM = Math.max(maxOffM, s.distanceM);
}
check('interpolação anda pela rota (desvio <2m)', maxOffM < 2, maxOffM.toFixed(2) + 'm');
// simulação: carro andando PELA geometria, snap sempre colado + heading vira
let simOk = true, headings = [];
for (let d = 0; d <= path.totalM; d += 40) {
  const p = snapLib.pointAlongPath(path, d);
  const r = snapLib.resolveCarOnRoute(geoL, p.lat + 0.00008, p.lng - 0.00008, 0); // ruído GPS ~12m
  if (!r.onRoute || r.snap.distanceM > 20) simOk = false;
  headings.push(Math.round(r.heading));
}
check('simulação pela geometria: snap colado o caminho todo', simOk, headings.join(','));
check('heading vira na esquina (norte->leste)', headings[0] < 10 && headings[headings.length - 1] > 80,
  headings.join(','));
check('acompanhar tem snap + path', track.includes('snapToRoute') && track.includes('routePathPoints') &&
  track.includes('ROUTE_SNAP_MAX_M = 60') && track.includes('resolveCarOnRoute'));
check('app.js anima ao longo da rota', appJs.includes('pointAlongPath(path, path.totalM * e)') &&
  appJs.includes('animateHolderTo(holder, d.lat, d.lng'));

// ---- B) cutouts: 22 marcas, 118 modelos, WebP transparente, tamanhos ----
const cutDir = new URL('./public/vehicles-cutout/', import.meta.url);
const brandFiles = fs.readdirSync(cutDir).filter(f => f.endsWith('.js')).sort();
check('22 arquivos de marca', brandFiles.length === 22, brandFiles.join(','));
let totalEntries = 0, totalBytes = 0, webpOk = 0, metaOk = 0, maxBrand = 0;
const allKeys = [];
for (const f of brandFiles) {
  const txt = fs.readFileSync(new URL(f, cutDir), 'utf8');
  totalBytes += Buffer.byteLength(txt);
  maxBrand = Math.max(maxBrand, Buffer.byteLength(txt));
  const data = JSON.parse(txt.slice(txt.indexOf(']=') + 2).replace(/;\s*$/, ''));
  for (const [model, entry] of Object.entries(data)) {
    totalEntries++; allKeys.push(f.replace('.js', '') + '/' + model);
    const raw = Buffer.from(entry.img.split(',')[1] || '', 'base64');
    if (entry.img.startsWith('data:image/webp;base64,') && raw.subarray(0, 4).toString() === 'RIFF' &&
        raw.subarray(8, 12).toString() === 'WEBP' && entry.w === 800) webpOk++;
    const mraw = Buffer.from((entry.mask || '').split(',')[1] || '', 'base64');
    if (entry.body && typeof entry.body.lum === 'number' && typeof entry.body.neutral === 'boolean' &&
        (entry.mask || '').startsWith('data:image/webp;base64,') &&
        mraw.subarray(0, 4).toString() === 'RIFF') metaOk++;
  }
}
check('118 cutouts', totalEntries === 118, String(totalEntries));
check('118 WebP 800px válidos', webpOk === 118, String(webpOk));
check('118 com meta + máscara da carroceria', metaOk === 118, String(metaOk));
check('total cutouts < 15MB', totalBytes < 15 * 1048576, (totalBytes / 1048576).toFixed(2) + 'MB');
check('maior marca < 1,5MB', maxBrand < 1.5 * 1048576, (maxBrand / 1048576).toFixed(2) + 'MB');
for (const k of ['hyundai/hb20', 'chevrolet/onix', 'toyota/corolla', 'jeep/compass', 'fiat/strada'])
  check('cutout ' + k, allKeys.includes(k));

// catálogo expõe cutout por modelo
const cat = await api('/api/vehicles/catalog');
const allModels = (cat.brands || []).flatMap(b => b.models);
check('catálogo com cutout em 118 modelos', allModels.length === 118 &&
  allModels.every(m => /^\/vehicles-cutout\/[a-z0-9-]+\.js$/.test(m.cutout || '') && m.cutoutKey));
const hb20 = allModels.find(m => m.brand === 'Hyundai' && m.model === 'HB20');
check('HB20 cutout hyundai.js/hb20', hb20 && hb20.cutout === '/vehicles-cutout/hyundai.js' && hb20.cutoutKey === 'hb20');

// arquivo de marca servido
const brandJs = await fetch(BASE + '/vehicles-cutout/hyundai.js');
const brandTxt = await brandJs.text();
check('GET cutout marca 200 JS', brandJs.status === 200 &&
  (brandJs.headers.get('content-type') || '').includes('javascript') && brandTxt.includes('"hb20"'),
  (brandTxt.length / 1024).toFixed(0) + 'KB');

// ---- C) recolor no frontend + fluxo real ----
check('app.js recolor canvas + cache + lazy por marca',
  appJs.includes('recolorCutoutToDataUrl') && appJs.includes('__cutoutRecolorCache') &&
  appJs.includes("'/vehicles-cutout/' + brandSlug + '.js'") && appJs.includes('vehicle-cutout-img'));
check('app.js usa máscara pré-computada da carroceria',
  appJs.includes('maskPx[i] / 255') && appJs.includes('entry.mask'));
check('app.js fallback heurística preserva vidro/pneu (janela de luminância)',
  appJs.includes('bodyL - 0.40') && appJs.includes('smoothstepJs(0.03, 0.085, l)'));
check('acompanhar recolor + crédito', track.includes('recolorCutout') &&
  track.includes('vehicle-cutout-img') && track.includes('Foto: Wikimedia Commons'));
check('CSS cutout transparente + sombra', css.includes('.vehicle-cutout-img') &&
  css.includes('drop-shadow') && css.includes('object-fit:contain'));
check('cartão passageiro usa cutout', appJs.includes('pax-vehicle-card') &&
  appJs.includes('data-cutout-brand') && appJs.includes('data-cutout-colorhex'));
check('tela Veículos + prévia usam cutout', appJs.includes('veh-hero') &&
  appJs.includes('veh-preview') && appJs.includes('Foto: Wikimedia Commons'));

const d = await api('/api/drivers/register', 'POST', { name: 'Cutout Teste', phone: '15999990022',
  email: 'cutout@teste.com', password: 'senha123', cpf: '11122233355', cnh: '12345678902',
  carModel: 'Hyundai HB20', plate: 'CUT22', vehicleBrand: 'Hyundai', vehicleModel: 'HB20',
  vehicleYear: 2023, vehicleColor: 'Branco' });
check('cadastro HB20 Branco com cutout', d.status === 201 && d.driver.vehicle.color === 'Branco' &&
  d.driver.vehicle.cutout === '/vehicles-cutout/hyundai.js' && d.driver.vehicle.cutoutKey === 'hb20',
  JSON.stringify(d.driver && d.driver.vehicle));
const driverId = d.driver.id;
await api(`/api/admin/drivers/${driverId}/approve`, 'POST');
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 5000, method: 'Pix' });
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2760, lng: -47.6780 });
const p = await api('/api/passengers/register', 'POST', { name: 'Pax Cutout', cpf: '99988877755',
  phone: '15999990023', email: 'paxcutout@teste.com', password: 'senha123' });
const ride = await api('/api/rides/request', 'POST', { passengerId: p.passenger.id, categoryId: 1,
  fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2887, toLng: -47.6707,
  fromLabel: 'Centro, Boituva', toLabel: 'Praça, Boituva', payment: 'pix' });
const offers = await api(`/api/drivers/${driverId}/offers`);
const offer = (Array.isArray(offers) ? offers : offers.offers || []).find(o => o.status === 'pending');
await api(`/api/offers/${offer.id}/accept`, 'POST', {});
// motorista anda PELA geometria da rota (snap do servidor + rota do live)
const live1 = await api(`/api/rides/${ride.ride.id}/live`);
check('live traz routeGeometry + veículo cor/cutout', !!(live1.routeGeometry &&
  live1.routeGeometry.coordinates.length > 2) && live1.driver.vehicle.color === 'Branco' &&
  live1.driver.vehicle.cutoutKey === 'hb20');
const coords = live1.routeGeometry.coordinates;
const mid = coords[Math.floor(coords.length / 2)];
await api(`/api/drivers/${driverId}/position`, 'POST',
  { lat: mid[1], lng: mid[0], heading: 90, speedKmh: 32, snap: false });
const live2 = await api(`/api/rides/${ride.ride.id}/live`);
const resolved = snapLib.resolveCarOnRoute(live2.routeGeometry || live1.routeGeometry,
  live2.driver.lat, live2.driver.lng, live2.heading);
check('posição sobre a geometria resolve onRoute', resolved.onRoute,
  'dist=' + (resolved.snap ? resolved.snap.distanceM.toFixed(1) + 'm' : '?'));
const share = await api(`/api/share/${ride.ride.shareCode}`);
check('share: cor + cutout p/ acompanhar', share.driver.vehicle.color === 'Branco' &&
  share.driver.vehicle.cutout === '/vehicles-cutout/hyundai.js');
check('overview sem hash', !(await api('/api/overview'))._raw.includes('passwordHash'));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
