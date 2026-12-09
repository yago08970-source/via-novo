// Via (novo) — app (passageiro / motorista / admin) num só sistema.
'use strict';
const $ = id => document.getElementById(id);
const BRL = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const BOITUVA = [-23.2833, -47.6722];
const BOITUVA_LNGLAT = [-47.6722, -23.2833]; // MapLibre usa [lng, lat]
// Mapa 3D (MapLibre GL, sem chave de API): estilo vetorial claro/escuro do OpenFreeMap.
const MAP_STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/liberty';
const MAP_STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark';
const MAP_PITCH_3D = 60;
let role = 'passenger';
let map, fromMarker, toMarker, routeLine, gpsMarker;
let mapIs3D = true, mapStyleNow = 'light', mapReady = false, nearbyMarkers = [], adminMarkers = [];
let mapEngine = 'maplibre';
let from = null, to = null, routeInfo = null;
let passenger = JSON.parse(localStorage.getItem('via_novo_passenger') || 'null');
let driver = JSON.parse(localStorage.getItem('via_novo_driver') || 'null');
let rideId = null, overview = null, lastOfferIds = new Set(), adminMap = null, pollTimer = null;
let adminPassword = localStorage.getItem('via_novo_admin_pass') || '';

async function api(path, method = 'GET', body) {
  if (body && path.startsWith('/api/admin/') && adminPassword) body.adminPassword = adminPassword;
  const r = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('Erro ' + r.status));
  return j;
}
function saveAdminPass() { adminPassword = $('admin-pass').value.trim(); localStorage.setItem('via_novo_admin_pass', adminPassword); toast(adminPassword ? 'Senha do admin salva neste aparelho.' : 'Senha limpa.'); refreshAdmin(); }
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

