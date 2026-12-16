// Via (novo) — servidor próprio (standalone), código novo, separado do Via antigo.
// Estilo TruHail: tarifa negociada/contraproposta, código de embarque,
// categorias, despacho automático p/ motorista mais próximo, painel admin
// com mapa ao vivo, Pix/cartão/dinheiro, carteira do motorista e chat no app.
// Stack igual ao Via (grátis, sem mensalidade): só Node.js 22+,
// módulos embutidos (node:http, node:sqlite, node:crypto). Sem npm.
// Banco: app.db (SQLite) nesta pasta. Rode: node server.js (porta 3000).
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const UPLOADS = path.join(ROOT, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const DB_PATH = process.env.APP_DB_PATH || path.join(ROOT, 'app.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id=1), baseCents INTEGER NOT NULL DEFAULT 500, perKmCents INTEGER NOT NULL DEFAULT 200);
INSERT OR IGNORE INTO settings (id, baseCents, perKmCents) VALUES (1, 500, 200);
CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, multiplier INTEGER NOT NULL DEFAULT 100, description TEXT, active INTEGER NOT NULL DEFAULT 1);
INSERT OR IGNORE INTO categories (id, name, multiplier, description) VALUES (1, 'Econômico', 100, 'Carro comum, 4 lugares'), (2, 'Conforto', 150, 'Carro mais novo e espaçoso');
CREATE TABLE IF NOT EXISTS drivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL,
  email TEXT, passwordHash TEXT, cpf TEXT NOT NULL, cnh TEXT NOT NULL,
  carModel TEXT NOT NULL, plate TEXT NOT NULL,
  photoUrl TEXT, crlvUrl TEXT, carPhotoUrl TEXT,
  status TEXT NOT NULL DEFAULT 'pending', creditCents INTEGER NOT NULL DEFAULT 0,
  online INTEGER NOT NULL DEFAULT 0, lat REAL, lng REAL, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS passengers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, cpf TEXT NOT NULL,
  phone TEXT NOT NULL, photoUrl TEXT, blocked INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rides (
  id INTEGER PRIMARY KEY AUTOINCREMENT, passengerId INTEGER NOT NULL, driverId INTEGER,
  categoryId INTEGER NOT NULL DEFAULT 1,
  fromLat REAL NOT NULL, fromLng REAL NOT NULL, toLat REAL NOT NULL, toLng REAL NOT NULL,
  fromLabel TEXT, toLabel TEXT, distanceKm REAL NOT NULL, durationMin INTEGER NOT NULL DEFAULT 0,
  fareCents INTEGER NOT NULL, suggestedFareCents INTEGER NOT NULL,
  payment TEXT NOT NULL DEFAULT 'pix', status TEXT NOT NULL DEFAULT 'requesting',
  boardingCode TEXT NOT NULL, ratingDriver INTEGER, ratingPassenger INTEGER,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER NOT NULL, driverId INTEGER NOT NULL,
  fareCents INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'dispatch',
  status TEXT NOT NULL DEFAULT 'pending', createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER NOT NULL,
  senderRole TEXT NOT NULL, senderId INTEGER NOT NULL, text TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, kind TEXT NOT NULL,
  amountCents INTEGER NOT NULL, label TEXT, createdAt TEXT NOT NULL
);
`);

// ---- migrações v2 (não apagam dados existentes) ----
function addCol(table, colDef) { try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef}`); } catch {} }
addCol('settings', 'commissionPct INTEGER NOT NULL DEFAULT 0');
addCol('settings', 'adminPasswordHash TEXT');
addCol('drivers', 'vehicleType TEXT NOT NULL DEFAULT \'carro\'');
addCol('drivers', 'identityVerified INTEGER NOT NULL DEFAULT 0');
addCol('drivers', 'flagged INTEGER NOT NULL DEFAULT 0');
addCol('drivers', 'referralCode TEXT');
addCol('drivers', 'referredBy TEXT');
addCol('passengers', 'email TEXT');
addCol('passengers', 'passwordHash TEXT');
addCol('passengers', 'referralCode TEXT');
addCol('passengers', 'referredBy TEXT');
addCol('passengers', 'resetToken TEXT');
addCol('passengers', 'resetExpires TEXT');
addCol('passengers', 'deleted INTEGER NOT NULL DEFAULT 0');
addCol('passengers', 'flagged INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'scheduledFor TEXT');
addCol('rides', 'thirdPartyName TEXT');
addCol('rides', 'thirdPartyPhone TEXT');
addCol('rides', 'couponCode TEXT');
addCol('rides', 'discountCents INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'commissionCents INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'cancelReason TEXT');
addCol('rides', 'cancelledBy TEXT');
addCol('rides', 'responseMs INTEGER');
addCol('rides', 'acceptedAt TEXT');
addCol('rides', 'refunded INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'refundCents INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'shareCode TEXT');
addCol('offers', 'respondedAt TEXT');
// ---- migrações v4: ao vivo estilo Uber (posição, ETA, surge, paradas) ----
addCol('settings', 'surgeEnabled INTEGER NOT NULL DEFAULT 1');
addCol('settings', 'surgeMaxMultiplier INTEGER NOT NULL DEFAULT 200');
addCol('settings', 'cancelFeeCents INTEGER NOT NULL DEFAULT 500');
addCol('settings', 'cancelFreeMin INTEGER NOT NULL DEFAULT 2');
addCol('settings', 'waitingCentsPerMin INTEGER NOT NULL DEFAULT 50');
addCol('settings', 'waitingFreeMin INTEGER NOT NULL DEFAULT 2');
addCol('drivers', 'heading REAL');
addCol('drivers', 'speedKmh REAL');
addCol('drivers', 'posUpdatedAt TEXT');
addCol('drivers', 'onlineSince TEXT');
addCol('drivers', 'goalCents INTEGER NOT NULL DEFAULT 20000');
addCol('rides', 'stopsJson TEXT');
addCol('rides', 'surgeMultiplier INTEGER NOT NULL DEFAULT 100');
addCol('rides', 'cancelFeeCents INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'waitingFeeCents INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'arrivedAt TEXT');
addCol('rides', 'startedAt TEXT');
addCol('rides', 'completedAt TEXT');
// ---- migrações v5: app completo Uber/99 (config, missões, carteira, destino) ----
addCol('settings', 'minFareCents INTEGER NOT NULL DEFAULT 700');
addCol('settings', 'dispatchRadiusKm REAL NOT NULL DEFAULT 15');
addCol('settings', 'offerTimeoutSec INTEGER NOT NULL DEFAULT 30');
addCol('settings', 'cityName TEXT NOT NULL DEFAULT \'Boituva\'');
addCol('settings', 'serviceArea TEXT NOT NULL DEFAULT \'Boituva/SP e região\'');
addCol('settings', 'ownerPixKey TEXT');
addCol('settings', 'missionEnabled INTEGER NOT NULL DEFAULT 1');
addCol('settings', 'missionRides INTEGER NOT NULL DEFAULT 10');
addCol('settings', 'missionBonusCents INTEGER NOT NULL DEFAULT 2000');
addCol('drivers', 'docExpiry TEXT');
addCol('drivers', 'destLat REAL'); addCol('drivers', 'destLng REAL'); addCol('drivers', 'destLabel TEXT');
addCol('drivers', 'destUsesDate TEXT'); addCol('drivers', 'destUsesCount INTEGER NOT NULL DEFAULT 0');
addCol('drivers', 'acceptedCategories TEXT');
addCol('drivers', 'soundOn INTEGER NOT NULL DEFAULT 1');
addCol('drivers', 'vibrationOn INTEGER NOT NULL DEFAULT 1');
addCol('drivers', 'navApp TEXT NOT NULL DEFAULT \'google\'');
addCol('passengers', 'walletCents INTEGER NOT NULL DEFAULT 0');
addCol('passengers', 'trustedContactsJson TEXT');
addCol('rides', 'splitJson TEXT');
addCol('rides', 'ratingTags TEXT');
addCol('rides', 'ratingComment TEXT');
addCol('rides', 'driverNetCents INTEGER');
addCol('rides', 'lostItem TEXT');
db.exec(`
CREATE TABLE IF NOT EXISTS favorites (id INTEGER PRIMARY KEY AUTOINCREMENT, passengerId INTEGER NOT NULL, label TEXT NOT NULL, address TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS coupons (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, kind TEXT NOT NULL DEFAULT 'percent', value INTEGER NOT NULL DEFAULT 0, ownerType TEXT, ownerId INTEGER, active INTEGER NOT NULL DEFAULT 1, used INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS complaints (id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER, reporterRole TEXT NOT NULL, reporterId INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', createdAt TEXT NOT NULL, resolvedAt TEXT);
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, userId INTEGER NOT NULL, text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS support_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, senderRole TEXT NOT NULL, senderId INTEGER NOT NULL, text TEXT NOT NULL, isAdminReply INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, details TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS driver_online_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, startedAt TEXT NOT NULL, endedAt TEXT);
CREATE TABLE IF NOT EXISTS password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, userId INTEGER NOT NULL, token TEXT NOT NULL, expires TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mission_claims (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, period TEXT NOT NULL, ridesCount INTEGER NOT NULL, bonusCents INTEGER NOT NULL, createdAt TEXT NOT NULL, UNIQUE(driverId, period));
CREATE TABLE IF NOT EXISTS withdrawals (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, amountCents INTEGER NOT NULL, pixKey TEXT, status TEXT NOT NULL DEFAULT 'requested', createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS broadcasts (id INTEGER PRIMARY KEY AUTOINCREMENT, audience TEXT NOT NULL, text TEXT NOT NULL, createdAt TEXT NOT NULL);
`);
// ---- migrações v8: tecnologia estilo Uber ----
addCol('settings', 'speedAlertKmh INTEGER NOT NULL DEFAULT 80');
addCol('settings', 'queueEnabled INTEGER NOT NULL DEFAULT 1');
addCol('settings', 'queueZoneName TEXT NOT NULL DEFAULT \'Centro de Boituva\'');
addCol('settings', 'queueLat REAL NOT NULL DEFAULT -23.2833');
addCol('settings', 'queueLng REAL NOT NULL DEFAULT -47.6722');
addCol('settings', 'queueRadiusKm REAL NOT NULL DEFAULT 1.5');
addCol('drivers', 'lastHeartbeatAt TEXT');
addCol('drivers', 'safetyScore REAL NOT NULL DEFAULT 100');
addCol('drivers', 'harshEvents INTEGER NOT NULL DEFAULT 0');
addCol('drivers', 'speedingEvents INTEGER NOT NULL DEFAULT 0');
addCol('drivers', 'queueJoinedAt TEXT');
addCol('drivers', 'queueZone TEXT');
addCol('rides', 'upfrontFareCents INTEGER');
addCol('rides', 'tipCents INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'actualDurationMin REAL');
addCol('rides', 'etaFactorApplied REAL NOT NULL DEFAULT 1');
addCol('rides', 'shareExpiresAt TEXT');
addCol('rides', 'completedLat REAL'); addCol('rides', 'completedLng REAL');
db.exec(`
CREATE TABLE IF NOT EXISTS match_log (id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER NOT NULL, driverId INTEGER, score REAL, etaMin REAL, distanceKm REAL, ringKm REAL, reason TEXT, candidatesJson TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS surge_cells (cellKey TEXT PRIMARY KEY, multiplier INTEGER NOT NULL DEFAULT 100, demand INTEGER NOT NULL DEFAULT 0, supply INTEGER NOT NULL DEFAULT 0, centerLat REAL, centerLng REAL, updatedAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS safety_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER, kind TEXT NOT NULL, detail TEXT, lat REAL, lng REAL, status TEXT NOT NULL DEFAULT 'open', createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audio_records (id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER, role TEXT, userId INTEGER, durationSec REAL, sizeBytes INTEGER, storedLocally INTEGER NOT NULL DEFAULT 1, note TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS eta_samples (id INTEGER PRIMARY KEY AUTOINCREMENT, hour INTEGER NOT NULL, estimatedMin REAL NOT NULL, actualMin REAL NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS quotes (token TEXT PRIMARY KEY, fromLat REAL, fromLng REAL, toLat REAL, toLng REAL, categoriesJson TEXT, surgeMultiplier INTEGER, expiresAt TEXT NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS telemetry_events (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, rideId INTEGER, kind TEXT NOT NULL, speedKmh REAL, detail TEXT, createdAt TEXT NOT NULL);
`);
// Categorias novas (seed se não existirem)
db.prepare("INSERT OR IGNORE INTO categories (id, name, multiplier, description) VALUES (3, 'SUV', 180, 'Veículo maior, até 6 lugares')").run();
db.prepare("INSERT OR IGNORE INTO categories (id, name, multiplier, description) VALUES (4, 'Moto', 70, 'Transporte por moto, mais barato')").run();
// Códigos de indicação para quem ainda não tem
for (const t of ['drivers', 'passengers']) {
  for (const r of db.prepare(`SELECT id FROM ${t} WHERE referralCode IS NULL OR referralCode=''`).all()) {
    db.prepare(`UPDATE ${t} SET referralCode=? WHERE id=?`).run('VIA' + String(r.id).padStart(4, '0') + (t === 'drivers' ? 'M' : 'P'), r.id);
  }
}
function newReferralCode(prefix) { return prefix + crypto.randomBytes(3).toString('hex').toUpperCase(); }
function logAdmin(action, details) { try { db.prepare('INSERT INTO admin_log (action, details, createdAt) VALUES (?,?,?)').run(action, details || '', now()); } catch {} }
function notify(role, userId, text) { try { db.prepare('INSERT INTO notifications (role, userId, text, createdAt) VALUES (?,?,?,?)').run(role, userId, text, now()); } catch {} emitEvent(role, userId, 'notification', { text }); }
// ---- SSE: canal em tempo real (ofertas, status, chat, posição, avisos) ----
const sseClients = new Set();
function emitEvent(role, userId, type, data) {
  const payload = 'event: ' + type + '\ndata: ' + JSON.stringify({ type, role, userId: userId == null ? null : Number(userId), at: new Date().toISOString(), ...(data || {}) }) + '\n\n';
  for (const c of [...sseClients]) {
    try {
      if (c.role === 'admin' || role === 'admin' || (c.role === role && (userId == null || c.id === Number(userId)))) c.res.write(payload);
    } catch { sseClients.delete(c); }
  }
}
function emitRide(ride, type) {
  if (!ride) return;
  const data = { rideId: ride.id, status: ride.status, fareCents: ride.fareCents, driverId: ride.driverId, passengerId: ride.passengerId };
  emitEvent('passenger', ride.passengerId, type || 'ride', data);
  if (ride.driverId) emitEvent('driver', ride.driverId, type || 'ride', data);
  emitEvent('admin', null, type || 'ride', data);
}
// Admin protegido por senha só se ADMIN_PASSWORD estiver definido (env). Sem ele, painel aberto como hoje.
function requireAdmin(b) {
  const pw = process.env.ADMIN_PASSWORD;
  const given = b && (b.adminPassword || b.admin_password);
  if (pw) return given === pw;
  try {
    const st = db.prepare('SELECT adminPasswordHash FROM settings WHERE id=1').get();
    if (st && st.adminPasswordHash) return !!given && verifyPassword(given, st.adminPasswordHash);
  } catch {}
  return true;
}
function couponFor(code, ownerType, ownerId) {
  if (!code) return null;
  const c = db.prepare("SELECT * FROM coupons WHERE code=? AND active=1").get(String(code).trim().toUpperCase());
  if (!c) return null;
  if (c.ownerType && c.ownerId && !(c.ownerType === ownerType && Number(c.ownerId) === Number(ownerId))) return null;
  return c;
}
function discountFor(coupon, fareCents) {
  if (!coupon) return 0;
  if (coupon.kind === 'percent') return Math.min(fareCents, Math.round(fareCents * coupon.value / 100));
  return Math.min(fareCents, coupon.value);
}

const now = () => new Date().toISOString();
const toInt = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
const BRL = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// ---- senha: scrypt + salt, formato "salt:hash" ----
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pw), salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  try {
    const check = crypto.scryptSync(String(pw), salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return check.length === expected.length && crypto.timingSafeEqual(check, expected);
  } catch { return false; }
}
function publicDriver(d) { if (!d) return d; const { passwordHash, ...r } = d; return r; }
function publicPassenger(p) { if (!p) return p; const { passwordHash, resetToken, resetExpires, ...r } = p; return r; }
function publicSettings(s) { if (!s) return s; const { adminPasswordHash, ...r } = s; return { ...r, adminPasswordSet: !!adminPasswordHash }; }

function saveUpload(file) {
  if (!file || !file.dataBase64) return null;
  const mime = String(file.mimeType || 'image/jpeg');
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOADS, name), Buffer.from(file.dataBase64, 'base64'));
  return '/uploads/' + name;
}
function haversineKm(aLat, aLng, bLat, bLng) {
  const R = 6371, dLa = (bLat - aLat) * Math.PI / 180, dLo = (bLng - aLng) * Math.PI / 180;
  const la1 = aLat * Math.PI / 180, la2 = bLat * Math.PI / 180;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Rota de rua real via OSRM (grátis). Fallback: linha reta * 1,3.
async function streetRoute(fromLat, fromLng, toLat, toLng) {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('OSRM ' + res.status);
    const j = await res.json();
    const r = j.routes && j.routes[0];
    if (!r) throw new Error('sem rota');
    return { source: 'osrm', distanceKm: r.distance / 1000, durationMin: Math.max(1, Math.round(r.duration / 60)), geometry: r.geometry };
  } catch {
    // Fallback: linha reta entre os pontos — a geometria NUNCA volta null,
    // senão o mapa fica sem a linha da rota quando o OSRM falha.
    const km = haversineKm(fromLat, fromLng, toLat, toLng) * 1.3;
    return { source: 'estimativa', distanceKm: km, durationMin: Math.max(1, Math.round(km / 28 * 60)),
      geometry: { type: 'LineString', coordinates: [[fromLng, fromLat], [toLng, toLat]] } };
  }
}
function fareFor(distanceKm, categoryId) {
  const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
  const cat = db.prepare('SELECT multiplier FROM categories WHERE id=?').get(categoryId) || { multiplier: 100 };
  const fare = Math.round((s.baseCents + s.perKmCents * distanceKm) * cat.multiplier / 100);
  return Math.max(s.minFareCents || 0, fare);
}
function priceBreakdown(distanceKm, categoryId) {
  const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
  const cat = db.prepare('SELECT * FROM categories WHERE id=?').get(categoryId) || { multiplier: 100, name: 'Econômico' };
  const kmCents = Math.round(s.perKmCents * distanceKm);
  const subtotal = Math.round((s.baseCents + kmCents) * cat.multiplier / 100);
  return { baseCents: s.baseCents, perKmCents: s.perKmCents, kmCents, category: cat.name, categoryMultiplier: cat.multiplier, subtotalCents: subtotal, minFareCents: s.minFareCents || 0, fareCents: Math.max(s.minFareCents || 0, subtotal) };
}
// Rota com paradas (origem -> parada(s) -> destino) via OSRM.
async function streetRouteMulti(points) {
  if (!points || points.length < 2) return { source:'estimativa', distanceKm:0, durationMin:1, geometry:{ type:'LineString', coordinates:(points||[]).map(p=>[p.lng,p.lat]) } };
  if (points.length === 2) return streetRoute(points[0].lat, points[0].lng, points[1].lat, points[1].lng);
  try {
    const coords = points.map(pt => pt.lng + ',' + pt.lat).join(';');
    const res = await fetch('https://router.project-osrm.org/route/v1/driving/' + coords + '?overview=full&geometries=geojson', { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('OSRM ' + res.status);
    const j = await res.json(); const r = j.routes && j.routes[0];
    if (!r) throw new Error('sem rota');
    return { source:'osrm', distanceKm:r.distance/1000, durationMin:Math.max(1,Math.round(r.duration/60)), geometry:r.geometry };
  } catch {
    let km=0; for (let i=1;i<points.length;i++) km += haversineKm(points[i-1].lat,points[i-1].lng,points[i].lat,points[i].lng)*1.3;
    return { source:'estimativa', distanceKm:km, durationMin:Math.max(1,Math.round(km/28*60)),
      geometry:{ type:'LineString', coordinates:points.map(p=>[p.lng,p.lat]) } };
  }
}
function bearingDeg(aLat,aLng,bLat,bLng){
  const dLng=(bLng-aLng)*Math.PI/180, la1=aLat*Math.PI/180, la2=bLat*Math.PI/180;
  const y=Math.sin(dLng)*Math.cos(la2), x=Math.cos(la1)*Math.sin(la2)-Math.sin(la1)*Math.cos(la2)*Math.cos(dLng);
  return (Math.atan2(y,x)*180/Math.PI+360)%360;
}
// ---- v8: grade geográfica + surge por zona + ETA aprendido ----
const CELL_DEG = 0.005; // ~550 m
function cellKey(lat, lng) { return Math.floor(lat / CELL_DEG) + ':' + Math.floor(lng / CELL_DEG); }
function cellCenter(key) { const [a,b]=key.split(':').map(Number); return { lat:(a+0.5)*CELL_DEG, lng:(b+0.5)*CELL_DEG }; }
function etaFactorForHour(hour) {
  const h = hour == null ? new Date().getHours() : hour;
  let rows = db.prepare('SELECT estimatedMin, actualMin FROM eta_samples WHERE hour=? AND estimatedMin>0 AND actualMin>0').all(h);
  if (rows.length < 3) rows = db.prepare('SELECT estimatedMin, actualMin FROM eta_samples WHERE estimatedMin>0 AND actualMin>0').all();
  if (!rows.length) return { factor: 1, samples: 0, hour: h };
  const ratios = rows.map(r=>r.actualMin/r.estimatedMin).filter(x=>x>=0.3&&x<=3);
  if (!ratios.length) return { factor: 1, samples: 0, hour: h };
  const avg = ratios.reduce((a,b)=>a+b,0)/ratios.length;
  return { factor: +Math.max(0.7, Math.min(1.6, avg)).toFixed(3), samples: ratios.length, hour: h };
}
function surgeForCell(lat, lng, touch=true) {
  const st = db.prepare('SELECT * FROM settings WHERE id=1').get();
  const key = (lat==null||lng==null) ? 'global' : cellKey(+lat,+lng);
  let demand, supply;
  if (key==='global') {
    demand = db.prepare("SELECT COUNT(*) c FROM rides WHERE status IN ('requesting','offers')").get().c;
    supply = db.prepare("SELECT COUNT(*) c FROM drivers WHERE status='approved' AND online=1").get().c;
  } else {
    const rides = db.prepare("SELECT fromLat,fromLng,status,createdAt FROM rides WHERE status IN ('requesting','offers') OR createdAt>=datetime('now','-10 minutes')").all();
    // Demanda = pedidos aguardando na célula (últimos 10 min); corrida já
    // concluída/cancelada não conta, senão o dinâmico nunca desliga.
    demand = rides.filter(r=>cellKey(r.fromLat,r.fromLng)===key && ['requesting','offers'].includes(r.status)).length;
    supply = db.prepare("SELECT lat,lng FROM drivers WHERE status='approved' AND online=1 AND lat IS NOT NULL").all().filter(d=>cellKey(d.lat,d.lng)===key).length;
  }
  let target = 100;
  if (st.surgeEnabled && demand > supply) target = Math.min(st.surgeMaxMultiplier || 200, 100 + (demand-supply)*25 + (supply===0?25:0));
  let multiplier = target;
  if (touch && key!=='global') {
    const prev = db.prepare('SELECT * FROM surge_cells WHERE cellKey=?').get(key);
    // Suavização/decay: sobe rápido, desce gradualmente (controle de surge).
    multiplier = prev ? Math.round(prev.multiplier + (target-prev.multiplier)*(target>prev.multiplier?0.75:0.5)) : target;
    if (Math.abs(multiplier-target)<=2) multiplier=target;
    const c=cellCenter(key);
    db.prepare('INSERT INTO surge_cells (cellKey,multiplier,demand,supply,centerLat,centerLng,updatedAt) VALUES (?,?,?,?,?,?,?) ON CONFLICT(cellKey) DO UPDATE SET multiplier=excluded.multiplier,demand=excluded.demand,supply=excluded.supply,updatedAt=excluded.updatedAt')
      .run(key,multiplier,demand,supply,c.lat,c.lng,now());
  }
  return { multiplier, demand, supply, active: multiplier>100, cellKey:key, targetMultiplier:target };
}
function surgeInfo(lat, lng) { return surgeForCell(lat, lng, true); }
function surgeZones() {
  // Recalcula células com demanda/oferta e devolve as relevantes p/ heatmap/admin.
  const keys=new Set();
  for (const r of db.prepare("SELECT fromLat,fromLng FROM rides WHERE status IN ('requesting','offers') OR createdAt>=datetime('now','-1 day')").all()) keys.add(cellKey(r.fromLat,r.fromLng));
  for (const d of db.prepare("SELECT lat,lng FROM drivers WHERE online=1 AND lat IS NOT NULL").all()) keys.add(cellKey(d.lat,d.lng));
  for (const k of keys) { const c=cellCenter(k); surgeForCell(c.lat,c.lng,true); }
  return db.prepare('SELECT * FROM surge_cells ORDER BY multiplier DESC, demand DESC LIMIT 60').all()
    .map(z=>({ cellKey:z.cellKey, lat:z.centerLat, lng:z.centerLng, multiplier:z.multiplier, demand:z.demand, supply:z.supply, label:(z.multiplier/100).toFixed(2).replace('.',',')+'x', updatedAt:z.updatedAt }));
}
// ETA ao vivo com cache curto (não martela o OSRM a cada poll de 2-3s).
const etaCache = new Map();
const tripGeoCache = new Map(); // geometria embarque->destino por corrida (v6)
async function etaTo(driver, targetLat, targetLng) {
  if (!driver || driver.lat == null || driver.lng == null) return null;
  const straightKm = haversineKm(driver.lat, driver.lng, targetLat, targetLng);
  const key = driver.id + ':' + Math.round(driver.lat*2000) + ':' + Math.round(driver.lng*2000) + ':' + targetLat.toFixed(4) + ':' + targetLng.toFixed(4);
  const hit = etaCache.get(key);
  if (hit && Date.now() - hit.at < 10000) return hit.value;
  let route;
  if (straightKm < 0.05) route = { source:'perto', distanceKm: straightKm, durationMin: 0,
    geometry:{ type:'LineString', coordinates:[[driver.lng, driver.lat],[targetLng, targetLat]] } };
  else route = await streetRoute(driver.lat, driver.lng, targetLat, targetLng);
  const etaF = etaFactorForHour().factor;
  const etaMinFloat = route.source === 'perto' ? 0 : Math.max(0, (route.durationMin || route.distanceKm / 28 * 60) * etaF);
  const value = { distanceKm:+route.distanceKm.toFixed(3), distanceM:Math.round(route.distanceKm*1000),
    etaMin: Math.max(route.distanceKm < 0.05 ? 0 : 1, Math.round(etaMinFloat)), etaMinFloat:+etaMinFloat.toFixed(1),
    geometry: route.geometry, source: route.source,
    heading: driver.heading != null ? driver.heading : Math.round(bearingDeg(driver.lat, driver.lng, targetLat, targetLng)), etaFactor: etaF };
  etaCache.set(key, { at: Date.now(), value });
  if (etaCache.size > 500) etaCache.clear();
  return value;
}
function driverRating(driverId) {
  const r = db.prepare("SELECT COALESCE(AVG(ratingDriver),0) avg, COUNT(ratingDriver) n FROM rides WHERE driverId=? AND ratingDriver IS NOT NULL").get(driverId);
  return { avg:+Number(r.avg).toFixed(1), count:r.n };
}
// Expira ofertas pendentes com mais de 30 s.
function expireOldOffers() {
  const st = db.prepare('SELECT offerTimeoutSec FROM settings WHERE id=1').get();
  const cutoff = new Date(Date.now() - Math.max(5, st?.offerTimeoutSec || 30) * 1000).toISOString();
  db.prepare("UPDATE offers SET status='expired' WHERE status='pending' AND createdAt < ?").run(cutoff);
}
// ---- v8: MATCHING ENGINE (geo index + score + anéis + batch) ----
function buildGeoIndex(drivers) {
  const idx = new Map();
  for (const d of drivers) { const k=cellKey(d.lat,d.lng); if(!idx.has(k)) idx.set(k,[]); idx.get(k).push(d); }
  return idx;
}
function driversInRadius(index, lat, lng, radiusKm) {
  const out=[]; const cellKm=CELL_DEG*111; const span=Math.ceil(radiusKm/cellKm);
  const ci=Math.floor(lat/CELL_DEG), cj=Math.floor(lng/CELL_DEG);
  for(let i=ci-span;i<=ci+span;i++) for(let j=cj-span;j<=cj+span;j++) {
    for(const d of (index.get(i+':'+j)||[])) if(haversineKm(lat,lng,d.lat,d.lng)<=radiusKm) out.push(d);
  }
  return out;
}
function driverMatchStats(driverId) {
  const rating=driverRating(driverId);
  const tot=db.prepare('SELECT COUNT(*) c FROM offers WHERE driverId=?').get(driverId).c;
  const acc=db.prepare("SELECT COUNT(*) c FROM offers WHERE driverId=? AND status='accepted'").get(driverId).c;
  const fin=db.prepare("SELECT COUNT(*) c FROM rides WHERE driverId=? AND status IN ('completed','cancelled')").get(driverId).c;
  const canc=db.prepare("SELECT COUNT(*) c FROM rides WHERE driverId=? AND status='cancelled' AND cancelledBy='driver'").get(driverId).c;
  const last=db.prepare("SELECT MAX(completedAt) m FROM rides WHERE driverId=? AND status='completed'").get(driverId).m;
  return { rating: rating.count?rating.avg:4.8, ratingsCount:rating.count,
    acceptanceRate: tot?acc/tot*100:100, cancellationRate: fin?canc/fin*100:0,
    idleMin: last?Math.min(120,(Date.now()-new Date(last))/60000):60 };
}
function scoreCandidate(ride, d) {
  const km=haversineKm(ride.fromLat,ride.fromLng,d.lat,d.lng);
  const roadKm=km*1.3; const etaMin=Math.max(1, roadKm/28*60*etaFactorForHour().factor);
  const st=driverMatchStats(d.id);
  let direction=0;
  if(d.heading!=null){ const want=bearingDeg(d.lat,d.lng,ride.fromLat,ride.fromLng); let diff=Math.abs(((d.heading-want)%360+360)%360); if(diff>180)diff=360-diff; direction=Math.cos(diff*Math.PI/180); }
  // ETA manda; avaliação/aceitação/direção/ociosidade ajustam (Uber-like).
  const score=100 - etaMin*6 + (st.rating-4)*8 + st.acceptanceRate*0.12 - st.cancellationRate*0.25 + direction*5 + Math.min(10,st.idleMin/6) + (d.queueJoinedAt?8:0);
  return { driver:d, driverId:d.id, distanceKm:+km.toFixed(2), roadKm:+roadKm.toFixed(2), etaMin:+etaMin.toFixed(1),
    score:+score.toFixed(2), rating:st.rating, acceptanceRate:Math.round(st.acceptanceRate),
    cancellationRate:Math.round(st.cancellationRate), direction:+direction.toFixed(2), idleMin:Math.round(st.idleMin) };
}
function eligibleDrivers(ride, excludeIds) {
  expireOldOffers();
  const cat=db.prepare('SELECT name FROM categories WHERE id=?').get(ride.categoryId);
  const wantMoto=cat&&cat.name==='Moto';
  const busy=new Set(db.prepare("SELECT driverId FROM rides WHERE driverId IS NOT NULL AND status IN ('accepted','arrived','in_progress')").all().map(r=>r.driverId));
  const already=new Set(db.prepare('SELECT driverId FROM offers WHERE rideId=?').all(ride.id).map(o=>o.driverId));
  const all=db.prepare("SELECT * FROM drivers WHERE status='approved' AND online=1 AND lat IS NOT NULL AND lng IS NOT NULL AND vehicleType=?").all(wantMoto?'moto':'carro');
  const filtered=all.filter(d=>{
    if(already.has(d.id)||busy.has(d.id)||(excludeIds&&excludeIds.has(d.id))) return false;
    if(d.acceptedCategories){ try{const ac=JSON.parse(d.acceptedCategories); if(Array.isArray(ac)&&ac.length&&!ac.map(Number).includes(Number(ride.categoryId))) return false;}catch{} }
    if(d.destLat!=null&&d.destLng!=null){
      if(haversineKm(ride.toLat,ride.toLng,d.destLat,d.destLng)>haversineKm(ride.fromLat,ride.fromLng,d.destLat,d.destLng)+1) return false;
    }
    return true;
  });
  return { index:buildGeoIndex(filtered), filtered };
}
function rankedCandidates(ride, excludeIds) {
  const cfg=db.prepare('SELECT dispatchRadiusKm FROM settings WHERE id=1').get();
  const maxKm=cfg?.dispatchRadiusKm>0?cfg.dispatchRadiusKm:15;
  const {index}=eligibleDrivers(ride,excludeIds);
  const rings=[1,2,4,8,maxKm].filter((v,i,a)=>v<=maxKm&&a.indexOf(v)===i);
  if(!rings.includes(maxKm)) rings.push(maxKm);
  for(const ring of rings){
    const cands=driversInRadius(index,ride.fromLat,ride.fromLng,ring).map(d=>scoreCandidate(ride,d)).sort((a,b)=>b.score-a.score);
    if(cands.length) return { candidates:cands, ringKm:ring };
  }
  return { candidates:[], ringKm:maxKm };
}
function createOfferFromCandidate(ride, cand, ringKm, kind='dispatch') {
  const o=db.prepare("INSERT INTO offers (rideId, driverId, fareCents, kind, status, createdAt) VALUES (?,?,?,?, 'pending', ?)")
    .run(ride.id,cand.driverId,ride.fareCents,kind,now());
  const offer={ id:Number(o.lastInsertRowid), driverId:cand.driverId, driverName:cand.driver.name,
    distanceKm:cand.distanceKm, etaMin:cand.etaMin, score:cand.score, fareCents:ride.fareCents };
  const reason=`score ${cand.score}: ETA ${cand.etaMin} min (${cand.distanceKm} km), avaliação ${cand.rating}, aceitação ${cand.acceptanceRate}%, cancelamento ${cand.cancellationRate}%, direção ${cand.direction}, ocioso ${cand.idleMin} min, anel ${ringKm} km`;
  try{ db.prepare('INSERT INTO match_log (rideId,driverId,score,etaMin,distanceKm,ringKm,reason,candidatesJson,createdAt) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(ride.id,cand.driverId,cand.score,cand.etaMin,cand.distanceKm,ringKm,reason,JSON.stringify([cand].map(({driver,...x})=>x)),now()); }catch{}
  emitEvent('driver',cand.driverId,'offer',{rideId:ride.id,offerId:offer.id,fareCents:ride.fareCents,fromLabel:ride.fromLabel,toLabel:ride.toLabel,score:cand.score,etaMin:cand.etaMin});
  return offer;
}
function dispatchNearest(ride, excludeIds) {
  const {candidates,ringKm}=rankedCandidates(ride,excludeIds);
  if(!candidates.length){
    try{ db.prepare('INSERT INTO match_log (rideId,driverId,score,ringKm,reason,createdAt) VALUES (?,?,?,?,?,?)').run(ride.id,null,null,ringKm,'sem motorista elegível no raio',now()); }catch{}
    return null;
  }
  // Log com todos os candidatos avaliados (admin vê o porquê).
  const offer=createOfferFromCandidate(ride,candidates[0],ringKm);
  try{ db.prepare('UPDATE match_log SET candidatesJson=? WHERE id=(SELECT MAX(id) FROM match_log WHERE rideId=?)')
    .run(JSON.stringify(candidates.slice(0,8).map(({driver,...x})=>x)),ride.id); }catch{}
  return offer;
}
// Batch: pedidos simultâneos são atribuídos juntos (guloso pela matriz de scores,
// nenhum motorista recebe duas corridas do mesmo lote).
function runMatchingBatch(rideIds) {
  let rides;
  if(Array.isArray(rideIds)&&rideIds.length) rides=rideIds.map(id=>db.prepare('SELECT * FROM rides WHERE id=?').get(id)).filter(r=>r&&['requesting','offers'].includes(r.status));
  else rides=db.prepare("SELECT * FROM rides WHERE status IN ('requesting','offers') AND id NOT IN (SELECT rideId FROM offers WHERE status='pending') ORDER BY createdAt LIMIT 20").all();
  const pairs=[];
  for(const ride of rides){ const {candidates,ringKm}=rankedCandidates(ride); for(const c of candidates) pairs.push({ride,cand:c,ringKm}); }
  pairs.sort((a,b)=>b.cand.score-a.cand.score);
  const usedDrivers=new Set(), usedRides=new Set(), assigned=[];
  for(const p of pairs){
    if(usedDrivers.has(p.cand.driverId)||usedRides.has(p.ride.id)) continue;
    const offer=createOfferFromCandidate(p.ride,p.cand,p.ringKm,'batch');
    usedDrivers.add(p.cand.driverId); usedRides.add(p.ride.id);
    assigned.push({rideId:p.ride.id,...offer});
    notify('driver',p.cand.driverId,`Nova corrida #${p.ride.id}: ${BRL(p.ride.fareCents)}`);
  }
  return assigned;
}
// ---- v8: segurança RideCheck + telemetria + heartbeat ----
function safetyAlert(ride, kind, detail, lat, lng) {
  const recent=db.prepare("SELECT id FROM safety_alerts WHERE rideId=? AND kind=? AND createdAt>=datetime('now','-5 minutes')").get(ride?ride.id:null,kind);
  if(recent) return null;
  const r=db.prepare('INSERT INTO safety_alerts (rideId,kind,detail,lat,lng,createdAt) VALUES (?,?,?,?,?,?)')
    .run(ride?ride.id:null,kind,detail,lat??null,lng??null,now());
  const alert={id:Number(r.lastInsertRowid),rideId:ride?ride.id:null,kind,detail,lat,lng,createdAt:now()};
  if(ride){ emitEvent('passenger',ride.passengerId,'safety',alert); if(ride.driverId)emitEvent('driver',ride.driverId,'safety',alert); }
  emitEvent('admin',null,'safety',alert);
  return alert;
}
const stopWatch=new Map(); // rideId -> {lat,lng,since}
function checkRideSafety(driver, lat, lng, speedKmh, stoppedForSec) {
  const alerts=[];
  const st=db.prepare('SELECT speedAlertKmh FROM settings WHERE id=1').get();
  const ride=db.prepare("SELECT * FROM rides WHERE driverId=? AND status IN ('accepted','arrived','in_progress') ORDER BY id DESC").get(driver.id);
  // Telemetria: velocidade alta e variação brusca.
  const prevSpeed=driver.speedKmh;
  if(speedKmh!=null&&Number.isFinite(+speedKmh)){
    const sp=+speedKmh;
    if(sp>(st?.speedAlertKmh??80)){
      db.prepare('UPDATE drivers SET speedingEvents=COALESCE(speedingEvents,0)+1, safetyScore=MAX(0,COALESCE(safetyScore,100)-2) WHERE id=?').run(driver.id);
      db.prepare('INSERT INTO telemetry_events (driverId,rideId,kind,speedKmh,detail,createdAt) VALUES (?,?,?,?,?,?)').run(driver.id,ride?ride.id:null,'speeding',sp,`acima de ${st?.speedAlertKmh??80} km/h`,now());
      alerts.push({kind:'speeding',speedKmh:sp});
    }
    if(prevSpeed!=null&&Math.abs(sp-prevSpeed)>=35){
      db.prepare('UPDATE drivers SET harshEvents=COALESCE(harshEvents,0)+1, safetyScore=MAX(0,COALESCE(safetyScore,100)-1) WHERE id=?').run(driver.id);
      db.prepare('INSERT INTO telemetry_events (driverId,rideId,kind,speedKmh,detail,createdAt) VALUES (?,?,?,?,?,?)').run(driver.id,ride?ride.id:null,sp>prevSpeed?'harsh_accel':'harsh_brake',sp,`variação ${Math.round(sp-prevSpeed)} km/h`,now());
      alerts.push({kind:sp>prevSpeed?'harsh_accel':'harsh_brake',speedKmh:sp});
    }
  }
  if(!ride) return alerts;
  // RideCheck: parada longa fora do destino durante a viagem.
  if(ride.status==='in_progress'){
    const distDest=haversineKm(lat,lng,ride.toLat,ride.toLng);
    const moving=speedKmh==null?null:+speedKmh>5;
    if (stoppedForSec != null && +stoppedForSec > 180 && distDest > 0.3) {
      const a=safetyAlert(ride,'long_stop','Parada longa inesperada durante a viagem (>3 min fora do destino).',lat,lng); if(a)alerts.push(a);
    }
    const w=stopWatch.get(ride.id);
    if(moving===false&&distDest>0.3){
      if(!w||haversineKm(lat,lng,w.lat,w.lng)>0.1) stopWatch.set(ride.id,{lat,lng,since:Date.now()});
      else if(Date.now()-w.since>3*60000){ const a=safetyAlert(ride,'long_stop','Parada longa inesperada durante a viagem (>3 min fora do destino).',lat,lng); if(a)alerts.push(a); }
    } else if(moving) stopWatch.delete(ride.id);
    // Desvio grande: distância ao destino muito maior que a viagem restante esperada
    // e longe da linha embarque->destino (aproximação por distância aos extremos).
    const tripKm=haversineKm(ride.fromLat,ride.fromLng,ride.toLat,ride.toLng);
    const offRoute=haversineKm(lat,lng,ride.fromLat,ride.fromLng)+distDest-tripKm;
    if(offRoute>2.5&&distDest>1){ const a=safetyAlert(ride,'route_deviation','Desvio grande da rota esperada.',lat,lng); if(a)alerts.push(a); }
  }
  return alerts;
}
function sweepStaleDrivers(staleSec=30) {
  const cutoff=new Date(Date.now()-staleSec*1000).toISOString();
  const legacyCutoff=new Date(Date.now()-Math.max(180,staleSec)*1000).toISOString();
  const stale=db.prepare("SELECT id FROM drivers WHERE online=1 AND ((lastHeartbeatAt IS NOT NULL AND lastHeartbeatAt<?) OR (lastHeartbeatAt IS NULL AND COALESCE(posUpdatedAt,onlineSince)<?))").all(cutoff,legacyCutoff);
  for(const d of stale){
    // Não derruba quem está em corrida ativa (GPS pode oscilar); só quem aguarda.
    const busy=db.prepare("SELECT id FROM rides WHERE driverId=? AND status IN ('accepted','arrived','in_progress')").get(d.id);
    if(!busy){ db.prepare('UPDATE drivers SET online=0, onlineSince=NULL WHERE id=?').run(d.id);
      db.prepare('UPDATE driver_online_sessions SET endedAt=? WHERE driverId=? AND endedAt IS NULL').run(now(),d.id); }
  }
  return stale.length;
}
setInterval(()=>{ try{sweepStaleDrivers();}catch{} },15000).unref?.();
setInterval(()=>{ try{runMatchingBatch();}catch{} },2000).unref?.();

function queueInfo(driverId) {
  const st=db.prepare('SELECT * FROM settings WHERE id=1').get();
  const queue=db.prepare("SELECT id,name,queueJoinedAt FROM drivers WHERE queueJoinedAt IS NOT NULL AND online=1 ORDER BY queueJoinedAt").all();
  const pos=queue.findIndex(d=>d.id===Number(driverId));
  return { enabled:!!st.queueEnabled, zoneName:st.queueZoneName, lat:st.queueLat, lng:st.queueLng, radiusKm:st.queueRadiusKm,
    size:queue.length, position: pos>=0?pos+1:null, queue:queue.map((d,i)=>({driverId:d.id,name:d.name,position:i+1,joinedAt:d.queueJoinedAt})) };
}
// Missão do motorista: X corridas concluídas hoje = bônus em crédito (1x/dia).
function checkMission(driverId) {
  const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
  if (!s.missionEnabled || !s.missionRides || !s.missionBonusCents) return null;
  const period = new Date().toISOString().slice(0, 10);
  const count = db.prepare("SELECT COUNT(*) c FROM rides WHERE driverId=? AND status='completed' AND date(completedAt)=date('now')").get(driverId).c;
  if (count < s.missionRides) return null;
  try {
    db.prepare('INSERT INTO mission_claims (driverId, period, ridesCount, bonusCents, createdAt) VALUES (?,?,?,?,?)').run(driverId, period, count, s.missionBonusCents, now());
  } catch { return null; } // já recebeu hoje
  db.prepare('UPDATE drivers SET creditCents=creditCents+? WHERE id=?').run(s.missionBonusCents, driverId);
  db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'mission_bonus', ?, ?, ?)").run(driverId, s.missionBonusCents, `Missão cumprida: ${s.missionRides} corridas hoje`, now());
  notify('driver', driverId, `Missão cumprida! Bônus de ${BRL(s.missionBonusCents)} em crédito.`);
  return { bonusCents: s.missionBonusCents, ridesCount: count, period };
}
function missionProgress(driverId) {
  const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
  const period = new Date().toISOString().slice(0, 10);
  const progress = db.prepare("SELECT COUNT(*) c FROM rides WHERE driverId=? AND status='completed' AND date(completedAt)=date('now')").get(driverId).c;
  const claimed = !!db.prepare('SELECT id FROM mission_claims WHERE driverId=? AND period=?').get(driverId, period);
  return { enabled: !!s.missionEnabled, target: s.missionRides || 0, bonusCents: s.missionBonusCents || 0, progress, claimed, period };
}

// ---- HTTP helpers ----
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 8 * 1024 * 1024) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
function serveStatic(req, res, pathname) {
  let p = pathname === '/' ? '/index.html' : pathname;
  const file = path.join(PUBLIC, decodeURIComponent(p));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // uploads
    if (p.startsWith('/uploads/')) {
      const up = path.join(ROOT, decodeURIComponent(p));
      if (fs.existsSync(up)) { res.writeHead(200, { 'Content-Type': MIME[path.extname(up)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); return fs.createReadStream(up).pipe(res); }
    }
    res.writeHead(404); return res.end('não encontrado');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

// Ícone PNG do PWA gerado no servidor (sem arquivo binário no repo).
const iconCache = {};
function viaIconPng(size) {
  if (iconCache[size]) return iconCache[size];
  const crcTable = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  const crc32 = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = crcTable[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const insideV = (x, y) => { // V do Via: dois triângulos
    const u = x / size * 512, v = y / size * 512;
    if (v < 118 || v > 410) return false;
    const t = (v - 118) / 292, left = 116 + (256 - 116) * t, right = 396 - (396 - 256) * t;
    const innerL = 196 + (256 - 196) * Math.min(1, Math.max(0, (v - 118) / 144));
    const innerR = 316 - (316 - 256) * Math.min(1, Math.max(0, (v - 118) / 144));
    if (v < 262) return (u >= left && u <= innerL) || (u >= innerR && u <= right);
    return u >= left && u <= right;
  };
  const raw = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++) {
    let o = y * (1 + size * 3); raw[o++] = 0;
    for (let x = 0; x < size; x++) {
      const dx = x - size / 2, dy = y - size * 96 / 512;
      let rgb = [11, 31, 20];
      if (insideV(x, y)) rgb = [22, 163, 74];
      if (dx * dx + dy * dy < (size * 26 / 512) ** 2) rgb = [255, 255, 255];
      raw[o++] = rgb[0]; raw[o++] = rgb[1]; raw[o++] = rgb[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  iconCache[size] = png; return png;
}
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const pathname = u.pathname;
    const method = req.method;

    // ---- apps separados, mesmo sistema: /passageiro /motorista /admin ----
    const APP_ROUTES = {
      '/passageiro': { app:'passenger', title:'Via Passageiro — Corridas em Boituva', manifest:'/manifest-passageiro.webmanifest', theme:'#16a34a' },
      '/motorista': { app:'driver', title:'Via Motorista — Dirija em Boituva', manifest:'/manifest-motorista.webmanifest', theme:'#0b1f14' },
      '/admin': { app:'admin', title:'Via Admin — Painel', manifest:'/manifest-admin.webmanifest', theme:'#0b1f14' },
    };
    if (method === 'GET' && APP_ROUTES[pathname]) {
      const cfg = APP_ROUTES[pathname];
      let html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
      html = html.replace(/<title>[^<]*<\/title>/, '<title>' + cfg.title + '</title>');
      html = html.replace(/href="\/manifest[^"]*\.webmanifest"/, 'href="' + cfg.manifest + '"');
      html = html.replace(/name="theme-color" content="[^"]*"/, 'name="theme-color" content="' + cfg.theme + '"');
      html = html.replace('</head>', '<script>window.__VIA_APP__=' + JSON.stringify(cfg.app) + ';</script></head>');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(html);
    }
    const mAppSw = pathname.match(/^\/(passageiro|motorista|admin)\/sw\.js$/);
    if (method === 'GET' && mAppSw) {
      const appName = mAppSw[1];
      const shell = ['/' + appName, '/styles.css?v=9', '/app.js?v=9', '/manifest-' + appName + '.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];
      const sw = "// Service worker Via " + appName + " (escopo próprio, app instalável separado)\n"
        + "const CACHE='via-" + appName + "-v5';const SHELL=" + JSON.stringify(shell) + ";\n"
        + "self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL).catch(()=>{})).then(()=>self.skipWaiting())));\n"
        + "self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k))))));\n"
        + "self.addEventListener('fetch',e=>{if(e.request.url.includes('/api/'))return;e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(CACHE).then(cache=>cache.put(e.request,c));return r;}).catch(()=>caches.match(e.request)));});\n";
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' + appName });
      return res.end(sw);
    }
    if (method === 'GET' && (pathname === '/icon-192.png' || pathname === '/icon-512.png')) {
      const png = viaIconPng(pathname.includes('512') ? 512 : 192);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      return res.end(png);
    }
    const mTrack = pathname.match(/^\/acompanhar\/([a-z0-9]+)$/);
    if (method === 'GET' && mTrack) {
      const ride = db.prepare('SELECT * FROM rides WHERE shareCode=?').get(mTrack[1]);
      if (!ride || ['completed','cancelled'].includes(ride.status)) { res.writeHead(410, {'Content-Type':'text/html; charset=utf-8'}); return res.end('<h1>Via</h1><p>Este acompanhamento expirou (viagem encerrada).</p>'); }
      const d = ride.driverId ? db.prepare('SELECT name,carModel,plate,lat,lng FROM drivers WHERE id=?').get(ride.driverId) : null;
      res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-cache' });
      return res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Via — acompanhar viagem</title>
        <link rel="stylesheet" href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css"><style>body{font-family:system-ui;margin:0}#map{height:72vh}.card{padding:16px}b{font-size:20px}</style></head>
        <body><div id="map"></div><div class="card"><b>Viagem Via ao vivo</b><div id="info">Carregando…</div><p>${ride.fromLabel||''} → ${ride.toLabel||''}</p><p>${d?d.name+' • '+d.carModel+' • '+d.plate:'Procurando motorista'}</p></div>
        <script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script><script>
        const map=new maplibregl.Map({container:'map',style:'https://tiles.openfreemap.org/styles/liberty',center:[${ride.fromLng},${ride.fromLat}],zoom:13,pitch:45});
        let marker=null;
        async function tick(){try{const r=await fetch('/api/share/${mTrack[1]}');const j=await r.json();
          document.getElementById('info').textContent=j.error||('Status: '+j.status);
          if(j.driver&&j.driver.lat!=null){if(!marker)marker=new maplibregl.Marker({color:'#16a34a'}).setLngLat([j.driver.lng,j.driver.lat]).addTo(map);else marker.setLngLat([j.driver.lng,j.driver.lat]);map.easeTo({center:[j.driver.lng,j.driver.lat]});}
        }catch(e){}}
        tick();setInterval(tick,3000);</script></body></html>`);
    }
    // ---- SSE tempo real: /api/events?role=passenger|driver|admin&id= ----
    if (method === 'GET' && pathname === '/api/events') {
      const role = ['passenger','driver','admin'].includes(u.searchParams.get('role')) ? u.searchParams.get('role') : 'passenger';
      const id = toInt(u.searchParams.get('id'));
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
      const client = { role, id, res };
      sseClients.add(client);
      res.write('event: hello\ndata: ' + JSON.stringify({ type:'hello', role, id, at: now() }) + '\n\n');
      const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
      req.on('close', () => { clearInterval(hb); sseClients.delete(client); });
      return;
    }
    // ---- geocodificação (proxy p/ Nominatim, sem chave) ----
    if (method === 'GET' && pathname === '/api/geocode') {
      const q = u.searchParams.get('q') || '';
      if (q.length < 3) return sendJson(res, 200, []);
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=br&q=${encodeURIComponent(q + ', Boituva, SP')}`, { headers: { 'User-Agent': 'Via/1.0' }, signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      return sendJson(res, 200, j.map(x => ({ label: x.display_name, lat: +x.lat, lng: +x.lon })));
    }
    if (method === 'GET' && pathname === '/api/reverse') {
      const lat = u.searchParams.get('lat'), lng = u.searchParams.get('lng');
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`, { headers: { 'User-Agent': 'Via/1.0' }, signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      return sendJson(res, 200, { label: j.display_name || `${lat}, ${lng}` });
    }
    if (method === 'GET' && pathname === '/api/route') {
      const r = await streetRoute(+u.searchParams.get('fromLat'), +u.searchParams.get('fromLng'), +u.searchParams.get('toLat'), +u.searchParams.get('toLng'));
      return sendJson(res, 200, r);
    }

    // ---- visão geral (admin + painéis) ----
    if (method === 'GET' && pathname === '/api/overview') {
      expireOldOffers();
      const drivers = db.prepare('SELECT * FROM drivers ORDER BY id').all().map(publicDriver);
      const passengers = db.prepare('SELECT * FROM passengers ORDER BY id').all().map(publicPassenger);
      const rides = db.prepare('SELECT * FROM rides ORDER BY id DESC LIMIT 50').all();
      const categories = db.prepare('SELECT * FROM categories ORDER BY id').all();
      const settings = publicSettings(db.prepare('SELECT * FROM settings WHERE id=1').get());
      const stats = {
        totalDrivers: drivers.length, driversOnline: drivers.filter(d => d.online).length,
        driversOffline: drivers.filter(d => !d.online).length,
        driversPending: drivers.filter(d => d.status === 'pending').length,
        totalPassengers: passengers.length, totalRides: db.prepare('SELECT COUNT(*) c FROM rides').get().c,
        completedRides: db.prepare("SELECT COUNT(*) c FROM rides WHERE status='completed'").get().c,
        cancelledRides: db.prepare("SELECT COUNT(*) c FROM rides WHERE status='cancelled'").get().c,
        ridesInProgress: db.prepare("SELECT COUNT(*) c FROM rides WHERE status IN ('accepted','arrived','in_progress')").get().c,
        totalFaresCents: db.prepare("SELECT COALESCE(SUM(fareCents),0) s FROM rides WHERE status='completed'").get().s,
        totalRevenueCents: db.prepare("SELECT COALESCE(SUM(fareCents),0) s FROM rides WHERE status='completed'").get().s,
        commissionTotalCents: db.prepare("SELECT COALESCE(SUM(commissionCents),0) s FROM rides WHERE status='completed'").get().s,
        pendingCents: db.prepare("SELECT COALESCE(SUM(fareCents),0) s FROM rides WHERE status IN ('requesting','offers','accepted','arrived','in_progress')").get().s,
        totalRechargedCents: db.prepare("SELECT COALESCE(SUM(amountCents),0) s FROM transactions WHERE kind='recharge'").get().s,
        totalDebitedCents: db.prepare("SELECT COALESCE(SUM(amountCents),0) s FROM transactions WHERE kind='debit'").get().s,
        totalRefundedCents: db.prepare("SELECT COALESCE(SUM(amountCents),0) s FROM transactions WHERE kind='refund'").get().s,
      };
      return sendJson(res, 200, { settings, categories, drivers, passengers, rides, stats, transactions: db.prepare('SELECT * FROM transactions ORDER BY id DESC LIMIT 30').all(), coupons: db.prepare('SELECT * FROM coupons ORDER BY id DESC LIMIT 50').all(), complaints: db.prepare('SELECT * FROM complaints ORDER BY id DESC LIMIT 50').all(), adminLog: db.prepare('SELECT * FROM admin_log ORDER BY id DESC LIMIT 50').all() });
    }

    // ---- motorista: cadastro / login / online / recarga ----
    if (method === 'POST' && pathname === '/api/drivers/register') {
      const b = await readBody(req);
      if (!b.name || !b.phone || !b.cpf || !b.carModel || !b.plate) return sendJson(res, 400, { error: 'Faltam dados: nome, telefone, CPF, carro e placa.' });
      if (!b.email || !b.password) return sendJson(res, 400, { error: 'Informe e-mail e senha.' });
      if (db.prepare('SELECT id FROM drivers WHERE phone=? OR email=?').get(b.phone, b.email)) return sendJson(res, 409, { error: 'Já existe motorista com esse telefone ou e-mail.' });
      const r = db.prepare("INSERT INTO drivers (name, phone, email, passwordHash, cpf, cnh, carModel, plate, vehicleType, referralCode, referredBy, photoUrl, crlvUrl, carPhotoUrl, status, createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?)")
        .run(b.name, b.phone, b.email, hashPassword(b.password), b.cpf, b.cnh || '', b.carModel, b.plate, b.vehicleType === 'moto' ? 'moto' : 'carro', newReferralCode('VIA'), b.referralCode || null, saveUpload(b.photo), saveUpload(b.crlv), saveUpload(b.carPhoto), now());
      const newDriver = db.prepare('SELECT * FROM drivers WHERE id=?').get(Number(r.lastInsertRowid));
      // Indicação: quem indicou e quem foi indicado ganham cupom de R$ 5.
      if (b.referralCode) {
        const refD = db.prepare('SELECT id FROM drivers WHERE referralCode=?').get(b.referralCode);
        const refP = !refD ? db.prepare('SELECT id FROM passengers WHERE referralCode=?').get(b.referralCode) : null;
        const code1 = 'IND' + crypto.randomBytes(3).toString('hex').toUpperCase();
        const code2 = 'IND' + crypto.randomBytes(3).toString('hex').toUpperCase();
        db.prepare("INSERT INTO coupons (code, kind, value, ownerType, ownerId, createdAt) VALUES (?, 'fixed', 500, 'driver', ?, ?)").run(code1, newDriver.id, now());
        if (refD) db.prepare("INSERT INTO coupons (code, kind, value, ownerType, ownerId, createdAt) VALUES (?, 'fixed', 500, 'driver', ?, ?)").run(code2, refD.id, now());
        else if (refP) db.prepare("INSERT INTO coupons (code, kind, value, ownerType, ownerId, createdAt) VALUES (?, 'fixed', 500, 'passenger', ?, ?)").run(code2, refP.id, now());
      }
      return sendJson(res, 201, { driver: publicDriver(newDriver) });
    }
    if (method === 'POST' && pathname === '/api/drivers/login') {
      const b = await readBody(req);
      const d = db.prepare('SELECT * FROM drivers WHERE email=? OR phone=?').get(b.identifier, b.identifier);
      if (!d || !verifyPassword(b.password || '', d.passwordHash)) return sendJson(res, 401, { error: 'E-mail/telefone ou senha incorretos.' });
      return sendJson(res, 200, { driver: publicDriver(d) });
    }
    const mOnline = pathname.match(/^\/api\/drivers\/(\d+)\/online$/);
    if (method === 'POST' && mOnline) {
      const b = await readBody(req);
      const d = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mOnline[1]);
      if (!d) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      if (b.online && d.status !== 'approved') return sendJson(res, 403, { error: 'Motorista precisa ser aprovado pelo admin para ficar online.' });
      const wasOnline = !!d.online;
      db.prepare('UPDATE drivers SET online=?, lat=COALESCE(?, lat), lng=COALESCE(?, lng), heading=COALESCE(?, heading), speedKmh=COALESCE(?, speedKmh), posUpdatedAt=?, lastHeartbeatAt=?, onlineSince=? WHERE id=?')
        .run(b.online ? 1 : 0, b.lat ?? null, b.lng ?? null, b.heading ?? null, b.speedKmh ?? null, now(), now(), b.online ? (wasOnline && d.onlineSince ? d.onlineSince : now()) : null, d.id);
      if (b.online && !wasOnline) db.prepare('INSERT INTO driver_online_sessions (driverId, startedAt) VALUES (?,?)').run(d.id, now());
      if (!b.online && wasOnline) db.prepare('UPDATE driver_online_sessions SET endedAt=? WHERE driverId=? AND endedAt IS NULL').run(now(), d.id);
      return sendJson(res, 200, { driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(d.id)) });
    }
    // Posição ao vivo do motorista (GPS a cada 2-3s): lat/lng/direção/velocidade.
    const mPos = pathname.match(/^\/api\/drivers\/(\d+)\/position$/);
    if (method === 'POST' && mPos) {
      const b = await readBody(req);
      const d = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mPos[1]);
      if (!d) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      const lat = +b.lat, lng = +b.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return sendJson(res, 400, { error: 'Posição inválida.' });
      let heading = b.heading != null && Number.isFinite(+b.heading) ? +b.heading : d.heading;
      if ((heading == null || b.heading == null) && d.lat != null && haversineKm(d.lat, d.lng, lat, lng) > 0.01) heading = Math.round(bearingDeg(d.lat, d.lng, lat, lng));
      const safetyAlerts = checkRideSafety(d, lat, lng, b.speedKmh, b.stoppedForSec);
      db.prepare('UPDATE drivers SET lat=?, lng=?, heading=?, speedKmh=?, posUpdatedAt=?, lastHeartbeatAt=? WHERE id=?')
        .run(lat, lng, heading ?? null, b.speedKmh != null ? +b.speedKmh : d.speedKmh, now(), now(), d.id);
      const active = db.prepare("SELECT * FROM rides WHERE driverId=? AND status IN ('accepted','arrived','in_progress') ORDER BY id DESC").get(d.id);
      const posData = { driverId:d.id, rideId: active ? active.id : null, lat, lng, heading: heading ?? null, speedKmh: b.speedKmh ?? d.speedKmh, posUpdatedAt: now() };
      if (active) emitEvent('passenger', active.passengerId, 'position', posData);
      emitEvent('admin', null, 'position', posData);
      return sendJson(res, 200, { ok:true, ...posData, activeRideId: active ? active.id : null, safetyAlerts });
    }
    const mGoal = pathname.match(/^\/api\/drivers\/(\d+)\/goal$/);
    if (method === 'POST' && mGoal) {
      const b = await readBody(req);
      db.prepare('UPDATE drivers SET goalCents=? WHERE id=?').run(Math.max(0, toInt(b.goalCents, 20000)), +mGoal[1]);
      return sendJson(res, 200, { driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(+mGoal[1])) });
    }
    // Calor da demanda (motorista + admin): embarques recentes agrupados.
    if (method === 'GET' && pathname === '/api/demand/heatmap') {
      const pts = db.prepare("SELECT fromLat lat, fromLng lng, COUNT(*) weight FROM rides WHERE date(createdAt)>=date('now','-1 day') GROUP BY ROUND(fromLat,3), ROUND(fromLng,3) ORDER BY weight DESC LIMIT 100").all();
      const live = db.prepare("SELECT fromLat lat, fromLng lng, 2 weight FROM rides WHERE status IN ('requesting','offers')").all();
      const zones = surgeZones();
      const forecast = db.prepare("SELECT CAST(strftime('%H',createdAt) AS INTEGER) hour, COUNT(*) rides FROM rides GROUP BY hour ORDER BY hour").all();
      return sendJson(res, 200, { points:[...live, ...pts], zones, surge: surgeInfo(), forecastByHour: forecast });
    }
    // Cotação com preço dinâmico (mostra surge ANTES de confirmar).
    if (method === 'POST' && pathname === '/api/quote') {
      const b = await readBody(req);
      const stops = Array.isArray(b.stops) ? b.stops.slice(0,2).filter(x=>Number.isFinite(+x.lat)&&Number.isFinite(+x.lng)).map(x=>({lat:+x.lat,lng:+x.lng,label:x.label||'Parada'})) : [];
      const points = [{lat:+b.fromLat,lng:+b.fromLng}, ...stops, {lat:+b.toLat,lng:+b.toLng}];
      const route = await streetRouteMulti(points);
      const surge = surgeInfo(+b.fromLat, +b.fromLng);
      const etaF = etaFactorForHour();
      const categories = db.prepare('SELECT * FROM categories WHERE active=1 ORDER BY id').all().map(c => {
        const bd = priceBreakdown(route.distanceKm, c.id);
        const base = bd.fareCents;
        const withSurge = Math.round(base * surge.multiplier / 100);
        return { ...c, baseFareCents: base, fareCents: withSurge, surgeMultiplier: surge.multiplier,
          breakdown: { ...bd, surgeMultiplier: surge.multiplier, surgeCents: withSurge - base, totalCents: withSurge } };
      });
      const quoteToken = crypto.randomBytes(12).toString('hex');
      const quoteExpiresAt = new Date(Date.now()+5*60000).toISOString();
      db.prepare('INSERT INTO quotes (token,fromLat,fromLng,toLat,toLng,categoriesJson,surgeMultiplier,expiresAt,createdAt) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(quoteToken,+b.fromLat,+b.fromLng,+b.toLat,+b.toLng,JSON.stringify(categories.map(c=>({id:c.id,fareCents:c.fareCents,baseFareCents:c.baseFareCents}))),surge.multiplier,quoteExpiresAt,now());
      return sendJson(res, 200, { distanceKm:route.distanceKm, durationMin:Math.max(1,Math.round(route.durationMin*etaF.factor)), rawDurationMin:route.durationMin, etaFactor:etaF, geometry:route.geometry, routeSource:route.source, surge, categories, stops, quoteToken, quoteExpiresAt, upfront:true });
    }
    const mRecharge = pathname.match(/^\/api\/drivers\/(\d+)\/recharge$/);
    if (method === 'POST' && mRecharge) {
      const b = await readBody(req);
      const amount = toInt(b.amountCents);
      if (amount <= 0) return sendJson(res, 400, { error: 'Valor inválido.' });
      db.prepare('UPDATE drivers SET creditCents=creditCents+? WHERE id=?').run(amount, +mRecharge[1]);
      db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'recharge', ?, ?, ?)").run(+mRecharge[1], amount, 'Recarga via ' + (b.method || 'Pix'), now());
      return sendJson(res, 200, { driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(+mRecharge[1])) });
    }
    const mOffers = pathname.match(/^\/api\/drivers\/(\d+)\/offers$/);
    if (method === 'GET' && mOffers) {
      expireOldOffers();
      const drvRow = db.prepare('SELECT lat, lng FROM drivers WHERE id=?').get(+mOffers[1]);
      const offers = db.prepare(`SELECT o.*, r.fromLabel, r.toLabel, r.fromLat, r.fromLng, r.toLat, r.toLng, r.distanceKm, r.durationMin, r.payment, r.status AS rideStatus,
        p.name AS passengerName, c.name AS categoryName
        FROM offers o JOIN rides r ON r.id=o.rideId
        LEFT JOIN passengers p ON p.id=r.passengerId
        LEFT JOIN categories c ON c.id=r.categoryId
        WHERE o.driverId=? AND o.status='pending' ORDER BY o.id DESC`).all(+mOffers[1])
        .map(o => {
          const pickupKm = drvRow && drvRow.lat != null ? haversineKm(drvRow.lat, drvRow.lng, o.fromLat, o.fromLng) * 1.3 : null;
          const pr = db.prepare("SELECT COALESCE(AVG(ratingPassenger),0) avg, COUNT(ratingPassenger) n FROM rides WHERE passengerId=(SELECT passengerId FROM rides WHERE id=?) AND ratingPassenger IS NOT NULL").get(o.rideId);
          return { ...o, pickupKm: pickupKm != null ? +pickupKm.toFixed(1) : null,
            pickupMin: pickupKm != null ? Math.max(1, Math.round(pickupKm / 28 * 60)) : null,
            passengerRating: pr && pr.n ? +Number(pr.avg).toFixed(1) : null, passengerRatingsCount: pr ? pr.n : 0 };
        });
      return sendJson(res, 200, offers);
    }

    // ---- passageiro: cadastro / login / recuperação / favoritos / exclusão ----
    if (method === 'POST' && pathname === '/api/passengers/register') {
      const b = await readBody(req);
      if (!b.name || !b.phone || !b.cpf) return sendJson(res, 400, { error: 'Faltam dados: nome, telefone e CPF.' });
      if (db.prepare('SELECT id FROM passengers WHERE phone=?').get(b.phone)) return sendJson(res, 409, { error: 'Já existe passageiro com esse telefone.' });
      if (b.email && db.prepare('SELECT id FROM passengers WHERE email=?').get(b.email)) return sendJson(res, 409, { error: 'Já existe passageiro com esse e-mail.' });
      const r = db.prepare("INSERT INTO passengers (name, cpf, phone, email, passwordHash, referralCode, referredBy, photoUrl, createdAt) VALUES (?,?,?,?,?,?,?,?,?)").run(b.name, b.cpf, b.phone, b.email || null, b.password ? hashPassword(b.password) : null, newReferralCode('VIA'), b.referralCode || null, saveUpload(b.photo), now());
      const np = db.prepare('SELECT * FROM passengers WHERE id=?').get(Number(r.lastInsertRowid));
      if (b.referralCode) {
        const refD = db.prepare('SELECT id FROM drivers WHERE referralCode=?').get(b.referralCode);
        const refP = !refD ? db.prepare('SELECT id FROM passengers WHERE referralCode=?').get(b.referralCode) : null;
        db.prepare("INSERT INTO coupons (code, kind, value, ownerType, ownerId, createdAt) VALUES (?, 'fixed', 500, 'passenger', ?, ?)").run('IND' + crypto.randomBytes(3).toString('hex').toUpperCase(), np.id, now());
        if (refD) db.prepare("INSERT INTO coupons (code, kind, value, ownerType, ownerId, createdAt) VALUES (?, 'fixed', 500, 'driver', ?, ?)").run('IND' + crypto.randomBytes(3).toString('hex').toUpperCase(), refD.id, now());
        else if (refP && refP.id !== np.id) db.prepare("INSERT INTO coupons (code, kind, value, ownerType, ownerId, createdAt) VALUES (?, 'fixed', 500, 'passenger', ?, ?)").run('IND' + crypto.randomBytes(3).toString('hex').toUpperCase(), refP.id, now());
      }
      return sendJson(res, 201, { passenger: publicPassenger(np) });
    }
    if (method === 'POST' && pathname === '/api/passengers/login') {
      const b = await readBody(req);
      const p = db.prepare('SELECT * FROM passengers WHERE (email=? OR phone=?) AND deleted=0').get(b.identifier, b.identifier);
      if (!p || !p.passwordHash || !verifyPassword(b.password || '', p.passwordHash)) return sendJson(res, 401, { error: 'E-mail/telefone ou senha incorretos.' });
      if (p.blocked) return sendJson(res, 403, { error: 'Sua conta está bloqueada. Fale com o admin.' });
      return sendJson(res, 200, { passenger: publicPassenger(p) });
    }
    // Recuperação de senha SEM e-mail: gera um código de 6 dígitos válido por 30 min.
    // O código é devolvido na resposta (o app mostra ao usuário) — sem envio de e-mail.
    if (method === 'POST' && pathname === '/api/passengers/forgot') {
      const b = await readBody(req);
      const p = db.prepare('SELECT * FROM passengers WHERE email=? OR phone=?').get(b.identifier, b.identifier);
      if (!p) return sendJson(res, 404, { error: 'Conta não encontrada.' });
      const token = String(Math.floor(100000 + Math.random() * 900000));
      const expires = new Date(Date.now() + 30 * 60000).toISOString();
      db.prepare('UPDATE passengers SET resetToken=?, resetExpires=? WHERE id=?').run(token, expires, p.id);
      db.prepare('INSERT INTO password_resets (role, userId, token, expires) VALUES (?,?,?,?)').run('passenger', p.id, token, expires);
      return sendJson(res, 200, { ok: true, recoveryCode: token, expires, note: 'Use este código em "Redefinir senha" dentro de 30 minutos.' });
    }
    if (method === 'POST' && pathname === '/api/passengers/reset') {
      const b = await readBody(req);
      const p = db.prepare('SELECT * FROM passengers WHERE (email=? OR phone=?) AND resetToken=?').get(b.identifier, b.identifier, String(b.code || ''));
      if (!p || !p.resetExpires || new Date(p.resetExpires) < new Date()) return sendJson(res, 400, { error: 'Código inválido ou expirado.' });
      if (!b.newPassword || String(b.newPassword).length < 4) return sendJson(res, 400, { error: 'Senha nova muito curta.' });
      db.prepare('UPDATE passengers SET passwordHash=?, resetToken=NULL, resetExpires=NULL WHERE id=?').run(hashPassword(b.newPassword), p.id);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && pathname === '/api/drivers/forgot') {
      const b = await readBody(req);
      const d = db.prepare('SELECT * FROM drivers WHERE email=? OR phone=?').get(b.identifier, b.identifier);
      if (!d) return sendJson(res, 404, { error: 'Conta não encontrada.' });
      const token = String(Math.floor(100000 + Math.random() * 900000));
      db.prepare('INSERT INTO password_resets (role, userId, token, expires) VALUES (?,?,?,?)').run('driver', d.id, token, new Date(Date.now() + 30 * 60000).toISOString());
      return sendJson(res, 200, { ok: true, recoveryCode: token, note: 'Código válido por 30 minutos. Peça ao admin para redefinir com este código.' });
    }
    const mPaxDel = pathname.match(/^\/api\/passengers\/(\d+)\/delete$/);
    if (method === 'POST' && mPaxDel) {
      const p = db.prepare('SELECT * FROM passengers WHERE id=?').get(+mPaxDel[1]);
      if (!p) return sendJson(res, 404, { error: 'Passageiro não encontrado.' });
      db.prepare("UPDATE passengers SET name='Conta excluída', phone='excluido', email=NULL, passwordHash=NULL, cpf='00000000000', blocked=1, deleted=1 WHERE id=?").run(p.id);
      logAdmin('excluir-passageiro', 'passageiro #' + p.id);
      return sendJson(res, 200, { ok: true });
    }
    const mFav = pathname.match(/^\/api\/passengers\/(\d+)\/favorites$/);
    if (method === 'GET' && mFav) return sendJson(res, 200, db.prepare('SELECT * FROM favorites WHERE passengerId=? ORDER BY id').all(+mFav[1]));
    if (method === 'POST' && mFav) {
      const b = await readBody(req);
      const r = db.prepare('INSERT INTO favorites (passengerId, label, address, lat, lng, createdAt) VALUES (?,?,?,?,?,?)').run(+mFav[1], b.label, b.address, +b.lat, +b.lng, now());
      return sendJson(res, 201, { favorite: db.prepare('SELECT * FROM favorites WHERE id=?').get(Number(r.lastInsertRowid)) });
    }
    const mFavDel = pathname.match(/^\/api\/favorites\/(\d+)$/);
    if (method === 'DELETE' && mFavDel) { db.prepare('DELETE FROM favorites WHERE id=?').run(+mFavDel[1]); return sendJson(res, 200, { ok: true }); }
    const mPaxRides = pathname.match(/^\/api\/passengers\/(\d+)\/rides$/);
    if (method === 'GET' && mPaxRides) return sendJson(res, 200, db.prepare('SELECT * FROM rides WHERE passengerId=? ORDER BY id DESC LIMIT 30').all(+mPaxRides[1]));
    const mPaxNotif = pathname.match(/^\/api\/passengers\/(\d+)\/notifications$/);
    if (method === 'GET' && mPaxNotif) return sendJson(res, 200, db.prepare("SELECT * FROM notifications WHERE role='passenger' AND userId=? ORDER BY id DESC LIMIT 30").all(+mPaxNotif[1]));
    const mDrvNotif = pathname.match(/^\/api\/drivers\/(\d+)\/notifications$/);
    if (method === 'GET' && mDrvNotif) return sendJson(res, 200, db.prepare("SELECT * FROM notifications WHERE role='driver' AND userId=? ORDER BY id DESC LIMIT 30").all(+mDrvNotif[1]));
    const mDrvEarn = pathname.match(/^\/api\/drivers\/(\d+)\/earnings$/);
    if (method === 'GET' && mDrvEarn) {
      const id = +mDrvEarn[1];
      const sum = q => db.prepare(q).get(id).s || 0;
      const day = sum("SELECT COALESCE(SUM(fareCents),0) s FROM rides WHERE driverId=? AND status='completed' AND date(createdAt)=date('now')");
      const week = sum("SELECT COALESCE(SUM(fareCents),0) s FROM rides WHERE driverId=? AND status='completed' AND date(createdAt)>=date('now','-7 days')");
      const month = sum("SELECT COALESCE(SUM(fareCents),0) s FROM rides WHERE driverId=? AND status='completed' AND date(createdAt)>=date('now','-30 days')");
      const ratings = db.prepare("SELECT COALESCE(AVG(ratingDriver),0) avg, COUNT(ratingDriver) n FROM rides WHERE driverId=? AND ratingDriver IS NOT NULL").get(id);
      const history = db.prepare("SELECT * FROM transactions WHERE driverId=? ORDER BY id DESC LIMIT 30").all(id);
      const rides = db.prepare("SELECT * FROM rides WHERE driverId=? ORDER BY id DESC LIMIT 20").all(id);
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(id);
      const sessions = db.prepare("SELECT startedAt, endedAt FROM driver_online_sessions WHERE driverId=? AND date(startedAt)=date('now')").all(id);
      let onlineSecondsToday = 0;
      for (const ss of sessions) onlineSecondsToday += Math.max(0, ((ss.endedAt ? new Date(ss.endedAt) : new Date()) - new Date(ss.startedAt)) / 1000);
      if (drv && drv.online && drv.onlineSince && !sessions.some(x=>!x.endedAt)) onlineSecondsToday += Math.max(0,(Date.now()-new Date(drv.onlineSince))/1000);
      const offersTotal = db.prepare('SELECT COUNT(*) c FROM offers WHERE driverId=?').get(id).c;
      const offersAccepted = db.prepare("SELECT COUNT(*) c FROM offers WHERE driverId=? AND status='accepted'").get(id).c;
      const byDay = db.prepare("SELECT date(completedAt) d, COUNT(*) rides, COALESCE(SUM(fareCents),0) grossCents, COALESCE(SUM(commissionCents),0) commissionCents, COALESCE(SUM(COALESCE(driverNetCents, fareCents-COALESCE(commissionCents,0))),0) netCents FROM rides WHERE driverId=? AND status='completed' AND date(completedAt)>=date('now','-6 days') GROUP BY d ORDER BY d").all(id);
      const breakdown = db.prepare("SELECT id, fareCents, commissionCents, waitingFeeCents, cancelFeeCents, COALESCE(driverNetCents, fareCents-COALESCE(commissionCents,0)) netCents, payment, completedAt, fromLabel, toLabel FROM rides WHERE driverId=? AND status='completed' ORDER BY id DESC LIMIT 30").all(id);
      const cancelledByDriver = db.prepare("SELECT COUNT(*) c FROM rides WHERE driverId=? AND status='cancelled' AND cancelledBy='driver'").get(id).c;
      const finished = db.prepare("SELECT COUNT(*) c FROM rides WHERE driverId=? AND status IN ('completed','cancelled')").get(id).c;
      const withdrawals = db.prepare('SELECT * FROM withdrawals WHERE driverId=? ORDER BY id DESC LIMIT 20').all(id);
      return sendJson(res, 200, { day, week, month, byDay, breakdown, withdrawals, missions: missionProgress(id),
        cancellationRate: finished ? Math.round(cancelledByDriver/finished*100) : 0, cancelledByDriver,
        avgRating: +Number(ratings.avg).toFixed(1), ratingsCount: ratings.n, history, rides,
        onlineHoursToday: +(onlineSecondsToday/3600).toFixed(2), onlineSecondsToday: Math.round(onlineSecondsToday),
        acceptanceRate: offersTotal ? Math.round(offersAccepted/offersTotal*100) : 100, offersTotal, offersAccepted,
        goalCents: drv ? (drv.goalCents ?? 20000) : 20000, goalProgressPct: drv && drv.goalCents ? Math.min(100, Math.round(day/drv.goalCents*100)) : 0,
        earningsPerOnlineHourCents: onlineSecondsToday>0 ? Math.round(day/(onlineSecondsToday/3600)) : 0,
        weeklyReport: byDay, safetyScore: drv ? (drv.safetyScore ?? 100) : 100,
        harshEvents: drv ? (drv.harshEvents||0) : 0, speedingEvents: drv ? (drv.speedingEvents||0) : 0,
        tipsCents: db.prepare("SELECT COALESCE(SUM(tipCents),0) s FROM rides WHERE driverId=? AND status='completed'").get(id).s,
        queue: queueInfo(id), forecastByHour: db.prepare("SELECT CAST(strftime('%H',createdAt) AS INTEGER) hour, COUNT(*) rides FROM rides GROUP BY hour ORDER BY hour").all(),
        surgeZones: surgeZones() });
    }
    const mDrvNear = pathname.match(/^\/api\/drivers\/nearby$/);
    if (method === 'GET' && mDrvNear) {
      const lat = +u.searchParams.get('lat'), lng = +u.searchParams.get('lng');
      const ds = db.prepare("SELECT * FROM drivers WHERE status='approved' AND online=1 AND lat IS NOT NULL").all()
        .map(d => ({ ...publicDriver(d), distanceKm: +haversineKm(lat, lng, d.lat, d.lng).toFixed(2) })).sort((a, b) => a.distanceKm - b.distanceKm);
      return sendJson(res, 200, ds);
    }

    // ---- corrida: pedir (com despacho automático) ----
    if (method === 'POST' && pathname === '/api/rides/request') {
      const b = await readBody(req);
      const p = db.prepare('SELECT * FROM passengers WHERE id=?').get(toInt(b.passengerId));
      if (!p) return sendJson(res, 404, { error: 'Passageiro não encontrado.' });
      if (p.blocked) return sendJson(res, 403, { error: 'Sua conta está bloqueada. Fale com o admin.' });
      const stops = Array.isArray(b.stops) ? b.stops.slice(0,2).filter(x=>Number.isFinite(+x.lat)&&Number.isFinite(+x.lng)).map(x=>({lat:+x.lat,lng:+x.lng,label:String(x.label||'Parada').slice(0,120)})) : [];
      const route = await streetRouteMulti([{lat:+b.fromLat,lng:+b.fromLng}, ...stops, {lat:+b.toLat,lng:+b.toLng}]);
      let surge = surgeInfo(+b.fromLat, +b.fromLng);
      let baseFare = Math.round(fareFor(route.distanceKm, toInt(b.categoryId, 1)) * surge.multiplier / 100);
      let upfrontFare = null;
      if (b.quoteToken) {
        const q = db.prepare('SELECT * FROM quotes WHERE token=?').get(String(b.quoteToken));
        if (q && new Date(q.expiresAt) > new Date()) {
          const cats = JSON.parse(q.categoriesJson || '[]');
          const locked = cats.find(c => Number(c.id) === toInt(b.categoryId, 1));
          if (locked) { upfrontFare = locked.fareCents; baseFare = locked.fareCents; surge = { ...surge, multiplier: q.surgeMultiplier, locked:true }; }
        }
      }
      const coupon = couponFor(b.couponCode, 'passenger', p.id);
      const discount = discountFor(coupon, baseFare);
      const fare = Math.max(0, baseFare - discount);
      if ((b.payment || 'pix') === 'wallet' && (p.walletCents || 0) < fare) return sendJson(res, 402, { error: `Saldo Via insuficiente: precisa de ${BRL(fare)} e tem ${BRL(p.walletCents || 0)}. Recarregue a carteira.` });
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const shareCode = crypto.randomBytes(4).toString('hex');
      const r = db.prepare(`INSERT INTO rides (passengerId, categoryId, fromLat, fromLng, toLat, toLng, fromLabel, toLabel, distanceKm, durationMin, fareCents, suggestedFareCents, payment, status, boardingCode, couponCode, discountCents, thirdPartyName, thirdPartyPhone, shareCode, stopsJson, surgeMultiplier, upfrontFareCents, etaFactorApplied, shareExpiresAt, createdAt, updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'requesting', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(p.id, toInt(b.categoryId, 1), +b.fromLat, +b.fromLng, +b.toLat, +b.toLng, b.fromLabel || '', b.toLabel || '', route.distanceKm, Math.max(1,Math.round(route.durationMin*etaFactorForHour().factor)), fare, baseFare, b.payment || 'pix', code, coupon ? coupon.code : null, discount, b.thirdPartyName || null, b.thirdPartyPhone || null, shareCode, JSON.stringify(stops), surge.multiplier, upfrontFare, etaFactorForHour().factor, new Date(Date.now()+6*3600000).toISOString(), now(), now());
      if (coupon) db.prepare("UPDATE coupons SET used=used+1, active=0 WHERE id=?").run(coupon.id);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(Number(r.lastInsertRowid));
      const dispatched = b.deferDispatch ? null : dispatchNearest(ride); // matching por score; defer = entra no batch
      if (dispatched) notify('driver', dispatched.driverId, `Nova corrida #${ride.id}: ${BRL(ride.fareCents)} • ${ride.distanceKm.toFixed(1)} km`);
      emitRide(ride, 'ride');
      return sendJson(res, 201, { ride, routeSource: route.source, dispatched, discountCents: discount, surge, upfrontFareCents: upfrontFare, shareUrl: '/acompanhar/' + shareCode, stops, breakdown: { ...priceBreakdown(route.distanceKm, ride.categoryId), surgeMultiplier: surge.multiplier, discountCents: discount, totalCents: fare } });
    }
    // Corrida agendada (fica como 'scheduled' até a hora; admin/motorista veem; ativar despacha)
    if (method === 'POST' && pathname === '/api/rides/schedule') {
      const b = await readBody(req);
      const p = db.prepare('SELECT * FROM passengers WHERE id=?').get(toInt(b.passengerId));
      if (!p) return sendJson(res, 404, { error: 'Passageiro não encontrado.' });
      if (!b.scheduledFor || new Date(b.scheduledFor) <= new Date()) return sendJson(res, 400, { error: 'Informe uma data/hora futura.' });
      const route = await streetRoute(+b.fromLat, +b.fromLng, +b.toLat, +b.toLng);
      const fare = fareFor(route.distanceKm, toInt(b.categoryId, 1));
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const r = db.prepare(`INSERT INTO rides (passengerId, categoryId, fromLat, fromLng, toLat, toLng, fromLabel, toLabel, distanceKm, durationMin, fareCents, suggestedFareCents, payment, status, boardingCode, scheduledFor, thirdPartyName, thirdPartyPhone, shareCode, createdAt, updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'scheduled', ?, ?, ?, ?, ?, ?, ?)`)
        .run(p.id, toInt(b.categoryId, 1), +b.fromLat, +b.fromLng, +b.toLat, +b.toLng, b.fromLabel || '', b.toLabel || '', route.distanceKm, route.durationMin, fare, fare, b.payment || 'pix', code, b.scheduledFor, b.thirdPartyName || null, b.thirdPartyPhone || null, crypto.randomBytes(4).toString('hex'), now(), now());
      return sendJson(res, 201, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(Number(r.lastInsertRowid)) });
    }
    const mSchedAct = pathname.match(/^\/api\/rides\/(\d+)\/activate-scheduled$/);
    if (method === 'POST' && mSchedAct) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mSchedAct[1]);
      if (!ride || ride.status !== 'scheduled') return sendJson(res, 409, { error: 'Corrida não está agendada.' });
      db.prepare("UPDATE rides SET status='requesting', updatedAt=? WHERE id=?").run(now(), ride.id);
      const dispatched = dispatchNearest(db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id));
      return sendJson(res, 200, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id), dispatched });
    }
    const mShare = pathname.match(/^\/api\/share\/([a-z0-9]+)$/);
    if (method === 'GET' && mShare) {
      const ride = db.prepare('SELECT * FROM rides WHERE shareCode=?').get(mShare[1]);
      if (!ride) return sendJson(res, 404, { error: 'Link inválido.' });
      if (['completed','cancelled'].includes(ride.status) || (ride.shareExpiresAt && new Date(ride.shareExpiresAt) < new Date()))
        return sendJson(res, 410, { error: 'Este link de acompanhamento expirou (viagem encerrada).', expired:true, status:ride.status });
      const d = ride.driverId ? publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId)) : null;
      return sendJson(res, 200, { rideId: ride.id, status: ride.status, fareCents: ride.fareCents, distanceKm: ride.distanceKm, fromLabel: ride.fromLabel, toLabel: ride.toLabel, fromLat:ride.fromLat, fromLng:ride.fromLng, toLat:ride.toLat, toLng:ride.toLng, driver: d ? { name: d.name, carModel: d.carModel, plate: d.plate, lat:d.lat, lng:d.lng, heading:d.heading, posUpdatedAt:d.posUpdatedAt } : null });
    }
    const mReceipt = pathname.match(/^\/api\/rides\/(\d+)\/receipt$/);
    if (method === 'GET' && mReceipt) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mReceipt[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      const cat = db.prepare('SELECT * FROM categories WHERE id=?').get(ride.categoryId);
      const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
      return sendJson(res, 200, { ride, category: cat, baseCents: s.baseCents, perKmCents: s.perKmCents, discountCents: ride.discountCents || 0, commissionCents: ride.commissionCents || 0, totalDebitedCents: (ride.fareCents || 0) + (ride.commissionCents || 0) });
    }
    // AO VIVO: posição do carro + ETA + rota restante (poll leve a cada 2-3s).
    const mLive = pathname.match(/^\/api\/rides\/(\d+)\/live$/);
    if (method === 'GET' && mLive) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mLive[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      const driverRow = ride.driverId ? db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId) : null;
      const stops = (()=>{ try { return JSON.parse(ride.stopsJson||'[]'); } catch { return []; } })();
      let target = null, eta = null, state = ride.status;
      if (driverRow && ['accepted','arrived'].includes(ride.status)) { target = { lat:ride.fromLat, lng:ride.fromLng, label:ride.fromLabel, kind:'pickup' }; eta = await etaTo(driverRow, target.lat, target.lng); }
      else if (driverRow && ride.status === 'in_progress') {
        const nextStop = stops[0];
        // ETA/progresso sempre até o destino final (a parada aparece em ride.stops).
        target = { lat:ride.toLat, lng:ride.toLng, label:ride.toLabel, kind:'destination', nextStop: nextStop || null };
        eta = await etaTo(driverRow, target.lat, target.lng);
      }
      if (ride.status === 'accepted' && eta && eta.distanceM <= 300) state = 'arriving';
      else if (ride.status === 'accepted') state = 'enroute';
      else if (ride.status === 'arrived') state = 'arrived';
      else if (ride.status === 'in_progress') state = 'in_progress';
      else if (['requesting','offers'].includes(ride.status)) state = 'searching';
      const totalKm = ride.distanceKm || 0;
      const progressPct = ride.status === 'in_progress' && eta && totalKm > 0 ? Math.max(0, Math.min(100, Math.round((1 - eta.distanceKm/totalKm)*100))) : (ride.status==='completed'?100:0);
      const arrivalAt = eta ? new Date(Date.now() + eta.etaMinFloat*60000).toISOString() : null;
      const rating = driverRow ? driverRating(driverRow.id) : null;
      // Rota da viagem (embarque -> destino), cacheada: o motorista vê a linha
      // tracejada até o embarque E a rota da viagem; o passageiro, a restante.
      let tripGeometry = null;
      if (['accepted','arrived','in_progress'].includes(ride.status)) {
        const tk = ride.id + ':' + ride.fromLat + ',' + ride.fromLng + '>' + ride.toLat + ',' + ride.toLng;
        if (!tripGeoCache.has(tk)) {
          const tr = await streetRoute(ride.fromLat, ride.fromLng, ride.toLat, ride.toLng);
          tripGeoCache.set(tk, tr.geometry);
          if (tripGeoCache.size > 200) tripGeoCache.clear();
        }
        tripGeometry = tripGeoCache.get(tk);
      }
      return sendJson(res, 200, {
        ride: { id:ride.id, status:ride.status, state, fareCents:ride.fareCents, distanceKm:ride.distanceKm, durationMin:ride.durationMin,
          fromLabel:ride.fromLabel, toLabel:ride.toLabel, fromLat:ride.fromLat, fromLng:ride.fromLng, toLat:ride.toLat, toLng:ride.toLng,
          boardingCode:ride.boardingCode, payment:ride.payment, stops, surgeMultiplier:ride.surgeMultiplier||100, shareCode:ride.shareCode, acceptedAt:ride.acceptedAt, arrivedAt:ride.arrivedAt },
        driver: driverRow ? { id:driverRow.id, name:driverRow.name, carModel:driverRow.carModel, plate:driverRow.plate, photoUrl:driverRow.photoUrl,
          lat:driverRow.lat, lng:driverRow.lng, heading:driverRow.heading, speedKmh:driverRow.speedKmh, posUpdatedAt:driverRow.posUpdatedAt,
          online:driverRow.online, rating:rating.avg, ratingsCount:rating.count } : null,
        etaMin: eta ? eta.etaMin : null, etaMinFloat: eta ? eta.etaMinFloat : null,
        distanceKm: eta ? eta.distanceKm : null, distanceM: eta ? eta.distanceM : null,
        heading: eta ? eta.heading : (driverRow ? driverRow.heading : null),
        target, routeGeometry: eta ? eta.geometry : null, routeSource: eta ? eta.source : null,
        tripGeometry, leg: target ? target.kind : null,
        progressPct, arrivalAt, serverNow: now(), etaFactor: eta ? eta.etaFactor : etaFactorForHour().factor,
        arrivingAlert: !!(eta && eta.distanceM <= 300 && ride.status==='accepted'),
        waitingSince: ride.arrivedAt || null,
        waitingElapsedSec: ride.arrivedAt && ride.status==='arrived' ? Math.max(0,Math.round((Date.now()-new Date(ride.arrivedAt))/1000)) : null,
        safetyAlerts: db.prepare('SELECT * FROM safety_alerts WHERE rideId=? ORDER BY id DESC LIMIT 10').all(ride.id),
        shareUrl: '/acompanhar/' + ride.shareCode
      });
    }
    const mRide = pathname.match(/^\/api\/rides\/(\d+)$/);
    if (method === 'GET' && mRide) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mRide[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      expireOldOffers();
      const offers = db.prepare('SELECT o.*, d.name AS driverName, d.carModel, d.plate FROM offers o LEFT JOIN drivers d ON d.id=o.driverId WHERE o.rideId=? ORDER BY o.id').all(ride.id);
      const messages = db.prepare('SELECT * FROM messages WHERE rideId=? ORDER BY id').all(ride.id);
      return sendJson(res, 200, { ride, offers, messages });
    }
    // Contraproposta do motorista (tarifa negociada)
    const mCounter = pathname.match(/^\/api\/rides\/(\d+)\/counteroffer$/);
    if (method === 'POST' && mCounter) {
      const b = await readBody(req);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mCounter[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      if (!['requesting', 'offers'].includes(ride.status)) return sendJson(res, 409, { error: 'Corrida já foi aceita ou encerrada.' });
      const fare = toInt(b.fareCents);
      if (fare <= 0) return sendJson(res, 400, { error: 'Valor da contraproposta inválido.' });
      db.prepare("UPDATE offers SET status='rejected' WHERE rideId=? AND driverId=? AND status='pending'").run(ride.id, toInt(b.driverId));
      const o = db.prepare("INSERT INTO offers (rideId, driverId, fareCents, kind, status, createdAt) VALUES (?,?,?,?, 'pending', ?)").run(ride.id, toInt(b.driverId), fare, 'counteroffer', now());
      db.prepare("UPDATE rides SET status='offers', updatedAt=? WHERE id=?").run(now(), ride.id);
      emitEvent('passenger', ride.passengerId, 'offer', { rideId: ride.id, fareCents: fare, kind: 'counteroffer' });
      return sendJson(res, 201, { offer: db.prepare('SELECT * FROM offers WHERE id=?').get(Number(o.lastInsertRowid)) });
    }
    // Aceitar uma oferta — ATÔMICO: só um motorista consegue aceitar.
    // UPDATE condicional dentro de transação; o 2º aceite recebe 409.
    const mOfferAccept = pathname.match(/^\/api\/offers\/(\d+)\/accept$/);
    if (method === 'POST' && mOfferAccept) {
      const offerId = +mOfferAccept[1];
      const acceptBody = await readBody(req).catch(()=>({}));
      if (acceptBody && acceptBody.idempotencyKey) {
        const prev = db.prepare('SELECT * FROM offers WHERE id=?').get(offerId);
        if (prev && prev.status==='accepted') {
          const r0 = db.prepare('SELECT * FROM rides WHERE id=?').get(prev.rideId);
          if (r0 && r0.driverId===prev.driverId) return sendJson(res, 200, { ride:r0, idempotent:true });
        }
      }
      try {
        db.exec('BEGIN IMMEDIATE');
        const offer = db.prepare('SELECT * FROM offers WHERE id=?').get(offerId);
        if (!offer || offer.status !== 'pending') { db.exec('ROLLBACK'); return sendJson(res, 409, { error: 'Oferta não está mais disponível.' }); }
        const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(offer.rideId);
        if (!ride || !['requesting', 'offers'].includes(ride.status)) { db.exec('ROLLBACK'); return sendJson(res, 409, { error: 'Corrida já foi aceita ou encerrada.' }); }
        const driver = db.prepare('SELECT * FROM drivers WHERE id=?').get(offer.driverId);
        if (!driver || driver.status !== 'approved') { db.exec('ROLLBACK'); return sendJson(res, 403, { error: 'Motorista não aprovado.' }); }
        if (driver.creditCents < offer.fareCents) { db.exec('ROLLBACK'); return sendJson(res, 402, { error: `Crédito insuficiente: precisa de ${BRL(offer.fareCents)} e tem ${BRL(driver.creditCents)}. Recarregue a carteira.` }); }
        const acc = db.prepare("UPDATE offers SET status='accepted', respondedAt=? WHERE id=? AND status='pending'").run(now(), offer.id);
        if (acc.changes !== 1) { db.exec('ROLLBACK'); return sendJson(res, 409, { error: 'Outro motorista aceitou primeiro.' }); }
        const upd = db.prepare("UPDATE rides SET driverId=?, fareCents=?, status='accepted', acceptedAt=?, responseMs=? WHERE id=? AND status IN ('requesting','offers')").run(driver.id, offer.fareCents, now(), Date.now() - new Date(offer.createdAt).getTime(), ride.id);
        if (upd.changes !== 1) { db.exec('ROLLBACK'); return sendJson(res, 409, { error: 'Outro motorista aceitou primeiro.' }); }
        db.prepare("UPDATE offers SET status='rejected' WHERE rideId=? AND id<>? AND status='pending'").run(ride.id, offer.id);
        db.exec('COMMIT');
        notify('passenger', ride.passengerId, `Motorista ${driver.name} aceitou sua corrida #${ride.id} (${BRL(offer.fareCents)}).`);
        const acceptedRide = db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id);
        emitRide(acceptedRide, 'ride');
        return sendJson(res, 200, { ride: acceptedRide });
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    }
    // Recusar uma oferta: sai da tela do motorista e despacha p/ o próximo.
    const mOfferReject = pathname.match(/^\/api\/offers\/(\d+)\/reject$/);
    if (method === 'POST' && mOfferReject) {
      const offer = db.prepare('SELECT * FROM offers WHERE id=?').get(+mOfferReject[1]);
      if (!offer || offer.status !== 'pending') return sendJson(res, 409, { error: 'Oferta não está mais disponível.' });
      db.prepare("UPDATE offers SET status='rejected', respondedAt=? WHERE id=? AND status='pending'").run(now(), offer.id);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(offer.rideId);
      const next = ride && ['requesting', 'offers'].includes(ride.status) ? dispatchNearest(ride) : null;
      return sendJson(res, 200, { ok: true, dispatched: next });
    }
    // Sem resposta em 30 s: despachar p/ o próximo mais próximo
    const mDispatchNext = pathname.match(/^\/api\/rides\/(\d+)\/dispatch-next$/);
    if (method === 'POST' && mDispatchNext) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mDispatchNext[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      if (!['requesting', 'offers'].includes(ride.status)) return sendJson(res, 409, { error: 'Corrida já foi aceita ou encerrada.' });
      const next = dispatchNearest(ride);
      return sendJson(res, 200, { dispatched: next });
    }
    // Motorista chegou / embarque
    const mArrived = pathname.match(/^\/api\/rides\/(\d+)\/arrived$/);
    if (method === 'POST' && mArrived) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mArrived[1]);
      if (!ride || ride.status !== 'accepted') return sendJson(res, 409, { error: 'Corrida não está aguardando embarque.' });
      db.prepare("UPDATE rides SET status='arrived', arrivedAt=?, updatedAt=? WHERE id=?").run(now(), now(), ride.id);
      notify('passenger', ride.passengerId, 'Seu motorista chegou ao embarque!');
      const arrivedRide = db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id);
      emitRide(arrivedRide, 'ride');
      return sendJson(res, 200, { ride: arrivedRide });
    }
    // Iniciar viagem: exige o código de embarque de 4 dígitos
    const mStart = pathname.match(/^\/api\/rides\/(\d+)\/start$/);
    if (method === 'POST' && mStart) {
      const b = await readBody(req);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mStart[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      if (!['accepted', 'arrived'].includes(ride.status)) return sendJson(res, 409, { error: 'Corrida não está pronta para iniciar.' });
      if (String(b.code || '') !== ride.boardingCode) return sendJson(res, 403, { error: 'Código de embarque incorreto. Peça o código ao passageiro.' });
      db.prepare("UPDATE rides SET status='in_progress', startedAt=?, updatedAt=? WHERE id=?").run(now(), now(), ride.id);
      const startedRide = db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id);
      emitRide(startedRide, 'ride');
      return sendJson(res, 200, { ride: startedRide });
    }
    // Concluir: abate tarifa + comissão do app do crédito do motorista
    const mComplete = pathname.match(/^\/api\/rides\/(\d+)\/complete$/);
    if (method === 'POST' && mComplete) {
      const compBody = await readBody(req).catch(()=>({}));
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mComplete[1]);
      if (ride && ride.status === 'completed') {
        return sendJson(res, 200, { ride, idempotent:true, breakdown:{ fareCents:ride.fareCents, commissionCents:ride.commissionCents||0, waitingFeeCents:ride.waitingFeeCents||0, driverNetCents:ride.driverNetCents },
          driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId)) });
      }
      if (!ride || ride.status !== 'in_progress') return sendJson(res, 409, { error: 'Corrida não está em andamento.' });
      const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
      // Espera no embarque: grátis nos primeiros minutos, depois por minuto.
      let waitingFee = 0;
      if (ride.arrivedAt && ride.startedAt) {
        const waitMin = Math.max(0, (new Date(ride.startedAt) - new Date(ride.arrivedAt)) / 60000);
        waitingFee = Math.round(Math.max(0, waitMin - (s.waitingFreeMin ?? 2)) * (s.waitingCentsPerMin ?? 50));
      }
      if (waitingFee > 0) db.prepare('UPDATE rides SET fareCents=fareCents+?, waitingFeeCents=? WHERE id=?').run(waitingFee, waitingFee, ride.id);
      ride.fareCents += waitingFee;
      const commission = Math.round(ride.fareCents * (s.commissionPct || 0) / 100);
      const totalDebit = ride.fareCents + commission;
      db.prepare('UPDATE drivers SET creditCents=creditCents-? WHERE id=?').run(totalDebit, ride.driverId);
      db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'debit', ?, ?, ?)").run(ride.driverId, ride.fareCents, `Corrida #${ride.id} (${ride.payment})`, now());
      if (commission > 0) db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'commission', ?, ?, ?)").run(ride.driverId, commission, `Comissão do app corrida #${ride.id}`, now());
      if (ride.payment === 'wallet') db.prepare('UPDATE passengers SET walletCents=MAX(0, COALESCE(walletCents,0)-?) WHERE id=?').run(ride.fareCents, ride.passengerId);
      const driverNet = ride.fareCents - commission;
      const actualMin = ride.startedAt ? Math.max(0,(Date.now()-new Date(ride.startedAt))/60000) : null;
      const compLat = compBody && Number.isFinite(+compBody.lat) ? +compBody.lat : null;
      const compLng = compBody && Number.isFinite(+compBody.lng) ? +compBody.lng : null;
      db.prepare("UPDATE rides SET status='completed', commissionCents=?, driverNetCents=?, completedAt=?, updatedAt=?, actualDurationMin=?, completedLat=?, completedLng=?, shareExpiresAt=? WHERE id=?")
        .run(commission, driverNet, now(), now(), actualMin, compLat, compLng, now(), ride.id);
      if (actualMin != null && actualMin >= 1 && ride.durationMin > 0)
        db.prepare('INSERT INTO eta_samples (hour,estimatedMin,actualMin,createdAt) VALUES (?,?,?,?)').run(new Date().getHours(), ride.durationMin, actualMin, now());
      if (compLat != null && compLng != null && haversineKm(compLat,compLng,ride.toLat,ride.toLng) > 1)
        safetyAlert(ride,'early_end','Corrida encerrada longe do destino ('+haversineKm(compLat,compLng,ride.toLat,ride.toLng).toFixed(1)+' km).',compLat,compLng);
      notify('passenger', ride.passengerId, `Corrida #${ride.id} concluída. Avalie o motorista!`);
      const mission = checkMission(ride.driverId);
      const completedRide = db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id);
      emitRide(completedRide, 'ride');
      return sendJson(res, 200, { ride: completedRide, mission, breakdown: { fareCents: ride.fareCents, commissionCents: commission, waitingFeeCents: waitingFee, driverNetCents: driverNet },
        driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId)) });
    }
    const mCancel = pathname.match(/^\/api\/rides\/(\d+)\/cancel$/);
    if (method === 'POST' && mCancel) {
      const b = await readBody(req);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mCancel[1]);
      if (!ride || ['completed', 'cancelled'].includes(ride.status)) return sendJson(res, 409, { error: 'Corrida já encerrada.' });
      const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
      let cancelFee = 0;
      const byPassenger = (b.by || 'passageiro') !== 'driver';
      if (byPassenger && ride.driverId && ['accepted','arrived'].includes(ride.status) && ride.acceptedAt) {
        const mins = (Date.now() - new Date(ride.acceptedAt).getTime()) / 60000;
        if (mins > (s.cancelFreeMin ?? 2)) cancelFee = s.cancelFeeCents ?? 500;
      }
      db.prepare("UPDATE rides SET status='cancelled', cancelReason=?, cancelledBy=?, cancelFeeCents=?, updatedAt=? WHERE id=?").run(b.reason || 'sem motivo', b.by || 'passageiro', cancelFee, now(), ride.id);
      if (cancelFee > 0 && ride.driverId) {
        db.prepare('UPDATE drivers SET creditCents=creditCents+? WHERE id=?').run(cancelFee, ride.driverId);
        db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'cancel_fee', ?, ?, ?)").run(ride.driverId, cancelFee, 'Taxa de cancelamento corrida #' + ride.id, now());
      }
      if (ride.driverId) notify('driver', ride.driverId, `Corrida #${ride.id} cancelada (${b.reason || 'sem motivo'}).`);
      notify('passenger', ride.passengerId, `Corrida #${ride.id} cancelada.`);
      emitRide(db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id), 'ride');
      return sendJson(res, 200, { ok: true, cancelFeeCents: cancelFee });
    }
    // Denúncia / reclamação de uma corrida
    const mComplaint = pathname.match(/^\/api\/rides\/(\d+)\/complaint$/);
    if (method === 'POST' && mComplaint) {
      const b = await readBody(req);
      if (!b.text || !String(b.text).trim()) return sendJson(res, 400, { error: 'Descreva o problema.' });
      const r = db.prepare('INSERT INTO complaints (rideId, reporterRole, reporterId, text, createdAt) VALUES (?,?,?,?,?)').run(+mComplaint[1], b.role || 'passenger', toInt(b.reporterId), String(b.text).slice(0, 1000), now());
      return sendJson(res, 201, { complaint: db.prepare('SELECT * FROM complaints WHERE id=?').get(Number(r.lastInsertRowid)) });
    }
    // Suporte: mensagem p/ o admin
    if (method === 'POST' && pathname === '/api/support') {
      const b = await readBody(req);
      if (!b.text || !String(b.text).trim()) return sendJson(res, 400, { error: 'Mensagem vazia.' });
      const r = db.prepare('INSERT INTO support_messages (senderRole, senderId, text, createdAt) VALUES (?,?,?,?)').run(b.role || 'passenger', toInt(b.senderId), String(b.text).slice(0, 1000), now());
      return sendJson(res, 201, { message: db.prepare('SELECT * FROM support_messages WHERE id=?').get(Number(r.lastInsertRowid)) });
    }
    const mSupportGet = pathname.match(/^\/api\/support$/);
    if (method === 'GET' && mSupportGet) {
      const role = u.searchParams.get('role'), id = toInt(u.searchParams.get('id'));
      return sendJson(res, 200, db.prepare('SELECT * FROM support_messages WHERE (senderRole=? AND senderId=?) OR isAdminReply=1 ORDER BY id').all(role, id));
    }
    const mRate = pathname.match(/^\/api\/rides\/(\d+)\/rate$/);
    if (method === 'POST' && mRate) {
      const b = await readBody(req);
      const stars = Math.max(1, Math.min(5, toInt(b.stars, 5)));
      const col = b.role === 'driver' ? 'ratingPassenger' : 'ratingDriver';
      const tags = Array.isArray(b.tags) ? JSON.stringify(b.tags.slice(0, 6).map(t => String(t).slice(0, 40))) : null;
      db.prepare(`UPDATE rides SET ${col}=?, ratingTags=COALESCE(?, ratingTags), ratingComment=COALESCE(?, ratingComment) WHERE id=?`)
        .run(stars, tags, b.comment ? String(b.comment).slice(0, 500) : null, +mRate[1]);
      return sendJson(res, 200, { ok: true, stars, tags: tags ? JSON.parse(tags) : [], comment: b.comment || null });
    }
    // Chat da corrida (sem mostrar telefone)
    const mChat = pathname.match(/^\/api\/rides\/(\d+)\/messages$/);
    if (method === 'GET' && mChat) {
      return sendJson(res, 200, db.prepare('SELECT * FROM messages WHERE rideId=? ORDER BY id').all(+mChat[1]));
    }
    if (method === 'POST' && mChat) {
      const b = await readBody(req);
      if (!b.text || !String(b.text).trim()) return sendJson(res, 400, { error: 'Mensagem vazia.' });
      const r = db.prepare('INSERT INTO messages (rideId, senderRole, senderId, text, createdAt) VALUES (?,?,?,?,?)').run(+mChat[1], b.senderRole, toInt(b.senderId), String(b.text).slice(0, 500), now());
      const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(r.lastInsertRowid));
      const chatRide = db.prepare('SELECT * FROM rides WHERE id=?').get(+mChat[1]);
      if (chatRide) {
        if (b.senderRole === 'passenger' && chatRide.driverId) emitEvent('driver', chatRide.driverId, 'chat', { rideId: chatRide.id, message: msg });
        else emitEvent('passenger', chatRide.passengerId, 'chat', { rideId: chatRide.id, message: msg });
      }
      return sendJson(res, 201, { message: msg });
    }

    // ---- admin ----
    if (method === 'GET' && pathname === '/api/admin/status') {
      return sendJson(res, 200, { protected: !!process.env.ADMIN_PASSWORD });
    }
    const mApprove = pathname.match(/^\/api\/admin\/drivers\/(\d+)\/(approve|reject)$/);
    if (method === 'POST' && mApprove) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      db.prepare('UPDATE drivers SET status=? WHERE id=?').run(mApprove[2] === 'approve' ? 'approved' : 'rejected', +mApprove[1]);
      logAdmin(mApprove[2] === 'approve' ? 'aprovar-motorista' : 'rejeitar-motorista', 'motorista #' + mApprove[1]);
      return sendJson(res, 200, { driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(+mApprove[1])) });
    }
    const mVerify = pathname.match(/^\/api\/admin\/drivers\/(\d+)\/verify$/);
    if (method === 'POST' && mVerify) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      db.prepare('UPDATE drivers SET identityVerified=? WHERE id=?').run(b.verified ? 1 : 0, +mVerify[1]);
      logAdmin('verificar-identidade', 'motorista #' + mVerify[1] + ' verified=' + !!b.verified);
      return sendJson(res, 200, { driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(+mVerify[1])) });
    }
    const mFlagD = pathname.match(/^\/api\/admin\/drivers\/(\d+)\/flag$/);
    if (method === 'POST' && mFlagD) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      db.prepare('UPDATE drivers SET flagged=? WHERE id=?').run(b.flagged ? 1 : 0, +mFlagD[1]);
      logAdmin('sinalizar-motorista', 'motorista #' + mFlagD[1]);
      return sendJson(res, 200, { ok: true });
    }
    const mFlagP = pathname.match(/^\/api\/admin\/passengers\/(\d+)\/flag$/);
    if (method === 'POST' && mFlagP) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      db.prepare('UPDATE passengers SET flagged=? WHERE id=?').run(b.flagged ? 1 : 0, +mFlagP[1]);
      logAdmin('sinalizar-passageiro', 'passageiro #' + mFlagP[1]);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'GET' && pathname === '/api/admin/reports') {
      const byDay = db.prepare("SELECT date(createdAt) d, COUNT(*) rides, COALESCE(SUM(fareCents),0) revenue FROM rides WHERE status='completed' GROUP BY d ORDER BY d DESC LIMIT 14").all();
      const byPayment = db.prepare("SELECT payment, COUNT(*) rides, COALESCE(SUM(fareCents),0) revenue FROM rides WHERE status='completed' GROUP BY payment").all();
      const byCategory = db.prepare("SELECT c.name category, COUNT(*) rides, COALESCE(SUM(r.fareCents),0) revenue FROM rides r JOIN categories c ON c.id=r.categoryId WHERE r.status='completed' GROUP BY c.name").all();
      return sendJson(res, 200, { byDay, byPayment, byCategory });
    }
    if (method === 'GET' && pathname === '/api/admin/complaints') return sendJson(res, 200, db.prepare('SELECT * FROM complaints ORDER BY id DESC').all());
    const mComplaintRes = pathname.match(/^\/api\/admin\/complaints\/(\d+)\/resolve$/);
    if (method === 'POST' && mComplaintRes) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      db.prepare("UPDATE complaints SET status='resolved', resolvedAt=? WHERE id=?").run(now(), +mComplaintRes[1]);
      logAdmin('resolver-denuncia', 'denúncia #' + mComplaintRes[1]);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'GET' && pathname === '/api/admin/log') return sendJson(res, 200, db.prepare('SELECT * FROM admin_log ORDER BY id DESC LIMIT 100').all());
    if (method === 'GET' && pathname === '/api/admin/support') return sendJson(res, 200, db.prepare('SELECT * FROM support_messages ORDER BY id DESC LIMIT 100').all());
    const mSupportReply = pathname.match(/^\/api\/admin\/support\/(\d+)\/reply$/);
    if (method === 'POST' && mSupportReply) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      const orig = db.prepare('SELECT * FROM support_messages WHERE id=?').get(+mSupportReply[1]);
      if (!orig) return sendJson(res, 404, { error: 'Mensagem não encontrada.' });
      const r = db.prepare('INSERT INTO support_messages (senderRole, senderId, text, isAdminReply, createdAt) VALUES (?,?,?,1,?)').run(orig.senderRole, orig.senderId, String(b.text || '').slice(0, 1000), now());
      return sendJson(res, 201, { message: db.prepare('SELECT * FROM support_messages WHERE id=?').get(Number(r.lastInsertRowid)) });
    }
    // Cupons (admin cria/lista/desativa)
    if (method === 'GET' && pathname === '/api/admin/coupons') return sendJson(res, 200, db.prepare('SELECT * FROM coupons ORDER BY id DESC').all());
    if (method === 'POST' && pathname === '/api/admin/coupons') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      const code = String(b.code || '').trim().toUpperCase();
      if (!code) return sendJson(res, 400, { error: 'Informe o código do cupom.' });
      const r = db.prepare("INSERT INTO coupons (code, kind, value, createdAt) VALUES (?,?,?,?)").run(code, b.kind === 'fixed' ? 'fixed' : 'percent', toInt(b.value, 10), now());
      logAdmin('criar-cupom', code);
      return sendJson(res, 201, { coupon: db.prepare('SELECT * FROM coupons WHERE id=?').get(Number(r.lastInsertRowid)) });
    }
    const mCouponOff = pathname.match(/^\/api\/admin\/coupons\/(\d+)\/deactivate$/);
    if (method === 'POST' && mCouponOff) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      db.prepare('UPDATE coupons SET active=0 WHERE id=?').run(+mCouponOff[1]);
      logAdmin('desativar-cupom', 'cupom #' + mCouponOff[1]);
      return sendJson(res, 200, { ok: true });
    }
    // Reembolso/estorno: devolve tarifa + comissão ao crédito do motorista
    const mRefund = pathname.match(/^\/api\/admin\/rides\/(\d+)\/refund$/);
    if (method === 'POST' && mRefund) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mRefund[1]);
      if (!ride || ride.status !== 'completed') return sendJson(res, 409, { error: 'Só é possível estornar corrida concluída.' });
      if (ride.refunded) return sendJson(res, 409, { error: 'Corrida já estornada.' });
      const amount = (ride.fareCents || 0) + (ride.commissionCents || 0);
      db.prepare('UPDATE drivers SET creditCents=creditCents+? WHERE id=?').run(amount, ride.driverId);
      db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'refund', ?, ?, ?)").run(ride.driverId, amount, `Estorno corrida #${ride.id}`, now());
      db.prepare('UPDATE rides SET refunded=1, refundCents=? WHERE id=?').run(amount, ride.id);
      logAdmin('estorno', `corrida #${ride.id} R$ ${(amount / 100).toFixed(2)}`);
      return sendJson(res, 200, { ok: true, refundedCents: amount, driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId)) });
    }
    const mBlock = pathname.match(/^\/api\/admin\/passengers\/(\d+)\/block$/);
    if (method === 'POST' && mBlock) {
      const b = await readBody(req);
      db.prepare('UPDATE passengers SET blocked=? WHERE id=?').run(b.blocked ? 1 : 0, +mBlock[1]);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && pathname === '/api/admin/settings') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      const cur = db.prepare('SELECT * FROM settings WHERE id=1').get();
      db.prepare(`UPDATE settings SET baseCents=?, perKmCents=?, commissionPct=?, surgeEnabled=?, surgeMaxMultiplier=?, cancelFeeCents=?, cancelFreeMin=?, waitingCentsPerMin=?, waitingFreeMin=?,
          minFareCents=?, dispatchRadiusKm=?, offerTimeoutSec=?, cityName=?, serviceArea=?, ownerPixKey=?, missionEnabled=?, missionRides=?, missionBonusCents=? WHERE id=1`)
        .run(toInt(b.baseCents, cur.baseCents), toInt(b.perKmCents, cur.perKmCents), Math.max(0, Math.min(50, toInt(b.commissionPct, cur.commissionPct||0))),
          b.surgeEnabled == null ? (cur.surgeEnabled ?? 1) : (b.surgeEnabled ? 1 : 0),
          Math.max(100, Math.min(300, toInt(b.surgeMaxMultiplier, cur.surgeMaxMultiplier || 200))),
          Math.max(0, toInt(b.cancelFeeCents, cur.cancelFeeCents ?? 500)),
          Math.max(0, toInt(b.cancelFreeMin, cur.cancelFreeMin ?? 2)),
          Math.max(0, toInt(b.waitingCentsPerMin, cur.waitingCentsPerMin ?? 50)),
          Math.max(0, toInt(b.waitingFreeMin, cur.waitingFreeMin ?? 2)),
          Math.max(0, toInt(b.minFareCents, cur.minFareCents ?? 700)),
          Math.max(1, Math.min(100, Number(b.dispatchRadiusKm ?? cur.dispatchRadiusKm ?? 15) || 15)),
          Math.max(5, Math.min(180, toInt(b.offerTimeoutSec, cur.offerTimeoutSec ?? 30))),
          String(b.cityName ?? cur.cityName ?? 'Boituva').slice(0, 60),
          String(b.serviceArea ?? cur.serviceArea ?? 'Boituva/SP e região').slice(0, 120),
          b.ownerPixKey == null ? (cur.ownerPixKey ?? null) : String(b.ownerPixKey).slice(0, 120),
          b.missionEnabled == null ? (cur.missionEnabled ?? 1) : (b.missionEnabled ? 1 : 0),
          Math.max(0, toInt(b.missionRides, cur.missionRides ?? 10)),
          Math.max(0, toInt(b.missionBonusCents, cur.missionBonusCents ?? 2000)));
      db.prepare('UPDATE settings SET speedAlertKmh=?, queueEnabled=?, queueZoneName=?, queueLat=?, queueLng=?, queueRadiusKm=? WHERE id=1')
        .run(Math.max(20,Math.min(160,toInt(b.speedAlertKmh, cur.speedAlertKmh ?? 80))), b.queueEnabled==null?(cur.queueEnabled??1):(b.queueEnabled?1:0),
          String(b.queueZoneName ?? cur.queueZoneName ?? 'Centro de Boituva').slice(0,80),
          Number(b.queueLat ?? cur.queueLat ?? -23.2833), Number(b.queueLng ?? cur.queueLng ?? -47.6722),
          Math.max(0.2,Math.min(20,Number(b.queueRadiusKm ?? cur.queueRadiusKm ?? 1.5)||1.5)));
      if (b.adminPasswordNew) db.prepare('UPDATE settings SET adminPasswordHash=? WHERE id=1').run(hashPassword(b.adminPasswordNew));
      logAdmin('salvar-config', 'tarifa/comissão atualizadas');
      return sendJson(res, 200, { settings: publicSettings(db.prepare('SELECT * FROM settings WHERE id=1').get()) });
    }
    if (method === 'POST' && pathname === '/api/admin/categories') {
      const b = await readBody(req);
      if (b.id) db.prepare('UPDATE categories SET name=?, multiplier=?, active=? WHERE id=?').run(b.name, toInt(b.multiplier, 100), b.active ? 1 : 0, toInt(b.id));
      else db.prepare('INSERT INTO categories (name, multiplier, description, active) VALUES (?,?,?,1)').run(b.name, toInt(b.multiplier, 100), b.description || '');
      return sendJson(res, 200, { categories: db.prepare('SELECT * FROM categories ORDER BY id').all() });
    }
    // Importar motoristas/passageiros por CSV (cabeçalho opcional)
    if (method === 'POST' && pathname === '/api/admin/import') {
      const b = await readBody(req);
      const lines = String(b.csv || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      let imported = 0; const errors = [];
      for (const line of lines) {
        const c = line.split(',').map(s => s.trim());
        if (/^nome/i.test(c[0])) continue; // cabeçalho
        try {
          if (b.kind === 'drivers') {
            // nome,telefone,cpf,cnh,carro,placa,email,senha
            if (c.length < 6) throw new Error('linha incompleta');
            db.prepare("INSERT INTO drivers (name, phone, cpf, cnh, carModel, plate, email, passwordHash, status, createdAt) VALUES (?,?,?,?,?,?,?,?, 'pending', ?)")
              .run(c[0], c[1], c[2], c[3] || '', c[4], c[5], c[6] || null, hashPassword(c[7] || 'trocar123'), now());
          } else {
            // nome,cpf,telefone
            if (c.length < 3) throw new Error('linha incompleta');
            db.prepare('INSERT INTO passengers (name, cpf, phone, createdAt) VALUES (?,?,?,?)').run(c[0], c[1], c[2], now());
          }
          imported++;
        } catch (e) { errors.push(line + ' → ' + e.message); }
      }
      return sendJson(res, 200, { imported, errors });
    }

    // ---- v5: carteira/recents/contatos do passageiro ----
    const mWallet = pathname.match(/^\/api\/passengers\/(\d+)\/wallet$/);
    if (method === 'GET' && mWallet) {
      const pax = db.prepare('SELECT * FROM passengers WHERE id=?').get(+mWallet[1]);
      if (!pax) return sendJson(res, 404, { error: 'Passageiro não encontrado.' });
      const coupons = db.prepare("SELECT * FROM coupons WHERE ownerType='passenger' AND ownerId=? ORDER BY id DESC").all(pax.id);
      const payments = db.prepare("SELECT id, fareCents, payment, status, completedAt, createdAt, fromLabel, toLabel, discountCents FROM rides WHERE passengerId=? AND status='completed' ORDER BY id DESC LIMIT 30").all(pax.id);
      let trusted = []; try { trusted = JSON.parse(pax.trustedContactsJson || '[]'); } catch {}
      return sendJson(res, 200, { walletCents: pax.walletCents || 0, coupons, payments, referralCode: pax.referralCode, trustedContacts: trusted });
    }
    const mWalletRec = pathname.match(/^\/api\/passengers\/(\d+)\/wallet\/recharge$/);
    if (method === 'POST' && mWalletRec) {
      const b = await readBody(req); const amount = toInt(b.amountCents);
      if (amount <= 0) return sendJson(res, 400, { error: 'Valor inválido.' });
      db.prepare('UPDATE passengers SET walletCents=COALESCE(walletCents,0)+? WHERE id=?').run(amount, +mWalletRec[1]);
      const pax = db.prepare('SELECT * FROM passengers WHERE id=?').get(+mWalletRec[1]);
      return sendJson(res, 200, { ok:true, walletCents: pax ? (pax.walletCents||0) : amount, note:'Recarga registrada. Pague o Pix na chave do dono e o admin confirma.' });
    }
    const mRecents = pathname.match(/^\/api\/passengers\/(\d+)\/recents$/);
    if (method === 'GET' && mRecents) {
      const rows = db.prepare("SELECT toLabel label, toLat lat, toLng lng, MAX(createdAt) lastAt, COUNT(*) times FROM rides WHERE passengerId=? AND toLabel<>'' GROUP BY toLabel ORDER BY times DESC, lastAt DESC LIMIT 8").all(+mRecents[1]);
      return sendJson(res, 200, { recents: rows });
    }
    const mTrusted = pathname.match(/^\/api\/passengers\/(\d+)\/trusted-contacts$/);
    if (method === 'POST' && mTrusted) {
      const b = await readBody(req);
      const contacts = (Array.isArray(b.contacts) ? b.contacts : []).slice(0,5).map(c=>({ name:String(c.name||'').slice(0,60), phone:String(c.phone||'').slice(0,20) })).filter(c=>c.name||c.phone);
      db.prepare('UPDATE passengers SET trustedContactsJson=? WHERE id=?').run(JSON.stringify(contacts), +mTrusted[1]);
      return sendJson(res, 200, { ok:true, trustedContacts: contacts });
    }
    const mSplit = pathname.match(/^\/api\/rides\/(\d+)\/split$/);
    if (method === 'POST' && mSplit) {
      const b = await readBody(req);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mSplit[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      const people = Math.max(1, Math.min(6, toInt(b.people, 2)));
      const split = { people, perPersonCents: Math.ceil(ride.fareCents/people), names: (Array.isArray(b.names)?b.names:[]).slice(0,6).map(n=>String(n).slice(0,60)) };
      db.prepare('UPDATE rides SET splitJson=? WHERE id=?').run(JSON.stringify(split), ride.id);
      return sendJson(res, 200, { ok:true, split });
    }
    const mLost = pathname.match(/^\/api\/rides\/(\d+)\/lost-item$/);
    if (method === 'POST' && mLost) {
      const b = await readBody(req);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mLost[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      const text = String(b.text || b.item || '').slice(0,500);
      if (!text.trim()) return sendJson(res, 400, { error: 'Descreva o item esquecido.' });
      db.prepare('UPDATE rides SET lostItem=? WHERE id=?').run(text, ride.id);
      db.prepare('INSERT INTO complaints (rideId, reporterRole, reporterId, text, createdAt) VALUES (?,?,?,?,?)').run(ride.id, 'passenger', ride.passengerId, 'Item esquecido: ' + text, now());
      if (ride.driverId) notify('driver', ride.driverId, `Item esquecido na corrida #${ride.id}: ${text}`);
      return sendJson(res, 201, { ok:true, lostItem:text });
    }
    // ---- v5: motorista saque/config/destino/missões ----
    const mWithdraw = pathname.match(/^\/api\/drivers\/(\d+)\/withdraw$/);
    if (method === 'POST' && mWithdraw) {
      const b = await readBody(req); const amount = toInt(b.amountCents);
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mWithdraw[1]);
      if (!drv) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      if (amount <= 0) return sendJson(res, 400, { error: 'Valor inválido.' });
      if (amount > drv.creditCents) return sendJson(res, 402, { error: 'Saque maior que o crédito disponível.' });
      db.prepare('UPDATE drivers SET creditCents=creditCents-? WHERE id=?').run(amount, drv.id);
      const r = db.prepare('INSERT INTO withdrawals (driverId, amountCents, pixKey, createdAt) VALUES (?,?,?,?)').run(drv.id, amount, String(b.pixKey||'').slice(0,120), now());
      db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'withdraw', ?, 'Saque solicitado', ?)").run(drv.id, amount, now());
      logAdmin('saque-solicitado', `motorista #${drv.id} ${BRL(amount)}`);
      return sendJson(res, 201, { withdrawal: db.prepare('SELECT * FROM withdrawals WHERE id=?').get(Number(r.lastInsertRowid)), driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(drv.id)) });
    }
    const mDrvSettings = pathname.match(/^\/api\/drivers\/(\d+)\/settings$/);
    if (method === 'POST' && mDrvSettings) {
      const b = await readBody(req); const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mDrvSettings[1]);
      if (!drv) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      db.prepare(`UPDATE drivers SET soundOn=?, vibrationOn=?, navApp=?, acceptedCategories=?, docExpiry=?, goalCents=?, carModel=COALESCE(?,carModel), plate=COALESCE(?,plate), vehicleType=COALESCE(?,vehicleType) WHERE id=?`)
        .run(b.soundOn==null?drv.soundOn:(b.soundOn?1:0), b.vibrationOn==null?drv.vibrationOn:(b.vibrationOn?1:0),
          String(b.navApp||drv.navApp||'google').slice(0,20),
          Array.isArray(b.acceptedCategories)?JSON.stringify(b.acceptedCategories.map(Number).filter(Boolean)):(drv.acceptedCategories??null),
          b.docExpiry===undefined?drv.docExpiry:(b.docExpiry||null),
          b.goalCents==null?(drv.goalCents??20000):Math.max(0,toInt(b.goalCents,20000)),
          b.carModel?String(b.carModel).slice(0,60):null, b.plate?String(b.plate).slice(0,10):null,
          b.vehicleType?(b.vehicleType==='moto'?'moto':'carro'):null, drv.id);
      const updated = db.prepare('SELECT * FROM drivers WHERE id=?').get(drv.id);
      const docDays = updated.docExpiry ? Math.ceil((new Date(updated.docExpiry)-Date.now())/86400000) : null;
      return sendJson(res, 200, { driver: publicDriver(updated), docExpiryDays: docDays, docWarning: docDays!=null && docDays<=30 });
    }
    const mDestMode = pathname.match(/^\/api\/drivers\/(\d+)\/destination-mode$/);
    if (method === 'POST' && mDestMode) {
      const b = await readBody(req); const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mDestMode[1]);
      if (!drv) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      if (b.clear) { db.prepare('UPDATE drivers SET destLat=NULL,destLng=NULL,destLabel=NULL WHERE id=?').run(drv.id); return sendJson(res, 200, { ok:true, cleared:true }); }
      const today = new Date().toISOString().slice(0,10);
      const uses = drv.destUsesDate===today ? (drv.destUsesCount||0) : 0;
      if (uses >= 2) return sendJson(res, 409, { error: 'Limite de 2 usos do modo destino por dia atingido.' });
      if (!Number.isFinite(+b.lat)||!Number.isFinite(+b.lng)) return sendJson(res, 400, { error: 'Destino inválido.' });
      db.prepare('UPDATE drivers SET destLat=?,destLng=?,destLabel=?,destUsesDate=?,destUsesCount=? WHERE id=?').run(+b.lat,+b.lng,String(b.label||'Destino').slice(0,120),today,uses+1,drv.id);
      return sendJson(res, 200, { ok:true, usesToday:uses+1, remainingToday:2-(uses+1), destLabel:b.label||'Destino' });
    }
    const mMissions = pathname.match(/^\/api\/drivers\/(\d+)\/missions$/);
    if (method === 'GET' && mMissions) return sendJson(res, 200, { missions: missionProgress(+mMissions[1]) });
    // ---- v5: admin export/manual/broadcast ----
    if (method === 'GET' && pathname === '/api/admin/export') {
      const kind = u.searchParams.get('kind') || 'rides';
      const esc = v => '"' + String(v ?? '').replace(/"/g,'""') + '"';
      let rows=[], cols=[];
      if (kind==='drivers') { cols=['id','name','phone','email','carModel','plate','vehicleType','status','online','creditCents','createdAt']; rows=db.prepare('SELECT '+cols.join(',')+' FROM drivers ORDER BY id').all(); }
      else if (kind==='finance') { cols=['id','driverId','kind','amountCents','label','createdAt']; rows=db.prepare('SELECT '+cols.join(',')+' FROM transactions ORDER BY id').all(); }
      else { cols=['id','passengerId','driverId','categoryId','fromLabel','toLabel','distanceKm','durationMin','fareCents','commissionCents','driverNetCents','payment','status','createdAt','completedAt']; rows=db.prepare('SELECT '+cols.join(',')+' FROM rides ORDER BY id').all(); }
      const csv = [cols.join(','), ...rows.map(r=>cols.map(c=>esc(r[c])).join(','))].join('\n');
      res.writeHead(200, { 'Content-Type':'text/csv; charset=utf-8', 'Content-Disposition':'attachment; filename="via-'+kind+'.csv"', 'Cache-Control':'no-cache' });
      return res.end(csv);
    }
    const mManual = pathname.match(/^\/api\/admin\/rides\/(\d+)\/dispatch-manual$/);
    if (method === 'POST' && mManual) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mManual[1]);
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(toInt(b.driverId));
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      if (!drv) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      if (!['requesting','offers'].includes(ride.status)) return sendJson(res, 409, { error: 'Corrida já foi aceita ou encerrada.' });
      db.prepare("UPDATE offers SET status='expired' WHERE rideId=? AND driverId=? AND status='pending'").run(ride.id, drv.id);
      const o = db.prepare("INSERT INTO offers (rideId, driverId, fareCents, kind, status, createdAt) VALUES (?,?,?,?, 'pending', ?)").run(ride.id, drv.id, ride.fareCents, 'manual', now());
      logAdmin('despacho-manual', `corrida #${ride.id} -> motorista #${drv.id}`);
      notify('driver', drv.id, `Corrida #${ride.id} atribuída pelo admin: ${BRL(ride.fareCents)}`);
      emitEvent('driver', drv.id, 'offer', { rideId: ride.id, offerId: Number(o.lastInsertRowid), fareCents: ride.fareCents, manual:true });
      return sendJson(res, 201, { dispatched:{ id:Number(o.lastInsertRowid), driverId:drv.id, driverName:drv.name, fareCents:ride.fareCents, manual:true } });
    }
    if (method === 'POST' && pathname === '/api/admin/broadcast') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      const audience = ['drivers','passengers','all'].includes(b.audience) ? b.audience : 'all';
      const text = String(b.text||'').slice(0,500);
      if (!text.trim()) return sendJson(res, 400, { error: 'Mensagem vazia.' });
      let sent=0;
      if (audience!=='passengers') for (const d of db.prepare('SELECT id FROM drivers').all()) { notify('driver', d.id, '📣 ' + text); sent++; }
      if (audience!=='drivers') for (const pax of db.prepare('SELECT id FROM passengers WHERE deleted=0').all()) { notify('passenger', pax.id, '📣 ' + text); sent++; }
      db.prepare('INSERT INTO broadcasts (audience, text, createdAt) VALUES (?,?,?)').run(audience, text, now());
      logAdmin('broadcast', audience + ': ' + text.slice(0,80));
      emitEvent('admin', null, 'broadcast', { audience, text, sent });
      return sendJson(res, 201, { ok:true, audience, sent });
    }

    // ---- v8: gorjeta / segurança / áudio / fila / heartbeat / operação ----
    const mTip = pathname.match(/^\/api\/rides\/(\d+)\/tip$/);
    if (method === 'POST' && mTip) {
      const b = await readBody(req);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mTip[1]);
      if (!ride || ride.status !== 'completed' || !ride.driverId) return sendJson(res, 409, { error: 'Gorjeta só após concluir a corrida.' });
      const amount = toInt(b.amountCents);
      if (amount <= 0) return sendJson(res, 400, { error: 'Valor da gorjeta inválido.' });
      if ((b.method || ride.payment) === 'wallet') {
        const pax = db.prepare('SELECT * FROM passengers WHERE id=?').get(ride.passengerId);
        if ((pax.walletCents||0) < amount) return sendJson(res, 402, { error: 'Saldo Via insuficiente para a gorjeta.' });
        db.prepare('UPDATE passengers SET walletCents=walletCents-? WHERE id=?').run(amount, ride.passengerId);
      }
      db.prepare('UPDATE rides SET tipCents=COALESCE(tipCents,0)+? WHERE id=?').run(amount, ride.id);
      db.prepare('UPDATE drivers SET creditCents=creditCents+? WHERE id=?').run(amount, ride.driverId);
      db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'tip', ?, ?, ?)").run(ride.driverId, amount, 'Gorjeta corrida #' + ride.id, now());
      notify('driver', ride.driverId, `Você recebeu gorjeta de ${BRL(amount)} na corrida #${ride.id}.`);
      return sendJson(res, 200, { ok:true, tipCents: db.prepare('SELECT tipCents FROM rides WHERE id=?').get(ride.id).tipCents, driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId)) });
    }
    const mSafety = pathname.match(/^\/api\/rides\/(\d+)\/safety$/);
    if (method === 'GET' && mSafety) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mSafety[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      const d = ride.driverId ? db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId) : null;
      const pax = db.prepare('SELECT * FROM passengers WHERE id=?').get(ride.passengerId);
      let trusted=[]; try{trusted=JSON.parse(pax.trustedContactsJson||'[]');}catch{}
      return sendJson(res, 200, { rideId:ride.id, status:ride.status, boardingCode:ride.boardingCode,
        shareUrl:'/acompanhar/'+ride.shareCode, emergency:[{label:'Polícia',number:'190'},{label:'SAMU',number:'192'}],
        driver: d?{name:d.name,carModel:d.carModel,plate:d.plate,lat:d.lat,lng:d.lng}:null,
        passenger:{name:pax.name}, fromLabel:ride.fromLabel, toLabel:ride.toLabel, trustedContacts:trusted,
        alerts: db.prepare('SELECT * FROM safety_alerts WHERE rideId=? ORDER BY id DESC LIMIT 20').all(ride.id) });
    }
    const mAudio = pathname.match(/^\/api\/rides\/(\d+)\/audio-record$/);
    if (method === 'POST' && mAudio) {
      const b = await readBody(req);
      const r = db.prepare('INSERT INTO audio_records (rideId,role,userId,durationSec,sizeBytes,storedLocally,note,createdAt) VALUES (?,?,?,?,?,1,?,?)')
        .run(+mAudio[1], b.role||'passenger', toInt(b.userId), Number(b.durationSec||0), toInt(b.sizeBytes),
          'Áudio gravado e guardado no aparelho (MediaRecorder). Metadado registrado; envio ao suporte requer storage — não fingimos upload.', now());
      return sendJson(res, 201, { ok:true, id:Number(r.lastInsertRowid), storedLocally:true });
    }
    const mHeartbeat = pathname.match(/^\/api\/drivers\/(\d+)\/heartbeat$/);
    if (method === 'POST' && mHeartbeat) {
      const b = await readBody(req).catch(()=>({}));
      const at = b.at && !isNaN(new Date(b.at)) ? new Date(b.at).toISOString() : now();
      db.prepare('UPDATE drivers SET lastHeartbeatAt=? WHERE id=?').run(at, +mHeartbeat[1]);
      const swept = sweepStaleDrivers(toInt(b.staleSec,30) || 30);
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mHeartbeat[1]);
      return sendJson(res, 200, { ok:true, online: drv ? !!drv.online : false, lastHeartbeatAt: drv ? drv.lastHeartbeatAt : at, swept });
    }
    const mQueue = pathname.match(/^\/api\/drivers\/(\d+)\/queue$/);
    if (method === 'GET' && mQueue) return sendJson(res, 200, queueInfo(+mQueue[1]));
    if (method === 'POST' && mQueue) {
      const b = await readBody(req);
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mQueue[1]);
      if (!drv) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      const st = db.prepare('SELECT * FROM settings WHERE id=1').get();
      if (b.leave) { db.prepare('UPDATE drivers SET queueJoinedAt=NULL, queueZone=NULL WHERE id=?').run(drv.id); return sendJson(res, 200, queueInfo(drv.id)); }
      if (!st.queueEnabled) return sendJson(res, 409, { error: 'Fila desativada pelo admin.' });
      const lat = b.lat!=null?+b.lat:drv.lat, lng = b.lng!=null?+b.lng:drv.lng;
      if (lat==null||lng==null||haversineKm(lat,lng,st.queueLat,st.queueLng)>st.queueRadiusKm)
        return sendJson(res, 409, { error: `Você precisa estar na zona da fila (${st.queueZoneName}, raio ${st.queueRadiusKm} km).` });
      if (!drv.queueJoinedAt) db.prepare('UPDATE drivers SET queueJoinedAt=?, queueZone=? WHERE id=?').run(now(), st.queueZoneName, drv.id);
      return sendJson(res, 200, queueInfo(drv.id));
    }
    if (method === 'POST' && pathname === '/api/matching/run-batch') {
      const b = await readBody(req).catch(()=>({}));
      return sendJson(res, 200, { assigned: runMatchingBatch(b.rideIds) });
    }
    if (method === 'GET' && pathname === '/api/admin/operations') {
      const byState = db.prepare("SELECT status, COUNT(*) c FROM rides GROUP BY status").all();
      const match = db.prepare("SELECT AVG((julianday(o.createdAt)-julianday(r.createdAt))*86400) avgSec, COUNT(*) n FROM offers o JOIN rides r ON r.id=o.rideId WHERE o.kind IN ('dispatch','batch')").get();
      const offersTot = db.prepare('SELECT COUNT(*) c FROM offers').get().c;
      const offersAcc = db.prepare("SELECT COUNT(*) c FROM offers WHERE status='accepted'").get().c;
      const canc = db.prepare("SELECT COUNT(*) c FROM rides WHERE status='cancelled'").get().c;
      const fin = db.prepare("SELECT COUNT(*) c FROM rides WHERE status IN ('completed','cancelled')").get().c;
      const etaErr = db.prepare("SELECT AVG(ABS(actualMin-estimatedMin)) errMin, COUNT(*) n FROM eta_samples").get();
      return sendJson(res, 200, {
        ridesByState: Object.fromEntries(byState.map(x=>[x.status,x.c])),
        avgMatchSec: match.avgSec!=null?+Number(match.avgSec).toFixed(1):null, matches: match.n,
        acceptanceRate: offersTot?Math.round(offersAcc/offersTot*100):100,
        cancellationRate: fin?Math.round(canc/fin*100):0,
        surgeZones: surgeZones(), etaFactor: etaFactorForHour(),
        etaErrorMin: etaErr.errMin!=null?+Number(etaErr.errMin).toFixed(2):null, etaSamples: etaErr.n,
        safetyAlerts: db.prepare('SELECT * FROM safety_alerts ORDER BY id DESC LIMIT 50').all(),
        matchLog: db.prepare('SELECT * FROM match_log ORDER BY id DESC LIMIT 50').all(),
        queue: queueInfo(0),
        driversOnline: db.prepare("SELECT COUNT(*) c FROM drivers WHERE online=1").get().c,
      });
    }
    if (method === 'POST' && pathname === '/api/admin/eta/sample') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      const hour = Math.max(0,Math.min(23,toInt(b.hour,new Date().getHours())));
      if (!(+b.estimatedMin>0)||!(+b.actualMin>0)) return sendJson(res, 400, { error: 'Informe estimatedMin e actualMin.' });
      db.prepare('INSERT INTO eta_samples (hour,estimatedMin,actualMin,createdAt) VALUES (?,?,?,?)').run(hour,+b.estimatedMin,+b.actualMin,now());
      return sendJson(res, 201, { ok:true, etaFactor: etaFactorForHour(hour) });
    }
    if (method === 'GET') return serveStatic(req, res, pathname);
    res.writeHead(404); res.end('não encontrado');
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, HOST, () => console.log(`Via (novo) no ar em http://localhost:${PORT} — banco ${DB_PATH}`));
