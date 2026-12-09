// Via (novo) — app (passageiro / motorista / admin) num só sistema.
'use strict';
const $ = id => document.getElementById(id);
const BRL = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const BOITUVA = [-23.2833, -47.6722];
let role = 'passenger';
let map, fromMarker, toMarker, routeLine;
let from = null, to = null, routeInfo = null;
let passenger = JSON.parse(localStorage.getItem('via_novo_passenger') || 'null');
let driver = JSON.parse(localStorage.getItem('via_novo_driver') || 'null');
let rideId = null, overview = null, lastOfferIds = new Set(), adminMap = null, pollTimer = null;

async function api(path, method = 'GET', body) {
  const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('Erro ' + r.status));
  return j;
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
// Som da oferta (WebAudio, sem arquivo) + vibração, estilo Uber/TruHail.
function playOfferSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25, 0.5].forEach((d, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = [880, 1100, 880][i]; g.gain.value = 0.15;
      o.start(ctx.currentTime + d); o.stop(ctx.currentTime + d + 0.2);
    });
    if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
  } catch {}
}

// ---- mapa ----
function initMap() {
  map = L.map('map').setView(BOITUVA, 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  map.on('click', e => {
    if (!from) setFrom(e.latlng.lat, e.latlng.lng, 'Ponto no mapa');
    else setTo(e.latlng.lat, e.latlng.lng, 'Ponto no mapa');
  });
}
function setFrom(lat, lng, label) {
  from = { lat, lng, label };
  $('from-label').textContent = label;
  if (fromMarker) map.removeLayer(fromMarker);
  fromMarker = L.marker([lat, lng]).addTo(map).bindPopup('Origem: ' + label).openPopup();
  map.setView([lat, lng], 15); drawRoute();
}
function setTo(lat, lng, label) {
  to = { lat, lng, label };
  if (toMarker) map.removeLayer(toMarker);
  toMarker = L.marker([lat, lng]).addTo(map).bindPopup('Destino: ' + label).openPopup();
  drawRoute();
}
async function drawRoute() {
  if (!from || !to) return;
  try {
    const r = await api(`/api/route?fromLat=${from.lat}&fromLng=${from.lng}&toLat=${to.lat}&toLng=${to.lng}`);
    routeInfo = r;
    if (routeLine) map.removeLayer(routeLine);
    if (r.geometry) routeLine = L.geoJSON(r.geometry, { style: { color: '#16a34a', weight: 5 } }).addTo(map);
  } catch {}
}
function useGPS() {
  if (!navigator.geolocation) return toast('GPS não disponível neste aparelho.');
  navigator.geolocation.getCurrentPosition(async pos => {
    const { latitude: lat, longitude: lng } = pos.coords;
    try { const r = await api(`/api/reverse?lat=${lat}&lng=${lng}`); setFrom(lat, lng, r.label); }
    catch { setFrom(lat, lng, `${lat.toFixed(5)}, ${lng.toFixed(5)}`); }
  }, () => toast('Permita o GPS para usar sua localização.'));
}
function clearDest() { to = null; if (toMarker) map.removeLayer(toMarker); $('dest-input').value = ''; $('category-picker').classList.add('hidden'); }

// Busca de endereço (Nominatim) com sugestões ao digitar.
let destTimer = null;
$('dest-input').addEventListener('input', () => {
  clearTimeout(destTimer);
  destTimer = setTimeout(async () => {
    const q = $('dest-input').value.trim();
    const box = $('dest-suggest'); box.innerHTML = '';
    if (q.length < 3) return;
    try {
      const list = await api('/api/geocode?q=' + encodeURIComponent(q));
      list.forEach(s => {
        const d = document.createElement('div');
        d.className = 'sug'; d.textContent = s.label;
        d.onclick = () => { setTo(s.lat, s.lng, s.label); box.innerHTML = ''; };
        box.appendChild(d);
      });
    } catch {}
  }, 400);
});

// ---- troca de papel ----
document.querySelectorAll('.roles button').forEach(b => b.onclick = () => {
  role = b.dataset.role;
  document.querySelectorAll('.roles button').forEach(x => x.classList.toggle('active', x === b));
  ['passenger', 'driver', 'admin'].forEach(r => $('panel-' + r).classList.toggle('hidden', r !== role));
  if (role === 'admin') refreshAdmin();
});

// ---- passageiro ----
async function registerPassenger() {
  try {
    const { passenger: p } = await api('/api/passengers/register', 'POST', { name: $('pax-name').value.trim(), cpf: $('pax-cpf').value.trim(), phone: $('pax-phone').value.trim() });
    passenger = p; localStorage.setItem('via_novo_passenger', JSON.stringify(p));
    applyPassenger(); toast('Passageiro cadastrado!');
  } catch (e) { toast(e.message); }
}
function applyPassenger() {
  if (!passenger) return;
  $('pax-auth').classList.add('hidden'); $('pax-ride').classList.remove('hidden');
  $('pax-who').textContent = 'Logado como ' + passenger.name + ' • ' + passenger.phone;
}
async function showCategories() {
  if (!from || !to) return toast('Defina origem (GPS ou toque no mapa) e destino.');
  await drawRoute();
  if (!overview) await refreshOverview();
  const km = routeInfo.distanceKm;
  $('category-list').innerHTML = overview.categories.filter(c => c.active).map(c => {
    const fare = Math.round((overview.settings.baseCents + overview.settings.perKmCents * km) * c.multiplier / 100);
    return `<div class="card"><b>${c.name}</b> — ${c.description}<br><b>${BRL(fare)}</b> • ${km.toFixed(1)} km • chega em ~${routeInfo.durationMin} min<br>
      <button class="btn black" onclick="requestRide(${c.id})">Escolher ${c.name}</button></div>`;
  }).join('');
  $('category-picker').classList.remove('hidden');
}
async function requestRide(categoryId) {
  try {
    const { ride, dispatched } = await api('/api/rides/request', 'POST', {
      passengerId: passenger.id, categoryId, fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng,
      fromLabel: from.label, toLabel: to.label, payment: $('pay-method').value });
    rideId = ride.id;
    $('pax-status').innerHTML = `<div class="card">Corrida #${ride.id} pedida — <b>${BRL(ride.fareCents)}</b> • ${ride.distanceKm.toFixed(1)} km<br>
      ${dispatched ? 'Despachada para o motorista mais próximo: <b>' + dispatched.driverName + '</b> (' + dispatched.distanceKm + ' km de você).' : 'Nenhum motorista online no momento — aguardando.'}
      <br><button class="btn red" onclick="cancelRide()">Cancelar</button></div>`;
    toast('Corrida pedida! Aguardando o motorista.');
  } catch (e) { toast(e.message); }
}
async function cancelRide() {
  if (!rideId) return;
  try { await api(`/api/rides/${rideId}/cancel`, 'POST'); $('pax-status').innerHTML = '<p class="mut">Corrida cancelada.</p>'; rideId = null; } catch (e) { toast(e.message); }
}
async function acceptOffer(offerId) {
  try { await api(`/api/offers/${offerId}/accept`, 'POST'); toast('Oferta aceita!'); } catch (e) { toast(e.message); }
}
function renderPassengerRide(data) {
  const { ride, offers, messages } = data;
  const box = $('pax-status');
  const counters = offers.filter(o => o.kind === 'counteroffer' && o.status === 'pending');
  let html = `<div class="card">Corrida #${ride.id} — <b>${ride.status}</b> • ${BRL(ride.fareCents)} • ${ride.distanceKm.toFixed(1)} km • ${ride.payment}</div>`;
  if (counters.length) html += counters.map(o => `<div class="card">💰 Contraproposta de <b>${o.driverName}</b> (${o.carModel} • ${o.plate}): <b>${BRL(o.fareCents)}</b><br><button class="btn green" onclick="acceptOffer(${o.id})">Aceitar ${BRL(o.fareCents)}</button></div>`).join('');
  if (ride.driverId && ['accepted', 'arrived', 'in_progress'].includes(ride.status)) {
    const d = overview.drivers.find(x => x.id === ride.driverId);
    html += `<div class="card">Motorista: <b>${d ? d.name : ''}</b> • ${d ? d.carModel + ' • ' + d.plate : ''}<br>Destino: ${ride.toLabel}</div>`;
    $('pax-code-num').textContent = ride.boardingCode;
    $('pax-code').classList.remove('hidden'); $('pax-chat').classList.remove('hidden');
    renderChat(messages, $('chat-box'), 'passenger');
  }
  if (ride.status === 'completed') {
    html += `<div class="card">✅ Viagem concluída! Avalie o motorista:<br>${[1, 2, 3, 4, 5].map(s => `<button class="btn" onclick="rateRide(${ride.id},'passenger',${s})">${s}★</button>`).join('')}</div>`;
    $('pax-chat').classList.add('hidden');
  }
  if (ride.status === 'cancelled') html += '<p class="mut">Corrida cancelada.</p>';
  box.innerHTML = html;
}
async function rateRide(id, r, stars) {
  try { await api(`/api/rides/${id}/rate`, 'POST', { role: r, stars }); toast('Obrigado pela avaliação!'); } catch (e) { toast(e.message); }
}

// ---- motorista ----
function toggleDriverRegister(e) { e.preventDefault(); $('drv-login').classList.toggle('hidden'); $('drv-register').classList.toggle('hidden'); }
async function registerDriver() {
  try {
    const { driver: d } = await api('/api/drivers/register', 'POST', {
      name: $('d-name').value.trim(), phone: $('d-phone').value.trim(), email: $('d-email').value.trim(),
      password: $('d-pass').value, cpf: $('d-cpf').value.trim(), cnh: $('d-cnh').value.trim(),
      carModel: $('d-car').value.trim(), plate: $('d-plate').value.trim() });
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d));
    applyDriver(); toast('Cadastrado! Aguarde a aprovação do admin para ficar online.');
  } catch (e) { toast(e.message); }
}
async function loginDriver() {
  try {
    const { driver: d } = await api('/api/drivers/login', 'POST', { identifier: $('drv-id').value.trim(), password: $('drv-pass').value });
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d));
    applyDriver(); toast('Bem-vindo, ' + d.name + '!');
  } catch (e) { toast(e.message); }
}
function applyDriver() {
  if (!driver) return;
  $('drv-auth').classList.add('hidden'); $('drv-main').classList.remove('hidden');
  $('drv-name').textContent = driver.name + ' • ' + driver.carModel + ' • ' + driver.plate + ' • ' + driver.status;
  $('drv-credit').textContent = 'Crédito: ' + BRL(driver.creditCents);
  $('online-btn').textContent = driver.online ? 'Você está online — ficar offline' : 'Ficar online';
}
async function toggleOnline() {
  if (!driver) return;
  const goingOnline = !driver.online;
  let lat, lng;
  if (goingOnline && navigator.geolocation) {
    try { const p = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 5000 })); lat = p.coords.latitude; lng = p.coords.longitude; } catch {}
  }
  try {
    const { driver: d } = await api(`/api/drivers/${driver.id}/online`, 'POST', { online: goingOnline, lat, lng });
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d)); applyDriver();
    toast(goingOnline ? 'Você está online!' : 'Você ficou offline.');
  } catch (e) { toast(e.message); }
}
async function recharge() {
  try {
    const { driver: d } = await api(`/api/drivers/${driver.id}/recharge`, 'POST', { amountCents: 5000, method: 'Pix' });
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d)); applyDriver(); toast('Recarga de R$ 50 registrada (Pix).');
  } catch (e) { toast(e.message); }
}
function renderDriverOffers(offers) {
  const box = $('drv-offers');
  if (!offers.length) { box.innerHTML = '<p class="mut">Nenhuma oferta no momento.</p>'; return; }
  box.innerHTML = offers.map(o => {
    const left = Math.max(0, 30 - Math.floor((Date.now() - new Date(o.createdAt).getTime()) / 1000));
    const pct = Math.round(left / 30 * 100);
    return `<div class="card offer"><b>Corrida #${o.rideId}</b> — ${BRL(o.fareCents)} • ${o.distanceKm.toFixed(1)} km • ~${o.durationMin} min • ${o.payment}<br>
      ${o.fromLabel} → ${o.toLabel}<br>
      <div class="countbar"><div style="width:${pct}%"></div></div><span class="mut">${left}s para responder</span><br>
      <button class="btn green" onclick="acceptOffer(${o.id})">Aceitar ${BRL(o.fareCents)}</button>
      <input id="counter-${o.id}" type="number" placeholder="Contraproposta R$">
      <button class="btn" onclick="counterOffer(${o.rideId},${o.id})">Contrapropor</button></div>`;
  }).join('');
}
async function counterOffer(rideId_, offerId) {
  const v = parseFloat($('counter-' + offerId).value);
  if (!v || v <= 0) return toast('Digite o valor da contraproposta.');
  try { await api(`/api/rides/${rideId_}/counteroffer`, 'POST', { driverId: driver.id, fareCents: Math.round(v * 100) }); toast('Contraproposta enviada ao passageiro!'); }
  catch (e) { toast(e.message); }
}
async function arrivedRide() { if (!rideId) return; try { await api(`/api/rides/${rideId}/arrived`, 'POST'); toast('Passageiro avisado que você chegou.'); } catch (e) { toast(e.message); } }
async function startRide() {
  if (!rideId) return;
  try { await api(`/api/rides/${rideId}/start`, 'POST', { code: $('board-code').value.trim() }); toast('Viagem iniciada!'); }
  catch (e) { toast(e.message); }
}
async function completeRide() {
  if (!rideId) return;
  try {
    const { driver: d } = await api(`/api/rides/${rideId}/complete`, 'POST');
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d)); applyDriver();
    toast('Viagem concluída — valor abatido do seu crédito.');
  } catch (e) { toast(e.message); }
}

