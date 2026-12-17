// Teste v15: correção dos prints reais (motorista bugado / passageiro
// "digito um endereço e não vai"). Estrutural + fluxo real com geocode mock.
// Uso: VIA_GEOCODE_MOCK_JSON='[...]' node server.js & node test-v15.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3123';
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
const server = fs.readFileSync(new URL('./server.js', import.meta.url), 'utf8');

check('assets v16 / SW via-v18', html.includes('/app.js?v=20') && html.includes('/styles.css?v=20') &&
  sw.includes("const CACHE = 'via-v19'") && sw.includes('/app.js?v=20'));

// ---- PASSAGEIRO: endereço ----
check('geocode: Photon principal + Nominatim reserva + nunca 500',
  server.includes('photon.komoot.io/api/') && server.includes('async function geocodeSearch') &&
  server.includes('VIA_GEOCODE_MOCK_JSON') && server.includes('await geocodeSearch(q)'));
check('origem é campo digitável com sugestões (não só rótulo)',
  html.includes('id="from-input"') && html.includes('id="from-suggest"') &&
  html.includes('id="addr-feedback"'));
check('sugestões ao vivo nos dois campos, debounce + anti-resposta-velha',
  appJs.includes("wireAddressField('dest-input', 'dest-suggest', pickDestination") &&
  appJs.includes("wireAddressField('from-input', 'from-suggest', pickOrigin") &&
  appJs.includes('Buscando endereço…') && appJs.includes('mySeq !== seq'));
check('Enter pega a primeira sugestão',
  appJs.includes("e.key !== 'Enter'") && appJs.includes('onPick(lastList[0])'));
check('tocar na sugestão avança p/ categorias',
  appJs.includes('async function pickDestination') && appJs.includes('if (from && to) showCategories()'));
check('sem resultado tem aviso visível (não silêncio)',
  appJs.includes('Não achei esse endereço em Boituva') && appJs.includes('function addrFeedback'));
check('Ver preços resolve destino digitado e origem vazia (GPS/centro)',
  appJs.includes('async function ensureOrigin()') && appJs.includes('Centro de Boituva (ajuste a origem') &&
  appJs.includes('if (!from) await ensureOrigin()') && appJs.includes('function requestGpsOrigin'));
check('origem auto-preenche do GPS ao abrir busca/login',
  appJs.includes('function autoFillOriginFromGps()') &&
  (appJs.match(/autoFillOriginFromGps\(\)/g) || []).length >= 3);
check('busca limpa: clima/favoritos somem no pax-search',
  css.includes('body.pax-search #pax-weather,body.pax-search .shortcut-row'));

// ---- PASSAGEIRO: corrida ativa ----
check('corrida ativa força stage live e esconde formulário/nav',
  appJs.includes("document.body.classList.add('pax-ride-active')") &&
  appJs.includes("(__paxStage === 'choose' || __paxStage === 'live')") &&
  css.includes('body.pax-live-stage #pax-status'));
check('código de embarque grande dentro do cartão ao vivo',
  appJs.includes('live-boarding-code') && css.includes('.live-boarding-code b{font-size:40px') &&
  css.includes('body.pax-live-stage #pax-live.map-overlay{max-height:min(46dvh,420px)'));
check('overlays moram no body (pai display:none não esconde a barra)',
  appJs.includes('function ensureOverlayMounts()') &&
  appJs.includes("['drv-active', 'drv-offers', 'pax-live']") &&
  appJs.includes('document.body.appendChild(el)'));

// ---- MOTORISTA ----
check('mapa escuro clareado de verdade (fundo/ruas/rótulos)',
  appJs.includes("'background-color', '#232b36'") &&
  appJs.includes("'highway_minor', 'line-color', '#5a6675'") &&
  appJs.includes("'highway_major_inner', 'line-color', '#7c8a9c'"));
check('puck circular: pitch/rotation viewport + compensa bearing',
  appJs.includes("rotationAlignment: 'viewport', pitchAlignment: 'viewport'") &&
  appJs.includes('holder.isPuck') && appJs.includes('heading - bearing'));
check('sem carro duplicado ao lado do puck',
  appJs.includes('if (role === \'driver\') hideCarMarker(); else hideOwnPuck();') &&
  appJs.includes('if (driver && d.id === driver.id) return;'));
check('rota grossa visível (traço longo, não pérolas)',
  appJs.includes("'line-dasharray': [1.8, 0.55]") && appJs.includes("'line-width': 7") &&
  !appJs.includes('[0.1, 1.9]'));
