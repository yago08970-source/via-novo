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
// Expira ofertas pendentes com mais de 30 s.
function expireOldOffers() {
  const cutoff = new Date(Date.now() - 30000).toISOString();
  db.prepare("UPDATE offers SET status='expired' WHERE status='pending' AND createdAt < ?").run(cutoff);
}
// Despacho automático: cria oferta p/ motorista online aprovado mais próximo
// que ainda não recebeu oferta nesta corrida. Retorna a oferta ou null.
function dispatchNearest(ride) {
  expireOldOffers();
  const drivers = db.prepare("SELECT * FROM drivers WHERE status='approved' AND online=1 AND lat IS NOT NULL AND lng IS NOT NULL").all();
  if (!drivers.length) return null;
  const already = new Set(db.prepare('SELECT driverId FROM offers WHERE rideId=?').all(ride.id).map(o => o.driverId));
  const ranked = drivers.filter(d => !already.has(d.id))
    .map(d => ({ d, km: haversineKm(ride.fromLat, ride.fromLng, d.lat, d.lng) }))
    .sort((a, b) => a.km - b.km);
  if (!ranked.length) return null;
  const best = ranked[0];
  const o = db.prepare("INSERT INTO offers (rideId, driverId, fareCents, kind, status, createdAt) VALUES (?,?,?,?, 'pending', ?)")
    .run(ride.id, best.d.id, ride.suggestedFareCents, 'dispatch', now());
  return { id: Number(o.lastInsertRowid), driverId: best.d.id, driverName: best.d.name, distanceKm: +best.km.toFixed(2), fareCents: ride.suggestedFareCents };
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

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const pathname = u.pathname;
    const method = req.method;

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
      const passengers = db.prepare('SELECT * FROM passengers ORDER BY id').all();
      const rides = db.prepare('SELECT * FROM rides ORDER BY id DESC LIMIT 50').all();
      const categories = db.prepare('SELECT * FROM categories ORDER BY id').all();
      const settings = db.prepare('SELECT * FROM settings WHERE id=1').get();
      const stats = {
        totalDrivers: drivers.length, driversOnline: drivers.filter(d => d.online).length,
        driversPending: drivers.filter(d => d.status === 'pending').length,
        totalPassengers: passengers.length, totalRides: db.prepare('SELECT COUNT(*) c FROM rides').get().c,
        completedRides: db.prepare("SELECT COUNT(*) c FROM rides WHERE status='completed'").get().c,
        totalFaresCents: db.prepare("SELECT COALESCE(SUM(fareCents),0) s FROM rides WHERE status='completed'").get().s,
        totalRechargedCents: db.prepare("SELECT COALESCE(SUM(amountCents),0) s FROM transactions WHERE kind='recharge'").get().s,
        totalDebitedCents: db.prepare("SELECT COALESCE(SUM(amountCents),0) s FROM transactions WHERE kind='debit'").get().s,
      };
      return sendJson(res, 200, { settings, categories, drivers, passengers, rides, stats, transactions: db.prepare('SELECT * FROM transactions ORDER BY id DESC LIMIT 30').all() });
    }

    // ---- motorista: cadastro / login / online / recarga ----
    if (method === 'POST' && pathname === '/api/drivers/register') {
      const b = await readBody(req);
      if (!b.name || !b.phone || !b.cpf || !b.carModel || !b.plate) return sendJson(res, 400, { error: 'Faltam dados: nome, telefone, CPF, carro e placa.' });
      if (!b.email || !b.password) return sendJson(res, 400, { error: 'Informe e-mail e senha.' });
      if (db.prepare('SELECT id FROM drivers WHERE phone=? OR email=?').get(b.phone, b.email)) return sendJson(res, 409, { error: 'Já existe motorista com esse telefone ou e-mail.' });
      const r = db.prepare("INSERT INTO drivers (name, phone, email, passwordHash, cpf, cnh, carModel, plate, photoUrl, crlvUrl, carPhotoUrl, status, createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'pending', ?)")
        .run(b.name, b.phone, b.email, hashPassword(b.password), b.cpf, b.cnh || '', b.carModel, b.plate, saveUpload(b.photo), saveUpload(b.crlv), saveUpload(b.carPhoto), now());
      return sendJson(res, 201, { driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(Number(r.lastInsertRowid))) });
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
      db.prepare('UPDATE drivers SET online=?, lat=COALESCE(?, lat), lng=COALESCE(?, lng) WHERE id=?').run(b.online ? 1 : 0, b.lat ?? null, b.lng ?? null, d.id);
      return sendJson(res, 200, { driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(d.id)) });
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

    // ---- passageiro: cadastro ----
    if (method === 'POST' && pathname === '/api/passengers/register') {
      const b = await readBody(req);
      if (!b.name || !b.phone || !b.cpf) return sendJson(res, 400, { error: 'Faltam dados: nome, telefone e CPF.' });
      if (db.prepare('SELECT id FROM passengers WHERE phone=?').get(b.phone)) return sendJson(res, 409, { error: 'Já existe passageiro com esse telefone.' });
      const r = db.prepare("INSERT INTO passengers (name, cpf, phone, photoUrl, createdAt) VALUES (?,?,?,?,?)").run(b.name, b.cpf, b.phone, saveUpload(b.photo), now());
      return sendJson(res, 201, { passenger: db.prepare('SELECT * FROM passengers WHERE id=?').get(Number(r.lastInsertRowid)) });
    }

    // ---- corrida: pedir (com despacho automático) ----
    if (method === 'POST' && pathname === '/api/rides/request') {
      const b = await readBody(req);
      const p = db.prepare('SELECT * FROM passengers WHERE id=?').get(toInt(b.passengerId));
      if (!p) return sendJson(res, 404, { error: 'Passageiro não encontrado.' });
      if (p.blocked) return sendJson(res, 403, { error: 'Sua conta está bloqueada. Fale com o admin.' });
      const route = await streetRoute(+b.fromLat, +b.fromLng, +b.toLat, +b.toLng);
      const fare = fareFor(route.distanceKm, toInt(b.categoryId, 1));
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const r = db.prepare(`INSERT INTO rides (passengerId, categoryId, fromLat, fromLng, toLat, toLng, fromLabel, toLabel, distanceKm, durationMin, fareCents, suggestedFareCents, payment, status, boardingCode, createdAt, updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'requesting', ?, ?, ?)`)
        .run(p.id, toInt(b.categoryId, 1), +b.fromLat, +b.fromLng, +b.toLat, +b.toLng, b.fromLabel || '', b.toLabel || '', route.distanceKm, route.durationMin, fare, fare, b.payment || 'pix', code, now(), now());
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(Number(r.lastInsertRowid));
      const dispatched = dispatchNearest(ride); // despacho automático p/ o mais próximo
      return sendJson(res, 201, { ride, routeSource: route.source, dispatched });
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
    // Aceitar uma oferta (motorista aceita o valor sugerido OU passageiro aceita a contraproposta)
    const mOfferAccept = pathname.match(/^\/api\/offers\/(\d+)\/accept$/);
    if (method === 'POST' && mOfferAccept) {
      const offer = db.prepare('SELECT * FROM offers WHERE id=?').get(+mOfferAccept[1]);
      if (!offer || offer.status !== 'pending') return sendJson(res, 409, { error: 'Oferta não está mais disponível.' });
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(offer.rideId);
      if (!['requesting', 'offers'].includes(ride.status)) return sendJson(res, 409, { error: 'Corrida já foi aceita ou encerrada.' });
      const driver = db.prepare('SELECT * FROM drivers WHERE id=?').get(offer.driverId);
      if (!driver || driver.status !== 'approved') return sendJson(res, 403, { error: 'Motorista não aprovado.' });
      if (driver.creditCents < offer.fareCents) return sendJson(res, 402, { error: `Crédito insuficiente: precisa de ${BRL(offer.fareCents)} e tem ${BRL(driver.creditCents)}. Recarregue a carteira.` });
      db.prepare("UPDATE offers SET status='accepted' WHERE id=?").run(offer.id);
      db.prepare("UPDATE offers SET status='rejected' WHERE rideId=? AND id<>? AND status='pending'").run(ride.id, offer.id);
      db.prepare("UPDATE rides SET driverId=?, fareCents=?, status='accepted', updatedAt=? WHERE id=?").run(driver.id, offer.fareCents, now(), ride.id);
      return sendJson(res, 200, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id) });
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
      db.prepare("UPDATE rides SET status='arrived', updatedAt=? WHERE id=?").run(now(), ride.id);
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
      db.prepare("UPDATE rides SET status='in_progress', updatedAt=? WHERE id=?").run(now(), ride.id);
      return sendJson(res, 200, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id) });
    }
    // Concluir: abate o valor da corrida do crédito do motorista
    const mComplete = pathname.match(/^\/api\/rides\/(\d+)\/complete$/);
    if (method === 'POST' && mComplete) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mComplete[1]);
      if (!ride || ride.status !== 'in_progress') return sendJson(res, 409, { error: 'Corrida não está em andamento.' });
      db.prepare('UPDATE drivers SET creditCents=creditCents-? WHERE id=?').run(ride.fareCents, ride.driverId);
      db.prepare("INSERT INTO transactions (driverId, kind, amountCents, label, createdAt) VALUES (?, 'debit', ?, ?, ?)").run(ride.driverId, ride.fareCents, `Corrida #${ride.id} (${ride.payment})`, now());
      db.prepare("UPDATE rides SET status='completed', updatedAt=? WHERE id=?").run(now(), ride.id);
      return sendJson(res, 200, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id), driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId)) });
    }
    const mCancel = pathname.match(/^\/api\/rides\/(\d+)\/cancel$/);
    if (method === 'POST' && mCancel) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mCancel[1]);
      if (!ride || ['completed', 'cancelled'].includes(ride.status)) return sendJson(res, 409, { error: 'Corrida já encerrada.' });
      db.prepare("UPDATE rides SET status='cancelled', updatedAt=? WHERE id=?").run(now(), ride.id);
      return sendJson(res, 200, { ok: true });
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
    const mApprove = pathname.match(/^\/api\/admin\/drivers\/(\d+)\/(approve|reject)$/);
    if (method === 'POST' && mApprove) {
      db.prepare('UPDATE drivers SET status=? WHERE id=?').run(mApprove[2] === 'approve' ? 'approved' : 'rejected', +mApprove[1]);
      return sendJson(res, 200, { driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(+mApprove[1])) });
    }
    const mBlock = pathname.match(/^\/api\/admin\/passengers\/(\d+)\/block$/);
    if (method === 'POST' && mBlock) {
      const b = await readBody(req);
      db.prepare('UPDATE passengers SET blocked=? WHERE id=?').run(b.blocked ? 1 : 0, +mBlock[1]);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'POST' && pathname === '/api/admin/settings') {
      const b = await readBody(req);
      db.prepare('UPDATE settings SET baseCents=?, perKmCents=? WHERE id=1').run(toInt(b.baseCents, 500), toInt(b.perKmCents, 200));
      return sendJson(res, 200, { settings: db.prepare('SELECT * FROM settings WHERE id=1').get() });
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
