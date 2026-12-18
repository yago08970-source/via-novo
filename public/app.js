// Via (novo) — app (passageiro / motorista / admin) num só sistema.
'use strict';
const $ = id => document.getElementById(id);
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const BRL = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const BOITUVA = [-23.2833, -47.6722];
const BOITUVA_LNGLAT = [-47.6722, -23.2833]; // MapLibre usa [lng, lat]
// Mapa 3D (MapLibre GL, sem chave de API): estilo vetorial claro/escuro do OpenFreeMap.
const MAP_STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/liberty';
const MAP_STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark';
const MAP_PITCH_3D = 45; // v15: 60° achatava o puck e escondia as ruas (print do motorista)
let role = 'passenger';
let map, fromMarker, toMarker, routeLine, gpsMarker;
let mapIs3D = true, mapStyleNow = 'light', mapReady = false, nearbyMarkers = [], adminMarkers = [];
let mapEngine = 'maplibre';
let from = null, to = null, routeInfo = null;
let passenger = JSON.parse(localStorage.getItem('via_novo_passenger') || 'null');
let driver = JSON.parse(localStorage.getItem('via_novo_driver') || 'null');
let rideId = localStorage.getItem('via_novo_ride') ? +localStorage.getItem('via_novo_ride') : null;
let overview = null, lastOfferIds = new Set(), adminMap = null, pollTimer = null;
let stops = [], quoteInfo = null, followCar = true, heatOn = false, lastLive = null;
let carAnim = null; const adminCarAnims = new Map();
let gpsWatchId = null, lastPosSentAt = 0, myPos = null, deferredInstall = null;
function setRideId(id) { rideId = id; if (id) localStorage.setItem('via_novo_ride', String(id)); else localStorage.removeItem('via_novo_ride'); }
let adminPassword = localStorage.getItem('via_novo_admin_pass') || '';
// ---- v5: modo do app / abas / SSE / carteira / configurações do motorista ----
let appMode = null; // 'passenger' | 'driver' | 'admin' | null (entry screen)
let paxTab = 'ride', drvTab = 'offers', adminTab = 'overview';
let sseSource = null, sseKey = '', ssePollTimer = null, sseAdminTimer = null, sseBackoffMs = 1000, sseReconnectTimer = null;
let lastEarnings = null, walletInfo = null, trustedContacts = [];
let driverSettings = Object.assign({ sound: true, ringtone: true, ringVolume: 80, vibration: true, voiceAlerts: true, voiceCommands: true, categories: ['Econômico', 'Conforto', 'SUV'], navigation: 'google' },
  JSON.parse(localStorage.getItem('via_driver_settings') || '{}'));

const QUEUEABLE = /\/api\/(rides\/\d+\/(arrived|start|complete|cancel)|offers\/\d+\/(accept|reject)|drivers\/\d+\/(position|heartbeat))/;
function offlineQueue() { try { return JSON.parse(localStorage.getItem('via_offline_queue') || '[]'); } catch { return []; } }
async function flushOfflineQueue() {
  const q = offlineQueue(); if (!q.length || !navigator.onLine) return;
  const rest = [];
  for (const item of q) {
    try {
      const r = await fetch(item.path, { method: item.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item.body || {}) });
      if (!r.ok && r.status >= 500) rest.push(item);
    } catch { rest.push(item); }
  }
  localStorage.setItem('via_offline_queue', JSON.stringify(rest));
  if (q.length && !rest.length) toast('Conexão voltou — ações pendentes enviadas.');
}
window.addEventListener('online', flushOfflineQueue);
async function api(path, method = 'GET', body) {
  if (body && path.startsWith('/api/admin/') && adminPassword) body.adminPassword = adminPassword;
  let r;
  try {
    r = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    // Fila offline: ações de status são guardadas e reenviadas ao reconectar.
    if (method !== 'GET' && QUEUEABLE.test(path)) {
      const q = offlineQueue(); q.push({ path, method, body: body || {}, at: Date.now() });
      localStorage.setItem('via_offline_queue', JSON.stringify(q.slice(-30)));
      toast('Sem conexão — ação guardada e será enviada quando voltar.');
      return { ok: true, queued: true };
    }
    throw e;
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const err = new Error(j.error || j.message || ('Erro ' + r.status)); err.status = r.status; err.code = j.code || j.errorCode || null; err.data = j; throw err; }
  return j;
}
function idemKey(prefix) {
  const k = prefix + ':' + (rideId || '');
  let v = sessionStorage.getItem(k);
  if (!v) { v = prefix + '-' + Date.now() + '-' + Math.random().toString(36).slice(2); sessionStorage.setItem(k, v); }
  return v;
}
function saveAdminPass() { adminPassword = $('admin-pass').value.trim(); localStorage.setItem('via_novo_admin_pass', adminPassword); toast(adminPassword ? 'Senha do admin salva neste aparelho.' : 'Senha limpa.'); refreshAdmin(); }

// ---- Ícones SVG (v6: nada de emoji como ícone de interface) ----
const ICON_PATHS = {
  home:'<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>',
  activity:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  wallet:'<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/><circle cx="16.5" cy="15" r="1.3" fill="currentColor" stroke="none"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-3.6 4.5-5.5 8-5.5s6.5 1.9 8 5.5"/>',
  users:'<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20c1.2-3.2 3.7-4.8 6.5-4.8s5.3 1.6 6.5 4.8"/><path d="M16 5.6a3.5 3.5 0 0 1 0 5.8M17.8 15.5c2 .6 3.4 2 4.2 4.5"/>',
  chart:'<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  inbox:'<path d="M3 13h5l2 3h4l2-3h5"/><path d="M5 5h14l2 8v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6l2-8z"/>',
  shield:'<path d="M12 3l7 3v5c0 4.8-3 8.4-7 10-4-1.6-7-5.2-7-10V6l7-3z"/><path d="m9 12 2 2 4-4"/>',
  star:'<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z"/>',
  chat:'<path d="M21 12a8 8 0 0 1-8 8H4l-1 1V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z"/><path d="M8.5 11h7M8.5 14.5h4"/>',
  gear:'<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>',
  nav:'<path d="M21 3 10.5 13.5"/><path d="M21 3 14 21l-3.5-7.5L3 10 21 3z"/>',
  pin:'<path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11z"/><circle cx="12" cy="10" r="2.8"/>',
  car:'<path d="M4 16l1.6-6A2 2 0 0 1 7.5 8.5h9A2 2 0 0 1 18.4 10L20 16"/><rect x="3" y="16" width="18" height="4" rx="1"/><circle cx="7.5" cy="20" r="1.6"/><circle cx="16.5" cy="20" r="1.6"/><path d="M7 12.5h10"/>',
  moto:'<circle cx="5.5" cy="17" r="3.5"/><circle cx="18.5" cy="17" r="3.5"/><path d="M5.5 17 9 10h4l2.5 7M13 10l2-4h3M9 10H6.5"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  bell:'<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15L6 16z"/><path d="M10 21a2.2 2.2 0 0 0 4 0"/>',
  gift:'<rect x="3.5" y="8" width="17" height="4"/><path d="M5.5 12v9h13v-9M12 8v13M12 8s-4.5.2-4.5-2.4C7.5 3.4 12 4 12 8zM12 8s4.5.2 4.5-2.4C16.5 3.4 12 4 12 8z"/>',
  ticket:'<path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2.5a2.5 2.5 0 0 0 0 5V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2.5a2.5 2.5 0 0 0 0-5V8z"/><path d="M14 6v2M14 11v2M14 16v2"/>',
  alert:'<path d="M12 3 2.5 20h19L12 3z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r="1.1" fill="currentColor" stroke="none"/>',
  check:'<path d="m4.5 12.5 5 5L19.5 7"/>',
  flame:'<path d="M12 3s5.5 4.6 5.5 10a5.5 5.5 0 0 1-11 0c0-2.2 1.2-4 2.5-5.5.4 1.2 1.2 2.2 2.5 2.7C11 7.6 11.4 5.2 12 3z"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  compass:'<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2z"/>',
  map:'<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
  phone:'<path d="M5 4h4l1.5 4.5L8 10a12 12 0 0 0 6 6l1.5-2.5L20 15v4a2 2 0 0 1-2.2 2A17 17 0 0 1 3 6.2 2 2 0 0 1 5 4z"/>',
  download:'<path d="M12 3v11M7 10l5 5 5-5"/><path d="M4 19h16"/>',
  swap:'<path d="M7 4 3.5 7.5 7 11"/><path d="M3.5 7.5H17a4 4 0 0 1 4 4v1"/><path d="m17 20 3.5-3.5L17 13"/><path d="M20.5 16.5H7a4 4 0 0 1-4-4v-1"/>',
  idcard:'<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="11" r="2"/><path d="M5.5 17c.8-1.7 4.2-1.7 6 0M14.5 9.5H18M14.5 13H18"/>',
  bank:'<path d="M3 9.5 12 4l9 5.5"/><path d="M5 10v8M9.7 10v8M14.3 10v8M19 10v8M3 20h18"/>',
  trophy:'<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 5H4.5a3.5 3.5 0 0 0 3.7 3.5M16 5h3.5a3.5 3.5 0 0 1-3.7 3.5M12 13v4M8.5 21h7M12 17l-1.8 4h3.6L12 17z"/>',
  bag:'<path d="M5 8h14l-1.2 12.2a1.8 1.8 0 0 1-1.8 1.8H8a1.8 1.8 0 0 1-1.8-1.8L5 8z"/><path d="M8.5 10V6.5a3.5 3.5 0 0 1 7 0V10"/>',
  link:'<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 1 0-6.4-6.4l-1.5 1.5"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 1 0 6.4 6.4l1.5-1.5"/>',
  bolt:'<path d="M13 2.5 4.5 13.5H11L9.5 21.5 18.5 10H12l1-7.5z"/>',
  receipt:'<path d="M6 3h12v18l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21V3z"/><path d="M9 8h6M9 12h6"/>',
  megaphone:'<path d="m3 11 14-6v14L3 13v-2z"/><path d="M7 13v5a2 2 0 0 0 4 0v-3.6M20 9a4 4 0 0 1 0 6"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  minus:'<path d="M5 12h14"/>',
  x:'<path d="M6 6l12 12M18 6 6 18"/>',
  flag:'<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
  cash:'<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 9.5h.01M18 14.5h.01"/>',
  sliders:'<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>',
  hand:'<path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V10m0-5.5v-1a1.5 1.5 0 0 1 3 0V10m0-6.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1.2a7 7 0 0 1-5.6-2.8L3.6 14a1.7 1.7 0 0 1 2.7-2L8 13.5"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  trend:'<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  steering:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M3.5 10h5.7M14.8 10h5.7M12 15v6"/>',
  verified:'<path d="M12 3l1.8 1.6 2.4-.4.7 2.3 2.2 1-1 2.2 1 2.2-2.2 1-.7 2.3-2.4-.4L12 18.4l-1.8-1.6-2.4.4-.7-2.3-2.2-1 1-2.2-1-2.2 2.2-1 .7-2.3 2.4.4L12 3z"/><path d="m9.2 11.8 2 2 3.6-3.8"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="8" r="1" fill="currentColor" stroke="none"/>'
};
function icon(name, cls) {
  return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICON_PATHS[name] || ICON_PATHS.pin) + '</svg>';
}

function emptyState(iconName, text) { return '<div class="empty-state">' + icon(iconName) + '<p>' + text + '</p></div>'; }

// ================= v14: padrão visual dos prints (motorista + passageiro) =================
let __paxStage = 'home'; // home (feed branco) | search | choose | live
let __drvStarting = false, __hasOffer = false, __hasActiveRide = false;
function driverLevel() {
  if (!driver) return 'Via Ouro';
  if (driver.status === 'approved' && driver.identityVerified) return 'Via Ouro';
  if (driver.status === 'approved') return 'Via Prata';
  return 'Via Parceiro';
}
// v15: overlays de corrida/oferta moram no <body>. Causa raiz da barra de
// ação invisível do motorista: #drv-active ficava dentro de #panel-driver,
// que vira display:none no mapa tela cheia — filho de pai escondido some,
// mesmo sendo position:fixed. Idem oferta e cartão do passageiro.
function ensureOverlayMounts() {
  ['drv-active', 'drv-offers', 'pax-live'].forEach(id => {
    const el = $(id);
    if (el && el.parentElement !== document.body) document.body.appendChild(el);
  });
}
function updateV14Chrome() {
  ensureOverlayMounts();
  const b = document.body; if (!b) return;
  const drvLogged = appMode === 'driver' && !!driver;
  const paxLogged = appMode === 'passenger' && !!passenger;
  const drvHome = drvLogged && drvTab === 'offers';
  const drvOfflineHome = drvHome && !driver.online && !__drvStarting && !__hasOffer && !__hasActiveRide;
  const drvOnlineHome = drvHome && !!driver.online && !__hasOffer && !__hasActiveRide;
  b.classList.toggle('driver-offline-home', drvOfflineHome);
  b.classList.toggle('driver-online-home', drvOnlineHome);
  b.classList.toggle('driver-starting', drvLogged && __drvStarting);
  b.classList.toggle('has-offer', drvLogged && __hasOffer);
  b.classList.toggle('has-active-ride', drvLogged && __hasActiveRide);
  b.classList.toggle('pax-home', paxLogged && paxTab === 'ride' && __paxStage === 'home');
  b.classList.toggle('pax-search', paxLogged && paxTab === 'ride' && __paxStage === 'search');
  b.classList.toggle('pax-choose', paxLogged && paxTab === 'ride' && __paxStage === 'choose');
  b.classList.toggle('pax-live-stage', paxLogged && paxTab === 'ride' && __paxStage === 'live');
  const show = (id, on) => { const el = $(id); if (el) el.classList.toggle('hidden', !on); };
  show('drv-home-hero', drvOfflineHome);
  show('drv-map-top', drvHome && (!!driver.online || __drvStarting || __hasOffer || __hasActiveRide));
  show('drv-online-bar', drvOnlineHome);
  show('drv-start', drvLogged && __drvStarting);
  show('pax-map-top', paxLogged && paxTab === 'ride' && (__paxStage === 'choose' || __paxStage === 'live'));
  // Mapa: passageiro só ao escolher viagem / ao vivo (home é feed branco, sem mapa)
  if (paxLogged && paxTab === 'ride') show('map-wrap', __paxStage === 'choose' || __paxStage === 'live');
  if (drvHome) show('map-wrap', true);
  // Nav inferior some no mapa online/oferta/corrida (barra mínima assume) e ao escolher viagem
  if (drvLogged) show('drv-bottomnav', !(drvOnlineHome || __drvStarting || __hasOffer || __hasActiveRide));
  if (paxLogged) show('pax-bottomnav', !((__paxStage === 'choose' || __paxStage === 'live') && paxTab === 'ride')); // v15: nav nunca cobre o cartão/código
  const lvl = driverLevel();
  if ($('drv-level-name')) $('drv-level-name').textContent = lvl;
  if ($('drv-gold-level')) $('drv-gold-level').textContent = lvl;
  if ($('drv-gold-sub')) $('drv-gold-sub').textContent = driver && driver.identityVerified ? 'Identidade verificada' : 'Complete a verificação de identidade';
  if (drvOfflineHome || drvOnlineHome || __drvStarting) resizeMapSoon();
}
function openPaxSearch() {
  __paxStage = 'search';
  autoFillOriginFromGps();
  if (paxTab !== 'ride') showPaxTab('ride');
  updateV14Chrome();
  const i = $('dest-input');
  if (i) setTimeout(() => i.focus({ preventScroll: true }), 120);
  window.scrollTo(0, 0);
}
function openPaxSchedule() {
  __paxStage = 'search';
  if (paxTab !== 'ride') showPaxTab('ride');
  updateV14Chrome();
  const d = $('ride-options'); if (d) d.open = true;
  focusSchedule();
}
function backToPaxSearch() {
  __paxStage = 'search';
  $('category-picker').classList.add('hidden');
  if ($('show-cats-btn')) $('show-cats-btn').classList.remove('hidden');
  updateV14Chrome(); window.scrollTo(0, 0);
}
function backToPaxHome() { __paxStage = 'home'; updateV14Chrome(); window.scrollTo(0, 0); }
function openRecommended() { renderRecommended(); $('drv-recommended').classList.remove('hidden'); }
function closeRecommended() { $('drv-recommended').classList.add('hidden'); }
async function goOfflineFromSheet() { closeRecommended(); if (driver && driver.online) await toggleOnline(); }
async function confirmStartOnline() { unlockOfferAudio(); __drvStarting = false; updateV14Chrome(); await toggleOnline(true); }
function renderRecommended() {
  const box = $('rec-rows'); if (!box) return;
  const e = lastEarnings || {}, f = e.forecast || {};
  const best = (f.next3Hours || []).slice().sort((a, b2) => (b2.expectedRides || 0) - (a.expectedRides || 0))[0];
  const rows = [
    ['trend', best ? 'Tendências: demanda ' + best.demandLevel + ' por volta das ' + best.label + ' em Boituva' : 'Tendências: veja a previsão de demanda em Descubra', "closeRecommended();showDrvTab('discover')"],
    ['gift', 'Promoções e missões: confira o que está valendo para você', "closeRecommended();showDrvTab('support')"],
    ['steering', 'Tempo ao volante hoje: ' + (e.onlineSecondsToday >= 3600 ? (e.onlineHoursToday || 0) + 'h' : Math.round((e.onlineSecondsToday || 0) / 60) + ' min') + ' — descanse quando precisar', "closeRecommended();showDrvTab('earnings')"],
    ['trophy', driverLevel() + ': ' + (driver && driver.identityVerified ? 'identidade verificada e conta aprovada' : 'verifique sua identidade para subir de nível'), "closeRecommended();showDrvTab('account')"]
  ];
  box.innerHTML = rows.map(r => `<button type="button" class="rec-row" onclick="${r[2]}"><span class="rec-ico">${icon(r[0])}</span><span>${escHtml(r[1])}</span></button>`).join('');
  const off = $('rec-offline-btn');
  if (off) off.classList.toggle('hidden', !(driver && driver.online));
}
function renderDriverHomeV14(e) {
  const f = (e && e.forecast) || {};
  const hours = f.next3Hours || [];
  const best = hours.slice().sort((a, b2) => (b2.expectedRides || 0) - (a.expectedRides || 0))[0];
  const surge = (f.surgeHint && f.surgeHint.multiplier) || 100;
  const head = $('drv-home-headline'), sub = $('drv-home-sub');
  if (head && sub) {
    if (surge > 100) {
      head.textContent = 'Boituva: ganhos altos hoje';
      sub.textContent = 'Preço dinâmico de ' + (surge / 100).toFixed(2).replace('.', ',') + 'x agora' + (best ? ' — demanda ' + best.demandLevel + ' por volta das ' + best.label + '.' : '.');
    } else if (best && best.demandLevel === 'alta') {
      head.textContent = 'Boituva: demanda alta por volta das ' + best.label;
      sub.textContent = 'A previsão indica cerca de ' + best.expectedRides + ' pedidos nesse horário. Fique online perto do Centro.';
    } else if (best) {
      head.textContent = 'Boituva: veja onde estão os ganhos hoje';
      sub.textContent = 'Demanda ' + best.demandLevel + ' por volta das ' + best.label + ' — cerca de ' + best.expectedRides + ' pedidos previstos. ' + (f.recommendation || '');
    }
  }
  // Bolhas rosa de dinâmico no card do mapa (só com zona quente real)
  const avgFare = (f.goalOptimizer && f.goalOptimizer.avgRideCents) || (best && best.avgFareCents) || 1500;
  const hot = (f.zones || []).filter(z => z.multiplier > 100).slice(0, 3);
  const bubbles = $('surge-bubbles');
  if (bubbles) {
    const pos = [[58, 30], [24, 52], [72, 62]];
    bubbles.innerHTML = hot.map((z, i) => {
      const extra = Math.round((z.multiplier - 100) / 100 * avgFare);
      return `<span class="surge-bubble" style="left:${pos[i][0]}%;top:${pos[i][1]}%" title="Dinâmico ${z.label} nesta zona (estimativa sobre a corrida média)">+${BRL(extra)}</span>`;
    }).join('');
  }
  // Oportunidades (linhas limpas, dados reais)
  const opps = $('drv-opps');
  if (opps) {
    const items = [];
    if (best) items.push(['trend', 'Melhor horário: ' + best.label, 'demanda ' + best.demandLevel + ' • ~' + best.expectedRides + ' pedidos • dinâmico previsto ' + best.surgeLabel, "showDrvTab('discover')"]);
    (f.activeIncentives || []).slice(0, 2).forEach(inc => items.push(['gift', inc.label || inc.title || 'Incentivo ativo', inc.description || 'Confira as regras na Entrada', "showDrvTab('support')"]));
    if (e && e.mission) items.push(['trophy', 'Missão em andamento', 'Veja o progresso em Ganhos', "showDrvTab('earnings')"]);
    if (!items.length) items.push(['compass', 'Descubra onde ganhar mais', 'Previsão de demanda e zonas quentes de Boituva', "showDrvTab('discover')"]);
    opps.innerHTML = items.map(it => `<button type="button" class="opp-row" onclick="${it[3]}"><span class="opp-ico">${icon(it[0])}</span><span class="opp-text"><b>${escHtml(it[1])}</b><small>${escHtml(it[2])}</small></span><span class="menu-chev" aria-hidden="true">›</span></button>`).join('');
  }
  renderDiscover(e);
}
function renderDiscover(e) {
  const box = $('drv-discover'); if (!box) return;
  const f = (e && e.forecast) || (lastEarnings && lastEarnings.forecast) || {};
  const hours = f.next3Hours || [];
  const hot = (f.zones || []).filter(z => z.multiplier > 100);
  box.innerHTML =
    `<div class="discover-hero"><b>${escHtml($('drv-home-headline') ? $('drv-home-headline').textContent : 'Boituva hoje')}</b><p>${escHtml(f.recommendation || 'Fique perto do Centro e dos pontos de maior movimento.')}</p></div>` +
    (hours.length ? '<h3>Próximas horas</h3><div class="forecast-hours">' + hours.map(h =>
      `<div class="forecast-hour"><small>${h.label}</small><b>${h.surgeLabel}</b><small>demanda ${h.demandLevel}<br>~${h.expectedRides} pedidos</small></div>`).join('') + '</div>' : '') +
    '<h3>Zonas com preço dinâmico</h3>' +
    (hot.length ? hot.map(z => `<div class="opp-row static"><span class="opp-ico pink">${icon('flame')}</span><span class="opp-text"><b>Dinâmico ${z.label}</b><small>${z.demand} pedido(s) • ${z.supply} motorista(s) online nesta zona</small></span></div>`).join('')
      : '<p class="mut">Sem preço dinâmico agora. Quando uma zona esquentar, ela aparece aqui e no mapa.</p>') +
    `<button type="button" class="btn big drv-online-pill discover-cta" onclick="showDrvTab('offers')">${driver && driver.online ? 'Voltar ao mapa' : 'Ficar online'}</button>` +
    (f.basis ? '<p class="mut">Previsão por ' + escHtml(f.basis) + '.</p>' : '');
}

const STATUS_LABEL = { requesting:'Procurando motorista', searching:'Procurando motorista', offers:'Aguardando resposta', scheduled:'Agendada', accepted:'Motorista a caminho', arrived:'Motorista chegou', in_progress:'Em viagem', completed:'Concluída', cancelled:'Cancelada', pending:'Pendente', approved:'Aprovado', rejected:'Rejeitado', blocked:'Bloqueado' };
const PAYMENT_LABEL = { pix:'Pix', cash:'Dinheiro', dinheiro:'Dinheiro', card:'Cartão', cartao:'Cartão', wallet:'Saldo Via' };
const VEHICLE_LABEL = { carro:'Carro', moto:'Moto' };
const statusLabel = st => STATUS_LABEL[st] || st || '—';
const paymentLabel = p => PAYMENT_LABEL[p] || p || '—';
const vehicleLabel = v => VEHICLE_LABEL[v] || v || 'Carro';
function statusPill(status) {
  const cls = ['completed','approved'].includes(status) ? 'ok' : ['cancelled','rejected','blocked'].includes(status) ? 'bad' : ['in_progress','accepted','arrived'].includes(status) ? 'live' : 'pend';
  return '<span class="pill ' + cls + '">' + (STATUS_LABEL[status] || status) + '</span>';
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 3500); }
// Toque de chamada próprio do Via (v18): WebAudio gerado, sem arquivo.
// Toca SEGUIDO em loop enquanto a oferta estiver na tela; para só ao
// aceitar, recusar, expirar ou cancelar. Vibração repetida junto.
let __ringCtx = null, __ringTimer = null, __ringVibTimer = null, __ringNodes = [], __ringOfferId = null;
window.__viaRingtoneLog = window.__viaRingtoneLog || [];
function ringLog(action, offerId) { window.__viaRingtoneLog.push({ action, offerId: offerId ?? __ringOfferId, at: Date.now() }); }
function unlockOfferAudio() {
  try {
    if (!__ringCtx) __ringCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (__ringCtx.state === 'suspended') __ringCtx.resume();
    const o = __ringCtx.createOscillator(), g = __ringCtx.createGain();
    g.gain.value = 0.0001; o.connect(g); g.connect(__ringCtx.destination);
    o.start(); o.stop(__ringCtx.currentTime + 0.03);
    ringLog('unlock', null);
  } catch {}
}
function ringCycle() {
  if (!__ringCtx) return;
  const vol = Math.max(0, Math.min(100, driverSettings.ringVolume ?? 80)) / 100 * 0.5;
  // Melodia de chamada Via: mi-sol-mi-dó agudo, pausa curta, repete.
  const notes = [[1318.5, 0], [1568, 0.22], [1318.5, 0.44], [2093, 0.66]];
  notes.forEach(([freq, delay]) => {
    const o = __ringCtx.createOscillator(), g = __ringCtx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    const t = __ringCtx.currentTime + delay;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), t + 0.03);
    g.gain.setValueAtTime(Math.max(vol, 0.0002), t + 0.16);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.21);
    o.connect(g); g.connect(__ringCtx.destination);
    o.start(t); o.stop(t + 0.23);
    __ringNodes.push(o);
  });
  __ringNodes = __ringNodes.slice(-16);
}
function startOfferRingtone(offerId) {
  if (driverSettings.ringtone === false || driverSettings.sound === false) {
    if (navigator.vibrate && driverSettings.vibration !== false && __ringOfferId !== offerId) {
      __ringOfferId = offerId; navigator.vibrate([400, 200, 400]); ringLog('start-vibration-only', offerId);
    }
    return;
  }
  if (__ringTimer && __ringOfferId === offerId) return; // já tocando p/ esta oferta
  stopOfferRingtone('troca-de-oferta');
  unlockOfferAudio();
  __ringOfferId = offerId;
  ringCycle();
  __ringTimer = setInterval(ringCycle, 1600); // loop seguido com pausa curta
  if (navigator.vibrate && driverSettings.vibration !== false) {
    navigator.vibrate([400, 200, 400]);
    __ringVibTimer = setInterval(() => navigator.vibrate([400, 200, 400]), 1600);
  }
  ringLog('start', offerId);
}
function stopOfferRingtone(reason) {
  if (!__ringTimer && !__ringVibTimer && __ringOfferId == null) return;
  if (__ringTimer) clearInterval(__ringTimer);
  if (__ringVibTimer) clearInterval(__ringVibTimer);
  __ringTimer = null; __ringVibTimer = null;
  __ringNodes.forEach(o => { try { o.stop(); } catch {} });
  __ringNodes = [];
  if (navigator.vibrate) navigator.vibrate(0);
  ringLog('stop:' + (reason || 'manual'), __ringOfferId);
  __ringOfferId = null;
}
function playOfferSound(offerId) { startOfferRingtone(offerId ?? 'sse'); }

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
// Camadas próprias do Via (rota etc.) — recriadas a cada troca de estilo.
// v6: DUAS linhas, como Uber/99 — tracejada verde = trecho até o embarque
// (ou prévia da oferta), sólida = rota da viagem embarque -> destino.
// O estado fica em routeState e é REAPLICADO no style.load: trocar para o
// estilo escuro do motorista não apaga mais a linha.
let routeState = { leg: null, legKind: null, trip: null };
let rideMarkers = { pickup: null, dest: null };
let leafletRoute = { solid: null, solidCase: null, dashed: null, dashedCase: null };
let lastFitKey = '', lastOfferRouteKey = '';
function routeColors() {
  return mapStyleNow === 'dark'
    ? { solid: '#f8fafc', solidCase: 'rgba(0,0,0,.65)', dashed: '#ffffff', dashedCase: 'rgba(0,0,0,.65)' }
    : { solid: '#000000', solidCase: 'rgba(255,255,255,.92)', dashed: '#111111', dashedCase: 'rgba(255,255,255,.92)' };
}
function ensureMapLayers(m) {
  try {
    addBuildings3D(m, mapStyleNow === 'dark'); // prédios ANTES: a rota fica por cima
    if (!m.getSource('via-heat')) m.addSource('via-heat', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!m.getLayer('via-heat')) m.addLayer({ id: 'via-heat', type: 'circle', source: 'via-heat', paint: { 'circle-radius': ['+', 14, ['*', ['coalesce', ['get', 'weight'], 1], 6]], 'circle-color': '#ec4899', 'circle-opacity': 0.38, 'circle-blur': 0.5 } });
    const c = routeColors();
    if (!m.getSource('via-route')) m.addSource('via-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!m.getLayer('via-route-casing')) m.addLayer({ id: 'via-route-casing', type: 'line', source: 'via-route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.solidCase, 'line-width': 11, 'line-opacity': 0.95 } });
    if (!m.getLayer('via-route')) m.addLayer({ id: 'via-route', type: 'line', source: 'via-route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.solid, 'line-width': 7, 'line-opacity': 1 } });
    if (!m.getSource('via-route-dashed')) m.addSource('via-route-dashed', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!m.getLayer('via-route-dashed-casing')) m.addLayer({ id: 'via-route-dashed-casing', type: 'line', source: 'via-route-dashed', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.dashedCase, 'line-width': 11, 'line-opacity': 0.95, 'line-dasharray': [1.8, 0.55] } });
    if (!m.getLayer('via-route-dashed')) m.addLayer({ id: 'via-route-dashed', type: 'line', source: 'via-route-dashed', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.dashed, 'line-width': 7, 'line-opacity': 1, 'line-dasharray': [1.8, 0.55] } });
    // Cores por tema + rota sempre no topo (acima dos prédios 3D).
    try {
      m.setPaintProperty('via-route', 'line-color', c.solid);
      m.setPaintProperty('via-route-casing', 'line-color', c.solidCase);
      m.setPaintProperty('via-route-dashed', 'line-color', c.dashed);
      m.setPaintProperty('via-route-dashed-casing', 'line-color', c.dashedCase);
      ['via-route-casing', 'via-route', 'via-route-dashed-casing', 'via-route-dashed'].forEach(id => { if (m.getLayer(id)) m.moveLayer(id); });
    } catch {}
    try { if (m.setFog) m.setFog({ range: [0.5, 10], color: mapStyleNow === 'dark' ? '#232b36' : '#dbe7f3', 'horizon-blend': 0.1, 'high-color': '#8fb8dd', 'space-color': '#232b36', 'star-intensity': 0 }); } catch {}
    applyRouteState(); // reaplica a geometria guardada (style.load / troca de tema)
  } catch {}
}
function geoFeature(geometry) { return geometry ? { type: 'Feature', geometry, properties: {} } : { type: 'FeatureCollection', features: [] }; }
function applyRouteState() {
  if (mapEngine === 'maplibre') {
    if (!map || !map.getSource) return;
    try {
      if (map.getSource('via-route')) map.getSource('via-route').setData(geoFeature(routeState.trip));
      if (map.getSource('via-route-dashed')) map.getSource('via-route-dashed').setData(geoFeature(routeState.leg));
    } catch {}
    return;
  }
  if (mapEngine === 'leaflet' && map && window.L) {
    const c = routeColors();
    const draw = (key, geometry, style) => {
      if (leafletRoute[key]) { map.removeLayer(leafletRoute[key]); leafletRoute[key] = null; }
      if (geometry) leafletRoute[key] = L.geoJSON(geometry, { style }).addTo(map);
    };
    draw('solidCase', routeState.trip, { color: c.solidCase, weight: 11, opacity: .95, lineCap: 'round' });
    draw('solid', routeState.trip, { color: c.solid, weight: 7, opacity: 1, lineCap: 'round' });
    draw('dashedCase', routeState.leg, { color: c.dashedCase, weight: 11, opacity: .95, dashArray: '14 5', lineCap: 'round' });
    draw('dashed', routeState.leg, { color: c.dashed, weight: 7, opacity: 1, dashArray: '14 5', lineCap: 'round' });
    routeLine = leafletRoute.solid;
  }
}
// Compat: setRouteData(geometry) = rota da viagem (sólida);
// setRouteData(geometry, 'pickup') = trecho tracejado até o embarque.
function setRouteData(geometry, kind) {
  if (kind === 'pickup' || kind === 'leg') { routeState.leg = geometry || null; routeState.legKind = kind; }
  else routeState.trip = geometry || null;
  applyRouteState();
}
function setTripRouteData(geometry) { routeState.trip = geometry || null; applyRouteState(); }
function clearRouteData() {
  routeState = { leg: null, legKind: null, trip: null };
  lastFitKey = ''; lastOfferRouteKey = '';
  applyRouteState();
  ['pickup', 'dest'].forEach(k => { if (rideMarkers[k]) { rideMarkers[k].remove(); rideMarkers[k] = null; } });
}
function makeRidePinEl(kind) {
  const el = document.createElement('div');
  el.className = 'ride-pin ' + kind;
  el.innerHTML = kind === 'pickup' ? '<span class="ride-pin-dot"></span>' : '<span class="ride-pin-square"></span>';
  return el;
}
// Marcadores do embarque (ponto verde) e do destino (quadrado escuro), estilo Uber.
function ensureRideMarkers(fromPt, toPt) {
  if (mapEngine === 'maplibre' && map) {
    const put = (key, pt, label) => {
      if (!pt || pt.lat == null) return;
      if (!rideMarkers[key]) rideMarkers[key] = new maplibregl.Marker({ element: makeRidePinEl(key), anchor: 'center' })
        .setLngLat([pt.lng, pt.lat]).setPopup(new maplibregl.Popup({ offset: 16 }).setText(label)).addTo(map);
      else rideMarkers[key].setLngLat([pt.lng, pt.lat]);
    };
    put('pickup', fromPt, 'Embarque');
    put('dest', toPt, 'Destino');
  } else if (mapEngine === 'leaflet' && map && window.L) {
    const put = (key, pt, label, color) => {
      if (!pt || pt.lat == null) return;
      if (rideMarkers[key]) map.removeLayer(rideMarkers[key]);
      rideMarkers[key] = L.circleMarker([pt.lat, pt.lng], { radius: 8, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }).addTo(map).bindPopup(label);
    };
    put('pickup', fromPt, 'Embarque', '#16a34a');
    put('dest', toPt, 'Destino', '#111827');
  }
}
function fitRouteOnce(key, geometries) {
  if (!key || key === lastFitKey) return;
  const coords = [];
  (geometries || []).forEach(g => { if (g && g.coordinates) coords.push(...g.coordinates); });
  if (coords.length < 2) return;
  lastFitKey = key;
  const lngs = coords.map(c => c[0]), lats = coords.map(c => c[1]);
  const bounds = [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
  try {
    if (mapEngine === 'maplibre' && map && map.fitBounds) map.fitBounds(bounds, { padding: { top: 90, bottom: 240, left: 50, right: 50 }, duration: 900, pitch: mapIs3D ? MAP_PITCH_3D : 0, maxZoom: 16 });
    else if (mapEngine === 'leaflet' && map && map.fitBounds) map.fitBounds([[bounds[0][1], bounds[0][0]], [bounds[1][1], bounds[1][0]]], { padding: [50, 50] });
  } catch {}
}
// Desenha as rotas da corrida ao vivo: tracejada até o embarque (motorista a
// caminho) + sólida embarque->destino; em viagem, sólida restante.
function drawLiveRoutes(live) {
  if (!live || !live.ride) return;
  const r = live.ride;
  if (live.tripGeometry) routeState.trip = live.tripGeometry;
  if (live.leg === 'pickup' && live.routeGeometry) { routeState.leg = live.routeGeometry; routeState.legKind = 'pickup'; }
  else if (live.leg === 'destination' && live.routeGeometry) { routeState.trip = live.routeGeometry; routeState.leg = null; routeState.legKind = null; }
  else if (['completed', 'cancelled'].includes(r.status)) { clearRouteData(); return; }
  applyRouteState();
  ensureRideMarkers({ lat: r.fromLat, lng: r.fromLng }, { lat: r.toLat, lng: r.toLng });
  fitRouteOnce('live:' + r.id + ':' + (live.leg || r.status), [routeState.leg, routeState.trip]);
}
// Prévia da oferta no mapa do motorista: tracejada embarque -> destino.
async function drawOfferRoute(offer) {
  if (!offer || offer.fromLat == null || offer.toLat == null) return;
  const key = 'offer:' + offer.id;
  if (key === lastOfferRouteKey) return;
  lastOfferRouteKey = key;
  ensureRideMarkers({ lat: offer.fromLat, lng: offer.fromLng }, { lat: offer.toLat, lng: offer.toLng });
  try {
    const r = await api(`/api/route?fromLat=${offer.fromLat}&fromLng=${offer.fromLng}&toLat=${offer.toLat}&toLng=${offer.toLng}`);
    if (lastOfferRouteKey !== key) return; // oferta mudou no meio do caminho
    routeState.leg = r.geometry || { type: 'LineString', coordinates: [[offer.fromLng, offer.fromLat], [offer.toLng, offer.toLat]] };
    routeState.legKind = 'offer';
    routeState.trip = null;
    applyRouteState();
    fitRouteOnce(key, [routeState.leg]);
  } catch {
    routeState.leg = { type: 'LineString', coordinates: [[offer.fromLng, offer.fromLat], [offer.toLng, offer.toLat]] };
    routeState.legKind = 'offer';
    applyRouteState();
  }
}

// ---- v11: mapa nunca preto — loading visível, resize, fallback de estilo ----
let mapLoadTimer = null, mapFallbackTried = false, mapStyleFallbackTried = false;
function setMapLoading(on, msg) {
  const el = $('map-loading'); if (!el) return;
  el.classList.toggle('hidden', !on);
  if (msg) { const t = el.querySelector('span:last-child'); if (t) t.textContent = msg; }
}
function resizeMapSoon() {
  [60, 300].forEach(ms => setTimeout(() => {
    try { if (map && map.resize) map.resize(); } catch {}
    try { if (map && map.invalidateSize) map.invalidateSize(); } catch {}
    try { if (adminMap && adminMap.resize) adminMap.resize(); } catch {}
  }, ms));
}
window.addEventListener('resize', resizeMapSoon);
window.addEventListener('orientationchange', resizeMapSoon);
// O estilo dark do OpenFreeMap tem ruas quase pretas (#181818 sobre #0c0c0c):
// clareia ruas/rótulos para o motorista enxergar o mapa de verdade.
function brightenDarkMap(m) {
  if (mapStyleNow !== 'dark') return;
  const paint = [
    ['background', 'background-color', '#232b36'],
    ['water', 'fill-color', '#2b3d52'],
    ['building', 'fill-color', '#2e3745'],
    ['highway_minor', 'line-color', '#5a6675'],
    ['highway_path', 'line-color', '#4a5563'],
    ['highway_major_inner', 'line-color', '#7c8a9c'],
    ['highway_major_casing', 'line-color', 'rgba(170,182,198,.9)'],
    ['highway_motorway_inner', 'line-color', '#93a3b5'],
    ['highway_motorway_casing', 'line-color', 'rgba(185,197,212,.95)'],
    ['highway_major_subtle', 'line-color', '#556270'],
    ['highway_motorway_subtle', 'line-color', '#556270'],
    ['highway_name_other', 'text-color', '#d3dce6'],
    ['highway_name_motorway', 'text-color', '#e2eaf3'],
    ['place_other', 'text-color', '#e6edf5'],
    ['place_suburb', 'text-color', '#e6edf5'],
    ['place_village', 'text-color', '#e6edf5'],
    ['place_town', 'text-color', '#f2f6fb'],
    ['place_city', 'text-color', '#f2f6fb'],
    ['place_city_large', 'text-color', '#eef3f9']
  ];
  paint.forEach(([layer, prop, val]) => { try { if (m.getLayer(layer)) m.setPaintProperty(layer, prop, val); } catch {} });
}
function armMapLoadWatchdog() {
  clearTimeout(mapLoadTimer);
  mapLoadTimer = setTimeout(() => {
    if (mapReady) return;
    if (mapEngine === 'maplibre' && mapStyleNow === 'dark' && !mapStyleFallbackTried) {
      // Estilo escuro não renderizou: volta ao claro (ruas visíveis) sem travar.
      mapStyleFallbackTried = true; mapStyleNow = 'light';
      setMapLoading(true, 'Carregando mapa…');
      try { map.setStyle(MAP_STYLE_LIGHT); } catch {}
      armMapLoadWatchdog();
      return;
    }
    if (!mapFallbackTried) { mapFallbackTried = true; setMapLoading(true, 'Carregando mapa…'); initLeafletFallback(); }
  }, 8000);
}
function onMapStyleReady() {
  mapReady = true;
  clearTimeout(mapLoadTimer);
  setMapLoading(false);
  brightenDarkMap(map);
  ensureMapLayers(map);
  resizeMapSoon();
}
function initMap() {
  setMapLoading(true, 'Carregando mapa…');
  if (!window.maplibregl) { initLeafletFallback(); return; } // CDN indisponível: volta ao 2D.
  mapEngine = 'maplibre';
  // Estilo certo desde o primeiro frame (motorista = escuro): sem troca de
  // estilo durante o load, que deixava o canvas preto no celular.
  const seg = location.pathname.split('/').filter(Boolean)[0];
  mapStyleNow = seg === 'motorista' ? 'dark' : 'light';
  try {
    map = new maplibregl.Map({
      container: 'map', style: mapStyleNow === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT,
      center: BOITUVA_LNGLAT, zoom: 14.5,
      pitch: MAP_PITCH_3D, bearing: 0, maxPitch: 75,
      attributionControl: { compact: true }, dragRotate: true, touchPitch: true
    });
  } catch (e) { initLeafletFallback(); return; } // WebGL indisponível: mapa 2D visível.
  // v15: sem zoom +/- embutido — sobrepunha os botões próprios (print).
  map.on('load', onMapStyleReady);
  map.on('style.load', onMapStyleReady);
  map.on('error', () => {
    if (mapReady) return;
    if (mapStyleNow === 'dark' && !mapStyleFallbackTried) {
      mapStyleFallbackTried = true; mapStyleNow = 'light';
      try { map.setStyle(MAP_STYLE_LIGHT); } catch {}
    } else if (!mapFallbackTried) { mapFallbackTried = true; initLeafletFallback(); }
  });
  armMapLoadWatchdog();
  map.on('dragstart', () => { if (followCar && rideId) { followCar = false; updateFollowBtn(); } });
  map.on('click', e => {
    // v17: motorista/admin não marcam ponto tocando no mapa — sem linha
    // tracejada fora de oferta/corrida ativa. Só passageiro marca origem/destino.
    if (appMode !== 'passenger') return;
    const { lat, lng } = e.lngLat;
    if (!from) setFrom(lat, lng, 'Ponto no mapa');
    else setTo(lat, lng, 'Ponto no mapa');
  });
}
function setFrom(lat, lng, label) {
  from = { lat, lng, label };
  $('from-label').textContent = label;
  if ($('from-input') && document.activeElement !== $('from-input')) $('from-input').value = label;
  if (fromMarker) fromMarker.remove();
  fromMarker = new maplibregl.Marker({ element: makeRidePinEl('pickup'), anchor: 'center', draggable: true })
    .setLngLat([lng, lat]).setPopup(new maplibregl.Popup({ offset: 18 }).setText('Origem: ' + label)).addTo(map);
  fromMarker.on('dragend', async () => {
    const ll = fromMarker.getLngLat();
    try { const r = await api(`/api/reverse?lat=${ll.lat}&lng=${ll.lng}`); setFrom(ll.lat, ll.lng, r.label); }
    catch { setFrom(ll.lat, ll.lng, 'Ponto de embarque ajustado'); }
  });
  if (gpsMarker) gpsMarker.remove();
  gpsMarker = new maplibregl.Marker({ element: makePinEl('gps-dot', ''), anchor: 'center' }).setLngLat([lng, lat]).addTo(map);
  if (map.easeTo) map.easeTo({ center: [lng, lat], zoom: 15, pitch: mapIs3D ? MAP_PITCH_3D : 0, duration: 800 });
  drawRoute(); loadNearbyDrivers();
}
function setTo(lat, lng, label) {
  to = { lat, lng, label };
  if ($('dest-input') && document.activeElement !== $('dest-input')) $('dest-input').value = label;
  if (toMarker) toMarker.remove();
  toMarker = new maplibregl.Marker({ element: makeRidePinEl('dest'), anchor: 'center' })
    .setLngLat([lng, lat]).setPopup(new maplibregl.Popup({ offset: 18 }).setText('Destino: ' + label)).addTo(map);
  drawRoute();
}
async function drawRoute() {
  if (!from || !to) return;
  try {
    const r = await api('/api/quote', 'POST', { fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng, stops });
    quoteInfo = r; routeInfo = r; selectedAlternative = (r.routeAlternatives || [])[0] || null; renderRouteAlternatives(r); renderSurgeHint(r); loadPickupSuggestions();
    if (r.geometry) {
      routeState.leg = null; routeState.legKind = null;
      setTripRouteData(r.geometry);
      ensureRideMarkers(from, to);
      const coords = r.geometry.coordinates;
      const lngs = coords.map(c => c[0]), lats = coords.map(c => c[1]);
      const b = bearingBetween(coords[0][1], coords[0][0], coords[coords.length - 1][1], coords[coords.length - 1][0]);
      if (map.fitBounds) map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: { top: 90, bottom: Math.round(window.innerHeight * 0.32), left: 50, right: 50 }, duration: 900, pitch: mapIs3D ? MAP_PITCH_3D : 0, bearing: mapIs3D ? b : 0 });
    }
  } catch {}
}
// Liga/desliga o 3D e aponta o mapa para o norte — botões no canto do mapa.
function toggleMap3D() {
  mapIs3D = !mapIs3D;
  const btn = $('map-3d-btn'); if (btn) { btn.innerHTML = icon('map') + '<span>' + (mapIs3D ? '3D' : '2D') + '</span>'; btn.setAttribute('aria-pressed', String(mapIs3D)); }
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
  if (!map || !map.setStyle || mapStyleNow === want) { resizeMapSoon(); return; }
  mapStyleNow = want;
  mapReady = false;
  setMapLoading(true, 'Carregando mapa…');
  map.setStyle(want === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT);
  armMapLoadWatchdog();
  resizeMapSoon();
}
// Fallback 2D (Leaflet) — só se o CDN do MapLibre não carregar. O mapa nunca fica em branco.
let leafletInitStarted = false;
function initLeafletFallback() {
  if (leafletInitStarted) return;
  leafletInitStarted = true;
  mapEngine = 'leaflet';
  setMapLoading(true, 'Carregando mapa…');
  const css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  document.head.appendChild(css);
  const s = document.createElement('script');
  s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  s.onload = () => {
    map = L.map('map').setView(BOITUVA, 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    map.on('click', e => {
      if (appMode !== 'passenger') return; // v17: idem MapLibre
      if (!from) setFrom(e.latlng.lat, e.latlng.lng, 'Ponto no mapa');
      else setTo(e.latlng.lat, e.latlng.lng, 'Ponto no mapa');
    });
    mapReady = true;
    setMapLoading(false);
    resizeMapSoon();
    applyRouteState();
    const btn = $('map-3d-btn'); if (btn) btn.style.display = 'none';
    toast('Mapa 3D indisponível no momento — usando mapa 2D.');
  };
  s.onerror = () => { setMapLoading(false); $('map').innerHTML = '<p class="mut" style="padding:16px">Não foi possível carregar o mapa. Verifique a conexão e recarregue.</p>'; };
  document.head.appendChild(s);
  // Versões Leaflet das funções do mapa (substituem as do MapLibre).
  setFrom = function (lat, lng, label) {
    from = { lat, lng, label };
    $('from-label').textContent = label;
    if ($('from-input') && document.activeElement !== $('from-input')) $('from-input').value = label;
    if (fromMarker) map.removeLayer(fromMarker);
    fromMarker = L.marker([lat, lng], { draggable: true }).addTo(map).bindPopup('Origem: ' + label).openPopup();
    fromMarker.on('dragend', async () => { const ll = fromMarker.getLatLng();
      try { const r = await api(`/api/reverse?lat=${ll.lat}&lng=${ll.lng}`); setFrom(ll.lat, ll.lng, r.label); }
      catch { setFrom(ll.lat, ll.lng, 'Ponto de embarque ajustado'); } });
    map.setView([lat, lng], 15); drawRoute(); loadNearbyDrivers();
  };
  setTo = function (lat, lng, label) {
    to = { lat, lng, label };
    if ($('dest-input') && document.activeElement !== $('dest-input')) $('dest-input').value = label;
    if (toMarker) map.removeLayer(toMarker);
    toMarker = L.marker([lat, lng]).addTo(map).bindPopup('Destino: ' + label).openPopup();
    drawRoute();
  };
  drawRoute = async function () {
    if (!from || !to) return;
    try {
      const r = await api(`/api/quote`, 'POST', { fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng, stops });
      quoteInfo = r; routeInfo = r; selectedAlternative = (r.routeAlternatives || [])[0] || null; renderRouteAlternatives(r); renderSurgeHint(r); loadPickupSuggestions();
      routeState.leg = null; routeState.legKind = null;
      setTripRouteData(r.geometry);
      ensureRideMarkers(from, to);
      fitRouteOnce('quote:' + from.lat + ',' + to.lat, [r.geometry]);
    } catch {}
  };
  clearDest = function () { to = null; if (toMarker) map.removeLayer(toMarker); $('dest-input').value = ''; $('category-picker').classList.add('hidden'); clearRouteData(); };
}
function useGPS() { return requestGpsOrigin(true); }
// v15: GPS como promessa — Ver preços espera a origem em vez de morrer.
function requestGpsOrigin(announce) {
  return new Promise(resolve => {
    if (!navigator.geolocation) { if (announce) toast('GPS não disponível neste aparelho.'); return resolve(false); }
    navigator.geolocation.getCurrentPosition(async pos => {
      const { latitude: lat, longitude: lng } = pos.coords;
      try { const r = await api(`/api/reverse?lat=${lat}&lng=${lng}`); setFrom(lat, lng, r.label); }
      catch { setFrom(lat, lng, 'Minha localização'); }
      if (announce) toast('Origem definida pela sua localização.');
      resolve(true);
    }, () => { if (announce) toast('Permita o GPS ou digite o endereço de origem.'); resolve(false); },
    { timeout: 8000, maximumAge: 60000 });
  });
}
let __gpsAutoTried = false;
function autoFillOriginFromGps() {
  if (from || __gpsAutoTried || appMode !== 'passenger') return;
  __gpsAutoTried = true;
  requestGpsOrigin(false);
}
function clearDest() { to = null; addrFeedback(''); if ($('dest-suggest')) $('dest-suggest').innerHTML = ''; __paxStage = 'search'; updateV14Chrome(); if ($('show-cats-btn')) $('show-cats-btn').classList.remove('hidden'); if (toMarker) toMarker.remove(); $('dest-input').value = ''; $('category-picker').classList.add('hidden'); clearRouteData(); }

// ---- v15: fluxo de endereço estilo Uber (origem + destino) ----
// Causa raiz do "digito um endereço e não vai": a busca dependia só do
// Nominatim (bloqueado no servidor), o erro era engolido em silêncio,
// tocar na sugestão não avançava e sem origem o "Ver preços" morria.
// Agora: sugestões ao vivo nos dois campos, Enter pega a primeira,
// tocar avança, e todo estado tem aviso visível na tela.
function addrFeedback(msg) {
  const el = $('addr-feedback'); if (!el) return;
  el.textContent = msg || '';
  el.classList.toggle('hidden', !msg);
}
async function searchAddresses(q) {
  const list = await api('/api/geocode?q=' + encodeURIComponent(q));
  return Array.isArray(list) ? list : [];
}
function renderSuggestions(box, list, onPick) {
  box.innerHTML = '';
  list.forEach(sug => {
    const d = document.createElement('button');
    d.type = 'button'; d.className = 'sug';
    const name = sug.name || String(sug.label || '').split(',')[0];
    const addr = sug.address || sug.label || '';
    d.innerHTML = icon('pin') + '<span class="sug-text"><b>' + escHtml(name) + '</b><small>' + escHtml(addr) + '</small></span>';
    d.onclick = () => onPick(sug);
    box.appendChild(d);
  });
}
async function pickDestination(sug) {
  $('dest-suggest').innerHTML = '';
  addrFeedback('');
  setTo(sug.lat, sug.lng, sug.label);
  $('dest-input').value = sug.name || sug.label;
  if (!from) await ensureOrigin();
  if (from && to) showCategories();
  else addrFeedback('Destino definido. Agora confirme de onde você sai (GPS ou digite a origem).');
}
async function pickOrigin(sug) {
  $('from-suggest').innerHTML = '';
  addrFeedback('');
  setFrom(sug.lat, sug.lng, sug.label);
  $('from-input').value = sug.name || sug.label;
  if (to) showCategories();
  else { $('dest-input').focus({ preventScroll: true }); addrFeedback('Origem definida. Para onde você vai?'); }
}
// Origem vazia nunca é beco sem saída: GPS -> centro da área com rótulo claro.
async function ensureOrigin() {
  if (from) return true;
  addrFeedback('Buscando sua localização…');
  if (await requestGpsOrigin(false)) { addrFeedback(''); return true; }
  const c = map && map.getCenter ? map.getCenter() : null;
  const lat = c ? c.lat : BOITUVA[0], lng = c ? c.lng : BOITUVA[1];
  setFrom(lat, lng, 'Centro de Boituva (ajuste a origem se precisar)');
  addrFeedback('Usei o Centro de Boituva como origem — toque em GPS ou digite para ajustar.');
  return true;
}
function wireAddressField(inputId, boxId, onPick, emptyMsg) {
  const input = $(inputId), box = $(boxId);
  if (!input || !box) return;
  let timer = null, lastList = [], seq = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (inputId === 'dest-input') to = null;
    if (inputId === 'from-input') from = null;
    if (q.length < 3) { box.innerHTML = ''; lastList = []; addrFeedback(''); return; }
    addrFeedback('Buscando endereço…');
    const mySeq = ++seq;
    timer = setTimeout(async () => {
      try {
        const list = await searchAddresses(q);
        if (mySeq !== seq) return; // resposta velha não sobrescreve a nova
        lastList = list;
        renderSuggestions(box, list, onPick);
        addrFeedback(list.length ? '' : emptyMsg);
      } catch {
        if (mySeq !== seq) return;
        box.innerHTML = ''; lastList = [];
        addrFeedback('Não consegui buscar agora. Confira a conexão ou toque no mapa.');
      }
    }, 300);
  });
  input.addEventListener('keydown', async e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = input.value.trim();
    if (lastList.length) return onPick(lastList[0]);
    if (q.length < 3) return addrFeedback('Digite pelo menos o nome da rua ou do lugar.');
    addrFeedback('Buscando endereço…');
    try {
      const list = await searchAddresses(q);
      if (list.length) onPick(list[0]);
      else addrFeedback(emptyMsg);
    } catch { addrFeedback('Não consegui buscar agora. Confira a conexão ou toque no mapa.'); }
  });
}
wireAddressField('dest-input', 'dest-suggest', pickDestination,
  'Não achei esse endereço em Boituva. Tente o nome da rua ou toque no mapa.');
wireAddressField('from-input', 'from-suggest', pickOrigin,
  'Não achei essa origem em Boituva. Use o GPS ou toque no mapa.');

// ---- troca de papel: v5 usa entry screen + setAppMode/showEntry (seção v5 no fim). ----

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
  if (!passenger) {
    if ($('pax-who')) $('pax-who').textContent = '— não logado';
    if ($('pax-auth-who')) $('pax-auth-who').textContent = '— não logado';
    if (appMode === 'passenger') syncAppShell();
    return;
  }
  $('pax-who').textContent = passenger.name + ' • ' + passenger.phone;
  if ($('pax-auth-who')) $('pax-auth-who').textContent = 'Logado como ' + passenger.name;
  $('pax-refcode').textContent = passenger.referralCode || '—';
  if ($('wallet-refcode')) $('wallet-refcode').textContent = passenger.referralCode || '—';
  if ($('pax-avatar')) $('pax-avatar').textContent = (passenger.name || '?').slice(0, 1).toUpperCase();
  if (Array.isArray(passenger.trustedContacts)) { trustedContacts = passenger.trustedContacts; renderTrustedContacts(); }
  loadFavorites(); loadPaxHistory(); loadPaxNotif(); loadPaxSupport(); loadWallet(); loadRecents(); autoFillOriginFromGps();
  if (appMode === 'passenger') syncAppShell();
}
async function loadFavorites() {
  if (!passenger) return;
  try {
    const favs = await api(`/api/passengers/${passenger.id}/favorites`);
    const favHtml = favs.map(f => `<span class="pill" style="cursor:pointer" onclick="useFavorite(${f.lat},${f.lng},'${f.address.replace(/'/g, '')}')">${f.label}: ${f.address}</span>`).join(' ') || '<p class="mut">Nenhum favorito ainda.</p>';
    $('fav-list').innerHTML = favHtml;
    if ($('fav-list-account')) $('fav-list-account').innerHTML = favHtml;
  } catch {}
}
function useFavorite(lat, lng, address) { setTo(lat, lng, address); $('dest-input').value = address; if (from) showCategories(); else { openPaxSearch(); toast('Destino: ' + address + ' — confirme a origem.'); } }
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
    const scheduled = rides.filter(r => r.status === 'scheduled' || (r.scheduledFor && ['requesting', 'searching'].includes(r.status)));
    if ($('pax-scheduled')) $('pax-scheduled').innerHTML = scheduled.map(r => `<div class="card">Corrida #${r.id} — ${r.scheduledFor ? new Date(r.scheduledFor).toLocaleString('pt-BR') : statusLabel(r.status)} • ${BRL(r.fareCents)}<br>${escHtml(r.fromLabel)} → ${escHtml(r.toLabel)}</div>`).join('') || '<p class="mut">Nenhuma corrida agendada.</p>';
    $('pax-history').innerHTML = rides.map(r => `<div class="card"><div class="row between"><b>Corrida #${r.id}</b>${statusPill(r.status)}</div> ${BRL(r.fareCents)} • ${r.distanceKm.toFixed(1)} km • ${r.durationMin} min • ${paymentLabel(r.payment)}<br>${escHtml(r.fromLabel)} → ${escHtml(r.toLabel)}<br><button class="btn" onclick="showReceipt(${r.id})">Recibo</button>${r.status === 'completed' ? ` <button class="btn" onclick="prefillLostItem(${r.id})">Item perdido</button>` : ''}</div>`).join('') || '<p class="mut">Nenhuma corrida ainda.</p>';
  } catch {}
}
async function showReceipt(id) {
  try {
    const rc = await api(`/api/rides/${id}/receipt`);
    const r = rc.ride;
    toast('Comprovante #' + id);
    $('pax-history').innerHTML = `<div class="card"><b>Comprovante — Corrida #${r.id}</b><br>Categoria: ${rc.category ? rc.category.name : ''}<br>${escHtml(r.fromLabel)} → ${escHtml(r.toLabel)}<br>Distância: ${r.distanceKm.toFixed(1)} km • Duração: ${r.durationMin} min<br>Tarifa: ${BRL(r.suggestedFareCents)}<br>Desconto (cupom): −${BRL(rc.discountCents)}<br>Comissão do app: ${BRL(rc.commissionCents)}<br><b>Total: ${BRL(r.fareCents)}</b> • Pagamento: ${paymentLabel(r.payment)}<br>Status: ${statusLabel(r.status)}<br><button class="btn" onclick="window.print()">Imprimir</button> <button class="btn" onclick="loadPaxHistory()">Voltar</button></div>` + $('pax-history').innerHTML;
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
    const link = location.origin + '/acompanhar/' + data.ride.shareCode;
    $('share-out').innerHTML = `Link: <a href="${link}" target="_blank">${link}</a> — ${statusLabel(data.ride.status)} • ${BRL(data.ride.fareCents)}`;
    if (navigator.clipboard) navigator.clipboard.writeText('Acompanhe minha viagem Via: ' + link).catch(() => {});
    toast('Link de compartilhamento copiado!');
  } catch (e) { toast(e.message); }
}
async function shareRideWhatsApp() {
  if (!rideId) return toast('Nenhuma corrida ativa para compartilhar.');
  try {
    const data = await api(`/api/rides/${rideId}`);
    const link = location.origin + '/acompanhar/' + data.ride.shareCode;
    const etaTxt = lastLive && lastLive.etaMin != null ? ' Chega em ~' + lastLive.etaMin + ' min.' : '';
    const text = 'Estou numa viagem Via (Boituva). Acompanhe ao vivo: ' + link + etaTxt;
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
  } catch (e) { toast(e.message); }
}
function renderStops() {
  $('stop-list').innerHTML = stops.map((st, i) => `<span class="pill pend">Parada ${i + 1}: ${escHtml(st.label)} <a href="#" onclick="removeStop(${i});return false" aria-label="Remover parada">×</a></span>`).join(' ');
}
function removeStop(i) { stops.splice(i, 1); renderStops(); drawRoute(); }
async function addStopFromInput() {
  if (stops.length >= 2) return toast('Máximo de 2 paradas.');
  const q = $('stop-input').value.trim(); if (q.length < 3) return toast('Digite o endereço da parada.');
  try {
    const list = await api('/api/geocode?q=' + encodeURIComponent(q));
    if (!list.length) return toast('Endereço da parada não encontrado.');
    stops.push({ lat: list[0].lat, lng: list[0].lng, label: list[0].label.split(',').slice(0, 2).join(',') });
    $('stop-input').value = ''; $('stop-suggest').innerHTML = ''; renderStops(); drawRoute();
    toast('Parada adicionada — preço recalculado com a parada.');
  } catch (e) { toast(e.message); }
}
async function scheduleRide() {
  if (!passenger) return toast('Cadastre-se / entre primeiro.');
  const when = $('sched-datetime').value;
  if (!when || !from || !to) return toast('Defina origem, destino e data/hora futura.');
  try {
    const { ride } = await api('/api/rides/schedule', 'POST', { passengerId: passenger.id, categoryId: 1, fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng, fromLabel: from.label, toLabel: to.label, payment: $('pay-method').value, scheduledFor: new Date(when).toISOString(), thirdPartyName: $('third-name').value.trim(), thirdPartyPhone: $('third-phone').value.trim(), stops, assistanceFlag: $('assistance-flag') ? $('assistance-flag').value : '', entranceNote: $('entrance-note') ? $('entrance-note').value.trim() : '' });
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
      if (driver && d.id === driver.id) return; // v15: nunca desenhar o próprio carro ao lado do puck
      if (mapEngine === 'maplibre' && map) {
        nearbyMarkers.push(new maplibregl.Marker({ element: makeCarEl(d.heading || 0, 40), anchor: 'center', rotationAlignment: 'map' }).setLngLat([d.lng, d.lat]).setPopup(new maplibregl.Popup({ offset: 12 }).setText(d.name + ' • ' + d.carModel)).addTo(map));
      } else if (mapEngine === 'leaflet' && map) {
        nearbyMarkers.push(L.marker([d.lat, d.lng], { icon: makeCarIcon(d.heading || 0, 40) }).addTo(map).bindPopup(d.name + ' • ' + d.carModel));
      }
    });
  } catch {}
}
function focusWhere() { openPaxSearch(); }
function focusSchedule() {
  const i = $('sched-datetime'); if (!i) return;
  i.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => { i.focus({ preventScroll: true }); if (i.showPicker) try { i.showPicker(); } catch {} }, 350);
}
let selectedCat = null;
function selectCategory(id, name) {
  selectedCat = { id, name };
  document.querySelectorAll('.cat-row').forEach(r => r.classList.toggle('selected', +r.dataset.cat === id));
  const b = $('confirm-ride-btn');
  if (b) b.textContent = 'Escolher Via ' + name;
}
async function showCategories() {
  // v17: nova busca nunca herda cartão/alerta da corrida anterior.
  clearLiveOverlay();
  if ($('pax-status')) $('pax-status').innerHTML = '';
  if ($('pax-code')) $('pax-code').classList.add('hidden');
  // v15: Ver preços nunca morre — resolve destino digitado e origem vazia.
  if (!to) {
    const q = $('dest-input') ? $('dest-input').value.trim() : '';
    if (q.length >= 3) {
      addrFeedback('Buscando endereço…');
      try {
        const list = await searchAddresses(q);
        if (list.length) { setTo(list[0].lat, list[0].lng, list[0].label); $('dest-input').value = list[0].name || list[0].label; addrFeedback(''); }
        else { addrFeedback('Não achei esse endereço em Boituva. Toque numa sugestão ou no mapa.'); toast('Não achei esse endereço — veja as sugestões.'); return; }
      } catch { addrFeedback('Não consegui buscar agora. Confira a conexão e tente de novo.'); return; }
    } else {
      addrFeedback('Para onde você vai? Digite o endereço ou toque no mapa.');
      if ($('dest-input')) $('dest-input').focus({ preventScroll: true });
      return;
    }
  }
  if (!from) await ensureOrigin();
  if (!from || !to) { addrFeedback('Confirme origem e destino para ver os preços.'); return; }
  await drawRoute();
  if (!overview) await refreshOverview();
  const q = quoteInfo || { distanceKm: routeInfo.distanceKm, durationMin: routeInfo.durationMin, surge: { multiplier: 100, active: false }, categories: null };
  const km = q.distanceKm;
  const surgeNote = q.surge && q.surge.active
    ? `<div class="surge-note-line">${icon('trend')}<span>Preços maiores do que o normal</span><span class="surge-mult">${(q.surge.multiplier / 100).toFixed(2).replace('.', ',')}x</span>${icon('info')}</div>` : '';
  const cats = q.categories || overview.categories.filter(c => c.active).map(c => ({ ...c, fareCents: Math.round((overview.settings.baseCents + overview.settings.perKmCents * km) * c.multiplier / 100) }));
  const st = (overview && overview.settings) || {};
  const baseCents = st.baseCents ?? 500, perKmCents = st.perKmCents ?? 200, minFareCents = st.minFareCents || 0;
  const couponCode = ($('coupon-input') ? $('coupon-input').value.trim().toUpperCase() : '');
  const coupon = couponCode && overview && overview.coupons ? overview.coupons.find(x => x.active && x.code.toUpperCase() === couponCode) : null;
  $('category-list').innerHTML = surgeNote + cats.map(c => {
    const ico = icon('moto', 'cat-svg');
    const mult = (c.multiplier || 100) / 100;
    const basePart = Math.round(baseCents * mult);
    const kmPart = Math.round(perKmCents * km * mult);
    const surgePart = Math.max(0, c.fareCents - basePart - kmPart);
    const minAdj = minFareCents && c.fareCents === minFareCents && basePart + kmPart + surgePart < minFareCents
      ? minFareCents - (basePart + kmPart + surgePart) : 0;
    const discount = coupon ? (coupon.kind === 'percent' ? Math.round(c.fareCents * coupon.value / 100) : Math.min(coupon.value, c.fareCents)) : 0;
    const total = Math.max(0, c.fareCents - discount);
    const breakdown = `<div class="price-breakdown">
      <div class="pb-row"><span>Tarifa base${mult !== 1 ? ' (' + c.name + ' ' + mult.toFixed(2).replace('.', ',') + 'x)' : ''}</span><span>${BRL(basePart)}</span></div>
      <div class="pb-row"><span>Distância ${km.toFixed(1).replace('.', ',')} km</span><span>${BRL(kmPart)}</span></div>
      ${surgePart ? `<div class="pb-row"><span>Preço dinâmico</span><span>+${BRL(surgePart)}</span></div>` : ''}
      ${minAdj ? `<div class="pb-row"><span>Tarifa mínima</span><span>+${BRL(minAdj)}</span></div>` : ''}
      ${couponCode ? `<div class="pb-row"><span>Cupom ${couponCode}${coupon ? '' : ' (confere ao pedir)'}</span><span>${discount ? '−' + BRL(discount) : '—'}</span></div>` : ''}
      <div class="pb-row total"><span>Total</span><span>${BRL(total)}</span></div></div>`;
    const arrival = new Date(Date.now() + q.durationMin * 60000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const seats = c.name === 'Moto' ? '1' : c.name === 'SUV' ? '6' : '4';
    const cheapest = Math.min(...cats.map(x => x.fareCents));
    const badge = c.fareCents === cheapest && cats.length > 1 ? '<span class="cat-badge green">' + icon('star') + ' Excelentes ofertas</span>'
      : c.name === 'Conforto' ? '<span class="cat-badge blue">' + icon('bolt') + ' Mais conforto</span>'
      : c.name === 'SUV' ? '<span class="cat-badge blue">Mais espaço</span>' : '';
    return `<div class="cat-row" data-cat="${c.id}" role="button" tabindex="0" aria-label="Via ${c.name}, ${BRL(total)}" onclick="selectCategory(${c.id}, '${c.name}')">
      <div class="cat-ico">${c.name === 'Moto' ? ico : '<span class="cat-car">' + carSideSvg() + '</span>'}</div>
      <div class="cat-main"><div class="cat-name">Via ${c.name} <span class="cat-seats">${icon('user')}${seats}</span></div>
      <div class="cat-eta">${arrival} · ${q.durationMin} min</div>${badge}
      <div class="cat-desc">${c.description} • ${km.toFixed(1).replace('.', ',')} km${stops.length ? ' • ' + stops.length + ' parada(s)' : ''}</div>${breakdown}</div>
      <div class="cat-side"><div class="cat-price">${BRL(total)}</div></div></div>`;
  }).join('')
    + `<div class="pay-line" role="button" tabindex="0" onclick="openRideOptions()" aria-label="Trocar pagamento ou cupom"><span class="pay-ico">${icon('cash')}</span><span><b>${({ pix: 'Pix', cash: 'Dinheiro', card: 'Cartão', wallet: 'Saldo Via' })[$('pay-method').value] || 'Pix'}</b></span><span class="pay-chev" aria-hidden="true">›</span></div>
       <div class="choose-actions"><button id="confirm-ride-btn" class="btn black big confirm-ride" onclick="requestRide(selectedCat ? selectedCat.id : ${cats[0] ? cats[0].id : 1})">Escolher Via ${cats[0] ? cats[0].name : ''}</button><button type="button" class="choose-cal-btn" onclick="openPaxSchedule()" aria-label="Agendar para depois">${icon('calendar')}</button></div>`;
  if (cats[0]) selectCategory(cats[0].id, cats[0].name);
  __paxStage = 'choose';
  if (to && to.label) {
    const parts = String(to.label).split(',');
    if ($('pax-dest-name')) $('pax-dest-name').textContent = parts[0].trim();
    if ($('pax-dest-addr')) $('pax-dest-addr').textContent = parts.slice(1).join(',').trim() || to.label;
  }
  updateV14Chrome(); loadNearbyDrivers();
  $('category-picker').classList.remove('hidden');
  if ($('show-cats-btn')) $('show-cats-btn').classList.add('hidden');
  window.scrollTo(0, 0);
}
async function requestRide(categoryId) {
  if (!passenger) return toast('Entre na sua conta para pedir a corrida.');
  try {
    const { ride, dispatched, discountCents } = await api('/api/rides/request', 'POST', {
      passengerId: passenger.id, categoryId, fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng,
      fromLabel: from.label, toLabel: to.label, payment: $('pay-method').value,
      couponCode: $('coupon-input').value.trim(), quoteToken: quoteInfo && quoteInfo.quoteToken, thirdPartyName: $('third-name').value.trim(), thirdPartyPhone: $('third-phone').value.trim(), stops, assistanceFlag: $('assistance-flag') ? $('assistance-flag').value : '', entranceNote: $('entrance-note') ? $('entrance-note').value.trim() : '', routeAlternative: selectedAlternative ? { id:selectedAlternative.id, label:selectedAlternative.label, distanceKm:selectedAlternative.distanceKm, durationMin:selectedAlternative.durationMin, geometry:selectedAlternative.geometry } : null, pickupSuggestion: window.__pickupSuggestion || null, safetyMode: !!($('ride-safety-mode') && $('ride-safety-mode').checked) });
    setRideId(ride.id); followCar = true; updateFollowBtn(); __paxStage = 'live'; updateV14Chrome();
    $('pax-status').innerHTML = `<div class="card">Corrida #${ride.id} pedida — <b>${BRL(ride.fareCents)}</b>${discountCents ? ' (desconto ' + BRL(discountCents) + ')' : ''} • ${ride.distanceKm.toFixed(1)} km<br>
      ${dispatched ? 'Despachada para o motorista mais próximo: <b>' + dispatched.driverName + '</b> (' + dispatched.distanceKm + ' km de você).' : 'Nenhum motorista online no momento — aguardando.'}
      <br><button class="btn red" onclick="cancelRide()">Cancelar</button></div>`;
    toast('Corrida pedida! Aguardando o motorista.');
  } catch (e) { toast(e.message); }
}
// v17: estado terminal não vaza pra próxima busca (print do usuário:
// cartão "Motorista Teste • HB20" + alerta grudados no Escolher viagem).
function clearLiveOverlay() {
  const box = $('pax-live');
  if (box) { box.innerHTML = ''; box.classList.remove('map-overlay', 'pax-overlay', 'expanded', 'collapsed'); }
  document.body.classList.remove('has-live-overlay', 'pax-ride-active');
  hideCarMarker(); hideNavBanner();
}
function clearPassengerRideState() {
  clearLiveOverlay();
  if ($('pax-status')) $('pax-status').innerHTML = '';
  if ($('pax-code')) $('pax-code').classList.add('hidden');
  if ($('pax-chat')) $('pax-chat').classList.add('hidden');
  if ($('category-picker')) $('category-picker').classList.add('hidden');
  if ($('show-cats-btn')) $('show-cats-btn').classList.remove('hidden');
  clearRouteData();
  setRideId(null);
  __paxStage = 'home';
  updateV14Chrome();
  window.scrollTo(0, 0);
}
async function cancelRide() {
  if (!rideId) return;
  const fee = overview && overview.settings ? overview.settings.cancelFeeCents : 500;
  const freeMin = overview && overview.settings ? overview.settings.cancelFreeMin : 2;
  if (!confirm('Cancelar a corrida? Se o motorista já aceitou há mais de ' + freeMin + ' min, pode ser cobrada taxa de ' + BRL(fee || 0) + '.')) return;
  try {
    const r = await api(`/api/rides/${rideId}/cancel`, 'POST', { by: 'passageiro' });
    $('pax-status').innerHTML = '<p class="mut">Corrida cancelada.' + (r.cancelFeeCents ? ' Taxa cobrada: ' + BRL(r.cancelFeeCents) + '.' : ' Sem taxa.') + '</p>';
    clearPassengerRideState();
  } catch (e) { toast(e.message); }
}
async function acceptOffer(offerId) {
  stopOfferRingtone('aceitou');
  try { await api(`/api/offers/${offerId}/accept`, 'POST', { idempotencyKey: idemKey('accept-' + offerId) }); toast('Oferta aceita!'); } catch (e) { toast(e.message); }
}
function renderPassengerRide(data) {
  const { ride, offers, messages } = data;
  // v15: corrida ativa manda na tela (mapa + cartão), mesmo se o usuário
  // tinha aberto a busca — nada de formulário/clima/favoritos empilhados.
  if (['requesting', 'offers', 'accepted', 'arrived', 'in_progress'].includes(ride.status)) {
    if (__paxStage !== 'live') { __paxStage = 'live'; }
    document.body.classList.add('pax-ride-active');
    updateV14Chrome();
  } else {
    document.body.classList.remove('pax-ride-active');
    if (__paxStage === 'live') { __paxStage = 'home'; updateV14Chrome(); }
  }
  const box = $('pax-status');
  const counters = offers.filter(o => o.kind === 'counteroffer' && o.status === 'pending');
  let html = timelineHtml(ride) + `<div class="card">Corrida #${ride.id} • <b>${BRL(ride.fareCents)}</b> • ${ride.distanceKm.toFixed(1)} km • ${paymentLabel(ride.payment)}${ride.surgeMultiplier > 100 ? ' • dinâmico ' + (ride.surgeMultiplier / 100).toFixed(2).replace('.', ',') + 'x' : ''}</div>`;
  if (counters.length) html += counters.map(o => `<div class="card">Contraproposta de <b>${o.driverName}</b> (${o.carModel} • ${o.plate}): <b>${BRL(o.fareCents)}</b><br><button class="btn green" onclick="acceptOffer(${o.id})">Aceitar ${BRL(o.fareCents)}</button></div>`).join('');
  if (ride.driverId && ['accepted', 'arrived', 'in_progress'].includes(ride.status)) {
    const d = overview.drivers.find(x => x.id === ride.driverId);
    html += `<div class="card">Motorista: <b>${d ? d.name : ''}</b>${d ? passengerVehicleCard(d) : ''}Destino: ${ride.toLabel}</div>`;
    $('pax-code-num').textContent = ride.boardingCode;
    $('pax-code').classList.remove('hidden'); $('pax-chat').classList.remove('hidden');
    renderChat(messages, $('chat-box'), 'passenger');
  }
  if (ride.status === 'completed') {
    const drvDone = overview && overview.drivers ? overview.drivers.find(x => x.id === ride.driverId) : null;
    html += `<div class="card">Viagem concluída! Avalie o motorista:${drvDone ? passengerVehicleCard(drvDone) : ''}<br>
      <div class="rate-tags">${['Pontual', 'Educado', 'Carro limpo', 'Direção segura', 'Ar-condicionado'].map(t => `<label><input type="checkbox" class="rate-tag" value="${t}"> ${t}</label>`).join('')}</div>
      <input id="rate-comment" placeholder="Comentário (opcional)">
      <div class="row">${[1, 2, 3, 4, 5].map(s => `<button class="btn" onclick="rateRide(${ride.id},'passenger',${s})">${s} de 5</button>`).join('')}</div>
      <div class="row tip-row"><span>Gorjeta:</span>${[200,500,1000].map(v=>`<button class="btn green" onclick="tipRide(${ride.id},${v})">${BRL(v)}</button>`).join('')}</div></div>`;
    $('pax-chat').classList.add('hidden'); if ($('pax-code')) $('pax-code').classList.add('hidden'); clearLiveOverlay(); clearRouteData();
  }
  if (ride.status === 'cancelled') {
    html += '<p class="mut">Corrida cancelada.</p>';
    clearLiveOverlay(); clearRouteData();
    if ($('pax-code')) $('pax-code').classList.add('hidden');
    if ($('pax-chat')) $('pax-chat').classList.add('hidden');
    if (rideId === ride.id) setRideId(null);
  }
  box.innerHTML = html;
}
async function rateRide(id, r, stars) {
  const tags = [...document.querySelectorAll('.rate-tag:checked')].map(x => x.value);
  const comment = $('rate-comment') ? $('rate-comment').value.trim() : '';
  try {
    await api(`/api/rides/${id}/rate`, 'POST', { role: r, stars, tags, comment });
    toast('Obrigado pela avaliação!');
    if (r === 'passenger') clearPassengerRideState();
  } catch (e) { toast(e.message); }
}

// ---- v13: modo prático (helpers de superfície calma) ----
function openRideOptions() {
  const d = $('ride-options'); if (!d) return;
  d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function scrollToHeading(text) {
  const panes = document.querySelectorAll('.subpane:not(.hidden) h3, .subpane:not(.hidden) summary');
  for (const el of panes) {
    if (el.textContent.trim().startsWith(text)) {
      const det = el.closest('details'); if (det) det.open = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return;
    }
  }
  const loy = $('via-loyalty'); if (text === 'Fidelidade' && loy) loy.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ---- motorista ----
function toggleDriverRegister(e) { e.preventDefault(); $('drv-login').classList.toggle('hidden'); $('drv-register').classList.toggle('hidden');
  loadVehicleCatalog().then(() => fillVehicleSelectors('d-veh', null)); }
async function registerDriver() {
  try {
    const { driver: d } = await api('/api/drivers/register', 'POST', {
      name: $('d-name').value.trim(), phone: $('d-phone').value.trim(), email: $('d-email').value.trim(),
      password: $('d-pass').value, cpf: $('d-cpf').value.trim(), cnh: $('d-cnh').value.trim(),
      ...readVehicleForm('d-veh'), carModel: [$('d-veh-brand').value, $('d-veh-model').value].filter(Boolean).join(' '),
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
async function setDriverGoal() {
  const v = parseFloat($('drv-goal').value); if (!driver || !v || v <= 0) return toast('Digite a meta em reais.');
  try { await api(`/api/drivers/${driver.id}/goal`, 'POST', { goalCents: Math.round(v * 100) }); toast('Meta salva!'); loadEarnings(); }
  catch (e) { toast(e.message); }
}
function applyDriver() {
  if (!driver) {
    $('drv-auth').classList.remove('hidden'); $('drv-main').classList.add('hidden');
    if (appMode === 'driver') syncAppShell();
    return;
  }
  $('drv-auth').classList.add('hidden'); $('drv-main').classList.remove('hidden');
  $('drv-name').textContent = driver.name;
  if ($('drv-sub')) $('drv-sub').textContent = [vehicleShortLabel(driver.vehicle, driver.carModel), driver.plate, statusLabel(driver.status), driver.identityVerified ? 'identidade verificada' : null].filter(Boolean).join(' • ');
  $('drv-credit').textContent = 'Crédito: ' + BRL(driver.creditCents);
  $('online-btn').textContent = 'Ficar online';
  if ($('drv-avatar')) $('drv-avatar').textContent = (driver.name || '?').slice(0, 1).toUpperCase();
  if ($('drv-profile')) $('drv-profile').innerHTML = `<b>${driver.name}</b><br><span class="mut">${driver.phone || ''} • ${driver.email || ''}<br>Status: ${statusLabel(driver.status)}${driver.identityVerified ? ' • identidade verificada' : ''} • Crédito ${BRL(driver.creditCents)}</span>`;
  if ($('drv-vehicle')) $('drv-vehicle').innerHTML = '<div class="veh-hero small">' + vehiclePhotoHtml(driver.vehicle || { model: driver.carModel, bodyType: 'hatch' }, { bg: '#171a1f' }) + '</div>' +
    '<b>' + escHtml(vehicleTitleLabel(driver.vehicle, driver.carModel)) + '</b> • Placa <b>' + escHtml(driver.plate || '—') + '</b> • ' + vehicleLabel(driver.vehicleType) +
    '<br><button type="button" class="btn" onclick="showDrvTab(\'account\');openDriverVehicles()">Gerenciar veículos</button>';
  fillDriverSettingsUI(); renderDriverDocs();
  loadEarnings(); loadDrvNotif(); loadDrvSupport();
  if (driver.online) startGpsWatch();
  if (appMode === 'driver') syncAppShell();
}
async function loadEarnings() {
  if (!driver) return;
  try {
    const e = await api(`/api/drivers/${driver.id}/earnings`);
    lastEarnings = e;
    $('drv-earnings').innerHTML = `
      <div class="earn-hero"><div class="earn-label">Ganhos de hoje</div>
      <div class="earn-value">${BRL(e.day)}</div>
      <div class="earn-sub">Semana ${BRL(e.week)} • Mês ${BRL(e.month)}</div></div>
      <div class="stat-grid earn-grid">
        <div class="stat-card"><div class="stat-label">Avaliação</div><div class="stat-value">${e.avgRating}</div><div class="stat-sub">${e.ratingsCount} avaliações</div></div>
        <div class="stat-card"><div class="stat-label">Aceitação</div><div class="stat-value">${e.acceptanceRate ?? 100}%</div><div class="stat-sub">cancelamento ${e.cancellationRate ?? 0}%</div></div>
        <div class="stat-card"><div class="stat-label">Online hoje</div><div class="stat-value">${e.onlineSecondsToday >= 3600 ? e.onlineHoursToday + 'h' : Math.round((e.onlineSecondsToday || 0) / 60) + ' min'}</div><div class="stat-sub">tempo disponível</div></div>
        <div class="stat-card"><div class="stat-label">Meta do dia</div><div class="stat-value">${e.goalProgressPct || 0}%</div><div class="stat-sub">de ${BRL(e.goalCents || 20000)}</div></div>
      </div>
      <div class="progress"><div style="width:${e.goalProgressPct || 0}%"></div></div>`;
    if ($('drv-today-mini')) $('drv-today-mini').textContent = BRL(e.day || 0);
    renderDriverEarningsExtra(e); renderDriverForecast(e); renderDriverHomeV14(e); updateV14Chrome();
    if ($('drv-goal') && e.goalCents) $('drv-goal').value = Math.round(e.goalCents / 100);
    $('drv-history').innerHTML = e.history.map(t => `<div class="card">${t.kind === 'recharge' ? '+' : t.kind === 'refund' ? 'Estorno' : t.kind === 'commission' ? 'Comissão' : '−'} ${BRL(t.amountCents)} — ${escHtml(t.label)}</div>`).join('') || '<p class="mut">Sem movimentações.</p>';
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
  stopOfferRingtone('cancelou');
  if (!rideId) return;
  try { await api(`/api/rides/${rideId}/cancel`, 'POST', { reason: $('drv-cancel-reason').value.trim() || 'Motorista cancelou', by: 'driver' }); toast('Corrida cancelada.'); }
  catch (e) { toast(e.message); }
}
async function toggleOnline(confirmed) {
  if (!driver) return;
  const goingOnline = !driver.online;
  if (goingOnline) unlockOfferAudio(); else stopOfferRingtone('offline');
  // v14: Ficar online abre o mapa com o círculo COMEÇAR (confirmar o turno).
  if (goingOnline && !confirmed) { __drvStarting = true; showDrvTab('offers'); updateV14Chrome(); return; }
  __drvStarting = false;
  let lat, lng;
  if (goingOnline && navigator.geolocation) {
    try { const p = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 5000 })); lat = p.coords.latitude; lng = p.coords.longitude; } catch {}
  }
  try {
    const { driver: d } = await api(`/api/drivers/${driver.id}/online`, 'POST', { online: goingOnline, lat, lng });
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d)); applyDriver();
    if (goingOnline) startGpsWatch(); else stopGpsWatch();
    toast(goingOnline ? 'Você está online! GPS ao vivo ligado.' : 'Você ficou offline.'); updateV14Chrome();
  } catch (e) { toast(e.message); }
}
async function recharge() {
  try {
    const { driver: d } = await api(`/api/drivers/${driver.id}/recharge`, 'POST', { amountCents: 5000, method: 'Pix' });
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d)); applyDriver(); toast('Recarga de R$ 50 registrada (Pix).');
  } catch (e) { toast(e.message); }
}
let offerCountdownTimer = null;
function renderDriverOffers(offers) {
  const box = $('drv-offers');
  // A oferta flutua SOBRE o mapa (card preto estilo Uber Driver), nunca embaixo dele.
  box.classList.toggle('map-overlay', offers.length > 0);
  __hasOffer = offers.length > 0;
  document.body.classList.toggle('has-offer', __hasOffer);
  if (!offers.length) {
    stopOfferRingtone('expirou');
    box.innerHTML = '' ;
    updateV14Chrome(); return;
  }
  box.innerHTML = offers.map(o => {
    const timeoutSec = (overview && overview.settings && overview.settings.offerTimeoutSec) || 30;
    const deadline = new Date(o.createdAt).getTime() + timeoutSec * 1000;
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    const pct = Math.max(0, Math.min(100, left / timeoutSec * 100));
    const perKm = o.distanceKm > 0 ? BRL(Math.round(o.fareCents / o.distanceKm)) : null;
    const ratingChip = o.passengerRating ? `<span class="offer-chip">${icon('star')} ${String(o.passengerRating).replace('.', ',')} (${o.passengerRatingsCount || 0})</span>` : '';
    const verifiedChip = o.passengerVerified ? `<span class="offer-chip">${icon('check')} Verificado</span>` : '';
    const bonusChip = o.incentiveBonusCents ? `<span class="offer-chip bonus">+${BRL(o.incentiveBonusCents)} de bônus</span>`
      : (o.activeIncentives && o.activeIncentives.length ? `<span class="offer-chip bonus">${escHtml(o.activeIncentives[0].label || 'Incentivo ativo')}</span>` : '');
    const payChip = `<span class="offer-chip">${icon('cash')} ${paymentLabel(o.payment)}</span>`;
    return `<div class="offer-card" data-deadline="${deadline}" data-timeout="${timeoutSec}">
      <div class="offer-chips-row">
        <span class="offer-cat-chip">Via ${escHtml(o.categoryName || 'Econômico')}</span>
        <span class="offer-exclusive-chip">Exclusivo</span>
        <button type="button" class="offer-x" onclick="declineOffer(${o.id})" aria-label="Recusar corrida">${icon('x')}</button>
      </div>
      <div class="offer-fare">${BRL(o.fareCents)}</div>
      ${perKm ? `<div class="offer-perkm">Est. de ${perKm}/km</div>` : ''}
      <div class="offer-chips">${ratingChip}${verifiedChip}${bonusChip}${payChip}</div>
      <div class="offer-divider"></div>
      <div class="offer-timeline">
        <div class="offer-leg"><span class="leg-dot pickup"></span><span class="offer-leg-text"><b>${o.pickupMin != null ? o.pickupMin + ' min' : 'Embarque'}${o.pickupKm != null ? ' (' + Number(o.pickupKm).toFixed(1).replace('.', ',') + ' km)' : ''}</b><small>${escHtml(o.fromLabel || '')}</small></span></div>
        <div class="offer-leg"><span class="leg-dot dest"></span><span class="offer-leg-text"><b>${o.durationMin} minutos (${Number(o.distanceKm).toFixed(1).replace('.', ',')} km)</b><small>${escHtml(o.toLabel || '')}</small></span></div>
      </div>
      <div class="offer-meta">${escHtml(o.passengerName || 'Passageiro')}${o.assistanceFlag ? ' • ' + escHtml(o.assistanceFlag) : ''}${o.safetyMode ? ' • <b>Modo seguro</b>' : ''}${o.entranceNote ? ' • Entrada: ' + escHtml(o.entranceNote) : ''}</div>
      ${o.safetyNote ? '<div class="offer-safety-note"><b>Nota preventiva de segurança:</b> ' + escHtml(o.safetyNote) + '</div>' : ''}
      <button type="button" class="btn offer-accept" onclick="acceptOffer(${o.id})" aria-label="Aceitar corrida de ${BRL(o.fareCents)}">
        <span class="offer-ring offer-countdown-fill" style="width:${pct}%"></span>
        <span class="offer-accept-label">Aceitar</span><span class="offer-count-num">${left}</span>
      </button>
      <details class="offer-more"><summary>Mais opções</summary>
        <div class="offer-more-body">
          ${o.riskLevel === 'alto' ? '<p class="mut">Risco alto — confira o código de embarque.</p>' : ''}
          ${o.acceptancePct != null ? '<p class="mut">Chance de aceitação ' + Math.round(o.acceptancePct) + '%' + (o.cancellationRiskPct != null ? ' • risco de cancelamento ' + Math.round(o.cancellationRiskPct) + '%' : '') + '</p>' : ''}
          <div class="row offer-counter">
            <input id="counter-${o.id}" type="number" inputmode="decimal" placeholder="Contraproposta R$">
            <button class="btn ghost" onclick="counterOffer(${o.rideId},${o.id})">Contrapropor</button>
          </div>
          <button type="button" class="btn offer-decline" onclick="declineOffer(${o.id})">Recusar corrida</button>
        </div>
      </details></div>`;
  }).join('');
  // Contagem viva: o preenchimento do botão Aceitar drena da direita p/ esquerda.
  if (offerCountdownTimer) clearInterval(offerCountdownTimer);
  offerCountdownTimer = setInterval(() => {
    document.querySelectorAll('.offer-card[data-deadline]').forEach(card => {
      const timeoutSec = +card.dataset.timeout || 30;
      const leftMs = Math.max(0, +card.dataset.deadline - Date.now());
      const left = Math.ceil(leftMs / 1000);
      const num = card.querySelector('.offer-count-num');
      const fill = card.querySelector('.offer-countdown-fill');
      if (num) num.textContent = left;
      if (fill) fill.style.width = Math.max(0, Math.min(100, leftMs / (timeoutSec * 1000) * 100)) + '%';
      card.classList.toggle('offer-urgent', left <= 8);
    });
  }, 250);
  updateV14Chrome();
}
async function declineOffer(offerId) {
  stopOfferRingtone('recusou');
  try {
    await api(`/api/offers/${offerId}/reject`, 'POST');
    toast('Corrida recusada.');
    if (routeState.legKind === 'offer') clearRouteData();
    poll();
  } catch (e) { toast(e.message); }
}
async function counterOffer(rideId_, offerId) {
  stopOfferRingtone('contraproposta');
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
    const { driver: d } = await api(`/api/rides/${rideId}/complete`, 'POST', { idempotencyKey: idemKey('complete'), lat: myPos ? myPos.lat : null, lng: myPos ? myPos.lng : null });
    driver = d; localStorage.setItem('via_novo_driver', JSON.stringify(d));
    clearRouteData(); hideNavBanner(); setRideId(null);
    if ($('drv-live-eta')) $('drv-live-eta').innerHTML = '';
    applyDriver(); poll();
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
  try {
    const r = await api(`/api/rides/${rideId}/messages`, 'POST', { senderRole: who, senderId, text });
    input.value = '';
    if (r && (r.warning || r.flagged)) toast(r.warning || 'Atenção: mantenha a conversa dentro do Via, sem compartilhar telefone ou contatos externos.');
  } catch (e) {
    if (e.status === 422 || e.code === 'contact-blocked' || /contato|telefone/i.test(e.message || ''))
      toast('Mensagem bloqueada: por segurança, não compartilhe telefone, WhatsApp ou contatos fora do Via.');
    else toast(e.message);
  }
}

// ---- admin ----
async function refreshOverview() { overview = await api('/api/overview'); return overview; }
async function refreshAdmin() {
  try {
    await refreshOverview();
    const s = overview.stats;
    $('admin-stats').innerHTML = `Passageiros: <b>${s.totalPassengers}</b> • Motoristas: <b>${s.totalDrivers}</b> (online <b>${s.driversOnline}</b> / offline <b>${s.driversOffline || 0}</b>, aguardando <b>${s.driversPending}</b>)<br>Corridas: <b>${s.totalRides}</b> (${s.completedRides} concluídas, ${s.cancelledRides || 0} canceladas, ${s.ridesInProgress || 0} em andamento)<br>Faturamento total: <b>${BRL(s.totalRevenueCents || s.totalFaresCents)}</b> • Comissão do app: <b>${BRL(s.commissionTotalCents || 0)}</b> • Valores pendentes: <b>${BRL(s.pendingCents || 0)}</b> • Recargas: <b>${BRL(s.totalRechargedCents)}</b> • Abatido: <b>${BRL(s.totalDebitedCents)}</b> • Estornos: <b>${BRL(s.totalRefundedCents || 0)}</b>`;
    const editingSettings = adminTab === 'settings' && document.activeElement &&
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) &&
      $('panel-admin').contains(document.activeElement);
    if (!editingSettings) {
      $('set-base').value = overview.settings.baseCents; $('set-perkm').value = overview.settings.perKmCents; $('set-commission').value = overview.settings.commissionPct || 0;
      if ($('set-surge-on')) { $('set-surge-on').checked = overview.settings.surgeEnabled !== 0; $('set-surge-max').value = overview.settings.surgeMaxMultiplier || 200; $('set-cancel-fee').value = overview.settings.cancelFeeCents ?? 500; $('set-cancel-free').value = overview.settings.cancelFreeMin ?? 2; $('set-wait-fee').value = overview.settings.waitingCentsPerMin ?? 50; $('set-wait-free').value = overview.settings.waitingFreeMin ?? 2; }
      fillAdminSettings(overview.settings);
    }
    renderAdminKpis(s);
    if (!editingSettings) $('admin-cats').innerHTML = overview.categories.map(c => `<div class="card"><b>${c.name}</b> — ${c.description || ''}<div class="row"><label class="grow">Multiplicador (%)<input id="cat-mult-${c.id}" type="number" value="${c.multiplier}"></label><label class="check"><input id="cat-active-${c.id}" type="checkbox" ${c.active ? 'checked' : ''}> Ativa</label><button class="btn green" onclick="saveCategory(${c.id})">Salvar</button></div></div>`).join('');
    $('admin-coupons').innerHTML = (overview.coupons || []).map(c => `<div class="card"><b>${c.code}</b> — ${c.kind === 'percent' ? c.value + '%' : BRL(c.value)} • ${c.active ? 'ativo' : 'inativo'} • usado ${c.used}x ${c.active ? `<button class="btn red" onclick="deactivateCoupon(${c.id})">Desativar</button>` : ''}</div>`).join('') || '<p class="mut">Nenhum cupom.</p>';
    renderAdminDrivers(); renderAdminPassengers(); renderAdminRides();
    $('admin-transactions').innerHTML = overview.transactions.map(t => `<div class="card">${t.kind === 'recharge' ? '+' : t.kind === 'refund' ? 'Estorno' : t.kind === 'commission' ? 'Comissão' : '−'} ${BRL(t.amountCents)} — ${escHtml(t.label)}</div>`).join('') || '<p class="mut">Sem movimentações.</p>';
    $('admin-log').innerHTML = (overview.adminLog || []).map(l => `<div class="card">${l.action} — ${l.details}<br><span class="mut">${l.createdAt}</span></div>`).join('') || '<p class="mut">Sem ações registradas.</p>';
    loadAdminReports(); loadAdminSupport(); loadAdminOperations(); if (typeof loadAdminOpsV12 === 'function') loadAdminOpsV12(); if (typeof loadAdminIdentityReviews === 'function') loadAdminIdentityReviews();
    renderAdminMap();
  } catch (e) { toast(e.message); }
}
async function loadAdminReports() {
  try {
    const r = await api('/api/admin/reports');
    $('admin-reports').innerHTML = `<div class="card">Por dia: ${r.byDay.map(d => `${d.d}: ${d.rides} corridas • ${BRL(d.revenue)}`).join(' | ') || 'sem dados'}</div><div class="card">Por pagamento: ${r.byPayment.map(d => `${paymentLabel(d.payment)}: ${d.rides} • ${BRL(d.revenue)}`).join(' | ') || 'sem dados'}</div><div class="card">Por categoria: ${r.byCategory.map(d => `${d.category}: ${d.rides} • ${BRL(d.revenue)}`).join(' | ') || 'sem dados'}</div>`;
    renderAdminDayCharts(r.byDay || []);
    renderAdminStatusChart();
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
  try {
    await api('/api/admin/settings', 'POST', {
      baseCents: +$('set-base').value, perKmCents: +$('set-perkm').value, commissionPct: +$('set-commission').value,
      minFareCents: +$('set-min-fare').value,
      surgeEnabled: $('set-surge-on').checked, surgeMaxMultiplier: +$('set-surge-max').value,
      cancelFeeCents: +$('set-cancel-fee').value, cancelFreeMin: +$('set-cancel-free').value,
      waitingCentsPerMin: +$('set-wait-fee').value, waitingFreeMin: +$('set-wait-free').value,
      dispatchRadiusKm: +$('set-dispatch-radius').value, offerTimeoutSec: +$('set-offer-timeout').value,
      cityName: $('set-city').value.trim(), serviceArea: $('set-service-area').value.trim(),
      ownerPixKey: $('set-owner-pix').value.trim(),
      missionEnabled: $('set-mission-on').checked, missionRides: +$('set-mission-rides').value,
      missionBonusCents: +$('set-mission-bonus').value
    });
    toast('Todas as configurações salvas!'); refreshAdmin();
  } catch (e) { toast(e.message); }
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
    if (!adminMap.getLayer('via-heat')) adminMap.addLayer({ id: 'via-heat', type: 'circle', source: 'via-heat', paint: { 'circle-radius': 22, 'circle-color': '#ec4899', 'circle-opacity': 0.35, 'circle-blur': 0.4 } });
    addBuildings3D(adminMap, false);
  } catch {}
}
function updateAdminMapData() {
  if (!overview || !adminMap) return;
  if (adminMap.resize) adminMap.resize();
  if (mapEngine === 'leaflet') { adminMarkers.forEach(m => m.remove()); adminMarkers = []; }
  if (mapEngine === 'maplibre' && adminMap.getSource) {
    if (adminMap.getSource('via-heat')) adminMap.getSource('via-heat').setData({ type: 'FeatureCollection', features: overview.rides.slice(0, 20).map(r => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.fromLng, r.fromLat] }, properties: {} })) });
    const seen = new Set();
    overview.drivers.filter(d => d.online && d.lat).forEach(d => {
      seen.add(d.id);
      let holder = adminCarAnims.get(d.id);
      if (!holder) { holder = { marker: new maplibregl.Marker({ element: makeCarEl(d.heading || 0, 40), anchor: 'center', rotationAlignment: 'map' }).setLngLat([d.lng, d.lat]).setPopup(new maplibregl.Popup({ offset: 12 }).setText(d.name + ' • ' + d.carModel)).addTo(adminMap), cur: null, raf: null }; adminCarAnims.set(d.id, holder); }
      animateHolderTo(holder, d.lat, d.lng, d.heading || 0);
    });
    for (const [id, holder] of adminCarAnims) if (!seen.has(id)) { holder.marker.remove(); adminCarAnims.delete(id); }
  } else if (mapEngine === 'leaflet' && adminMap.eachLayer) {
    adminMap.eachLayer(l => { if (l instanceof L.Marker || l instanceof L.Circle) adminMap.removeLayer(l); });
    overview.drivers.filter(d => d.online && d.lat).forEach(d => L.marker([d.lat, d.lng], { icon: makeCarIcon(d.heading || 0, 40) }).addTo(adminMap).bindPopup(d.name + ' • ' + d.carModel));
    // Calor da demanda: círculos nos embarques recentes.
    overview.rides.slice(0, 20).forEach(r => L.circle([r.fromLat, r.fromLng], { radius: 300, color: '#f97316', fillOpacity: 0.3 }).addTo(adminMap));
  }
}
function renderAdminMap() {
  if (!overview) return;
  if (!adminMap) {
    if (window.maplibregl) {
      adminMap = new maplibregl.Map({ container: 'admin-map', style: MAP_STYLE_LIGHT, center: BOITUVA_LNGLAT, zoom: 13, pitch: 55, maxPitch: 75, attributionControl: { compact: true } });
      // v15: sem zoom embutido no admin também.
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
      // v20: oferta/corrida ativa puxa o motorista pra tela do mapa (1x por oferta).
      if (offers.length && window.__drvForcedOfferId !== offers[0].id) {
        window.__drvForcedOfferId = offers[0].id;
        if (drvTab !== 'offers') showDrvTab('offers');
      }
      if (offers.length) startOfferRingtone(offers[0].id); else stopOfferRingtone('sem-oferta');
      lastOfferIds = ids;
      renderDriverOffers(offers);
      const hasActiveRide = !!(overview && overview.rides && overview.rides.some(r => r.driverId === driver.id && ['accepted', 'arrived', 'in_progress'].includes(r.status)));
      if (offers.length && !hasActiveRide) drawOfferRoute(offers[0]);
      else if (!offers.length && routeState.legKind === 'offer') clearRouteData();
      // Corrida ativa do motorista: a última aceita/em andamento dele.
      await refreshOverview(); updateDriverDemand();
      const active = overview.rides.find(r => r.driverId === driver.id && ['accepted', 'arrived', 'in_progress'].includes(r.status));
      if (active && window.__drvForcedRideId !== active.id) {
        window.__drvForcedRideId = active.id;
        if (drvTab !== 'offers') showDrvTab('offers');
      }
      if (active) {
        const isNewActive = window.__drvActiveRideId !== active.id;
        window.__drvActiveRideId = active.id;
        window.__drvActiveStatus = active.status;
        setRideId(active.id);
        $('drv-active').classList.remove('hidden');
        $('drv-active').classList.add('map-overlay', 'active-overlay', 'ride-sheet');
        // v9: ao aceitar, recolhe sozinho — mapa livre, só barra compacta.
        if (isNewActive) setRideSheetExpanded('driver', false);
        __hasActiveRide = true; document.body.classList.add('has-active-ride'); updateV14Chrome();
        updateDriverCompact(active);
        $('drv-ride-status').outerHTML = statusPill(active.status).replace('class="pill','id="drv-ride-status" class="pill');
        $('drv-ride-info').innerHTML = `#${active.id} — ${BRL(active.fareCents)} • ${active.distanceKm.toFixed(1)} km<br>${escHtml(active.fromLabel)} → ${escHtml(active.toLabel)}${active.thirdPartyName ? '<br>Passageiro real: ' + escHtml(active.thirdPartyName) + ' • ' + (active.thirdPartyPhone || '') : ''}${active.assistanceFlag ? '<br><b>Ajuda especial:</b> ' + escHtml(active.assistanceFlag) : ''}${active.entranceNote ? '<br><b>Entrada:</b> ' + escHtml(active.entranceNote) : ''}`;
        const navTarget = active.status === 'in_progress' ? { lat: active.toLat, lng: active.toLng } : { lat: active.fromLat, lng: active.fromLng };
        $('drv-nav').href = driverSettings.navigation === 'waze'
          ? `https://waze.com/ul?ll=${navTarget.lat},${navTarget.lng}&navigate=yes`
          : `https://www.google.com/maps/dir/?api=1&destination=${navTarget.lat},${navTarget.lng}`;
        $('drv-nav').innerHTML = icon('nav') + '<span>' + (active.status === 'in_progress' ? 'Navegar até o destino' : 'Navegar até o passageiro') + '</span>';
        $('drv-chat-wrap').classList.remove('hidden');
        const data = await api(`/api/rides/${active.id}`);
        renderChat(data.messages, $('chat-box-drv'), 'driver');
      } else {
        window.__drvActiveRideId = null; window.__drvActiveStatus = null;
        $('drv-active').classList.add('hidden');
        $('drv-active').classList.remove('map-overlay', 'active-overlay');
        __hasActiveRide = false; document.body.classList.remove('has-active-ride'); updateV14Chrome();
        hideNavBanner();
        if (routeState.legKind === 'pickup') clearRouteData();
      }
      if (driver.online && !gpsWatchId) startGpsWatch();
    }
    if (role === 'passenger' && passenger) {
      // v20: corrida ativa criada fora deste aparelho (ou sessão nova) é
      // descoberta sozinha — abrir logado cai direto na tela ao vivo.
      if (!rideId) {
        await refreshOverview();
        const active = (overview.rides || []).find(r => r.passengerId === passenger.id &&
          ['requesting', 'offers', 'accepted', 'arrived', 'in_progress'].includes(r.status));
        if (active) { setRideId(active.id); followCar = true; updateFollowBtn(); }
      }
      if (rideId) {
        if (window.__paxForcedRideId !== rideId) {
          window.__paxForcedRideId = rideId;
          if (paxTab !== 'ride') showPaxTab('ride');
          __paxStage = 'live'; updateV14Chrome();
        }
        const data = await api(`/api/rides/${rideId}`);
        if (!overview) await refreshOverview();
        renderPassengerRide(data);
        if (['completed', 'cancelled'].includes(data.ride.status)) window.__paxForcedRideId = null;
      }
    }
    if (rideId && (role === 'passenger' || role === 'driver')) await pollLive();
    if (role === 'admin') refreshAdmin();
  } catch {}
}

// ================= AO VIVO estilo Uber: carro animado + ETA =================
// Carrinho estilo Waze/Google Maps, desenhado do zero (SVG próprio, sem asset copiado):
// carro visto de cima, frente para cima (heading 0 = norte), para-brisa e vidro traseiro
// azul-acinzentados com brilho, teto branco com faixa verde Via, retrovisores, 4 rodas
// aparecendo, faróis amarelos na frente, lanternas vermelhas atrás, sombra embaixo e
// contorno branco (halo) para destacar no mapa claro e no escuro.
let carSvgSeq = 0;
// Carro premium v9 (desenhado do zero): silhueta aerodinâmica de sedã esportivo
// vista de cima, carroceria grafite metálica com gradiente, cabine de vidro
// panorâmica escura com reflexo, rodas com aro, faixa de LED na frente e
// barra de luz traseira inteira. Sem halo cartoon, sem anel pulsante.
function carSvg() {
  const u = 'c' + (++carSvgSeq);
  return '<svg viewBox="0 0 64 64" width="100%" height="100%" aria-label="Carro" role="img">'
    + '<defs>'
    + '<linearGradient id="' + u + 'body" x1="0" y1="0" x2="1" y2="0">'
    + '<stop offset="0" stop-color="#05070a"/><stop offset=".18" stop-color="#2b333f"/>'
    + '<stop offset=".5" stop-color="#0b0f16"/><stop offset=".82" stop-color="#232c38"/>'
    + '<stop offset="1" stop-color="#04060a"/></linearGradient>'
    + '<linearGradient id="' + u + 'glass" x1="0" y1="0" x2="1" y2="1">'
    + '<stop offset="0" stop-color="#3a4450"/><stop offset=".4" stop-color="#05080c"/>'
    + '<stop offset="1" stop-color="#141c26"/></linearGradient>'
    + '<filter id="' + u + 'blur" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.6"/></filter>'
    + '</defs>'
    // sombra elíptica suave e deslocada, como no print (sem halo/anel/cone)
    + '<ellipse class="car-shadow" cx="33.5" cy="36" rx="14" ry="25.5" fill="#1a2433" opacity=".26" filter="url(#' + u + 'blur)"/>'
    // rodas discretas, só as pontas sob a carroceria
    + '<g class="car-wheels" fill="#11151b">'
    + [[16.4,13.5],[42.9,13.5],[16.4,42.5],[42.9,42.5]].map(([x,y]) =>
        '<rect x="' + x + '" y="' + y + '" width="4.7" height="10" rx="2.2"/>').join('')
    + '</g>'
    // retrovisores brancos
    + '<g class="car-mirrors" fill="#141a22" stroke="#3a4452" stroke-width=".7">'
    + '<path d="M18.6 22.8 L13.9 24.3 Q12.9 25.9 14.5 26.6 L18.9 26.4 Z"/>'
    + '<path d="M45.4 22.8 L50.1 24.3 Q51.1 25.9 49.5 26.6 L45.1 26.4 Z"/></g>'
    // carroceria branca: sedã afunilado, capô longo, traseira curta
    + '<path class="car-body" d="M32 3.4 C37.8 3.4 41.9 6.4 43.9 11.8 C45.5 16.2 46 20.8 46.3 26.5 L46.7 44.8 C46.8 52.8 43.5 58.2 37.6 59.2 L26.4 59.2 C20.5 58.2 17.2 52.8 17.3 44.8 L17.7 26.5 C18 20.8 18.5 16.2 20.1 11.8 C22.1 6.4 26.2 3.4 32 3.4 Z" fill="url(#' + u + 'body)" stroke="#39434f" stroke-width=".9"/>'
    // linhas de painel: capô, ombros, portas e porta-malas
    + '<path class="car-hood-line" d="M23.5 17.5 Q32 15.4 40.5 17.5" fill="none" stroke="#46525f" stroke-width="1"/>'
    + '<path d="M20.8 13.5 C19.9 24 19.7 38 20.5 50" fill="none" stroke="#3d4855" stroke-width="1"/>'
    + '<path d="M43.2 13.5 C44.1 24 44.3 38 43.5 50" fill="none" stroke="#3d4855" stroke-width="1"/>'
    + '<path d="M20.4 31.5 L23 31.5 M41 31.5 L43.6 31.5 M20.5 41.5 L23 41.5 M41 41.5 L43.5 41.5" stroke="#46525f" stroke-width="1.1" stroke-linecap="round"/>'
    + '<path class="car-trunk-line" d="M22.6 51.2 Q32 49.2 41.4 51.2" fill="none" stroke="#46525f" stroke-width="1"/>'
    // faróis pálidos e lanternas sutis (nada de LED amarelo/barra vermelha)
    + '<path class="car-headlights" d="M21.8 8.6 Q25.5 6.9 28.6 7.6 L28.2 9.8 Q24.8 9.4 22.4 10.6 Z" fill="#dbe7f5" stroke="#5b6b7d" stroke-width=".6"/>'
    + '<path d="M42.2 8.6 Q38.5 6.9 35.4 7.6 L35.8 9.8 Q39.2 9.4 41.6 10.6 Z" fill="#dbe7f5" stroke="#5b6b7d" stroke-width=".6"/>'
    + '<path class="car-taillights" d="M21.6 55.4 Q25.4 54.4 28.4 54.9 L28.2 56.7 Q24.8 56.5 22 57.2 Z" fill="#d98c8c"/>'
    + '<path d="M42.4 55.4 Q38.6 54.4 35.6 54.9 L35.8 56.7 Q39.2 56.5 42 57.2 Z" fill="#d98c8c"/>'
    // cabine preta brilhante: para-brisa + teto + vidro traseiro num volume só
    + '<path class="car-windshield car-glass-canopy" d="M23.4 24.6 C24.8 20.2 28 17.9 32 17.9 C36 17.9 39.2 20.2 40.6 24.6 L41.2 40.8 C41 45.4 38.4 48.1 32 48.1 C25.6 48.1 23 45.4 22.8 40.8 Z" fill="url(#' + u + 'glass)"/>'
    + '<path class="car-roof" d="M24.9 27.8 C25.9 24.9 28.7 23.4 32 23.4 C35.3 23.4 38.1 24.9 39.1 27.8 L39.5 39.2 C39.3 42.2 37 44 32 44 C27 44 24.7 42.2 24.5 39.2 Z" fill="#ffffff" stroke="#d4dbe6" stroke-width=".7"/>'
    + '<path class="car-glass-reflection" d="M27.8 20 L31.2 19.1 L29.4 24.6 L26.8 24.2 Z" fill="#fff" opacity=".28"/>'
    + '<path d="M33.8 19.5 L35.4 20.2 L34.4 24.4 L33.2 24.2 Z" fill="#fff" opacity=".14"/>'
    + '</svg>';
}
// Carro branco visto de lado (linhas de categoria, desenho próprio limpo).
function carSideSvg() {
  return '<svg viewBox="0 0 96 48" width="100%" height="100%" aria-label="Carro" role="img">'
    + '<ellipse cx="48" cy="42" rx="40" ry="3.4" fill="#000" opacity=".14"/>'
    + '<path d="M8 34 C9 27 15 24.5 24 23 L33 13.5 C35.5 10.8 39 9.5 44 9.5 L58 9.5 C63 9.5 66.5 11.5 70 15 L76 21 C84 22.5 89 26 89.5 31 L89.5 34 C89.5 36.5 87.8 37.5 85 37.5 L79 37.5 A9.5 9.5 0 0 0 60 37.5 L36 37.5 A9.5 9.5 0 0 0 17 37.5 L11.5 37.5 C9 37.5 7.7 36.2 8 34 Z" fill="#ffffff" stroke="#d4d9e0" stroke-width="1.4"/>'
    + '<path d="M36 21.5 L42.5 13.5 C44 11.8 46 11 49 11 L50 11 L50 21.5 Z" fill="#1f2937"/>'
    + '<path d="M53 11 L58.5 11 C62 11 64.8 12.6 67.8 15.8 L72.5 21.5 L53 21.5 Z" fill="#1f2937"/>'
    + '<path d="M10 29.5 L88 29.5" stroke="#e3e7ec" stroke-width="1.6"/>'
    + '<rect x="84" y="26.5" width="5" height="2.6" rx="1.3" fill="#fde68a"/>'
    + '<rect x="8.6" y="26.8" width="4" height="2.6" rx="1.3" fill="#fca5a5"/>'
    + '<g><circle cx="26.5" cy="37.5" r="7.6" fill="#151a20"/><circle cx="26.5" cy="37.5" r="3.6" fill="#e5e7eb"/><circle cx="26.5" cy="37.5" r="1.4" fill="#9aa5b1"/></g>'
    + '<g><circle cx="69.5" cy="37.5" r="7.6" fill="#151a20"/><circle cx="69.5" cy="37.5" r="3.6" fill="#e5e7eb"/><circle cx="69.5" cy="37.5" r="1.4" fill="#9aa5b1"/></g>'
    + '</svg>';
}
// Puck de navegação da própria posição (prints): anel branco, centro preto, seta branca.
function navPuckSvg() {
  return '<svg viewBox="0 0 64 64" width="100%" height="100%" aria-label="Sua posição" role="img">'
    + '<circle cx="32" cy="32" r="27" fill="#000" opacity=".28"/>'
    + '<circle cx="32" cy="30" r="25" fill="#ffffff"/>'
    + '<circle cx="32" cy="30" r="19.5" fill="#111111"/>'
    + '<path d="M32 16.5 L41.5 40 L32 35.2 L22.5 40 Z" fill="#ffffff"/>'
    + '</svg>';
}
function makePuckEl(heading, size) {
  const px = size || 54;
  const el = document.createElement('div');
  el.className = 'nav-puck';
  el.style.width = px + 'px'; el.style.height = px + 'px';
  el.innerHTML = '<div class="car-live-inner nav-puck-inner">' + navPuckSvg() + '</div>';
  const inner = el.querySelector('.car-live-inner');
  if (inner) inner.style.transform = 'rotate(' + (heading || 0) + 'deg)';
  return el;
}
let ownPuckAnim = null;
function ensureOwnPuck(lat, lng, heading) {
  if (!map) return null;
  if (!ownPuckAnim) {
    if (mapEngine === 'maplibre') {
      ownPuckAnim = { isPuck: true, marker: new maplibregl.Marker({ element: makePuckEl(heading || 0, 54), anchor: 'center', rotationAlignment: 'viewport', pitchAlignment: 'viewport' }).setLngLat([lng, lat]).addTo(map), cur: null, raf: null };
    } else if (mapEngine === 'leaflet' && window.L) {
      ownPuckAnim = { marker: L.marker([lat, lng], { icon: L.divIcon({ className: 'car-live-leaflet', html: '<div class="nav-puck" style="width:54px;height:54px"><div class="car-live-inner" style="transform:rotate(' + (heading || 0) + 'deg)">' + navPuckSvg() + '</div></div>', iconSize: [54, 54], iconAnchor: [27, 27] }), interactive: false }).addTo(map), cur: null, raf: null };
    } else return null;
  }
  return ownPuckAnim;
}
function hideOwnPuck() { if (ownPuckAnim) { if (ownPuckAnim.raf) cancelAnimationFrame(ownPuckAnim.raf); ownPuckAnim.marker.remove(); ownPuckAnim = null; } }
function makeCarEl(heading, size, opts) {
  const px = size || 50;
  const el = document.createElement('div');
  el.className = 'car-live' + (px <= 40 ? ' small' : '') + (opts && opts.nav ? ' nav' : '');
  el.style.width = px + 'px'; el.style.height = px + 'px';
  el.innerHTML = '<div class="car-live-inner">' + carSvg() + '</div>';
  const inner = el.querySelector('.car-live-inner');
  if (inner) inner.style.transform = 'rotate(' + (heading || 0) + 'deg)';
  return el;
}
// Mesmo carrinho no fallback Leaflet (divIcon com rotação no elemento interno).
function makeCarIcon(heading, size, opts) {
  const px = size || 38;
  return L.divIcon({
    className: 'car-live-leaflet',
    html: '<div class="car-live' + (px <= 40 ? ' small' : '') + (opts && opts.nav ? ' nav' : '') + '" style="width:' + px + 'px;height:' + px + 'px"><div class="car-live-inner" style="transform:rotate(' + (heading || 0) + 'deg)">' + carSvg() + '</div></div>',
    iconSize: [px, px], iconAnchor: [px / 2, px / 2]
  });
}
function shortestAngle(a, b) { let d = (b - a) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; }
// v22: carro NA rota — projeta a posição do GPS no segmento mais próximo da
// geometria ativa (snap), heading pela direção da rota e interpolação ao longo
// da polilinha (sem cortar quarteirão). GPS a >60 m da rota = posição real.
const ROUTE_SNAP_MAX_M = 60;
function routeCoords(geometry) {
  const c = geometry && geometry.coordinates;
  return Array.isArray(c) && c.length > 1 ? c : null;
}
function bearingDegJs(lat1, lng1, lat2, lng2) {
  const y = Math.sin((lng2 - lng1) * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180);
  const x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
    Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos((lng2 - lng1) * Math.PI / 180);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
// Projeção equiretangular local (metros) — precisa o bastante em escala urbana.
function snapToRoute(geometry, lat, lng) {
  const coords = routeCoords(geometry);
  if (!coords || lat == null || lng == null) return null;
  const kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
  const px = lng * kx, py = lat * ky;
  let best = null, along = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = coords[i][0] * kx, ay = coords[i][1] * ky;
    const bx = coords[i + 1][0] * kx, by = coords[i + 1][1] * ky;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const segLen = Math.sqrt(len2);
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const sx = ax + dx * t, sy = ay + dy * t;
    const dist = Math.hypot(px - sx, py - sy);
    if (!best || dist < best.distanceM) {
      best = { lat: sy / ky, lng: sx / kx, distanceM: dist, segIndex: i, t,
        alongM: along + segLen * t,
        heading: bearingDegJs(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]) };
    }
    along += segLen;
  }
  if (best) best.totalM = along;
  return best;
}
// Caminho de animação: vértices da rota entre a posição atual exibida e o alvo
// (ambos projetados), para o carro virar nas esquinas em vez de cortar reto.
function routePathPoints(geometry, fromPos, toSnap) {
  const coords = routeCoords(geometry);
  if (!coords || !fromPos || !toSnap) return null;
  const fromSnap = snapToRoute(geometry, fromPos.lat, fromPos.lng);
  if (!fromSnap || fromSnap.distanceM > ROUTE_SNAP_MAX_M) return null;
  if (toSnap.alongM < fromSnap.alongM - 8) return null; // alvo atrás: não volta pela rota
  const pts = [{ lat: fromSnap.lat, lng: fromSnap.lng, heading: fromSnap.heading }];
  for (let i = fromSnap.segIndex + 1; i <= toSnap.segIndex; i++)
    pts.push({ lat: coords[i][1], lng: coords[i][0] });
  pts.push({ lat: toSnap.lat, lng: toSnap.lng, heading: toSnap.heading });
  // headings por segmento + comprimentos acumulados
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) total += Math.hypot((pts[i].lat - pts[i - 1].lat) * 110540,
      (pts[i].lng - pts[i - 1].lng) * 111320 * Math.cos(pts[i].lat * Math.PI / 180));
    pts[i].cumM = total;
    if (i < pts.length - 1)
      pts[i].heading = bearingDegJs(pts[i].lat, pts[i].lng, pts[i + 1].lat, pts[i + 1].lng);
  }
  pts[pts.length - 1].heading = toSnap.heading;
  return total > 0.5 ? { points: pts, totalM: total } : null;
}
function pointAlongPath(path, distM) {
  const pts = path.points;
  if (distM <= 0) return pts[0];
  for (let i = 1; i < pts.length; i++) {
    if (distM <= pts[i].cumM || i === pts.length - 1) {
      const seg = pts[i].cumM - pts[i - 1].cumM;
      const t = seg > 0 ? Math.max(0, Math.min(1, (distM - pts[i - 1].cumM) / seg)) : 1;
      return { lat: pts[i - 1].lat + (pts[i].lat - pts[i - 1].lat) * t,
        lng: pts[i - 1].lng + (pts[i].lng - pts[i - 1].lng) * t,
        heading: pts[i - 1].heading };
    }
  }
  return pts[pts.length - 1];
}
// Resolve a posição exibida: snap na rota se perto (<=60 m), senão GPS real.
function resolveCarOnRoute(geometry, lat, lng, heading) {
  const snap = snapToRoute(geometry, lat, lng);
  if (snap && snap.distanceM <= ROUTE_SNAP_MAX_M)
    return { lat: snap.lat, lng: snap.lng, heading: snap.heading, snap, onRoute: true };
  return { lat, lng, heading: heading || 0, snap: null, onRoute: false };
}
// Move o marcador suavemente (interpolação ~2s), sem teleportar.
// v22: com geometria da rota, anda AO LONGO da polilinha (vira nas esquinas).
function animateHolderTo(holder, lat, lng, heading, geometry) {
  if (!holder || !holder.marker) return;
  const resolved = geometry ? resolveCarOnRoute(geometry, lat, lng, heading)
    : { lat, lng, heading: heading || 0, snap: null, onRoute: false };
  const target = { lat: resolved.lat, lng: resolved.lng, heading: resolved.heading };
  if (!holder.cur) {
    holder.cur = target;
    if (holder.marker.setLngLat) holder.marker.setLngLat([target.lng, target.lat]);
    else if (holder.marker.setLatLng) holder.marker.setLatLng([target.lat, target.lng]);
    setCarRotation(holder, target.heading);
    return;
  }
  const fromPos = { ...holder.cur };
  const path = resolved.onRoute ? routePathPoints(geometry, fromPos, resolved.snap) : null;
  const t0 = performance.now(), dur = 2000;
  if (holder.raf) cancelAnimationFrame(holder.raf);
  const step = nowMs => {
    const k = Math.min(1, (nowMs - t0) / dur);
    const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    let cur;
    if (path) {
      const p = pointAlongPath(path, path.totalM * e);
      // heading gira suave para a direção do segmento atual da rota
      cur = { lat: p.lat, lng: p.lng,
        heading: fromPos.heading + shortestAngle(fromPos.heading, p.heading) * Math.min(1, e * 1.6) };
      if (k >= 1) cur.heading = target.heading;
    } else {
      cur = {
        lat: fromPos.lat + (target.lat - fromPos.lat) * e,
        lng: fromPos.lng + (target.lng - fromPos.lng) * e,
        heading: fromPos.heading + shortestAngle(fromPos.heading, target.heading) * e
      };
    }
    holder.cur = cur;
    if (holder.marker.setLngLat) holder.marker.setLngLat([cur.lng, cur.lat]);
    else if (holder.marker.setLatLng) holder.marker.setLatLng([cur.lat, cur.lng]);
    setCarRotation(holder, cur.heading);
    if (k < 1) holder.raf = requestAnimationFrame(step);
  };
  holder.raf = requestAnimationFrame(step);
}
function setCarRotation(holder, heading) {
  try {
    const el = holder.marker.getElement ? holder.marker.getElement() : null;
    const inner = el && el.querySelector('.car-live-inner');
    const bearing = holder.isPuck && map && map.getBearing ? map.getBearing() : 0;
    if (inner) inner.style.transform = 'rotate(' + (heading - bearing) + 'deg)';
  } catch {}
}
function ensureCarMarker(lat, lng, heading) {
  if (!map) return null;
  if (!carAnim) {
    if (mapEngine === 'maplibre') {
      carAnim = { marker: new maplibregl.Marker({ element: makeCarEl(heading || 0, 54), anchor: 'center', rotationAlignment: 'map', pitchAlignment: 'viewport' }).setLngLat([lng, lat]).addTo(map), cur: null, raf: null };
    } else if (mapEngine === 'leaflet' && window.L) {
      carAnim = { marker: L.marker([lat, lng], { icon: makeCarIcon(heading || 0, 54), interactive: false }).addTo(map), cur: null, raf: null };
    } else return null;
  }
  return carAnim;
}
function hideCarMarker() { if (carAnim) { if (carAnim.raf) cancelAnimationFrame(carAnim.raf); carAnim.marker.remove(); carAnim = null; } }
function updateFollowBtn() { const b = $('map-follow-btn'); if (b) { b.classList.toggle('active', followCar); b.innerHTML = icon('target') + '<span>' + (followCar ? 'Seguindo' : 'Seguir') + '</span>'; b.setAttribute('aria-pressed', String(followCar)); b.title = followCar ? 'Seguindo o carro — toque para parar de seguir' : 'Seguir o carro durante a corrida'; } }
function toggleFollowCar() {
  followCar = !followCar; updateFollowBtn();
  toast(followCar ? 'Câmera seguindo o carro.' : 'Câmera livre — arraste o mapa à vontade.');
  if (followCar && lastLive && lastLive.driver && lastLive.driver.lat) followCamera(lastLive.driver.lat, lastLive.driver.lng, lastLive.heading);
}
function followCamera(lat, lng, heading) {
  if (!followCar || !map || !map.easeTo) return;
  map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom ? map.getZoom() : 16, 15.8), pitch: mapIs3D ? MAP_PITCH_3D : 0, bearing: mapIs3D && heading != null ? heading : (map.getBearing ? map.getBearing() : 0), duration: 1200, padding: { top: 110, bottom: Math.round(window.innerHeight * 0.30), left: 40, right: 40 } });
}
async function toggleHeatmap() {
  heatOn = !heatOn;
  const btn = $('map-heat-btn'); if (btn) { btn.classList.toggle('active', heatOn); btn.setAttribute('aria-pressed', String(heatOn)); }
  if (!map || !map.getSource || !map.getSource('via-heat')) return;
  if (!heatOn) { map.getSource('via-heat').setData({ type: 'FeatureCollection', features: [] }); return; }
  try {
    const h = await api('/api/demand/heatmap');
    map.getSource('via-heat').setData({ type: 'FeatureCollection', features: h.points.map(pt => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [pt.lng, pt.lat] }, properties: { weight: pt.weight || 1 } })) });
    (window.__surgeMarkers || []).forEach(m => m.remove()); window.__surgeMarkers = [];
    (h.zones || []).filter(z => z.multiplier > 100).forEach(z => {
      const el = document.createElement('div'); el.className = 'surge-label surge-bubble-marker';
      el.textContent = '+' + BRL(Math.round((z.multiplier - 100) / 100 * 1500));
      el.title = 'Dinâmico ' + z.label + ' nesta zona (estimativa sobre a corrida média)';
      window.__surgeMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([z.lng, z.lat]).addTo(map));
    });
    const hot = (h.zones || []).filter(z => z.multiplier > 100);
    toast(hot.length ? 'Dinâmico por zona: ' + hot.map(z => z.label).join(', ') + ' — vá para a zona quente.' : 'Sem dinâmico agora. Calor mostra onde pedem corrida.');
  } catch (e) { toast(e.message); }
}
function fmtDist(m) { if (m == null) return ''; return m < 1000 ? m + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km'; }
function fmtClock(iso) { return iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''; }
function timelineHtml(ride) {
  const order = ['searching', 'enroute', 'arrived', 'in_progress', 'completed'];
  const labels = ['Procurando', 'A caminho', 'Chegou', 'Em viagem', 'Concluída'];
  let idx = 0;
  if (['accepted'].includes(ride.status)) idx = 1;
  else if (ride.status === 'arrived') idx = 2;
  else if (ride.status === 'in_progress') idx = 3;
  else if (ride.status === 'completed') idx = 4;
  else if (ride.status === 'cancelled') return '<div class="card">Corrida cancelada</div>';
  return '<div class="timeline">' + labels.map((l, i) =>
    `<div class="tl-step ${i < idx ? 'done' : i === idx ? 'active' : ''}"><span class="tl-dot">${i < idx ? icon('check','tl-check') : i + 1}</span><span>${l}</span></div>`).join('<div class="tl-line"></div>') + '</div>';
}
function renderLive(live) {
  lastLive = live;
  // v17: corrida encerrada/cancelada não redesenha cartão nem alerta.
  if (live && live.ride && ['completed', 'cancelled'].includes(live.ride.status)) {
    clearRouteData(); hideNavBanner();
    if (role === 'passenger') clearLiveOverlay();
    if (role === 'driver' && $('drv-live-eta')) $('drv-live-eta').innerHTML = '';
    return;
  }
  const d = live.driver;
  drawLiveRoutes(live); // linha tracejada + rota da viagem, mesmo sem GPS do carro
  if (d && d.lat != null) {
    if (role === 'driver') hideCarMarker(); else hideOwnPuck(); // v15: um marcador só
    const holder = role === 'driver'
      ? ensureOwnPuck(d.lat, d.lng, live.heading || d.heading || 0)
      : ensureCarMarker(d.lat, d.lng, live.heading || d.heading || 0);
    // v22: snap na geometria da rota ativa (carro sobre a linha, sem cortar)
    const routeGeo = live.routeGeometry || routeState.leg || routeState.trip;
    const onRoute = resolveCarOnRoute(routeGeo, d.lat, d.lng, live.heading || d.heading || 0);
    if (holder) animateHolderTo(holder, d.lat, d.lng, live.heading || d.heading || 0, routeGeo);
    if (['enroute', 'arriving', 'arrived', 'in_progress'].includes(live.ride.state))
      followCamera(onRoute.lat, onRoute.lng, onRoute.heading);
  }
  const etaBig = live.etaMin == null ? '' :
    live.ride.state === 'arriving' ? '<div class="eta-big">Chegando agora</div>' :
    live.ride.state === 'arrived' ? '<div class="eta-big">Motorista chegou</div>' :
    live.ride.state === 'in_progress' ? `<div class="eta-big">Chegada às ${fmtClock(live.arrivalAt)} <span>• faltam ${live.etaMin} min</span></div>` :
    `<div class="eta-big">Motorista a ${live.etaMin} min <span>• ${fmtDist(live.distanceM)}</span></div>`;
  const driverCard = d ? `<div class="card driver-live-card"><div class="avatar">${(d.name || '?').slice(0, 1).toUpperCase()}</div><div class="grow"><b>${d.name}</b> ${d.rating ? '• ' + d.rating + ' (' + d.ratingsCount + ')' : ''}${passengerVehicleCard(d)}${live.target ? '<span class="mut">' + (live.target.kind === 'pickup' ? 'Indo para o embarque' : live.target.kind === 'stop' ? 'Indo para a parada' : 'Indo para o destino') + ': ' + (live.target.label || '') + '</span>' : ''}</div></div>` : '';
  const safetyHtml = (live.safetyAlerts && live.safetyAlerts.length)
    ? `<div class="card safety-alert">${icon('shield')} <b>Checagem de segurança:</b> ${live.safetyAlerts[0].detail}</div>` : '';
  const waitingHtml = live.waitingElapsedSec != null
    ? `<p class="mut">Motorista esperando há ${Math.floor(live.waitingElapsedSec/60)}:${String(live.waitingElapsedSec%60).padStart(2,'0')}</p>` : '';
  if (live.arrivingAlert && window.__arrivingFor !== live.ride.id) {
    window.__arrivingFor = live.ride.id;
    showBrowserNotification('Via', 'Seu motorista está chegando!');
    toast('Seu motorista está chegando!');
  }
  const progress = live.ride.state === 'in_progress' ? `<div class="progress"><div style="width:${live.progressPct || 0}%"></div></div><p class="mut">${live.progressPct || 0}% do caminho • faltam ${fmtDist(live.distanceM)}</p>` : '';
  updateNavBanner(live);
  if (role === 'passenger') {
    const searching = live.ride.state === 'searching'
      ? `<div class="searching-sheet"><div class="searching-title">Localizando o motorista parceiro</div><p class="searching-sub">Teremos mais informações em breve</p><div class="searching-progress" role="progressbar" aria-label="Localizando o motorista parceiro"><span></span></div><div class="searching-details"><small>Detalhes de Via ${escHtml(live.ride.categoryName || 'Econômico')}</small><b>Espere no local de partida no endereço ${escHtml(live.ride.fromLabel || '')}</b><span class="searching-pay">${icon('cash')} ${escHtml(paymentLabel(live.ride.payment))}</span></div><button type="button" class="btn ghost searching-cancel" onclick="cancelRide()">Cancelar corrida</button></div>` : '';
    // v9: barra compacta (mapa livre); detalhes só expandindo pela alça.
    const compactLine = d ? `${d.name} • ${escHtml(vehicleShortLabel(d.vehicle, d.carModel))}${d.vehicle && d.vehicle.color ? ' · ' + escHtml(d.vehicle.color) : ''} • <b>${d.plate}</b>` : 'Aguardando motorista';
    const codeHtml = live.ride.boardingCode && ['accepted', 'arrived'].includes(live.ride.status)
      ? `<div class="live-boarding-code"><small>Código de embarque</small><b>${escHtml(live.ride.boardingCode)}</b><span>Passe ao motorista para começar</span></div>` : '';
    const html = searching || ((etaBig || driverCard)
      ? `<div class="card live-card"><button type="button" class="ride-sheet-handle" onclick="toggleRideSheet('passenger')" aria-label="Expandir ou recolher detalhes da corrida"><span></span></button><div class="pax-compact"><div class="pax-compact-main">${etaBig}<div class="pax-compact-line">${compactLine}</div></div></div>${codeHtml}<div class="ride-details">${waitingHtml}${driverCard}${progress}${safetyHtml}${['accepted','arrived'].includes(live.ride.status) ? '<button type="button" class="btn red" onclick="cancelRide()">Cancelar corrida</button>' : ''}</div></div>` : '');
    const box = $('pax-live');
    const wasExpanded = box.classList.contains('expanded');
    box.innerHTML = html;
    box.classList.toggle('map-overlay', !!html);
    box.classList.toggle('pax-overlay', !!html);
    box.classList.toggle('expanded', !!html && wasExpanded);
    box.classList.toggle('collapsed', !!html && !wasExpanded);
    document.body.classList.toggle('has-live-overlay', !!html);
  }
  if (role === 'driver' && $('drv-live-eta')) {
    $('drv-live-eta').innerHTML = etaBig ? `<div class="card live-card">${etaBig}${progress}${safetyHtml}</div>` : '';
    const etaEl = $('drv-compact-eta');
    if (etaEl && live.etaMin != null) {
      etaEl.textContent = live.ride.state === 'arriving' ? 'Chegando agora'
        : live.ride.state === 'arrived' ? 'No embarque — peça o código'
        : live.ride.state === 'in_progress' ? 'Chegada às ' + fmtClock(live.arrivalAt) + ' • ' + live.etaMin + ' min'
        : live.etaMin + ' min • ' + fmtDist(live.distanceM) + ' até o passageiro';
    }
  }
}
async function pollLive() {
  if (!rideId) return;
  try { const live = await api(`/api/rides/${rideId}/live`); renderLive(live); } catch {}
}
// GPS do motorista ao vivo: watchPosition, envia a cada ~2s.
function startGpsWatch() {
  startHeartbeat();
  if (gpsWatchId != null || !navigator.geolocation || !driver) return;
  gpsWatchId = navigator.geolocation.watchPosition(pos => {
    const lat = pos.coords.latitude, lng = pos.coords.longitude;
    let heading = pos.coords.heading;
    if ((heading == null || isNaN(heading)) && myPos) heading = bearingBetween(myPos.lat, myPos.lng, lat, lng);
    const speedKmh = pos.coords.speed != null && !isNaN(pos.coords.speed) ? +(pos.coords.speed * 3.6).toFixed(1) : null;
    myPos = { lat, lng, heading: heading || 0 };
    if (role === 'driver') {
      const holder = ensureOwnPuck(lat, lng, heading || 0);
      if (holder) animateHolderTo(holder, lat, lng, heading || 0);
      if (rideId) followCamera(lat, lng, heading);
    }
    const nowMs = Date.now();
    if (nowMs - lastPosSentAt < 2000) return;
    lastPosSentAt = nowMs;
    api(`/api/drivers/${driver.id}/position`, 'POST', { lat, lng, heading: heading || null, speedKmh }).catch(() => {});
  }, () => {}, { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 });
}
let heartbeatTimer = null;
function startHeartbeat() {
  if (heartbeatTimer || !driver) return;
  const ping = () => { if (driver && driver.online) api(`/api/drivers/${driver.id}/heartbeat`, 'POST', {}).catch(() => {}); };
  ping(); heartbeatTimer = setInterval(ping, 10000);
}
function stopGpsWatch() {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  if (gpsWatchId != null && navigator.geolocation) navigator.geolocation.clearWatch(gpsWatchId);
  gpsWatchId = null;
}
// PWA: instalar + aviso offline.
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; const b = $('install-btn'); if (b) b.classList.remove('hidden'); });
async function installApp() {
  if (!deferredInstall) return toast('Use o menu do navegador: "Adicionar à tela inicial".');
  deferredInstall.prompt();
  try { await deferredInstall.userChoice; } catch {}
  deferredInstall = null; const b = $('install-btn'); if (b) b.classList.add('hidden');
}
function updateOnlineBanner() { const b = $('offline-banner'); if (b) b.classList.toggle('hidden', navigator.onLine); }
window.addEventListener('online', updateOnlineBanner);
window.addEventListener('offline', updateOnlineBanner);
// Sugestões para o campo de parada (mesma busca do destino).
let stopTimer = null;
document.addEventListener('DOMContentLoaded', () => {
  const si = $('stop-input'); if (!si) return;
  si.addEventListener('input', () => {
    clearTimeout(stopTimer);
    stopTimer = setTimeout(async () => {
      const q = si.value.trim(), box = $('stop-suggest'); box.innerHTML = '';
      if (q.length < 3) return;
      try {
        const list = await api('/api/geocode?q=' + encodeURIComponent(q));
        list.forEach(sItem => {
          const d = document.createElement('div');
          d.className = 'sug'; d.innerHTML = icon('pin') + '<span class="sug-text"><b>' + sItem.label.split(',')[0] + '</b><small>' + sItem.label + '</small></span>';
          d.onclick = () => { si.value = sItem.label; box.innerHTML = ''; };
          box.appendChild(d);
        });
      } catch {}
    }, 400);
  });
});

// Inicialização fica no fim do arquivo, depois da seção v5 (entry screen / SSE).

// ============================================================
// Via v5 — cara de app: entry screen, auth separada, bottom nav
// por papel, carteira, ganhos completos, admin com sidebar e
// tempo real por SSE (com polling de reserva).
// ============================================================

// ---------- shell: entry / modo / auth ----------
function showEntry() {
  // Dentro de um app separado (/passageiro etc.), trocar de modo volta para a raiz /.
  if (location.pathname !== '/') { location.href = '/'; return; }
  appMode = null;
  document.body.className = 'mode-entry';
  $('entry-screen').classList.remove('hidden');
  $('pax-bottomnav').classList.add('hidden');
  $('drv-bottomnav').classList.add('hidden');
  disconnectSSE();
  window.scrollTo(0, 0);
}
function setAppMode(mode) {
  appMode = mode;
  role = mode;
  localStorage.setItem('via_app_mode', mode);
  $('entry-screen').classList.add('hidden');
  syncAppShell();
  if (mode === 'admin') refreshAdmin();
  if (mode === 'passenger' && passenger) { loadWallet(); loadRecents(); }
  if (mode === 'driver' && driver) loadEarnings();
  window.scrollTo(0, 0);
}
function syncAppShell() {
  if (!appMode) { showEntry(); return; }
  role = appMode;
  const authNeeded = (appMode === 'passenger' && !passenger) || (appMode === 'driver' && !driver);
  document.body.className = 'mode-' + appMode + (appMode === 'driver' ? ' driver-mode' : '') + (authNeeded ? ' auth-needed' : '');
  $('entry-screen').classList.add('hidden');
  if ($('brand-name')) $('brand-name').textContent = appMode === 'passenger' ? 'Via Passageiro'
    : appMode === 'driver' ? 'Via Motorista' : 'Via Admin';
  $('mode-label').textContent = 'Boituva/SP';
  // Painéis
  $('panel-passenger').classList.toggle('hidden', appMode !== 'passenger' || authNeeded);
  $('panel-driver').classList.toggle('hidden', appMode !== 'driver');
  $('panel-driver').classList.toggle('auth-only', appMode === 'driver' && authNeeded);
  $('panel-admin').classList.toggle('hidden', appMode !== 'admin');
  $('pax-auth-screen').classList.toggle('hidden', !(appMode === 'passenger' && authNeeded));
  if (appMode === 'driver') {
    $('drv-auth').classList.toggle('hidden', !!driver);
    $('drv-main').classList.toggle('hidden', !driver);
  }
  // Bottom nav só dentro do app logado
  $('pax-bottomnav').classList.toggle('hidden', appMode !== 'passenger' || authNeeded);
  $('drv-bottomnav').classList.toggle('hidden', appMode !== 'driver' || authNeeded);
  // Mapa: passageiro/motorista só no Início; admin usa o mapa da frota; auth sem mapa
  const showMap = !authNeeded && (
    (appMode === 'passenger' && paxTab === 'ride' && (__paxStage === 'choose' || __paxStage === 'live')) ||
    (appMode === 'driver' && drvTab === 'offers'));
  $('map-wrap').classList.toggle('hidden', !showMap);
  setMapStyleForRole(appMode);
  if (showMap) resizeMapSoon();
  // SSE do papel logado
  if (authNeeded) disconnectSSE();
  else if (appMode === 'passenger') connectSSE('passenger', passenger.id);
  else if (appMode === 'driver') connectSSE('driver', driver.id);
  else if (appMode === 'admin') connectSSE('admin', 'admin');
  updateNotifStatus();
  updateV14Chrome();
}
function logoutPassenger() {
  passenger = null;
  localStorage.removeItem('via_novo_passenger');
  setRideId(null); hideCarMarker();
  toast('Você saiu da conta de passageiro.');
  location.href = '/';
}
function logoutDriver() {
  stopGpsWatch();
  driver = null;
  localStorage.removeItem('via_novo_driver');
  toast('Você saiu da conta de motorista.');
  location.href = '/';
}

// ---------- navegação por abas (bottom nav / sidebar) ----------
function showPaxTab(tab) {
  paxTab = tab;
  document.querySelectorAll('[data-ppane]').forEach(p => p.classList.toggle('hidden', p.getAttribute('data-ppane') !== tab));
  document.querySelectorAll('#pax-bottomnav [data-ptab]').forEach(b => b.classList.toggle('active', b.getAttribute('data-ptab') === tab));
  if (tab === 'wallet') { loadWallet(); renderWalletCoupons(); }
  if (tab === 'history') { loadPaxHistory(); loadPaxNotif(); }
  if (tab === 'ride') loadRecents();
  if (tab === 'account') renderPaxAccountV16();
  syncAppShell();
  window.scrollTo(0, 0);
}
function showDrvTab(tab) {
  drvTab = tab;
  document.querySelectorAll('[data-dpane]').forEach(p => p.classList.toggle('hidden', p.getAttribute('data-dpane') !== tab));
  document.querySelectorAll('#drv-bottomnav [data-dtab]').forEach(b => b.classList.toggle('active', b.getAttribute('data-dtab') === tab));
  if (tab === 'earnings') loadEarnings();
  if (tab === 'discover') { renderDiscover(lastEarnings); if (!lastEarnings) loadEarnings(); }
  if (tab === 'support') { loadDrvNotif(); loadDrvSupport(); renderDriverPromos(); }
  if (tab === 'account') { const scr=$('drv-screen'),det=$('drv-account-details'),home=$('drv-menu-home'); if(scr)scr.classList.add('hidden'); if(det)det.classList.add('hidden'); if(home)home.classList.remove('hidden'); renderDriverMenu(); }
  syncAppShell();
  window.scrollTo(0, 0);
}
function showAdminTab(tab) {
  adminTab = tab;
  document.querySelectorAll('[data-apane]').forEach(p => p.classList.toggle('hidden', p.getAttribute('data-apane') !== tab));
  document.querySelectorAll('[data-atab]').forEach(b => b.classList.toggle('active', b.getAttribute('data-atab') === tab));
  if (tab === 'overview' && adminMap && adminMap.resize) setTimeout(() => { try { adminMap.resize(); updateAdminMapData(); } catch {} }, 80);
  window.scrollTo(0, 0);
}
document.querySelectorAll('#pax-bottomnav [data-ptab]').forEach(b => b.addEventListener('click', () => showPaxTab(b.getAttribute('data-ptab'))));
document.querySelectorAll('#drv-bottomnav [data-dtab]').forEach(b => b.addEventListener('click', () => showDrvTab(b.getAttribute('data-dtab'))));
document.querySelectorAll('[data-atab]').forEach(b => b.addEventListener('click', () => showAdminTab(b.getAttribute('data-atab'))));

// ---------- passageiro: carteira / recentes / contatos / dividir / item perdido ----------
async function loadWallet() {
  if (!passenger) return;
  try {
    const w = await api(`/api/passengers/${passenger.id}/wallet`);
    walletInfo = w;
    const balance = w.balanceCents ?? w.walletCents ?? w.balance ?? 0;
    if ($('wallet-balance')) $('wallet-balance').textContent = BRL(balance);
    const txs = w.transactions || w.history || w.movements || [];
    if ($('wallet-history')) $('wallet-history').innerHTML = txs.map(t =>
      `<div class="card">${t.kind === 'recharge' ? '+' : '−'} ${BRL(Math.abs(t.amountCents ?? t.amount ?? 0))} — ${t.label || t.kind || 'Movimentação'}${t.createdAt ? `<br><span class="mut">${new Date(t.createdAt).toLocaleString('pt-BR')}</span>` : ''}</div>`
    ).join('') || '<p class="mut">Sem movimentações.</p>';
  } catch {}
  renderWalletCoupons();
}
function renderWalletCoupons() {
  const box = $('wallet-coupons'); if (!box) return;
  const coupons = (overview && overview.coupons || []).filter(c => c.active);
  box.innerHTML = coupons.map(c => `<div class="card"><b>${c.code}</b> — ${c.kind === 'percent' ? c.value + '% de desconto' : BRL(c.value) + ' de desconto'}<br><button class="btn" onclick="useCoupon('${c.code.replace(/'/g, '')}')">Usar na próxima corrida</button></div>`).join('')
    || '<p class="mut">Nenhum cupom no momento.</p>';
}
function useCoupon(code) {
  $('coupon-input').value = code;
  showPaxTab('ride');
  toast('Cupom ' + code + ' aplicado — veja o preço detalhado ao pedir.');
}
async function rechargePassengerWallet() {
  if (!passenger) return toast('Entre primeiro.');
  const v = parseFloat($('wallet-amount').value);
  if (!v || v <= 0) return toast('Digite o valor da recarga em reais.');
  try {
    const r = await api(`/api/passengers/${passenger.id}/wallet/recharge`, 'POST', { amountCents: Math.round(v * 100), method: 'Pix' });
    if (r && r.passenger) { passenger = r.passenger; localStorage.setItem('via_novo_passenger', JSON.stringify(passenger)); }
    $('wallet-amount').value = '';
    toast('Recarga de ' + BRL(Math.round(v * 100)) + ' registrada (Pix).');
    loadWallet();
  } catch (e) { toast(e.message); }
}
async function loadRecents() {
  if (!passenger || !$('pax-recents')) return;
  try {
    const r = await api(`/api/passengers/${passenger.id}/recents`);
    const list = Array.isArray(r) ? r : (r.recents || r.destinations || []);
    $('pax-recents').innerHTML = list.slice(0, 2).map(x => {
      const label = x.label || x.address || x.toLabel || 'Destino';
      const lat = x.lat ?? x.toLat, lng = x.lng ?? x.toLng;
      const click = (lat != null && lng != null)
        ? `onclick="useFavorite(${lat},${lng},'${String(label).replace(/'/g, '')}')"` : '';
      const parts = String(label).split(',');
      const name = parts[0].trim(), addr = parts.slice(1).join(',').trim() || label;
      return `<button class="recent-row" ${click}><span class="recent-thumb"><span class="recent-clock">${icon('clock')}</span></span><span class="recent-text"><b>${escHtml(name)}</b><small>${escHtml(addr)}</small></span><span class="recent-chev" aria-hidden="true">›</span></button>`;
    }).join('') || '';
  } catch {}
}
function renderTrustedContacts() {
  const box = $('trusted-list'); if (!box) return;
  box.innerHTML = trustedContacts.map(c => `<div class="card"><b>${c.name}</b> • ${c.phone}</div>`).join('')
    || '<p class="mut">Nenhum contato de confiança.</p>';
}
async function addTrustedContact() {
  if (!passenger) return toast('Entre primeiro.');
  const name = $('trusted-name').value.trim(), phone = $('trusted-phone').value.trim();
  if (!name || !phone) return toast('Informe nome e telefone do contato.');
  try {
    const r = await api(`/api/passengers/${passenger.id}/trusted-contacts`, 'POST', { name, phone });
    const list = Array.isArray(r) ? r : (r.trustedContacts || r.contacts || null);
    if (list) trustedContacts = list; else trustedContacts.push({ name, phone });
    $('trusted-name').value = ''; $('trusted-phone').value = '';
    renderTrustedContacts();
    toast('Contato de confiança salvo!');
  } catch (e) { toast(e.message); }
}
async function splitRide() {
  if (!rideId) return toast('Peça uma corrida primeiro — a divisão é da corrida atual.');
  const phone = $('split-phone').value.trim();
  if (!phone) return toast('Digite o telefone de quem vai dividir.');
  try {
    const r = await api(`/api/rides/${rideId}/split`, 'POST', { phone, passengerPhone: phone, parts: 2 });
    const msg = r && r.message ? r.message : 'Tarifa dividida com ' + phone + ' — cada um paga metade.';
    if ($('split-out')) $('split-out').textContent = msg;
    toast(msg);
  } catch (e) { toast(e.message); }
}
function prefillLostItem(id) {
  if ($('lost-ride')) $('lost-ride').value = id;
  toast('Descreva o item perdido e toque em "Avisar item perdido".');
  const el = $('lost-text'); if (el) el.focus();
}
async function reportLostItem() {
  const id = $('lost-ride').value;
  const text = $('lost-text').value.trim();
  if (!id || !text) return toast('Informe o nº da corrida e o que você esqueceu.');
  try {
    await api(`/api/rides/${id}/lost-item`, 'POST', { text, description: text, passengerId: passenger ? passenger.id : null });
    $('lost-text').value = '';
    toast('Item perdido avisado! O admin e o motorista foram notificados.');
  } catch (e) { toast(e.message); }
}
function shareReferral() {
  const code = passenger && passenger.referralCode;
  if (!code) return toast('Entre para ver seu código de indicação.');
  const text = 'Use meu código ' + code + ' no Via (corridas em Boituva) e ganhe R$ 5 em cupom!';
  if (navigator.share) navigator.share({ title: 'Via', text }).catch(() => {});
  else if (navigator.clipboard) { navigator.clipboard.writeText(text).catch(() => {}); toast('Código de indicação copiado!'); }
  else toast(text);
}

// ---------- motorista: ganhos estendidos / saque / configurações / documentos ----------
function barChartHtml(items, fmt) {
  if (!items.length) return '<p class="mut">Sem dados ainda.</p>';
  const max = Math.max.apply(null, items.map(i => i.v).concat([1]));
  return '<div class="bar-chart">' + items.map(i =>
    `<div class="bar"><b>${fmt(i.v)}</b><i style="height:${Math.max(4, Math.round(i.v / max * 72))}px"></i><span>${i.label}</span></div>`
  ).join('') + '</div>';
}
function missionHtml(m) {
  if (!m || !(m.target > 0)) return '<p class="mut">Nenhuma missão ativa no momento.</p>';
  const pct = Math.min(100, Math.round((m.progress || 0) / m.target * 100));
  return `Faça <b>${m.target} corridas</b> e ganhe <b>${BRL(m.bonusCents || 0)}</b> de bônus.<br>
    Progresso: <b>${m.progress || 0}/${m.target}</b> (${pct}%)${m.claimed ? ' • bônus já recebido' : ''}
    <div class="progress"><div style="width:${pct}%"></div></div>`;
}
function renderDriverEarningsExtra(e) {
  const extra = $('drv-v8-extra');
  if (extra) {
    const q = e.queue || {};
    const fc = (e.forecastByHour || []).slice().sort((a,b)=>b.rides-a.rides)[0];
    extra.innerHTML = `<div class="stat-grid">
      <div class="stat-card"><div class="stat-label">Direção segura</div><div class="stat-value">${Math.round(e.safetyScore ?? 100)}</div><div class="stat-sub">${e.harshEvents||0} eventos bruscos • ${e.speedingEvents||0} excesso</div></div>
      <div class="stat-card"><div class="stat-label">Por hora online</div><div class="stat-value">${BRL(e.earningsPerOnlineHourCents||0)}</div><div class="stat-sub">gorjetas ${BRL(e.tipsCents||0)}</div></div>
      <div class="stat-card"><div class="stat-label">Fila ${q.zoneName||''}</div><div class="stat-value">${q.position ? q.position+'º' : '—'}</div><div class="stat-sub">${q.size||0} na fila</div></div>
      <div class="stat-card"><div class="stat-label">Pico previsto</div><div class="stat-value">${fc ? fc.hour+'h' : '—'}</div><div class="stat-sub">${fc ? fc.rides+' pedidos no histórico' : 'sem histórico'}</div></div></div>
      <div class="row"><button class="btn green" onclick="joinQueue(false)">Entrar na fila do ponto</button>
      <button class="btn" onclick="joinQueue(true)">Sair da fila</button></div>`;
  }
  if ($('drv-goal-mini')) {
    $('drv-goal-mini').textContent = BRL(e.day || 0);
    $('drv-goal-mini-sub').textContent = 'de ' + BRL(e.goalCents || 20000) + ' • ' + (e.goalProgressPct || 0) + '%';
  }
  if ($('drv-earnings-chart')) {
    const byDay = (e.byDay || []).slice(-7);
    $('drv-earnings-chart').innerHTML = barChartHtml(
      byDay.map(d => ({ label: String(d.d || d.day || '').slice(5), v: d.revenue ?? d.earningsCents ?? d.amountCents ?? 0 })),
      v => BRL(v));
  }
  if ($('drv-mission')) $('drv-mission').innerHTML = missionHtml(e.missions || e.mission);
  renderDriverPromos();
  if ($('drv-breakdown')) {
    const rows = e.breakdown || [];
    $('drv-breakdown').innerHTML = rows.map(r =>
      `<div class="card">#${r.rideId ?? r.id ?? ''} — <b>${BRL(r.fareCents ?? r.amountCents ?? 0)}</b>${r.commissionCents != null ? ' • comissão −' + BRL(r.commissionCents) : ''}${r.netCents != null ? ' • líquido <b>' + BRL(r.netCents) + '</b>' : ''}${r.fromLabel ? `<br>${r.fromLabel} → ${r.toLabel || ''}` : ''}${r.createdAt ? `<br><span class="mut">${new Date(r.createdAt).toLocaleString('pt-BR')}</span>` : ''}</div>`
    ).join('') || '<p class="mut">Sem corridas concluídas ainda.</p>';
  }
  if ($('drv-withdrawals')) {
    const ws = e.withdrawals || [];
    $('drv-withdrawals').innerHTML = ws.map(w =>
      `<div class="card">Saque de ${BRL(w.amountCents ?? w.amount ?? 0)} — ${w.status || 'solicitado'}${w.pixKey ? ' • Pix ' + w.pixKey : ''}${w.createdAt ? `<br><span class="mut">${new Date(w.createdAt).toLocaleString('pt-BR')}</span>` : ''}</div>`
    ).join('') || '<p class="mut">Nenhum saque ainda.</p>';
  }
}
function renderDriverPromos() {
  const box = $('drv-promos'); if (!box) return;
  const m = lastEarnings && (lastEarnings.missions || lastEarnings.mission);
  const coupons = (overview && overview.coupons || []).filter(c => c.active);
  box.innerHTML = missionHtml(m)
    + (coupons.length ? '<br>Cupons ativos para passageiros: ' + coupons.map(c => '<b>' + c.code + '</b>').join(', ') : '');
}
async function withdrawEarnings() {
  if (!driver) return toast('Entre primeiro.');
  const v = parseFloat($('withdraw-amount').value);
  const pixKey = $('withdraw-pix').value.trim();
  if (!v || v <= 0) return toast('Digite o valor do saque em reais.');
  if (!pixKey) return toast('Informe sua chave Pix para receber.');
  try {
    await api(`/api/drivers/${driver.id}/withdraw`, 'POST', { amountCents: Math.round(v * 100), pixKey });
    $('withdraw-amount').value = '';
    toast('Saque de ' + BRL(Math.round(v * 100)) + ' solicitado! O admin paga no seu Pix.');
    loadEarnings();
  } catch (e) { toast(e.message); }
}
function fillDriverSettingsUI() {
  if ($('set-drv-sound')) $('set-drv-sound').checked = driverSettings.sound !== false;
  if ($('set-drv-ringtone')) $('set-drv-ringtone').checked = driverSettings.ringtone !== false;
  if ($('set-drv-ring-volume')) $('set-drv-ring-volume').value = driverSettings.ringVolume ?? 80;
  if ($('set-drv-voice-alerts')) $('set-drv-voice-alerts').checked = driverSettings.voiceAlerts !== false;
  if ($('set-drv-voice-commands')) $('set-drv-voice-commands').checked = driverSettings.voiceCommands !== false;
  applyAccessibility();
  if ($('set-drv-vibration')) $('set-drv-vibration').checked = driverSettings.vibration !== false;
  if ($('set-drv-nav')) $('set-drv-nav').value = driverSettings.navigation || 'google';
  document.querySelectorAll('#set-drv-categories input[type=checkbox]').forEach(cb => {
    cb.checked = (driverSettings.categories || []).includes(cb.value);
  });
  const dm = driver && driver.destinationMode;
  if ($('dest-mode-status')) $('dest-mode-status').textContent = dm && dm.enabled
    ? 'Modo destino ativo' + (dm.label || dm.address ? ': ' + (dm.label || dm.address) : '') + '.' : '';
}
async function saveDriverSettings() {
  driverSettings = {
    sound: $('set-drv-sound').checked,
    ringtone: $('set-drv-ringtone') ? $('set-drv-ringtone').checked : true,
    ringVolume: $('set-drv-ring-volume') ? +$('set-drv-ring-volume').value : 80,
    vibration: $('set-drv-vibration').checked,
    voiceAlerts: $('set-drv-voice-alerts') ? $('set-drv-voice-alerts').checked : true,
    voiceCommands: $('set-drv-voice-commands') ? $('set-drv-voice-commands').checked : true,
    categories: [...document.querySelectorAll('#set-drv-categories input[type=checkbox]:checked')].map(cb => cb.value),
    navigation: $('set-drv-nav').value
  };
  localStorage.setItem('via_driver_settings', JSON.stringify(driverSettings));
  if (driverSettings.ringtone === false || driverSettings.sound === false) stopOfferRingtone('config-desligou');
  if (!driver) return toast('Configurações salvas neste aparelho.');
  try {
    await api(`/api/drivers/${driver.id}/settings`, 'POST', {
      soundEnabled: driverSettings.sound, vibrationEnabled: driverSettings.vibration,
      categories: driverSettings.categories, acceptedCategories: driverSettings.categories,
      navigationApp: driverSettings.navigation
    });
    toast('Configurações salvas!');
  } catch (e) { toast('Salvo neste aparelho. Servidor: ' + e.message); }
}
async function setDestinationMode(enabled) {
  if (!driver) return toast('Entre primeiro.');
  const address = $('dest-mode-address').value.trim();
  if (enabled && !address) return toast('Digite o destino (ex.: Centro, Boituva).');
  try {
    let lat = null, lng = null;
    if (enabled) {
      const list = await api('/api/geocode?q=' + encodeURIComponent(address)).catch(() => []);
      if (list && list.length) { lat = list[0].lat; lng = list[0].lng; }
    }
    const r = await api(`/api/drivers/${driver.id}/destination-mode`, 'POST',
      { enabled, address, label: address, lat, lng });
    if (r && r.driver) { driver = r.driver; localStorage.setItem('via_novo_driver', JSON.stringify(driver)); }
    if ($('dest-mode-status')) $('dest-mode-status').textContent = enabled
      ? 'Modo destino ativo: ' + address + ' — só corridas nessa direção.' : 'Modo destino desligado.';
    toast(enabled ? 'Modo destino ativado!' : 'Modo destino desativado.');
  } catch (e) { toast(e.message); }
}
function driverDocDates() {
  const saved = JSON.parse(localStorage.getItem('via_driver_docs') || '{}');
  return {
    cnh: (driver && (driver.cnhExpiresAt || driver.cnhExpiry)) || saved.cnh || '',
    crlv: (driver && (driver.crlvExpiresAt || driver.documentExpiresAt)) || saved.crlv || ''
  };
}
function renderDriverDocs() {
  const dates = driverDocDates();
  if ($('doc-cnh-exp') && dates.cnh) $('doc-cnh-exp').value = String(dates.cnh).slice(0, 10);
  if ($('doc-crlv-exp') && dates.crlv) $('doc-crlv-exp').value = String(dates.crlv).slice(0, 10);
  const box = $('drv-docs-warning'); if (!box) return;
  const warns = [];
  [['CNH', dates.cnh], ['CRLV', dates.crlv]].forEach(([name, d]) => {
    if (!d) { warns.push(`<div class="doc-warn">Informe a validade da ${name} para o app avisar antes de vencer.</div>`); return; }
    const days = Math.ceil((new Date(d).getTime() - Date.now()) / 86400000);
    if (days < 0) warns.push(`<div class="doc-warn expired">${name} vencida há ${-days} dia(s)! Renove para continuar dirigindo.</div>`);
    else if (days <= 30) warns.push(`<div class="doc-warn">${name} vence em ${days} dia(s) (${new Date(d).toLocaleDateString('pt-BR')}).</div>`);
  });
  box.innerHTML = warns.join('');
}
async function saveDriverDocs() {
  const docs = { cnh: $('doc-cnh-exp').value, crlv: $('doc-crlv-exp').value };
  localStorage.setItem('via_driver_docs', JSON.stringify(docs));
  renderDriverDocs();
  if (driver) {
    try {
      await api(`/api/drivers/${driver.id}/settings`, 'POST',
        { cnhExpiresAt: docs.cnh || null, crlvExpiresAt: docs.crlv || null });
    } catch {}
  }
  toast('Validades dos documentos salvas!');
}
function updateDriverDemand() {
  const el = $('drv-demand'); if (!el || !overview) return;
  const s = overview.stats || {};
  el.textContent = (s.ridesInProgress || 0) + ' corrida(s)';
}

// ---------- admin: KPIs / gráficos / buscas / despacho / broadcast / export ----------
function renderAdminKpis(s) {
  const box = $('admin-kpis'); if (!box) return;
  const kpi = (label, value, sub, accent) =>
    `<div class="stat-card${accent ? ' accent' : ''}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-sub">${sub || ''}</div></div>`;
  box.innerHTML =
    kpi('Faturamento', BRL(s.totalRevenueCents || s.totalFaresCents || 0), 'comissão ' + BRL(s.commissionTotalCents || 0), true) +
    kpi('Corridas', s.totalRides || 0, (s.completedRides || 0) + ' concluídas • ' + (s.ridesInProgress || 0) + ' em andamento') +
    kpi('Motoristas online', s.driversOnline || 0, (s.totalDrivers || 0) + ' no total • ' + (s.driversPending || 0) + ' aguardando') +
    kpi('Passageiros', s.totalPassengers || 0, 'pendentes ' + BRL(s.pendingCents || 0));
}
function renderAdminDayCharts(byDay) {
  const days = (byDay || []).slice(-14);
  if ($('admin-revenue-chart')) $('admin-revenue-chart').innerHTML = barChartHtml(
    days.map(d => ({ label: String(d.d || '').slice(5), v: d.revenue || 0 })), v => BRL(v));
  if ($('admin-rides-chart')) $('admin-rides-chart').innerHTML = barChartHtml(
    days.map(d => ({ label: String(d.d || '').slice(5), v: d.rides || 0 })), v => String(v));
}
function renderAdminStatusChart() {
  const box = $('admin-chart'); if (!box || !overview || !overview.stats) return;
  const s = overview.stats;
  box.innerHTML = barChartHtml([
    { label: 'Concluídas', v: s.completedRides || 0 },
    { label: 'Em andamento', v: s.ridesInProgress || 0 },
    { label: 'Canceladas', v: s.cancelledRides || 0 },
    { label: 'Total', v: s.totalRides || 0 }
  ], v => String(v));
}
function fillAdminSettings(st) {
  if (!st) return;
  const set = (id, v) => { if ($(id) && v != null) $(id).value = v; };
  set('set-min-fare', st.minFareCents ?? '');
  set('set-dispatch-radius', st.dispatchRadiusKm ?? '');
  set('set-offer-timeout', st.offerTimeoutSec ?? '');
  set('set-city', st.cityName ?? 'Boituva');
  set('set-service-area', st.serviceArea ?? '');
  set('set-owner-pix', st.ownerPixKey ?? '');
  if ($('set-mission-on')) $('set-mission-on').checked = !!st.missionEnabled;
  set('set-mission-rides', st.missionRides ?? '');
  set('set-mission-bonus', st.missionBonusCents ?? '');
}
function renderAdminDrivers() {
  if (!overview) return;
  const q = ($('admin-drivers-search') ? $('admin-drivers-search').value : '').toLowerCase();
  const list = overview.drivers.filter(d => !q ||
    [d.name, d.plate, d.phone, d.email, d.carModel, d.vehicle && d.vehicle.brand, d.vehicle && d.vehicle.model, d.vehicle && d.vehicle.year, d.vehicle && d.vehicle.color].join(' ').toLowerCase().includes(q));
  $('admin-drivers').innerHTML = list.map(d => `<div class="card"><b>${d.name}</b> <span class="pill ${d.status === 'approved' ? 'ok' : d.status === 'pending' ? 'pend' : 'bad'}">${statusLabel(d.status)}</span> ${d.identityVerified ? '<span class="pill ok">identidade verificada</span>' : '<span class="pill pend">identidade não verificada</span>'} ${d.flagged ? '<span class="pill bad">suspeito</span>' : ''}<br>${d.phone} • ${d.email || ''} • CPF ${d.cpf} • CNH ${d.cnh || '—'}<br>${escHtml(vehicleTitleLabel(d.vehicle, d.carModel))}${d.vehicle && d.vehicle.color ? ' · ' + escHtml(d.vehicle.color) : ''} • ${d.plate} • ${vehicleLabel(d.vehicleType)}${d.vehicle ? ' • ' + escHtml(d.vehicle.bodyType) + ' • ' + d.vehicle.seats + ' lugares • ' + escHtml(d.vehicle.category) : ''} • Crédito ${BRL(d.creditCents)} • ${d.online ? '<span class="pill live">online</span>' : '<span class="pill">offline</span>'} • Indicação: ${d.referralCode || '—'}<br>
      ${d.status === 'pending' ? `<button class="btn green" onclick="adminDriver(${d.id},'approve')">Aprovar</button><button class="btn red" onclick="adminDriver(${d.id},'reject')">Rejeitar</button>` : ''}
      <button class="btn" onclick="verifyDriver(${d.id},${!d.identityVerified})">${d.identityVerified ? 'Desverificar' : 'Verificar identidade'}</button>
      <button class="btn" onclick="flagDriver(${d.id},${!d.flagged})">${d.flagged ? 'Desmarcar suspeito' : 'Marcar suspeito'}</button>
      <button class="btn" onclick="requestIdentityRecheck('driver',${d.id})">Pedir nova verificação de identidade</button></div>`).join('')
    || '<p class="mut">Nenhum motorista encontrado.</p>';
}
function renderAdminPassengers() {
  if (!overview) return;
  const q = ($('admin-passengers-search') ? $('admin-passengers-search').value : '').toLowerCase();
  const list = overview.passengers.filter(p => !q ||
    [p.name, p.phone, p.cpf, p.email].join(' ').toLowerCase().includes(q));
  $('admin-passengers').innerHTML = list.map(p => `<div class="card"><b>${p.name}</b> ${p.blocked ? '<span class="pill bad">bloqueado</span>' : '<span class="pill ok">ativo</span>'} ${p.flagged ? '<span class="pill bad">suspeito</span>' : ''}<br>${p.phone} • CPF ${p.cpf} • Indicação: ${p.referralCode || '—'}<br><button class="btn ${p.blocked ? 'green' : 'red'}" onclick="adminBlock(${p.id},${!p.blocked})">${p.blocked ? 'Desbloquear' : 'Bloquear'}</button> <button class="btn" onclick="flagPassenger(${p.id},${!p.flagged})">${p.flagged ? 'Desmarcar suspeito' : 'Marcar suspeito'}</button></div>`).join('')
    || '<p class="mut">Nenhum passageiro encontrado.</p>';
}
function renderAdminRides() {
  if (!overview) return;
  const q = ($('admin-rides-search') ? $('admin-rides-search').value : '').toLowerCase();
  const status = $('admin-rides-status') ? $('admin-rides-status').value : '';
  const onlineDrivers = overview.drivers.filter(d => d.online && d.status === 'approved');
  const list = overview.rides.filter(r =>
    (!status || r.status === status) &&
    (!q || [r.id, r.fromLabel, r.toLabel, r.payment, r.status].join(' ').toLowerCase().includes(q)));
  $('admin-rides').innerHTML = list.slice(0, 50).map(r => {
    const waiting = ['requesting', 'searching'].includes(r.status);
    const dispatch = waiting ? `<div class="dispatch-row">
        <select id="dispatch-driver-${r.id}" aria-label="Motorista para despacho manual">
          ${onlineDrivers.map(d => `<option value="${d.id}">${d.name} • ${d.carModel} • ${d.plate}</option>`).join('') || '<option value="">Nenhum motorista online</option>'}
        </select>
        <button class="btn green" onclick="dispatchManual(${r.id})">Despachar manualmente</button></div>` : '';
    return `<div class="card admin-ride-card"><div class="row between"><b>Corrida #${r.id}</b>${statusPill(r.status)}</div> ${BRL(r.fareCents)} • ${r.distanceKm.toFixed(1)} km • ${r.durationMin} min • ${paymentLabel(r.payment)}${r.scheduledFor ? ' • agendada p/ ' + r.scheduledFor : ''}${r.thirdPartyName ? ' • p/ ' + r.thirdPartyName : ''}${r.cancelReason ? ' • cancelada: ' + r.cancelReason : ''}${r.responseMs ? ' • resposta em ' + (r.responseMs / 1000).toFixed(1) + 's' : ''}<br><div class="ride-route-line">${escHtml(r.fromLabel)} → ${escHtml(r.toLabel)}</div>${r.status === 'completed' && !r.refunded ? `<button class="btn" onclick="refundRide(${r.id})">Estornar (devolver crédito)</button>` : r.refunded ? 'Estornada: ' + BRL(r.refundCents) : ''}${dispatch}</div>`;
  }).join('') || '<p class="mut">Nenhuma corrida encontrada.</p>';
}
async function dispatchManual(rideId_) {
  const sel = $('dispatch-driver-' + rideId_);
  const driverId = sel ? +sel.value : 0;
  if (!driverId) return toast('Nenhum motorista online para despachar.');
  try {
    await api(`/api/admin/rides/${rideId_}/dispatch-manual`, 'POST', { driverId });
    toast('Corrida #' + rideId_ + ' despachada manualmente!');
    refreshAdmin();
  } catch (e) { toast(e.message); }
}
async function saveCategory(id) {
  try {
    await api('/api/admin/categories', 'POST', {
      id, categoryId: id,
      multiplier: +$('cat-mult-' + id).value,
      active: $('cat-active-' + id).checked
    });
    toast('Categoria salva!');
    refreshAdmin();
  } catch (e) { toast(e.message); }
}
async function sendBroadcast() {
  const audience = $('broadcast-audience').value;
  const text = $('broadcast-text').value.trim();
  if (!text) return toast('Digite o texto do aviso.');
  try {
    await api('/api/admin/broadcast', 'POST', { audience, text, message: text });
    $('broadcast-text').value = '';
    toast('Aviso enviado para ' + (audience === 'all' ? 'todos' : audience === 'drivers' ? 'motoristas' : 'passageiros') + '!');
  } catch (e) { toast(e.message); }
}
async function exportAdminCSV(kind) {
  try {
    const headers = {};
    if (adminPassword) headers['X-Admin-Password'] = adminPassword;
    const r = await fetch('/api/admin/export?kind=' + encodeURIComponent(kind), { headers });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.error || ('Erro ' + r.status));
    }
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'via-' + kind + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('CSV de ' + kind + ' exportado!');
  } catch (e) { toast(e.message); }
}

// ---------- tempo real: SSE por papel + notificações do navegador ----------
// Apps separados: /passageiro, /motorista, /admin (backend injeta window.__VIA_APP__).
function routedApp() {
  if (window.__VIA_APP__) return window.__VIA_APP__;
  const seg = location.pathname.split('/').filter(Boolean)[0];
  if (seg === 'passageiro') return 'passenger';
  if (seg === 'motorista') return 'driver';
  if (seg === 'admin') return 'admin';
  return null;
}
function scheduleSseRefresh() {
  clearTimeout(ssePollTimer);
  ssePollTimer = setTimeout(() => { poll(); }, 250);
}
function connectSSE(sseRole, id) {
  const key = sseRole + ':' + id;
  if (sseSource && sseKey === key) return;
  disconnectSSE();
  if (!window.EventSource) return; // sem SSE: polling de reserva continua
  sseKey = key;
  try {
    sseSource = new EventSource('/api/events?role=' + encodeURIComponent(sseRole) + '&id=' + encodeURIComponent(id));
  } catch { sseSource = null; return; }
  const onEvent = type => ev => {
    let data = {};
    try { data = JSON.parse(ev.data || '{}'); } catch { data = { text: ev.data }; }
    const text = data.text || data.message || data.title || '';
    if (type === 'offer') {
      startOfferRingtone(data.offerId ?? data.id ?? 'sse'); // toque em loop até aceitar/recusar/expirar
      if (data.fareCents) speakText('Nova corrida, ' + BRL(data.fareCents).replace('R$', 'reais') + (data.etaMin ? ', ' + Math.round(data.etaMin) + ' minutos até o passageiro' : '') + '. Toque em aceitar ou diga aceitar.');
      showBrowserNotification('Nova corrida no Via!', text || 'Você recebeu uma oferta de corrida em Boituva.');
      toast(text || 'Nova oferta de corrida!');
    } else if (type === 'broadcast' || type === 'notification') {
      toast(text || 'Nova notificação');
      showBrowserNotification('Via', text || 'Nova notificação');
      if (appMode === 'passenger') loadPaxNotif();
      if (appMode === 'driver') loadDrvNotif();
    } else if (type === 'safety') {
      toast('Checagem de segurança: ' + (data.detail || 'verifique a corrida'));
      showBrowserNotification('Via — segurança', data.detail || 'Checagem de segurança');
    } else if (type === 'chat') {
      toast('Nova mensagem no chat da corrida');
    } else if (type === 'ride' && text) {
      toast(text);
    }
    if (type === 'position') pollLive();
    if (appMode === 'admin') { clearTimeout(sseAdminTimer); sseAdminTimer = setTimeout(refreshAdmin, 1000); }
    scheduleSseRefresh(); // dispara poll() existente: ofertas, corrida, chat, live
  };
  ['offer', 'ride', 'chat', 'notification', 'position', 'broadcast', 'safety'].forEach(t =>
    sseSource.addEventListener(t, onEvent(t)));
  sseSource.onmessage = onEvent('message');
  sseSource.onopen = () => { sseBackoffMs = 1000; flushOfflineQueue(); };
  sseSource.onerror = () => {
    // Reconexão manual com backoff exponencial (polling cobre o intervalo).
    const role2 = sseRole, id2 = id;
    try { sseSource.close(); } catch {}
    sseSource = null; sseKey = '';
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = setTimeout(() => connectSSE(role2, id2), sseBackoffMs);
    sseBackoffMs = Math.min(30000, sseBackoffMs * 2);
  };
}
function disconnectSSE() {
  if (sseSource) { try { sseSource.close(); } catch {} }
  sseSource = null; sseKey = '';
}
function showBrowserNotification(title, body) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    new Notification(title, { body, icon: '/icon-192.png', tag: 'via-offer' });
  } catch {}
}
async function requestNotifications() {
  if (!('Notification' in window)) return toast('Este navegador não suporta notificações.');
  try {
    const perm = await Notification.requestPermission();
    updateNotifStatus();
    toast(perm === 'granted' ? 'Notificações ativadas!' : 'Permissão de notificação não concedida.');
    if (perm === 'granted') showBrowserNotification('Via', 'Notificações ativadas — você será avisado das corridas.');
  } catch { toast('Não foi possível ativar as notificações.'); }
}
function updateNotifStatus() {
  const txt = !('Notification' in window) ? 'Notificações não suportadas neste navegador.'
    : Notification.permission === 'granted' ? 'Notificações ativadas neste aparelho.'
    : Notification.permission === 'denied' ? 'Notificações bloqueadas — libere nas configurações do navegador.'
    : 'Ative para ser avisado de ofertas e corridas mesmo com a tela apagada.';
  if ($('pax-notif-status')) $('pax-notif-status').textContent = txt;
  if ($('drv-notif-status')) $('drv-notif-status').textContent = txt;
}

// ---------- v8: gorjeta, escudo de segurança, áudio, fila, operação ----------
async function tipRide(id, amountCents) {
  try {
    const r = await api(`/api/rides/${id}/tip`, 'POST', { amountCents, method: $('pay-method') ? $('pay-method').value : 'pix' });
    toast('Gorjeta de ' + BRL(amountCents) + ' enviada ao motorista!');
  } catch (e) { toast(e.message); }
}
async function openSafetyToolkit() {
  const box = $('safety-toolkit'); if (!box) return;
  if (!rideId) { box.innerHTML = '<div class="card">O escudo de segurança fica ativo durante a corrida: compartilhar ao vivo, emergência, contatos e gravação de áudio.</div>'; box.classList.toggle('hidden'); return; }
  try {
    const s = await api(`/api/rides/${rideId}/safety`);
    box.innerHTML = `<div class="card safety-card"><h3>${icon('shield')} Segurança da corrida #${s.rideId}</h3>
      <p>${s.driver ? '<b>' + s.driver.name + '</b> • ' + s.driver.carModel + ' • <span class="plate-badge">' + s.driver.plate + '</span>' : 'Procurando motorista'}<br>
      ${s.fromLabel || ''} → ${s.toLabel || ''}<br>Código de embarque: <b>${s.boardingCode}</b></p>
      <div class="row"><button class="btn" onclick="shareRide()">Compartilhar ao vivo</button>
      <a class="btn red" href="tel:190">190 Polícia</a><a class="btn red" href="tel:192">192 SAMU</a></div>
      <div class="row"><button class="btn" id="audio-btn" onclick="toggleAudioRecord()">Gravar áudio da corrida</button></div>
      <p class="mut" id="audio-note">O áudio fica guardado no seu aparelho. Registramos só que foi gravado.</p>
      ${s.trustedContacts && s.trustedContacts.length ? '<p>Contatos de confiança: ' + s.trustedContacts.map(c => c.name).join(', ') + '</p>' : ''}
      ${(s.alerts || []).map(a => `<div class="safety-alert">${icon('alert')} ${a.detail}</div>`).join('')}
      <button class="btn ghost" onclick="document.getElementById('safety-toolkit').classList.add('hidden')">Fechar</button></div>`;
    box.classList.remove('hidden');
  } catch (e) { toast(e.message); }
}
let mediaRecorder = null, audioChunks = [], audioStartedAt = 0;
async function toggleAudioRecord() {
  const btn = $('audio-btn');
  if (mediaRecorder && mediaRecorder.state === 'recording') { mediaRecorder.stop(); return; }
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast('Gravação de áudio não suportada neste aparelho.');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = []; audioStartedAt = Date.now();
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = e => { if (e.data.size) audioChunks.push(e.data); };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      const url = URL.createObjectURL(blob);
      const note = $('audio-note');
      if (note) note.innerHTML = 'Áudio gravado neste aparelho. <a href="' + url + '" download="via-corrida-' + rideId + '.webm">Baixar gravação</a>';
      if (btn) btn.textContent = 'Gravar áudio da corrida';
      try { await api(`/api/rides/${rideId}/audio-record`, 'POST', { role, userId: role === 'driver' ? driver.id : passenger.id, durationSec: (Date.now() - audioStartedAt) / 1000, sizeBytes: blob.size }); } catch {}
    };
    mediaRecorder.start();
    if (btn) btn.textContent = 'Parar gravação';
    toast('Gravando áudio da corrida neste aparelho…');
  } catch { toast('Permita o microfone para gravar.'); }
}
async function joinQueue(leave) {
  if (!driver) return;
  try {
    const q = await api(`/api/drivers/${driver.id}/queue`, 'POST', leave ? { leave: true } : { lat: myPos ? myPos.lat : driver.lat, lng: myPos ? myPos.lng : driver.lng });
    toast(leave ? 'Você saiu da fila.' : 'Você entrou na fila de ' + q.zoneName + ' — posição ' + q.position + ' de ' + q.size + '.');
    loadEarnings();
  } catch (e) { toast(e.message); }
}
async function loadAdminOperations() {
  const box = $('admin-operations'); if (!box) return;
  try {
    const o = await api('/api/admin/operations'); renderAdminSummary(o.summary);
    box.innerHTML = `<div class="stat-grid">
      <div class="stat-card"><div class="stat-label">Match médio</div><div class="stat-value">${o.avgMatchSec != null ? o.avgMatchSec + 's' : '—'}</div><div class="stat-sub">${o.matches} despachos</div></div>
      <div class="stat-card"><div class="stat-label">Aceitação</div><div class="stat-value">${o.acceptanceRate}%</div><div class="stat-sub">cancelamento ${o.cancellationRate}%</div></div>
      <div class="stat-card"><div class="stat-label">Erro de ETA</div><div class="stat-value">${o.etaErrorMin != null ? o.etaErrorMin + ' min' : '—'}</div><div class="stat-sub">fator ${o.etaFactor.factor}x (${o.etaSamples} amostras)</div></div>
      <div class="stat-card"><div class="stat-label">Online agora</div><div class="stat-value">${o.driversOnline}</div><div class="stat-sub">fila: ${o.queue.size} em ${o.queue.zoneName}</div></div></div>
      <p>Corridas por estado: ${Object.entries(o.ridesByState).map(([k,v]) => k + ' ' + v).join(' • ') || 'nenhuma'}</p>
      <h4>Dinâmico por zona</h4>${o.surgeZones.filter(z=>z.multiplier>100).map(z=>`<div class="card">Zona ${z.cellKey}: <b>${z.label}</b> • demanda ${z.demand} / oferta ${z.supply}</div>`).join('') || '<p class="mut">Sem dinâmico ativo.</p>'}
      <h4>Alertas de segurança (RideCheck)</h4>${o.safetyAlerts.map(a=>`<div class="card safety-alert">${icon('shield')} Corrida #${a.rideId || '—'}: ${a.detail}<br><span class="mut">${a.createdAt}</span></div>`).join('') || '<p class="mut">Nenhum alerta.</p>'}
      <h4>Decisões de matching (por que este motorista)</h4>${o.matchLog.slice(0,10).map(m=>`<div class="card">Corrida #${m.rideId} → motorista ${m.driverId || '—'}<br><span class="mut">${m.reason || ''}</span></div>`).join('') || '<p class="mut">Sem despachos ainda.</p>'}`;
  } catch {}
}


// ============================================================
// v9 — MÁXIMO: mapa livre, voz, navegação interna, previsão,
// rotas alternativas, embarque inteligente, acessibilidade.
// ============================================================
// ---- barra compacta da corrida ativa (mapa livre) ----
function setRideSheetExpanded(who, expanded) {
  const el = who === 'driver' ? $('drv-active') : $('pax-live');
  if (!el) return;
  el.classList.toggle('expanded', !!expanded);
  el.classList.toggle('collapsed', !expanded);
  el.setAttribute('aria-expanded', expanded ? 'true' : 'false');
}
function toggleRideSheet(who) {
  const el = who === 'driver' ? $('drv-active') : $('pax-live');
  if (!el) return;
  setRideSheetExpanded(who, !el.classList.contains('expanded'));
}
function updateDriverCompact(active) {
  const line = $('drv-compact-line'), eta = $('drv-compact-eta'),
        btn = $('drv-next-action'), code = $('board-code-compact');
  if (!line || !btn) return;
  const targetLabel = active.status === 'in_progress' ? active.toLabel : active.fromLabel;
  line.textContent = BRL(active.fareCents) + ' • ' + (targetLabel || '') +
    (active.assistanceFlag ? ' • ' + escHtml(active.assistanceFlag) : '');
  if (eta && !lastLive) eta.textContent = STATUS_LABEL[active.status] || 'Corrida ativa';
  if (active.status === 'accepted') { btn.textContent = 'Cheguei'; btn.className = 'btn black ride-next-action'; }
  else if (active.status === 'arrived') { btn.textContent = 'Iniciar viagem'; btn.className = 'btn black ride-next-action'; }
  else if (active.status === 'in_progress') { btn.textContent = 'Finalizar'; btn.className = 'btn green ride-next-action'; }
  if (code) code.classList.toggle('hidden', active.status !== 'arrived');
}
function driverNextAction() {
  const st = window.__drvActiveStatus;
  if (st === 'accepted') return arrivedRide();
  if (st === 'arrived') {
    const compact = $('board-code-compact'), full = $('board-code');
    const val = (compact && compact.value.trim()) || (full && full.value.trim());
    if (!val) { // sem código: expande e foca — nunca tampa o mapa sem necessidade
      setRideSheetExpanded('driver', true);
      toast('Peça o código de 4 dígitos ao passageiro.');
      if (compact) compact.focus();
      return;
    }
    if (full) full.value = val;
    return startRide();
  }
  if (st === 'in_progress') return completeRide();
  setRideSheetExpanded('driver', true);
}
// ---- banner de navegação + velocímetro ----
let lastSpokenInstruction = '';
function maneuverArrow(step) {
  if (!step) return '↑';
  const mod = step.modifier || '', type = step.maneuverType || '';
  if (type === 'arrive') return '◎';
  if (mod.includes('left')) return mod.includes('slight') ? '↖' : '←';
  if (mod.includes('right')) return mod.includes('slight') ? '↗' : '→';
  if (mod === 'uturn') return '↩';
  return '↑';
}
function hideNavBanner() {
  const b = $('nav-banner'), sp = $('speedometer');
  if (b) b.classList.add('hidden');
  if (sp) sp.classList.add('hidden');
  lastSpokenInstruction = '';
}
function updateNavBanner(live) {
  const b = $('nav-banner'), sp = $('speedometer');
  if (role !== 'driver' || !b || !live || !live.navigation || !live.navigation.nextStep ||
      !['enroute','arriving','arrived','in_progress'].includes(live.ride.state)) {
    if (b) b.classList.add('hidden');
    if (sp && role !== 'driver') sp.classList.add('hidden');
    return;
  }
  const step = live.navigation.nextStep;
  const dist = live.navigation.distanceToTurnM;
  b.innerHTML = '<span class="nav-arrow" aria-hidden="true">' + maneuverArrow(step) + '</span>'
    + '<span class="nav-dist">' + fmtDist(dist) + '</span>'
    + '<span class="nav-text">' + step.instruction
    + '<small>' + (live.target && live.target.kind === 'pickup' ? 'a caminho do embarque' : 'a caminho do destino')
    + (live.etaMin != null ? ' • ' + live.etaMin + ' min' : '') + '</small></span>';
  b.classList.remove('hidden');
  // Guia por voz da instrução (só motorista, se ligado, sem repetir a mesma)
  if (role === 'driver' && dist != null && dist <= 250 && step.instruction !== lastSpokenInstruction) {
    lastSpokenInstruction = step.instruction;
    speakText('Em ' + fmtDist(dist) + ', ' + step.instruction);
  }
  if (sp && role === 'driver') {
    const kmh = live.navigation.speedKmh != null ? Math.round(live.navigation.speedKmh)
      : (live.driver && live.driver.speedKmh != null ? Math.round(live.driver.speedKmh) : null);
    if (kmh != null) {
      sp.innerHTML = '<b>' + kmh + '</b><small>km/h</small>';
      sp.classList.toggle('over', kmh > (live.navigation.speedLimitKmh || 80));
      sp.classList.remove('hidden');
    }
  }
}
// ---- voz: comandos PT-BR + avisos falados + destino por voz ----
function normalizeVoice(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}
function parseVoiceCommand(text) {
  const t = normalizeVoice(text);
  if (!t) return null;
  if (/\b(aceitar|aceita|pegar a corrida|quero a corrida)\b/.test(t)) return 'accept';
  if (/\b(recusar|recusa|rejeitar|nao quero)\b/.test(t)) return 'reject';
  if (/\b(cheguei|estou aqui|chegando no embarque)\b/.test(t)) return 'arrived';
  if (/\b(iniciar|inicia|comecar|comeca|vamos|partiu)\b/.test(t)) return 'start';
  if (/\b(finalizar|finaliza|concluir|conclui|encerrar|terminei)\b/.test(t)) return 'complete';
  if (/\b(navegar|navegacao|abrir mapa|waze|google maps)\b/.test(t)) return 'navigate';
  if (/\b(cancelar|cancela)\b/.test(t)) return 'cancel';
  return null;
}
function voiceSettingsOn(kind) {
  if (role === 'driver') return kind === 'commands' ? driverSettings.voiceCommands !== false : driverSettings.voiceAlerts !== false;
  const a = accessibilitySettings();
  return a.voiceAlerts !== false;
}
function speakText(text) {
  try {
    if (!voiceSettingsOn('alerts') || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'pt-BR'; u.rate = 1.02;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch {}
}
let voiceRecognition = null;
function startVoiceRecognition(onText, label) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Comando de voz não suportado neste navegador. Use os botões — tudo continua funcionando.'); return false; }
  try {
    if (voiceRecognition) voiceRecognition.stop();
    voiceRecognition = new SR();
    voiceRecognition.lang = 'pt-BR';
    voiceRecognition.interimResults = false;
    voiceRecognition.maxAlternatives = 1;
    toast(label || 'Ouvindo… fale agora.');
    document.body.classList.add('voice-listening');
    voiceRecognition.onresult = ev => {
      const text = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : '';
      document.body.classList.remove('voice-listening');
      if (text) onText(text);
    };
    voiceRecognition.onerror = () => { document.body.classList.remove('voice-listening'); toast('Não consegui ouvir. Tente de novo ou use os botões.'); };
    voiceRecognition.onend = () => document.body.classList.remove('voice-listening');
    voiceRecognition.start();
    return true;
  } catch { document.body.classList.remove('voice-listening'); return false; }
}
function startVoiceCommands() {
  if (!voiceSettingsOn('commands')) return toast('Comandos de voz desligados nas configurações.');
  startVoiceRecognition(text => {
    const cmd = parseVoiceCommand(text);
    toast('Você disse: "' + text + '"' + (cmd ? '' : ' — comando não reconhecido.'));
    if (!cmd) return;
    const offerBtn = document.querySelector('.offer-accept');
    const declineBtn = document.querySelector('.offer-decline');
    if (cmd === 'accept' && offerBtn) offerBtn.click();
    else if (cmd === 'reject' && declineBtn) declineBtn.click();
    else if (cmd === 'arrived') arrivedRide();
    else if (cmd === 'start') driverNextAction();
    else if (cmd === 'complete') completeRide();
    else if (cmd === 'navigate') { const n = $('drv-nav'); if (n) window.open(n.href, '_blank'); }
    else if (cmd === 'cancel') { setRideSheetExpanded('driver', true); toast('Para cancelar, confirme no painel expandido (segurança).'); }
  }, 'Ouvindo comando: aceitar, recusar, cheguei, iniciar, finalizar ou navegar.');
}
function voiceDestination() {
  startVoiceRecognition(text => {
    const clean = text.replace(/^(quero ir para|me leva para|para|destino)\s+/i, '').trim();
    const input = $('dest-input');
    if (input) { input.value = clean; input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); }
    toast('Destino por voz: ' + clean);
  }, 'Ouvindo o destino… fale o endereço ou lugar.');
}
// ---- acessibilidade ----
function accessibilitySettings() {
  try { return JSON.parse(localStorage.getItem('via_accessibility') || '{}'); } catch { return {}; }
}
function applyAccessibility() {
  const a = accessibilitySettings();
  document.body.classList.toggle('large-text', !!a.largeText);
  document.body.classList.toggle('high-contrast', !!a.highContrast);
  [['set-large-text', a.largeText], ['set-large-text-drv', a.largeText],
   ['set-high-contrast', a.highContrast], ['set-high-contrast-drv', a.highContrast],
   ['set-voice-alerts', a.voiceAlerts !== false]].forEach(([id, v]) => { if ($(id)) $(id).checked = !!v; });
}
function saveAccessibility() {
  const a = {
    largeText: !!(( $('set-large-text') && $('set-large-text').checked) || ($('set-large-text-drv') && $('set-large-text-drv').checked)),
    highContrast: !!(( $('set-high-contrast') && $('set-high-contrast').checked) || ($('set-high-contrast-drv') && $('set-high-contrast-drv').checked)),
    voiceAlerts: $('set-voice-alerts') ? $('set-voice-alerts').checked : true
  };
  localStorage.setItem('via_accessibility', JSON.stringify(a));
  applyAccessibility();
  toast('Acessibilidade salva neste aparelho.');
}
// ---- rotas alternativas + embarque inteligente + dica de surge ----
let selectedAlternative = null;
function renderRouteAlternatives(q) {
  const box = $('route-alternatives'); if (!box) return;
  const alts = (q && q.routeAlternatives) || [];
  if (alts.length < 2) { box.innerHTML = ''; selectedAlternative = null; return; }
  if (!selectedAlternative || !alts.some(a => a.id === selectedAlternative.id)) selectedAlternative = alts[0];
  const catId = selectedCat ? selectedCat.id : (q.categories && q.categories[0] ? q.categories[0].id : 1);
  box.innerHTML = '<h3 class="mini-title">Rotas alternativas</h3>' + alts.map(a =>
    `<button type="button" class="alt-route ${selectedAlternative && selectedAlternative.id === a.id ? 'selected' : ''}" onclick="selectAlternative('${a.id}')" aria-label="${a.label}, ${a.distanceKm.toFixed(1)} quilômetros, ${a.durationMin} minutos">
      <span class="grow"><b>${a.label}</b><span class="mut">${a.distanceKm.toFixed(1).replace('.', ',')} km • ~${a.durationMin} min</span></span>
      <span class="alt-price">${a.fareByCategory && a.fareByCategory[catId] ? BRL(a.fareByCategory[catId]) : ''}</span></button>`).join('');
}
function selectAlternative(id) {
  const alts = (quoteInfo && quoteInfo.routeAlternatives) || [];
  const alt = alts.find(a => a.id === id);
  if (!alt) return;
  selectedAlternative = alt;
  if (alt.geometry) setTripRouteData(alt.geometry);
  renderRouteAlternatives(quoteInfo);
  toast('Rota escolhida: ' + alt.label + ' (' + alt.distanceKm.toFixed(1).replace('.', ',') + ' km). Preço recalculado ao confirmar.');
  if ($('category-picker') && !$('category-picker').classList.contains('hidden')) showCategories();
}
async function loadPickupSuggestions() {
  const box = $('pickup-suggestions');
  if (!box || !from) return;
  try {
    const r = await api('/api/pickup-suggestions?lat=' + from.lat + '&lng=' + from.lng);
    const sug = (r.suggestions || [])[0];
    if (!sug) { box.innerHTML = ''; return; }
    window.__pickupSuggestion = sug;
    box.innerHTML = `<div class="pickup-sug"><span class="grow"><b>Embarque inteligente:</b> ${sug.label}<br>${sug.guidance}</span>
      <button type="button" class="btn green" onclick="usePickupSuggestion()">Usar este ponto</button></div>`;
  } catch { box.innerHTML = ''; }
}
function usePickupSuggestion() {
  const sug = window.__pickupSuggestion;
  if (!sug) return;
  setFrom(sug.lat, sug.lng, sug.label);
  toast('Ponto de embarque ajustado para a rua. ' + sug.guidance);
}
function renderSurgeHint(q) {
  const box = $('surge-hint'); if (!box) return;
  const hint = q && q.surgeHint;
  box.innerHTML = hint && hint.multiplier > 100
    ? '<div class="surge-hint">' + hint.text + '</div>' : '';
}
// ---- previsão / onde ganhar mais (motorista) ----
function renderDriverForecast(e) {
  const box = $('drv-v9-forecast'); if (!box) return;
  const f = e && e.forecast;
  if (!f) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="forecast-card"><b>Onde ganhar mais agora</b>
    <p>${f.recommendation || 'Fique perto do Centro.'}</p>
    <div class="forecast-hours">${(f.next3Hours || []).map(h =>
      `<div class="forecast-hour"><small>${h.label}</small><b>${h.surgeLabel}</b><small>demanda ${h.demandLevel}<br>~${h.expectedRides} pedidos</small></div>`).join('')}</div>
    ${f.goalOptimizer ? '<p>' + f.goalOptimizer.text + '</p>' : ''}
    ${(f.weather || f.rainFactor != null) ? '<p><b>Clima:</b> ' + escHtml((f.weather && (f.weather.condition || f.weather.description)) || '—') + ((f.weather && (f.weather.tempC ?? f.weather.temperature) != null) ? ' • ' + Math.round(f.weather.tempC ?? f.weather.temperature) + ' °C' : '') + (f.rainFactor != null ? ' • fator de chuva ' + Number(f.rainFactor).toFixed(2).replace('.', ',') + 'x na demanda' : '') + '</p>' : ''}
    <p class="mut" style="color:#9a9a9a">Previsão por ${f.basis}.</p></div>`;
}
// ---- resumo inteligente do admin ----
function renderAdminSummary(summary) {
  const box = $('admin-summary'); if (!box || !summary) return;
  box.innerHTML = `<div class="card"><b>${summary.summaryText}</b>
    <div class="stat-grid" style="margin-top:10px">
      <div class="stat-card"><div class="stat-label">Hoje</div><div class="stat-value">${summary.rides}</div><div class="stat-sub">${summary.completed} concluídas • ${summary.cancelled} canceladas</div></div>
      <div class="stat-card"><div class="stat-label">Faturamento</div><div class="stat-value">${BRL(summary.revenueCents)}</div><div class="stat-sub">comissão ${BRL(summary.commissionCents)}</div></div>
      <div class="stat-card"><div class="stat-label">Match médio</div><div class="stat-value">${summary.avgMatchSec != null ? summary.avgMatchSec + 's' : '—'}</div><div class="stat-sub">${summary.matches} despachos</div></div>
      <div class="stat-card"><div class="stat-label">Alertas</div><div class="stat-value">${summary.safetyAlerts.length + summary.fraudFlags.length}</div><div class="stat-sub">segurança + antifraude</div></div>
    </div>
    ${summary.anomalies.length ? '<h4>Anomalias para olhar</h4>' + summary.anomalies.map(a => '<div class="safety-alert">' + a + '</div>').join('') : '<p class="mut">Nenhuma anomalia hoje.</p>'}
    ${summary.riskRides.length ? '<h4>Corridas de risco</h4>' + summary.riskRides.slice(0,5).map(r =>
      '<div class="card">#' + r.id + ' <span class="risk-pill risk-' + (r.riskLevel === 'alto' ? 'alto' : 'medio') + '">risco ' + r.riskScore + ' (' + r.riskLevel + ')</span> ' + BRL(r.fareCents) + ' • ' + r.payment + '<br><span class="mut">' + (r.riskReasons || []).join('; ') + '</span></div>').join('') : ''}
    ${summary.fraudFlags.length ? '<h4>Sinais antifraude</h4>' + summary.fraudFlags.slice(0,5).map(f =>
      '<div class="card safety-alert">Motorista #' + (f.driverId || '—') + ': ' + f.detail + '</div>').join('') : ''}
    ${summary.topDrivers.length ? '<p>Top motoristas hoje: ' + summary.topDrivers.filter(d=>d.rides>0).map(d => '<b>' + d.name + '</b> (' + d.rides + ' • ' + BRL(d.revenueCents) + ')').join(', ') + '</p>' : ''}
  </div>`;
}
async function exportAdminSummary() {
  try {
    const r = await fetch('/api/admin/summary?format=csv');
    if (!r.ok) throw new Error('Erro ' + r.status);
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'via-resumo-dia.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('Resumo do dia exportado!');
  } catch (e) { toast(e.message); }
}

// ---------- inicialização v5 (apps separados por rota) ----------
(function initViaV5() {
  initMap();
  applyAccessibility();
  updateFollowBtn(); updateOnlineBanner();
  applyPassenger();
  applyDriver();
  refreshOverview().then(() => { renderWalletCoupons(); updateDriverDemand(); }).catch(() => {});
  api('/api/admin/status').then(s => {
    $('admin-lock-note').textContent = s.protected
      ? 'Painel admin protegido por senha do servidor (ADMIN_PASSWORD). Digite a senha acima.'
      : 'Painel admin aberto (nenhuma senha configurada no servidor). Para proteger, defina ADMIN_PASSWORD no Railway.';
  }).catch(() => {});
  const app = routedApp();
  if (app) {
    // /passageiro, /motorista ou /admin: abre direto naquele app, sem abas dos outros.
    setAppMode(app);
  } else {
    // Raiz /: tela de entrada com os três acessos (destaca o último app usado).
    showEntry();
    const last = localStorage.getItem('via_app_mode');
    const badge = document.getElementById('entry-last-' + last);
    if (badge) badge.classList.remove('hidden');
  }
  pollTimer = setInterval(poll, 2500); poll(); // polling de reserva do SSE
  if ('serviceWorker' in navigator) {
    if (app === 'passenger') navigator.serviceWorker.register('/passageiro/sw.js', { scope: '/passageiro' }).catch(() => {});
    else if (app === 'driver') navigator.serviceWorker.register('/motorista/sw.js', { scope: '/motorista' }).catch(() => {});
    else if (app === 'admin') navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin' }).catch(() => {});
    else navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();

// ================= v10: zero erros, layout premium, mais tecnologia =================
let __viaErrAt = 0;
function reportClientError(message, source, line, col, stack) {
  const t = Date.now(); if (t - __viaErrAt < 5000) return; __viaErrAt = t;
  try { fetch('/api/client-error', { method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ message:String(message||'erro').slice(0,500), source:String(source||'').slice(0,300),
      line:line||null, col:col||null, stack:String(stack||'').slice(0,2000), appMode:appMode||role }) }).catch(()=>{}); } catch {}
}
window.addEventListener('error', e => { reportClientError(e.message, e.filename, e.lineno, e.colno, e.error && e.error.stack); });
window.addEventListener('unhandledrejection', e => { reportClientError('Promise: ' + (e.reason && e.reason.message || e.reason), '', 0, 0, e.reason && e.reason.stack); });

// ---- i18n PT-BR / EN / ES (telas principais) ----
const VIA_I18N = {
  pt:{where:'Para onde?',home:'Início',activity:'Atividade',wallet:'Carteira',account:'Conta',earnings:'Ganhos',inbox:'Caixa de entrada',assistant:'Assistente Via',delivery:'Via Entregas',call:'Ligar no app',theme:'Tema',language:'Idioma',loyalty:'Fidelidade Via',points:'pontos',send:'Enviar',close:'Fechar'},
  en:{where:'Where to?',home:'Home',activity:'Activity',wallet:'Wallet',account:'Account',earnings:'Earnings',inbox:'Inbox',assistant:'Via Assistant',delivery:'Via Delivery',call:'In-app call',theme:'Theme',language:'Language',loyalty:'Via Loyalty',points:'points',send:'Send',close:'Close'},
  es:{where:'¿A dónde?',home:'Inicio',activity:'Actividad',wallet:'Billetera',account:'Cuenta',earnings:'Ganancias',inbox:'Bandeja de entrada',assistant:'Asistente Via',delivery:'Via Entregas',call:'Llamar en la app',theme:'Tema',language:'Idioma',loyalty:'Fidelidad Via',points:'puntos',send:'Enviar',close:'Cerrar'}
};
let viaLang = localStorage.getItem('via_lang') || 'pt';
function t10(k){ return (VIA_I18N[viaLang] || VIA_I18N.pt)[k] || VIA_I18N.pt[k] || k; }
function setViaLang(lang){ viaLang = VIA_I18N[lang] ? lang : 'pt'; localStorage.setItem('via_lang', viaLang);
  document.documentElement.lang = viaLang === 'pt' ? 'pt-BR' : viaLang;
  const map = {'Para onde?':t10('where'),'Where to?':t10('where'),'¿A dónde?':t10('where'),
    'Início':t10('home'),'Home':t10('home'),'Inicio':t10('home'),'Atividade':t10('activity'),'Activity':t10('activity'),'Actividad':t10('activity'),
    'Carteira':t10('wallet'),'Wallet':t10('wallet'),'Billetera':t10('wallet'),'Conta':t10('account'),'Account':t10('account'),'Cuenta':t10('account'),
    'Ganhos':t10('earnings'),'Earnings':t10('earnings'),'Ganancias':t10('earnings')};
  document.querySelectorAll('.bottomnav button,.where-bar span,h2').forEach(el=>{
    el.childNodes.forEach(n=>{ if(n.nodeType===3 && map[n.textContent.trim()]) n.textContent = n.textContent.replace(n.textContent.trim(), map[n.textContent.trim()]); });
  });
  const sel=$('via-lang-select'); if(sel) sel.value=viaLang;
  toast(viaLang==='en'?'Language: English':viaLang==='es'?'Idioma: Español':'Idioma: Português');
}
function toggleViaTheme(){ const dark=document.body.classList.toggle('via-dark'); localStorage.setItem('via_theme',dark?'dark':'light'); toast(dark?'Tema escuro ligado':'Tema claro ligado'); }
function animateCount(el,target){ if(!el||!Number.isFinite(target))return; const start=performance.now(),from=0;
  const step=now=>{const p=Math.min(1,(now-start)/700);el.textContent=Math.round(from+(target-from)*(1-Math.pow(1-p,3))).toLocaleString('pt-BR');if(p<1)requestAnimationFrame(step);};
  requestAnimationFrame(step); }

// ---- foto comprimida no aparelho (avatar/veículo/comprovação) ----
function compressImageFile(file,maxSide=512,quality=.82){return new Promise((resolve,reject)=>{
  if(!file||!/^image\//.test(file.type))return reject(new Error('Escolha uma imagem.'));
  const img=new Image(),url=URL.createObjectURL(file);
  img.onload=()=>{try{const scale=Math.min(1,maxSide/Math.max(img.width,img.height));
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);
    const dataUrl=c.toDataURL('image/jpeg',quality);
    resolve({dataBase64:dataUrl.split(',')[1],mimeType:'image/jpeg',bytes:Math.round(dataUrl.length*3/4)});}catch(e){reject(e);}};
  img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('Não consegui ler essa foto.'));};img.src=url;});}
async function uploadAvatar(roleName,input){try{const file=input.files&&input.files[0];if(!file)return;
  const photo=await compressImageFile(file,384,.82);const me=roleName==='driver'?driver:passenger;
  if(!me||!me.id)throw new Error('Entre na conta primeiro.');
  const r=await api('/api/'+(roleName==='driver'?'drivers':'passengers')+'/'+me.id+'/avatar','POST',{photo});
  if(roleName==='driver'){driver=r.account;localStorage.setItem('via_novo_driver',JSON.stringify(driver));applyDriver();}
  else{passenger=r.account;localStorage.setItem('via_novo_passenger',JSON.stringify(passenger));applyPassenger();}
  paintAvatars();toast('Foto atualizada!');}catch(e){toast(e.message);}}
async function uploadVehiclePhoto(input){try{const file=input.files&&input.files[0];if(!file||!driver)return;
  const photo=await compressImageFile(file,720,.82);
  const r=await api('/api/drivers/'+driver.id+'/vehicle','POST',{photo,electric:!!($('via-electric')&&$('via-electric').checked)});
  driver=r.driver;localStorage.setItem('via_novo_driver',JSON.stringify(driver));applyDriver();toast('Foto do veículo atualizada!');}catch(e){toast(e.message);}}
async function saveElectricVehicle(){try{if(!driver)return;const r=await api('/api/drivers/'+driver.id+'/vehicle','POST',{electric:!!$('via-electric').checked});
  driver=r.driver;localStorage.setItem('via_novo_driver',JSON.stringify(driver));toast(driver.electric?'Selo elétrico ligado':'Selo elétrico desligado');}catch(e){toast(e.message);}}
function paintAvatars(){const paint=(id,url,name)=>{const el=$(id);if(!el)return;
  if(url){el.innerHTML='<img class="avatar-img" alt="" src="'+escHtml(url)+'">';}
  else if(name)el.textContent=name.trim().charAt(0).toUpperCase();};
  paint('pax-avatar',passenger&&passenger.avatarUrl,passenger&&passenger.name);
  paint('drv-avatar',driver&&driver.avatarUrl,driver&&driver.name);}

// ---- fidelidade ----
async function loadLoyalty(){const box=$('via-loyalty');if(!box||!passenger||!passenger.id)return;
  try{const l=await api('/api/passengers/'+passenger.id+'/loyalty');
    box.innerHTML='<div class="loyalty-card"><div><small>'+t10('loyalty')+'</small><b>'+escHtml(l.level)+'</b></div>'+
      '<div class="loyalty-points"><b data-count="'+l.points+'">0</b><small>'+t10('points')+'</small></div></div>'+
      '<div class="progress"><span style="width:'+Math.min(100,l.points/Math.max(1,l.nextCouponAt)*100)+'%"></span></div>'+
      '<p class="mut">Faltam '+l.missing+' pontos para um cupom de '+BRL(l.couponCents)+'.</p>';
    animateCount(box.querySelector('[data-count]'),l.points);
  }catch(e){box.innerHTML='<p class="mut">Fidelidade indisponível agora.</p>';}}

// ---- assistente Via ----
function toggleAssistant(force){const p=$('via-assistant-panel');if(!p)return;p.classList.toggle('hidden',force===false?true:force===true?false:undefined);
  if(!p.classList.contains('hidden')){const i=$('via-assistant-input');if(i)i.focus();}}
async function askAssistant(text){const q=(text||($('via-assistant-input')&&$('via-assistant-input').value)||'').trim();if(!q)return;
  const box=$('via-assistant-msgs');box.insertAdjacentHTML('beforeend','<div class="assist-msg me">'+escHtml(q)+'</div>');
  $('via-assistant-input').value='';box.scrollTop=box.scrollHeight;
  try{const me=appMode==='driver'?driver:passenger;
    const r=await api('/api/assistant','POST',{role:appMode==='driver'?'driver':'passenger',userId:me&&me.id,question:q,rideId});
    box.insertAdjacentHTML('beforeend','<div class="assist-msg bot">'+escHtml(r.answer)+'</div>');
    if(r.action==='delivery')setTimeout(openDelivery,600);
  }catch(e){box.insertAdjacentHTML('beforeend','<div class="assist-msg bot">Não consegui responder agora. Use a central de ajuda na Conta.</div>');}
  box.scrollTop=box.scrollHeight;}

// ---- Via Entregas ----
function openDelivery(){if(!passenger||!passenger.id){toast('Entre como passageiro para enviar uma encomenda.');return;}
  const m=$('via-delivery-modal');if(m){m.classList.remove('hidden');
    if(from)$('del-from').value=from.label||'';if(to)$('del-to').value=to.label||'';}}
function closeDelivery(){const m=$('via-delivery-modal');if(m)m.classList.add('hidden');}
async function submitDelivery(){try{
  const fromLabel=$('del-from').value.trim(),toLabel=$('del-to').value.trim();
  if(!fromLabel||!toLabel)throw new Error('Informe coleta e destino (escolha no mapa ou digite e selecione).');
  const body={passengerId:passenger.id,fromLat:from?from.lat:BOITUVA[0],fromLng:from?from.lng:BOITUVA[1],
    toLat:to?to.lat:BOITUVA[0]+.01,toLng:to?to.lng:BOITUVA[1]+.01,fromLabel,toLabel,
    recipientName:$('del-recipient').value.trim(),recipientPhone:$('del-phone').value.trim(),
    size:$('del-size').value,weightKg:+$('del-weight').value||1,description:$('del-desc').value.trim(),payment:$('del-pay').value};
  const r=await api('/api/deliveries/request','POST',body);setRideId(r.ride.id);closeDelivery();
  toast('Entrega pedida! Código de coleta '+r.collectCode+' • entrega '+r.deliverCode);
  const st=$('pax-status');if(st)st.innerHTML='<div class="card delivery-card"><b>Via Entregas #'+r.ride.id+'</b><br>'+BRL(r.ride.fareCents)+' • '+escHtml(body.size)+' • '+body.weightKg+' kg<br>Código de coleta: <b>'+r.collectCode+'</b><br>Código de entrega (passe ao destinatário): <b>'+r.deliverCode+'</b></div>';
  poll();
}catch(e){toast(e.message);}}

// ---- ligação de áudio no app (WebRTC, sem mostrar número) ----
let viaCall={pc:null,stream:null,rideId:null,lastSignal:0,poll:null,role:null};
async function callSignal(kind,payload){if(!rideId)return;const roleName=appMode==='driver'?'driver':'passenger';
  return api('/api/rides/'+rideId+'/call/signal','POST',{fromRole:roleName,fromId:(roleName==='driver'?driver:passenger)?.id,kind,payload});}
async function ensureCallPeer(){if(viaCall.pc)return viaCall.pc;
  if(!window.RTCPeerConnection)throw new Error('Este navegador não suporta ligação no app. Use o chat.');
  viaCall.stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
  const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  viaCall.stream.getTracks().forEach(tr=>pc.addTrack(tr,viaCall.stream));
  pc.onicecandidate=e=>{if(e.candidate)callSignal('ice',{candidate:e.candidate.toJSON()}).catch(()=>{});};
  pc.ontrack=e=>{let a=$('via-call-audio');if(!a){a=document.createElement('audio');a.id='via-call-audio';a.autoplay=true;document.body.appendChild(a);}a.srcObject=e.streams[0];toast('Ligação conectada');};
  pc.onconnectionstatechange=()=>{if(['failed','disconnected','closed'].includes(pc.connectionState))toast('Ligação encerrada ou sem conexão. Use o chat.');};
  viaCall.pc=pc;return pc;}
async function startViaCall(){try{if(!rideId)throw new Error('Nenhuma corrida ativa para ligar.');
  const pc=await ensureCallPeer();await callSignal('ring',{});
  const offer=await pc.createOffer();await pc.setLocalDescription(offer);
  await callSignal('offer',{sdp:pc.localDescription});startCallPolling();toast('Chamando pelo app…');
}catch(e){toast(e.message||'Não foi possível ligar. Use o chat.');}}
async function handleCallSignal(sig){try{
  if(sig.kind==='ring'){toast('Ligação recebida no app — toque em Ligar para atender.');if(navigator.vibrate)navigator.vibrate([200,100,200]);return;}
  if(sig.kind==='hangup'){endViaCall(false);toast('Ligação encerrada.');return;}
  const pc=await ensureCallPeer();
  if(sig.kind==='offer'){await pc.setRemoteDescription(new RTCSessionDescription(sig.payload.sdp));
    const ans=await pc.createAnswer();await pc.setLocalDescription(ans);await callSignal('answer',{sdp:pc.localDescription});}
  else if(sig.kind==='answer'){await pc.setRemoteDescription(new RTCSessionDescription(sig.payload.sdp));}
  else if(sig.kind==='ice'&&sig.payload.candidate){await pc.addIceCandidate(new RTCIceCandidate(sig.payload.candidate));}
}catch(e){reportClientError('call: '+e.message);}}
function startCallPolling(){if(viaCall.poll)return;const tick=async()=>{if(!rideId)return;
  try{const roleName=appMode==='driver'?'driver':'passenger';
    const r=await api('/api/rides/'+rideId+'/call/signal?role='+roleName+'&since='+viaCall.lastSignal);
    for(const sig of r.signals||[]){viaCall.lastSignal=Math.max(viaCall.lastSignal,sig.id);await handleCallSignal(sig);}
  }catch{}};
  tick();viaCall.poll=setInterval(tick,2500);}
function endViaCall(notifyOther=true){if(notifyOther&&rideId)callSignal('hangup',{}).catch(()=>{});
  if(viaCall.pc)viaCall.pc.close();if(viaCall.stream)viaCall.stream.getTracks().forEach(t=>t.stop());
  viaCall.pc=null;viaCall.stream=null;toast('Ligação encerrada.');}

// ---- admin avançado: funil, calor por hora, backup ----
async function loadAdminAnalytics(){const box=$('via-admin-analytics');if(!box)return;
  try{const a=await api('/api/admin/analytics');const f=a.funnel;
    const maxH=Math.max(1,...a.heatByHour.map(h=>h.rides));
    box.innerHTML='<div class="card"><h3>Funil de corridas</h3><div class="funnel">'+
      [['Pedidos',f.requested],['Aceitos',f.accepted],['Concluídos',f.completed],['Cancelados',f.cancelled],['Entregas',f.deliveries]]
      .map(x=>'<div><b>'+x[1]+'</b><small>'+x[0]+'</small></div>').join('')+'</div>'+
      '<p class="mut">Conversão pedido → concluído: <b>'+f.conversionPct+'%</b></p>'+
      '<h3>Demanda por hora</h3><div class="hour-heat" role="img" aria-label="Demanda por hora">'+
      a.heatByHour.map(h=>'<span title="'+h.hour+'h: '+h.rides+' pedidos" style="height:'+Math.max(8,h.rides/maxH*72)+'px"><small>'+h.hour+'</small></span>').join('')+'</div>'+
      '<p class="mut">Alertas abertos: segurança '+a.alerts.safety+' • antifraude '+a.alerts.fraud+' • erros do app '+a.alerts.clientErrors+'</p>'+
      '<div class="row"><button class="btn" onclick="downloadAdminBackup(\'json\')">Backup JSON</button>'+
      '<button class="btn" onclick="downloadAdminBackup(\'csv\')">Backup CSV</button></div></div>';
  }catch(e){box.innerHTML='<p class="mut">Analytics indisponível: '+escHtml(e.message)+'</p>';}}
async function downloadAdminBackup(format){try{
  const r=await fetch('/api/admin/backup'+(format==='csv'?'?format=csv':''),{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({adminPassword,format})});
  if(!r.ok){const j=await r.json().catch(()=>({}));throw new Error(j.error||('Erro '+r.status));}
  const blob=await r.blob();const a=document.createElement('a');a.href=URL.createObjectURL(blob);
  a.download='via-backup.'+format;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),4000);toast('Backup baixado (sem senhas).');
}catch(e){toast(e.message);}}

// ---- splash + onboarding + injeção de UI v10 ----
function viaOnboarding(){if(appMode!=='driver'&&appMode!=='passenger')return;const key='via_onboarded_'+appMode;
  if(localStorage.getItem(key))return;
  // Quem já está trabalhando (online ou em corrida) nunca fica preso no onboarding.
  if((driver&&driver.online)||rideId){localStorage.setItem(key,'1');return;}
  if(document.querySelector('.via-onboard'))return;
  const steps=appMode==='driver'
    ?[['Fique online','Toque no botão grande e apareça no mapa para receber corridas perto de você.'],
      ['Aceite sobre o mapa','A oferta sobe com valor, tempo e contagem. Aceitar ou recusar em um toque.'],
      ['Ganhe e acompanhe','Ganhos, metas, missões e previsão de demanda em tempo real.']]
    :[['Peça em segundos','Toque em Para onde?, escolha a categoria e veja o preço fechado.'],
      ['Acompanhe ao vivo','O carrinho anda no mapa com tempo de chegada e código de embarque.'],
      ['Pague como quiser','Pix, dinheiro, cartão ou Saldo Via — e acumule pontos de fidelidade.']];
  let i=0;const ov=document.createElement('div');ov.className='via-onboard';ov.setAttribute('role','dialog');ov.setAttribute('aria-label','Boas-vindas ao Via');
  const render=()=>{ov.innerHTML='<div class="onboard-card"><div class="onboard-logo">V</div><h2>'+steps[i][0]+'</h2><p>'+steps[i][1]+'</p>'+
    '<div class="onboard-dots">'+steps.map((_,j)=>'<span class="'+(j===i?'on':'')+'"></span>').join('')+'</div>'+
    '<button class="btn primary big" id="onboard-next">'+(i===steps.length-1?'Começar':'Continuar')+'</button>'+
    '<button class="btn ghost" id="onboard-skip">Pular</button></div>';
    const close=()=>{localStorage.setItem(key,'1');ov.remove();document.body.classList.remove('via-onboarding');resizeMapSoon();};
    ov.querySelector('#onboard-next').onclick=()=>{i++;if(i>=steps.length)close();else render();};
    ov.querySelector('#onboard-skip').onclick=close;};
  document.body.classList.add('via-onboarding');
  render();document.body.appendChild(ov);}
function injectViaV10(){
  if(localStorage.getItem('via_theme')==='dark')document.body.classList.add('via-dark');
  const splash=document.createElement('div');splash.className='via-splash';splash.innerHTML='<div class="splash-logo">V</div><b>Via</b>';
  document.body.appendChild(splash);
  let splashDone=false;
  const dismissSplash=()=>{if(splashDone)return;splashDone=true;splash.classList.add('hide');
    setTimeout(()=>{splash.remove();resizeMapSoon();viaOnboarding();},350);};
  splash.addEventListener('click',dismissSplash);
  setTimeout(dismissSplash,900); // splash some sozinho em ~1s, nunca trava a tela
  // barra de ferramentas (idioma/tema/assistente/entregas)
  const tools=document.createElement('div');tools.className='via-tools';
  tools.innerHTML='<select id="via-lang-select" aria-label="Idioma" onchange="setViaLang(this.value)">'+
    '<option value="pt">PT</option><option value="en">EN</option><option value="es">ES</option></select>'+
    '<button type="button" onclick="toggleViaTheme()" aria-label="Alternar tema">'+icon('compass')+'</button>';
  const topbar=$('app-topbar');const topSwitch=topbar?topbar.querySelector('.top-switch'):null;
  if(topbar&&topSwitch)topbar.insertBefore(tools,topSwitch);else document.body.appendChild(tools);
  const fab=document.createElement('button');fab.className='via-assist-fab';fab.type='button';
  fab.innerHTML=icon('chat')+'<span>'+t10('assistant')+'</span>';fab.onclick=()=>toggleAssistant();
  document.body.appendChild(fab);
  const panel=document.createElement('div');panel.id='via-assistant-panel';panel.className='via-assistant hidden';
  panel.innerHTML='<div class="assist-head"><b>'+t10('assistant')+'</b><button class="btn ghost" onclick="toggleAssistant(false)">'+t10('close')+'</button></div>'+
    '<div id="via-assistant-msgs" class="assist-msgs"><div class="assist-msg bot">Oi! Pergunte sobre sua corrida, preço, cancelamento, entrega ou segurança.</div></div>'+
    '<div class="assist-quick">'+['Onde está meu motorista?','Quanto custa?','Como cancelo?','Como funciona a entrega?']
      .map(q=>'<button type="button" onclick="askAssistant(\''+q+'\')">'+q+'</button>').join('')+'</div>'+
    '<div class="row"><input id="via-assistant-input" placeholder="Escreva sua pergunta..." onkeydown="if(event.key===\'Enter\')askAssistant()">'+
    '<button class="btn primary" onclick="askAssistant()">'+t10('send')+'</button></div>';
  document.body.appendChild(panel);
  const modal=document.createElement('div');modal.id='via-delivery-modal';modal.className='via-modal hidden';
  modal.innerHTML='<div class="via-modal-card"><div class="assist-head"><b>'+t10('delivery')+'</b><button class="btn ghost" onclick="closeDelivery()">'+t10('close')+'</button></div>'+
    '<label>Coleta<input id="del-from" placeholder="Endereço de coleta"></label>'+
    '<label>Destino<input id="del-to" placeholder="Endereço de entrega"></label>'+
    '<div class="row"><label class="grow">Destinatário<input id="del-recipient" placeholder="Nome"></label>'+
    '<label class="grow">Telefone<input id="del-phone" inputmode="tel" placeholder="(15) 99999-9999"></label></div>'+
    '<div class="row"><label class="grow">Tamanho<select id="del-size"><option value="pequeno">Pequeno</option><option value="medio">Médio</option><option value="grande">Grande</option></select></label>'+
    '<label class="grow">Peso (kg)<input id="del-weight" type="number" min="0.1" max="50" step="0.1" value="1"></label>'+
    '<label class="grow">Pagamento<select id="del-pay"><option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="cartao">Cartão</option><option value="wallet">Saldo Via</option></select></label></div>'+
    '<label>O que é?<input id="del-desc" placeholder="Ex.: documentos, bolo, peça"></label>'+
    '<button class="btn primary big" onclick="submitDelivery()">Pedir entrega</button>'+
    '<p class="mut">Use a origem/destino escolhidos no mapa para o preço exato. Códigos de coleta e entrega protegem a encomenda.</p></div>';
  document.body.appendChild(modal);
  // botões nas contas
  const paxAccount=document.querySelector('#panel-passenger [data-ptab-panel="account"]')||$('pax-who')?.closest('div')?.parentElement;
  const paxBox=document.createElement('div');paxBox.className='card via-v10-card';
  paxBox.innerHTML='<h3>'+t10('loyalty')+'</h3><div id="via-loyalty"><p class="mut">Entre para ver seus pontos.</p></div>'+
    '<div class="row"><label class="btn file-btn">Foto de perfil<input type="file" accept="image/*" hidden onchange="uploadAvatar(\'passenger\',this)"></label>'+
    '<button class="btn" onclick="openDelivery()">'+t10('delivery')+'</button>'+
    '<button class="btn" onclick="toggleAssistant(true)">'+t10('assistant')+'</button>'+
    '<button class="btn" onclick="startViaCall()">'+t10('call')+'</button></div>';
  if(paxAccount)paxAccount.appendChild(paxBox);
  const drvAccount=$('drv-vehicle')?.parentElement;
  const drvBox=document.createElement('div');drvBox.className='card via-v10-card';
  drvBox.innerHTML='<h3>Perfil e veículo</h3><div class="row">'+
    '<label class="btn file-btn">Foto de perfil<input type="file" accept="image/*" hidden onchange="uploadAvatar(\'driver\',this)"></label>'+
    '<label class="btn file-btn">Foto do veículo<input type="file" accept="image/*" hidden onchange="uploadVehiclePhoto(this)"></label></div>'+
    '<label class="switch-row"><span>Veículo elétrico (selo + CO₂ menor)</span><input id="via-electric" type="checkbox" '+(driver&&driver.electric?'checked':'')+' onchange="saveElectricVehicle()"></label>'+
    '<button class="btn" onclick="toggleAssistant(true)">'+t10('assistant')+'</button> '+
    '<button class="btn" onclick="startViaCall()">'+t10('call')+'</button> '+
    '<button class="btn red" onclick="endViaCall()">Encerrar ligação</button>';
  if(drvAccount)drvAccount.appendChild(drvBox);
  const adminHome=$('admin-summary')?.parentElement;
  if(adminHome){const ab=document.createElement('div');ab.id='via-admin-analytics';adminHome.appendChild(ab);loadAdminAnalytics();}
  paintAvatars();loadLoyalty();setViaLang(viaLang);startCallPolling();
  if('setAppBadge' in navigator){try{navigator.setAppBadge(0);}catch{}}
}
setTimeout(injectViaV10, 50);


// ============================================================
// v12 — clima, detecção de impacto, fadiga, identidade,
// modo seguro, operações do admin, manutenção/lucro real,
// personalização e escuta de socorro (tudo opt-in quando
// envolve sensor/microfone; sem reconhecimento facial).
// ============================================================
const v12Esc = escHtml;
const v12Num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : (d == null ? null : d); };
const v12First = (o, keys) => { if (!o) return null; for (const k of keys) if (o[k] != null) return o[k]; return null; };
const v12List = v => Array.isArray(v) ? v : (v && Array.isArray(v.items) ? v.items : []);
function v12Cents(v) { // aceita centavos (inteiro grande) ou reais
  const n = v12Num(v); if (n == null) return null;
  return Math.abs(n) >= 1000 || Number.isInteger(n) ? Math.round(n) : Math.round(n * 100);
}
function v12Money(v) { const c = v12Cents(v); return c == null ? '—' : BRL(c); }
function v12Pref(key) { try { return localStorage.getItem(key) === '1'; } catch { return false; } }
function v12SetPref(key, on) { try { localStorage.setItem(key, on ? '1' : '0'); } catch {} }
function v12Me(roleName) { return roleName === 'driver' ? driver : passenger; }
function v12ActiveRide() {
  if (!rideId) return null;
  const st = (lastLive && lastLive.ride && lastLive.ride.state) || window.__drvActiveStatus || null;
  const fromOverview = overview && overview.rides ? overview.rides.find(r => r.id === rideId) : null;
  const status = (fromOverview && fromOverview.status) || st;
  const activeStates = ['accepted', 'arrived', 'in_progress', 'enroute', 'arriving'];
  if (status && !activeStates.includes(status)) return null;
  if (!status && !fromOverview) return null;
  return fromOverview || { id: rideId, status };
}
function v12Modal(html) {
  const root = $('v12-modal-root'); if (!root) return;
  root.innerHTML = '<div class="via-modal v12-modal" role="dialog" aria-modal="true"><div class="via-modal-card">' + html + '</div></div>';
}
function closeV12Modal() { const root = $('v12-modal-root'); if (root) root.innerHTML = ''; stopIdentityCamera(); }

// ---------- 1. Clima ----------
let v12Weather = null;
function weatherHtml(w) {
  // v13: clima é selinho discreto — só aparece com chuva/alerta.
  if (!w) return '';
  const temp = v12First(w, ['tempC', 'temperatureC', 'temperature', 'temp']);
  const cond = v12First(w, ['condition', 'description', 'summary', 'label']) || '';
  const rain = v12First(w, ['rainProbabilityPct', 'rainProbability', 'rainChancePct', 'precipProbabilityPct', 'precipitationProbability']);
  const rainPct = rain == null ? null : Math.round(Number(rain) <= 1 ? Number(rain) * 100 : Number(rain));
  const raining = w.isRaining || w.raining || /chuva|chovendo|temporal/i.test(String(cond));
  if (!raining && !(rainPct != null && rainPct >= 50) && !w.alert && !w.warning) return '';
  const label = raining ? 'Chovendo em Boituva' : 'Chance de chuva ' + rainPct + '%';
  return '<div class="weather-badge" role="status">' + icon('bolt') + '<span><b>' + v12Esc(label) + '</b>' +
    (temp != null ? ' • ' + Math.round(Number(temp)) + ' °C' : '') +
    ' — demanda pode subir, saia com antecedência.</span></div>';
}
async function loadWeatherV12() {
  try { v12Weather = await api('/api/weather'); }
  catch { v12Weather = v12Weather || { condition: 'Clima indisponível', fallback: true }; }
  const html = weatherHtml(v12Weather && v12Weather.weather ? v12Weather.weather : v12Weather);
  ['pax-weather', 'drv-weather'].forEach(id => { if ($(id)) $(id).innerHTML = html; });
  return v12Weather;
}

// ---------- 2. Detecção de impacto (função pura, testável) ----------
function detectCrashImpact(samples, speed) {
  if (!Array.isArray(samples) || !samples.length) return false;
  const mags = samples.map(s => {
    if (typeof s === 'number') return Math.abs(s);
    if (!s) return 0;
    if (s.magnitude != null) return Math.abs(Number(s.magnitude) || 0);
    const x = Number(s.x) || 0, y = Number(s.y) || 0, z = Number(s.z) || 0;
    return Math.sqrt(x * x + y * y + z * z);
  }).filter(n => Number.isFinite(n));
  if (!mags.length) return false;
  const peak = Math.max.apply(null, mags);
  const sorted = mags.slice().sort((a, b) => a - b);
  const baseline = sorted[Math.floor(sorted.length / 4)] || 9.8; // quartil inferior: não sobe junto com o pico
  let speedBefore = null, speedAfter = null;
  if (typeof speed === 'number') speedBefore = speed;
  else if (speed && typeof speed === 'object') {
    speedBefore = v12First(speed, ['speedBeforeKmh', 'beforeKmh', 'speedKmh', 'before']);
    speedAfter = v12First(speed, ['speedAfterKmh', 'afterKmh', 'after']);
  }
  const suddenStop = speedBefore != null && speedAfter != null &&
    Number(speedBefore) >= 20 && Number(speedAfter) <= Math.max(5, Number(speedBefore) * 0.35);
  const moving = speedBefore == null || Number(speedBefore) >= 10;
  if (peak >= 45) return true;                                    // impacto forte
  if (peak >= 32 && peak - baseline >= 18 && moving) return true; // pico brusco em movimento
  if (peak >= 25 && suddenStop) return true;                      // pico + parada repentina
  return false;
}
window.__viaDetectCrash = detectCrashImpact;

let crashListening = false, crashSamples = [], crashCooldownUntil = 0, crashIncident = null, crashTimer = null;
function crashOptIn(roleName) { return v12Pref('via_crash_optin_' + roleName); }
async function setCrashOptIn(roleName, input) {
  const on = !!input.checked;
  if (on && typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
    try {
      const r = await DeviceMotionEvent.requestPermission();
      if (r !== 'granted') { input.checked = false; return toast('Permissão de movimento negada. A detecção de impacto ficou desligada.'); }
    } catch { input.checked = false; return toast('Não foi possível pedir a permissão de movimento neste aparelho.'); }
  }
  v12SetPref('via_crash_optin_' + roleName, on);
  toast(on ? 'Detecção de impacto ligada. Ela só funciona durante a corrida.' : 'Detecção de impacto desligada.');
  syncCrashListener();
}
function onDeviceMotionV12(e) {
  const a = e.accelerationIncludingGravity || e.acceleration;
  if (!a) return;
  crashSamples.push({ x: a.x || 0, y: a.y || 0, z: a.z || 0, t: Date.now() });
  crashSamples = crashSamples.filter(s => Date.now() - s.t < 3000).slice(-120);
  if (Date.now() < crashCooldownUntil || crashIncident) return;
  const ride = v12ActiveRide(); if (!ride) return;
  const drv = overview && overview.drivers && ride.driverId ? overview.drivers.find(d => d.id === ride.driverId) : null;
  const speedKmh = (drv && drv.speedKmh != null) ? drv.speedKmh : (lastLive && lastLive.speedKmh != null ? lastLive.speedKmh : null);
  if (detectCrashImpact(crashSamples, speedKmh)) {
    crashCooldownUntil = Date.now() + 120000;
    const peak = Math.max.apply(null, crashSamples.map(s => Math.sqrt(s.x * s.x + s.y * s.y + s.z * s.z)));
    reportCrashV12(peak, speedKmh);
  }
}
function syncCrashListener() {
  const roleName = appMode === 'driver' ? 'driver' : 'passenger';
  const should = crashOptIn(roleName) && !!v12ActiveRide() && !!v12Me(roleName);
  if (should && !crashListening) { window.addEventListener('devicemotion', onDeviceMotionV12); crashListening = true; }
  if (!should && crashListening) { window.removeEventListener('devicemotion', onDeviceMotionV12); crashListening = false; crashSamples = []; }
}
async function reportCrashV12(peak, speedKmh) {
  const roleName = appMode === 'driver' ? 'driver' : 'passenger';
  const me = v12Me(roleName); if (!me) return;
  let incident = { id: null };
  try {
    incident = await api('/api/incidents/crash', 'POST', {
      role: roleName, userId: me.id, rideId, peak: Math.round(peak * 10) / 10,
      speedKmh: speedKmh == null ? null : speedKmh,
      lat: myPos ? myPos.lat : null, lng: myPos ? myPos.lng : null,
      detectedAt: new Date().toISOString()
    });
  } catch { /* mesmo sem servidor, mostra a checagem local */ }
  crashIncident = incident.incident || incident;
  if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  let left = 15;
  const render = () => v12Modal(
    '<h2>Você está bem?</h2>' +
    '<p>Detectamos um impacto forte durante a corrida. Se estiver tudo bem, confirme abaixo. ' +
    'Se ninguém responder em <b>' + left + 's</b>, vamos escalar o alerta para a central do Via.</p>' +
    '<div class="crash-count" aria-live="polite">' + left + '</div>' +
    '<button class="btn green big" onclick="respondCrashV12(true)">Estou bem</button>' +
    '<button class="btn red big" onclick="respondCrashV12(false)">Preciso de ajuda</button>');
  render();
  clearInterval(crashTimer);
  crashTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) { clearInterval(crashTimer); escalateCrashV12('sem-resposta'); }
    else render();
  }, 1000);
}
async function respondCrashV12(ok) {
  clearInterval(crashTimer);
  const id = crashIncident && crashIncident.id;
  if (id) { try { await api('/api/incidents/' + id + '/respond', 'POST', { response: ok ? 'ok' : 'help', ok }); } catch {} }
  if (ok) { crashIncident = null; closeV12Modal(); toast('Que bom que você está bem. Alerta encerrado.'); return; }
  escalateCrashV12('pediu-ajuda');
}
async function escalateCrashV12(reason) {
  clearInterval(crashTimer);
  const id = crashIncident && crashIncident.id;
  if (id) { try { await api('/api/incidents/' + id + '/escalate', 'POST', { reason }); } catch {} }
  showEmergencyScreenV12(reason);
}
function showEmergencyScreenV12(reason) {
  const ride = v12ActiveRide();
  const contacts = (trustedContacts || []).map(c => '<div class="card">' + v12Esc(c.name) + ' — ' + v12Esc(c.phone || '') + '</div>').join('');
  v12Modal(
    '<h2>Ajuda a caminho</h2>' +
    '<p>' + (reason === 'sem-resposta'
      ? 'Não tivemos resposta após o impacto, então o alerta foi escalado para a central do Via com os dados da corrida.'
      : 'Seu pedido de ajuda foi enviado para a central do Via com os dados da corrida.') + '</p>' +
    (ride ? '<p>Corrida <b>#' + ride.id + '</b>' + (ride.fromLabel ? '<br>' + v12Esc(ride.fromLabel) + ' → ' + v12Esc(ride.toLabel || '') : '') + '</p>' : '') +
    '<div class="row"><a class="btn red big" href="tel:190">190 Polícia</a><a class="btn red big" href="tel:192">192 SAMU</a></div>' +
    '<div class="row"><button class="btn" onclick="shareRide()">Compartilhar viagem ao vivo</button>' +
    '<button class="btn" onclick="openSafetyToolkit()">Abrir escudo de segurança</button></div>' +
    (contacts ? '<h3>Contatos de confiança</h3>' + contacts : '') +
    '<button class="btn ghost" onclick="crashIncident=null;closeV12Modal()">Fechar</button>');
}

// ---------- 9. Escuta de socorro (função pura, testável) ----------
function parseDistressPhrase(text) {
  if (!text) return false;
  const t = ' ' + String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ') + ' ';
  const phrases = ['socorro', 'me ajuda', 'ajuda por favor', 'preciso de ajuda', 'chama a policia',
    'liga pra policia', 'liga para a policia', 'liga 190', 'para o carro', 'pare o carro',
    'estou em perigo', 'me ameacando', 'esta me ameacando', 'nao me machuca', 'me solta',
    'emergencia', 'chama o samu', 'estou passando mal', 'ele tem uma arma', 'tem uma arma'];
  return phrases.some(p => t.includes(' ' + p) || t.includes(p + ' '));
}
window.__viaParseDistress = parseDistressPhrase;

let distressRec = null, distressLastSentAt = 0;
function distressOptIn(roleName) { return v12Pref('via_distress_optin_' + roleName); }
function setDistressOptIn(roleName, input) {
  v12SetPref('via_distress_optin_' + roleName, !!input.checked);
  toast(input.checked
    ? 'Escuta de socorro ligada. Ela só funciona durante a corrida.'
    : 'Escuta de socorro desligada.');
  syncDistressListener();
}
function syncDistressListener() {
  const roleName = appMode === 'driver' ? 'driver' : 'passenger';
  const should = distressOptIn(roleName) && !!v12ActiveRide() && !!v12Me(roleName);
  if (!should) {
    if (distressRec) { try { distressRec.onend = null; distressRec.stop(); } catch {} distressRec = null; }
    return;
  }
  if (distressRec) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  const rec = new SR();
  rec.lang = 'pt-BR'; rec.continuous = true; rec.interimResults = true;
  rec.onresult = ev => {
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const transcript = ev.results[i][0] && ev.results[i][0].transcript;
      if (transcript && parseDistressPhrase(transcript)) sendDistressV12(roleName, transcript.trim());
    }
  };
  rec.onend = () => { if (distressRec === rec) { distressRec = null; if (!window.__distressBlocked) setTimeout(syncDistressListener, 800); } };
  rec.onerror = ev => { if (ev && (ev.error === 'not-allowed' || ev.error === 'service-not-allowed')) window.__distressBlocked = true; };
  distressRec = rec;
  try { rec.start(); } catch { distressRec = null; }
}
async function sendDistressV12(roleName, transcript) {
  if (!rideId || Date.now() - distressLastSentAt < 60000) return;
  distressLastSentAt = Date.now();
  const me = v12Me(roleName);
  try { await api('/api/rides/' + rideId + '/distress', 'POST', { role: roleName, userId: me && me.id, transcript }); } catch {}
  if (typeof openSafetyToolkit === 'function') openSafetyToolkit();
  toast('Alerta de segurança enviado discretamente. O escudo de segurança foi aberto.');
}

// ---------- 3. Fadiga e descanso do motorista ----------
let fatigueState = null, breakTimer = null, fatigueWarnedFor = '';
function fatigueHtml(f) {
  if (!f) return '';
  const hours = v12First(f, ['hoursOnlineToday', 'onlineHoursToday', 'hoursToday', 'hours', 'drivingHours']);
  const mins = v12First(f, ['onlineMinutesToday', 'minutesToday']);
  const hoursTxt = hours != null ? Number(hours).toFixed(1).replace('.', ',') + 'h'
    : mins != null ? Math.floor(mins / 60) + 'h' + String(Math.round(mins % 60)).padStart(2, '0') : '—';
  const mustRest = !!(f.mustRest || f.level === 'must_rest' || f.status === 'must_rest');
  const warn = !!(f.warn || f.level === 'warn' || f.status === 'warn' || mustRest);
  const onBreak = !!(f.onBreak || f.breakStartedAt || f.breaking);
  return '<div class="card v12-card fatigue-card' + (mustRest ? ' fatigue-danger' : warn ? ' fatigue-warn' : '') + '">' +
    '<h3>Descanso e fadiga</h3>' +
    '<div class="stat-grid"><div class="stat-card"><div class="stat-label">Online hoje</div><div class="stat-value">' + hoursTxt + '</div>' +
    '<div class="stat-sub">' + (f.limitHours ? 'limite recomendado ' + f.limitHours + 'h' : 'dirija descansado') + '</div></div>' +
    '<div class="stat-card"><div class="stat-label">Situação</div><div class="stat-value">' + (mustRest ? 'Descansar agora' : warn ? 'Hora de pausar' : 'Tudo bem') + '</div>' +
    '<div class="stat-sub">' + v12Esc(f.message || f.recommendation || (warn ? 'Faça uma pausa antes da próxima corrida.' : 'Continue com pausas regulares.')) + '</div></div></div>' +
    (onBreak
      ? '<p><b>Em pausa</b> há <span id="break-elapsed">0:00</span>. Descanse, hidrate-se e só volte quando estiver bem.</p>' +
        '<button class="btn green" onclick="toggleBreakV12(false)">Encerrar pausa e voltar</button>'
      : '<button class="btn' + (warn ? ' green' : '') + '" onclick="toggleBreakV12(true)">Começar pausa de descanso</button>') +
    '<p class="mut" style="margin-top:12px">Como você está se sentindo?</p>' +
    '<div class="row"><button class="btn" onclick="fatigueCheckV12(\'bem\')">Estou bem</button>' +
    '<button class="btn" onclick="fatigueCheckV12(\'cansado\')">Estou cansado</button>' +
    '<button class="btn" onclick="fatigueCheckV12(\'preciso_descansar\')">Preciso descansar</button></div></div>';
}
function startBreakTimerV12(startedAt) {
  clearInterval(breakTimer);
  const start = startedAt ? new Date(startedAt).getTime() : Date.now();
  const tick = () => {
    const el = $('break-elapsed'); if (!el) return;
    const s = Math.max(0, Math.floor((Date.now() - start) / 1000));
    el.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  tick(); breakTimer = setInterval(tick, 1000);
}
async function loadFatigueV12() {
  if (!driver) return;
  try {
    const r = await api('/api/drivers/' + driver.id + '/fatigue');
    fatigueState = r.fatigue || r;
    const html = fatigueHtml(fatigueState);
    if ($('drv-fatigue')) $('drv-fatigue').innerHTML = html;
    if (fatigueState.onBreak || fatigueState.breakStartedAt) startBreakTimerV12(fatigueState.breakStartedAt);
    const level = fatigueState.mustRest ? 'must' : fatigueState.warn ? 'warn' : '';
    const key = level + ':' + new Date().toDateString();
    if (level && fatigueWarnedFor !== key) {
      fatigueWarnedFor = key;
      toast(level === 'must'
        ? 'Você atingiu o limite de horas. Faça uma pausa de descanso antes de continuar.'
        : 'Você está há muitas horas online. Considere uma pausa de descanso.');
    }
  } catch { /* servidor antigo: sem card de fadiga */ }
}
async function toggleBreakV12(start) {
  if (!driver) return;
  try {
    const r = await api('/api/drivers/' + driver.id + '/break', 'POST',
      { action: start ? 'start' : 'end', start, onBreak: start });
    fatigueState = r.fatigue || r;
    if ($('drv-fatigue')) $('drv-fatigue').innerHTML = fatigueHtml(fatigueState);
    if (start) startBreakTimerV12(fatigueState.breakStartedAt || new Date().toISOString());
    else clearInterval(breakTimer);
    toast(start ? 'Pausa iniciada. Descanse bem.' : 'Pausa encerrada. Bom trabalho, dirija com segurança.');
  } catch (e) { toast(e.message); }
}
async function fatigueCheckV12(response) {
  if (!driver) return;
  try {
    const r = await api('/api/drivers/' + driver.id + '/fatigue-check', 'POST', { response, level: response });
    fatigueState = r.fatigue || fatigueState;
    if ($('drv-fatigue') && fatigueState) $('drv-fatigue').innerHTML = fatigueHtml(fatigueState);
    toast(response === 'bem' ? 'Registrado. Continue com pausas regulares.'
      : 'Registrado. Recomendamos começar uma pausa de descanso agora.');
  } catch (e) { toast(e.message); }
}

// ---------- 4. Identidade (selfie + documento, sem biometria) ----------
let identityStatus = { passenger: null, driver: null };
let identityCamStream = null, identityFrames = [], identityMovement = '', identityRole = 'passenger';
const IDENTITY_MOVEMENTS = ['vire o rosto para a esquerda', 'vire o rosto para a direita', 'sorria', 'pisque os olhos'];
function identityStatusHtml(roleName) {
  const s = identityStatus[roleName];
  if (!s) return '<p class="mut">Verificação de identidade: carregando status…</p>';
  const st = s.status || s.selfieStatus || (s.verified ? 'approved' : 'not_submitted');
  const label = { approved: 'Identidade aprovada', verified: 'Identidade aprovada', pending: 'Em análise pela central',
    rejected: 'Reprovada — envie novamente', not_submitted: 'Ainda não enviada', recheck: 'Nova verificação solicitada' }[st] || st;
  const doc = s.documentStatus || (s.document && s.document.status);
  return '<p>Selfie de verificação: <b>' + v12Esc(label) + '</b>' +
    (doc ? '<br>Documento: <b>' + v12Esc(doc) + '</b>' : '') +
    (s.expiresAt || (s.document && s.document.expiresAt)
      ? '<br><span class="mut">Validade do documento: ' + new Date(s.expiresAt || s.document.expiresAt).toLocaleDateString('pt-BR') + '</span>' : '') +
    '</p>';
}
async function loadIdentityStatusV12(roleName) {
  const me = v12Me(roleName); if (!me) return;
  try {
    const r = await api('/api/identity/status?role=' + roleName + '&userId=' + me.id);
    identityStatus[roleName] = r.identity || r.status && typeof r.status === 'object' ? (r.identity || r.status) : r;
  } catch { identityStatus[roleName] = { status: 'not_submitted' }; }
  const el = $(roleName === 'driver' ? 'drv-identity-status' : 'pax-identity-status');
  if (el) el.innerHTML = identityStatusHtml(roleName);
}
function stopIdentityCamera() {
  if (identityCamStream) { identityCamStream.getTracks().forEach(t => t.stop()); identityCamStream = null; }
}
async function openSelfieFlowV12(roleName) {
  identityRole = roleName; identityFrames = [];
  identityMovement = IDENTITY_MOVEMENTS[Math.floor(Math.random() * IDENTITY_MOVEMENTS.length)];
  v12Modal(
    '<h2>Verificação por selfie</h2>' +
    '<p>Vamos capturar <b>duas fotos</b> para a central conferir manualmente. ' +
    'É só captura de imagem: <b>sem reconhecimento facial e sem biometria</b>.</p>' +
    '<video id="identity-video" class="identity-video" autoplay playsinline muted></video>' +
    '<p id="identity-step"><b>Passo 1 de 2:</b> olhe para a câmera e toque em Capturar.</p>' +
    '<div class="row"><button class="btn green" id="identity-capture-btn" onclick="captureSelfieFrameV12()">Capturar foto 1</button>' +
    '<button class="btn ghost" onclick="closeV12Modal()">Cancelar</button></div>' +
    '<details class="v12-details"><summary>Sem câmera? Enviar arquivos de foto</summary>' +
    '<label>Foto 1<input type="file" accept="image/*" id="identity-file-1"></label>' +
    '<label>Foto 2 (fazendo o movimento: ' + v12Esc(identityMovement) + ')<input type="file" accept="image/*" id="identity-file-2"></label>' +
    '<button class="btn" onclick="submitSelfieFilesV12()">Enviar fotos</button></details>');
  try {
    identityCamStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    const v = $('identity-video'); if (v) v.srcObject = identityCamStream;
  } catch {
    const step = $('identity-step');
    if (step) step.textContent = 'Câmera indisponível ou permissão negada. Use o envio de arquivos abaixo.';
    const b = $('identity-capture-btn'); if (b) b.disabled = true;
  }
}
function frameFromVideoV12() {
  const v = $('identity-video');
  const c = document.createElement('canvas');
  const w = Math.min(640, v.videoWidth || 640), h = Math.round(w * ((v.videoHeight || 480) / (v.videoWidth || 640)));
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(v, 0, 0, w, h);
  return c.toDataURL('image/jpeg', 0.82);
}
async function captureSelfieFrameV12() {
  identityFrames.push(frameFromVideoV12());
  if (identityFrames.length === 1) {
    $('identity-step').innerHTML = '<b>Passo 2 de 2:</b> agora <b>' + v12Esc(identityMovement) + '</b> e toque em Capturar.';
    $('identity-capture-btn').textContent = 'Capturar foto 2';
    return;
  }
  await submitSelfieV12(identityFrames[0], identityFrames[1]);
}
function fileToDataUrlV12(file, maxSide) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, (maxSide || 900) / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não consegui ler essa foto.')); };
    img.src = url;
  });
}
async function submitSelfieFilesV12() {
  const f1 = $('identity-file-1').files[0], f2 = $('identity-file-2').files[0];
  if (!f1 || !f2) return toast('Escolha as duas fotos para enviar.');
  try { await submitSelfieV12(await fileToDataUrlV12(f1, 640), await fileToDataUrlV12(f2, 640)); }
  catch (e) { toast(e.message); }
}
async function submitSelfieV12(photo, frame2) {
  const me = v12Me(identityRole); if (!me) return toast('Entre na conta primeiro.');
  try {
    await api('/api/identity/selfie', 'POST',
      { role: identityRole, userId: me.id, photo, frame2, movement: identityMovement });
    stopIdentityCamera(); closeV12Modal();
    toast('Selfie enviada! A central vai conferir e avisar o resultado.');
    loadIdentityStatusV12(identityRole);
  } catch (e) { toast(e.message); }
}
async function submitDocumentV12(roleName) {
  const me = v12Me(roleName); if (!me) return toast('Entre na conta primeiro.');
  const pre = roleName === 'driver' ? 'drv' : 'pax';
  const file = $(pre + '-doc-file').files[0];
  const docType = $(pre + '-doc-type').value;
  const expiresAt = $(pre + '-doc-expires').value || null;
  if (!file) return toast('Escolha a foto do documento.');
  try {
    const photo = await fileToDataUrlV12(file, 1000);
    await api('/api/identity/document', 'POST', { role: roleName, userId: me.id, docType, photo, expiresAt });
    toast('Documento enviado para análise.');
    loadIdentityStatusV12(roleName);
  } catch (e) { toast(e.message); }
}
function identityCardHtml(roleName) {
  const pre = roleName === 'driver' ? 'drv' : 'pax';
  const docOptions = roleName === 'driver'
    ? '<option value="cnh">CNH</option><option value="crlv">CRLV / documento do veículo</option><option value="rg">RG / documento com foto</option>'
    : '<option value="rg">RG / documento com foto</option><option value="cnh">CNH</option><option value="outro">Outro documento</option>';
  return '<details class="v12-details"><summary>Verificação de identidade</summary>' +
    '<div id="' + pre + '-identity-status">' + identityStatusHtml(roleName) + '</div>' +
    '<p class="mut">A selfie é só captura de duas fotos para conferência manual da central — sem reconhecimento facial e sem biometria.</p>' +
    '<button class="btn green" onclick="openSelfieFlowV12(\'' + roleName + '\')">Fazer selfie de verificação</button>' +
    '<label>Tipo de documento<select id="' + pre + '-doc-type">' + docOptions + '</select></label>' +
    '<label>Foto do documento<input type="file" accept="image/*" id="' + pre + '-doc-file"></label>' +
    '<label>Validade do documento<input type="date" id="' + pre + '-doc-expires"></label>' +
    '<button class="btn" onclick="submitDocumentV12(\'' + roleName + '\')">Enviar documento</button></details>';
}
function photoSrcV12(v) {
  if (!v) return null;
  const s = typeof v === 'string' ? v : (v.dataUrl || v.url || (v.dataBase64 ? 'data:' + (v.mimeType || 'image/jpeg') + ';base64,' + v.dataBase64 : null));
  if (!s) return null;
  return s.startsWith('data:') || s.startsWith('http') || s.startsWith('/') ? s : 'data:image/jpeg;base64,' + s;
}
async function loadAdminIdentityReviews() {
  const boxes = [$('admin-identity-reviews'), $('admin-identity-reviews-drivers')].filter(Boolean);
  if (!boxes.length) return;
  try {
    const r = await api('/api/admin/identity-reviews');
    const list = v12List(r.reviews || r);
    const html = list.length ? list.map(rev => {
      const photos = [rev.photo, rev.frame2, rev.documentPhoto, rev.document && rev.document.photo]
        .map(photoSrcV12).filter(Boolean);
      return '<div class="card identity-review"><b>' + v12Esc(rev.name || rev.userName || (rev.role === 'driver' ? 'Motorista' : 'Passageiro') + ' #' + (rev.userId || '')) + '</b> ' +
        '<span class="pill pend">' + v12Esc(rev.kind || rev.type || 'identidade') + '</span> ' +
        '<span class="pill">' + v12Esc(rev.status || 'pending') + '</span><br>' +
        '<span class="mut">' + v12Esc(rev.movement ? 'Movimento pedido: ' + rev.movement + ' • ' : '') +
        v12Esc(rev.docType ? 'Documento: ' + rev.docType + ' • ' : '') +
        v12Esc(rev.expiresAt ? 'Validade: ' + new Date(rev.expiresAt).toLocaleDateString('pt-BR') + ' • ' : '') +
        v12Esc(rev.createdAt ? new Date(rev.createdAt).toLocaleString('pt-BR') : '') + '</span>' +
        (photos.length ? '<div class="identity-photos">' + photos.map(p => '<img src="' + p + '" alt="Foto enviada para verificação">').join('') + '</div>' : '<p class="mut">Sem fotos anexadas.</p>') +
        '<div class="row"><button class="btn green" onclick="reviewIdentityV12(' + rev.id + ',true)">Aprovar</button>' +
        '<button class="btn red" onclick="reviewIdentityV12(' + rev.id + ',false)">Rejeitar</button></div></div>';
    }).join('') : '<p class="mut">Nenhuma revisão de identidade pendente.</p>';
    boxes.forEach(b => { b.innerHTML = html; });
  } catch { boxes.forEach(b => { b.innerHTML = '<p class="mut">Fila de identidade indisponível no momento.</p>'; }); }
}
async function reviewIdentityV12(id, approved) {
  try {
    await api('/api/admin/identity-reviews/' + id + '/review', 'POST',
      { decision: approved ? 'approved' : 'rejected', approved });
    toast(approved ? 'Identidade aprovada.' : 'Identidade rejeitada.');
    loadAdminIdentityReviews(); refreshAdmin();
  } catch (e) { toast(e.message); }
}
async function requestIdentityRecheck(roleName, userId) {
  try {
    await api('/api/admin/identity/request-recheck', 'POST', { role: roleName, userId, driverId: roleName === 'driver' ? userId : null });
    toast('Nova verificação de identidade solicitada.');
  } catch (e) { toast(e.message); }
}

// ---------- 5. Modo seguro do passageiro ----------
function syncSafetyModeCheckbox() {
  const cb = $('ride-safety-mode'), tg = $('pax-safety-mode-toggle');
  if (cb && tg) tg.checked = cb.checked;
}
async function setSafetyModeV12(input) {
  const on = !!input.checked;
  const cb = $('ride-safety-mode'); if (cb) cb.checked = on;
  if (!passenger) return;
  try {
    const r = await api('/api/passengers/' + passenger.id + '/safety-mode', 'POST', { enabled: on, safetyMode: on });
    if (r && r.passenger) { passenger = r.passenger; localStorage.setItem('via_novo_passenger', JSON.stringify(passenger)); }
    else if (passenger) { passenger.safetyMode = on; localStorage.setItem('via_novo_passenger', JSON.stringify(passenger)); }
    toast(on ? 'Modo seguro ligado para as suas corridas.' : 'Modo seguro desligado.');
  } catch (e) { input.checked = !on; if (cb) cb.checked = !on; toast(e.message); }
}

// ---------- 6. Central de operações do admin + reposicionamento ----------
let adminOpsState = null;
function opsItemHtml(item, kind) {
  if (typeof item === 'string') return '<div class="card">' + v12Esc(item) + '</div>';
  const title = item.title || item.label || item.zoneName || item.name || item.detail || item.message || kind;
  const sub = [item.description, item.detail !== title ? item.detail : null, item.reason,
    item.shortage != null ? 'faltam ' + item.shortage + ' motorista(s)' : null,
    item.demand != null ? 'demanda ' + item.demand : null,
    item.supply != null ? 'online ' + item.supply : null,
    item.expectedImpact, item.etaMin != null ? 'ETA ' + item.etaMin + ' min' : null].filter(Boolean).join(' • ');
  return '<div class="card"><b>' + v12Esc(title) + '</b>' + (sub ? '<br><span class="mut">' + v12Esc(sub) + '</span>' : '') + '</div>';
}
async function loadAdminOpsV12() {
  const box = $('admin-ops'); if (!box) return;
  try {
    const o = await api('/api/admin/ops');
    adminOpsState = o.ops || o;
    const ops = adminOpsState;
    const shortages = v12List(ops.shortages || ops.zonesShortage);
    const suggestions = v12List(ops.suggestions || ops.actions);
    const suspicious = v12List(ops.suspicious || ops.suspiciousUsers || ops.flags);
    const briefing = ops.briefing;
    const sentiment = ops.reviewSentiment || ops.sentiment;
    box.innerHTML =
      (briefing ? '<div class="card ops-briefing"><b>Briefing da operação</b><p>' +
        v12Esc(typeof briefing === 'string' ? briefing : (briefing.text || briefing.summary || '')) + '</p></div>' : '') +
      '<h4>Zonas com falta de motoristas</h4>' +
      (shortages.length ? shortages.map(s => opsItemHtml(s, 'Zona')).join('') : '<p class="mut">Nenhuma zona descoberta agora.</p>') +
      '<h4>Sugestões (aplicar com 1 toque)</h4>' +
      (suggestions.length ? suggestions.map((s, i) => {
        const title = typeof s === 'string' ? s : (s.title || s.label || s.description || s.action || 'Sugestão');
        const sub = typeof s === 'string' ? '' : [s.description !== title ? s.description : null, s.expectedImpact, s.reason].filter(Boolean).join(' • ');
        return '<div class="card ops-suggestion"><div class="grow"><b>' + v12Esc(title) + '</b>' +
          (sub ? '<br><span class="mut">' + v12Esc(sub) + '</span>' : '') + '</div>' +
          '<button class="btn green" onclick="applyAdminOpV12(' + i + ')">Aplicar</button></div>';
      }).join('') : '<p class="mut">Nenhuma sugestão no momento.</p>') +
      '<h4>Usuários/atividades suspeitas</h4>' +
      (suspicious.length ? suspicious.map(s => opsItemHtml(s, 'Suspeito')).join('') : '<p class="mut">Nada suspeito detectado.</p>') +
      (sentiment ? '<h4>Sentimento das avaliações</h4><div class="card">' +
        (sentiment.positivePct != null ? 'Positivas: <b>' + Math.round(sentiment.positivePct) + '%</b> • ' : '') +
        (sentiment.negativePct != null ? 'Negativas: <b>' + Math.round(sentiment.negativePct) + '%</b> • ' : '') +
        (sentiment.avgRating != null ? 'Nota média: <b>' + sentiment.avgRating + '</b>' : '') +
        (sentiment.summary ? '<br>' + v12Esc(sentiment.summary) : '') +
        (v12List(sentiment.themes).length ? '<br><span class="mut">Temas: ' + v12List(sentiment.themes).map(t => v12Esc(typeof t === 'string' ? t : (t.label || t.theme || ''))).join(', ') + '</span>' : '') +
        '</div>' : '');
  } catch { box.innerHTML = '<p class="mut">Central de operações indisponível no momento.</p>'; }
}
async function applyAdminOpV12(index) {
  const suggestions = v12List(adminOpsState && (adminOpsState.suggestions || adminOpsState.actions));
  const s = suggestions[index]; if (!s) return;
  try {
    await api('/api/admin/ops/apply', 'POST', {
      suggestionId: typeof s === 'object' ? (s.id || null) : null,
      id: typeof s === 'object' ? (s.id || null) : null,
      action: typeof s === 'object' ? (s.action || s.type || null) : s,
      suggestion: s
    });
    toast('Sugestão aplicada.');
    loadAdminOpsV12(); refreshAdmin();
  } catch (e) { toast(e.message); }
}
async function loadRepositionV12() {
  const box = $('drv-reposition'); if (!box || !driver) return;
  try {
    const r = await api('/api/drivers/' + driver.id + '/reposition');
    const rep = r.reposition || r;
    const zone = rep.zoneName || rep.label || rep.address || rep.zone;
    if (!zone && !rep.recommendation) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card v12-card reposition-card"><h3>Onde se posicionar</h3>' +
      '<p>' + v12Esc(rep.recommendation || ('Vá para ' + zone + ' — maior chance de corrida agora.')) + '</p>' +
      '<p class="mut">' + [zone ? 'Zona: ' + zone : null,
        rep.distanceKm != null ? String(rep.distanceKm).replace('.', ',') + ' km de você' : null,
        rep.etaMin != null ? '~' + rep.etaMin + ' min' : null,
        rep.expectedRides != null ? '~' + rep.expectedRides + ' pedidos esperados' : null,
        rep.surgeLabel || null].filter(Boolean).map(v12Esc).join(' • ') + '</p>' +
      '<button class="btn" onclick="loadRepositionV12()">Atualizar sugestão</button></div>';
  } catch { box.innerHTML = ''; }
}

// ---------- 7. Manutenção e lucro real ----------
let maintenanceState = null;
function profitHtml(e) {
  const p = (e && (e.profit || e.profitReal)) || {};
  const m = maintenanceState || (e && e.maintenance) || {};
  const gross = v12First(p, ['grossCents', 'revenueCents', 'gross']) ?? (e && e.day);
  const fuel = v12First(p, ['fuelCents', 'fuelCostCents', 'fuel']) ?? m.fuelCostCents;
  const maint = v12First(p, ['maintenanceCents', 'maintenanceCostCents', 'maintenance']) ?? m.maintenanceCostCents;
  let profit = v12First(p, ['profitCents', 'netCents', 'netProfitCents', 'profit']);
  if (profit == null && gross != null) profit = v12Cents(gross) - (v12Cents(fuel) || 0) - (v12Cents(maint) || 0);
  const perKm = v12First(p, ['costPerKmCents', 'costPerKm']) ?? m.costPerKmCents;
  const km = v12First(p, ['kmDriven', 'distanceKm']) ?? m.kmDriven;
  if (gross == null && profit == null) return '';
  const row = (label, v, strong) => '<div class="pb-row' + (strong ? ' total' : '') + '"><span>' + label + '</span><span>' + v12Money(v) + '</span></div>';
  return '<div class="card v12-card profit-card"><h3>Lucro real de hoje</h3><div class="price-breakdown">' +
    row('Bruto (corridas)', gross) +
    row('Combustível (estimado)', fuel == null ? null : -Math.abs(v12Cents(fuel))) +
    row('Manutenção (rateio)', maint == null ? null : -Math.abs(v12Cents(maint))) +
    row('Lucro real', profit, true) +
    (perKm != null ? '<div class="pb-row"><span>Custo por km</span><span>' + v12Money(perKm) + '/km</span></div>' : '') +
    (km != null ? '<div class="pb-row"><span>Km rodados</span><span>' + String(km).replace('.', ',') + ' km</span></div>' : '') +
    '</div><p class="mut">Estimativa com base no seu consumo, preço do combustível e serviços cadastrados abaixo.</p></div>';
}
function renderProfitV12(e) {
  const box = $('drv-profit'); if (!box) return;
  box.innerHTML = profitHtml(e || lastEarnings);
}
function maintenanceHtml(m) {
  m = m || {};
  const due = v12List(m.due || m.reminders || m.upcoming);
  const services = v12List(m.services || m.history);
  const odo = v12First(m, ['odometerKm', 'currentKm', 'km']);
  return '<details class="v12-details" id="drv-maintenance-details"><summary>Manutenção do veículo</summary>' +
    (odo != null ? '<p>Odômetro atual: <b>' + Number(odo).toLocaleString('pt-BR') + ' km</b>' +
      (m.nextServiceKm ? ' • próximo serviço aos <b>' + Number(m.nextServiceKm).toLocaleString('pt-BR') + ' km</b>' : '') + '</p>' : '') +
    (due.length ? '<h4>Lembretes de manutenção</h4>' + due.map(d => {
      const label = typeof d === 'string' ? d : (d.label || d.type || d.service || 'Serviço');
      const when = typeof d === 'object' ? [d.dueKm != null ? 'aos ' + Number(d.dueKm).toLocaleString('pt-BR') + ' km' : null,
        d.kmLeft != null ? 'faltam ' + d.kmLeft + ' km' : null,
        d.dueDate ? 'até ' + new Date(d.dueDate).toLocaleDateString('pt-BR') : null,
        d.overdue ? 'VENCIDO' : null].filter(Boolean).join(' • ') : '';
      return '<div class="doc-warn' + (d.overdue ? ' expired' : '') + '"><b>' + v12Esc(label) + '</b>' + (when ? ' — ' + v12Esc(when) : '') + '</div>';
    }).join('') : '<p class="mut">Nenhum serviço vencendo. Cadastre os serviços para receber lembretes.</p>') +
    (services.length ? '<h4>Serviços registrados</h4>' + services.slice(0, 8).map(s =>
      '<div class="card">' + v12Esc(s.type || s.label || 'Serviço') +
      (s.km != null ? ' • ' + Number(s.km).toLocaleString('pt-BR') + ' km' : '') +
      (s.costCents != null ? ' • ' + BRL(s.costCents) : '') +
      (s.date ? '<br><span class="mut">' + new Date(s.date).toLocaleDateString('pt-BR') + '</span>' : '') + '</div>').join('') : '') +
    '<h4>Registrar / atualizar</h4>' +
    '<div class="row"><label class="grow">Odômetro atual (km)<input id="maint-odometer" type="number" inputmode="numeric" value="' + (odo == null ? '' : odo) + '"></label>' +
    '<label class="grow">Próximo serviço (km)<input id="maint-next-km" type="number" inputmode="numeric" value="' + (m.nextServiceKm || '') + '"></label></div>' +
    '<div class="row"><label class="grow">Serviço feito<select id="maint-service-type">' +
    '<option value="">— nenhum agora —</option><option value="oleo">Troca de óleo</option><option value="freios">Freios</option>' +
    '<option value="pneus">Pneus</option><option value="revisao">Revisão geral</option><option value="outro">Outro</option></select></label>' +
    '<label class="grow">Custo do serviço (R$)<input id="maint-service-cost" type="number" inputmode="decimal" step="0.01"></label></div>' +
    '<div class="row"><label class="grow">Consumo (km/litro)<input id="maint-consumption" type="number" inputmode="decimal" step="0.1" value="' + (m.consumptionKmPerLiter || '') + '"></label>' +
    '<label class="grow">Combustível (R$/litro)<input id="maint-fuel-price" type="number" inputmode="decimal" step="0.01" value="' + (m.fuelPriceCentsPerLiter ? (m.fuelPriceCentsPerLiter / 100).toFixed(2) : '') + '"></label></div>' +
    '<button class="btn green" onclick="saveMaintenanceV12()">Salvar manutenção</button></details>';
}
async function loadMaintenanceV12() {
  if (!driver) return;
  try {
    const r = await api('/api/drivers/' + driver.id + '/maintenance');
    maintenanceState = r.maintenance || r;
  } catch { maintenanceState = maintenanceState || {}; }
  const box = $('drv-maintenance');
  if (box) {
    const wasOpen = box.querySelector('details') && box.querySelector('details').open;
    box.innerHTML = maintenanceHtml(maintenanceState);
    if (wasOpen && box.querySelector('details')) box.querySelector('details').open = true;
  }
  renderProfitV12(lastEarnings);
}
async function saveMaintenanceV12() {
  if (!driver) return;
  const odometerKm = v12Num($('maint-odometer').value);
  const nextServiceKm = v12Num($('maint-next-km').value);
  const serviceType = $('maint-service-type').value;
  const serviceCost = parseFloat($('maint-service-cost').value);
  const consumption = parseFloat($('maint-consumption').value);
  const fuelPrice = parseFloat($('maint-fuel-price').value);
  const body = {
    odometerKm, currentKm: odometerKm, nextServiceKm,
    consumptionKmPerLiter: Number.isFinite(consumption) ? consumption : null,
    fuelPriceCentsPerLiter: Number.isFinite(fuelPrice) ? Math.round(fuelPrice * 100) : null,
    services: serviceType ? [{ type: serviceType, km: odometerKm, date: new Date().toISOString(),
      costCents: Number.isFinite(serviceCost) ? Math.round(serviceCost * 100) : 0 }] : []
  };
  try {
    const r = await api('/api/drivers/' + driver.id + '/maintenance', 'POST', body);
    maintenanceState = r.maintenance || r;
    toast('Manutenção salva. Lembretes e lucro real atualizados.');
    loadMaintenanceV12(); loadEarnings();
  } catch (e) { toast(e.message); }
}

// ---------- 8. Personalização ----------
async function loadSuggestionsV12() {
  const box = $('pax-suggestions'); if (!box || !passenger) return;
  try {
    const r = await api('/api/passengers/' + passenger.id + '/suggestions');
    const s = r.suggestions && !Array.isArray(r.suggestions) ? r.suggestions : r;
    const dests = v12List(s.frequentDestinations || s.destinations || (Array.isArray(s) ? s : []));
    const times = v12List(s.frequentTimes || s.times);
    if (!dests.length && !times.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="row suggestion-chips">' +
      dests.slice(0, 2).map((d, i) => {
        const label = d.label || d.address || d.toLabel || 'Destino frequente';
        return '<button type="button" class="suggestion-chip" data-sug="' + i + '">' + v12Esc(label) +
          (d.count ? ' <small>' + d.count + 'x</small>' : '') + '</button>';
      }).join('') + '</div>' +
      (times.length ? '<p class="mut">Você costuma pedir ' + times.slice(0, 3).map(t =>
        v12Esc(typeof t === 'string' ? t : (t.label || (t.hour != null ? 'às ' + t.hour + 'h' : '')))).filter(Boolean).join(', ') + '.</p>' : '');
    box.querySelectorAll('[data-sug]').forEach(btn => btn.addEventListener('click', () => {
      const d = dests[+btn.dataset.sug]; if (!d) return;
      const label = d.address || d.label || d.toLabel;
      if (d.lat != null && d.lng != null) useFavorite(d.lat, d.lng, label);
      else { $('dest-input').value = label; $('dest-input').dispatchEvent(new Event('input', { bubbles: true })); $('dest-input').focus(); }
    }));
  } catch { box.innerHTML = ''; }
}
async function loadShiftPlanV12() {
  const box = $('drv-shift-plan'); if (!box || !driver) return;
  try {
    const r = await api('/api/drivers/' + driver.id + '/shift-plan');
    const plan = r.shiftPlan || r.plan || r;
    const windows = v12List(plan.windows || plan.bestWindows || plan.shifts);
    if (!windows.length && !plan.recommendation) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card v12-card"><h3>Plano de turno</h3>' +
      (plan.recommendation ? '<p>' + v12Esc(plan.recommendation) + '</p>' : '') +
      windows.slice(0, 5).map(w => '<div class="pb-row"><span>' +
        v12Esc(w.label || ((w.from || w.startHour) + 'h–' + (w.to || w.endHour) + 'h')) + '</span><span>' +
        (w.expectedEarningsCents != null ? '~' + BRL(w.expectedEarningsCents)
          : w.expectedRides != null ? '~' + w.expectedRides + ' corridas' : v12Esc(w.demandLevel || '')) +
        '</span></div>').join('') +
      (plan.goalEta ? '<p class="mut">Meta do dia prevista para ' + v12Esc(plan.goalEta) + '.</p>' : '') + '</div>';
  } catch { box.innerHTML = ''; }
}
async function loadSmartNotificationsV12(roleName) {
  const me = v12Me(roleName); if (!me) return;
  const ids = roleName === 'driver' ? ['drv-smart-notif'] : ['pax-smart-notif', 'pax-smart-notif-history'];
  try {
    const r = await api('/api/smart-notifications?role=' + roleName + '&userId=' + me.id);
    const list = v12List(r.notifications || r);
    const html = list.length ? list.slice(0, 10).map(n => {
      const text = typeof n === 'string' ? n : (n.text || n.message || n.title || '');
      const when = typeof n === 'object' && n.createdAt ? new Date(n.createdAt).toLocaleString('pt-BR') : '';
      return '<div class="card smart-notif">' + v12Esc(text) + (when ? '<br><span class="mut">' + when + '</span>' : '') + '</div>';
    }).join('') : '<p class="mut">Sem avisos inteligentes no momento.</p>';
    ids.forEach(id => { if ($(id)) $(id).innerHTML = html; });
  } catch { ids.forEach(id => { if ($(id)) $(id).innerHTML = '<p class="mut">Sem avisos inteligentes no momento.</p>'; }); }
}

// ---------- Conta: cartões v12 (passageiro e motorista) ----------
function safetyTogglesHtml(roleName) {
  const crash = crashOptIn(roleName), distress = distressOptIn(roleName);
  return '<details class="v12-details"><summary>Segurança avançada</summary>' +
    '<label class="switch-row"><span>Detecção de impacto<br><small class="mut">Usa o sensor de movimento do aparelho só durante a corrida. Se detectar um impacto forte, pergunta se você está bem e escala o alerta se não houver resposta.</small></span>' +
    '<input type="checkbox" ' + (crash ? 'checked' : '') + ' onchange="setCrashOptIn(\'' + roleName + '\',this)"></label>' +
    '<label class="switch-row"><span>Escuta de socorro<br><small class="mut">Durante a corrida, o reconhecimento de voz acontece no aparelho/navegador e procura frases de socorro. Não há gravação contínua enviada — só um alerta discreto se uma frase de socorro for reconhecida.</small></span>' +
    '<input type="checkbox" ' + (distress ? 'checked' : '') + ' onchange="setDistressOptIn(\'' + roleName + '\',this)"></label>' +
    '</details>';
}
function renderV12AccountCards() {
  const pax = $('pax-v12-account');
  if (pax && !pax.dataset.done) {
    pax.dataset.done = '1';
    pax.innerHTML =
      '<h3>Modo seguro</h3>' +
      '<label class="switch-row"><span>Modo seguro nas minhas corridas<br><small class="mut">O motorista recebe uma nota preventiva, a corrida fica destacada para acompanhamento e os recursos de segurança ficam em evidência. Dá para ligar/desligar em cada pedido, na tela Início.</small></span>' +
      '<input id="pax-safety-mode-toggle" type="checkbox" onchange="setSafetyModeV12(this)"></label>' +
      safetyTogglesHtml('passenger') + identityCardHtml('passenger');
  }
  const drv = $('drv-v12-account');
  if (drv && !drv.dataset.done) {
    drv.dataset.done = '1';
    drv.innerHTML = '<h3>Segurança e identidade</h3>' +
      safetyTogglesHtml('driver') + identityCardHtml('driver');
  }
  const tg = $('pax-safety-mode-toggle');
  if (tg && passenger) {
    tg.checked = !!(passenger.safetyMode || passenger.safety_mode);
    const cb = $('ride-safety-mode'); if (cb) cb.checked = tg.checked;
  }
}
function refreshV12ForRole() {
  renderV12AccountCards();
  if (passenger) { loadSuggestionsV12(); loadSmartNotificationsV12('passenger'); loadIdentityStatusV12('passenger'); }
  if (driver) {
    loadFatigueV12(); loadMaintenanceV12(); loadShiftPlanV12();
    loadRepositionV12(); loadSmartNotificationsV12('driver'); loadIdentityStatusV12('driver');
  }
  syncCrashListener(); syncDistressListener();
}

// Liga nos fluxos existentes sem trocar IDs/handlers.
const __origApplyPassenger = applyPassenger;
applyPassenger = function () { __origApplyPassenger(); renderV12AccountCards(); if (passenger) { loadSuggestionsV12(); loadSmartNotificationsV12('passenger'); loadIdentityStatusV12('passenger'); } };
const __origApplyDriver = applyDriver;
applyDriver = function () { __origApplyDriver(); renderV12AccountCards(); if (driver) { loadFatigueV12(); loadMaintenanceV12(); loadShiftPlanV12(); loadRepositionV12(); loadSmartNotificationsV12('driver'); loadIdentityStatusV12('driver'); } };
const __origLoadEarnings = loadEarnings;
loadEarnings = async function () {
  await __origLoadEarnings();
  renderProfitV12(lastEarnings);
  if (lastEarnings && lastEarnings.fatigue && $('drv-fatigue')) {
    fatigueState = lastEarnings.fatigue; $('drv-fatigue').innerHTML = fatigueHtml(fatigueState);
  }
  if (lastEarnings && lastEarnings.maintenance && !maintenanceState) maintenanceState = lastEarnings.maintenance;
};
const __origShowPaxTab = showPaxTab;
showPaxTab = function (tab) {
  __origShowPaxTab(tab);
  if (tab === 'ride') { loadWeatherV12(); loadSuggestionsV12(); }
  if (tab === 'history') loadSmartNotificationsV12('passenger');
  if (tab === 'account') { renderV12AccountCards(); loadIdentityStatusV12('passenger'); }
};
const __origShowDrvTab = showDrvTab;
showDrvTab = function (tab) {
  __origShowDrvTab(tab);
  if (tab === 'offers') { loadWeatherV12(); loadRepositionV12(); }
  if (tab === 'earnings') { loadFatigueV12(); loadMaintenanceV12(); loadShiftPlanV12(); }
  if (tab === 'support') loadSmartNotificationsV12('driver');
  if (tab === 'account') { renderV12AccountCards(); loadIdentityStatusV12('driver'); loadFatigueV12(); }
};
const __origShowAdminTab = showAdminTab;
showAdminTab = function (tab) {
  __origShowAdminTab(tab);
  if (tab === 'overview') { loadAdminOpsV12(); loadAdminIdentityReviews(); }
  if (tab === 'drivers') loadAdminIdentityReviews();
};

window.__viaV12 = { detectCrashImpact, parseDistressPhrase, loadWeatherV12, loadFatigueV12,
  loadAdminOpsV12, loadAdminIdentityReviews, loadMaintenanceV12, loadSuggestionsV12,
  loadShiftPlanV12, loadSmartNotificationsV12, loadRepositionV12, refreshV12ForRole };

(function initViaV12() {
  renderV12AccountCards();
  loadWeatherV12();
  setInterval(loadWeatherV12, 10 * 60 * 1000);           // clima a cada 10 min
  setInterval(() => { syncCrashListener(); syncDistressListener(); }, 3000); // sensores só em corrida ativa
  setInterval(() => { if (driver && appMode === 'driver') { loadFatigueV12(); loadRepositionV12(); } }, 5 * 60 * 1000);
  setInterval(() => {
    if (appMode === 'passenger') loadSmartNotificationsV12('passenger');
    if (appMode === 'driver') loadSmartNotificationsV12('driver');
  }, 5 * 60 * 1000);
  setTimeout(refreshV12ForRole, 600);
})();

// ================= v16: telas internas motorista + conta passageiro (prints reais) =================
let __drvStats = null, __paxSummary = null;
const fmtRate = v => v == null ? '--' : String(v).replace('.', ',');
const fmtPct = v => v == null ? '--' : v + '%';
function initials(name){ return String(name||'?').trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase() || '?'; }
function avatarHtml(url, name, cls){
  if (url) return '<span class="v16-avatar '+(cls||'')+'"><img src="'+escHtml(url)+'" alt=""></span>';
  return '<span class="v16-avatar '+(cls||'')+'" aria-hidden="true">'+escHtml(initials(name))+'</span>';
}
async function loadDriverStats(){
  if (!driver) return null;
  try { __drvStats = await api('/api/drivers/' + driver.id + '/profile-stats'); } catch { __drvStats = null; }
  updateEntradaBadge(__drvStats && __drvStats.unreadNotifications);
  return __drvStats;
}
function updateEntradaBadge(n){
  const btn = document.querySelector('#drv-bottomnav [data-dtab="support"]');
  if (!btn) return;
  let b = btn.querySelector('.nav-badge');
  if (n > 0) { if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; btn.appendChild(b); } b.textContent = n > 9 ? '9+' : n; }
  else if (b) b.remove();
}
function drvScreen(html){
  const home = $('drv-menu-home'), scr = $('drv-screen'), det = $('drv-account-details');
  if (home) home.classList.add('hidden');
  if (det) det.classList.add('hidden');
  if (scr) { scr.innerHTML = html; scr.classList.remove('hidden'); }
  window.scrollTo(0,0);
}
function closeDrvScreen(){
  const home = $('drv-menu-home'), scr = $('drv-screen'), det = $('drv-account-details');
  if (scr) scr.classList.add('hidden');
  if (det) det.classList.add('hidden');
  if (home) home.classList.remove('hidden');
  renderDriverMenu();
}
async function renderDriverMenu(){
  const box = $('drv-menu-home'); if (!box || !driver) return;
  const st = __drvStats || await loadDriverStats();
  const rating = st && st.avgRating != null ? '&#9733;' + fmtRate(st.avgRating.toFixed(2)) : '&#9733; --';
  const level = (st && st.level) || driverLevel();
  box.innerHTML =
    '<button type="button" class="drv-menu-head" onclick="openDriverProfile()">' +
      '<span class="v16-avatar-wrap">' + avatarHtml(driver.photoUrl, driver.name, 'lg') + '<span class="level-diamond" aria-hidden="true">&#9670;</span></span>' +
      '<span class="drv-menu-who"><b>' + escHtml(driver.name) + '</b><small>' + rating + ' · ' + escHtml(level) + '</small></span></button>' +
    '<nav class="drv-menu-big" aria-label="Menu do motorista">' +
      '<button type="button" onclick="openDriverReferrals()">Indicações</button>' +
      '<button type="button" onclick="showDrvTab(\'discover\')">Descubra</button>' +
      '<button type="button" onclick="openViaPro()">Via Pro</button>' +
      '<button type="button" onclick="openDriverWallet()">Carteira</button>' +
      '<button type="button" onclick="openDriverConta()">Conta</button>' +
    '</nav><div class="drv-menu-div"></div>' +
    '<nav class="drv-menu-small" aria-label="Ajuda">' +
      '<button type="button" onclick="showDrvTab(\'support\')">Ajuda</button>' +
      '<button type="button" onclick="openDriverInfo(\'dicas\')">Dicas e informações</button>' +
    '</nav>';
}
function statCard(value, label, proOk){
  return '<div class="v16-stat"><b>' + value + '</b><span>' + label + '</span>' +
    (proOk ? '<small class="v16-pro-badge">&#10003; Via Pro</small>' : '') + '</div>';
}
async function openDriverProfile(){
  const st = __drvStats || await loadDriverStats(); if (!st) return toast('Não consegui carregar seu perfil agora.');
  const g = st.goals;
  const since = st.memberSince ? new Date(st.memberSince) : null;
  const months = since ? Math.max(0, Math.round((Date.now() - since) / (30.44*864e5))) : 0;
  const tenure = months >= 12 ? Math.floor(months/12) + (Math.floor(months/12)===1?' ano':' anos') + (months%12 ? ' e ' + (months%12) + (months%12===1?' mês':' meses') : '') : months + (months===1?' mês':' meses');
  drvScreen(
    '<button type="button" class="v16-close" onclick="closeDrvScreen()" aria-label="Fechar">&#10005;</button>' +
    '<h2 class="v16-title">Perfil</h2>' +
    '<div class="v16-profile-card"><span class="v16-avatar-wrap gold">' + avatarHtml(driver.photoUrl, driver.name, 'xl') +
      '<span class="level-tag">&#9670; ' + escHtml(st.level.replace('Via ','')) + '</span></span>' +
      '<div><b class="v16-profile-name">' + escHtml(driver.name) + '</b><br>' +
      '<button type="button" class="v16-pill" onclick="openDriverInfo(\'publico\')">Ver perfil público</button></div></div>' +
    '<h3 class="v16-section">Viagens</h3><div class="v16-grid2">' +
      statCard(st.avgRating != null ? fmtRate(st.avgRating.toFixed(2)) + '&#9733;' : '--', 'Avaliação média em estrelas', g.rating.ok) +
      statCard(fmtPct(st.trips.cancellationRate), 'Taxa de cancelamento', g.cancellation.ok) +
      statCard(fmtPct(st.trips.acceptanceRate), 'Taxa de aceitação', g.acceptance.ok) +
    '</div>' +
    '<h3 class="v16-section">Entregas</h3><div class="v16-grid2">' +
      statCard(fmtPct(st.deliveries.cancellationRate), 'Taxa de cancelamento', false) +
      statCard(fmtPct(st.deliveries.acceptanceRate), 'Taxa de aceitação', false) +
      statCard(fmtPct(st.deliveries.satisfactionRate), 'Taxa de satisfação', false) +
      statCard(fmtPct(st.deliveries.punctualityRate), 'Taxa de pontualidade', false) +
    '</div>' +
    '<h3 class="v16-section">Relatórios</h3>' +
    '<div class="v16-report-card">' + icon('receipt') + '<span>' + (st.totals.all ? st.totals.all + ' viagens e entregas concluídas no Via' : 'Não há relatórios para mostrar') + '</span></div>' +
    '<h3 class="v16-section">Destaques da trajetória</h3><div class="v16-grid2">' +
      '<div class="v16-highlight"><div class="v16-illo pin-illo">' + icon('pin') + '</div><b>' + st.totals.all + '</b><span>Total de viagens</span></div>' +
      '<div class="v16-highlight"><div class="v16-illo">' + icon('calendar') + '</div><b>' + tenure + '</b><span>Tempo usando o Via</span></div>' +
      '<div class="v16-highlight"><div class="v16-illo">' + icon('steering') + '</div><b>' + st.totals.trips + '</b><span>Viagens</span></div>' +
      '<div class="v16-highlight"><div class="v16-illo">' + icon('bag') + '</div><b>' + st.totals.deliveries + '</b><span>Entregas</span></div>' +
    '</div>');
}
function contaRow(iconName, label, action){
  return '<button type="button" class="v16-conta-row" onclick="' + action + '">' + icon(iconName) + '<span>' + label + '</span><span class="menu-chev">›</span></button>';
}
function openDriverConta(){
  drvScreen(
    '<button type="button" class="v16-close" onclick="closeDrvScreen()" aria-label="Voltar">←</button>' +
    '<h2 class="v16-title">Conta</h2>' +
    '<button type="button" class="v16-vehicle-row" onclick="openDriverVehicles()">' +
      '<span class="veh-thumb">' + vehiclePhotoHtml(driver.vehicle || { model: driver.carModel, bodyType: 'hatch' }, { bg: '#171a1f' }) + '</span>' +
      '<span class="grow"><b>Veículos</b><small>' + escHtml(vehicleShortLabel(driver.vehicle, driver.carModel)) + ' ' + escHtml(driver.plate || '') + '</small></span></button>' +
    '<nav class="v16-conta-list" aria-label="Conta">' +
      contaRow('bag','Portal de oportunidades',"showDrvTab('discover')") +
      contaRow('idcard','Documentos',"openDriverDetails('Documentos')") +
      contaRow('cash','Repasse de ganhos',"openDriverWallet()") +
      contaRow('receipt','Informações fiscais',"openDriverInfo('fiscal')") +
      contaRow('pin','Gerenciar conta do Via',"openDriverDetails('Configurações')") +
      contaRow('pin','Editar endereço',"openDriverInfo('endereco')") +
      contaRow('info','Sobre',"openDriverInfo('sobre')") +
      contaRow('verified','Seguro',"openDriverInfo('seguro')") +
      contaRow('verified','Privacidade',"openDriverInfo('privacidade')") +
      contaRow('sliders','Configurações do app',"openDriverDetails('Configurações')") +
    '</nav><div class="drv-menu-div"></div>' +
    '<button type="button" class="v16-conta-row plain" onclick="showEntry()"><span>Trocar conta</span><span class="menu-chev">›</span></button>' +
    '<button type="button" class="v16-sair" onclick="logoutDriver()">Sair</button>');
}
function openDriverDetails(heading){
  const home = $('drv-menu-home'), scr = $('drv-screen'), det = $('drv-account-details');
  if (home) home.classList.add('hidden');
  if (scr) scr.classList.add('hidden');
  if (det) det.classList.remove('hidden');
  setTimeout(() => scrollToHeading(heading), 60);
}
async function openDriverWallet(){
  const st = __drvStats || await loadDriverStats(); if (!st) return toast('Não consegui carregar a carteira agora.');
  const w = st.wallet;
  const repasses = (w.withdrawals || []).map(x =>
    '<div class="v16-repasse">' + icon('bolt') + '<span class="grow"><b>Saque Via</b><small>' +
    new Date(x.createdAt).toLocaleDateString('pt-BR') + ' · ' + escHtml(x.status === 'requested' ? 'solicitado' : x.status) +
    '</small></span><b>' + BRL(x.amountCents) + '</b></div>').join('');
  drvScreen(
    '<div class="v16-toprow"><button type="button" class="v16-close" onclick="closeDrvScreen()" aria-label="Fechar">&#10005;</button><b>Carteira</b></div>' +
    '<div class="v16-saldo"><small>Saldo</small><b class="v16-saldo-value">' + BRL(w.creditCents) + '</b>' +
      (w.pendingWithdrawal ? '<span>Transferência solicitada: ' + BRL(w.pendingWithdrawal.amountCents) + ' (aguardando o admin)</span>' : '<span>Crédito disponível para aceitar corridas</span>') +
      '<button type="button" class="v16-transferir" onclick="showDrvTab(\'earnings\');setTimeout(()=>scrollToHeading(\'Carteira e crédito\'),80)">' + icon('bolt') + ' Transferir</button></div>' +
    '<div class="v16-row-between"><h3 class="v16-section">Repasses de ganhos</h3><button type="button" class="v16-link" onclick="showDrvTab(\'earnings\')">Ver tudo</button></div>' +
    '<p class="mut">Últimos repasses de ganhos</p>' +
    '<div class="v16-repasses">' + (repasses || '<p class="mut">Nenhum repasse ainda. Solicite um saque em Ganhos.</p>') + '</div>' +
    '<div class="v16-pix-row">' + icon('bank') + '<span class="grow"><b>Forma de repasse de ganhos</b><small>' +
      (w.pixKeyMasked ? 'Pix ' + escHtml(w.pixKeyMasked) : 'Nenhuma chave Pix cadastrada ainda') + '</small></span><span class="menu-chev">›</span></div>');
}
async function openViaPro(){
  const st = __drvStats || await loadDriverStats(); if (!st) return toast('Não consegui carregar o Via Pro agora.');
  const g = st.goals;
  const goalRow = (goal, fmt) => {
    const pct = goal.value == null ? 0 : Math.min(100, Math.round((goal.label.includes('cancelamento') ? (goal.value <= goal.target ? 100 : Math.max(0, 100 - (goal.value - goal.target) * 4)) : goal.value / goal.target * 100)));
    return '<div class="v16-goal"><div class="v16-row-between"><b>' + goal.label + '</b><span>' + fmt(goal.value) + ' / meta ' + fmt(goal.target) + (goal.ok ? ' <small class="v16-pro-badge">&#10003; Via Pro</small>' : '') + '</span></div>' +
      '<div class="progress"><div style="width:' + pct + '%"></div></div></div>';
  };
  drvScreen(
    '<button type="button" class="v16-close" onclick="closeDrvScreen()" aria-label="Voltar">←</button>' +
    '<h2 class="v16-title">Via Pro</h2>' +
    '<div class="v16-profile-card"><span class="level-diamond big">&#9670;</span><div><b class="v16-profile-name">' + escHtml(st.level) + '</b><br><span class="mut">Seu nível atual no Via</span></div></div>' +
    '<h3 class="v16-section">Suas metas</h3>' +
    goalRow(g.rating, v => v == null ? '--' : fmtRate(Number(v).toFixed(2)) + '&#9733;') +
    goalRow(g.acceptance, v => fmtPct(v)) +
    goalRow(g.cancellation, v => fmtPct(v)) +
    goalRow(g.identity, v => v ? 'verificada' : 'pendente') +
    '<h3 class="v16-section">Benefícios</h3>' +
    '<div class="v16-report-card">' + icon('trophy') + '<span>Motoristas bem avaliados e verificados têm prioridade no modo segurança e nas missões com bônus em Ganhos.</span></div>' +
    '<button type="button" class="btn big" onclick="showDrvTab(\'earnings\')">Ver missões e ganhos</button>');
}
function openDriverReferrals(){
  drvScreen(
    '<button type="button" class="v16-close" onclick="closeDrvScreen()" aria-label="Voltar">←</button>' +
    '<h2 class="v16-title">Indicações</h2>' +
    '<div class="v16-report-card">' + icon('megaphone') + '<span>Seu código de indicação: <b>' + escHtml(driver.referralCode || '—') + '</b><br>Quem usa ganha cupom de R$ 5 e você também.</span></div>' +
    '<button type="button" class="btn big" onclick="shareReferral()">Compartilhar código</button>');
}
function openDriverInfo(kind){
  const texts = {
    dicas: ['Dicas e informações','Fique online nos horários de pico, mantenha o crédito positivo para aceitar corridas e confira as zonas de demanda no Descubra.'],
    publico: ['Perfil público','O passageiro vê seu nome, foto, avaliação, veículo e placa ao aceitar a corrida. Nada além disso é compartilhado.'],
    fiscal: ['Informações fiscais','Seus ganhos ficam registrados em Ganhos e no extrato da Carteira. Para nota ou declaração, fale com o admin pelo suporte.'],
    endereco: ['Editar endereço','Seu endereço de cadastro é conferido pelo admin. Para alterar, fale com o suporte na Entrada.'],
    sobre: ['Sobre o Via','Via é o aplicativo de corridas e entregas de Boituva/SP: passageiro, motorista e admin ligados em tempo real.'],
    seguro: ['Seguro','O Via não vende seguro dentro do app. Em emergência, use o escudo de segurança (190/192) durante a corrida.'],
    privacidade: ['Privacidade','Coletamos nome, telefone, documentos e localização só para operar as corridas. Não vendemos seus dados.'],
  };
  const t = texts[kind] || texts.sobre;
  drvScreen('<button type="button" class="v16-close" onclick="openDriverConta()" aria-label="Voltar">←</button>' +
    '<h2 class="v16-title">' + t[0] + '</h2><p class="v16-info-text">' + t[1] + '</p>');
}

// ---- passageiro: Conta v16 (branca) ----
async function renderPaxAccountV16(){
  const box = $('pax-account-v16'); if (!box) return;
  if (!passenger) { box.innerHTML = '<p class="mut">Entre para ver sua conta.</p>'; return; }
  try { __paxSummary = await api('/api/passengers/' + passenger.id + '/account-summary'); } catch { __paxSummary = null; }
  const s = __paxSummary;
  const rating = s && s.avgRating != null ? '&#9733; ' + fmtRate(s.avgRating.toFixed(2)) : '&#9733; --';
  const verified = s && s.verified;
  const loy = s && s.loyalty;
  const sc = s && s.safetyCheck;
  const ringPct = sc ? Math.round(sc.done / sc.total * 100) : 0;
  const row = (ic, title, sub, action, badge) =>
    '<button type="button" class="pax-conta-row" onclick="' + action + '">' + icon(ic) +
    '<span class="grow"><b>' + title + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span>' +
    (badge ? '<span class="pax-novo">' + badge + '</span>' : '') + '</button>';
  const info = (title, text) => "openPaxInfo('" + title + "','" + text + "')";
  box.innerHTML =
    '<div class="pax-conta-head"><div class="grow"><h2 class="pax-conta-name">' + escHtml(passenger.name) + '</h2>' +
      '<span class="pax-chip">' + rating + '</span> <span class="pax-chip">' + (verified ? 'Verificado' : 'Não verificado') + '</span></div>' +
      avatarHtml(passenger.photoUrl, passenger.name, 'xl gray') + '</div>' +
    '<div class="pax-grid2">' +
      '<button type="button" class="pax-tile" onclick="showPaxTab(\'help\')">' + icon('info') + '<span>Ajuda</span></button>' +
      '<button type="button" class="pax-tile" onclick="showPaxTab(\'wallet\')">' + icon('cash') + '<span>Carteira</span></button>' +
      '<button type="button" class="pax-tile" onclick="scrollToHeading(\'Segurança\')">' + icon('verified') + '<span>Segurança</span></button>' +
      '<button type="button" class="pax-tile" onclick="scrollToHeading(\'Suporte (falar com o admin)\')">' + icon('megaphone') + '<span>Mensagens</span></button>' +
    '</div>' +
    '<button type="button" class="pax-card" onclick="scrollToHeading(\'Fidelidade\')"><span class="grow"><b>Via Fidelidade</b><small>' +
      (loy ? loy.level + ' · ' + loy.points + ' pontos' + (loy.missing ? ' · faltam ' + loy.missing + ' para o cupom de ' + BRL(loy.couponCents) : '') : 'Pontos a cada viagem') +
      '</small></span>' + icon('trophy') + '</button>' +
    '<button type="button" class="pax-card" onclick="scrollToHeading(\'Segurança\')"><span class="grow"><b>Checagem de segurança</b><small>' +
      (sc ? sc.items.filter(i=>!i.done).map(i=>i.label).join(', ') || 'Tudo certo por aqui' : 'Confira seus itens de segurança') +
      '</small></span><span class="pax-ring" style="--pct:' + ringPct + '"><b>' + (sc ? sc.done + '/' + sc.total : '--') + '</b></span></button>' +
    '<div class="pax-card static"><span class="grow"><b>Redução estimada de CO₂</b><small>' +
      (s && s.co2.rides ? s.co2.savedKg + ' kg evitados em ' + s.co2.rides + (s.co2.rides===1?' viagem (':' viagens (') + s.co2.km + ' km) — estimativa' : 'Suas viagens com menor emissão aparecem aqui') +
      '</small></span>' + icon('trend') + '</div>' +
    '<button type="button" class="pax-card" onclick="shareReferral()"><span class="grow"><b>Traga amigos para o Via</b><small>Indique com o código ' +
      escHtml((s && s.referralCode) || passenger.referralCode || '—') + ' e vocês ganham cupom de R$ 5</small></span>' + icon('megaphone') + '</button>' +
    '<nav class="pax-conta-list" aria-label="Conta do passageiro">' +
      row('pin','Família','Contatos de confiança e corrida para terceiros',"scrollToHeading('Contatos de confiança')") +
      row('sliders','Configurações','','scrollToHeading(\'Configurações\')') +
      row('verified','Idosos','Gerencie a experiência da sua conta sênior',"scrollToHeading('Acessibilidade')",'Novidade') +
      row('bag','Enviar um presente','Cupom de indicação para um amigo','shareReferral()') +
      row('idcard','Contatos','Gerencie seus contatos no Via',"scrollToHeading('Contatos de confiança')") +
      row('steering','Ganhe dinheiro dirigindo ou fazendo entregas','','location.href=\'/motorista\'') +
      row('pin','Grupos salvos','Favoritos e dividir tarifa',"scrollToHeading('Favoritos')") +
      row('bag','Crie seu Perfil Corporativo','Automatize as despesas com viagens a trabalho',info('Perfil Corporativo','Fale com o admin pelo suporte para ativar viagens a trabalho na sua empresa.')) +
      row('bank','Via para Empresas','',info('Via para Empresas','Empresas de Boituva podem falar com o admin pelo suporte para condições especiais.')) +
      row('trophy','Vantagens de parceiros','',info('Vantagens de parceiros','Cupons e promoções ativas ficam na sua Carteira.')) +
      row('pin','Gerenciar conta do Via','','scrollToHeading(\'Configurações\')') +
      row('info','Jurídico','','showPaxTab(\'help\')') +
    '</nav>' +
    '<p class="pax-version">Via v22.0.0</p>';
}
function openPaxInfo(title, text){ toast(title + ': ' + text); }

// ================= v19: catálogo de veículos + ilustração "foto" do carro =================
let __vehicleCatalog = null;
const VEHICLE_COLOR_HEX = { Branco:'#f4f6f8', Preto:'#15181d', Prata:'#c8ccd2', Cinza:'#777d87', Vermelho:'#b91c1c', Azul:'#1d4ed8', Verde:'#15803d', Amarelo:'#eab308', Laranja:'#ea580c', Marrom:'#795548', Bege:'#d6c7a8', Vinho:'#7f1d2d', Dourado:'#c9a227', Roxo:'#6d28d9' };
function shadeHex(hex, amt) {
  const n = parseInt(String(hex || '#c8ccd2').replace('#', ''), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
}
function vehicleTitleLabel(v, fallback) {
  if (!v) return fallback || 'Veículo';
  const label = [v.year, v.brand, v.model].filter(Boolean).join(' ');
  return label || fallback || 'Veículo';
}
function vehiclePhotoSlug(v) {
  return String(v || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
// v22: foto REAL recortada sem fundo (cutout WebP transparente por marca,
// lazy load) pintada em tempo real na cor cadastrada (canvas). Fallback:
// foto original com fundo se o cutout falhar. Crédito Wikimedia mantido.
const __cutoutBrandLoads = {};
const __cutoutRecolorCache = {};
function vehicleCutoutBrandSlug(v) { return vehiclePhotoSlug(v && v.brand); }
function vehicleCutoutModelSlug(v) { return vehiclePhotoSlug(v && v.model); }
function vehiclePhotoHtml(v, opts) {
  opts = opts || {};
  const photo = (v && v.photo) || (v && v.brand && v.model
    ? '/vehicles/' + vehiclePhotoSlug(v.brand) + '-' + vehiclePhotoSlug(v.model) + '.jpg' : null);
  if (!photo || !v || !v.brand || !v.model) return vehicleIllustrationSvg(v, opts);
  const colorHex = (v && v.colorHex) || VEHICLE_COLOR_HEX[(v && v.color) || ''] || '';
  return '<img class="vehicle-photo vehicle-cutout-img" alt="Foto ' + escHtml(vehicleTitleLabel(v)) + '"' +
    ' data-cutout-brand="' + escHtml(vehicleCutoutBrandSlug(v)) + '"' +
    ' data-cutout-model="' + escHtml(vehicleCutoutModelSlug(v)) + '"' +
    ' data-cutout-color="' + escHtml(v.color || '') + '"' +
    ' data-cutout-colorhex="' + escHtml(colorHex) + '"' +
    ' data-photo-fallback="' + escHtml(photo) + '" loading="lazy">';
}
window.__vehFallback = function (img) {
  const d = document.createElement('div'); d.className = 'vehicle-photo-fallback';
  d.textContent = 'Foto do veículo indisponível'; return d.outerHTML;
};
function loadCutoutBrand(brandSlug) {
  if (window.__VIA_CUTOUTS && window.__VIA_CUTOUTS[brandSlug]) return Promise.resolve(window.__VIA_CUTOUTS[brandSlug]);
  if (__cutoutBrandLoads[brandSlug]) return __cutoutBrandLoads[brandSlug];
  __cutoutBrandLoads[brandSlug] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vehicles-cutout/' + brandSlug + '.js';
    s.onload = () => {
      const data = window.__VIA_CUTOUTS && window.__VIA_CUTOUTS[brandSlug];
      data ? resolve(data) : reject(new Error('cutout vazio'));
    };
    s.onerror = () => reject(new Error('cutout não carregou'));
    document.head.appendChild(s);
  });
  return __cutoutBrandLoads[brandSlug];
}
function smoothstepJs(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
function hexToRgb01(hex) {
  const n = parseInt(String(hex || '').replace('#', ''), 16);
  if (!Number.isFinite(n)) return null;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
// Pinta a carroceria do cutout na cor alvo preservando luz/sombra/reflexo.
// Peso = máscara da carroceria pré-computada (entry.mask: segmentação
// offline que separa vidro/pneu/grade/farol); sem máscara, heurística por
// cor dominante (meta). Retorna dataURL ou null.
function recolorCutoutToDataUrl(entry, colorHex) {
  return new Promise(resolve => {
    const target = hexToRgb01(colorHex);
    if (!entry || !entry.img || !target) return resolve(entry && entry.img || null);
    const img = new Image();
    const maskImg = entry.mask ? new Image() : null;
    let loaded = 0;
    const need = maskImg ? 2 : 1;
    const onLoad = () => { if (++loaded >= need) paint(); };
    img.onload = onLoad;
    if (maskImg) { maskImg.onload = onLoad; maskImg.onerror = onLoad; maskImg.src = entry.mask; }
    img.onerror = () => resolve(null);
    img.src = entry.img;
    function paint() {
      try {
        const w = img.naturalWidth, h = img.naturalHeight;
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, w, h);
        const px = data.data;
        let maskPx = null;
        if (maskImg && maskImg.naturalWidth) {
          const mc = document.createElement('canvas');
          mc.width = w; mc.height = h;
          const mctx = mc.getContext('2d', { willReadFrequently: true });
          mctx.drawImage(maskImg, 0, 0, w, h);
          maskPx = mctx.getImageData(0, 0, w, h).data;
        }
        const body = entry.body || { hue: 0, sat: 0, lum: 0.45, neutral: true };
        const bodyL = Math.max(0.08, body.lum || 0.45);
        for (let i = 0; i < px.length; i += 4) {
          const a = px[i + 3];
          if (a < 12) continue;
          const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const l = (mx + mn) / 2, d = mx - mn;
          const s = d; // croma
          let hue = 0;
          if (d > 0) {
            if (mx === r) hue = 60 * (((g - b) / d) % 6);
            else if (mx === g) hue = 60 * ((b - r) / d + 2);
            else hue = 60 * ((r - g) / d + 4);
            if (hue < 0) hue += 360;
          }
          let wgt;
          if (body.neutral) {
            wgt = 1 - smoothstepJs(0.07, 0.16, s);
          } else {
            let hd = Math.abs(hue - (body.hue || 0)) % 360;
            if (hd > 180) hd = 360 - hd;
            wgt = Math.max((1 - smoothstepJs(30, 58, hd)) * smoothstepJs(0.025, 0.08, s), (1 - smoothstepJs(0.07, 0.16, s)) * 0.92);
          }
          // janela de luminância em torno da carroceria: fora vidro/pneu/grade
          wgt *= smoothstepJs(bodyL - 0.40, bodyL - 0.17, l);
          wgt *= 1 - smoothstepJs(bodyL + 0.46, bodyL + 0.66, l);
          wgt *= smoothstepJs(0.03, 0.085, l); // preto absoluto (pneu/sombra) fica
          if (l > 0.93 && s < 0.05) wgt *= 0.3; // brilho especular/farol preservado
          if (maskPx) wgt = maskPx[i] / 255; // máscara pré-computada manda
          if (wgt <= 0.01) continue;
          let shade = Math.max(0.15, Math.min(2.0, l / bodyL));
          shade = Math.pow(shade, 0.62);
          let or_ = target[0] * shade, og = target[1] * shade, ob = target[2] * shade;
          if (shade > 1) { // reflexo claro sobre a cor (sem virar chapado)
            const k = Math.min(0.45, (shade - 1) * 0.55);
            or_ += (1 - or_) * k; og += (1 - og) * k; ob += (1 - ob) * k;
          }
          px[i] = Math.round(255 * (r + (Math.min(1, or_) - r) * wgt));
          px[i + 1] = Math.round(255 * (g + (Math.min(1, og) - g) * wgt));
          px[i + 2] = Math.round(255 * (b + (Math.min(1, ob) - b) * wgt));
        }
        ctx.putImageData(data, 0, 0);
        resolve(canvas.toDataURL('image/webp', 0.92));
      } catch { resolve(entry.img); }
    }
  });
}
async function hydrateVehicleCutout(img) {
  if (!img || img.dataset.cutoutDone) return;
  img.dataset.cutoutDone = '1';
  const brand = img.dataset.cutoutBrand, model = img.dataset.cutoutModel;
  const colorHex = img.dataset.cutoutColorhex || VEHICLE_COLOR_HEX[img.dataset.cutoutColor || ''] || '';
  const cacheKey = brand + '/' + model + '/' + (colorHex || 'orig');
  if (__cutoutRecolorCache[cacheKey]) { // re-render do poll: sem piscar
    img.src = __cutoutRecolorCache[cacheKey];
    img.classList.add('vehicle-cutout-ready');
    return;
  }
  const fallback = () => {
    img.classList.remove('vehicle-cutout-img');
    img.onerror = function () { this.outerHTML = window.__vehFallback(this); };
    if (img.dataset.photoFallback) img.src = img.dataset.photoFallback;
  };
  try {
    const models = await loadCutoutBrand(brand);
    const entry = models && models[model];
    if (!entry || !entry.img) return fallback();
    const key = brand + '/' + model + '/' + (colorHex || 'orig');
    if (!__cutoutRecolorCache[key])
      __cutoutRecolorCache[key] = colorHex ? await recolorCutoutToDataUrl(entry, colorHex) : entry.img;
    const url = __cutoutRecolorCache[key];
    if (!url) return fallback();
    img.src = url;
    img.classList.add('vehicle-cutout-ready');
  } catch { fallback(); }
}
function hydrateVehicleCutouts(root) {
  (root || document).querySelectorAll('img[data-cutout-brand]:not([data-cutout-done])')
    .forEach(img => hydrateVehicleCutout(img));
}
if (typeof MutationObserver !== 'undefined' && document.body) {
  new MutationObserver(muts => {
    for (const m of muts) for (const node of m.addedNodes) {
      if (node.nodeType !== 1) continue;
      if (node.matches && node.matches('img[data-cutout-brand]')) hydrateVehicleCutout(node);
      else if (node.querySelectorAll) hydrateVehicleCutouts(node);
    }
  }).observe(document.body, { childList: true, subtree: true });
}
function vehicleShortLabel(v, fallback) {
  if (!v) return fallback || 'Veículo';
  return [v.brand, v.model, v.year].filter(Boolean).join(' ') || fallback || 'Veículo';
}
// Ilustração própria 3/4 por carroceria, pintada na cor real do carro.
// Sem foto de fabricante: desenho vetorial limpo estilo catálogo.
function vehicleIllustrationSvg(v, opts) {
  opts = opts || {};
  const body = (v && v.bodyType) || 'hatch';
  const base = (v && v.colorHex) || VEHICLE_COLOR_HEX[(v && v.color) || 'Prata'] || '#c8ccd2';
  const light = shadeHex(base, 42), dark = shadeHex(base, -46), darker = shadeHex(base, -78);
  const bg = opts.bg || 'transparent';
  const gid = 'vg' + Math.random().toString(36).slice(2, 8);
  const shapes = {
    hatch: { body: 'M50 248 L64 202 Q70 180 108 168 L176 110 Q202 88 258 84 L388 84 Q434 86 470 120 L538 154 Q582 166 596 198 L600 248 Q600 268 576 268 L72 268 Q48 268 50 248 Z',
      glass: 'M196 118 L244 98 L332 98 L332 154 L158 154 Q176 132 196 118 Z M348 98 L394 98 Q428 100 456 128 L486 154 L348 154 Z',
      hood: 'M470 120 L538 154 Q582 166 596 198 L524 190 Q494 150 470 120 Z', roof: 'M258 84 L388 84 Q434 86 470 120 L448 108 Q418 94 382 94 L264 94 Q226 94 196 118 L176 110 Q202 88 258 84 Z',
      doors: 'M340 160 L340 258 M472 162 L494 258', wheelY: 266, wheelR: 46, frontX: 494, rearX: 154 },
    sedan: { body: 'M40 248 L58 206 Q66 184 112 174 L204 116 Q230 96 290 92 L402 92 Q446 94 486 128 L554 154 Q594 164 602 200 L604 248 Q604 268 580 268 L62 268 Q38 268 40 248 Z',
      glass: 'M222 124 L272 106 L344 106 L344 158 L186 158 Q202 138 222 124 Z M360 106 L404 106 Q436 108 466 134 L494 158 L360 158 Z',
      hood: 'M486 128 L554 154 Q594 164 602 200 L530 192 Q504 154 486 128 Z', roof: 'M290 92 L402 92 Q446 94 486 128 L462 116 Q432 102 396 102 L296 102 Q256 102 222 124 L204 116 Q230 96 290 92 Z',
      doors: 'M352 164 L352 258 M480 164 L502 258', wheelY: 266, wheelR: 46, frontX: 502, rearX: 146 },
    suv: { body: 'M58 254 L66 158 Q68 132 104 126 L150 78 Q166 60 216 58 L438 58 Q482 60 514 100 L560 138 Q594 152 600 194 L602 254 Q602 272 578 272 L80 272 Q56 272 58 254 Z',
      glass: 'M172 92 L216 72 L332 72 L332 134 L142 134 Q154 108 172 92 Z M348 72 L434 72 Q468 74 496 106 L522 134 L348 134 Z',
      hood: 'M514 100 L560 138 Q594 152 600 194 L534 186 Q520 138 514 100 Z', roof: 'M216 58 L438 58 Q482 60 514 100 L492 88 Q464 70 428 69 L222 69 Q188 70 172 92 L150 78 Q166 60 216 58 Z',
      doors: 'M340 140 L340 262 M494 142 L514 262 M120 58 L452 58', wheelY: 270, wheelR: 51, frontX: 500, rearX: 154 },
    picape: { body: 'M44 252 L48 176 Q50 160 72 158 L188 158 L232 102 Q248 84 296 82 L384 82 Q420 84 448 118 L470 148 L552 148 Q590 150 600 188 L602 252 Q602 270 578 270 L64 270 Q42 270 44 252 Z',
      glass: 'M250 110 L292 94 L338 94 L338 148 L216 148 Q232 124 250 110 Z M354 94 L388 94 Q414 96 434 122 L452 148 L354 148 Z',
      hood: 'M470 148 L552 148 Q590 150 600 188 L524 184 Q492 164 470 148 Z', roof: 'M296 82 L384 82 Q420 84 448 118 L426 106 Q404 92 378 92 L302 92 Q270 92 250 110 L232 102 Q248 84 296 82 Z',
      doors: 'M346 154 L346 260 M462 154 L462 260 M56 176 L188 176 L188 260 M56 176 L56 260', wheelY: 268, wheelR: 49, frontX: 500, rearX: 148 },
    van: { body: 'M60 256 L66 124 Q70 90 114 84 L424 76 Q482 76 526 120 L568 158 Q596 176 600 214 L602 256 Q602 272 580 272 L82 272 Q58 272 60 256 Z',
      glass: 'M100 114 L212 108 L212 166 L94 170 Q96 138 100 114 Z M228 106 L334 102 L334 166 L228 166 Z M450 100 Q490 104 520 138 L544 162 L450 164 Z',
      hood: 'M526 120 L568 158 Q596 176 600 214 L536 206 Q526 158 526 120 Z', roof: 'M114 84 L424 76 Q482 76 526 120 L502 108 Q470 88 418 88 L122 96 Q102 98 100 114 L66 124 Q70 90 114 84 Z',
      doors: 'M220 174 L220 260 M350 100 L350 260 M442 100 L442 260', wheelY: 270, wheelR: 47, frontX: 502, rearX: 154 },
  };
  const s = shapes[body] || shapes.hatch;
  const wheel = cx => '<g class="veh-wheel"><circle cx="' + cx + '" cy="' + s.wheelY + '" r="' + s.wheelR + '" fill="' + bg + '"/>' +
    '<circle cx="' + cx + '" cy="' + s.wheelY + '" r="' + (s.wheelR - 7) + '" fill="#101216"/>' +
    '<circle cx="' + cx + '" cy="' + s.wheelY + '" r="' + Math.round(s.wheelR * 0.52) + '" fill="#d7dce3"/>' +
    '<circle cx="' + cx + '" cy="' + s.wheelY + '" r="' + Math.round(s.wheelR * 0.2) + '" fill="#59616c"/>' +
    [0, 60, 120, 180, 240, 300].map(a => { const rad = a * Math.PI / 180, r1 = s.wheelR * 0.22, r2 = s.wheelR * 0.5;
      return '<line x1="' + (cx + Math.cos(rad) * r1).toFixed(1) + '" y1="' + (s.wheelY + Math.sin(rad) * r1).toFixed(1) +
        '" x2="' + (cx + Math.cos(rad) * r2).toFixed(1) + '" y2="' + (s.wheelY + Math.sin(rad) * r2).toFixed(1) + '" stroke="#59616c" stroke-width="5" stroke-linecap="round"/>'; }).join('') + '</g>';
  return '<svg class="vehicle-illustration veh-' + body + '" viewBox="0 0 640 360" role="img" aria-label="' + escHtml(vehicleTitleLabel(v)) + '" xmlns="http://www.w3.org/2000/svg">' +
    '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="' + light + '"/><stop offset="0.45" stop-color="' + base + '"/><stop offset="1" stop-color="' + dark + '"/></linearGradient>' +
    '<linearGradient id="' + gid + 'g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#3d4a5c"/><stop offset="0.5" stop-color="#10161f"/><stop offset="1" stop-color="#232e3d"/></linearGradient>' +
    '<filter id="' + gid + 'b" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="9"/></filter></defs>' +
    (bg !== 'transparent' ? '<rect width="640" height="360" fill="' + bg + '"/>' : '') +
    '<ellipse class="veh-shadow" cx="322" cy="318" rx="272" ry="20" fill="#000" opacity="0.34" filter="url(#' + gid + 'b)"/>' +
    '<path class="veh-body" d="' + s.body + '" fill="url(#' + gid + ')" stroke="' + darker + '" stroke-width="2.5"/>' +
    '<path class="veh-hood" d="' + s.hood + '" fill="' + dark + '" opacity="0.55"/>' +
    '<path class="veh-roof" d="' + s.roof + '" fill="' + light + '" opacity="0.85"/>' +
    '<path class="veh-glass" d="' + s.glass + '" fill="url(#' + gid + 'g)" stroke="' + darker + '" stroke-width="2"/>' +
    '<path class="veh-glass-shine" d="M250 96 L300 96 L252 150 L218 150 Z" fill="#fff" opacity="0.16"/>' +
    '<path class="veh-doors" d="' + s.doors + '" fill="none" stroke="' + darker + '" stroke-width="2.4" opacity="0.55"/>' +
    '<path class="veh-crease" d="M84 216 Q300 196 586 214" fill="none" stroke="' + light + '" stroke-width="4" opacity="0.65"/>' +
    '<rect class="veh-handle" x="356" y="176" width="34" height="8" rx="4" fill="' + darker + '"/>' +
    '<rect class="veh-handle" x="462" y="176" width="34" height="8" rx="4" fill="' + darker + '"/>' +
    '<path class="veh-mirror" d="M462 140 q34 -8 40 8 q2 16 -18 18 l-26 2 z" fill="' + dark + '" stroke="' + darker + '" stroke-width="2"/>' +
    '<path class="veh-headlight" d="M548 182 L592 196 Q596 210 584 214 L540 206 Q536 190 548 182 Z" fill="#f8fbff" stroke="#9fb2c8" stroke-width="2"/>' +
    '<path class="veh-grille" d="M566 222 L598 228 L598 252 L562 250 Q556 234 566 222 Z" fill="#14181f"/>' +
    '<path class="veh-taillight" d="M62 198 L98 192 L100 212 L66 216 Q58 206 62 198 Z" fill="#dc2626"/>' +
    '<path class="veh-skirt" d="M92 262 L556 262 L556 274 L92 274 Z" fill="' + darker + '" opacity="0.7"/>' +
    wheel(s.rearX) + wheel(s.frontX) +
    '</svg>';
}
async function loadVehicleCatalog() {
  if (__vehicleCatalog) return __vehicleCatalog;
  try { __vehicleCatalog = await api('/api/vehicles/catalog'); } catch { __vehicleCatalog = { brands: [], colors: [] }; }
  return __vehicleCatalog;
}
function fillVehicleSelectors(prefix, current) {
  const brandSel = $(prefix + '-brand'), modelSel = $(prefix + '-model'), yearSel = $(prefix + '-year'), colorSel = $(prefix + '-color');
  if (!brandSel || !__vehicleCatalog) return;
  const cur = current || {};
  brandSel.innerHTML = '<option value="">Marca</option>' + __vehicleCatalog.brands.map(b =>
    '<option value="' + escHtml(b.brand) + '"' + (b.brand === cur.brand ? ' selected' : '') + '>' + escHtml(b.brand) + '</option>').join('');
  const fillModels = () => {
    const b = __vehicleCatalog.brands.find(x => x.brand === brandSel.value);
    modelSel.innerHTML = '<option value="">Modelo</option>' + (b ? b.models.map(m =>
      '<option value="' + escHtml(m.model) + '"' + (m.model === cur.model ? ' selected' : '') + '>' + escHtml(m.model) + '</option>').join('') : '');
    fillYears();
  };
  const fillYears = () => {
    const b = __vehicleCatalog.brands.find(x => x.brand === brandSel.value);
    const m = b && b.models.find(x => x.model === modelSel.value);
    let opts = '<option value="">Ano</option>';
    if (m) for (let y = m.yearEnd; y >= m.yearStart; y--) opts += '<option value="' + y + '"' + (y === cur.year ? ' selected' : '') + '>' + y + '</option>';
    yearSel.innerHTML = opts;
  };
  brandSel.onchange = fillModels;
  modelSel.onchange = fillYears;
  if (colorSel) colorSel.innerHTML = (__vehicleCatalog.colors || []).map(c =>
    '<option value="' + escHtml(c.name) + '"' + (c.name === (cur.color || 'Branco') ? ' selected' : '') + '>' + escHtml(c.name) + '</option>').join('');
  fillModels();
}
function vehicleFormHtml(prefix, current, plate) {
  return '<div class="veh-form">' +
    '<label>Marca<select id="' + prefix + '-brand" aria-label="Marca do veículo"></select></label>' +
    '<label>Modelo<select id="' + prefix + '-model" aria-label="Modelo do veículo"></select></label>' +
    '<label>Ano<select id="' + prefix + '-year" aria-label="Ano do veículo"></select></label>' +
    '<label>Cor<select id="' + prefix + '-color" aria-label="Cor do veículo"></select></label>' +
    '<label>Placa<input id="' + prefix + '-plate" placeholder="ABC1D23" value="' + escHtml(plate || (current && current.plate) || '') + '"></label></div>';
}
function readVehicleForm(prefix) {
  return { vehicleBrand: $(prefix + '-brand').value, vehicleModel: $(prefix + '-model').value,
    vehicleYear: Number($(prefix + '-year').value) || null, vehicleColor: $(prefix + '-color').value,
    plate: $(prefix + '-plate').value.trim().toUpperCase() };
}
// Tela Veículos padrão print: foto grande, ano/marca/modelo, placa, serviços.
async function openDriverVehicles() {
  if (!driver) return;
  let vehicles = driver.vehicles || [], active = driver.vehicle || null;
  try { const r = await api('/api/drivers/' + driver.id + '/vehicles'); vehicles = r.vehicles; active = r.vehicle;
    driver.vehicles = vehicles; driver.vehicle = active; } catch {}
  const v = active || { model: driver.carModel, plate: driver.plate, bodyType: 'hatch', services: 'Viagens + Entrega' };
  const others = vehicles.filter(x => !x.active);
  drvScreen(
    '<div class="veh-toprow"><button type="button" class="v16-close" onclick="openDriverConta()" aria-label="Voltar">←</button>' +
    '<b>Veículos</b><button type="button" class="veh-add" onclick="openAddVehicle()">+ Adicionar</button></div>' +
    '<div class="veh-hero">' + vehiclePhotoHtml(v, { bg: '#171a1f' }) + '<small class="veh-credit">Foto: Wikimedia Commons</small></div>' +
    '<div class="veh-main"><div class="grow"><h2 class="veh-title">' + escHtml(vehicleTitleLabel(v, driver.carModel)) + '</h2>' +
    '<div class="veh-plate">' + escHtml(v.plate || driver.plate || '') + '</div>' +
    '<div class="veh-services">' + escHtml(v.services || 'Viagens + Entrega') + (v.color ? ' · ' + escHtml(v.color) : '') + '</div></div>' +
    '<button type="button" class="veh-dots" onclick="openEditVehicle(' + (v.id || 0) + ')" aria-label="Editar veículo">⋮</button></div>' +
    '<button type="button" class="veh-manage" onclick="openManageVehicles()">Gerenciar veículos</button>' +
    (others.length ? '<h3 class="v16-section">Outros veículos</h3>' + others.map(x =>
      '<button type="button" class="veh-other" onclick="activateVehicle(' + x.id + ')"><span class="veh-thumb">' +
      vehiclePhotoHtml(x, { bg: '#171a1f' }) + '</span><span class="grow"><b>' + escHtml(vehicleTitleLabel(x)) + '</b><small>' +
      escHtml(x.plate) + ' · tocar para usar este</small></span><span class="menu-chev">›</span></button>').join('') : '') +
    '<div class="veh-opportunity"><b>Descubra oportunidades de veículos</b>' +
    '<p>Veja as opções de veículos de parceiro locador, aluguel ou compra de veículos se precisar de outro veículo.</p>' +
    '<button type="button" class="veh-saiba" onclick="showDrvTab(\'discover\')">Saiba mais →</button></div>' +
    '<h3 class="v16-section">Mais formas de ganhar</h3>' +
    '<button type="button" class="v16-conta-row" onclick="showDrvTab(\'discover\')">' + icon('bag') +
    '<span class="grow"><b>Portal de Oportunidades</b><small>Obtenha aprovação para receber oportunidades de ganhos.</small></span><span class="menu-chev">›</span></button>');
}
async function openAddVehicle() {
  await loadVehicleCatalog();
  drvScreen('<button type="button" class="v16-close" onclick="openDriverVehicles()" aria-label="Voltar">←</button>' +
    '<h2 class="v16-title">Adicionar veículo</h2>' + vehicleFormHtml('veh-new', null, '') +
    '<div class="veh-preview" id="veh-new-preview"></div>' +
    '<button type="button" class="btn big primary-cta" onclick="saveNewVehicle()">Salvar e usar este veículo</button>');
  fillVehicleSelectors('veh-new', null);
  previewVehicleForm('veh-new');
  ['brand', 'model', 'year', 'color'].forEach(k => { const el = $('veh-new-' + k); if (el) el.addEventListener('change', () => previewVehicleForm('veh-new')); });
}
async function openEditVehicle(id) {
  await loadVehicleCatalog();
  const v = (driver.vehicles || []).find(x => x.id === id) || driver.vehicle || {};
  drvScreen('<button type="button" class="v16-close" onclick="openDriverVehicles()" aria-label="Voltar">←</button>' +
    '<h2 class="v16-title">Editar veículo</h2>' + vehicleFormHtml('veh-edit', v, v.plate) +
    '<div class="veh-preview" id="veh-edit-preview"></div>' +
    '<button type="button" class="btn big primary-cta" onclick="saveEditVehicle(' + (id || 0) + ')">Salvar veículo</button>');
  fillVehicleSelectors('veh-edit', v);
  previewVehicleForm('veh-edit');
  ['brand', 'model', 'year', 'color'].forEach(k => { const el = $('veh-edit-' + k); if (el) el.addEventListener('change', () => previewVehicleForm('veh-edit')); });
}
function previewVehicleForm(prefix) {
  const box = $(prefix + '-preview'); if (!box || !__vehicleCatalog) return;
  const f = readVehicleForm(prefix);
  const b = __vehicleCatalog.brands.find(x => x.brand === f.vehicleBrand);
  const m = b && b.models.find(x => x.model === f.vehicleModel);
  const v = { brand: f.vehicleBrand, model: f.vehicleModel, year: f.vehicleYear, color: f.vehicleColor,
    colorHex: VEHICLE_COLOR_HEX[f.vehicleColor], bodyType: m ? m.bodyType : 'hatch', plate: f.plate, photo: m ? m.photo : null };
  box.innerHTML = vehiclePhotoHtml(v, { bg: '#171a1f' }) +
    '<b>' + escHtml(vehicleTitleLabel(v, 'Escolha marca e modelo')) + '</b>';
}
async function saveNewVehicle() {
  try {
    const r = await api('/api/drivers/' + driver.id + '/vehicles', 'POST', { ...readVehicleForm('veh-new'), activate: true });
    driver = r.driver; localStorage.setItem('via_novo_driver', JSON.stringify(driver));
    applyDriver(); toast('Veículo adicionado e ativo!'); openDriverVehicles();
  } catch (e) { toast(e.message); }
}
async function saveEditVehicle(id) {
  try {
    const r = id
      ? await api('/api/drivers/' + driver.id + '/vehicles/' + id, 'POST', readVehicleForm('veh-edit'))
      : await api('/api/drivers/' + driver.id + '/vehicles', 'POST', { ...readVehicleForm('veh-edit'), activate: true });
    driver = r.driver; localStorage.setItem('via_novo_driver', JSON.stringify(driver));
    applyDriver(); toast('Veículo salvo!'); openDriverVehicles();
  } catch (e) { toast(e.message); }
}
async function activateVehicle(id) {
  try {
    const r = await api('/api/drivers/' + driver.id + '/vehicles/' + id + '/activate', 'POST', {});
    driver = r.driver; localStorage.setItem('via_novo_driver', JSON.stringify(driver));
    applyDriver(); toast('Veículo ativo trocado!'); openDriverVehicles();
  } catch (e) { toast(e.message); }
}
function openManageVehicles() {
  const vehicles = driver.vehicles || [];
  drvScreen('<button type="button" class="v16-close" onclick="openDriverVehicles()" aria-label="Voltar">←</button>' +
    '<h2 class="v16-title">Gerenciar veículos</h2>' +
    vehicles.map(x => '<div class="veh-other static"><span class="veh-thumb">' + vehiclePhotoHtml(x, { bg: '#171a1f' }) + '</span>' +
      '<span class="grow"><b>' + escHtml(vehicleTitleLabel(x)) + '</b><small>' + escHtml(x.plate) + ' · ' + escHtml(x.color || '') +
      (x.active ? ' · <b>ativo</b>' : '') + '</small></span>' +
      (x.active ? '' : '<button type="button" class="btn" onclick="activateVehicle(' + x.id + ')">Usar este</button>') +
      '<button type="button" class="btn" onclick="openEditVehicle(' + x.id + ')">Editar</button></div>').join('') +
    '<button type="button" class="btn big" onclick="openAddVehicle()">+ Adicionar veículo</button>');
}
// Cartão do carro pro passageiro: ilustração na cor + marca/modelo/ano/cor + placa.
function passengerVehicleCard(d) {
  const v = (d && d.vehicle) || null;
  const title = v ? vehicleShortLabel(v, d.carModel) : (d && d.carModel) || '';
  return '<div class="pax-vehicle-card"><span class="pax-vehicle-art">' +
    vehiclePhotoHtml(v || { model: d && d.carModel, bodyType: 'hatch', color: '' }, { bg: '#f3f5f8' }) + '</span>' +
    '<span class="grow"><b>' + escHtml(title) + (v && v.color ? ' · ' + escHtml(v.color) : '') + '</b>' +
    '<small>Confira o carro e a placa antes de entrar · Foto: Wikimedia Commons</small></span>' +
    '<span class="plate-badge">' + escHtml((v && v.plate) || (d && d.plate) || '') + '</span></div>';
}