check('sem zoom embutido sobrepondo botões; atribuição mínima',
  !appJs.includes('NavigationControl') && css.includes('.maplibregl-ctrl-group{display:none!important}') &&
  css.includes('.maplibregl-ctrl-attrib{font-size:9px!important'));
check('máx. 3 controles no motorista (3D some, sem círculo vazio)',
  css.includes('body.driver-mode #map-3d-btn{display:none}'));
check('barra de ação do motorista sempre visível + botão gigante azul',
  css.includes('#drv-active.map-overlay{bottom:calc(12px + env(safe-area-inset-bottom))') &&
  css.includes('.ride-next-action{background:var(--via-blue,#276EF1)') &&
  html.includes('id="drv-next-action"'));
check('pitch de navegação 45° (não 60°)',
  appJs.includes('const MAP_PITCH_3D = 45;'));
check('velocímetro menor/discreto acima da barra',
  css.includes('.speedometer{width:52px;height:52px'));

// ---- fluxo real: geocode mock -> cotação -> corrida -> código no live ----
const geo = await api('/api/geocode?q=' + encodeURIComponent('Augusto vicentim'));
check('geocode responde lista com nome/endereço/coords',
  geo.status === 200 && geo.length >= 1 && !!geo[0].name && Number.isFinite(geo[0].lat),
  geo[0] ? geo[0].label : 'vazio');
const geoShort = await api('/api/geocode?q=ab');
check('geocode curto devolve [] sem erro', geoShort.status === 200 && geoShort.length === 0);
const rev = await api('/api/reverse?lat=-23.2833&lng=-47.6722');
check('reverse devolve rótulo', rev.status === 200 && !!rev.label);

const suf = Date.now().toString().slice(-6);
let drv = await api('/api/drivers/register', 'POST', { name: 'Motorista V15', phone: '1598' + suf, email: 'drv15' + suf + '@t.com', password: 'senha123', cpf: '111', cnh: '222', carModel: 'HB20 branco', plate: 'V15' + suf.slice(0, 3) });
const drvId = drv.driver.id;
await api(`/api/admin/drivers/${drvId}/approve`, 'POST', {});
await api(`/api/drivers/${drvId}/recharge`, 'POST', { amountCents: 5000 });
await api(`/api/drivers/${drvId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
let pax = await api('/api/passengers/register', 'POST', { name: 'Passageira V15', phone: '1597' + suf, cpf: '333', email: 'pax15' + suf + '@t.com', password: 'senha123' });
const paxId = pax.passenger.id;
const dest = geo[0] || { lat: -23.2795, lng: -47.6684, label: 'Rua Augusto Vicentim, Boituva' };
const quote = await api('/api/quote', 'POST', { fromLat: -23.2833, fromLng: -47.6722, toLat: dest.lat, toLng: dest.lng });
check('cotação p/ destino buscado tem categorias + rota',
  quote.status === 200 && quote.categories.length >= 3 && !!quote.geometry);
const req = await api('/api/rides/request', 'POST', {
  passengerId: paxId, categoryId: quote.categories[0].id,
  fromLat: -23.2833, fromLng: -47.6722, toLat: dest.lat, toLng: dest.lng,
  fromLabel: 'Centro de Boituva', toLabel: dest.label,
  payment: 'pix', quoteToken: quote.quoteToken
});
check('corrida pedida p/ endereço digitado', req.status === 201 || req.status === 200, 'status=' + req.status);
const rideId = req.ride && req.ride.id;
const offers = await api(`/api/drivers/${drvId}/offers`);
const offerList = Array.isArray(offers) ? offers : (offers.offers || []);
if (offerList.length) {
  const acc = await api(`/api/offers/${offerList[0].id}/accept`, 'POST', {});
  check('motorista aceita (barra de ação tem o que acionar)', acc.status === 200);
  const live = await api(`/api/rides/${rideId}/live`);
  check('live traz código de embarque + rota p/ o cartão',
    !!live.ride.boardingCode && String(live.ride.boardingCode).length === 4 &&
    !!(live.routeGeometry || live.tripGeometry));
  const arr = await api(`/api/rides/${rideId}/arrived`, 'POST', { driverId: drvId });
  check('cheguei funciona', arr.status === 200);
}

const health = await api('/api/health');
check('health 18.0.0', health.ok && health.version === '19.0.0');
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path); const t = await r.text();
  check(path + ' 200 assets v16', r.status === 200 && t.includes('/app.js?v=20'));
}
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem hash/token', !ov.includes('passwordHash') && !ov.includes('resetToken') && !ov.includes('adminPasswordHash'));

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