// ---- chat ----
function renderChat(messages, box, me) {
  if (!box) return;
  box.innerHTML = messages.map(m => `<div class="${m.senderRole === me ? 'me' : 'them'}"><b>${m.senderRole === 'passenger' ? 'Passageiro' : 'Motorista'}:</b> ${m.text}</div>`).join('');
  box.scrollTop = box.scrollHeight;
}
async function sendChat(who) {
  if (!rideId) return;
  const input = who === 'passenger' ? $('chat-input') : $('chat-input-drv');
  const text = input.value.trim(); if (!text) return;
  const senderId = who === 'passenger' ? passenger.id : driver.id;
  try { await api(`/api/rides/${rideId}/messages`, 'POST', { senderRole: who, senderId, text }); input.value = ''; }
  catch (e) { toast(e.message); }
}

// ---- admin ----
async function refreshOverview() { overview = await api('/api/overview'); return overview; }
async function refreshAdmin() {
  try {
    await refreshOverview();
    const s = overview.stats;
    $('admin-stats').innerHTML = `Corridas: <b>${s.totalRides}</b> (${s.completedRides} concluídas) • Motoristas online: <b>${s.driversOnline}</b> • Aguardando aprovação: <b>${s.driversPending}</b><br>Total em corridas: <b>${BRL(s.totalFaresCents)}</b> • Recargas: <b>${BRL(s.totalRechargedCents)}</b> • Abatido do crédito: <b>${BRL(s.totalDebitedCents)}</b>`;
    $('set-base').value = overview.settings.baseCents; $('set-perkm').value = overview.settings.perKmCents;
    $('admin-cats').innerHTML = overview.categories.map(c => `<div class="card"><b>${c.name}</b> — multiplicador ${c.multiplier}% • ${c.active ? 'ativa' : 'inativa'}</div>`).join('');
    $('admin-drivers').innerHTML = overview.drivers.map(d => `<div class="card"><b>${d.name}</b> <span class="pill ${d.status === 'approved' ? 'ok' : d.status === 'pending' ? 'pend' : 'bad'}">${d.status}</span><br>${d.phone} • ${d.email || ''} • CPF ${d.cpf} • CNH ${d.cnh || '—'}<br>${d.carModel} • ${d.plate} • Crédito ${BRL(d.creditCents)} • ${d.online ? '🟢 online' : 'offline'}<br>
      ${d.status === 'pending' ? `<button class="btn green" onclick="adminDriver(${d.id},'approve')">Aprovar</button><button class="btn red" onclick="adminDriver(${d.id},'reject')">Rejeitar</button>` : ''}</div>`).join('') || '<p class="mut">Nenhum motorista.</p>';
    $('admin-passengers').innerHTML = overview.passengers.map(p => `<div class="card"><b>${p.name}</b> ${p.blocked ? '<span class="pill bad">bloqueado</span>' : '<span class="pill ok">ativo</span>'}<br>${p.phone} • CPF ${p.cpf}<br><button class="btn ${p.blocked ? 'green' : 'red'}" onclick="adminBlock(${p.id},${!p.blocked})">${p.blocked ? 'Desbloquear' : 'Bloquear'}</button></div>`).join('') || '<p class="mut">Nenhum passageiro.</p>';
    $('admin-rides').innerHTML = overview.rides.slice(0, 15).map(r => `<div class="card">#${r.id} — ${r.status} • ${BRL(r.fareCents)} • ${r.distanceKm.toFixed(1)} km • ${r.payment}<br>${r.fromLabel} → ${r.toLabel}</div>`).join('') || '<p class="mut">Nenhuma corrida.</p>';
    $('admin-transactions').innerHTML = overview.transactions.map(t => `<div class="card">${t.kind === 'recharge' ? '➕' : '➖'} ${BRL(t.amountCents)} — ${t.label}</div>`).join('') || '<p class="mut">Sem movimentações.</p>';
    renderAdminMap();
  } catch (e) { toast(e.message); }
}
async function adminDriver(id, action) { try { await api(`/api/admin/drivers/${id}/${action}`, 'POST'); refreshAdmin(); } catch (e) { toast(e.message); } }
async function adminBlock(id, blocked) { try { await api(`/api/admin/passengers/${id}/block`, 'POST', { blocked }); refreshAdmin(); } catch (e) { toast(e.message); } }
async function saveSettings() {
  try { await api('/api/admin/settings', 'POST', { baseCents: +$('set-base').value, perKmCents: +$('set-perkm').value }); toast('Tarifa salva!'); refreshAdmin(); }
  catch (e) { toast(e.message); }
}
async function importCSV() {
  try {
    const r = await api('/api/admin/import', 'POST', { kind: $('import-kind').value, csv: $('import-csv').value });
    $('import-result').textContent = `Importados: ${r.imported}. Erros: ${r.errors.length ? r.errors.join(' | ') : 'nenhum'}`;
    refreshAdmin();
  } catch (e) { toast(e.message); }
}
function renderAdminMap() {
  if (!adminMap) {
    adminMap = L.map('admin-map').setView(BOITUVA, 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(adminMap);
  }
  adminMap.eachLayer(l => { if (l instanceof L.Marker || l instanceof L.Circle) adminMap.removeLayer(l); });
  overview.drivers.filter(d => d.online && d.lat).forEach(d => L.marker([d.lat, d.lng]).addTo(adminMap).bindPopup(d.name + ' • ' + d.carModel));
  // Calor da demanda: círculos nos embarques recentes.
  overview.rides.slice(0, 20).forEach(r => L.circle([r.fromLat, r.fromLng], { radius: 300, color: '#f97316', fillOpacity: 0.3 }).addTo(adminMap));
}

// ---- polling (4 s): ofertas do motorista, status da corrida, GPS ----
async function poll() {
  try {
    if (role === 'driver' && driver) {
      const offers = await api(`/api/drivers/${driver.id}/offers`);
      const ids = new Set(offers.map(o => o.id));
      if ([...ids].some(id => !lastOfferIds.has(id))) playOfferSound();
      lastOfferIds = ids;
      renderDriverOffers(offers);
      // Corrida ativa do motorista: a última aceita/em andamento dele.
      await refreshOverview();
      const active = overview.rides.find(r => r.driverId === driver.id && ['accepted', 'arrived', 'in_progress'].includes(r.status));
      if (active) {
        rideId = active.id;
        $('drv-active').classList.remove('hidden');
        $('drv-ride-status').textContent = active.status;
        $('drv-ride-info').innerHTML = `#${active.id} — ${BRL(active.fareCents)} • ${active.distanceKm.toFixed(1)} km<br>${active.fromLabel} → ${active.toLabel}`;
        $('drv-chat-wrap').classList.remove('hidden');
        const data = await api(`/api/rides/${active.id}`);
        renderChat(data.messages, $('chat-box-drv'), 'driver');
      } else $('drv-active').classList.add('hidden');
      if (driver.online && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(p => {
          api(`/api/drivers/${driver.id}/online`, 'POST', { online: true, lat: p.coords.latitude, lng: p.coords.longitude }).catch(() => {});
        }, () => {}, { timeout: 3000 });
      }
    }
    if (role === 'passenger' && passenger && rideId) {
      const data = await api(`/api/rides/${rideId}`);
      renderPassengerRide(data);
    }
    if (role === 'admin') refreshAdmin();
  } catch {}
}

initMap();
applyPassenger();
applyDriver();
refreshOverview().catch(() => {});
pollTimer = setInterval(poll, 4000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