// ---- mapa 3D (MapLibre GL, estilo Uber) ----
function bearingBetween(aLat, aLng, bLat, bLng) {
  const dLng = (bLng - aLng) * Math.PI / 180;
  const la1 = aLat * Math.PI / 180, la2 = bLat * Math.PI / 180;
  const y = Math.sin(dLng) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function makePinEl(cls, label) {
  const el = document.createElement('div');
  el.className = 'map-pin ' + cls;
  el.textContent = label;
  return el;
}
// Prédios em 3D: o estilo claro (liberty) já traz a camada building-3d;
// o escuro não — aí a camada é criada a partir dos dados de prédios do OpenMapTiles.
function addBuildings3D(m, dark) {
  try {
    if (m.getLayer('building-3d')) {
      m.setPaintProperty('building-3d', 'fill-extrusion-color', dark ? '#3f4756' : 'hsl(35,8%,85%)');
      m.setPaintProperty('building-3d', 'fill-extrusion-opacity', 0.85);
      return;
    }
    if (m.getLayer('building')) {
      m.addLayer({
        id: 'building-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building',
        minzoom: 14, filter: ['!', ['has', 'hide_3d']],
        paint: {
          'fill-extrusion-base': ['get', 'render_min_height'],
          'fill-extrusion-color': dark ? '#3f4756' : 'hsl(35,8%,85%)',
          'fill-extrusion-height': ['get', 'render_height'],
          'fill-extrusion-opacity': 0.85
        }
      });
    }
  } catch {}
}
// Camadas próprias do Via (rota etc.) — precisam ser recriadas a cada troca de estilo.
function ensureMapLayers(m) {
  try {
    if (!m.getSource('via-route')) m.addSource('via-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!m.getLayer('via-route')) m.addLayer({ id: 'via-route', type: 'line', source: 'via-route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#16a34a', 'line-width': 5, 'line-opacity': 0.95 } });
    addBuildings3D(m, mapStyleNow === 'dark');
    try { if (m.setFog) m.setFog({ range: [0.5, 10], color: mapStyleNow === 'dark' ? '#0b1220' : '#dbe7f3', 'horizon-blend': 0.1, 'high-color': '#8fb8dd', 'space-color': '#0b1220', 'star-intensity': 0 }); } catch {}
  } catch {}
}
function initMap() {
  if (!window.maplibregl) { initLeafletFallback(); return; } // CDN indisponível: volta ao 2D.
  mapEngine = 'maplibre';
  map = new maplibregl.Map({
    container: 'map', style: MAP_STYLE_LIGHT, center: BOITUVA_LNGLAT, zoom: 14.5,
    pitch: MAP_PITCH_3D, bearing: 0, maxPitch: 75,
    attributionControl: { compact: true }, dragRotate: true, touchPitch: true
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
  map.on('load', () => { mapReady = true; ensureMapLayers(map); });
  map.on('style.load', () => { mapReady = true; ensureMapLayers(map); if (routeInfo && routeInfo.geometry) setRouteData(routeInfo.geometry); });
  map.on('click', e => {
    const { lat, lng } = e.lngLat;
    if (!from) setFrom(lat, lng, 'Ponto no mapa');
    else setTo(lat, lng, 'Ponto no mapa');
  });
}
function setRouteData(geometry) {
  if (!map || !mapReady || !map.getSource || !map.getSource('via-route')) return;
  map.getSource('via-route').setData({ type: 'Feature', geometry, properties: {} });
}
function setFrom(lat, lng, label) {
  from = { lat, lng, label };
  $('from-label').textContent = label;
  if (fromMarker) fromMarker.remove();
  fromMarker = new maplibregl.Marker({ element: makePinEl('pin-from', '●'), anchor: 'bottom' })
    .setLngLat([lng, lat]).setPopup(new maplibregl.Popup({ offset: 18 }).setText('Origem: ' + label)).addTo(map);
  if (gpsMarker) gpsMarker.remove();
  gpsMarker = new maplibregl.Marker({ element: makePinEl('gps-dot', ''), anchor: 'center' }).setLngLat([lng, lat]).addTo(map);
  if (map.easeTo) map.easeTo({ center: [lng, lat], zoom: 15, pitch: mapIs3D ? MAP_PITCH_3D : 0, duration: 800 });
  drawRoute(); loadNearbyDrivers();
}
function setTo(lat, lng, label) {
  to = { lat, lng, label };
  if (toMarker) toMarker.remove();
  toMarker = new maplibregl.Marker({ element: makePinEl('pin-to', '●'), anchor: 'bottom' })
    .setLngLat([lng, lat]).setPopup(new maplibregl.Popup({ offset: 18 }).setText('Destino: ' + label)).addTo(map);
  drawRoute();
}
async function drawRoute() {
  if (!from || !to) return;
  try {
    const r = await api(`/api/route?fromLat=${from.lat}&fromLng=${from.lng}&toLat=${to.lat}&toLng=${to.lng}`);
    routeInfo = r;
    if (r.geometry) {
      setRouteData(r.geometry);
      const coords = r.geometry.coordinates;
      const lngs = coords.map(c => c[0]), lats = coords.map(c => c[1]);
      const b = bearingBetween(coords[0][1], coords[0][0], coords[coords.length - 1][1], coords[coords.length - 1][0]);
      if (map.fitBounds) map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 60, duration: 900, pitch: mapIs3D ? MAP_PITCH_3D : 0, bearing: mapIs3D ? b : 0 });
    }
  } catch {}
}
// Liga/desliga o 3D e aponta o mapa para o norte — botões no canto do mapa.
function toggleMap3D() {
  mapIs3D = !mapIs3D;
  const btn = $('map-3d-btn'); if (btn) btn.textContent = mapIs3D ? '🗺️ 3D' : '🗺️ 2D';
  if (map && map.easeTo) map.easeTo({ pitch: mapIs3D ? MAP_PITCH_3D : 0, duration: 700 });
  toast(mapIs3D ? 'Mapa 3D ativado.' : 'Mapa 2D (de cima).');
}
function resetMapNorth() {
  if (map && map.easeTo) map.easeTo({ bearing: 0, pitch: mapIs3D ? MAP_PITCH_3D : 0, duration: 700 });
  toast('Mapa apontado para o norte.');
}
// Estilo escuro no lado do motorista, claro nos demais.
function setMapStyleForRole(r) {
  const want = r === 'driver' ? 'dark' : 'light';
  if (!map || !map.setStyle || mapStyleNow === want) return;
  mapStyleNow = want;
  map.setStyle(want === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT);
}
// Fallback 2D (Leaflet) — só se o CDN do MapLibre não carregar. O mapa nunca fica em branco.
function initLeafletFallback() {
  mapEngine = 'leaflet';
  const css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  document.head.appendChild(css);
  const s = document.createElement('script');
  s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  s.onload = () => {
    map = L.map('map').setView(BOITUVA, 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    map.on('click', e => {
      if (!from) setFrom(e.latlng.lat, e.latlng.lng, 'Ponto no mapa');
      else setTo(e.latlng.lat, e.latlng.lng, 'Ponto no mapa');
    });
    mapReady = true;
    const btn = $('map-3d-btn'); if (btn) btn.style.display = 'none';
    toast('Mapa 3D indisponível no momento — usando mapa 2D.');
  };
  s.onerror = () => { $('map').innerHTML = '<p class="mut" style="padding:16px">Não foi possível carregar o mapa. Verifique a conexão e recarregue.</p>'; };
  document.head.appendChild(s);
  // Versões Leaflet das funções do mapa (substituem as do MapLibre).
  setFrom = function (lat, lng, label) {
    from = { lat, lng, label };
    $('from-label').textContent = label;
    if (fromMarker) map.removeLayer(fromMarker);
    fromMarker = L.marker([lat, lng]).addTo(map).bindPopup('Origem: ' + label).openPopup();
    map.setView([lat, lng], 15); drawRoute(); loadNearbyDrivers();
  };
  setTo = function (lat, lng, label) {
    to = { lat, lng, label };
    if (toMarker) map.removeLayer(toMarker);
    toMarker = L.marker([lat, lng]).addTo(map).bindPopup('Destino: ' + label).openPopup();
    drawRoute();
  };
  drawRoute = async function () {
    if (!from || !to) return;
    try {
      const r = await api(`/api/route?fromLat=${from.lat}&fromLng=${from.lng}&toLat=${to.lat}&toLng=${to.lng}`);
      routeInfo = r;
      if (routeLine) map.removeLayer(routeLine);
      if (r.geometry) routeLine = L.geoJSON(r.geometry, { style: { color: '#16a34a', weight: 5 } }).addTo(map);
    } catch {}
  };
  clearDest = function () { to = null; if (toMarker) map.removeLayer(toMarker); $('dest-input').value = ''; $('category-picker').classList.add('hidden'); };
}
function useGPS() {
  if (!navigator.geolocation) return toast('GPS não disponível neste aparelho.');
  navigator.geolocation.getCurrentPosition(async pos => {
    const { latitude: lat, longitude: lng } = pos.coords;
    try { const r = await api(`/api/reverse?lat=${lat}&lng=${lng}`); setFrom(lat, lng, r.label); }
    catch { setFrom(lat, lng, `${lat.toFixed(5)}, ${lng.toFixed(5)}`); }
  }, () => toast('Permita o GPS para usar sua localização.'));
}
function clearDest() { to = null; if (toMarker) toMarker.remove(); $('dest-input').value = ''; $('category-picker').classList.add('hidden'); if (map && map.getSource && map.getSource('via-route')) map.getSource('via-route').setData({ type: 'FeatureCollection', features: [] }); }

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
  setMapStyleForRole(role); // mapa escuro 3D no lado do motorista, claro nos demais.
  if (role === 'admin') refreshAdmin();
});

// ---- passageiro ----
async function registerPassenger() {
  try {
    const { passenger: p } = await api('/api/passengers/register', 'POST', { name: $('pax-name').value.trim(), cpf: $('pax-cpf').value.trim(), phone: $('pax-phone').value.trim(), email: $('pax-email').value.trim(), password: $('pax-pass').value, referralCode: $('pax-referral').value.trim() });
    passenger = p; localStorage.setItem('via_novo_passenger', JSON.stringify(p));
    applyPassenger(); toast('Passageiro cadastrado!');
  } catch (e) { toast(e.message); }
}
async function loginPassenger() {
  try {
    const { passenger: p } = await api('/api/passengers/login', 'POST', { identifier: $('pax-email').value.trim() || $('pax-phone').value.trim(), password: $('pax-pass').value });
    passenger = p; localStorage.setItem('via_novo_passenger', JSON.stringify(p));
    applyPassenger(); toast('Bem-vindo, ' + p.name + '!');
  } catch (e) { toast(e.message); }
}
async function forgotPassenger(e) {
  e.preventDefault();
  try {
    const r = await api('/api/passengers/forgot', 'POST', { identifier: $('pax-forgot-id').value.trim() || $('pax-email').value.trim() || $('pax-phone').value.trim() });
    $('pax-recovery-out').textContent = 'Seu código de recuperação é ' + r.recoveryCode + ' (válido 30 min). Digite-o acima com a nova senha.';
    $('pax-reset-code').value = r.recoveryCode;
    toast('Código de recuperação gerado.');
  } catch (e) { toast(e.message); }
}
async function resetPassenger() {
  try {
    await api('/api/passengers/reset', 'POST', { identifier: $('pax-forgot-id').value.trim() || $('pax-email').value.trim() || $('pax-phone').value.trim(), code: $('pax-reset-code').value.trim(), newPassword: $('pax-reset-pass').value });
    toast('Senha redefinida! Entre com a nova senha.');
  } catch (e) { toast(e.message); }
}
async function deleteMyAccount(e) {
  e.preventDefault();
  if (!passenger) return toast('Você não está logado.');
  if (!confirm('Excluir sua conta? Seus dados pessoais serão apagados e não dá para desfazer.')) return;
  try { await api(`/api/passengers/${passenger.id}/delete`, 'POST'); passenger = null; localStorage.removeItem('via_novo_passenger'); applyPassenger(); toast('Conta excluída.'); }
  catch (e) { toast(e.message); }
}
function applyPassenger() {
  if (!passenger) { $('pax-who').textContent = '— não logado'; return; }
  $('pax-who').textContent = 'Logado como ' + passenger.name + ' • ' + passenger.phone;
  $('pax-refcode').textContent = passenger.referralCode || '—';
  loadFavorites(); loadPaxHistory(); loadPaxNotif(); loadPaxSupport();
}
async function loadFavorites() {
  if (!passenger) return;
  try {
    const favs = await api(`/api/passengers/${passenger.id}/favorites`);
    $('fav-list').innerHTML = favs.map(f => `<span class="pill" style="cursor:pointer" onclick="useFavorite(${f.lat},${f.lng},'${f.address.replace(/'/g, '')}')">${f.label}: ${f.address}</span>`).join(' ') || '<p class="mut">Nenhum favorito ainda.</p>';
  } catch {}
}
function useFavorite(lat, lng, address) { setTo(lat, lng, address); $('dest-input').value = address; toast('Destino: ' + address); }
async function addFavorite() {
  if (!passenger) return toast('Cadastre-se / entre primeiro.');
  const label = $('fav-label').value.trim(), address = $('fav-address').value.trim();
  if (!label || !address) return toast('Informe o nome e o endereço do favorito.');
  try {
    const list = await api('/api/geocode?q=' + encodeURIComponent(address));
    if (!list.length) return toast('Endereço não encontrado.');
    await api(`/api/passengers/${passenger.id}/favorites`, 'POST', { label, address, lat: list[0].lat, lng: list[0].lng });
    toast('Favorito salvo!'); loadFavorites();
  } catch (e) { toast(e.message); }
}
async function loadPaxHistory() {
  if (!passenger) return;
  try {
    const rides = await api(`/api/passengers/${passenger.id}/rides`);
    $('pax-history').innerHTML = rides.map(r => `<div class="card">#${r.id} — ${r.status} • ${BRL(r.fareCents)} • ${r.distanceKm.toFixed(1)} km • ${r.durationMin} min • ${r.payment}<br>${r.fromLabel} → ${r.toLabel}<br><button class="btn" onclick="showReceipt(${r.id})">Comprovante</button></div>`).join('') || '<p class="mut">Nenhuma corrida ainda.</p>';
  } catch {}
}
async function showReceipt(id) {
  try {
    const rc = await api(`/api/rides/${id}/receipt`);
    const r = rc.ride;
    toast('Comprovante #' + id);
    $('pax-history').innerHTML = `<div class="card"><b>Comprovante — Corrida #${r.id}</b><br>Categoria: ${rc.category ? rc.category.name : ''}<br>${r.fromLabel} → ${r.toLabel}<br>Distância: ${r.distanceKm.toFixed(1)} km • Duração: ${r.durationMin} min<br>Tarifa: ${BRL(r.suggestedFareCents)}<br>Desconto (cupom): −${BRL(rc.discountCents)}<br>Comissão do app: ${BRL(rc.commissionCents)}<br><b>Total: ${BRL(r.fareCents)}</b> • Pagamento: ${r.payment}<br>Status: ${r.status}<br><button class="btn" onclick="window.print()">Imprimir</button> <button class="btn" onclick="loadPaxHistory()">Voltar</button></div>` + $('pax-history').innerHTML;
  } catch (e) { toast(e.message); }
}
async function loadPaxNotif() {
  if (!passenger) return;
  try {
    const n = await api(`/api/passengers/${passenger.id}/notifications`);
    $('pax-notif').innerHTML = n.map(x => `<div class="card">${x.text}<br><span class="mut">${x.createdAt}</span></div>`).join('') || '<p class="mut">Nenhuma notificação.</p>';
  } catch {}
}
async function sendComplaint() {
  if (!passenger) return toast('Entre primeiro.');
  try { await api(`/api/rides/${$('complaint-ride').value}/complaint`, 'POST', { role: 'passenger', reporterId: passenger.id, text: $('complaint-text').value }); toast('Denúncia enviada ao admin.'); }
  catch (e) { toast(e.message); }
}
async function sendSupport(who) {
  const input = who === 'passenger' ? $('pax-support-text') : $('drv-support-text');
  const id = who === 'passenger' ? passenger?.id : driver?.id;
  if (!id) return toast('Entre primeiro.');
  try { await api('/api/support', 'POST', { role: who, senderId: id, text: input.value }); input.value = ''; toast('Mensagem enviada ao suporte.'); if (who === 'passenger') loadPaxSupport(); else loadDrvSupport(); }
  catch (e) { toast(e.message); }
}
async function loadPaxSupport() {
  if (!passenger) return;
  try { const m = await api(`/api/support?role=passenger&id=${passenger.id}`); $('pax-support-box').innerHTML = m.map(x => `<div class="${x.isAdminReply ? 'them' : 'me'}"><b>${x.isAdminReply ? 'Admin' : 'Você'}:</b> ${x.text}</div>`).join(''); } catch {}
}
async function loadDrvSupport() {
  if (!driver) return;
  try { const m = await api(`/api/support?role=driver&id=${driver.id}`); $('drv-support-box').innerHTML = m.map(x => `<div class="${x.isAdminReply ? 'them' : 'me'}"><b>${x.isAdminReply ? 'Admin' : 'Você'}:</b> ${x.text}</div>`).join(''); } catch {}
}
async function shareRide() {
  if (!rideId) return toast('Nenhuma corrida ativa para compartilhar.');
  try {
    const data = await api(`/api/rides/${rideId}`);
    const link = location.origin + '/api/share/' + data.ride.shareCode;
    $('share-out').innerHTML = `Link: <a href="${link}" target="_blank">${link}</a> — ${data.ride.status} • ${BRL(data.ride.fareCents)}`;
    if (navigator.clipboard) navigator.clipboard.writeText('Acompanhe minha viagem Via: ' + link).catch(() => {});
    toast('Link de compartilhamento copiado!');
  } catch (e) { toast(e.message); }
}
async function scheduleRide() {
  if (!passenger) return toast('Cadastre-se / entre primeiro.');
  const when = $('sched-datetime').value;
  if (!when || !from || !to) return toast('Defina origem, destino e data/hora futura.');
  try {
    const { ride } = await api('/api/rides/schedule', 'POST', { passengerId: passenger.id, categoryId: 1, fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng, fromLabel: from.label, toLabel: to.label, payment: $('pay-method').value, scheduledFor: new Date(when).toISOString(), thirdPartyName: $('third-name').value.trim(), thirdPartyPhone: $('third-phone').value.trim() });
    toast(`Corrida #${ride.id} agendada para ${new Date(when).toLocaleString('pt-BR')}!`);
  } catch (e) { toast(e.message); }
}
async function loadNearbyDrivers() {
  if (!from) return;
  try {
    const ds = await api(`/api/drivers/nearby?lat=${from.lat}&lng=${from.lng}`);
    $('nearby-drivers').innerHTML = ds.map(d => `<span class="pill ok">${d.name} • ${d.carModel} • ${d.distanceKm} km</span>`).join(' ') || '<p class="mut">Nenhum motorista online por perto.</p>';
    nearbyMarkers.forEach(m => m.remove()); nearbyMarkers = [];
    ds.forEach(d => {
      if (!d.lat) return;
      if (mapEngine === 'maplibre' && map) {
        nearbyMarkers.push(new maplibregl.Marker({ element: makePinEl('car-marker', '🚗'), anchor: 'center' }).setLngLat([d.lng, d.lat]).setPopup(new maplibregl.Popup({ offset: 12 }).setText(d.name + ' • ' + d.carModel)).addTo(map));
      } else if (mapEngine === 'leaflet' && map) {
        nearbyMarkers.push(L.marker([d.lat, d.lng]).addTo(map).bindPopup(d.name + ' • ' + d.carModel));
      }
    });
  } catch {}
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
    const { ride, dispatched, discountCents } = await api('/api/rides/request', 'POST', {
      passengerId: passenger.id, categoryId, fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng,
      fromLabel: from.label, toLabel: to.label, payment: $('pay-method').value,
      couponCode: $('coupon-input').value.trim(), thirdPartyName: $('third-name').value.trim(), thirdPartyPhone: $('third-phone').value.trim() });
    rideId = ride.id;
    $('pax-status').innerHTML = `<div class="card">Corrida #${ride.id} pedida — <b>${BRL(ride.fareCents)}</b>${discountCents ? ' (desconto ' + BRL(discountCents) + ')' : ''} • ${ride.distanceKm.toFixed(1)} km<br>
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
      carModel: $('d-car').value.trim(), plate: $('d-plate').value.trim(),
      vehicleType: $('d-vehicle').value, referralCode: $('d-referral').value.trim() });
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d));
    applyDriver(); toast('Cadastrado! Aguarde a aprovação do admin para ficar online.');
  } catch (e) { toast(e.message); }
}
async function forgotDriver(e) {
  e.preventDefault();
  try {
    const r = await api('/api/drivers/forgot', 'POST', { identifier: $('drv-id').value.trim() });
    $('drv-recovery-out').textContent = 'Código: ' + r.recoveryCode + ' (30 min). Peça ao admin para redefinir sua senha com este código.';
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
  $('drv-name').textContent = driver.name + ' • ' + driver.carModel + ' • ' + driver.plate + ' • ' + driver.status + (driver.identityVerified ? ' • ✅ identidade verificada' : '');
  $('drv-credit').textContent = 'Crédito: ' + BRL(driver.creditCents);
  $('online-btn').textContent = driver.online ? 'Você está online — ficar offline' : 'Ficar online';
  loadEarnings(); loadDrvNotif(); loadDrvSupport();
}
async function loadEarnings() {
  if (!driver) return;
  try {
    const e = await api(`/api/drivers/${driver.id}/earnings`);
    $('drv-earnings').innerHTML = `Hoje: <b>${BRL(e.day)}</b> • Semana: <b>${BRL(e.week)}</b> • Mês: <b>${BRL(e.month)}</b><br>Avaliação: <b>${e.avgRating}★</b> (${e.ratingsCount} avaliações)`;
    $('drv-history').innerHTML = e.history.map(t => `<div class="card">${t.kind === 'recharge' ? '➕' : t.kind === 'refund' ? '↩️' : t.kind === 'commission' ? '🏦' : '➖'} ${BRL(t.amountCents)} — ${t.label}</div>`).join('') || '<p class="mut">Sem movimentações.</p>';
  } catch {}
}
async function loadDrvNotif() {
  if (!driver) return;
  try {
    const n = await api(`/api/drivers/${driver.id}/notifications`);
    $('drv-notif').innerHTML = n.map(x => `<div class="card">${x.text}<br><span class="mut">${x.createdAt}</span></div>`).join('') || '<p class="mut">Nenhuma notificação.</p>';
  } catch {}
}
async function cancelRideDriver() {
  if (!rideId) return;
  try { await api(`/api/rides/${rideId}/cancel`, 'POST', { reason: $('drv-cancel-reason').value.trim() || 'Motorista cancelou', by: 'driver' }); toast('Corrida cancelada.'); }
  catch (e) { toast(e.message); }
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
    $('admin-stats').innerHTML = `Passageiros: <b>${s.totalPassengers}</b> • Motoristas: <b>${s.totalDrivers}</b> (online <b>${s.driversOnline}</b> / offline <b>${s.driversOffline || 0}</b>, aguardando <b>${s.driversPending}</b>)<br>Corridas: <b>${s.totalRides}</b> (${s.completedRides} concluídas, ${s.cancelledRides || 0} canceladas, ${s.ridesInProgress || 0} em andamento)<br>Faturamento total: <b>${BRL(s.totalRevenueCents || s.totalFaresCents)}</b> • Comissão do app: <b>${BRL(s.commissionTotalCents || 0)}</b> • Valores pendentes: <b>${BRL(s.pendingCents || 0)}</b> • Recargas: <b>${BRL(s.totalRechargedCents)}</b> • Abatido: <b>${BRL(s.totalDebitedCents)}</b> • Estornos: <b>${BRL(s.totalRefundedCents || 0)}</b>`;
    $('set-base').value = overview.settings.baseCents; $('set-perkm').value = overview.settings.perKmCents; $('set-commission').value = overview.settings.commissionPct || 0;
    $('admin-cats').innerHTML = overview.categories.map(c => `<div class="card"><b>${c.name}</b> — multiplicador ${c.multiplier}% • ${c.active ? 'ativa' : 'inativa'}</div>`).join('');
    $('admin-coupons').innerHTML = (overview.coupons || []).map(c => `<div class="card"><b>${c.code}</b> — ${c.kind === 'percent' ? c.value + '%' : BRL(c.value)} • ${c.active ? 'ativo' : 'inativo'} • usado ${c.used}x ${c.active ? `<button class="btn red" onclick="deactivateCoupon(${c.id})">Desativar</button>` : ''}</div>`).join('') || '<p class="mut">Nenhum cupom.</p>';
    $('admin-drivers').innerHTML = overview.drivers.map(d => `<div class="card"><b>${d.name}</b> <span class="pill ${d.status === 'approved' ? 'ok' : d.status === 'pending' ? 'pend' : 'bad'}">${d.status}</span> ${d.identityVerified ? '✅ identidade' : '⚠️ identidade não verificada'} ${d.flagged ? '🚩 suspeito' : ''}<br>${d.phone} • ${d.email || ''} • CPF ${d.cpf} • CNH ${d.cnh || '—'}<br>${d.carModel} • ${d.plate} • ${d.vehicleType || 'carro'} • Crédito ${BRL(d.creditCents)} • ${d.online ? '🟢 online' : 'offline'} • Indicação: ${d.referralCode || '—'}<br>
      ${d.status === 'pending' ? `<button class="btn green" onclick="adminDriver(${d.id},'approve')">Aprovar</button><button class="btn red" onclick="adminDriver(${d.id},'reject')">Rejeitar</button>` : ''}
      <button class="btn" onclick="verifyDriver(${d.id},${!d.identityVerified})">${d.identityVerified ? 'Desverificar' : 'Verificar identidade'}</button>
      <button class="btn" onclick="flagDriver(${d.id},${!d.flagged})">${d.flagged ? 'Desmarcar suspeito' : 'Marcar suspeito'}</button></div>`).join('') || '<p class="mut">Nenhum motorista.</p>';
    $('admin-passengers').innerHTML = overview.passengers.map(p => `<div class="card"><b>${p.name}</b> ${p.blocked ? '<span class="pill bad">bloqueado</span>' : '<span class="pill ok">ativo</span>'} ${p.flagged ? '🚩 suspeito' : ''}<br>${p.phone} • CPF ${p.cpf} • Indicação: ${p.referralCode || '—'}<br><button class="btn ${p.blocked ? 'green' : 'red'}" onclick="adminBlock(${p.id},${!p.blocked})">${p.blocked ? 'Desbloquear' : 'Bloquear'}</button> <button class="btn" onclick="flagPassenger(${p.id},${!p.flagged})">${p.flagged ? 'Desmarcar suspeito' : 'Marcar suspeito'}</button></div>`).join('') || '<p class="mut">Nenhum passageiro.</p>';
    $('admin-complaints').innerHTML = (overview.complaints || []).map(c => `<div class="card">#${c.id} — corrida #${c.rideId} • ${c.reporterRole} • ${c.status}<br>${c.text}<br>${c.status === 'open' ? `<button class="btn green" onclick="resolveComplaint(${c.id})">Resolver</button>` : 'resolvida em ' + (c.resolvedAt || '')}</div>`).join('') || '<p class="mut">Nenhuma denúncia.</p>';
    $('admin-rides').innerHTML = overview.rides.slice(0, 15).map(r => `<div class="card">#${r.id} — ${r.status} • ${BRL(r.fareCents)} • ${r.distanceKm.toFixed(1)} km • ${r.durationMin} min • ${r.payment}${r.scheduledFor ? ' • agendada p/ ' + r.scheduledFor : ''}${r.thirdPartyName ? ' • p/ ' + r.thirdPartyName : ''}${r.cancelReason ? ' • cancelada: ' + r.cancelReason : ''}${r.responseMs ? ' • resposta em ' + (r.responseMs / 1000).toFixed(1) + 's' : ''}<br>${r.fromLabel} → ${r.toLabel}<br>${r.status === 'completed' && !r.refunded ? `<button class="btn" onclick="refundRide(${r.id})">Estornar (devolver crédito)</button>` : r.refunded ? '↩️ estornada ' + BRL(r.refundCents) : ''}</div>`).join('') || '<p class="mut">Nenhuma corrida.</p>';
    $('admin-transactions').innerHTML = overview.transactions.map(t => `<div class="card">${t.kind === 'recharge' ? '➕' : t.kind === 'refund' ? '↩️' : t.kind === 'commission' ? '🏦' : '➖'} ${BRL(t.amountCents)} — ${t.label}</div>`).join('') || '<p class="mut">Sem movimentações.</p>';
    $('admin-log').innerHTML = (overview.adminLog || []).map(l => `<div class="card">${l.action} — ${l.details}<br><span class="mut">${l.createdAt}</span></div>`).join('') || '<p class="mut">Sem ações registradas.</p>';
    loadAdminReports(); loadAdminSupport();
    renderAdminMap();
  } catch (e) { toast(e.message); }
}
async function loadAdminReports() {
  try {
    const r = await api('/api/admin/reports');
    $('admin-reports').innerHTML = `<div class="card">Por dia: ${r.byDay.map(d => `${d.d}: ${d.rides} corridas • ${BRL(d.revenue)}`).join(' | ') || 'sem dados'}</div><div class="card">Por pagamento: ${r.byPayment.map(d => `${d.payment}: ${d.rides} • ${BRL(d.revenue)}`).join(' | ') || 'sem dados'}</div><div class="card">Por categoria: ${r.byCategory.map(d => `${d.category}: ${d.rides} • ${BRL(d.revenue)}`).join(' | ') || 'sem dados'}</div>`;
  } catch {}
}
async function loadAdminSupport() {
  try {
    const m = await api('/api/admin/support');
    $('admin-support').innerHTML = m.slice(0, 20).map(x => `<div class="card"><b>${x.senderRole} #${x.senderId}</b> ${x.isAdminReply ? '(resposta do admin)' : ''}: ${x.text}<br><span class="mut">${x.createdAt}</span> ${!x.isAdminReply ? `<input id="reply-${x.id}" placeholder="Responder..."><button class="btn" onclick="replySupport(${x.id})">Responder</button>` : ''}</div>`).join('') || '<p class="mut">Nenhuma mensagem.</p>';
  } catch {}
}
async function replySupport(id) { try { await api(`/api/admin/support/${id}/reply`, 'POST', { text: $('reply-' + id).value }); toast('Resposta enviada.'); refreshAdmin(); } catch (e) { toast(e.message); } }
async function verifyDriver(id, v) { try { await api(`/api/admin/drivers/${id}/verify`, 'POST', { verified: v }); refreshAdmin(); } catch (e) { toast(e.message); } }
async function flagDriver(id, v) { try { await api(`/api/admin/drivers/${id}/flag`, 'POST', { flagged: v }); refreshAdmin(); } catch (e) { toast(e.message); } }
async function flagPassenger(id, v) { try { await api(`/api/admin/passengers/${id}/flag`, 'POST', { flagged: v }); refreshAdmin(); } catch (e) { toast(e.message); } }
async function resolveComplaint(id) { try { await api(`/api/admin/complaints/${id}/resolve`, 'POST'); refreshAdmin(); } catch (e) { toast(e.message); } }
async function createCoupon() {
  try { await api('/api/admin/coupons', 'POST', { code: $('coupon-code').value.trim(), kind: $('coupon-kind').value, value: +$('coupon-value').value }); toast('Cupom criado!'); refreshAdmin(); }
  catch (e) { toast(e.message); }
}
async function deactivateCoupon(id) { try { await api(`/api/admin/coupons/${id}/deactivate`, 'POST'); refreshAdmin(); } catch (e) { toast(e.message); } }
async function refundRide(id) {
  if (!confirm('Estornar esta corrida? O valor volta para o crédito do motorista.')) return;
  try { const r = await api(`/api/admin/rides/${id}/refund`, 'POST'); toast('Estornado: ' + BRL(r.refundedCents)); refreshAdmin(); }
  catch (e) { toast(e.message); }
}
async function adminDriver(id, action) { try { await api(`/api/admin/drivers/${id}/${action}`, 'POST'); refreshAdmin(); } catch (e) { toast(e.message); } }
async function adminBlock(id, blocked) { try { await api(`/api/admin/passengers/${id}/block`, 'POST', { blocked }); refreshAdmin(); } catch (e) { toast(e.message); } }
async function saveSettings() {
  try { await api('/api/admin/settings', 'POST', { baseCents: +$('set-base').value, perKmCents: +$('set-perkm').value, commissionPct: +$('set-commission').value }); toast('Tarifa e comissão salvas!'); refreshAdmin(); }
  catch (e) { toast(e.message); }
}
async function importCSV() {
  try {
    const r = await api('/api/admin/import', 'POST', { kind: $('import-kind').value, csv: $('import-csv').value });
    $('import-result').textContent = `Importados: ${r.imported}. Erros: ${r.errors.length ? r.errors.join(' | ') : 'nenhum'}`;
    refreshAdmin();
  } catch (e) { toast(e.message); }
}
function ensureAdminMapLayers() {
  try {
    if (!adminMap.getSource('via-heat')) adminMap.addSource('via-heat', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!adminMap.getLayer('via-heat')) adminMap.addLayer({ id: 'via-heat', type: 'circle', source: 'via-heat', paint: { 'circle-radius': 22, 'circle-color': '#f97316', 'circle-opacity': 0.35, 'circle-blur': 0.4 } });
    addBuildings3D(adminMap, false);
  } catch {}
}
function updateAdminMapData() {
  if (!overview || !adminMap) return;
  if (adminMap.resize) adminMap.resize();
  adminMarkers.forEach(m => m.remove()); adminMarkers = [];
  if (mapEngine === 'maplibre' && adminMap.getSource) {
    if (adminMap.getSource('via-heat')) adminMap.getSource('via-heat').setData({ type: 'FeatureCollection', features: overview.rides.slice(0, 20).map(r => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.fromLng, r.fromLat] }, properties: {} })) });
    overview.drivers.filter(d => d.online && d.lat).forEach(d => {
      adminMarkers.push(new maplibregl.Marker({ element: makePinEl('car-marker', '🚗'), anchor: 'center' }).setLngLat([d.lng, d.lat]).setPopup(new maplibregl.Popup({ offset: 12 }).setText(d.name + ' • ' + d.carModel)).addTo(adminMap));
    });
  } else if (mapEngine === 'leaflet' && adminMap.eachLayer) {
    adminMap.eachLayer(l => { if (l instanceof L.Marker || l instanceof L.Circle) adminMap.removeLayer(l); });
    overview.drivers.filter(d => d.online && d.lat).forEach(d => L.marker([d.lat, d.lng]).addTo(adminMap).bindPopup(d.name + ' • ' + d.carModel));
    // Calor da demanda: círculos nos embarques recentes.
    overview.rides.slice(0, 20).forEach(r => L.circle([r.fromLat, r.fromLng], { radius: 300, color: '#f97316', fillOpacity: 0.3 }).addTo(adminMap));
  }
}
function renderAdminMap() {
  if (!overview) return;
  if (!adminMap) {
    if (window.maplibregl) {
      adminMap = new maplibregl.Map({ container: 'admin-map', style: MAP_STYLE_LIGHT, center: BOITUVA_LNGLAT, zoom: 13, pitch: 55, maxPitch: 75, attributionControl: { compact: true } });
      adminMap.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
      adminMap.on('load', () => { ensureAdminMapLayers(); updateAdminMapData(); });
      adminMap.on('style.load', () => { ensureAdminMapLayers(); updateAdminMapData(); });
      return;
    }
    if (window.L) {
      adminMap = L.map('admin-map').setView(BOITUVA, 13);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(adminMap);
    } else return; // MapLibre ainda carregando; tenta de novo no próximo refresh.
  }
  updateAdminMapData();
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
        $('drv-ride-info').innerHTML = `#${active.id} — ${BRL(active.fareCents)} • ${active.distanceKm.toFixed(1)} km<br>${active.fromLabel} → ${active.toLabel}${active.thirdPartyName ? '<br>Passageiro real: ' + active.thirdPartyName + ' • ' + (active.thirdPartyPhone || '') : ''}`;
        $('drv-nav').href = `https://www.google.com/maps/dir/?api=1&destination=${active.fromLat},${active.fromLng}`;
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
api('/api/admin/status').then(s => { $('admin-lock-note').textContent = s.protected ? 'Painel admin protegido por senha do servidor (ADMIN_PASSWORD). Digite a senha acima.' : 'Painel admin aberto (nenhuma senha configurada no servidor). Para proteger, defina ADMIN_PASSWORD no Railway.'; }).catch(() => {});
pollTimer = setInterval(poll, 4000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
