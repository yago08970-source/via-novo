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
db.exec(`
CREATE TABLE IF NOT EXISTS favorites (id INTEGER PRIMARY KEY AUTOINCREMENT, passengerId INTEGER NOT NULL, label TEXT NOT NULL, address TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS coupons (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, kind TEXT NOT NULL DEFAULT 'percent', value INTEGER NOT NULL DEFAULT 0, ownerType TEXT, ownerId INTEGER, active INTEGER NOT NULL DEFAULT 1, used INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS complaints (id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER, reporterRole TEXT NOT NULL, reporterId INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', createdAt TEXT NOT NULL, resolvedAt TEXT);
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, userId INTEGER NOT NULL, text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS support_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, senderRole TEXT NOT NULL, senderId INTEGER NOT NULL, text TEXT NOT NULL, isAdminReply INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, details TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS driver_online_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, startedAt TEXT NOT NULL, endedAt TEXT);
CREATE TABLE IF NOT EXISTS password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, userId INTEGER NOT NULL, token TEXT NOT NULL, expires TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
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
function notify(role, userId, text) { try { db.prepare('INSERT INTO notifications (role, userId, text, createdAt) VALUES (?,?,?,?)').run(role, userId, text, now()); } catch {} }
// Admin protegido por senha só se ADMIN_PASSWORD estiver definido (env). Sem ele, painel aberto como hoje.
function requireAdmin(b) {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return true;
  return b && (b.adminPassword === pw || b.admin_password === pw);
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
    const km = haversineKm(fromLat, fromLng, toLat, toLng) * 1.3;
    return { source: 'estimativa', distanceKm: km, durationMin: Math.max(1, Math.round(km / 28 * 60)), geometry: null };
  }
}
function fareFor(distanceKm, categoryId) {
  const s = db.prepare('SELECT baseCents, perKmCents FROM settings WHERE id=1').get();
  const cat = db.prepare('SELECT multiplier FROM categories WHERE id=?').get(categoryId) || { multiplier: 100 };
  return Math.round((s.baseCents + s.perKmCents * distanceKm) * cat.multiplier / 100);
}
// Rota com paradas (origem -> parada(s) -> destino) via OSRM.
async function streetRouteMulti(points) {
  if (!points || points.length < 2) return { source:'estimativa', distanceKm:0, durationMin:1, geometry:null };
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
    return { source:'estimativa', distanceKm:km, durationMin:Math.max(1,Math.round(km/28*60)), geometry:null };
  }
}
function bearingDeg(aLat,aLng,bLat,bLng){
  const dLng=(bLng-aLng)*Math.PI/180, la1=aLat*Math.PI/180, la2=bLat*Math.PI/180;
  const y=Math.sin(dLng)*Math.cos(la2), x=Math.cos(la1)*Math.sin(la2)-Math.sin(la1)*Math.cos(la2)*Math.cos(dLng);
  return (Math.atan2(y,x)*180/Math.PI+360)%360;
}
// Preço dinâmico: sobe quando há mais pedidos aguardando do que motoristas online.
function surgeInfo() {
  const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
  const demand = db.prepare("SELECT COUNT(*) c FROM rides WHERE status IN ('requesting','offers')").get().c;
  const supply = db.prepare("SELECT COUNT(*) c FROM drivers WHERE status='approved' AND online=1").get().c;
  let multiplier = 100;
  if (s.surgeEnabled && demand > supply) {
    const excess = demand - supply;
    multiplier = Math.min(s.surgeMaxMultiplier || 200, 100 + excess * 25 + (supply === 0 ? 25 : 0));
  }
  return { multiplier, demand, supply, active: multiplier > 100 };
}
// ETA ao vivo com cache curto (não martela o OSRM a cada poll de 2-3s).
const etaCache = new Map();
async function etaTo(driver, targetLat, targetLng) {
  if (!driver || driver.lat == null || driver.lng == null) return null;
  const straightKm = haversineKm(driver.lat, driver.lng, targetLat, targetLng);
  const key = driver.id + ':' + Math.round(driver.lat*2000) + ':' + Math.round(driver.lng*2000) + ':' + targetLat.toFixed(4) + ':' + targetLng.toFixed(4);
  const hit = etaCache.get(key);
  if (hit && Date.now() - hit.at < 10000) return hit.value;
  let route;
  if (straightKm < 0.05) route = { source:'perto', distanceKm: straightKm, durationMin: 0, geometry:null };
  else route = await streetRoute(driver.lat, driver.lng, targetLat, targetLng);
  const etaMinFloat = route.source === 'perto' ? 0 : Math.max(0, route.distanceKm / 28 * 60 * 0 + (route.durationMin || route.distanceKm / 28 * 60));
  const value = { distanceKm:+route.distanceKm.toFixed(3), distanceM:Math.round(route.distanceKm*1000),
    etaMin: Math.max(route.distanceKm < 0.05 ? 0 : 1, Math.round(etaMinFloat)), etaMinFloat:+etaMinFloat.toFixed(1),
    geometry: route.geometry, source: route.source,
    heading: driver.heading != null ? driver.heading : Math.round(bearingDeg(driver.lat, driver.lng, targetLat, targetLng)) };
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
  const cutoff = new Date(Date.now() - 30000).toISOString();
  db.prepare("UPDATE offers SET status='expired' WHERE status='pending' AND createdAt < ?").run(cutoff);
}
// Despacho automático: cria oferta p/ motorista online aprovado mais próximo
// que ainda não recebeu oferta nesta corrida. Moto só despacha p/ moto;
// carro/SUV/Conforto só p/ carro. Retorna a oferta ou null.
function dispatchNearest(ride) {
  expireOldOffers();
  const cat = db.prepare('SELECT name FROM categories WHERE id=?').get(ride.categoryId);
  const wantMoto = cat && cat.name === 'Moto';
  const drivers = db.prepare("SELECT * FROM drivers WHERE status='approved' AND online=1 AND lat IS NOT NULL AND lng IS NOT NULL AND vehicleType=?").all(wantMoto ? 'moto' : 'carro');
  if (!drivers.length) return null;
  const already = new Set(db.prepare('SELECT driverId FROM offers WHERE rideId=?').all(ride.id).map(o => o.driverId));
  const ranked = drivers.filter(d => !already.has(d.id))
    .map(d => ({ d, km: haversineKm(ride.fromLat, ride.fromLng, d.lat, d.lng) }))
    .sort((a, b) => a.km - b.km);
  if (!ranked.length) return null;
  const best = ranked[0];
  const o = db.prepare("INSERT INTO offers (rideId, driverId, fareCents, kind, status, createdAt) VALUES (?,?,?,?, 'pending', ?)")
    .run(ride.id, best.d.id, ride.fareCents, 'dispatch', now());
  return { id: Number(o.lastInsertRowid), driverId: best.d.id, driverName: best.d.name, distanceKm: +best.km.toFixed(2), fareCents: ride.fareCents };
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

    if (method === 'GET' && (pathname === '/icon-192.png' || pathname === '/icon-512.png')) {
      const png = viaIconPng(pathname.includes('512') ? 512 : 192);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      return res.end(png);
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
      db.prepare('UPDATE drivers SET online=?, lat=COALESCE(?, lat), lng=COALESCE(?, lng), heading=COALESCE(?, heading), speedKmh=COALESCE(?, speedKmh), posUpdatedAt=?, onlineSince=? WHERE id=?')
        .run(b.online ? 1 : 0, b.lat ?? null, b.lng ?? null, b.heading ?? null, b.speedKmh ?? null, now(), b.online ? (wasOnline && d.onlineSince ? d.onlineSince : now()) : null, d.id);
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
      db.prepare('UPDATE drivers SET lat=?, lng=?, heading=?, speedKmh=?, posUpdatedAt=? WHERE id=?')
        .run(lat, lng, heading ?? null, b.speedKmh != null ? +b.speedKmh : d.speedKmh, now(), d.id);
      const active = db.prepare("SELECT * FROM rides WHERE driverId=? AND status IN ('accepted','arrived','in_progress') ORDER BY id DESC").get(d.id);
      return sendJson(res, 200, { ok:true, driverId:d.id, lat, lng, heading: heading ?? null, speedKmh: b.speedKmh ?? d.speedKmh, posUpdatedAt: now(), activeRideId: active ? active.id : null });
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
      return sendJson(res, 200, { points:[...live, ...pts], surge: surgeInfo() });
    }
    // Cotação com preço dinâmico (mostra surge ANTES de confirmar).
    if (method === 'POST' && pathname === '/api/quote') {
      const b = await readBody(req);
      const stops = Array.isArray(b.stops) ? b.stops.slice(0,2).filter(x=>Number.isFinite(+x.lat)&&Number.isFinite(+x.lng)).map(x=>({lat:+x.lat,lng:+x.lng,label:x.label||'Parada'})) : [];
      const points = [{lat:+b.fromLat,lng:+b.fromLng}, ...stops, {lat:+b.toLat,lng:+b.toLng}];
      const route = await streetRouteMulti(points);
      const surge = surgeInfo();
      const categories = db.prepare('SELECT * FROM categories WHERE active=1 ORDER BY id').all().map(c => {
        const base = fareFor(route.distanceKm, c.id);
        return { ...c, baseFareCents: base, fareCents: Math.round(base * surge.multiplier / 100), surgeMultiplier: surge.multiplier };
      });
      return sendJson(res, 200, { distanceKm:route.distanceKm, durationMin:route.durationMin, geometry:route.geometry, routeSource:route.source, surge, categories, stops });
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
      const offers = db.prepare("SELECT o.*, r.fromLabel, r.toLabel, r.distanceKm, r.durationMin, r.payment, r.status AS rideStatus FROM offers o JOIN rides r ON r.id=o.rideId WHERE o.driverId=? AND o.status='pending' ORDER BY o.id DESC").all(+mOffers[1]);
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
      return sendJson(res, 200, { day, week, month, avgRating: +Number(ratings.avg).toFixed(1), ratingsCount: ratings.n, history, rides,
        onlineHoursToday: +(onlineSecondsToday/3600).toFixed(2), onlineSecondsToday: Math.round(onlineSecondsToday),
        acceptanceRate: offersTotal ? Math.round(offersAccepted/offersTotal*100) : 100, offersTotal, offersAccepted,
        goalCents: drv ? (drv.goalCents ?? 20000) : 20000, goalProgressPct: drv && drv.goalCents ? Math.min(100, Math.round(day/drv.goalCents*100)) : 0 });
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
      const surge = surgeInfo();
      const baseFare = Math.round(fareFor(route.distanceKm, toInt(b.categoryId, 1)) * surge.multiplier / 100);
      const coupon = couponFor(b.couponCode, 'passenger', p.id);
      const discount = discountFor(coupon, baseFare);
      const fare = Math.max(0, baseFare - discount);
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const shareCode = crypto.randomBytes(4).toString('hex');
      const r = db.prepare(`INSERT INTO rides (passengerId, categoryId, fromLat, fromLng, toLat, toLng, fromLabel, toLabel, distanceKm, durationMin, fareCents, suggestedFareCents, payment, status, boardingCode, couponCode, discountCents, thirdPartyName, thirdPartyPhone, shareCode, stopsJson, surgeMultiplier, createdAt, updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'requesting', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(p.id, toInt(b.categoryId, 1), +b.fromLat, +b.fromLng, +b.toLat, +b.toLng, b.fromLabel || '', b.toLabel || '', route.distanceKm, route.durationMin, fare, baseFare, b.payment || 'pix', code, coupon ? coupon.code : null, discount, b.thirdPartyName || null, b.thirdPartyPhone || null, shareCode, JSON.stringify(stops), surge.multiplier, now(), now());
      if (coupon) db.prepare("UPDATE coupons SET used=used+1, active=0 WHERE id=?").run(coupon.id);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(Number(r.lastInsertRowid));
      const dispatched = dispatchNearest(ride); // despacho automático p/ o mais próximo
      if (dispatched) notify('driver', dispatched.driverId, `Nova corrida #${ride.id}: ${BRL(ride.fareCents)} • ${ride.distanceKm.toFixed(1)} km`);
      return sendJson(res, 201, { ride, routeSource: route.source, dispatched, discountCents: discount, surge, stops });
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
        progressPct, arrivalAt, serverNow: now()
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
      return sendJson(res, 201, { offer: db.prepare('SELECT * FROM offers WHERE id=?').get(Number(o.lastInsertRowid)) });
    }
    // Aceitar uma oferta — ATÔMICO: só um motorista consegue aceitar.
    // UPDATE condicional dentro de transação; o 2º aceite recebe 409.
    const mOfferAccept = pathname.match(/^\/api\/offers\/(\d+)\/accept$/);
    if (method === 'POST' && mOfferAccept) {
      const offerId = +mOfferAccept[1];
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
        return sendJson(res, 200, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id) });
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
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
      return sendJson(res, 200, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id) });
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
      return sendJson(res, 200, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id) });
    }
    // Concluir: abate tarifa + comissão do app do crédito do motorista
    const mComplete = pathname.match(/^\/api\/rides\/(\d+)\/complete$/);
    if (method === 'POST' && mComplete) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mComplete[1]);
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
      db.prepare("UPDATE rides SET status='completed', commissionCents=?, completedAt=?, updatedAt=? WHERE id=?").run(commission, now(), now(), ride.id);
      notify('passenger', ride.passengerId, `Corrida #${ride.id} concluída. Avalie o motorista!`);
      return sendJson(res, 200, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id), driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId)) });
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
      db.prepare(`UPDATE rides SET ${col}=? WHERE id=?`).run(stars, +mRate[1]);
      return sendJson(res, 200, { ok: true });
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
      return sendJson(res, 201, { message: db.prepare('SELECT * FROM messages WHERE id=?').get(Number(r.lastInsertRowid)) });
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
      db.prepare('UPDATE settings SET baseCents=?, perKmCents=?, commissionPct=?, surgeEnabled=?, surgeMaxMultiplier=?, cancelFeeCents=?, cancelFreeMin=?, waitingCentsPerMin=?, waitingFreeMin=? WHERE id=1')
        .run(toInt(b.baseCents, cur.baseCents), toInt(b.perKmCents, cur.perKmCents), Math.max(0, Math.min(50, toInt(b.commissionPct, cur.commissionPct||0))),
          b.surgeEnabled == null ? (cur.surgeEnabled ?? 1) : (b.surgeEnabled ? 1 : 0),
          Math.max(100, Math.min(300, toInt(b.surgeMaxMultiplier, cur.surgeMaxMultiplier || 200))),
          Math.max(0, toInt(b.cancelFeeCents, cur.cancelFeeCents ?? 500)),
          Math.max(0, toInt(b.cancelFreeMin, cur.cancelFreeMin ?? 2)),
          Math.max(0, toInt(b.waitingCentsPerMin, cur.waitingCentsPerMin ?? 50)),
          Math.max(0, toInt(b.waitingFreeMin, cur.waitingFreeMin ?? 2)));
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

    if (method === 'GET') return serveStatic(req, res, pathname);
    res.writeHead(404); res.end('não encontrado');
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, HOST, () => console.log(`Via (novo) no ar em http://localhost:${PORT} — banco ${DB_PATH}`));
