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
// ---- migrações v9: máximo (voz/navegação no cliente; servidor: alternativas,
// previsão, embarque inteligente, risco/antifraude, acessibilidade, resumo IA) ----
addCol('rides', 'assistanceFlag TEXT');
addCol('rides', 'entranceNote TEXT');
addCol('rides', 'riskScore INTEGER NOT NULL DEFAULT 0');
addCol('rides', 'riskLevel TEXT NOT NULL DEFAULT \'baixo\'');
addCol('rides', 'riskReasonsJson TEXT');
addCol('rides', 'pickupSuggestionJson TEXT');
addCol('rides', 'routeAlternativeJson TEXT');
db.exec(`
CREATE TABLE IF NOT EXISTS fraud_flags (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER, passengerId INTEGER, rideId INTEGER, kind TEXT NOT NULL, detail TEXT, lat REAL, lng REAL, status TEXT NOT NULL DEFAULT 'open', createdAt TEXT NOT NULL);
`);
// ---- migrações v10: zero erros + entregas + fidelidade + chamada + backup ----
addCol('settings','loyaltyEnabled INTEGER NOT NULL DEFAULT 1');
addCol('settings','loyaltyPointsPerReal INTEGER NOT NULL DEFAULT 1');
addCol('settings','loyaltyCouponPoints INTEGER NOT NULL DEFAULT 100');
addCol('settings','loyaltyCouponCents INTEGER NOT NULL DEFAULT 1000');
addCol('passengers','avatarUrl TEXT'); addCol('drivers','avatarUrl TEXT');
addCol('drivers','vehiclePhotoUrl TEXT'); addCol('drivers','electric INTEGER NOT NULL DEFAULT 0');
addCol('drivers','gpsAccuracyM REAL'); addCol('drivers','snapLat REAL'); addCol('drivers','snapLng REAL');
addCol('passengers','loyaltyPoints INTEGER NOT NULL DEFAULT 0');
addCol('passengers','loyaltyLifetime INTEGER NOT NULL DEFAULT 0');
addCol('rides','kind TEXT NOT NULL DEFAULT \'ride\'');
addCol('rides','deliveryJson TEXT'); addCol('rides','collectCode TEXT'); addCol('rides','deliverCode TEXT');
addCol('rides','proofPhotoUrl TEXT'); addCol('rides','co2Kg REAL');
addCol('rides','recurringJson TEXT'); addCol('rides','preDriverId INTEGER');
addCol('rides','reminderSent INTEGER NOT NULL DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS client_errors (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT, source TEXT, line INTEGER, col INTEGER, stack TEXT, userAgent TEXT, appMode TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS call_signals (id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER NOT NULL, fromRole TEXT NOT NULL, fromId INTEGER, toRole TEXT NOT NULL, toId INTEGER, kind TEXT NOT NULL, payloadJson TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS loyalty_events (id INTEGER PRIMARY KEY AUTOINCREMENT, passengerId INTEGER NOT NULL, rideId INTEGER, points INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS assistant_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT, userId INTEGER, question TEXT, answer TEXT, escalated INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
`);
// ---- migrações v12: clima/chuva, segurança avançada, fadiga, identidade,
// chat seguro, ops IA, manutenção/lucro, personalização (sem apagar dados) ----
addCol('settings','rainDemandEnabled INTEGER NOT NULL DEFAULT 1');
addCol('settings','rainSurgeEnabled INTEGER NOT NULL DEFAULT 0');
addCol('settings','rainSurgeMaxMultiplier INTEGER NOT NULL DEFAULT 150');
addCol('settings','fatigueWarnHours REAL NOT NULL DEFAULT 6');
addCol('settings','fatigueMaxHours REAL NOT NULL DEFAULT 12');
addCol('settings','chatBlockContactInfo INTEGER NOT NULL DEFAULT 1');
addCol('settings','safetyModeEnabled INTEGER NOT NULL DEFAULT 1');
addCol('settings','fuelPriceCents INTEGER NOT NULL DEFAULT 589');
addCol('settings','consumptionKmPerLiter REAL NOT NULL DEFAULT 10');
addCol('settings','maintenanceOilKm INTEGER NOT NULL DEFAULT 10000');
addCol('settings','maintenanceTireKm INTEGER NOT NULL DEFAULT 40000');
addCol('settings','maintenanceBrakeKm INTEGER NOT NULL DEFAULT 30000');
addCol('settings','maintenanceReviewKm INTEGER NOT NULL DEFAULT 10000');
addCol('settings','weatherJson TEXT'); addCol('settings','weatherFetchedAt TEXT');
addCol('drivers','lastBreakEndedAt TEXT'); addCol('drivers','recheckRequestedAt TEXT');
addCol('drivers','odometerKm REAL NOT NULL DEFAULT 0');
addCol('drivers','lastOilKm REAL NOT NULL DEFAULT 0'); addCol('drivers','lastTireKm REAL NOT NULL DEFAULT 0');
addCol('drivers','lastBrakeKm REAL NOT NULL DEFAULT 0'); addCol('drivers','lastReviewKm REAL NOT NULL DEFAULT 0');
addCol('drivers','lastReviewAt TEXT');
addCol('drivers','fuelPriceCents INTEGER'); addCol('drivers','consumptionKmPerLiter REAL');
addCol('passengers','verifiedBadge INTEGER NOT NULL DEFAULT 0');
addCol('passengers','safetyMode INTEGER NOT NULL DEFAULT 0');
addCol('rides','safetyMode INTEGER NOT NULL DEFAULT 0'); addCol('rides','safetyNote TEXT');
addCol('messages','flagged INTEGER NOT NULL DEFAULT 0'); addCol('messages','flagReason TEXT');
addCol('transactions','rideId INTEGER');
db.exec(`
CREATE TABLE IF NOT EXISTS incidents (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, userId INTEGER NOT NULL, rideId INTEGER, lat REAL, lng REAL, peakG REAL, speedBeforeKmh REAL, speedAfterKmh REAL, source TEXT, status TEXT NOT NULL DEFAULT 'open', response TEXT, respondedAt TEXT, escalatedAt TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS driver_breaks (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, startedAt TEXT NOT NULL, endedAt TEXT, minutes REAL);
CREATE TABLE IF NOT EXISTS fatigue_checks (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, sleepy INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS identity_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, userId INTEGER NOT NULL, kind TEXT NOT NULL, photoUrl TEXT, frame2Url TEXT, movement TEXT, docType TEXT, expiresAt TEXT, status TEXT NOT NULL DEFAULT 'pending', note TEXT, createdAt TEXT NOT NULL, reviewedAt TEXT);
CREATE TABLE IF NOT EXISTS chat_flags (id INTEGER PRIMARY KEY AUTOINCREMENT, rideId INTEGER, messageId INTEGER, senderRole TEXT, senderId INTEGER, kind TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'open', createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_incentives (id INTEGER PRIMARY KEY AUTOINCREMENT, bonusCents INTEGER NOT NULL, zone TEXT, cellKey TEXT, centerLat REAL, centerLng REAL, expiresAt TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, createdBy TEXT, createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS vehicle_costs (id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL, kind TEXT NOT NULL, amountCents INTEGER NOT NULL, label TEXT, odometerKm REAL, createdAt TEXT NOT NULL);
`);
db.prepare("INSERT OR IGNORE INTO categories (id,name,multiplier,description,active) VALUES (5,'Entrega',110,'Encomenda com código de coleta e entrega',0)").run();
db.prepare('UPDATE categories SET active=0 WHERE id=5').run(); // entrega não aparece como categoria de corrida
const VIA_VERSION='22.0.0'; const SERVER_STARTED_AT=Date.now();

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
  const given = typeof b === 'string' ? b : b && (b.adminPassword || b.admin_password);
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
// ---- v19: catálogo de veículos populares (Brasil, 2012–2026) ----
// [modelo, carroceria, lugares, categoria sugerida, anoInicial, anoFinal]
const VEHICLE_CATALOG_RAW = [
  ['Volkswagen', [['Gol','hatch',5,'Econômico',2012,2023],['Voyage','sedan',5,'Econômico',2012,2023],['Fox','hatch',5,'Econômico',2012,2022],['Up!','hatch',5,'Econômico',2014,2021],['Polo','hatch',5,'Econômico',2012,2026],['Virtus','sedan',5,'Conforto',2018,2026],['Nivus','suv',5,'SUV',2020,2026],['T-Cross','suv',5,'SUV',2019,2026],['Taos','suv',5,'SUV',2021,2026],['Saveiro','picape',5,'Econômico',2012,2026],['Amarok','picape',5,'SUV',2012,2026]]],
  ['Fiat', [['Uno','hatch',5,'Econômico',2012,2021],['Palio','hatch',5,'Econômico',2012,2017],['Siena / Grand Siena','sedan',5,'Econômico',2012,2021],['Mobi','hatch',5,'Econômico',2016,2026],['Argo','hatch',5,'Econômico',2017,2026],['Cronos','sedan',5,'Econômico',2018,2026],['Pulse','suv',5,'SUV',2021,2026],['Fastback','suv',5,'SUV',2022,2026],['Strada','picape',5,'Econômico',2012,2026],['Toro','picape',5,'SUV',2016,2026],['Doblò','van',7,'SUV',2012,2021],['Fiorino','van',2,'Entrega',2012,2026]]],
  ['Chevrolet', [['Celta','hatch',5,'Econômico',2012,2016],['Classic','sedan',5,'Econômico',2012,2016],['Prisma','sedan',5,'Econômico',2013,2019],['Onix','hatch',5,'Econômico',2012,2026],['Onix Plus','sedan',5,'Econômico',2019,2026],['Cobalt','sedan',5,'Conforto',2012,2020],['Spin','van',7,'SUV',2012,2026],['Tracker','suv',5,'SUV',2013,2026],['Montana','picape',5,'Econômico',2012,2026],['S10','picape',5,'SUV',2012,2026],['Cruze','sedan',5,'Conforto',2012,2023],['Agile','hatch',5,'Econômico',2012,2014]]],
  ['Hyundai', [['HB20','hatch',5,'Econômico',2012,2026],['HB20S','sedan',5,'Econômico',2013,2026],['HB20X','hatch',5,'Econômico',2013,2022],['Creta','suv',5,'SUV',2017,2026],['Tucson','suv',5,'SUV',2012,2026]]],
  ['Toyota', [['Etios','hatch',5,'Econômico',2012,2021],['Yaris','hatch',5,'Econômico',2018,2026],['Corolla','sedan',5,'Conforto',2012,2026],['Corolla Cross','suv',5,'SUV',2021,2026],['Hilux','picape',5,'SUV',2012,2026],['SW4','suv',7,'SUV',2012,2026],['RAV4','suv',5,'SUV',2012,2026]]],
  ['Honda', [['Fit','hatch',5,'Econômico',2012,2021],['City','sedan',5,'Conforto',2012,2026],['Civic','sedan',5,'Conforto',2012,2026],['WR-V','suv',5,'SUV',2017,2022],['HR-V','suv',5,'SUV',2015,2026],['CR-V','suv',5,'SUV',2012,2026]]],
  ['Renault', [['Kwid','hatch',5,'Econômico',2017,2026],['Sandero','hatch',5,'Econômico',2012,2025],['Logan','sedan',5,'Econômico',2012,2025],['Duster','suv',5,'SUV',2012,2026],['Captur','suv',5,'SUV',2017,2024],['Oroch','picape',5,'SUV',2015,2026],['Kardian','suv',5,'SUV',2024,2026],['Master','van',7,'Entrega',2012,2026]]],
  ['Nissan', [['March','hatch',5,'Econômico',2012,2020],['Versa','sedan',5,'Conforto',2012,2026],['Kicks','suv',5,'SUV',2016,2026],['Sentra','sedan',5,'Conforto',2012,2026],['Frontier','picape',5,'SUV',2012,2026]]],
  ['Jeep', [['Renegade','suv',5,'SUV',2015,2026],['Compass','suv',5,'SUV',2016,2026],['Commander','suv',7,'SUV',2021,2026],['Gladiator','picape',5,'SUV',2020,2026]]],
  ['Ford', [['Ka','hatch',5,'Econômico',2012,2021],['Ka Sedan','sedan',5,'Econômico',2015,2021],['Fiesta','hatch',5,'Econômico',2012,2019],['EcoSport','suv',5,'SUV',2012,2021],['Focus','hatch',5,'Conforto',2012,2019],['Ranger','picape',5,'SUV',2012,2026],['Territory','suv',5,'SUV',2020,2026]]],
  ['Peugeot', [['208','hatch',5,'Econômico',2013,2026],['2008','suv',5,'SUV',2015,2026],['308','hatch',5,'Conforto',2012,2019],['3008','suv',5,'SUV',2012,2025],['Partner','van',2,'Entrega',2012,2026]]],
  ['Citroën', [['C3','hatch',5,'Econômico',2012,2026],['C4 Cactus','suv',5,'SUV',2018,2024],['Aircross','suv',5,'SUV',2012,2021],['Berlingo','van',2,'Entrega',2012,2026],['Jumpy','van',3,'Entrega',2017,2026]]],
  ['Mitsubishi', [['L200 Triton','picape',5,'SUV',2012,2026],['ASX','suv',5,'SUV',2012,2022],['Eclipse Cross','suv',5,'SUV',2019,2026],['Outlander','suv',7,'SUV',2012,2026],['Pajero','suv',7,'SUV',2012,2021]]],
  ['Kia', [['Picanto','hatch',5,'Econômico',2012,2017],['Rio','hatch',5,'Econômico',2019,2022],['Cerato','sedan',5,'Conforto',2012,2022],['Seltos','suv',5,'SUV',2020,2026],['Sportage','suv',5,'SUV',2012,2026]]],
  ['Caoa Chery', [['Tiggo 5X','suv',5,'SUV',2018,2026],['Tiggo 7','suv',5,'SUV',2019,2026],['Tiggo 8','suv',7,'SUV',2020,2026],['Arrizo 6','sedan',5,'Conforto',2019,2023]]],
  ['BYD', [['Dolphin Mini','hatch',4,'Econômico',2024,2026],['Dolphin','hatch',5,'Conforto',2023,2026],['Yuan Plus','suv',5,'SUV',2022,2026],['Song Plus','suv',5,'SUV',2023,2026],['Seal','sedan',5,'Conforto',2023,2026],['Shark','picape',5,'SUV',2024,2026]]],
  ['GWM', [['Haval H6','suv',5,'SUV',2023,2026],['Haval Jolion','suv',5,'SUV',2025,2026],['Ora 03','hatch',5,'Conforto',2023,2026]]],
  ['Suzuki', [['Jimny','suv',4,'SUV',2012,2026]]],
  ['Subaru', [['Forester','suv',5,'SUV',2012,2026]]],
  ['BMW', [['Série 1','hatch',5,'Conforto',2012,2026],['Série 3','sedan',5,'Conforto',2012,2026]]],
  ['Mercedes-Benz', [['Classe A','hatch',5,'Conforto',2012,2026],['Classe C','sedan',5,'Conforto',2012,2026]]],
  ['Audi', [['A3','sedan',5,'Conforto',2012,2026],['Q3','suv',5,'SUV',2012,2026]]],
];
const VEHICLE_COLORS = [
  ['Branco','#f4f6f8'],['Preto','#15181d'],['Prata','#c8ccd2'],['Cinza','#777d87'],
  ['Vermelho','#b91c1c'],['Azul','#1d4ed8'],['Verde','#15803d'],['Amarelo','#eab308'],
  ['Laranja','#ea580c'],['Marrom','#795548'],['Bege','#d6c7a8'],['Vinho','#7f1d2d'],
  ['Dourado','#c9a227'],['Roxo','#6d28d9'],
];
// v21: foto REAL de cada modelo (Wikipedia/Wikimedia Commons, licenças livres).
// Servida direto do Wikimedia (Special:FilePath) a partir de credits.json —
// o push de código é texto e não carrega os JPGs; localmente os arquivos
// baixados em public/vehicles/ servem de reserva offline.
let VEHICLE_PHOTO_FILES = {};
try {
  const credits = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'vehicles', 'credits.json'), 'utf8'));
  for (const [key, info] of Object.entries(credits.photos || {})) {
    if (info && info.file) VEHICLE_PHOTO_FILES[key.toLowerCase()] = info.file;
  }
} catch { /* sem credits: cai para o caminho local */ }
function vehiclePhotoSlug(v) {
  return String(v || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function vehiclePhotoUrl(brand, model) {
  if (!brand || !model) return null;
  const file = VEHICLE_PHOTO_FILES[(brand + '|' + model).toLowerCase()];
  if (file) return 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(file) + '?width=800';
  return '/vehicles/' + vehiclePhotoSlug(brand) + '-' + vehiclePhotoSlug(model) + '.jpg';
}
const VEHICLE_CATALOG = VEHICLE_CATALOG_RAW.map(([brand, models]) => ({
  brand,
  models: models.map(([model, bodyType, seats, category, yearStart, yearEnd]) => ({
    brand, model, bodyType, seats, category, photo: vehiclePhotoUrl(brand, model),
    cutout: '/vehicles-cutout/' + vehiclePhotoSlug(brand) + '.js', cutoutKey: vehiclePhotoSlug(model),
    yearStart: Math.max(2012, yearStart), yearEnd: Math.min(2026, yearEnd),
  })),
}));
function catalogModel(brand, model) {
  const b = VEHICLE_CATALOG.find(x => x.brand.toLowerCase() === String(brand || '').trim().toLowerCase());
  if (!b) return null;
  return b.models.find(m => m.model.toLowerCase() === String(model || '').trim().toLowerCase()) || null;
}
function vehicleColorHex(color) {
  const c = VEHICLE_COLORS.find(([name]) => name.toLowerCase() === String(color || '').trim().toLowerCase());
  return c ? c[1] : '#c8ccd2';
}
function normalizeVehicleInput(b, fallback) {
  const brand = String(b.vehicleBrand || b.brand || (fallback && fallback.brand) || '').trim();
  const model = String(b.vehicleModel || b.model || (fallback && fallback.model) || '').trim();
  if (!brand && !model) return { legacy: true };
  const entry = catalogModel(brand, model);
  if (!entry) return { error: 'Marca/modelo fora do catálogo Via. Escolha na lista.' };
  const year = Number(b.vehicleYear || b.year || (fallback && fallback.year));
  if (!Number.isInteger(year) || year < entry.yearStart || year > entry.yearEnd) {
    return { error: `Ano do ${entry.brand} ${entry.model} deve ser entre ${entry.yearStart} e ${entry.yearEnd}.` };
  }
  const colorRaw = String(b.vehicleColor || b.color || (fallback && fallback.color) || 'Prata').trim();
  const colorEntry = VEHICLE_COLORS.find(([name]) => name.toLowerCase() === colorRaw.toLowerCase());
  if (!colorEntry) return { error: 'Escolha uma cor da lista.' };
  const plate = String(b.plate || (fallback && fallback.plate) || '').trim().toUpperCase().slice(0, 10);
  if (!plate) return { error: 'Informe a placa.' };
  return { vehicle: { brand: entry.brand, model: entry.model, year, color: colorEntry[0], colorHex: colorEntry[1],
    plate, bodyType: entry.bodyType, seats: entry.seats, category: entry.category,
    services: entry.bodyType === 'van' && entry.seats <= 3 ? 'Entrega' : 'Viagens + Entrega' } };
}
addCol('drivers', 'vehicleBrand TEXT'); addCol('drivers', 'vehicleModel TEXT');
addCol('drivers', 'vehicleYear INTEGER'); addCol('drivers', 'vehicleColor TEXT');
addCol('drivers', 'vehicleBodyType TEXT'); addCol('drivers', 'vehicleSeats INTEGER');
addCol('drivers', 'vehicleCategory TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS driver_vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, driverId INTEGER NOT NULL,
  brand TEXT, model TEXT, year INTEGER, color TEXT, colorHex TEXT, plate TEXT NOT NULL,
  bodyType TEXT, seats INTEGER, category TEXT, services TEXT,
  active INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL
);`);
function vehicleRowOut(v) {
  if (!v) return null;
  return { id: v.id || null, brand: v.brand || '', model: v.model || '', year: v.year || null,
    color: v.color || '', colorHex: v.colorHex || vehicleColorHex(v.color), plate: v.plate || '',
    bodyType: v.bodyType || 'hatch', seats: v.seats || 5, category: v.category || 'Econômico',
    services: v.services || 'Viagens + Entrega', active: !!v.active, photo: vehiclePhotoUrl(v.brand, v.model),
    cutout: v.brand ? '/vehicles-cutout/' + vehiclePhotoSlug(v.brand) + '.js' : null, cutoutKey: vehiclePhotoSlug(v.model),
    photoCredit: 'Foto: Wikimedia Commons',
    label: [v.year, v.brand, v.model].filter(Boolean).join(' ') || v.model || 'Veículo' };
}
function driverVehicles(driverId) {
  return db.prepare('SELECT * FROM driver_vehicles WHERE driverId=? ORDER BY active DESC, id').all(driverId).map(vehicleRowOut);
}
function activeVehicleFor(d) {
  if (!d) return null;
  const row = db.prepare('SELECT * FROM driver_vehicles WHERE driverId=? ORDER BY active DESC, id LIMIT 1').get(d.id);
  if (row) return vehicleRowOut(row);
  return vehicleRowOut({ brand: d.vehicleBrand || '', model: d.vehicleModel || d.carModel || '', year: d.vehicleYear,
    color: d.vehicleColor || '', plate: d.plate || '', bodyType: d.vehicleBodyType || 'hatch',
    seats: d.vehicleSeats || 5, category: d.vehicleCategory || 'Econômico', active: 1 });
}
function syncDriverVehicleColumns(driverId, v) {
  db.prepare('UPDATE drivers SET carModel=?, plate=?, vehicleBrand=?, vehicleModel=?, vehicleYear=?, vehicleColor=?, vehicleBodyType=?, vehicleSeats=?, vehicleCategory=? WHERE id=?')
    .run([v.brand, v.model].filter(Boolean).join(' ') || v.model, v.plate, v.brand || null, v.model || null,
      v.year || null, v.color || null, v.bodyType || null, v.seats || null, v.category || null, driverId);
}
function saveDriverVehicle(driverId, v, activate = true) {
  if (activate) db.prepare('UPDATE driver_vehicles SET active=0 WHERE driverId=?').run(driverId);
  const r = db.prepare(`INSERT INTO driver_vehicles (driverId,brand,model,year,color,colorHex,plate,bodyType,seats,category,services,active,createdAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(driverId, v.brand || null, v.model || null, v.year || null, v.color || null, v.colorHex || vehicleColorHex(v.color),
      v.plate, v.bodyType || 'hatch', v.seats || 5, v.category || 'Econômico', v.services || 'Viagens + Entrega',
      activate ? 1 : 0, now());
  if (activate) syncDriverVehicleColumns(driverId, v);
  return vehicleRowOut(db.prepare('SELECT * FROM driver_vehicles WHERE id=?').get(Number(r.lastInsertRowid)));
}
function legacyVehicleFromText(text, plate) {
  const t = String(text || '').trim();
  let found = null;
  for (const b of VEHICLE_CATALOG) for (const m of b.models) {
    if (t.toLowerCase().includes(m.model.toLowerCase()) && (!found || m.model.length > found.model.length)) found = m;
  }
  const colorEntry = VEHICLE_COLORS.find(([name]) => t.toLowerCase().includes(name.toLowerCase()));
  if (found) return { brand: found.brand, model: found.model, year: null, color: colorEntry ? colorEntry[0] : '',
    colorHex: vehicleColorHex(colorEntry ? colorEntry[0] : ''), plate, bodyType: found.bodyType,
    seats: found.seats, category: found.category, services: 'Viagens + Entrega' };
  return { brand: '', model: t, year: null, color: colorEntry ? colorEntry[0] : '',
    colorHex: vehicleColorHex(colorEntry ? colorEntry[0] : ''), plate, bodyType: 'hatch', seats: 5,
    category: 'Econômico', services: 'Viagens + Entrega' };
}
// Backfill: motorista antigo (carModel texto) ganha veículo ativo sem perder dados.
for (const d of db.prepare('SELECT * FROM drivers').all()) {
  if (db.prepare('SELECT id FROM driver_vehicles WHERE driverId=? LIMIT 1').get(d.id)) continue;
  const text = String(d.carModel || '').trim();
  let found = null;
  for (const b of VEHICLE_CATALOG) for (const m of b.models) {
    if (text.toLowerCase().includes(m.model.toLowerCase())) { found = m; break; }
  }
  const colorEntry = VEHICLE_COLORS.find(([name]) => text.toLowerCase().includes(name.toLowerCase()));
  const v = found
    ? { brand: found.brand, model: found.model, year: d.vehicleYear || null, color: colorEntry ? colorEntry[0] : (d.vehicleColor || ''),
        colorHex: vehicleColorHex(colorEntry ? colorEntry[0] : d.vehicleColor), plate: d.plate,
        bodyType: found.bodyType, seats: found.seats, category: found.category, services: 'Viagens + Entrega' }
    : { brand: d.vehicleBrand || '', model: text, year: d.vehicleYear || null, color: d.vehicleColor || '',
        colorHex: vehicleColorHex(d.vehicleColor), plate: d.plate, bodyType: d.vehicleBodyType || 'hatch',
        seats: d.vehicleSeats || 5, category: d.vehicleCategory || 'Econômico', services: 'Viagens + Entrega' };
  saveDriverVehicle(d.id, v, true);
}
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cleanText = (v,max=200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
const validLatLng = (lat,lng) => Number.isFinite(+lat)&&Number.isFinite(+lng)&&Math.abs(+lat)<=90&&Math.abs(+lng)<=180;
const rateBuckets=new Map();
function rateLimit(req,key,limit,windowMs){const ip=String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'local').split(',')[0].trim();const k=key+':'+ip;const t=Date.now();let a=(rateBuckets.get(k)||[]).filter(x=>t-x<windowMs);if(a.length>=limit){rateBuckets.set(k,a);return false;}a.push(t);rateBuckets.set(k,a);if(rateBuckets.size>5000)rateBuckets.clear();return true;}
function loyaltyLevel(lifetime){return lifetime>=1000?'Ouro':lifetime>=300?'Prata':'Bronze';}
function loyaltyInfo(passengerId){const p=db.prepare('SELECT loyaltyPoints,loyaltyLifetime FROM passengers WHERE id=?').get(passengerId);if(!p)return null;const st=db.prepare('SELECT * FROM settings WHERE id=1').get();const goal=st.loyaltyCouponPoints||100;return {points:p.loyaltyPoints||0,lifetime:p.loyaltyLifetime||0,level:loyaltyLevel(p.loyaltyLifetime||0),nextCouponAt:goal,missing:Math.max(0,goal-(p.loyaltyPoints||0)),couponCents:st.loyaltyCouponCents||1000,enabled:!!st.loyaltyEnabled,events:db.prepare('SELECT * FROM loyalty_events WHERE passengerId=? ORDER BY id DESC LIMIT 20').all(passengerId)};}
function awardLoyalty(ride){try{const st=db.prepare('SELECT * FROM settings WHERE id=1').get();if(!st.loyaltyEnabled)return null;if(db.prepare("SELECT id FROM loyalty_events WHERE rideId=? AND kind='earn'").get(ride.id))return loyaltyInfo(ride.passengerId);const pts=Math.max(1,Math.round((ride.fareCents/100)*(st.loyaltyPointsPerReal||1)));db.prepare('UPDATE passengers SET loyaltyPoints=COALESCE(loyaltyPoints,0)+?,loyaltyLifetime=COALESCE(loyaltyLifetime,0)+? WHERE id=?').run(pts,pts,ride.passengerId);db.prepare("INSERT INTO loyalty_events (passengerId,rideId,points,kind,label,createdAt) VALUES (?,?,?,'earn',?,?)").run(ride.passengerId,ride.id,pts,'Corrida #'+ride.id,now());let info=loyaltyInfo(ride.passengerId);const goal=st.loyaltyCouponPoints||100;if(info.points>=goal){const code='FID'+crypto.randomBytes(3).toString('hex').toUpperCase();db.prepare("INSERT INTO coupons (code,kind,value,ownerType,ownerId,createdAt) VALUES (?,'fixed',?,'passenger',?,?)").run(code,st.loyaltyCouponCents||1000,ride.passengerId,now());db.prepare('UPDATE passengers SET loyaltyPoints=loyaltyPoints-? WHERE id=?').run(goal,ride.passengerId);db.prepare("INSERT INTO loyalty_events (passengerId,rideId,points,kind,label,createdAt) VALUES (?,?,?,'coupon',?,?)").run(ride.passengerId,ride.id,-goal,'Cupom '+code,now());notify('passenger',ride.passengerId,'Você ganhou o cupom de fidelidade '+code+'!');info={...loyaltyInfo(ride.passengerId),couponCode:code};}return {...info,earned:pts};}catch(e){console.error('loyalty',e.message);return null;}}
function co2ForRide(ride,driver){const electric=driver&&driver.electric;const kg=electric?ride.distanceKm*0.02:ride.distanceKm*0.12;return {co2Kg:+kg.toFixed(2),electric:!!electric,savedKg:electric?+(ride.distanceKm*0.10).toFixed(2):0,note:electric?'Veículo elétrico (estimativa)':'Estimativa média de carro a combustão'};}
const kalmanState=new Map();
function kalmanSmooth(driverId,lat,lng,accuracyM){const prev=kalmanState.get(driverId);const acc=Math.max(5,Math.min(200,+accuracyM||15));if(!prev){const v={lat,lng,p:acc*acc,at:Date.now()};kalmanState.set(driverId,v);return {lat,lng,accuracyM:acc};}const dt=Math.max(.1,(Date.now()-prev.at)/1000);const jumpM=haversineKm(prev.lat,prev.lng,lat,lng)*1000;const q=(jumpM>300?80:18)*dt;const pPred=prev.p+q*q;const r=acc*acc;const k=jumpM>200?.92:Math.max(.8,Math.min(.97,pPred/(pPred+r)));const out={lat:prev.lat+k*(lat-prev.lat),lng:prev.lng+k*(lng-prev.lng),p:(1-k)*pPred,at:Date.now()};kalmanState.set(driverId,out);return {lat:out.lat,lng:out.lng,accuracyM:Math.round(Math.sqrt(out.p))};}
async function snapToRoad(lat,lng){try{const r=await fetch(`https://router.project-osrm.org/nearest/v1/driving/${lng},${lat}?number=1`,{signal:AbortSignal.timeout(3500)});const j=await r.json();const w=j.waypoints&&j.waypoints[0];if(w&&w.location)return {lat:w.location[1],lng:w.location[0],distanceM:w.distance??null,source:'osrm-nearest'};}catch{}return {lat,lng,distanceM:null,source:'gps'};}
function assistantAnswer({role,userId,question,rideId}){const q=cleanText(question,500).toLowerCase();const ride=rideId?db.prepare('SELECT * FROM rides WHERE id=?').get(toInt(rideId)):null;const driver=ride&&ride.driverId?db.prepare('SELECT name,carModel,plate,lat,lng FROM drivers WHERE id=?').get(ride.driverId):null;let answer,action=null,escalated=false;
 if(/onde|motorista|chegando|demora/.test(q))answer=ride?(driver?`Seu motorista ${driver.name} (${driver.carModel}, placa ${driver.plate}) está a caminho. Status atual: ${ride.status}. Acompanhe o carrinho no mapa.`:'Ainda estamos procurando um motorista para você. Assim que aceitar, o carrinho aparece no mapa.'):'Abra uma corrida ativa para eu acompanhar o motorista em tempo real.';
 else if(/cancel/.test(q)){answer='Você pode cancelar na tela da corrida. Nos primeiros minutos é grátis; depois pode haver taxa para compensar o motorista. Quer que eu abra a opção de cancelamento?';action='cancel';}
 else if(/preço|preco|valor|quanto|custa|dinâmico|dinamico/.test(q))answer=ride?`O preço fechado desta corrida é ${BRL(ride.fareCents)} para ${Number(ride.distanceKm).toFixed(1)} km. Ele não muda depois da confirmação, salvo espera longa no embarque.`:'O preço aparece fechado antes de confirmar: base + quilômetros + dinâmico da região − cupom.';
 else if(/código|codigo|pin|embarque/.test(q))answer='O código de embarque aparece na sua tela. Fale os 4 dígitos ao motorista só quando estiver no carro certo, conferindo a placa.';
 else if(/pag|pix|cartão|cartao|dinheiro|saldo/.test(q))answer='Aceitamos Pix, dinheiro, cartão registrado e Saldo Via. Na carteira você recarrega, vê cupons e pontos de fidelidade.';
 else if(/entrega|encomenda|pacote/.test(q)){answer='Use Via Entregas: informe coleta, destino, tamanho e peso. Você recebe código de coleta e código de entrega.';action='delivery';}
 else if(/segurança|seguranca|emergência|emergencia|perigo/.test(q)){answer='Toque no escudo azul durante a corrida para compartilhar ao vivo ou ligar 190/192 com os dados da viagem na tela.';action='safety';}
 else if(/humano|atendente|suporte|reclama/.test(q)){answer='Vou registrar para o suporte humano responder. Descreva o problema na próxima mensagem ou use a central de ajuda.';escalated=true;action='support';}
 else answer='Posso ajudar com: onde está o motorista, preço, cancelamento, código de embarque, pagamento, entregas e segurança. Pergunte de um jeito simples.';
 db.prepare('INSERT INTO assistant_logs (role,userId,question,answer,escalated,createdAt) VALUES (?,?,?,?,?,?)').run(role||'passenger',toInt(userId)||null,cleanText(question,500),answer,escalated?1:0,now());
 if(escalated)db.prepare('INSERT INTO support_messages (senderRole,senderId,text,createdAt) VALUES (?,?,?,?)').run(role||'passenger',toInt(userId),cleanText(question,1000),now());
 return {answer,action,escalated,faqs:['Onde está meu motorista?','Quanto custa?','Como cancelo?','Como funciona a entrega?','Segurança da viagem']};}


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
function publicDriver(d) { if (!d) return d; const { passwordHash, ...r } = d; return { ...r, vehicle: activeVehicleFor(d), vehicles: driverVehicles(d.id) }; }
function publicPassenger(p) { if (!p) return p; const { passwordHash, resetToken, resetExpires, ...r } = p; return r; }
function publicSettings(s) { if (!s) return s; const { adminPasswordHash, weatherJson, weatherFetchedAt, ...r } = s; return { ...r, adminPasswordSet: !!adminPasswordHash }; }

function saveUpload(file, maxBytes = 2*1024*1024) {
  if (!file || !file.dataBase64) return null;
  const mime = String(file.mimeType || 'image/jpeg').toLowerCase();
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null;
  const raw = String(file.dataBase64).replace(/^data:[^,]+,/, '');
  if (raw.length > Math.ceil(maxBytes*4/3)+100) return null;
  let buf; try { buf = Buffer.from(raw, 'base64'); } catch { return null; }
  if (!buf.length || buf.length > maxBytes) return null;
  const okMagic = mime.includes('png') ? buf.subarray(0,4).equals(Buffer.from([137,80,78,71]))
    : mime.includes('webp') ? buf.subarray(0,4).toString()==='RIFF'
    : buf[0]===0xff && buf[1]===0xd8;
  if (!okMagic) return null;
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  return '/uploads/' + name;
}
function avatarFromBody(b){const url=saveUpload(b.photo||b.avatar||b.image, 350*1024);if((b.photo||b.avatar||b.image)&&!url)return {error:'Foto inválida ou maior que 350 KB depois de comprimida.'};return {url};}
function haversineKm(aLat, aLng, bLat, bLng) {
  const R = 6371, dLa = (bLat - aLat) * Math.PI / 180, dLo = (bLng - aLng) * Math.PI / 180;
  const la1 = aLat * Math.PI / 180, la2 = bLat * Math.PI / 180;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Rota de rua real via OSRM (grátis). Fallback: linha reta * 1,3.
// v9: instruções passo a passo (steps) + rotas alternativas do OSRM.
function maneuverInstruction(step) {
  const m = (step && step.maneuver) || {};
  const type = m.type || 'continue', mod = m.modifier || '';
  const street = step && step.name ? step.name : '';
  const dirs = { left:'à esquerda', right:'à direita', 'slight left':'levemente à esquerda',
    'slight right':'levemente à direita', 'sharp left':'fechado à esquerda',
    'sharp right':'fechado à direita', straight:'em frente', uturn:'faça o retorno' };
  let text;
  if (type === 'depart') text = 'Siga' + (street ? ' pela ' + street : ' em frente');
  else if (type === 'arrive') text = 'Você chegou ao destino';
  else if (type === 'roundabout' || type === 'rotary') text = 'Na rotatória, pegue a saída indicada' + (street ? ' para ' + street : '');
  else if (type === 'merge') text = 'Entre na via' + (street ? ' ' + street : '');
  else if (type === 'fork') text = 'Mantenha-se ' + (dirs[mod] || 'em frente') + (street ? ' na ' + street : '');
  else if (type === 'end of road') text = 'No fim da rua, vire ' + (dirs[mod] || 'em frente') + (street ? ' na ' + street : '');
  else if (type === 'new name' || type === 'continue') text = 'Continue' + (street ? ' pela ' + street : ' em frente');
  else text = 'Vire ' + (dirs[mod] || 'em frente') + (street ? ' na ' + street : '');
  return text;
}
function normalizeSteps(route) {
  const legs = (route && route.legs) || [];
  const steps = [];
  for (const leg of legs) for (const st of (leg.steps || [])) {
    steps.push({ instruction: maneuverInstruction(st), street: st.name || '',
      distanceM: Math.round(st.distance || 0), durationSec: Math.round(st.duration || 0),
      maneuverType: st.maneuver ? st.maneuver.type : null,
      modifier: st.maneuver ? (st.maneuver.modifier || null) : null,
      location: st.maneuver && st.maneuver.location ? { lng: st.maneuver.location[0], lat: st.maneuver.location[1] } : null });
  }
  return steps;
}
function fallbackSteps(fromLat, fromLng, toLat, toLng, distanceKm) {
  return [
    { instruction:'Siga em direção ao destino', street:'', distanceM:Math.round(distanceKm*1000), durationSec:Math.round(distanceKm/28*3600), maneuverType:'depart', modifier:'straight', location:{lat:fromLat,lng:fromLng} },
    { instruction:'Você chegou ao destino', street:'', distanceM:0, durationSec:0, maneuverType:'arrive', modifier:null, location:{lat:toLat,lng:toLng} }
  ];
}
async function osrmRoutes(points, alternatives) {
  const coords = points.map(pt => pt.lng + ',' + pt.lat).join(';');
  const alt = alternatives && points.length === 2 ? '&alternatives=3' : '';
  const url = 'https://router.project-osrm.org/route/v1/driving/' + coords + '?overview=full&geometries=geojson&steps=true' + alt;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('OSRM ' + res.status);
  const j = await res.json();
  if (!j.routes || !j.routes.length) throw new Error('sem rota');
  return j.routes.map((r, i) => ({ id:'alt-' + i, label: i === 0 ? 'Mais rápida' : 'Alternativa ' + i,
    source:'osrm', distanceKm:+(r.distance/1000).toFixed(3),
    durationMin:Math.max(1, Math.round(r.duration/60)), durationSec:Math.round(r.duration),
    geometry:r.geometry, steps:normalizeSteps(r) }));
}
async function streetRoute(fromLat, fromLng, toLat, toLng) {
  try {
    const routes = await osrmRoutes([{lat:fromLat,lng:fromLng},{lat:toLat,lng:toLng}], false);
    return routes[0];
  } catch {
    // Fallback: linha reta entre os pontos — a geometria NUNCA volta null,
    // senão o mapa fica sem a linha da rota quando o OSRM falha.
    const km = haversineKm(fromLat, fromLng, toLat, toLng) * 1.3;
    return { source: 'estimativa', distanceKm: km, durationMin: Math.max(1, Math.round(km / 28 * 60)),
      geometry: { type: 'LineString', coordinates: [[fromLng, fromLat], [toLng, toLat]] },
      steps: fallbackSteps(fromLat, fromLng, toLat, toLng, km) };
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
async function streetRouteMulti(points, alternatives) {
  if (!points || points.length < 2) return { source:'estimativa', distanceKm:0, durationMin:1, geometry:{ type:'LineString', coordinates:(points||[]).map(p=>[p.lng,p.lat]) }, steps:[], alternatives:[] };
  try {
    const routes = await osrmRoutes(points, alternatives);
    return { ...routes[0], alternatives: routes };
  } catch {
    let km=0; for (let i=1;i<points.length;i++) km += haversineKm(points[i-1].lat,points[i-1].lng,points[i].lat,points[i].lng)*1.3;
    const a=points[0], b=points[points.length-1];
    const one = { source:'estimativa', distanceKm:km, durationMin:Math.max(1,Math.round(km/28*60)),
      geometry:{ type:'LineString', coordinates:points.map(p=>[p.lng,p.lat]) },
      steps: fallbackSteps(a.lat,a.lng,b.lat,b.lng,km) };
    return { ...one, alternatives:[{ id:'alt-0', label:'Mais rápida', ...one }] };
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
  const weatherNow = cachedWeatherSync();
  const rainSug = rainSurgeSuggestedFor(weatherNow, st);
  // Chuva só vira preço se o admin ligou rainSurgeEnabled, e nunca acima do teto.
  if (st.rainSurgeEnabled && weatherNow.isRaining)
    target = Math.max(target, Math.min(Math.max(100, st.rainSurgeMaxMultiplier || 150), rainSug));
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
  return { multiplier, demand, supply, active: multiplier>100, cellKey:key, targetMultiplier:target, rainSurgeSuggested:rainSug, rainSurgeEnabled:!!st.rainSurgeEnabled, rainFactor:weatherNow.demandFactor, isRaining:!!weatherNow.isRaining, weather:weatherSummary(weatherNow) };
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

// ---- v9: embarque inteligente, previsão IA, risco/antifraude, resumo admin ----
async function pickupSuggestions(lat, lng) {
  const out = [];
  try {
    const url = `https://router.project-osrm.org/nearest/v1/driving/${lng},${lat}?number=3`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error('OSRM nearest ' + res.status);
    const j = await res.json();
    (j.waypoints || []).forEach((w, i) => {
      const wLat = w.location[1], wLng = w.location[0];
      const walkM = Math.round(haversineKm(lat, lng, wLat, wLng) * 1000);
      out.push({ id:'pickup-' + i, lat:wLat, lng:wLng, street:w.name || 'rua próxima',
        label:(w.name ? 'Na ' + w.name : 'Ponto na rua mais próxima') + (walkM > 15 ? ' — ande ' + walkM + ' m' : ' — você já está no ponto'),
        walkingM:walkM, walkingMin:Math.max(0, Math.round(walkM / 80)),
        guidance: walkM > 15 ? 'Encontre-me aqui: caminhe ' + walkM + ' m até o ponto verde no mapa.' : 'Encontre-me aqui: fique no ponto verde, na calçada.' });
    });
  } catch {}
  if (!out.length) {
    // Reserva honesta: ponto atual + esquinas aproximadas ao redor.
    const dLat = 0.00045, dLng = 0.0005;
    [[0,0,'Você está no ponto'],[dLat,dLng,'Esquina próxima (nordeste)'],[-dLat,dLng,'Esquina próxima (sudeste)']].forEach(([a,b,label],i) => {
      const wLat = lat + a, wLng = lng + b;
      const walkM = Math.round(haversineKm(lat,lng,wLat,wLng)*1000);
      out.push({ id:'pickup-' + i, lat:wLat, lng:wLng, street:'', label:label + (walkM>15?' — ande '+walkM+' m':''), walkingM:walkM,
        walkingMin:Math.max(0,Math.round(walkM/80)), guidance:'Encontre-me aqui: fique no ponto verde, na calçada.' });
    });
  }
  return out.slice(0,3);
}
function computeRideRisk({ passenger, distanceKm, payment, thirdPartyName, at }) {
  const reasons = []; let score = 5;
  const when = at ? new Date(at) : new Date();
  const hour = when.getHours();
  const accountAgeDays = passenger && passenger.createdAt ? (Date.now() - new Date(passenger.createdAt)) / 86400000 : 0;
  const pastRides = passenger ? db.prepare("SELECT COUNT(*) c FROM rides WHERE passengerId=? AND status='completed'").get(passenger.id).c : 0;
  if (accountAgeDays < 1 && pastRides === 0) { score += 30; reasons.push('conta nova sem corridas concluídas'); }
  else if (pastRides === 0) { score += 15; reasons.push('primeira corrida da conta'); }
  if (hour >= 22 || hour < 5) { score += 20; reasons.push('horário de madrugada/noite'); }
  if (distanceKm >= 25) { score += 20; reasons.push('corrida longa (' + Number(distanceKm).toFixed(0) + ' km)'); }
  else if (distanceKm >= 15) { score += 10; reasons.push('corrida acima da média'); }
  if ((payment || 'pix') === 'cash') { score += 15; reasons.push('pagamento em dinheiro'); }
  if (thirdPartyName) { score += 10; reasons.push('corrida para outra pessoa'); }
  if (passenger && passenger.flagged) { score += 35; reasons.push('conta sinalizada pelo admin'); }
  score = Math.max(0, Math.min(100, score));
  const level = score >= 70 ? 'alto' : score >= 40 ? 'médio' : 'baixo';
  return { score, level, reasons, extraPinRequired: score >= 70,
    note: score >= 70 ? 'Risco alto: código de embarque obrigatório e admin alertado.' : 'Código de embarque padrão.' };
}
function forecastDemand(opts = {}) {
  const lat = opts.lat != null ? +opts.lat : null, lng = opts.lng != null ? +opts.lng : null;
  const stF = getSettingsRow();
  const weatherF = cachedWeatherSync();
  const rainFactor = stF.rainDemandEnabled ? (weatherF.demandFactor || 1) : 1;
  const rainSugF = rainSurgeSuggestedFor(weatherF, stF);
  const nowDate = new Date(); const curHour = nowDate.getHours();
  const byHour = {};
  for (const r of db.prepare("SELECT CAST(strftime('%H',createdAt) AS INTEGER) hour, COUNT(*) rides, COALESCE(AVG(fareCents),0) avgFare FROM rides GROUP BY hour").all())
    byHour[r.hour] = r;
  const totalHist = Object.values(byHour).reduce((a,r)=>a+r.rides,0);
  const cell = lat != null && lng != null ? cellKey(lat,lng) : null;
  const cellHist = cell ? db.prepare("SELECT fromLat,fromLng FROM rides WHERE date(createdAt)>=date('now','-30 days')").all().filter(r=>cellKey(r.fromLat,r.fromLng)===cell).length : 0;
  const zones = surgeZones();
  const next3Hours = [0,1,2].map(off => {
    const h = (curHour + off) % 24;
    const hist = byHour[h] ? byHour[h].rides : 0;
    // Sem histórico suficiente, usa curva típica de cidade pequena (picos 7-9h, 11-13h, 17-20h, noite sex/sáb).
    const typical = (h>=7&&h<=9)?0.75:(h>=11&&h<=13)?0.65:(h>=17&&h<=20)?0.9:(h>=21||h<=1)?0.45:0.25;
    const baseExpected = totalHist >= 10 ? Math.max(0, Math.round(hist * 0.7 + typical * 2)) : Math.round(typical * 6);
    const hourRainFactor = 1 + (rainFactor - 1) * (off === 0 ? 1 : off === 1 ? 0.7 : 0.4);
    const expected = Math.round(baseExpected * hourRainFactor);
    const surge = zones.length ? Math.max(...zones.map(z=>z.multiplier)) : 100;
    let expectedSurge = off === 0 ? surge : Math.max(100, Math.round(100 + (surge-100) * Math.pow(0.55, off) + (typical>0.8?15:0)));
    if (off === 0 && stF.rainSurgeEnabled && weatherF.isRaining)
      expectedSurge = Math.max(expectedSurge, Math.min(Math.max(100, stF.rainSurgeMaxMultiplier || 150), rainSugF));
    return { hour:h, label:String(h).padStart(2,'0') + 'h', expectedRides:expected, rainFactor:+hourRainFactor.toFixed(2),
      demandLevel: expected>=5?'alta':expected>=3?'média':'baixa', expectedSurgeMultiplier:expectedSurge,
      surgeLabel:(expectedSurge/100).toFixed(2).replace('.',',')+'x',
      avgFareCents: byHour[h] ? Math.round(byHour[h].avgFare) : null };
  });
  const best = zones.slice().sort((a,b)=>(b.multiplier-a.multiplier)||(b.demand-a.demand))[0] || null;
  const bestZone = best ? { ...best, expectedSurgeMultiplier:best.multiplier,
    recommendation: best.multiplier > 100
      ? 'Onde ganhar mais agora: zona ' + best.label + ' (' + best.demand + ' pedidos / ' + best.supply + ' online). Reposicione para lá.'
      : 'Sem dinâmico agora. Fique perto do Centro e dos pontos de maior movimento.' } : null;
  let goalOptimizer = null;
  if (opts.driverId) {
    const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+opts.driverId);
    if (drv) {
      const today = db.prepare("SELECT COALESCE(SUM(fareCents),0) s, COUNT(*) c FROM rides WHERE driverId=? AND status='completed' AND date(completedAt)=date('now')").get(drv.id);
      const avgRide = db.prepare("SELECT COALESCE(AVG(fareCents),0) a FROM rides WHERE status='completed'").get().a || 1500;
      const remaining = Math.max(0, (drv.goalCents||20000) - today.s);
      const ridesNeeded = remaining ? Math.max(1, Math.ceil(remaining / Math.max(500, avgRide))) : 0;
      goalOptimizer = { goalCents:drv.goalCents||20000, earnedTodayCents:today.s, ridesToday:today.c,
        remainingCents:remaining, avgRideCents:Math.round(avgRide), ridesNeeded,
        hoursNeeded:+(ridesNeeded * 0.45).toFixed(1),
        text: remaining ? 'Faltam ' + BRL(remaining) + ' para a meta: cerca de ' + ridesNeeded + ' corrida(s) (~' + (ridesNeeded*0.45).toFixed(1).replace('.',',') + ' h no ritmo médio).' : 'Meta do dia batida. Bom trabalho!' };
    }
  }
  const curSurge = lat != null ? surgeInfo(lat,lng) : surgeInfo();
  const surgeHint = curSurge.multiplier > 100 ? {
    multiplier:curSurge.multiplier, label:(curSurge.multiplier/100).toFixed(2).replace('.',',')+'x',
    expectedDecayMin: curSurge.demand > curSurge.supply + 2 ? 15 : 8,
    text:'Preço dinâmico ' + (curSurge.multiplier/100).toFixed(2).replace('.',',') + 'x agora. Melhor hora pra pedir: esperar ~' + (curSurge.demand > curSurge.supply + 2 ? 15 : 8) + ' min tende a baixar o preço, se não tiver pressa.'
  } : { multiplier:100, label:'1,00x', expectedDecayMin:0, text:'Sem preço dinâmico agora — boa hora para pedir.' };
  return { generatedAt:now(), currentHour:curHour, cellKey:cell, cellHistory30d:cellHist,
    next3Hours, zones, bestZone, recommendation: bestZone ? bestZone.recommendation : null,
    goalOptimizer, surgeHint, weather:weatherSummary(weatherF), rainFactor,
    rainSurgeSuggested:rainSugF, rainSurgeEnabled:!!stF.rainSurgeEnabled,
    activeIncentives:activeIncentives(lat,lng),
    basis: totalHist >= 10 ? 'histórico de pedidos por hora/zona + dinâmico atual' : 'curva típica de demanda + dinâmico atual (histórico ainda pequeno)' };
}
function adminDailySummary() {
  const today = db.prepare(`SELECT COUNT(*) rides,
    SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) completed,
    SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) cancelled,
    COALESCE(SUM(CASE WHEN status='completed' THEN fareCents ELSE 0 END),0) revenueCents,
    COALESCE(SUM(CASE WHEN status='completed' THEN commissionCents ELSE 0 END),0) commissionCents,
    COALESCE(AVG(CASE WHEN responseMs IS NOT NULL THEN responseMs END),0) avgResponseMs
    FROM rides WHERE date(createdAt)=date('now')`).get();
  const match = db.prepare("SELECT AVG((julianday(o.createdAt)-julianday(r.createdAt))*86400) avgSec, COUNT(*) n FROM offers o JOIN rides r ON r.id=o.rideId WHERE o.kind IN ('dispatch','batch') AND date(r.createdAt)=date('now')").get();
  const zones = surgeZones().filter(z=>z.multiplier>100);
  const alerts = db.prepare("SELECT * FROM safety_alerts WHERE date(createdAt)=date('now') ORDER BY id DESC LIMIT 20").all();
  const fraud = db.prepare("SELECT * FROM fraud_flags WHERE status='open' ORDER BY id DESC LIMIT 20").all();
  const riskRides = db.prepare("SELECT id,passengerId,driverId,status,fareCents,payment,riskScore,riskLevel,riskReasonsJson,fromLabel,toLabel,createdAt FROM rides WHERE riskScore>=40 ORDER BY riskScore DESC, id DESC LIMIT 20").all()
    .map(r=>({ ...r, riskReasons:(()=>{try{return JSON.parse(r.riskReasonsJson||'[]');}catch{return[];}})() }));
  const topDrivers = db.prepare(`SELECT d.id,d.name,d.plate,COUNT(r.id) rides,COALESCE(SUM(r.fareCents),0) revenueCents
    FROM drivers d LEFT JOIN rides r ON r.driverId=d.id AND r.status='completed' AND date(r.completedAt)=date('now')
    GROUP BY d.id ORDER BY revenueCents DESC, rides DESC LIMIT 5`).all();
  const anomalies = [];
  if (today.rides && today.cancelled / today.rides > 0.3) anomalies.push('Cancelamentos acima de 30% hoje (' + today.cancelled + '/' + today.rides + ').');
  if (match.avgSec != null && match.avgSec > 60) anomalies.push('Tempo médio de match alto: ' + Math.round(match.avgSec) + 's.');
  if (alerts.length) anomalies.push(alerts.length + ' alerta(s) de segurança hoje.');
  if (fraud.length) anomalies.push(fraud.length + ' sinal(is) antifraude aberto(s) (ex.: GPS impossível).');
  if (riskRides.some(r=>r.riskLevel==='alto')) anomalies.push('Corrida(s) de risco alto aguardando atenção.');
  const summaryText = 'Resumo do dia: ' + today.rides + ' corrida(s), ' + (today.completed||0) + ' concluída(s), faturamento ' + BRL(today.revenueCents||0) +
    ', match médio ' + (match.avgSec!=null?Math.round(match.avgSec)+'s':'—') + ', ' + zones.length + ' zona(s) com dinâmico, ' +
    alerts.length + ' alerta(s) de segurança e ' + fraud.length + ' sinal(is) antifraude.';
  return { date:new Date().toISOString().slice(0,10), rides:today.rides, completed:today.completed||0,
    reviewSentiment:reviewSentiment(), weather:weatherSummary(),
    openIncidents:db.prepare("SELECT COUNT(*) c FROM incidents WHERE status IN ('open','escalated')").get().c,
    pendingIdentityReviews:db.prepare("SELECT COUNT(*) c FROM identity_reviews WHERE status='pending'").get().c,
    cancelled:today.cancelled||0, revenueCents:today.revenueCents||0, commissionCents:today.commissionCents||0,
    avgMatchSec:match.avgSec!=null?+Number(match.avgSec).toFixed(1):null, matches:match.n,
    surgeZones:zones, safetyAlerts:alerts, fraudFlags:fraud, riskRides, topDrivers, anomalies, summaryText };
}
function detectGpsTeleport(driver, lat, lng) {
  if (!driver || driver.lat == null || driver.lng == null || !driver.posUpdatedAt) return null;
  const distKm = haversineKm(driver.lat, driver.lng, lat, lng);
  const dtSec = (Date.now() - new Date(driver.posUpdatedAt)) / 1000;
  if (dtSec <= 0 || dtSec > 300 || distKm < 0.5) return null;
  const impliedSpeedKmh = Math.round(distKm / (Math.max(dtSec, 1) / 3600));
  if (impliedSpeedKmh <= 180) return null;
  const detail = 'GPS impossível: ' + distKm.toFixed(1) + ' km em ' + (dtSec < 1 ? 'menos de 1s' : Math.round(dtSec) + 's') + ' (~' + impliedSpeedKmh + ' km/h). Possível localização falsa/teleporte.';
  const recent = db.prepare("SELECT id FROM fraud_flags WHERE driverId=? AND kind='gps_teleport' AND createdAt>=datetime('now','-10 minutes')").get(driver.id);
  let flag = null;
  if (!recent) {
    const r = db.prepare("INSERT INTO fraud_flags (driverId,kind,detail,lat,lng,createdAt) VALUES (?,?,?,?,?,?)")
      .run(driver.id,'gps_teleport',detail,lat,lng,now());
    flag = { id:Number(r.lastInsertRowid), driverId:driver.id, kind:'gps_teleport', detail, lat, lng, impliedSpeedKmh, distanceKm:+distKm.toFixed(2), dtSec:Math.round(dtSec), createdAt:now() };
    const active = db.prepare("SELECT * FROM rides WHERE driverId=? AND status IN ('accepted','arrived','in_progress') ORDER BY id DESC").get(driver.id);
    if (active) { try { safetyAlert(active,'gps_teleport',detail,lat,lng); } catch {} }
    emitEvent('admin',null,'safety',{ kind:'gps_teleport', driverId:driver.id, detail });
    logAdmin('antifraude-gps','motorista #' + driver.id + ': ' + detail);
  }
  return flag || { kind:'gps_teleport', detail, impliedSpeedKmh, alreadyFlagged:true };
}

// ETA ao vivo com cache curto (não martela o OSRM a cada poll de 2-3s).
const etaCache = new Map();
const tripGeoCache = new Map(); // geometria embarque->destino por corrida (v6)
async function etaTo(driver, targetLat, targetLng) {
  if (!driver || driver.lat == null || driver.lng == null) return null;
  const straightKm = haversineKm(driver.lat, driver.lng, targetLat, targetLng);
  const key = driver.id + ':' + Math.round(driver.lat*20000) + ':' + Math.round(driver.lng*20000) + ':' + targetLat.toFixed(4) + ':' + targetLng.toFixed(4);
  const hit = etaCache.get(key);
  if (hit && Date.now() - hit.at < 5000) return hit.value;
  let route;
  if (straightKm < 0.3) route = { source:'perto', distanceKm: straightKm, durationMin: Math.max(0,straightKm/15*60),
    geometry:{ type:'LineString', coordinates:[[driver.lng, driver.lat],[targetLng, targetLat]] }, steps:[{instruction:'Você está chegando ao ponto',distanceM:Math.round(straightKm*1000),maneuver:'arrive'}] };
  else route = await streetRoute(driver.lat, driver.lng, targetLat, targetLng);
  const etaF = etaFactorForHour().factor;
  const etaMinFloat = route.source === 'perto' ? 0 : Math.max(0, (route.durationMin || route.distanceKm / 28 * 60) * etaF);
  const value = { distanceKm:+route.distanceKm.toFixed(3), distanceM:Math.round(route.distanceKm*1000),
    etaMin: Math.max(route.distanceKm < 0.05 ? 0 : 1, Math.round(etaMinFloat)), etaMinFloat:+etaMinFloat.toFixed(1),
    geometry: route.geometry, source: route.source, steps: route.steps || [],
    heading: driver.heading != null ? driver.heading : Math.round(bearingDeg(driver.lat, driver.lng, targetLat, targetLng)), etaFactor: etaF };
  etaCache.set(key, { at: Date.now(), value });
  if (etaCache.size > 500) etaCache.clear();
  return value;
}
function driverRating(driverId) {
  const r = db.prepare("SELECT COALESCE(AVG(ratingDriver),0) avg, COUNT(ratingDriver) n FROM rides WHERE driverId=? AND ratingDriver IS NOT NULL").get(driverId);
  return { avg:+Number(r.avg).toFixed(1), count:r.n };
}

// v20: payload ao vivo compartilhado entre /api/rides/:id/live (apps) e
// /api/share/:code (página pública /acompanhar). No share, sem código de
// embarque, sem alertas de segurança e sem risco — só o que quem acompanha vê.
async function livePayload(ride, opts) {
  const share = !!(opts && opts.share);
  const driverRow = ride.driverId ? db.prepare('SELECT * FROM drivers WHERE id=?').get(ride.driverId) : null;
  const stops = (()=>{ try { return JSON.parse(ride.stopsJson||'[]'); } catch { return []; } })();
  let target = null, eta = null, state = ride.status;
  if (driverRow && ['accepted','arrived'].includes(ride.status)) { target = { lat:ride.fromLat, lng:ride.fromLng, label:ride.fromLabel, kind:'pickup' }; eta = await etaTo(driverRow, target.lat, target.lng); }
  else if (driverRow && ride.status === 'in_progress') {
    target = { lat:ride.toLat, lng:ride.toLng, label:ride.toLabel, kind:'destination', nextStop: stops[0] || null };
    eta = await etaTo(driverRow, target.lat, target.lng);
  }
  if (ride.status === 'accepted' && eta && eta.distanceM <= 300) state = 'arriving';
  else if (ride.status === 'accepted') state = 'enroute';
  else if (ride.status === 'arrived') state = 'arrived';
  else if (ride.status === 'in_progress') state = 'in_progress';
  else if (['requesting','offers'].includes(ride.status)) state = 'searching';
  else if (ride.status === 'completed') state = 'completed';
  else if (ride.status === 'cancelled') state = 'cancelled';
  const totalKm = ride.distanceKm || 0;
  const progressPct = ride.status === 'in_progress' && eta && totalKm > 0 ? Math.max(0, Math.min(100, Math.round((1 - eta.distanceKm/totalKm)*100))) : (ride.status==='completed'?100:0);
  const arrivalAt = eta ? new Date(Date.now() + eta.etaMinFloat*60000).toISOString() : null;
  const rating = driverRow ? driverRating(driverRow.id) : null;
  let tripGeometry = null;
  if (['accepted','arrived','in_progress','completed'].includes(ride.status)) {
    const tk = ride.id + ':' + ride.fromLat + ',' + ride.fromLng + '>' + ride.toLat + ',' + ride.toLng;
    if (!tripGeoCache.has(tk)) {
      const tr = await streetRoute(ride.fromLat, ride.fromLng, ride.toLat, ride.toLng);
      tripGeoCache.set(tk, tr.geometry);
      if (tripGeoCache.size > 200) tripGeoCache.clear();
    }
    tripGeometry = tripGeoCache.get(tk);
  }
  const rideOut = { id:ride.id, status:ride.status, state, fareCents:ride.fareCents, distanceKm:ride.distanceKm, durationMin:ride.durationMin,
    fromLabel:ride.fromLabel, toLabel:ride.toLabel, fromLat:ride.fromLat, fromLng:ride.fromLng, toLat:ride.toLat, toLng:ride.toLng,
    payment:ride.payment, categoryName:(db.prepare('SELECT name FROM categories WHERE id=?').get(ride.categoryId)||{}).name||'Econômico',
    stops, surgeMultiplier:ride.surgeMultiplier||100, shareCode:ride.shareCode, acceptedAt:ride.acceptedAt, arrivedAt:ride.arrivedAt,
    completedAt:ride.completedAt||null, cancelledAt:ride.cancelledAt||null };
  if (!share) Object.assign(rideOut, { boardingCode:ride.boardingCode, assistanceFlag:ride.assistanceFlag||null,
    entranceNote:ride.entranceNote||null, riskLevel:ride.riskLevel||'baixo', safetyMode:!!ride.safetyMode,
    safetyNote:ride.safetyNote||null, autoShare:!!ride.safetyMode });
  return {
    ride: rideOut,
    driver: driverRow ? { id:driverRow.id, name:driverRow.name, carModel:driverRow.carModel, plate:driverRow.plate,
      photoUrl:driverRow.photoUrl, carPhotoUrl:driverRow.carPhotoUrl||null, vehicle: activeVehicleFor(driverRow),
      lat:driverRow.lat, lng:driverRow.lng, heading:driverRow.heading, speedKmh:driverRow.speedKmh,
      posUpdatedAt:driverRow.posUpdatedAt, online:driverRow.online,
      rating:rating.avg, ratingsCount:rating.count } : null,
    etaMin: eta ? eta.etaMin : null, etaMinFloat: eta ? eta.etaMinFloat : null,
    distanceKm: eta ? eta.distanceKm : null, distanceM: eta ? eta.distanceM : null,
    heading: eta ? eta.heading : (driverRow ? driverRow.heading : null),
    target, routeGeometry: eta ? eta.geometry : null, routeSource: eta ? eta.source : null,
    navigation: share ? null : (eta ? { steps: eta.steps || [], nextStep: (eta.steps || [])[0] || null,
      instruction: eta.steps && eta.steps[0] ? eta.steps[0].instruction : null,
      distanceToTurnM: eta.steps && eta.steps[0] ? eta.steps[0].distanceM : null,
      speedKmh: driverRow ? driverRow.speedKmh : null,
      speedLimitKmh: (db.prepare('SELECT speedAlertKmh FROM settings WHERE id=1').get() || {}).speedAlertKmh ?? 80 } : null),
    tripGeometry, leg: target ? target.kind : null,
    progressPct, arrivalAt, serverNow: now(), etaFactor: eta ? eta.etaFactor : etaFactorForHour().factor,
    arrivingAlert: !!(eta && eta.distanceM <= 300 && ride.status==='accepted'),
    waitingSince: ride.arrivedAt || null,
    waitingElapsedSec: ride.arrivedAt && ride.status==='arrived' ? Math.max(0,Math.round((Date.now()-new Date(ride.arrivedAt))/1000)) : null,
    safetyAlerts: share ? [] : db.prepare('SELECT * FROM safety_alerts WHERE rideId=? ORDER BY id DESC LIMIT 10').all(ride.id),
    shareUrl: '/acompanhar/' + ride.shareCode
  };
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
  let score=100 - etaMin*6 + (st.rating-4)*8 + st.acceptanceRate*0.12 - st.cancellationRate*0.25 + direction*5 + Math.min(10,st.idleMin/6) + (d.queueJoinedAt?8:0);
  let safetyBonus=0, completedRides=0;
  if(ride.safetyMode){
    completedRides=db.prepare("SELECT COUNT(*) c FROM rides WHERE driverId=? AND status='completed'").get(d.id).c;
    // Modo segurança: peso extra p/ avaliação + experiência + identidade verificada.
    safetyBonus=+(Math.min(12,completedRides*0.5)+(st.rating-4)*6+(d.identityVerified?5:0)).toFixed(2);
    score+=safetyBonus;
  }
  return { driver:d, driverId:d.id, distanceKm:+km.toFixed(2), roadKm:+roadKm.toFixed(2), etaMin:+etaMin.toFixed(1),
    score:+score.toFixed(2), rating:st.rating, acceptanceRate:Math.round(st.acceptanceRate),
    cancellationRate:Math.round(st.cancellationRate), direction:+direction.toFixed(2), idleMin:Math.round(st.idleMin),
    safetyBonus, completedRides };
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
    if(ride.kind!=='delivery'&&d.acceptedCategories){ try{const ac=JSON.parse(d.acceptedCategories); if(Array.isArray(ac)&&ac.length&&!ac.map(Number).includes(Number(ride.categoryId))) return false;}catch{} }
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
    distanceKm:cand.distanceKm, etaMin:cand.etaMin, score:cand.score, fareCents:ride.fareCents,
    safetyMode:!!ride.safetyMode, safetyNote:ride.safetyNote||null,
    prediction:predictOffer(cand.driver,ride), incentive:incentiveForRide(ride) };
  const reason=`score ${cand.score}: ETA ${cand.etaMin} min (${cand.distanceKm} km), avaliação ${cand.rating}, aceitação ${cand.acceptanceRate}%, cancelamento ${cand.cancellationRate}%, direção ${cand.direction}, ocioso ${cand.idleMin} min, anel ${ringKm} km`
    +(ride.safetyMode?`, modo segurança: bônus ${cand.safetyBonus||0} (${cand.completedRides||0} corridas concluídas)`:'');
  if(ride.safetyNote) notify('driver',cand.driverId,'Segurança: '+ride.safetyNote);
  try{ db.prepare('INSERT INTO match_log (rideId,driverId,score,etaMin,distanceKm,ringKm,reason,candidatesJson,createdAt) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(ride.id,cand.driverId,cand.score,cand.etaMin,cand.distanceKm,ringKm,reason,JSON.stringify([cand].map(({driver,...x})=>x)),now()); }catch{}
  emitEvent('driver',cand.driverId,'offer',{rideId:ride.id,offerId:offer.id,fareCents:ride.fareCents,fromLabel:ride.fromLabel,toLabel:ride.toLabel,score:cand.score,etaMin:cand.etaMin,safetyMode:!!ride.safetyMode,safetyNote:ride.safetyNote||null,prediction:offer.prediction});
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
    const longStopSec=ride.safetyMode?120:180; // RideCheck mais sensível no modo segurança
    const deviationKm=ride.safetyMode?1.5:2.5;
    if (stoppedForSec != null && +stoppedForSec > longStopSec && distDest > 0.3) {
      const a=safetyAlert(ride,'long_stop','Parada longa inesperada durante a viagem (>'+Math.round(longStopSec/60)+' min fora do destino).',lat,lng); if(a)alerts.push(a);
    }
    const w=stopWatch.get(ride.id);
    if(moving===false&&distDest>0.3){
      if(!w||haversineKm(lat,lng,w.lat,w.lng)>0.1) stopWatch.set(ride.id,{lat,lng,since:Date.now()});
      else if(Date.now()-w.since>longStopSec*1000){ const a=safetyAlert(ride,'long_stop','Parada longa inesperada durante a viagem (>'+Math.round(longStopSec/60)+' min fora do destino).',lat,lng); if(a)alerts.push(a); }
    } else if(moving) stopWatch.delete(ride.id);
    // Desvio grande: distância ao destino muito maior que a viagem restante esperada
    // e longe da linha embarque->destino (aproximação por distância aos extremos).
    const tripKm=haversineKm(ride.fromLat,ride.fromLng,ride.toLat,ride.toLng);
    const offRoute=haversineKm(lat,lng,ride.fromLat,ride.fromLng)+distDest-tripKm;
    if(offRoute>deviationKm&&distDest>1){ const a=safetyAlert(ride,'route_deviation','Desvio grande da rota esperada.',lat,lng); if(a)alerts.push(a); }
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

// ---- v12: clima (Open-Meteo, sem chave), chat seguro, fadiga, manutenção,
// ops IA, personalização. Tudo com fallback honesto: clima nunca derruba a API. ----
function getSettingsRow(){ return db.prepare('SELECT * FROM settings WHERE id=1').get() || {}; }
const WEATHER_URL='https://api.open-meteo.com/v1/forecast?latitude=-23.2833&longitude=-47.6722&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,weather_code,wind_speed_10m&hourly=precipitation_probability,precipitation,temperature_2m,weather_code&forecast_days=2&timezone=America%2FSao_Paulo';
let weatherCache=null; // {data, atMs, ttlMs}
let lastWeatherAttemptMs=0;
function weatherConditionLabel(code){
  const c=Number(code);
  if(c===0)return 'Céu limpo'; if(c===1)return 'Predominantemente limpo'; if(c===2)return 'Parcialmente nublado';
  if(c===3)return 'Nublado'; if(c===45||c===48)return 'Neblina';
  if(c>=51&&c<=55)return 'Garoa'; if(c===56||c===57)return 'Garoa congelante';
  if(c>=61&&c<=65)return 'Chuva'; if(c===66||c===67)return 'Chuva congelante';
  if(c>=71&&c<=77)return 'Neve'; if(c>=80&&c<=82)return 'Pancadas de chuva';
  if(c===85||c===86)return 'Pancadas de neve'; if(c>=95)return 'Tempestade';
  return 'Tempo instável';
}
function isRainCode(code){ const c=Number(code); return (c>=51&&c<=67)||(c>=80&&c<=82)||c>=95; }
function rainSurgeSuggestedFor(w, st){
  st=st||getSettingsRow(); const cap=Math.max(100,Math.min(300,toInt(st.rainSurgeMaxMultiplier,150)||150));
  if(!w) return 100;
  let sug=100;
  if(w.isRaining) sug=125+Math.min(25,Math.round((w.rainMm||0)*10));
  else if(w.rainSoon&&(w.rainProbability||0)>=70) sug=115;
  else if(w.rainSoon&&(w.rainProbability||0)>=50) sug=110;
  return Math.min(cap,sug);
}
function buildWeather(raw, source){
  // Aceita o formato Open-Meteo ou um mock já no formato do contrato.
  if(raw&&raw.current==null&&(raw.tempC!=null||raw.condition!=null||raw.isRaining!=null)){
    const w={ source:source||'open-meteo', cached:false, city:'Boituva/SP',
      tempC:raw.tempC??null, feelsC:raw.feelsC??raw.tempC??null, humidity:raw.humidity??null,
      windKmh:raw.windKmh??null, rainMm:raw.rainMm??0, rainProbability:raw.rainProbability??0,
      weatherCode:raw.weatherCode??(raw.isRaining?61:0),
      condition:raw.condition||weatherConditionLabel(raw.weatherCode??(raw.isRaining?61:0)),
      isRaining:!!raw.isRaining, rainSoon:!!(raw.rainSoon||raw.isRaining),
      fetchedAt:raw.fetchedAt||now(), forecastNextHours:Array.isArray(raw.forecastNextHours)?raw.forecastNextHours:[] };
    w.demandFactor=raw.demandFactor!=null?Math.max(1,Math.min(1.5,+raw.demandFactor)):weatherDemandFactor(w);
    return finishWeather(w);
  }
  const cur=(raw&&raw.current)||{}; const hourly=(raw&&raw.hourly)||{};
  const times=hourly.time||[];
  let idx=0;
  if(cur.time){ const prefix=String(cur.time).slice(0,13); const found=times.findIndex(t=>String(t).slice(0,13)===prefix); if(found>=0)idx=found; }
  const probAt=i=>{ const v=(hourly.precipitation_probability||[])[i]; return v==null?null:+v; };
  const rainAt=i=>{ const v=(hourly.precipitation||[])[i]; return v==null?0:+v; };
  const forecastNextHours=[];
  for(let i=idx;i<Math.min(times.length,idx+6);i++){
    forecastNextHours.push({ hour:String(times[i]).slice(11,16), time:times[i],
      tempC:(hourly.temperature_2m||[])[i]??null, rainProbability:probAt(i), rainMm:rainAt(i),
      weatherCode:(hourly.weather_code||[])[i]??null,
      condition:weatherConditionLabel((hourly.weather_code||[])[i]) });
  }
  const rainMm=+(cur.rain??cur.precipitation??0)||0;
  const isRaining=rainMm>0.1||isRainCode(cur.weather_code);
  const next3=forecastNextHours.slice(0,3);
  const rainSoon=isRaining||next3.some(h=>(h.rainProbability||0)>=60||(h.rainMm||0)>0.2);
  const w={ source:source||'open-meteo', cached:false, city:'Boituva/SP',
    tempC:cur.temperature_2m??null, feelsC:cur.apparent_temperature??null,
    humidity:cur.relative_humidity_2m??null, windKmh:cur.wind_speed_10m??null,
    rainMm, rainProbability:probAt(idx)??(isRaining?90:0), weatherCode:cur.weather_code??null,
    condition:weatherConditionLabel(cur.weather_code), isDay:cur.is_day==null?null:!!cur.is_day,
    isRaining, rainSoon, fetchedAt:now(), forecastNextHours };
  w.demandFactor=weatherDemandFactor(w);
  return finishWeather(w);
}
function weatherDemandFactor(w){
  let f=1;
  if(w.isRaining) f+=0.25+Math.min(0.15,(w.rainMm||0)*0.05);
  else if((w.rainProbability||0)>=70||w.rainSoon&&(w.rainProbability||0)>=60) f+=0.20;
  else if((w.rainProbability||0)>=50) f+=0.12;
  else if((w.rainProbability||0)>=30) f+=0.06;
  return +Math.max(1,Math.min(1.5,f)).toFixed(2);
}
function finishWeather(w){
  const st=getSettingsRow();
  w.rainFactor=w.demandFactor;
  w.rainSurgeSuggested=rainSurgeSuggestedFor(w,st);
  w.rainSurgeEnabled=!!st.rainSurgeEnabled;
  w.alert=w.isRaining?(w.rainMm>=2.5||Number(w.weatherCode)>=95
      ?'Chuva forte em Boituva: demanda sobe e o trânsito fica lento. Dirija com cuidado.'
      :'Chovendo em Boituva: a procura por corridas tende a aumentar.')
    :w.rainSoon?'Chuva a caminho nas próximas horas em Boituva: a demanda pode subir.':null;
  return w;
}
function fallbackWeather(reason){
  return finishWeather({ source:'fallback', cached:false, stale:true, city:'Boituva/SP',
    tempC:null, feelsC:null, humidity:null, windKmh:null, rainMm:0, rainProbability:0,
    weatherCode:null, condition:'Sem dados do tempo', isRaining:false, rainSoon:false,
    demandFactor:1, fetchedAt:now(), forecastNextHours:[], alert:null,
    note:'Clima indisponível agora'+(reason?' ('+reason+')':'')+'; previsão segue sem o fator de chuva.' });
}
function mockWeather(){
  if(process.env.VIA_WEATHER_OFFLINE==='1') return null;
  const raw=process.env.VIA_WEATHER_MOCK_JSON; if(!raw) return null;
  try{ return buildWeather(JSON.parse(raw),'open-meteo'); }catch{ return null; }
}
function cachedWeatherSync(){
  if(process.env.VIA_WEATHER_OFFLINE==='1') return fallbackWeather('modo offline');
  const mock=mockWeather(); if(mock) return {...mock,cached:true};
  if(weatherCache) return {...weatherCache.data,cached:true,stale:Date.now()-weatherCache.atMs>weatherCache.ttlMs};
  try{
    const st=getSettingsRow();
    if(st.weatherJson){ const w=JSON.parse(st.weatherJson); const at=st.weatherFetchedAt?new Date(st.weatherFetchedAt).getTime():0;
      weatherCache={data:w,atMs:at||Date.now(),ttlMs:15*60000};
      return {...w,cached:true,stale:Date.now()-weatherCache.atMs>weatherCache.ttlMs}; }
  }catch{}
  maybeRefreshWeather();
  return fallbackWeather('ainda sem leitura');
}
function maybeRefreshWeather(){
  if(process.env.VIA_WEATHER_OFFLINE==='1'||process.env.VIA_WEATHER_MOCK_JSON) return;
  if(Date.now()-lastWeatherAttemptMs<5*60000) return;
  getWeather({}).catch(()=>{});
}
async function getWeather(opts={}){
  try{
    if(process.env.VIA_WEATHER_OFFLINE==='1') return fallbackWeather('modo offline');
    const mock=mockWeather(); if(mock){ const wasCached=!!weatherCache&&weatherCache.mock; weatherCache={data:mock,atMs:Date.now(),ttlMs:15*60000,mock:true}; return {...mock,cached:wasCached||!!opts.fromCache}; }
    const fresh=weatherCache&&Date.now()-weatherCache.atMs<weatherCache.ttlMs;
    if(fresh&&!opts.refresh) return {...weatherCache.data,cached:true};
    if(opts.refresh&&weatherCache&&Date.now()-lastWeatherAttemptMs<60000)
      return {...weatherCache.data,cached:true,refreshRateLimited:true};
    lastWeatherAttemptMs=Date.now();
    const r=await fetch(WEATHER_URL,{signal:AbortSignal.timeout(6000),headers:{'User-Agent':'Via/12.0'}});
    if(!r.ok) throw new Error('Open-Meteo '+r.status);
    const w=buildWeather(await r.json(),'open-meteo');
    weatherCache={data:w,atMs:Date.now(),ttlMs:15*60000};
    try{ db.prepare('UPDATE settings SET weatherJson=?,weatherFetchedAt=? WHERE id=1').run(JSON.stringify(w),w.fetchedAt); }catch{}
    return {...w,cached:false};
  }catch(e){
    if(weatherCache) return {...weatherCache.data,cached:true,stale:true};
    const fb=fallbackWeather('falha na consulta');
    weatherCache={data:fb,atMs:Date.now(),ttlMs:5*60000}; // cache negativo curto
    return fb;
  }
}
function weatherSummary(w){
  w=w||cachedWeatherSync();
  return { source:w.source, city:w.city, tempC:w.tempC, condition:w.condition, isRaining:!!w.isRaining,
    rainSoon:!!w.rainSoon, rainMm:w.rainMm, rainProbability:w.rainProbability,
    demandFactor:w.demandFactor, rainFactor:w.demandFactor,
    rainSurgeSuggested:w.rainSurgeSuggested??rainSurgeSuggestedFor(w), alert:w.alert||null,
    cached:!!w.cached, stale:!!w.stale, fetchedAt:w.fetchedAt };
}
// ---- chat seguro: contato fora do app / toxicidade (PT, sem acento) ----
function normalizePt(t){ return String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); }
function analyzeChat(text, opts={}){
  const raw=String(text||''); const t=normalizePt(raw); const kinds=[]; const reasons=[];
  const contactPatterns=[
    [/\b[\w.+-]+@[\w-]+\.[\w.]+\b/,'e-mail'],
    [/\b(?:\+?55[\s-]?)?(?:\(?\d{2}\)?[\s-]?)?(?:9[\s-]?\d{4}|\d{4})[-\s]\d{4}\b/,'telefone'],
    [/\b\d{10,11}\b/,'telefone'], [/\b9\d{8}\b/,'telefone'],
    [/\b(whatsapp|whats|zap|wa\.me|telegram|instagram|insta)\b/,'app de contato'],
    [/\b(meu|me passa|passa o|passa seu|manda seu|qual seu|qual o seu)\b[^.]{0,24}\b(numero|telefone|celular|contato|zap|whats)\b/,'pedido de contato'],
    [/\bme chama\b[^.]{0,20}\b(fora|zap|whats|numero|telefone)\b/,'chamar fora do app'],
    [/@[a-z0-9_.]{3,}\b/,'perfil em rede social'],
  ];
  let contactInfo=false;
  for(const [re,label] of contactPatterns){ if(re.test(t)||re.test(raw.toLowerCase())){ contactInfo=true; reasons.push('compartilhamento de contato ('+label+')'); break; } }
  const threat=/\b(vou te matar|te mato|vou te pegar|te pego na|vou te bater|te quebro|ameaca|se cuida que|sei onde voce mora|vou atras de voce)\b/;
  const harassment=/\b(manda foto|manda nudes|nudes|gostosa|gostoso|delicia|quer sair comigo|passa seu endereco|onde voce mora)\b/;
  const toxic=/\b(idiota|imbecil|otario|burro|lixo|vagabund[oa]|puta|filho da puta|vai se foder|se fode|cala a boca|retardad[oa]|merda|porra|caralho|desgracad[oa]|miseravel|nojento|escroto|babaca|palhaco)\b/;
  const isThreat=threat.test(t), isHarassment=harassment.test(t), isToxic=toxic.test(t)||isThreat||isHarassment;
  if(contactInfo)kinds.push('contact_info');
  if(isThreat){kinds.push('threat');reasons.push('ameaça');}
  if(isHarassment){kinds.push('harassment');reasons.push('assédio');}
  if(isToxic&&!isThreat&&!isHarassment){kinds.push('toxic');reasons.push('linguagem ofensiva');}
  const flagged=kinds.length>0;
  return { flagged, kinds, kind:kinds[0]||null, reasons, contactInfo, toxic:isToxic,
    threat:isThreat, harassment:isHarassment, preAccept:!!opts.preAccept,
    warning:!flagged?null:contactInfo&&opts.preAccept
      ?'Por segurança, não compartilhe telefone, WhatsApp ou e-mail antes do início da viagem. Use o chat do Via.'
      :'Mensagem sinalizada: mantenha o respeito no chat do Via. O admin foi avisado.' };
}
function recordChatFlag(ride,messageId,senderRole,senderId,analysis){
  try{
    const r=db.prepare('INSERT INTO chat_flags (rideId,messageId,senderRole,senderId,kind,reason,createdAt) VALUES (?,?,?,?,?,?,?)')
      .run(ride?ride.id:null,messageId||null,senderRole||null,senderId||null,analysis.kind||'flagged',analysis.reasons.join('; '),now());
    emitEvent('admin',null,'safety',{kind:'chat_'+(analysis.kind||'flagged'),rideId:ride?ride.id:null,detail:analysis.reasons.join('; ')});
    logAdmin('chat-sinalizado','corrida #'+(ride?ride.id:'-')+': '+analysis.reasons.join('; '));
    return Number(r.lastInsertRowid);
  }catch{ return null; }
}
function reviewSentiment(){
  const rows=db.prepare("SELECT ratingDriver,ratingComment FROM rides WHERE ratingComment IS NOT NULL AND TRIM(ratingComment)<>''").all();
  const pos=/\b(otimo|excelente|muito bom|bom|boa|rapido|pontual|educado|gentil|limpo|confortavel|seguro|recomendo|perfeito|maravilha|top|show|atencioso|cuidadoso)\b/;
  const neg=/\b(ruim|pessimo|horrivel|lento|atrasado|grosso|mal educado|sujo|perigoso|demorou|demora|cancelou|nunca mais|reclamo|problema|medo|assustador)\b/;
  let positive=0,negative=0,neutral=0; const recent=[];
  for(const r of db.prepare("SELECT id,ratingDriver,ratingComment,completedAt FROM rides WHERE ratingComment IS NOT NULL AND TRIM(ratingComment)<>'' ORDER BY id DESC LIMIT 20").all()){
    const t=normalizePt(r.ratingComment); const s=pos.test(t)&&!neg.test(t)?'positive':neg.test(t)&&!pos.test(t)?'negative':'neutral';
    recent.push({rideId:r.id,rating:r.ratingDriver,comment:r.ratingComment,sentiment:s,completedAt:r.completedAt});
  }
  for(const r of rows){ const t=normalizePt(r.ratingComment);
    if(pos.test(t)&&!neg.test(t))positive++; else if(neg.test(t)&&!pos.test(t))negative++; else neutral++; }
  const agg=db.prepare('SELECT COALESCE(AVG(ratingDriver),0) avg,COUNT(ratingDriver) n FROM rides WHERE ratingDriver IS NOT NULL').get();
  const total=rows.length;
  return { positive,negative,neutral,total,comments:total,
    positivePct:total?Math.round(positive/total*100):0, negativePct:total?Math.round(negative/total*100):0,
    avgRating:+Number(agg.avg).toFixed(2), ratingsCount:agg.n, recent,
    basis:'palavras-chave PT nos comentários + nota média (sem IA externa)' };
}
// ---- previsão de aceite/cancelamento por histórico (logística simples) ----
function predictOffer(driver, ride){
  const driverId=driver&&typeof driver==='object'?driver.id:driver;
  const d=driver&&typeof driver==='object'?driver:db.prepare('SELECT * FROM drivers WHERE id=?').get(driverId);
  if(!d||!ride) return null;
  const st=driverMatchStats(d.id);
  const offersTotal=db.prepare('SELECT COUNT(*) c FROM offers WHERE driverId=?').get(d.id).c;
  const acceptance=offersTotal?st.acceptanceRate:70;
  const pickupKm=d.lat!=null?haversineKm(d.lat,d.lng,ride.fromLat,ride.fromLng)*1.3:5;
  const farePerKm=ride.distanceKm>0?ride.fareCents/ride.distanceKm:800;
  const completed=db.prepare("SELECT COUNT(*) c FROM rides WHERE driverId=? AND status='completed'").get(d.id).c;
  let logit=-0.1+(acceptance-70)/28-st.cancellationRate/22-pickupKm*0.16+(farePerKm-800)/900+(st.rating-4.5)*0.7;
  if(ride.safetyMode&&completed>=10)logit+=0.25;
  const acceptancePct=Math.max(5,Math.min(97,Math.round(100/(1+Math.exp(-logit)))));
  const cancellationRiskPct=Math.max(1,Math.min(90,Math.round(3+st.cancellationRate*0.7+Math.max(0,pickupKm-3)*2+(acceptance<50?8:0))));
  const factors=[];
  factors.push(offersTotal?('aceitação histórica '+Math.round(acceptance)+'%'):'sem histórico de ofertas (base neutra)');
  factors.push('embarque a '+pickupKm.toFixed(1)+' km');
  factors.push('ganho de '+BRL(Math.round(farePerKm))+'/km');
  if(st.cancellationRate>=15)factors.push('cancelamento histórico '+Math.round(st.cancellationRate)+'%');
  if(completed>=10)factors.push(completed+' corridas concluídas');
  return { driverId:d.id, rideId:ride.id, acceptancePct, cancellationRiskPct,
    pickupKm:+pickupKm.toFixed(1), farePerKmCents:Math.round(farePerKm), factors };
}
// ---- fadiga / pausas ----
function fatigueInfo(driverId){
  const d=db.prepare('SELECT * FROM drivers WHERE id=?').get(driverId);
  if(!d) return null;
  const st=getSettingsRow();
  const warnHours=+(st.fatigueWarnHours??6), maxHours=+(st.fatigueMaxHours??12);
  const sessions=db.prepare('SELECT * FROM driver_online_sessions WHERE driverId=? ORDER BY startedAt').all(driverId)
    .map(x=>({start:new Date(x.startedAt).getTime(),end:x.endedAt?new Date(x.endedAt).getTime():Date.now(),open:!x.endedAt}));
  if(d.online&&d.onlineSince&&!sessions.some(x=>x.open))
    sessions.push({start:new Date(d.onlineSince).getTime(),end:Date.now(),open:true});
  const overlapHours=(fromMs,toMs)=>sessions.reduce((a,x)=>a+Math.max(0,Math.min(x.end,toMs)-Math.max(x.start,fromMs)),0)/3600000;
  const dayStart=new Date(); dayStart.setUTCHours(0,0,0,0);
  const todayHours=overlapHours(dayStart.getTime(),Date.now());
  const weekHours=overlapHours(Date.now()-7*86400000,Date.now());
  const weekly=[];
  for(let i=6;i>=0;i--){ const ds=new Date(dayStart.getTime()-i*86400000);
    weekly.push({date:ds.toISOString().slice(0,10),hours:+overlapHours(ds.getTime(),ds.getTime()+86400000).toFixed(2)}); }
  const activeBreak=db.prepare('SELECT * FROM driver_breaks WHERE driverId=? AND endedAt IS NULL ORDER BY id DESC').get(driverId);
  let continuousHours=0;
  if(d.online&&!activeBreak){
    let start=d.onlineSince?new Date(d.onlineSince).getTime():(sessions.filter(x=>x.open)[0]?.start||Date.now());
    // Encadeia sessões com intervalo curto (<30 min) como jornada contínua.
    const sorted=sessions.slice().sort((a,b)=>b.start-a.start);
    for(const x of sorted){ if(x.end<=start&&start-x.end<30*60000&&x.start<start) start=x.start; }
    if(d.lastBreakEndedAt) start=Math.max(start,new Date(d.lastBreakEndedAt).getTime());
    continuousHours=Math.max(0,(Date.now()-start)/3600000);
  }
  const warn=continuousHours>=warnHours, mustRest=continuousHours>=maxHours;
  return { driverId:d.id, online:!!d.online,
    continuousHours:+continuousHours.toFixed(2), todayHours:+todayHours.toFixed(2), weekHours:+weekHours.toFixed(2),
    warn, mustRest, warnHours, maxHours,
    break:{ active:!!activeBreak, startedAt:activeBreak?activeBreak.startedAt:null,
      minutes:activeBreak?Math.round((Date.now()-new Date(activeBreak.startedAt))/60000):0 },
    lastBreakEndedAt:d.lastBreakEndedAt||null, weekly,
    message:mustRest?'Limite de jornada atingido: faça uma pausa longa antes de voltar a dirigir.'
      :warn?'Você está há muitas horas dirigindo. Considere uma pausa em breve.'
      :activeBreak?'Pausa em andamento. Descanse e volte quando estiver bem.'
      :'Jornada dentro do limite. Continue dirigindo com segurança.' };
}
// ---- manutenção / lucro real ----
function maintenanceInfo(driverId){
  const d=db.prepare('SELECT * FROM drivers WHERE id=?').get(driverId);
  if(!d) return null;
  const st=getSettingsRow();
  const fuelPriceCents=d.fuelPriceCents??st.fuelPriceCents??589;
  const consumption=d.consumptionKmPerLiter??st.consumptionKmPerLiter??10;
  const odo=d.odometerKm||0;
  const item=(kind,label,interval,lastKm)=>{
    const nextDueKm=(lastKm||0)+interval; const kmRemaining=Math.round(nextDueKm-odo);
    return { kind,label,intervalKm:interval,lastKm:lastKm||0,nextDueKm,kmRemaining,
      overdue:kmRemaining<=0, dueSoon:kmRemaining>0&&kmRemaining<=500 };
  };
  const due=[ item('oil','Troca de óleo',st.maintenanceOilKm||10000,d.lastOilKm),
    item('tire','Pneus',st.maintenanceTireKm||40000,d.lastTireKm),
    item('brake','Freios',st.maintenanceBrakeKm||30000,d.lastBrakeKm),
    item('review','Revisão geral',st.maintenanceReviewKm||10000,d.lastReviewKm) ];
  if(d.lastReviewAt){ const days=Math.ceil((new Date(d.lastReviewAt).getTime()+365*86400000-Date.now())/86400000);
    due[3].daysRemaining=days; due[3].overdue=due[3].overdue||days<=0; due[3].dueSoon=due[3].dueSoon||(days>0&&days<=30); }
  const costs=db.prepare('SELECT * FROM vehicle_costs WHERE driverId=? ORDER BY id DESC LIMIT 50').all(driverId);
  const costsTotalCents=db.prepare('SELECT COALESCE(SUM(amountCents),0) s FROM vehicle_costs WHERE driverId=?').get(driverId).s;
  const totalKm=db.prepare("SELECT COALESCE(SUM(distanceKm),0) s FROM rides WHERE driverId=? AND status='completed'").get(driverId).s;
  const fuelPerKm=consumption>0?fuelPriceCents/consumption:0;
  const maintPerKm=totalKm>0?costsTotalCents/totalKm:0;
  const period=(sqlDate)=>{
    const r=db.prepare(`SELECT COUNT(*) rides,COALESCE(SUM(fareCents),0) gross,COALESCE(SUM(COALESCE(driverNetCents,fareCents-COALESCE(commissionCents,0))),0) net,COALESCE(SUM(distanceKm),0) km FROM rides WHERE driverId=? AND status='completed' AND ${sqlDate}`).get(driverId);
    const maint=db.prepare(`SELECT COALESCE(SUM(amountCents),0) s FROM vehicle_costs WHERE driverId=? AND ${sqlDate.replace(/completedAt/g,'createdAt')}`).get(driverId).s;
    const fuel=Math.round(r.km*fuelPerKm);
    const real=r.net-fuel-maint;
    return { rides:r.rides, grossCents:r.gross, netCents:r.net, km:+r.km.toFixed(1),
      fuelCostCents:fuel, maintenanceCostCents:maint, realProfitCents:real,
      perRideAvgCents:r.rides?Math.round(real/r.rides):0 };
  };
  const profit={ today:period("date(completedAt)=date('now')"),
    week:period("date(completedAt)>=date('now','-7 days')"),
    month:period("date(completedAt)>=date('now','-30 days')") };
  return { driverId:d.id, odometerKm:+odo.toFixed(1),
    lastOilKm:d.lastOilKm||0,lastTireKm:d.lastTireKm||0,lastBrakeKm:d.lastBrakeKm||0,
    lastReviewKm:d.lastReviewKm||0,lastReviewAt:d.lastReviewAt||null,
    fuelPriceCents, consumptionKmPerLiter:consumption, due,
    overdueCount:due.filter(x=>x.overdue).length, costs, costsTotalCents,
    costPerKmCents:Math.round(fuelPerKm+maintPerKm),
    fuelCostPerKmCents:Math.round(fuelPerKm), maintenanceCostPerKmCents:Math.round(maintPerKm),
    totalCompletedKm:+totalKm.toFixed(1), profit,
    note:'Lucro real = líquido das corridas − combustível estimado − custos lançados no período.' };
}
// ---- incentivos ops ----
function activeIncentives(lat,lng){
  const rows=db.prepare("SELECT * FROM ops_incentives WHERE active=1 AND expiresAt>? ORDER BY id DESC").all(now());
  return rows.map(x=>({ ...x,
    appliesHere:(lat==null||lng==null)?true:(x.cellKey?x.cellKey===cellKey(+lat,+lng)
      :(x.centerLat!=null?haversineKm(+lat,+lng,x.centerLat,x.centerLng)<=2:true)) }));
}
function incentiveForRide(ride){
  return activeIncentives(ride.fromLat,ride.fromLng).find(x=>x.appliesHere)||null;
}
function applyIncentiveOnComplete(ride){
  try{
    if(!ride.driverId) return null;
    if(db.prepare("SELECT id FROM transactions WHERE kind='incentive' AND rideId=?").get(ride.id)) return null;
    const inc=incentiveForRide(ride); if(!inc) return null;
    db.prepare('UPDATE drivers SET creditCents=creditCents+? WHERE id=?').run(inc.bonusCents,ride.driverId);
    db.prepare("INSERT INTO transactions (driverId,kind,amountCents,label,rideId,createdAt) VALUES (?,'incentive',?,?,?,?)")
      .run(ride.driverId,inc.bonusCents,'Incentivo '+(inc.zone||'zona')+' corrida #'+ride.id,ride.id,now());
    notify('driver',ride.driverId,'Incentivo de '+BRL(inc.bonusCents)+' creditado pela corrida na zona '+(inc.zone||'incentivada')+'.');
    return { incentiveId:inc.id, bonusCents:inc.bonusCents, zone:inc.zone };
  }catch(e){ console.error('incentive',e.message); return null; }
}
function autoPauseSuspicious(){
  const rows=db.prepare("SELECT driverId,COUNT(*) c FROM fraud_flags WHERE status='open' AND driverId IS NOT NULL GROUP BY driverId HAVING c>=3").all();
  const paused=[];
  for(const r of rows){
    const d=db.prepare('SELECT * FROM drivers WHERE id=?').get(r.driverId); if(!d)continue;
    const wasPaused=d.flagged&&!d.online;
    if(!wasPaused){
      db.prepare('UPDATE drivers SET flagged=1,online=0,onlineSince=NULL WHERE id=?').run(d.id);
      db.prepare('UPDATE driver_online_sessions SET endedAt=? WHERE driverId=? AND endedAt IS NULL').run(now(),d.id);
      notify('driver',d.id,'Sua conta foi pausada para revisão de segurança. Fale com o admin.');
      logAdmin('auto-pausa','motorista #'+d.id+' com '+r.c+' sinais antifraude abertos');
      emitEvent('admin',null,'safety',{kind:'auto_pause',driverId:d.id,detail:r.c+' sinais antifraude abertos'});
    }
    paused.push({driverId:d.id,name:d.name,openFlags:r.c,autoPaused:true,flagged:true,online:false});
  }
  return paused;
}
function opsData(){
  const paused=autoPauseSuspicious();
  const zones=surgeZones();
  const waiting=db.prepare("SELECT COUNT(*) c FROM rides WHERE status IN ('requesting','offers')").get().c;
  const online=db.prepare("SELECT COUNT(*) c FROM drivers WHERE status='approved' AND online=1").get().c;
  const st=getSettingsRow();
  let shortages=zones.filter(z=>z.demand>z.supply).map(z=>({ zone:z.cellKey, cellKey:z.cellKey,
    lat:z.lat,lng:z.lng,demand:z.demand,supply:z.supply,deficit:z.demand-z.supply,multiplier:z.multiplier }));
  if(!shortages.length&&waiting>online)
    shortages=[{zone:st.queueZoneName||'Centro de Boituva',cellKey:cellKey(st.queueLat,st.queueLng),
      lat:st.queueLat,lng:st.queueLng,demand:waiting,supply:online,deficit:waiting-online,multiplier:100}];
  const w=cachedWeatherSync();
  const suggestions=shortages.map((z,i)=>({ id:'ops-'+z.cellKey, type:'incentive', zone:z.zone, cellKey:z.cellKey,
    lat:z.lat,lng:z.lng, bonusCents:Math.min(2000,500+z.deficit*300),
    reason:z.deficit+' pedido(s) sem motorista suficiente na zona ('+z.demand+' demanda / '+z.supply+' online).',
    action:'Ativar bônus de '+BRL(Math.min(2000,500+z.deficit*300))+' por corrida concluída com embarque na zona, por 2 h.' }));
  if(!suggestions.length&&w.isRaining)
    suggestions.push({ id:'ops-chuva',type:'incentive',zone:st.queueZoneName||'Centro de Boituva',
      cellKey:cellKey(st.queueLat,st.queueLng),lat:st.queueLat,lng:st.queueLng,bonusCents:700,
      reason:'Chuva em Boituva: demanda tende a subir '+Math.round((w.demandFactor-1)*100)+'%.',
      action:'Ativar bônus de '+BRL(700)+' por corrida no Centro, por 2 h.' });
  const suspicious=[
    ...paused.map(x=>({type:'driver',...x})),
    ...db.prepare("SELECT * FROM fraud_flags WHERE status='open' ORDER BY id DESC LIMIT 20").all()
      .map(f=>({type:'fraud_flag',...f})),
    ...db.prepare("SELECT * FROM chat_flags WHERE status='open' ORDER BY id DESC LIMIT 20").all()
      .map(f=>({type:'chat_flag',...f})),
  ];
  const predictions=[];
  for(const o of db.prepare("SELECT o.driverId,o.rideId FROM offers o JOIN rides r ON r.id=o.rideId WHERE o.status='pending' ORDER BY o.id DESC LIMIT 10").all()){
    const ride=db.prepare('SELECT * FROM rides WHERE id=?').get(o.rideId);
    const pred=predictOffer(o.driverId,ride); if(pred)predictions.push(pred);
  }
  const briefing=(shortages.length
      ?'Falta motorista em '+shortages.length+' zona(s): '+shortages.map(z=>z.zone+' (déficit '+z.deficit+')').join(', ')+'. '
      :'Operação equilibrada agora: '+waiting+' pedido(s) aguardando e '+online+' motorista(s) online. ')
    +(w.isRaining?'Chovendo em Boituva (fator de demanda '+String(w.demandFactor).replace('.',',')+'x). ':'')
    +(paused.length?paused.length+' conta(s) pausada(s) automaticamente para revisão. ':'')
    +(suggestions.length?'Há '+suggestions.length+' sugestão(ões) de incentivo aguardando aprovação de 1 toque.':'Sem sugestão de incentivo no momento.');
  return { generatedAt:now(), waiting, driversOnline:online, shortages, suggestions, suspicious,
    autoPaused:paused, predictions, activeIncentives:activeIncentives(),
    weather:weatherSummary(w), reviewSentiment:reviewSentiment(),
    briefing, actions:suggestions.map(x=>x.action) };
}
// ---- personalização / notificações inteligentes ----
function smartNotifications(role,userId){
  const out=[]; const w=cachedWeatherSync();
  const push=(type,title,text,priority='normal',action=null)=>out.push({id:type+'-'+out.length,type,title,text,priority,action});
  if(w.isRaining) push('rain','Chuva em Boituva','Está chovendo: a demanda tende a subir e o trânsito fica mais lento.','high');
  else if(w.rainSoon) push('rain_soon','Chuva a caminho','Previsão de chuva nas próximas horas em Boituva.');
  if(role==='driver'){
    const d=db.prepare('SELECT * FROM drivers WHERE id=?').get(userId); if(!d)return out;
    if(d.lat!=null){ const sg=surgeInfo(d.lat,d.lng);
      if(sg.multiplier>100)push('surge','Preço dinâmico perto de você','Dinâmico de '+(sg.multiplier/100).toFixed(2).replace('.',',')+'x na sua zona agora.','high'); }
    const inc=activeIncentives(d.lat,d.lng).find(x=>x.appliesHere);
    if(inc)push('incentive','Incentivo ativo','Bônus de '+BRL(inc.bonusCents)+' por corrida com embarque em '+(inc.zone||'zona incentivada')+'.','high');
    const today=db.prepare("SELECT COALESCE(SUM(fareCents),0) s FROM rides WHERE driverId=? AND status='completed' AND date(completedAt)=date('now')").get(d.id).s;
    const goal=d.goalCents||20000;
    if(goal&&today>=goal*0.8&&today<goal)push('goal','Meta quase lá','Faltam '+BRL(goal-today)+' para bater sua meta de hoje.');
    if(goal&&today>=goal)push('goal','Meta batida','Você bateu a meta de '+BRL(goal)+' hoje. Bom trabalho!');
    if(d.docExpiry){ const days=Math.ceil((new Date(d.docExpiry)-Date.now())/86400000);
      if(days<=30)push('doc_expiring','Documento vencendo','Seu documento vence em '+days+' dia(s). Renove para não parar de dirigir.',days<=7?'high':'normal'); }
    const f=fatigueInfo(d.id);
    if(f&&f.mustRest)push('fatigue','Hora de descansar',f.message,'high','break');
    else if(f&&f.warn)push('fatigue','Pausa recomendada',f.message,'normal','break');
    const m=maintenanceInfo(d.id);
    if(m&&m.overdueCount)push('maintenance','Manutenção vencida',m.due.filter(x=>x.overdue).map(x=>x.label).join(', ')+' vencido(s) pelo odômetro.','high');
    if(d.recheckRequestedAt&&!d.identityVerified)push('identity','Verificação pedida','O admin pediu uma nova verificação de identidade. Envie a selfie no app.','high');
  } else if(role==='passenger'){
    const p=db.prepare('SELECT * FROM passengers WHERE id=?').get(userId); if(!p)return out;
    if(!p.safetyMode&&getSettingsRow().safetyModeEnabled)
      push('safety_mode','Modo segurança','Ative o modo segurança para código obrigatório, compartilhamento automático e motoristas mais experientes.');
    if(!p.verifiedBadge)push('identity','Verifique sua conta','Envie selfie/documento para ganhar o selo de passageiro verificado.');
    const sug=passengerSuggestions(p.id);
    if(sug&&sug.nextLikely)push('frequent','Destino frequente','Costuma ir para '+sug.nextLikely.label+' neste horário. Toque para pedir mais rápido.');
  }
  return out;
}
function passengerSuggestions(passengerId){
  const p=db.prepare('SELECT * FROM passengers WHERE id=?').get(passengerId); if(!p)return null;
  const frequentDestinations=db.prepare(`SELECT toLabel label,AVG(toLat) lat,AVG(toLng) lng,COUNT(*) times,MAX(createdAt) lastAt
    FROM rides WHERE passengerId=? AND toLabel<>'' GROUP BY toLabel ORDER BY times DESC,lastAt DESC LIMIT 8`).all(passengerId)
    .map(x=>({...x,lat:+Number(x.lat).toFixed(6),lng:+Number(x.lng).toFixed(6)}));
  const frequentTimes=db.prepare(`SELECT CAST(strftime('%H',createdAt) AS INTEGER) hour,COUNT(*) times
    FROM rides WHERE passengerId=? GROUP BY hour ORDER BY times DESC LIMIT 6`).all(passengerId)
    .map(x=>({...x,label:String(x.hour).padStart(2,'0')+'h'}));
  const favorites=db.prepare('SELECT * FROM favorites WHERE passengerId=? ORDER BY id').all(passengerId);
  const home=favorites.find(f=>/casa|lar|home/i.test(f.label))||null;
  const work=favorites.find(f=>/trabalho|servi[cç]o|empresa|work/i.test(f.label))||null;
  const hour=new Date().getHours();
  const atHour=db.prepare(`SELECT toLabel label,AVG(toLat) lat,AVG(toLng) lng,COUNT(*) times FROM rides
    WHERE passengerId=? AND toLabel<>'' AND CAST(strftime('%H',createdAt) AS INTEGER) BETWEEN ? AND ?
    GROUP BY toLabel ORDER BY times DESC LIMIT 1`).get(passengerId,Math.max(0,hour-1),Math.min(23,hour+1));
  const nextLikely=atHour?{label:atHour.label,lat:+Number(atHour.lat).toFixed(6),lng:+Number(atHour.lng).toFixed(6),times:atHour.times,basis:'destino frequente neste horário'}
    :(frequentDestinations[0]?{...frequentDestinations[0],basis:'destino mais frequente'}:null);
  return { passengerId:p.id, frequentDestinations, frequentTimes, favorites, home, work,
    nextLikely, safetyMode:!!p.safetyMode, verifiedBadge:!!p.verifiedBadge,
    smartNotifications:smartNotificationsBase('passenger',p.id) };
}
// Evita recursão suggestions<->smartNotifications: versão sem o item de destino.
function smartNotificationsBase(role,userId){
  if(role!=='passenger') return smartNotifications(role,userId);
  const out=[]; const w=cachedWeatherSync();
  if(w.isRaining)out.push({id:'rain',type:'rain',title:'Chuva em Boituva',text:'Está chovendo: a demanda tende a subir.',priority:'high',action:null});
  else if(w.rainSoon)out.push({id:'rain_soon',type:'rain_soon',title:'Chuva a caminho',text:'Previsão de chuva nas próximas horas.',priority:'normal',action:null});
  const p=db.prepare('SELECT * FROM passengers WHERE id=?').get(userId);
  if(p&&!p.safetyMode&&getSettingsRow().safetyModeEnabled)
    out.push({id:'safety_mode',type:'safety_mode',title:'Modo segurança',text:'Ative o modo segurança para código obrigatório e compartilhamento automático.',priority:'normal',action:null});
  if(p&&!p.verifiedBadge)
    out.push({id:'identity',type:'identity',title:'Verifique sua conta',text:'Envie selfie/documento para ganhar o selo de verificado.',priority:'normal',action:null});
  return out;
}
function driverShiftPlan(driverId){
  const d=db.prepare('SELECT * FROM drivers WHERE id=?').get(driverId); if(!d)return null;
  const byHour=db.prepare(`SELECT CAST(strftime('%H',createdAt) AS INTEGER) hour,COUNT(*) rides,
    COALESCE(AVG(fareCents),0) avgFareCents FROM rides GROUP BY hour`).all();
  const hist={}; for(const r of byHour)hist[r.hour]=r;
  const fc=forecastDemand({lat:d.lat,lng:d.lng,driverId:d.id});
  const hours=Array.from({length:24},(_,h)=>{
    const typical=(h>=7&&h<=9)?0.75:(h>=11&&h<=13)?0.65:(h>=17&&h<=20)?0.9:(h>=21||h<=1)?0.45:0.25;
    const score=(hist[h]?hist[h].rides:0)+typical*4+(fc.next3Hours.some(x=>x.hour===h)?2:0);
    return { hour:h,label:String(h).padStart(2,'0')+'h',score:+score.toFixed(1),
      historicalRides:hist[h]?hist[h].rides:0,avgFareCents:hist[h]?Math.round(hist[h].avgFareCents):null };
  });
  const bestHours=hours.slice().sort((a,b)=>b.score-a.score).slice(0,5).sort((a,b)=>a.hour-b.hour);
  let bestBlock=null;
  for(let start=0;start<20;start++){ const sum=hours.slice(start,start+4).reduce((a,x)=>a+x.score,0);
    if(!bestBlock||sum>bestBlock.score)bestBlock={startHour:start,endHour:start+4,score:+sum.toFixed(1)}; }
  const f=fatigueInfo(d.id);
  return { driverId:d.id, bestHours, hours,
    suggestedShift:{ ...bestBlock,
      label:String(bestBlock.startHour).padStart(2,'0')+'h às '+String(bestBlock.endHour).padStart(2,'0')+'h',
      text:'Melhor turno sugerido: '+String(bestBlock.startHour).padStart(2,'0')+'h às '+String(bestBlock.endHour).padStart(2,'0')+'h (histórico + previsão).' },
    forecast:fc, fatigue:f, goalOptimizer:fc.goalOptimizer,
    smartNotifications:smartNotifications('driver',d.id) };
}
function trustedContactsOf(passengerId){
  const p=db.prepare('SELECT trustedContactsJson FROM passengers WHERE id=?').get(passengerId);
  try{ return p?JSON.parse(p.trustedContactsJson||'[]'):[]; }catch{ return []; }
}
function emergencyInfoFor(ride,lat,lng){
  return { emergency:[{label:'Polícia',number:'190'},{label:'SAMU',number:'192'}],
    shareUrl:ride&&ride.shareCode?'/acompanhar/'+ride.shareCode:null,
    trustedContacts:ride?trustedContactsOf(ride.passengerId):[],
    location:(lat!=null&&lng!=null)?{lat:+lat,lng:+lng}
      :(ride?{lat:ride.fromLat,lng:ride.fromLng}:null),
    rideId:ride?ride.id:null };
}
function escalateIncident(incident){
  const ride=incident.rideId?db.prepare('SELECT * FROM rides WHERE id=?').get(incident.rideId):null;
  db.prepare("UPDATE incidents SET status='escalated',escalatedAt=? WHERE id=?").run(now(),incident.id);
  const detail='Incidente #'+incident.id+' escalado ('+(incident.role==='driver'?'motorista':'passageiro')+' #'+incident.userId+'): impacto '+(incident.peakG??'-')+'g, sem confirmação de segurança.';
  const alert=safetyAlert(ride,'crash_escalated',detail,incident.lat,incident.lng);
  emitEvent('admin',null,'safety',{kind:'crash_escalated',incidentId:incident.id,rideId:incident.rideId,detail});
  logAdmin('incidente-escalado',detail);
  if(ride){ const otherRole=incident.role==='driver'?'passenger':'driver';
    const otherId=incident.role==='driver'?ride.passengerId:ride.driverId;
    if(otherId)notify(otherRole,otherId,'Alerta de segurança na corrida #'+ride.id+': o admin foi acionado. Se precisar, ligue 190/192.'); }
  const info=emergencyInfoFor(ride,incident.lat,incident.lng);
  return { incident:db.prepare('SELECT * FROM incidents WHERE id=?').get(incident.id),
    alert, emergency:info, shareUrl:info.shareUrl,
    trustedContacts:info.trustedContacts, location:info.location };
}

// ---- HTTP helpers ----
function sendJson(res, code, obj) {
  if (res.writableEnded) return;
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options':'nosniff' });
  res.end(body);
}
function httpError(status,message){const e=new Error(message);e.status=status;e.expose=true;return e;}
function readBody(req, maxBytes = 3*1024*1024) {
  return new Promise((resolve, reject) => {
    let data = '', size=0, done=false, overflow=false;
    req.on('data', c => { size+=c.length; if (size > maxBytes) { overflow=true; data=''; if(size>12*1024*1024&&!done){done=true;reject(httpError(413,'Dados muito grandes.'));req.destroy();} return; } data += c; });
    req.on('end', () => { if(done)return; if(overflow)return reject(httpError(413,'Dados muito grandes. Reduza a foto e tente de novo.')); try { const j=data ? JSON.parse(data) : {}; if(!j||typeof j!=='object'||Array.isArray(j)) throw 0; resolve(j); } catch { reject(httpError(400,'JSON inválido.')); } });
    req.on('error', e => { if(!done) reject(e); });
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
function serveStatic(req, res, pathname) {
  let p = pathname === '/' ? '/index.html' : pathname;
  let decoded; try { decoded=decodeURIComponent(p); } catch { res.writeHead(400); return res.end('URL inválida'); }
  const file = path.resolve(PUBLIC, '.' + decoded);
  if (!(file===PUBLIC || file.startsWith(PUBLIC+path.sep)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (decoded.startsWith('/uploads/')) {
      const up = path.resolve(UPLOADS, '.' + decoded.slice('/uploads'.length));
      if (up.startsWith(UPLOADS+path.sep) && fs.existsSync(up) && !fs.statSync(up).isDirectory()) { res.writeHead(200, { 'Content-Type': MIME[path.extname(up)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options':'nosniff' }); return fs.createReadStream(up).pipe(res); }
    }
    res.writeHead(404); return res.end('não encontrado');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options':'nosniff' });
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
      html = html.replace(/\/app\.js\?v=\d+/g, '/app.js?v=23').replace(/\/styles\.css\?v=\d+/g, '/styles.css?v=23');
      html = html.replace('</head>', '<script>window.__VIA_APP__=' + JSON.stringify(cfg.app) + ';</script></head>');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(html);
    }
    const mAppSw = pathname.match(/^\/(passageiro|motorista|admin)\/sw\.js$/);
    if (method === 'GET' && mAppSw) {
      const appName = mAppSw[1];
      const shell = ['/' + appName, '/styles.css?v=23', '/app.js?v=23', '/manifest-' + appName + '.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];
      const sw = "// Service worker Via " + appName + " (escopo próprio, app instalável separado)\n"
        + "const CACHE='via-" + appName + "-v13';const SHELL=" + JSON.stringify(shell) + ";\n"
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
      const ride = db.prepare('SELECT id FROM rides WHERE shareCode=?').get(mTrack[1]);
      if (!ride) { res.writeHead(404, {'Content-Type':'text/html; charset=utf-8'}); return res.end('<h1>Via</h1><p>Este link de acompanhamento não existe.</p>'); }
      // v20: página profissional (mapa seguindo o carro, sheet Uber); mesmo
      // encerrada ela abre e mostra o resumo — quem expira é a API (410).
      let html = fs.readFileSync(path.join(PUBLIC, 'acompanhar.html'), 'utf8');
      html = html.replace(/__SHARE_CODE__/g, mTrack[1]);
      res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-cache' });
      return res.end(html);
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

    // v15: busca de endereço robusta. Causa raiz do "digito e não vai":
    // o Nominatim passou a bloquear o servidor (HTML "Access blocked"),
    // r.json() estourava e o cliente engolia o erro em silêncio.
    // Agora: Photon (OSM, sem chave, feito p/ autocomplete) como fonte
    // principal, Nominatim como reserva, cache curto e NUNCA 500 —
    // sem resultado devolve [] e o cliente mostra o aviso na tela.
    const geocodeCache = globalThis.__viaGeocodeCache || (globalThis.__viaGeocodeCache = new Map());
    const photonLabel = p => {
      const name = p.name || [p.street, p.housenumber].filter(Boolean).join(', ') || p.city || '';
      const rest = [p.street && p.name && p.street !== p.name ? p.street : null,
        p.district || p.locality, p.city, p.state].filter(Boolean);
      return { name, address: rest.join(', '), label: [name, ...rest].filter(Boolean).join(', ') };
    };
    async function geocodeSearch(q) {
      const mock = process.env.VIA_GEOCODE_MOCK_JSON;
      if (mock) { try { return JSON.parse(mock); } catch { return []; } }
      const key = q.toLowerCase();
      const hit = geocodeCache.get(key);
      if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.list;
      let list = [];
      try {
        const url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q + ' Boituva') +
          '&lat=-23.2833&lon=-47.6722&limit=8';
        const r = await fetch(url, { headers: { 'User-Agent': 'ViaBoituva/1.0 (app de corridas Boituva/SP)' }, signal: AbortSignal.timeout(8000) });
        if (r.ok) {
          const j = await r.json();
          list = (j.features || []).map(f => {
            const p = f.properties || {}, c = (f.geometry || {}).coordinates || [];
            const parts = photonLabel(p);
            return { name: parts.name, address: parts.address, label: parts.label, lat: +c[1], lng: +c[0] };
          }).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng) && x.label);
        }
      } catch {}
      if (!list.length) {
        try {
          const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=8&countrycodes=br&addressdetails=1&viewbox=-47.80,-23.20,-47.55,-23.38&bounded=0&q=${encodeURIComponent(q + ', Boituva, SP')}`,
            { headers: { 'User-Agent': 'ViaBoituva/1.0 (app de corridas Boituva/SP)', 'Referer': 'https://via-novo-production-91550f18.up.railway.app/' }, signal: AbortSignal.timeout(8000) });
          if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
            const j = await r.json();
            list = (Array.isArray(j) ? j : []).map(x => ({ name: String(x.display_name || '').split(',')[0], address: String(x.display_name || ''), label: x.display_name, lat: +x.lat, lng: +x.lon }))
              .filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng));
          }
        } catch {}
      }
      // Boituva primeiro, sem duplicados
      const seen = new Set();
      list = list.filter(x => { const k = x.label.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
        .sort((a, b) => (/boituva/i.test(b.label) ? 1 : 0) - (/boituva/i.test(a.label) ? 1 : 0)).slice(0, 8);
      geocodeCache.set(key, { at: Date.now(), list });
      if (geocodeCache.size > 300) geocodeCache.clear();
      return list;
    }
    async function reverseLabel(lat, lng) {
      const mock = process.env.VIA_GEOCODE_MOCK_JSON;
      if (mock) { try { const l = JSON.parse(mock); if (l[0]) return l[0].label; } catch {} }
      try {
        const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`,
          { headers: { 'User-Agent': 'ViaBoituva/1.0 (app de corridas Boituva/SP)' }, signal: AbortSignal.timeout(8000) });
        if (r.ok) {
          const j = await r.json();
          const f = (j.features || [])[0];
          if (f) return photonLabel(f.properties || {}).label || `${lat}, ${lng}`;
        }
      } catch {}
      try {
        const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
          { headers: { 'User-Agent': 'ViaBoituva/1.0 (app de corridas Boituva/SP)', 'Referer': 'https://via-novo-production-91550f18.up.railway.app/' }, signal: AbortSignal.timeout(8000) });
        if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
          const j = await r.json();
          if (j.display_name) return j.display_name;
        }
      } catch {}
      return `${(+lat).toFixed(5)}, ${(+lng).toFixed(5)}`;
    }
    // ---- geocodificação (Photon/OSM sem chave + reserva Nominatim) ----
    if (method === 'GET' && pathname === '/api/geocode') {
      if(!rateLimit(req,'geocode',60,60000))return sendJson(res,429,{error:'Muitas buscas. Aguarde um minuto.'});
      const q = cleanText(u.searchParams.get('q') || '',120);
      if (q.length < 3) return sendJson(res, 200, []);
      return sendJson(res, 200, await geocodeSearch(q));
    }
    if (method === 'GET' && pathname === '/api/reverse') {
      const lat = u.searchParams.get('lat'), lng = u.searchParams.get('lng'); if(!validLatLng(lat,lng))return sendJson(res,400,{error:'Coordenadas inválidas.'});
      return sendJson(res, 200, { label: await reverseLabel(lat, lng) });
    }
    if (method === 'GET' && pathname === '/api/route') {
      const fromLat=+u.searchParams.get('fromLat'), fromLng=+u.searchParams.get('fromLng'),
            toLat=+u.searchParams.get('toLat'), toLng=+u.searchParams.get('toLng');
      if (u.searchParams.get('alternatives') === '1') {
        const r = await streetRouteMulti([{lat:fromLat,lng:fromLng},{lat:toLat,lng:toLng}], true);
        const alternatives = (r.alternatives || []).map(a => ({ ...a,
          fareCents: Math.round(fareFor(a.distanceKm, toInt(u.searchParams.get('categoryId'),1)) * surgeInfo(fromLat,fromLng).multiplier / 100) }));
        return sendJson(res, 200, { ...r, alternatives });
      }
      const r = await streetRoute(fromLat, fromLng, toLat, toLng);
      return sendJson(res, 200, r);
    }
    // v9: navegação interna passo a passo (OSRM steps) + velocidade/alerta.
    if (method === 'GET' && pathname === '/api/navigation') {
      const fromLat=+u.searchParams.get('fromLat'), fromLng=+u.searchParams.get('fromLng'),
            toLat=+u.searchParams.get('toLat'), toLng=+u.searchParams.get('toLng');
      const r = await streetRoute(fromLat, fromLng, toLat, toLng);
      const st = db.prepare('SELECT speedAlertKmh FROM settings WHERE id=1').get();
      const steps = r.steps || [];
      return sendJson(res, 200, { source:r.source, distanceKm:r.distanceKm, durationMin:r.durationMin,
        geometry:r.geometry, steps, nextStep: steps[0] || null,
        speedLimitKmh: st?.speedAlertKmh ?? 80,
        note:'Instruções do OSRM/OpenStreetMap. Sem trânsito ao vivo (exige chave paga Google/Mapbox).' });
    }
    // v12: clima de Boituva (Open-Meteo sem chave, cache 15 min, nunca 500).
    if (method === 'GET' && pathname === '/api/weather') {
      if(!rateLimit(req,'weather',120,60000))return sendJson(res,429,{error:'Muitas consultas de clima. Aguarde um minuto.'});
      return sendJson(res, 200, await getWeather({ refresh:u.searchParams.get('refresh')==='1' }));
    }
    // v9: previsão de demanda/ganhos + recomendação de zona + dica de surge.
    if (method === 'GET' && pathname === '/api/forecast') {
      await getWeather({}); // aquece o cache p/ o fator de chuva entrar na previsão
      return sendJson(res, 200, forecastDemand({
        lat: u.searchParams.get('lat'), lng: u.searchParams.get('lng'),
        driverId: u.searchParams.get('driverId') }));
    }
    // v9: embarque inteligente (ponto na rua/esquina + caminhada).
    if (method === 'GET' && pathname === '/api/pickup-suggestions') {
      const lat=+u.searchParams.get('lat'), lng=+u.searchParams.get('lng');
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return sendJson(res, 400, { error:'Informe lat/lng.' });
      return sendJson(res, 200, { suggestions: await pickupSuggestions(lat,lng) });
    }

    // ---- v19: catálogo + veículos do motorista ----
    if (method === 'GET' && pathname === '/api/vehicles/catalog') {
      const models = VEHICLE_CATALOG.reduce((n, b) => n + b.models.length, 0);
      return sendJson(res, 200, { brands: VEHICLE_CATALOG, colors: VEHICLE_COLORS.map(([name, hex]) => ({ name, hex })),
        brandCount: VEHICLE_CATALOG.length, modelCount: models, yearMin: 2012, yearMax: 2026 });
    }
    const mDrvVehicles = pathname.match(/^\/api\/drivers\/(\d+)\/vehicles$/);
    if (mDrvVehicles && method === 'GET') {
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mDrvVehicles[1]);
      if (!drv) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      return sendJson(res, 200, { vehicles: driverVehicles(drv.id), vehicle: activeVehicleFor(drv) });
    }
    if (mDrvVehicles && method === 'POST') {
      const b = await readBody(req);
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mDrvVehicles[1]);
      if (!drv) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      const vn = normalizeVehicleInput(b);
      if (vn.error || !vn.vehicle) return sendJson(res, 400, { error: vn.error || 'Escolha marca, modelo, ano, cor e placa.' });
      const vehicle = saveDriverVehicle(drv.id, vn.vehicle, b.activate !== false);
      return sendJson(res, 201, { vehicle, vehicles: driverVehicles(drv.id), driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(drv.id)) });
    }
    const mDrvVehicleOne = pathname.match(/^\/api\/drivers\/(\d+)\/vehicles\/(\d+)(\/activate)?$/);
    if (mDrvVehicleOne && method === 'POST') {
      const b = await readBody(req);
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mDrvVehicleOne[1]);
      const row = db.prepare('SELECT * FROM driver_vehicles WHERE id=? AND driverId=?').get(+mDrvVehicleOne[2], +mDrvVehicleOne[1]);
      if (!drv || !row) return sendJson(res, 404, { error: 'Veículo não encontrado.' });
      if (mDrvVehicleOne[3]) {
        db.prepare('UPDATE driver_vehicles SET active=0 WHERE driverId=?').run(drv.id);
        db.prepare('UPDATE driver_vehicles SET active=1 WHERE id=?').run(row.id);
        syncDriverVehicleColumns(drv.id, vehicleRowOut(row));
      } else {
        const vn = normalizeVehicleInput({ ...b, plate: b.plate || row.plate }, vehicleRowOut(row));
        if (vn.error || !vn.vehicle) return sendJson(res, 400, { error: vn.error || 'Dados do veículo inválidos.' });
        db.prepare('UPDATE driver_vehicles SET brand=?,model=?,year=?,color=?,colorHex=?,plate=?,bodyType=?,seats=?,category=?,services=? WHERE id=?')
          .run(vn.vehicle.brand, vn.vehicle.model, vn.vehicle.year, vn.vehicle.color, vn.vehicle.colorHex, vn.vehicle.plate, vn.vehicle.bodyType, vn.vehicle.seats, vn.vehicle.category, vn.vehicle.services, row.id);
        if (row.active) syncDriverVehicleColumns(drv.id, vn.vehicle);
      }
      return sendJson(res, 200, { vehicles: driverVehicles(drv.id), vehicle: activeVehicleFor(db.prepare('SELECT * FROM drivers WHERE id=?').get(drv.id)),
        driver: publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(drv.id)) });
    }

    // ---- visão geral (admin + painéis) ----
    if (method === 'GET' && pathname === '/api/overview') {
      expireOldOffers();
      const drivers = db.prepare('SELECT * FROM drivers ORDER BY id').all().map(publicDriver);
      const passengers = db.prepare('SELECT * FROM passengers ORDER BY id').all().map(publicPassenger);
      const rides = db.prepare('SELECT * FROM rides ORDER BY id DESC LIMIT 50').all();
      const categories = db.prepare('SELECT * FROM categories WHERE id<>5 ORDER BY id').all();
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
      return sendJson(res, 200, { version:VIA_VERSION, weather:weatherSummary(), reviewSentiment:reviewSentiment(), openIncidents:db.prepare("SELECT COUNT(*) c FROM incidents WHERE status IN ('open','escalated')").get().c, pendingIdentityReviews:db.prepare("SELECT COUNT(*) c FROM identity_reviews WHERE status='pending'").get().c, activeIncentives:activeIncentives(), settings, categories, drivers, passengers, rides, stats, transactions: db.prepare('SELECT * FROM transactions ORDER BY id DESC LIMIT 30').all(), coupons: db.prepare('SELECT * FROM coupons ORDER BY id DESC LIMIT 50').all(), complaints: db.prepare('SELECT * FROM complaints ORDER BY id DESC LIMIT 50').all(), adminLog: db.prepare('SELECT * FROM admin_log ORDER BY id DESC LIMIT 50').all() });
    }

    // ---- motorista: cadastro / login / online / recarga ----
    if (method === 'POST' && pathname === '/api/drivers/register') {
      const b = await readBody(req);
      const vehNorm = normalizeVehicleInput(b);
      if (vehNorm.error) return sendJson(res, 400, { error: vehNorm.error });
      if (!b.name || !b.phone || !b.cpf || (!b.carModel && !vehNorm.vehicle) || !b.plate) return sendJson(res, 400, { error: 'Faltam dados: nome, telefone, CPF, carro e placa.' });
      if (!b.email || !b.password) return sendJson(res, 400, { error: 'Informe e-mail e senha.' });
      if (db.prepare('SELECT id FROM drivers WHERE phone=? OR email=?').get(b.phone, b.email)) return sendJson(res, 409, { error: 'Já existe motorista com esse telefone ou e-mail.' });
      const r = db.prepare("INSERT INTO drivers (name, phone, email, passwordHash, cpf, cnh, carModel, plate, vehicleType, referralCode, referredBy, photoUrl, crlvUrl, carPhotoUrl, status, createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?)")
        .run(b.name, b.phone, b.email, hashPassword(b.password), b.cpf, b.cnh || '', vehNorm.vehicle ? (vehNorm.vehicle.brand + ' ' + vehNorm.vehicle.model) : b.carModel, String(b.plate).toUpperCase(), b.vehicleType === 'moto' ? 'moto' : 'carro', newReferralCode('VIA'), b.referralCode || null, saveUpload(b.photo), saveUpload(b.crlv), saveUpload(b.carPhoto), now());
      const newDriverId = Number(r.lastInsertRowid);
      if (vehNorm.vehicle) saveDriverVehicle(newDriverId, vehNorm.vehicle, true);
      else saveDriverVehicle(newDriverId, legacyVehicleFromText(b.carModel, String(b.plate).toUpperCase()), true);
      const newDriver = db.prepare('SELECT * FROM drivers WHERE id=?').get(newDriverId);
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
      if(!rateLimit(req,'login',30,60000))return sendJson(res,429,{error:'Muitas tentativas. Aguarde um minuto.'});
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
      if(!validLatLng(lat,lng))return sendJson(res,400,{error:'Posição inválida.'});
      const teleportFlag = detectGpsTeleport(d, lat, lng);
      const smooth = kalmanSmooth(d.id, lat, lng, b.accuracyM);
      const snapped = b.snap===false ? {lat:smooth.lat,lng:smooth.lng,source:'kalman'} : await snapToRoad(smooth.lat,smooth.lng);
      const useLat = snapped.lat, useLng = snapped.lng;
      const safetyAlerts = checkRideSafety(d, useLat, useLng, b.speedKmh, b.stoppedForSec);
      if (teleportFlag) safetyAlerts.push(teleportFlag);
      db.prepare('UPDATE drivers SET lat=?, lng=?, heading=?, speedKmh=?, posUpdatedAt=?, lastHeartbeatAt=?, gpsAccuracyM=?, snapLat=?, snapLng=? WHERE id=?')
        .run(useLat, useLng, heading ?? null, b.speedKmh != null ? +b.speedKmh : d.speedKmh, now(), now(), smooth.accuracyM, snapped.lat, snapped.lng, d.id);
      const active = db.prepare("SELECT * FROM rides WHERE driverId=? AND status IN ('accepted','arrived','in_progress') ORDER BY id DESC").get(d.id);
      const posData = { driverId:d.id, rideId: active ? active.id : null, lat:useLat, lng:useLng, rawLat:lat, rawLng:lng, accuracyM:smooth.accuracyM, snapSource:snapped.source, heading: heading ?? null, speedKmh: b.speedKmh ?? d.speedKmh, posUpdatedAt: now() };
      if (active) emitEvent('passenger', active.passengerId, 'position', posData);
      emitEvent('admin', null, 'position', posData);
      return sendJson(res, 200, { ok:true, ...posData, activeRideId: active ? active.id : null, safetyAlerts, fraudFlag: teleportFlag });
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
      return sendJson(res, 200, { points:[...live, ...pts], zones, surge: surgeInfo(), forecastByHour: forecast, forecast: forecastDemand({}) });
    }
    // Cotação com preço dinâmico (mostra surge ANTES de confirmar).
    if (method === 'POST' && pathname === '/api/quote') {
      if(!rateLimit(req,'quote',120,60000))return sendJson(res,429,{error:'Muitas cotações. Aguarde um minuto.'});
      const b = await readBody(req);
      if(!validLatLng(b.fromLat,b.fromLng)||!validLatLng(b.toLat,b.toLng))return sendJson(res,400,{error:'Origem ou destino inválido.'});
      const stops = Array.isArray(b.stops) ? b.stops.slice(0,2).filter(x=>Number.isFinite(+x.lat)&&Number.isFinite(+x.lng)).map(x=>({lat:+x.lat,lng:+x.lng,label:x.label||'Parada'})) : [];
      const points = [{lat:+b.fromLat,lng:+b.fromLng}, ...stops, {lat:+b.toLat,lng:+b.toLng}];
      const route = await streetRouteMulti(points, !stops.length);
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
      const routeAlternatives = (route.alternatives || []).map(a => ({ id:a.id, label:a.label,
        distanceKm:a.distanceKm, durationMin:a.durationMin, geometry:a.geometry, steps:a.steps || [],
        fareByCategory: Object.fromEntries(categories.map(c => [c.id, Math.round(fareFor(a.distanceKm,c.id) * surge.multiplier / 100)])) }));
      const forecast = forecastDemand({ lat:+b.fromLat, lng:+b.fromLng });
      return sendJson(res, 200, { distanceKm:route.distanceKm, durationMin:Math.max(1,Math.round(route.durationMin*etaF.factor)), rawDurationMin:route.durationMin, etaFactor:etaF, geometry:route.geometry, steps:route.steps || [], routeAlternatives, routeSource:route.source, surge, surgeHint:forecast.surgeHint, categories, stops, quoteToken, quoteExpiresAt, upfront:true });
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
        p.name AS passengerName, p.verifiedBadge AS passengerVerified, c.name AS categoryName, r.assistanceFlag, r.entranceNote, r.riskLevel, r.riskScore, r.safetyMode, r.safetyNote
        FROM offers o JOIN rides r ON r.id=o.rideId
        LEFT JOIN passengers p ON p.id=r.passengerId
        LEFT JOIN categories c ON c.id=r.categoryId
        WHERE o.driverId=? AND o.status='pending' ORDER BY o.id DESC`).all(+mOffers[1])
        .map(o => {
          const pickupKm = drvRow && drvRow.lat != null ? haversineKm(drvRow.lat, drvRow.lng, o.fromLat, o.fromLng) * 1.3 : null;
          const pr = db.prepare("SELECT COALESCE(AVG(ratingPassenger),0) avg, COUNT(ratingPassenger) n FROM rides WHERE passengerId=(SELECT passengerId FROM rides WHERE id=?) AND ratingPassenger IS NOT NULL").get(o.rideId);
          const rideRow = db.prepare('SELECT * FROM rides WHERE id=?').get(o.rideId);
          const inc = rideRow ? incentiveForRide(rideRow) : null;
          return { ...o, safetyMode:!!o.safetyMode, pickupKm: pickupKm != null ? +pickupKm.toFixed(1) : null,
            pickupMin: pickupKm != null ? Math.max(1, Math.round(pickupKm / 28 * 60)) : null,
            passengerRating: pr && pr.n ? +Number(pr.avg).toFixed(1) : null, passengerRatingsCount: pr ? pr.n : 0,
            prediction: rideRow ? predictOffer(+mOffers[1], rideRow) : null,
            incentive: inc, incentiveBonusCents: inc ? inc.bonusCents : 0,
            activeIncentives: activeIncentives(o.fromLat, o.fromLng) };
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
      if(!rateLimit(req,'login',30,60000))return sendJson(res,429,{error:'Muitas tentativas. Aguarde um minuto.'});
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
        queue: queueInfo(id), forecast: forecastDemand({ lat: drv ? drv.lat : null, lng: drv ? drv.lng : null, driverId:id }), forecastByHour: db.prepare("SELECT CAST(strftime('%H',createdAt) AS INTEGER) hour, COUNT(*) rides FROM rides GROUP BY hour ORDER BY hour").all(),
        surgeZones: surgeZones(),
        maintenance: maintenanceInfo(id), profit: maintenanceInfo(id)?.profit || null,
        fatigue: fatigueInfo(id), smartNotifications: smartNotifications('driver', id),
        weather: weatherSummary(), activeIncentives: activeIncentives(drv?drv.lat:null, drv?drv.lng:null) });
    }

    // ---- v16: perfil/carteira/Via Pro do motorista + conta do passageiro (dados reais) ----
    const mDrvProfile = pathname.match(/^\/api\/drivers\/(\d+)\/profile-stats$/);
    if (method === 'GET' && mDrvProfile) {
      const id = +mDrvProfile[1];
      const drv = db.prepare('SELECT * FROM drivers WHERE id=?').get(id);
      if (!drv) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      const cnt = (q, ...a) => db.prepare(q).get(id, ...a).c;
      const statsFor = (kind) => {
        const completed = cnt("SELECT COUNT(*) c FROM rides WHERE driverId=? AND kind=? AND status='completed'", kind);
        const cancelled = cnt("SELECT COUNT(*) c FROM rides WHERE driverId=? AND kind=? AND status='cancelled' AND cancelledBy='driver'", kind);
        const finished = cnt("SELECT COUNT(*) c FROM rides WHERE driverId=? AND kind=? AND status IN ('completed','cancelled')", kind);
        const offersTotal = db.prepare("SELECT COUNT(*) c FROM offers o JOIN rides r ON r.id=o.rideId WHERE o.driverId=? AND r.kind=?").get(id, kind).c;
        const offersAccepted = db.prepare("SELECT COUNT(*) c FROM offers o JOIN rides r ON r.id=o.rideId WHERE o.driverId=? AND r.kind=? AND o.status='accepted'").get(id, kind).c;
        return { completed, cancelledByDriver: cancelled, finished,
          cancellationRate: finished ? Math.round(cancelled/finished*100) : null,
          offersTotal, offersAccepted,
          acceptanceRate: offersTotal ? Math.round(offersAccepted/offersTotal*100) : null };
      };
      const ratings = db.prepare("SELECT COALESCE(AVG(ratingDriver),0) avg, COUNT(ratingDriver) n FROM rides WHERE driverId=? AND kind='ride' AND ratingDriver IS NOT NULL").get(id);
      const delivRatings = db.prepare("SELECT COALESCE(AVG(ratingDriver),0) avg, COUNT(ratingDriver) n FROM rides WHERE driverId=? AND kind='delivery' AND ratingDriver IS NOT NULL").get(id);
      const punctual = db.prepare("SELECT COUNT(*) total, SUM(CASE WHEN arrivedAt IS NOT NULL AND acceptedAt IS NOT NULL AND (julianday(arrivedAt)-julianday(acceptedAt))*1440 <= COALESCE(durationMin,10)+10 THEN 1 ELSE 0 END) onTime FROM rides WHERE driverId=? AND kind='delivery' AND status='completed' AND arrivedAt IS NOT NULL").get(id);
      const trips = statsFor('ride'), deliveries = statsFor('delivery');
      const level = (drv.status === 'approved' && drv.identityVerified) ? 'Via Ouro' : (drv.status === 'approved' ? 'Via Prata' : 'Via Parceiro');
      const avgRating = ratings.n ? +Number(ratings.avg).toFixed(2) : null;
      const goals = {
        rating: { label: 'Avaliação média', value: avgRating, target: 4.8, unit: '★', ok: avgRating != null && avgRating >= 4.8 },
        acceptance: { label: 'Taxa de aceitação', value: trips.acceptanceRate, target: 70, unit: '%', ok: trips.acceptanceRate != null && trips.acceptanceRate >= 70 },
        cancellation: { label: 'Taxa de cancelamento', value: trips.cancellationRate, target: 15, unit: '%', ok: trips.cancellationRate != null && trips.cancellationRate <= 15 },
        identity: { label: 'Identidade verificada', value: drv.identityVerified ? 1 : 0, target: 1, unit: '', ok: !!drv.identityVerified },
      };
      const withdrawals = db.prepare('SELECT * FROM withdrawals WHERE driverId=? ORDER BY id DESC LIMIT 20').all(id);
      const lastPix = withdrawals.find(w => w.pixKey);
      const maskPix = k => { if (!k) return null; const t = String(k); return t.length <= 4 ? '••••' : '••••' + t.slice(-2); };
      const pendingWithdrawal = withdrawals.find(w => w.status === 'requested') || null;
      const unread = db.prepare("SELECT COUNT(*) c FROM notifications WHERE role='driver' AND userId=? AND read=0").get(id).c;
      return sendJson(res, 200, {
        driver: publicDriver(drv), level, avgRating, ratingsCount: ratings.n,
        trips, deliveries: { ...deliveries,
          satisfactionRate: delivRatings.n ? Math.round((delivRatings.avg/5)*100) : null,
          punctualityRate: punctual.total ? Math.round((punctual.onTime||0)/punctual.total*100) : null },
        totals: { trips: trips.completed, deliveries: deliveries.completed, all: trips.completed + deliveries.completed },
        memberSince: drv.createdAt, goals,
        wallet: { creditCents: drv.creditCents || 0, withdrawals: withdrawals.map(w => ({ ...w, pixKey: maskPix(w.pixKey) })), pendingWithdrawal: pendingWithdrawal ? { ...pendingWithdrawal, pixKey: maskPix(pendingWithdrawal.pixKey) } : null,
          pixKeyMasked: maskPix(lastPix && lastPix.pixKey),
          transactions: db.prepare('SELECT * FROM transactions WHERE driverId=? ORDER BY id DESC LIMIT 20').all(id) },
        unreadNotifications: unread,
      });
    }
    const mPaxAccount = pathname.match(/^\/api\/passengers\/(\d+)\/account-summary$/);
    if (method === 'GET' && mPaxAccount) {
      const id = +mPaxAccount[1];
      const p = db.prepare('SELECT * FROM passengers WHERE id=?').get(id);
      if (!p) return sendJson(res, 404, { error: 'Passageiro não encontrado.' });
      const ratings = db.prepare("SELECT COALESCE(AVG(ratingPassenger),0) avg, COUNT(ratingPassenger) n FROM rides WHERE passengerId=? AND ratingPassenger IS NOT NULL").get(id);
      let trusted = []; try { trusted = JSON.parse(p.trustedContactsJson || '[]'); } catch {}
      const co2 = db.prepare("SELECT COALESCE(SUM(co2Kg),0) kg, COALESCE(SUM(distanceKm),0) km, COUNT(*) n FROM rides WHERE passengerId=? AND status='completed'").get(id);
      const safetyItems = [
        { key: 'pin', label: 'Código de embarque (PIN)', done: true },
        { key: 'trusted', label: 'Contato de confiança', done: trusted.length > 0 },
        { key: 'share', label: 'Compartilhar viagem', done: true },
        { key: 'emergency', label: 'Emergência 190/192', done: true },
        { key: 'verified', label: 'Conta verificada', done: !!p.verifiedBadge },
        { key: 'safetyMode', label: 'Modo segurança reforçada', done: !!p.safetyMode },
      ];
      return sendJson(res, 200, {
        passenger: publicPassenger(p),
        avgRating: ratings.n ? +Number(ratings.avg).toFixed(2) : null, ratingsCount: ratings.n,
        verified: !!p.verifiedBadge, loyalty: loyaltyInfo(id),
        safetyCheck: { items: safetyItems, done: safetyItems.filter(i => i.done).length, total: safetyItems.length },
        co2: { totalKg: +Number(co2.kg).toFixed(2), km: +Number(co2.km).toFixed(1), rides: co2.n,
          savedKg: +Number(Math.max(0, co2.km * 0.12 - co2.kg)).toFixed(2) },
        referralCode: p.referralCode, walletCents: p.walletCents || 0,
        unreadNotifications: db.prepare("SELECT COUNT(*) c FROM notifications WHERE role='passenger' AND userId=? AND read=0").get(id).c,
      });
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
      if(!validLatLng(b.fromLat,b.fromLng)||!validLatLng(b.toLat,b.toLng))return sendJson(res,400,{error:'Origem ou destino inválido.'});
      b.fromLabel=cleanText(b.fromLabel,160);b.toLabel=cleanText(b.toLabel,160);
      const p = db.prepare('SELECT * FROM passengers WHERE id=?').get(toInt(b.passengerId));
      if (!p) return sendJson(res, 404, { error: 'Passageiro não encontrado.' });
      if (p.blocked) return sendJson(res, 403, { error: 'Sua conta está bloqueada. Fale com o admin.' });
      const stops = Array.isArray(b.stops) ? b.stops.slice(0,2).filter(x=>Number.isFinite(+x.lat)&&Number.isFinite(+x.lng)).map(x=>({lat:+x.lat,lng:+x.lng,label:String(x.label||'Parada').slice(0,120)})) : [];
      let route = await streetRouteMulti([{lat:+b.fromLat,lng:+b.fromLng}, ...stops, {lat:+b.toLat,lng:+b.toLng}]);
      // Rota alternativa escolhida: preço recalculado no servidor pela distância dela (honesto).
      let chosenAlternative = null;
      if (b.routeAlternative && Number.isFinite(+b.routeAlternative.distanceKm) && +b.routeAlternative.distanceKm > 0.05 && +b.routeAlternative.distanceKm < 200) {
        chosenAlternative = { id:String(b.routeAlternative.id || 'alt'), label:String(b.routeAlternative.label || 'Rota escolhida').slice(0,60),
          distanceKm:+b.routeAlternative.distanceKm, durationMin:Math.max(1,toInt(b.routeAlternative.durationMin, route.durationMin)) };
        route = { ...route, distanceKm:chosenAlternative.distanceKm, durationMin:chosenAlternative.durationMin,
          geometry: b.routeAlternative.geometry && b.routeAlternative.geometry.type === 'LineString' ? b.routeAlternative.geometry : route.geometry };
      }
      let surge = surgeInfo(+b.fromLat, +b.fromLng);
      let baseFare = Math.round(fareFor(route.distanceKm, toInt(b.categoryId, 1)) * surge.multiplier / 100);
      let upfrontFare = null;
      if (b.quoteToken && !chosenAlternative) {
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
      const risk = computeRideRisk({ passenger:p, distanceKm:route.distanceKm, payment:b.payment || 'pix', thirdPartyName:b.thirdPartyName });
      const stReq = getSettingsRow();
      const safetyMode = !!(stReq.safetyModeEnabled && (b.safetyMode != null ? b.safetyMode : p.safetyMode));
      const safetyNote = safetyMode
        ? 'Modo segurança ativo: confirme o código de embarque, mantenha a viagem compartilhada e prefira rota movimentada.'
        : (risk.level === 'alto' ? 'Atenção preventiva: corrida de risco alto (' + risk.reasons.join('; ') + '). Confirme o código de embarque antes de iniciar.' : null);
      const assistanceFlag = b.assistanceFlag ? String(b.assistanceFlag).slice(0,80) : null;
      const entranceNote = b.entranceNote ? String(b.entranceNote).slice(0,160) : null;
      const r = db.prepare(`INSERT INTO rides (passengerId, categoryId, fromLat, fromLng, toLat, toLng, fromLabel, toLabel, distanceKm, durationMin, fareCents, suggestedFareCents, payment, status, boardingCode, couponCode, discountCents, thirdPartyName, thirdPartyPhone, shareCode, stopsJson, surgeMultiplier, upfrontFareCents, etaFactorApplied, shareExpiresAt, assistanceFlag, entranceNote, riskScore, riskLevel, riskReasonsJson, pickupSuggestionJson, routeAlternativeJson, safetyMode, safetyNote, createdAt, updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'requesting', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(p.id, toInt(b.categoryId, 1), +b.fromLat, +b.fromLng, +b.toLat, +b.toLng, b.fromLabel || '', b.toLabel || '', route.distanceKm, Math.max(1,Math.round(route.durationMin*etaFactorForHour().factor)), fare, baseFare, b.payment || 'pix', code, coupon ? coupon.code : null, discount, b.thirdPartyName || null, b.thirdPartyPhone || null, shareCode, JSON.stringify(stops), surge.multiplier, upfrontFare, etaFactorForHour().factor, new Date(Date.now()+6*3600000).toISOString(), assistanceFlag, entranceNote, risk.score, risk.level, JSON.stringify(risk.reasons), b.pickupSuggestion ? JSON.stringify(b.pickupSuggestion).slice(0,1000) : null, chosenAlternative ? JSON.stringify(chosenAlternative) : null, safetyMode ? 1 : 0, safetyNote, now(), now());
      if (risk.level === 'alto') { logAdmin('risco-alto','corrida nova risco ' + risk.score + ': ' + risk.reasons.join('; ')); emitEvent('admin',null,'safety',{kind:'high_risk',detail:'Nova corrida de risco alto (' + risk.score + '): ' + risk.reasons.join('; ')}); }
      if (coupon) db.prepare("UPDATE coupons SET used=used+1, active=0 WHERE id=?").run(coupon.id);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(Number(r.lastInsertRowid));
      const dispatched = b.deferDispatch ? null : dispatchNearest(ride); // matching por score; defer = entra no batch
      if (dispatched) notify('driver', dispatched.driverId, `Nova corrida #${ride.id}: ${BRL(ride.fareCents)} • ${ride.distanceKm.toFixed(1)} km`);
      emitRide(ride, 'ride');
      return sendJson(res, 201, { ride, routeSource: route.source, dispatched, discountCents: discount, surge, risk, safetyMode, safetyNote, autoShare:safetyMode, boardingPinRequired:true, assistanceFlag, entranceNote, routeAlternative: chosenAlternative, upfrontFareCents: upfrontFare, shareUrl: '/acompanhar/' + shareCode, stops, breakdown: { ...priceBreakdown(route.distanceKm, ride.categoryId), surgeMultiplier: surge.multiplier, discountCents: discount, totalCents: fare } });
    }
    // Corrida agendada (fica como 'scheduled' até a hora; admin/motorista veem; ativar despacha)
    if (method === 'POST' && pathname === '/api/rides/schedule') {
      const b = await readBody(req);
      const p = db.prepare('SELECT * FROM passengers WHERE id=?').get(toInt(b.passengerId));
      if (!p) return sendJson(res, 404, { error: 'Passageiro não encontrado.' });
      if (!b.scheduledFor || new Date(b.scheduledFor) <= new Date()) return sendJson(res, 400, { error: 'Informe uma data/hora futura.' });
      const route = await streetRoute(+b.fromLat, +b.fromLng, +b.toLat, +b.toLng);
      const fare = fareFor(route.distanceKm, toInt(b.categoryId, 1));
      const schedRisk = computeRideRisk({ passenger:p, distanceKm:route.distanceKm, payment:b.payment || 'pix', thirdPartyName:b.thirdPartyName, at:b.scheduledFor });
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const r = db.prepare(`INSERT INTO rides (passengerId, categoryId, fromLat, fromLng, toLat, toLng, fromLabel, toLabel, distanceKm, durationMin, fareCents, suggestedFareCents, payment, status, boardingCode, scheduledFor, thirdPartyName, thirdPartyPhone, shareCode, assistanceFlag, entranceNote, riskScore, riskLevel, riskReasonsJson, createdAt, updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(p.id, toInt(b.categoryId, 1), +b.fromLat, +b.fromLng, +b.toLat, +b.toLng, b.fromLabel || '', b.toLabel || '', route.distanceKm, route.durationMin, fare, fare, b.payment || 'pix', code, b.scheduledFor, b.thirdPartyName || null, b.thirdPartyPhone || null, crypto.randomBytes(4).toString('hex'), b.assistanceFlag ? String(b.assistanceFlag).slice(0,80) : null, b.entranceNote ? String(b.entranceNote).slice(0,160) : null, schedRisk.score, schedRisk.level, JSON.stringify(schedRisk.reasons), now(), now());
      const schedId=Number(r.lastInsertRowid);
      const recurring=b.recurring&&['weekly','daily','weekdays'].includes(b.recurring.frequency)?{frequency:b.recurring.frequency,until:b.recurring.until||null}:null;
      const pre= db.prepare("SELECT id FROM drivers WHERE status='approved' AND online=1 ORDER BY id LIMIT 1").get();
      db.prepare('UPDATE rides SET recurringJson=?,preDriverId=?,upfrontFareCents=? WHERE id=?').run(recurring?JSON.stringify(recurring):null,pre?pre.id:null,fare,schedId);
      const schedSafety=!!(getSettingsRow().safetyModeEnabled&&(b.safetyMode!=null?b.safetyMode:p.safetyMode));
      db.prepare('UPDATE rides SET safetyMode=?,safetyNote=? WHERE id=?').run(schedSafety?1:0,schedSafety?'Modo segurança ativo: confirme o código de embarque e mantenha a viagem compartilhada.':(schedRisk.level==='alto'?'Atenção preventiva: corrida agendada de risco alto. Confirme o código de embarque.':null),schedId);
      notify('passenger',p.id,'Corrida agendada para '+new Date(b.scheduledFor).toLocaleString('pt-BR')+'. Preço travado em '+BRL(fare)+'.');
      return sendJson(res, 201, { ride: db.prepare('SELECT * FROM rides WHERE id=?').get(schedId), risk: schedRisk, recurring, preDriverId:pre?pre.id:null, priceLocked:true, reminder:'Você será avisado no app perto do horário.' });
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
      const payload = await livePayload(ride, { share:true });
      if (['completed','cancelled'].includes(ride.status) || (ride.shareExpiresAt && new Date(ride.shareExpiresAt) < new Date()))
        return sendJson(res, 410, { error: 'Este link de acompanhamento expirou (viagem encerrada).', expired:true, status:ride.status, summary:payload });
      // Campos legados no topo (clientes antigos) + payload ao vivo completo v20.
      return sendJson(res, 200, { rideId: ride.id, status: ride.status, fareCents: ride.fareCents,
        distanceKm: ride.distanceKm, fromLabel: ride.fromLabel, toLabel: ride.toLabel,
        fromLat:ride.fromLat, fromLng:ride.fromLng, toLat:ride.toLat, toLng:ride.toLng, ...payload });
    }
    const mReceipt = pathname.match(/^\/api\/rides\/(\d+)\/receipt$/);
    if (method === 'GET' && mReceipt) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mReceipt[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      const cat = db.prepare('SELECT * FROM categories WHERE id=?').get(ride.categoryId);
      const s = db.prepare('SELECT * FROM settings WHERE id=1').get();
      return sendJson(res, 200, { ride, category: cat, baseCents: s.baseCents, perKmCents: s.perKmCents, discountCents: ride.discountCents || 0, commissionCents: ride.commissionCents || 0, totalDebitedCents: (ride.fareCents || 0) + (ride.commissionCents || 0), co2: co2ForRide(ride, ride.driverId?db.prepare('SELECT electric FROM drivers WHERE id=?').get(ride.driverId):null) });
    }
    // AO VIVO: posição do carro + ETA + rota restante (poll leve a cada 2-3s).
    const mLive = pathname.match(/^\/api\/rides\/(\d+)\/live$/);
    if (method === 'GET' && mLive) {
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mLive[1]);
      if (!ride) return sendJson(res, 404, { error: 'Corrida não encontrada.' });
      return sendJson(res, 200, await livePayload(ride));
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
      try{ db.prepare('UPDATE drivers SET odometerKm=COALESCE(odometerKm,0)+? WHERE id=?').run(ride.distanceKm||0, ride.driverId); }catch{}
      const incentive = applyIncentiveOnComplete(db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id));
      const mission = checkMission(ride.driverId);
      const loyalty = awardLoyalty(ride);
      const co2 = co2ForRide(ride, db.prepare('SELECT electric FROM drivers WHERE id=?').get(ride.driverId)); db.prepare('UPDATE rides SET co2Kg=? WHERE id=?').run(co2.co2Kg,ride.id);
      const completedRide = db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id);
      emitRide(completedRide, 'ride');
      return sendJson(res, 200, { ride: completedRide, mission, loyalty, co2, incentive, maintenance: maintenanceInfo(ride.driverId), breakdown: { fareCents: ride.fareCents, commissionCents: commission, waitingFeeCents: waitingFee, driverNetCents: driverNet },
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
      const chatRide0 = db.prepare('SELECT * FROM rides WHERE id=?').get(+mChat[1]);
      // Pré-início = ainda não está em viagem: contato fora do app é bloqueado.
      const preAccept = !chatRide0 || chatRide0.status !== 'in_progress';
      const analysis = analyzeChat(b.text, { preAccept });
      if (analysis.contactInfo && preAccept && getSettingsRow().chatBlockContactInfo) {
        const flagId = recordChatFlag(chatRide0, null, b.senderRole, toInt(b.senderId), analysis);
        return sendJson(res, 422, { error: analysis.warning, warning: analysis.warning,
          flagged:true, blocked:true, flagId, analysis });
      }
      const r = db.prepare('INSERT INTO messages (rideId, senderRole, senderId, text, flagged, flagReason, createdAt) VALUES (?,?,?,?,?,?,?)')
        .run(+mChat[1], b.senderRole, toInt(b.senderId), String(b.text).slice(0, 500),
          analysis.flagged?1:0, analysis.flagged?analysis.reasons.join('; '):null, now());
      const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(r.lastInsertRowid));
      let chatFlagId = null;
      if (analysis.flagged) {
        chatFlagId = recordChatFlag(chatRide0, msg.id, b.senderRole, toInt(b.senderId), analysis);
        if (chatRide0 && (analysis.threat || analysis.harassment))
          safetyAlert(chatRide0, 'chat_'+analysis.kind, 'Chat sinalizado: '+analysis.reasons.join('; '), null, null);
      }
      const chatRide = chatRide0;
      if (chatRide) {
        if (b.senderRole === 'passenger' && chatRide.driverId) emitEvent('driver', chatRide.driverId, 'chat', { rideId: chatRide.id, message: msg });
        else emitEvent('passenger', chatRide.passengerId, 'chat', { rideId: chatRide.id, message: msg });
      }
      return sendJson(res, 201, { message: msg, flagged: analysis.flagged,
        warning: analysis.flagged ? analysis.warning : null, flagId: chatFlagId, analysis });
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
      db.prepare('UPDATE settings SET loyaltyEnabled=?,loyaltyPointsPerReal=?,loyaltyCouponPoints=?,loyaltyCouponCents=? WHERE id=1')
        .run(b.loyaltyEnabled==null?(cur.loyaltyEnabled??1):(b.loyaltyEnabled?1:0),Math.max(0,Math.min(20,toInt(b.loyaltyPointsPerReal,cur.loyaltyPointsPerReal??1))),Math.max(1,toInt(b.loyaltyCouponPoints,cur.loyaltyCouponPoints??100)),Math.max(0,toInt(b.loyaltyCouponCents,cur.loyaltyCouponCents??1000)));
      const boolOr=(v,curV)=>v==null?(curV??1):(v?1:0);
      const warnH=Math.max(0.5,Math.min(24,Number(b.fatigueWarnHours??cur.fatigueWarnHours??6)||6));
      const maxH=Math.max(warnH,Math.min(24,Number(b.fatigueMaxHours??cur.fatigueMaxHours??12)||12));
      db.prepare(`UPDATE settings SET rainDemandEnabled=?,rainSurgeEnabled=?,rainSurgeMaxMultiplier=?,
          fatigueWarnHours=?,fatigueMaxHours=?,chatBlockContactInfo=?,safetyModeEnabled=?,
          fuelPriceCents=?,consumptionKmPerLiter=?,maintenanceOilKm=?,maintenanceTireKm=?,
          maintenanceBrakeKm=?,maintenanceReviewKm=? WHERE id=1`)
        .run(boolOr(b.rainDemandEnabled,cur.rainDemandEnabled), boolOr(b.rainSurgeEnabled,cur.rainSurgeEnabled??0),
          Math.max(100,Math.min(300,toInt(b.rainSurgeMaxMultiplier,cur.rainSurgeMaxMultiplier??150))),
          warnH,maxH,boolOr(b.chatBlockContactInfo,cur.chatBlockContactInfo),
          boolOr(b.safetyModeEnabled,cur.safetyModeEnabled),
          Math.max(0,toInt(b.fuelPriceCents,cur.fuelPriceCents??589)),
          Math.max(1,Math.min(40,Number(b.consumptionKmPerLiter??cur.consumptionKmPerLiter??10)||10)),
          Math.max(1000,toInt(b.maintenanceOilKm,cur.maintenanceOilKm??10000)),
          Math.max(1000,toInt(b.maintenanceTireKm,cur.maintenanceTireKm??40000)),
          Math.max(1000,toInt(b.maintenanceBrakeKm,cur.maintenanceBrakeKm??30000)),
          Math.max(1000,toInt(b.maintenanceReviewKm,cur.maintenanceReviewKm??10000)));
      if (b.adminPasswordNew) db.prepare('UPDATE settings SET adminPasswordHash=? WHERE id=1').run(hashPassword(b.adminPasswordNew));
      logAdmin('salvar-config', 'tarifa/comissão atualizadas');
      return sendJson(res, 200, { settings: publicSettings(db.prepare('SELECT * FROM settings WHERE id=1').get()) });
    }
    if (method === 'POST' && pathname === '/api/admin/categories') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      if (b.id) db.prepare('UPDATE categories SET name=?, multiplier=?, active=? WHERE id=?').run(b.name, toInt(b.multiplier, 100), b.active ? 1 : 0, toInt(b.id));
      else db.prepare('INSERT INTO categories (name, multiplier, description, active) VALUES (?,?,?,1)').run(b.name, toInt(b.multiplier, 100), b.description || '');
      return sendJson(res, 200, { categories: db.prepare('SELECT * FROM categories ORDER BY id').all() });
    }
    // Importar motoristas/passageiros por CSV (cabeçalho opcional)
    if (method === 'POST' && pathname === '/api/admin/import') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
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
      if (b.vehicleBrand || b.vehicleModel || b.brand || b.model) {
        const cur = activeVehicleFor(drv);
        const vn = normalizeVehicleInput({ ...b, plate: b.plate || cur.plate }, cur);
        if (vn.error) return sendJson(res, 400, { error: vn.error });
        if (vn.vehicle) {
          const row = db.prepare('SELECT * FROM driver_vehicles WHERE driverId=? ORDER BY active DESC, id LIMIT 1').get(drv.id);
          if (row) db.prepare('UPDATE driver_vehicles SET brand=?,model=?,year=?,color=?,colorHex=?,plate=?,bodyType=?,seats=?,category=?,services=? WHERE id=?')
            .run(vn.vehicle.brand, vn.vehicle.model, vn.vehicle.year, vn.vehicle.color, vn.vehicle.colorHex, vn.vehicle.plate, vn.vehicle.bodyType, vn.vehicle.seats, vn.vehicle.category, vn.vehicle.services, row.id);
          else saveDriverVehicle(drv.id, vn.vehicle, true);
          syncDriverVehicleColumns(drv.id, vn.vehicle);
        }
      }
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
      if (kind==='drivers') { cols=['id','name','phone','email','carModel','vehicleBrand','vehicleModel','vehicleYear','vehicleColor','plate','vehicleType','status','online','creditCents','createdAt']; rows=db.prepare('SELECT '+cols.join(',')+' FROM drivers ORDER BY id').all(); }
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
        queue: queueInfo(0), summary: adminDailySummary(), ops: opsData(),
        weather: weatherSummary(), reviewSentiment: reviewSentiment(),
        incidents: db.prepare('SELECT * FROM incidents ORDER BY id DESC LIMIT 50').all(),
        identityReviews: db.prepare('SELECT * FROM identity_reviews ORDER BY id DESC LIMIT 50').all(),
        chatFlags: db.prepare('SELECT * FROM chat_flags ORDER BY id DESC LIMIT 50').all(),
        driversOnline: db.prepare("SELECT COUNT(*) c FROM drivers WHERE online=1").get().c,
      });
    }
    if (method === 'GET' && pathname === '/api/admin/summary') {
      const summary = adminDailySummary();
      if (u.searchParams.get('format') === 'csv') {
        const rows = [['metrica','valor'],['data',summary.date],['corridas',summary.rides],['concluidas',summary.completed],
          ['canceladas',summary.cancelled],['faturamento_centavos',summary.revenueCents],['comissao_centavos',summary.commissionCents],
          ['match_medio_seg',summary.avgMatchSec ?? ''],['zonas_dinamico',summary.surgeZones.length],
          ['alertas_seguranca',summary.safetyAlerts.length],['sinais_antifraude',summary.fraudFlags.length],
          ['resumo',summary.summaryText]];
        const csv = rows.map(r=>r.map(x=>'"'+String(x).replace(/"/g,'""')+'"').join(',')).join('\n');
        res.writeHead(200, { 'Content-Type':'text/csv; charset=utf-8', 'Content-Disposition':'attachment; filename="via-resumo-dia.csv"' });
        return res.end(csv);
      }
      return sendJson(res, 200, summary);
    }
    if (method === 'POST' && pathname === '/api/admin/eta/sample') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error: 'Senha do admin incorreta.' });
      const hour = Math.max(0,Math.min(23,toInt(b.hour,new Date().getHours())));
      if (!(+b.estimatedMin>0)||!(+b.actualMin>0)) return sendJson(res, 400, { error: 'Informe estimatedMin e actualMin.' });
      db.prepare('INSERT INTO eta_samples (hour,estimatedMin,actualMin,createdAt) VALUES (?,?,?,?)').run(hour,+b.estimatedMin,+b.actualMin,now());
      return sendJson(res, 201, { ok:true, etaFactor: etaFactorForHour(hour) });
    }

    // ---- v10: saúde, erros do cliente, avatar, fidelidade, entregas, chamada, assistente, admin avançado ----
    if (method === 'GET' && pathname === '/api/health') {
      let dbOk=true; try{db.prepare('SELECT 1').get();}catch{dbOk=false;}
      return sendJson(res, dbOk?200:503, { ok:dbOk, version:VIA_VERSION, uptimeSec:Math.round((Date.now()-SERVER_STARTED_AT)/1000), db:dbOk?'ok':'erro', sseClients:sseClients.size, time:now(), weather:weatherSummary() });
    }
    if (method === 'POST' && pathname === '/api/client-error') {
      if(!rateLimit(req,'client-error',30,60000))return sendJson(res,429,{error:'Muitos relatos.'});
      const b=await readBody(req,64*1024);
      db.prepare('INSERT INTO client_errors (message,source,line,col,stack,userAgent,appMode,createdAt) VALUES (?,?,?,?,?,?,?,?)')
        .run(cleanText(b.message,500),cleanText(b.source,300),toInt(b.line)||null,toInt(b.col)||null,cleanText(b.stack,2000),cleanText(req.headers['user-agent'],300),cleanText(b.appMode,30),now());
      return sendJson(res,201,{ok:true});
    }
    const mAvatar = pathname.match(/^\/api\/(passengers|drivers)\/(\d+)\/avatar$/);
    if (method === 'POST' && mAvatar) {
      const b=await readBody(req); const table=mAvatar[1], id=+mAvatar[2];
      const row=db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(id); if(!row)return sendJson(res,404,{error:'Conta não encontrada.'});
      const av=avatarFromBody(b); if(av.error)return sendJson(res,400,{error:av.error}); if(!av.url)return sendJson(res,400,{error:'Envie a foto.'});
      db.prepare(`UPDATE ${table} SET avatarUrl=?,photoUrl=? WHERE id=?`).run(av.url,av.url,id);
      const out=db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
      return sendJson(res,200,{avatarUrl:av.url,account:table==='drivers'?publicDriver(out):publicPassenger(out)});
    }
    const mVehiclePhoto = pathname.match(/^\/api\/drivers\/(\d+)\/vehicle$/);
    if (method === 'POST' && mVehiclePhoto) {
      const b=await readBody(req); const d=db.prepare('SELECT * FROM drivers WHERE id=?').get(+mVehiclePhoto[1]); if(!d)return sendJson(res,404,{error:'Motorista não encontrado.'});
      let url=d.vehiclePhotoUrl||d.carPhotoUrl;
      if(b.photo||b.image){const av=avatarFromBody(b);if(av.error)return sendJson(res,400,{error:av.error});url=av.url;}
      db.prepare('UPDATE drivers SET vehiclePhotoUrl=?,carPhotoUrl=?,electric=? WHERE id=?').run(url,url,b.electric==null?(d.electric||0):(b.electric?1:0),d.id);
      return sendJson(res,200,{driver:publicDriver(db.prepare('SELECT * FROM drivers WHERE id=?').get(d.id)),electric:!!(b.electric??d.electric)});
    }
    const mLoyalty = pathname.match(/^\/api\/passengers\/(\d+)\/loyalty$/);
    if (method === 'GET' && mLoyalty) { const info=loyaltyInfo(+mLoyalty[1]); if(!info)return sendJson(res,404,{error:'Passageiro não encontrado.'}); return sendJson(res,200,info); }
    if (method === 'POST' && pathname === '/api/deliveries/request') {
      const b=await readBody(req); const p=db.prepare('SELECT * FROM passengers WHERE id=?').get(toInt(b.passengerId));
      if(!p)return sendJson(res,404,{error:'Passageiro não encontrado.'}); if(p.blocked)return sendJson(res,403,{error:'Conta bloqueada.'});
      if(!validLatLng(b.fromLat,b.fromLng)||!validLatLng(b.toLat,b.toLng))return sendJson(res,400,{error:'Coleta ou destino inválido.'});
      const size=['pequeno','medio','grande'].includes(b.size)?b.size:'pequeno'; const weightKg=Math.max(.1,Math.min(50,+b.weightKg||1));
      const route=await streetRoute(+b.fromLat,+b.fromLng,+b.toLat,+b.toLng);
      const sizeFee=size==='grande'?1500:size==='medio'?800:0; const weightFee=Math.round(Math.max(0,weightKg-5)*100);
      const fare=Math.round(fareFor(route.distanceKm,5)*surgeInfo(+b.fromLat,+b.fromLng).multiplier/100)+sizeFee+weightFee;
      const collectCode=String(Math.floor(1000+Math.random()*9000)), deliverCode=String(Math.floor(1000+Math.random()*9000));
      const delivery={senderName:cleanText(b.senderName||p.name,80),recipientName:cleanText(b.recipientName,80),recipientPhone:cleanText(b.recipientPhone,30),size,weightKg,description:cleanText(b.description,200)};
      const r=db.prepare(`INSERT INTO rides (passengerId,categoryId,fromLat,fromLng,toLat,toLng,fromLabel,toLabel,distanceKm,durationMin,fareCents,suggestedFareCents,payment,status,boardingCode,shareCode,surgeMultiplier,kind,deliveryJson,collectCode,deliverCode,createdAt,updatedAt) VALUES (?,5,?,?,?,?,?,?,?,?,?,?,?,'requesting',?,?,?,?,?,?,?,?,?)`)
        .run(p.id,+b.fromLat,+b.fromLng,+b.toLat,+b.toLng,cleanText(b.fromLabel,160),cleanText(b.toLabel,160),route.distanceKm,route.durationMin,fare,fare,['pix','dinheiro','cartao','wallet'].includes(b.payment)?b.payment:'pix',collectCode,crypto.randomBytes(4).toString('hex'),surgeInfo(+b.fromLat,+b.fromLng).multiplier,'delivery',JSON.stringify(delivery),collectCode,deliverCode,now(),now());
      const ride=db.prepare('SELECT * FROM rides WHERE id=?').get(Number(r.lastInsertRowid));
      const dispatched=dispatchNearest(ride); if(dispatched)notify('driver',dispatched.driverId,`Nova entrega #${ride.id}: ${BRL(fare)} • ${size} • ${weightKg} kg`);
      emitRide(ride,'ride');
      return sendJson(res,201,{ride:{...ride,delivery},delivery,collectCode,deliverCode,dispatched,breakdown:{sizeFeeCents:sizeFee,weightFeeCents:weightFee,totalCents:fare}});
    }
    const mDeliveryAct = pathname.match(/^\/api\/deliveries\/(\d+)\/(collect|deliver)$/);
    if (method === 'POST' && mDeliveryAct) {
      const b=await readBody(req); const ride=db.prepare('SELECT * FROM rides WHERE id=?').get(+mDeliveryAct[1]);
      if(!ride||ride.kind!=='delivery')return sendJson(res,404,{error:'Entrega não encontrada.'});
      if(mDeliveryAct[2]==='collect'){
        if(String(b.code||'')!==String(ride.collectCode))return sendJson(res,403,{error:'Código de coleta incorreto.'});
        if(!['accepted','arrived'].includes(ride.status))return sendJson(res,409,{error:'Entrega não está pronta para coleta.'});
        db.prepare("UPDATE rides SET status='in_progress',startedAt=?,updatedAt=? WHERE id=?").run(now(),now(),ride.id);
      } else {
        if(String(b.code||'')!==String(ride.deliverCode))return sendJson(res,403,{error:'Código de entrega incorreto.'});
        if(ride.status!=='in_progress')return sendJson(res,409,{error:'Entrega não está em transporte.'});
        let proof=null; if(b.proofPhoto){const av=avatarFromBody({photo:b.proofPhoto});if(av.error)return sendJson(res,400,{error:av.error});proof=av.url;}
        db.prepare("UPDATE rides SET status='completed',completedAt=?,updatedAt=?,proofPhotoUrl=COALESCE(?,proofPhotoUrl),shareExpiresAt=? WHERE id=?").run(now(),now(),proof,now(),ride.id);
        if(ride.driverId){const s=db.prepare('SELECT commissionPct FROM settings WHERE id=1').get();const commission=Math.round(ride.fareCents*(s.commissionPct||0)/100);db.prepare('UPDATE drivers SET creditCents=creditCents-? WHERE id=?').run(ride.fareCents+commission,ride.driverId);db.prepare("INSERT INTO transactions (driverId,kind,amountCents,label,createdAt) VALUES (?,'debit',?,?,?)").run(ride.driverId,ride.fareCents,'Entrega #'+ride.id,now());db.prepare('UPDATE rides SET commissionCents=?,driverNetCents=? WHERE id=?').run(commission,ride.fareCents-commission,ride.id);}
        awardLoyalty(db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id));
      }
      const out=db.prepare('SELECT * FROM rides WHERE id=?').get(ride.id); emitRide(out,'ride');
      return sendJson(res,200,{ride:{...out,delivery:JSON.parse(out.deliveryJson||'{}')},ok:true});
    }
    const mCall = pathname.match(/^\/api\/rides\/(\d+)\/call\/signal$/);
    if (method === 'POST' && mCall) {
      const b=await readBody(req,256*1024); const ride=db.prepare('SELECT * FROM rides WHERE id=?').get(+mCall[1]);
      if(!ride)return sendJson(res,404,{error:'Corrida não encontrada.'});
      const kind=cleanText(b.kind,30); if(!['offer','answer','ice','hangup','ring'].includes(kind))return sendJson(res,400,{error:'Tipo de sinal inválido.'});
      const fromRole=b.fromRole==='driver'?'driver':'passenger';
      const toRole=fromRole==='driver'?'passenger':'driver'; const toId=toRole==='driver'?ride.driverId:ride.passengerId;
      if(!toId)return sendJson(res,409,{error:'Ainda não há motorista para ligar.'});
      const payload=b.payload&&typeof b.payload==='object'?b.payload:{};
      const r=db.prepare('INSERT INTO call_signals (rideId,fromRole,fromId,toRole,toId,kind,payloadJson,createdAt) VALUES (?,?,?,?,?,?,?,?)')
        .run(ride.id,fromRole,toInt(b.fromId)||null,toRole,toId,kind,JSON.stringify(payload).slice(0,120000),now());
      emitEvent(toRole,toId,'call',{rideId:ride.id,kind,fromRole,payload,signalId:Number(r.lastInsertRowid)});
      return sendJson(res,201,{ok:true,signalId:Number(r.lastInsertRowid),toRole,kind,stun:'stun:stun.l.google.com:19302'});
    }
    if (method === 'GET' && mCall) {
      const role=u.searchParams.get('role')==='driver'?'driver':'passenger'; const since=toInt(u.searchParams.get('since'));
      const rows=db.prepare('SELECT * FROM call_signals WHERE rideId=? AND toRole=? AND id>? ORDER BY id LIMIT 50').all(+mCall[1],role,since)
        .map(x=>({...x,payload:JSON.parse(x.payloadJson||'{}')}));
      return sendJson(res,200,{signals:rows,stun:'stun:stun.l.google.com:19302'});
    }
    if (method === 'POST' && pathname === '/api/assistant') {
      if(!rateLimit(req,'assistant',60,60000))return sendJson(res,429,{error:'Muitas perguntas. Aguarde um minuto.'});
      const b=await readBody(req); if(!cleanText(b.question))return sendJson(res,400,{error:'Faça uma pergunta.'});
      return sendJson(res,200,assistantAnswer(b));
    }
    if (method === 'GET' && pathname === '/api/admin/analytics') {
      const funnel={requested:db.prepare('SELECT COUNT(*) c FROM rides').get().c,
        accepted:db.prepare("SELECT COUNT(DISTINCT rideId) c FROM offers WHERE status='accepted'").get().c,
        completed:db.prepare("SELECT COUNT(*) c FROM rides WHERE status='completed'").get().c,
        cancelled:db.prepare("SELECT COUNT(*) c FROM rides WHERE status='cancelled'").get().c,
        deliveries:db.prepare("SELECT COUNT(*) c FROM rides WHERE kind='delivery'").get().c};
      funnel.conversionPct=funnel.requested?Math.round(funnel.completed/funnel.requested*100):0;
      const heatByHour=db.prepare("SELECT CAST(strftime('%H',createdAt) AS INTEGER) hour,COUNT(*) rides,COALESCE(SUM(fareCents),0) revenueCents FROM rides GROUP BY hour ORDER BY hour").all();
      const cohortDrivers=db.prepare("SELECT substr(createdAt,1,7) month,COUNT(*) total,SUM(CASE WHEN status='approved' THEN 1 ELSE 0 END) approved FROM drivers GROUP BY month ORDER BY month").all();
      const cohortPassengers=db.prepare("SELECT substr(createdAt,1,7) month,COUNT(*) total FROM passengers GROUP BY month ORDER BY month").all();
      const alerts={safety:db.prepare("SELECT COUNT(*) c FROM safety_alerts WHERE status='open'").get().c,fraud:db.prepare("SELECT COUNT(*) c FROM fraud_flags WHERE status='open'").get().c,clientErrors:db.prepare('SELECT COUNT(*) c FROM client_errors').get().c,recentClientErrors:db.prepare('SELECT * FROM client_errors ORDER BY id DESC LIMIT 20').all()};
      return sendJson(res,200,{funnel,heatByHour,cohorts:{drivers:cohortDrivers,passengers:cohortPassengers},alerts,loyalty:{pointsIssued:db.prepare("SELECT COALESCE(SUM(points),0) s FROM loyalty_events WHERE kind='earn'").get().s,levels:db.prepare("SELECT CASE WHEN loyaltyLifetime>=1000 THEN 'Ouro' WHEN loyaltyLifetime>=300 THEN 'Prata' ELSE 'Bronze' END level,COUNT(*) total FROM passengers GROUP BY level").all()}});
    }
    if (method === 'POST' && pathname === '/api/admin/backup') {
      const b=await readBody(req); if(!requireAdmin(b))return sendJson(res,403,{error:'Senha do admin incorreta.'});
      const tables=['settings','categories','drivers','passengers','rides','offers','transactions','coupons','complaints','notifications','loyalty_events','incidents','identity_reviews','ops_incentives','vehicle_costs','driver_vehicles','chat_flags','driver_breaks'];
      const data={version:VIA_VERSION,exportedAt:now(),tables:{}};
      for(const t of tables){let rows=db.prepare(`SELECT * FROM ${t}`).all();if(t==='settings')rows=rows.map(publicSettings);if(t==='drivers')rows=rows.map(publicDriver);if(t==='passengers')rows=rows.map(publicPassenger);data.tables[t]=rows;}
      if(u.searchParams.get('format')==='csv'||b.format==='csv'){
        const rides=data.tables.rides;const cols=['id','passengerId','driverId','kind','status','fareCents','distanceKm','payment','createdAt'];
        const csv=[cols.join(','),...rides.map(r=>cols.map(c=>'"'+String(r[c]??'').replace(/"/g,'""')+'"').join(','))].join('\n');
        res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="via-backup-corridas.csv"'});return res.end(csv);
      }
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="via-backup.json"','Cache-Control':'no-cache'});
      return res.end(JSON.stringify(data,null,2));
    }

    // ---- v12: incidentes (impacto), fadiga, identidade, ops IA, manutenção,
    // personalização, modo segurança, áudio de socorro ----
    if (method === 'POST' && pathname === '/api/incidents/crash') {
      const b = await readBody(req);
      const role = b.role === 'driver' ? 'driver' : 'passenger';
      const userId = toInt(b.userId);
      if (!userId) return sendJson(res, 400, { error: 'Informe userId.' });
      const ride = b.rideId ? db.prepare('SELECT * FROM rides WHERE id=?').get(toInt(b.rideId)) : null;
      const lat = validLatLng(b.lat,b.lng) ? +b.lat : (ride?ride.fromLat:null);
      const lng = validLatLng(b.lat,b.lng) ? +b.lng : (ride?ride.fromLng:null);
      const r = db.prepare(`INSERT INTO incidents (role,userId,rideId,lat,lng,peakG,speedBeforeKmh,speedAfterKmh,source,status,createdAt)
        VALUES (?,?,?,?,?,?,?,?,?,'open',?)`)
        .run(role,userId,ride?ride.id:null,lat,lng,
          b.peakG==null?null:+b.peakG, b.speedBeforeKmh==null?null:+b.speedBeforeKmh,
          b.speedAfterKmh==null?null:+b.speedAfterKmh, cleanText(b.source||'acelerometro',40), now());
      const incident = db.prepare('SELECT * FROM incidents WHERE id=?').get(Number(r.lastInsertRowid));
      const detail = 'Impacto detectado ('+(incident.peakG??'-')+'g, '+(incident.speedBeforeKmh??'-')+' → '+(incident.speedAfterKmh??'-')+' km/h) — '+(role==='driver'?'motorista':'passageiro')+' #'+userId+'. Aguardando confirmação.';
      const alert = safetyAlert(ride,'crash_impact',detail,lat,lng);
      emitEvent('admin',null,'safety',{kind:'crash_impact',incidentId:incident.id,rideId:incident.rideId,detail,lat,lng});
      logAdmin('incidente-impacto',detail);
      if (ride) { const otherRole=role==='driver'?'passenger':'driver';
        const otherId=role==='driver'?ride.passengerId:ride.driverId;
        if (otherId) notify(otherRole,otherId,'Possível impacto detectado na corrida #'+ride.id+'. Você está bem? O admin foi avisado.'); }
      const crashInfo=emergencyInfoFor(ride,lat,lng);
      return sendJson(res, 201, { incident, alert, emergency:crashInfo,
        shareUrl:crashInfo.shareUrl, trustedContacts:crashInfo.trustedContacts, location:crashInfo.location,
        message:'Impacto detectado. Você está bem? Responda OK ou peça ajuda.' });
    }
    const mIncidentRespond = pathname.match(/^\/api\/incidents\/(\d+)\/respond$/);
    if (method === 'POST' && mIncidentRespond) {
      const b = await readBody(req);
      const incident = db.prepare('SELECT * FROM incidents WHERE id=?').get(+mIncidentRespond[1]);
      if (!incident) return sendJson(res, 404, { error: 'Incidente não encontrado.' });
      const response = b.response === 'help' ? 'help' : 'ok';
      db.prepare('UPDATE incidents SET response=?,respondedAt=? WHERE id=?').run(response,now(),incident.id);
      if (response === 'help') {
        const out = escalateIncident(db.prepare('SELECT * FROM incidents WHERE id=?').get(incident.id));
        return sendJson(res, 200, { ok:true, response, ...out,
          message:'Ajuda acionada: admin alertado com sua localização. Se puder, ligue 190 (Polícia) ou 192 (SAMU).' });
      }
      db.prepare("UPDATE incidents SET status='resolved' WHERE id=?").run(incident.id);
      if (incident.rideId) db.prepare("UPDATE safety_alerts SET status='resolved' WHERE rideId=? AND kind='crash_impact' AND status='open'").run(incident.rideId);
      emitEvent('admin',null,'safety',{kind:'crash_ok',incidentId:incident.id,detail:'Usuário confirmou que está bem.'});
      return sendJson(res, 200, { ok:true, response,
        incident:db.prepare('SELECT * FROM incidents WHERE id=?').get(incident.id),
        message:'Que bom que você está bem. Incidente encerrado.' });
    }
    const mIncidentEscalate = pathname.match(/^\/api\/incidents\/(\d+)\/escalate$/);
    if (method === 'POST' && mIncidentEscalate) {
      await readBody(req).catch(()=>({}));
      const incident = db.prepare('SELECT * FROM incidents WHERE id=?').get(+mIncidentEscalate[1]);
      if (!incident) return sendJson(res, 404, { error: 'Incidente não encontrado.' });
      const out = escalateIncident(incident);
      return sendJson(res, 200, { ok:true, ...out,
        message:'Admin alertado com localização e contatos de confiança.' });
    }
    if (method === 'GET' && pathname === '/api/admin/incidents') {
      const incidents = db.prepare('SELECT * FROM incidents ORDER BY id DESC LIMIT 100').all();
      return sendJson(res, 200, { incidents,
        open:incidents.filter(i=>['open','escalated'].includes(i.status)).length });
    }
    // Fadiga / pausa / auto-checagem
    const mFatigue = pathname.match(/^\/api\/drivers\/(\d+)\/fatigue$/);
    if (method === 'GET' && mFatigue) {
      const f = fatigueInfo(+mFatigue[1]);
      if (!f) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      return sendJson(res, 200, f);
    }
    const mBreak = pathname.match(/^\/api\/drivers\/(\d+)\/break$/);
    if (method === 'POST' && mBreak) {
      const b = await readBody(req);
      const d = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mBreak[1]);
      if (!d) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      const active = db.prepare('SELECT * FROM driver_breaks WHERE driverId=? AND endedAt IS NULL ORDER BY id DESC').get(d.id);
      if (b.action === 'end') {
        if (!active) return sendJson(res, 409, { error: 'Nenhuma pausa em andamento.' });
        const minutes = Math.max(0,(Date.now()-new Date(active.startedAt))/60000);
        db.prepare('UPDATE driver_breaks SET endedAt=?,minutes=? WHERE id=?').run(now(),+minutes.toFixed(1),active.id);
        db.prepare('UPDATE drivers SET lastBreakEndedAt=? WHERE id=?').run(now(),d.id);
        return sendJson(res, 200, { ok:true, action:'end', breakMinutes:+minutes.toFixed(1),
          fatigue:fatigueInfo(d.id), message:'Pausa encerrada. Jornada contínua zerada — volte online quando estiver pronto.' });
      }
      if (active) return sendJson(res, 200, { ok:true, action:'start', alreadyOnBreak:true, fatigue:fatigueInfo(d.id) });
      const r = db.prepare('INSERT INTO driver_breaks (driverId,startedAt) VALUES (?,?)').run(d.id,now());
      db.prepare('UPDATE drivers SET online=0,onlineSince=NULL WHERE id=?').run(d.id);
      db.prepare('UPDATE driver_online_sessions SET endedAt=? WHERE driverId=? AND endedAt IS NULL').run(now(),d.id);
      return sendJson(res, 201, { ok:true, action:'start', breakId:Number(r.lastInsertRowid),
        fatigue:fatigueInfo(d.id), message:'Pausa iniciada. Você saiu do online para descansar.' });
    }
    const mFatigueCheck = pathname.match(/^\/api\/drivers\/(\d+)\/fatigue-check$/);
    if (method === 'POST' && mFatigueCheck) {
      const b = await readBody(req);
      const d = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mFatigueCheck[1]);
      if (!d) return sendJson(res, 404, { error: 'Motorista não encontrado.' });
      const sleepy = !!b.sleepy;
      db.prepare('INSERT INTO fatigue_checks (driverId,sleepy,createdAt) VALUES (?,?,?)').run(d.id,sleepy?1:0,now());
      if (sleepy) {
        db.prepare('UPDATE drivers SET safetyScore=MAX(0,COALESCE(safetyScore,100)-1) WHERE id=?').run(d.id);
        notify('driver',d.id,'Você relatou sono. Faça uma pausa agora — dirigir com sono é perigoso.');
      }
      return sendJson(res, 201, { ok:true, sleepy, fatigue:fatigueInfo(d.id),
        suggestion:sleepy?'Pare em local seguro e faça uma pausa de pelo menos 20 minutos.':'Continue dirigindo com atenção.' });
    }
    // Identidade (selfie 2 quadros + movimento; documento) — SEM biometria:
    // a foto vai para revisão humana do admin, nada de reconhecimento facial.
    const identityUser = (role,userId) => role==='driver'
      ? db.prepare('SELECT * FROM drivers WHERE id=?').get(userId)
      : db.prepare('SELECT * FROM passengers WHERE id=?').get(userId);
    if (method === 'POST' && pathname === '/api/identity/selfie') {
      const b = await readBody(req);
      const role = b.role === 'driver' ? 'driver' : 'passenger';
      const userId = toInt(b.userId);
      if (!identityUser(role,userId)) return sendJson(res, 404, { error: 'Conta não encontrada.' });
      const movements = ['vire-esquerda','vire-direita','pisque','sorria','left','right','blink','smile','turn_left','turn_right','vire_a_cabeca','olhe_para_cima'];
      const movement = cleanText(b.movement,40).toLowerCase();
      if (!movements.includes(movement)) return sendJson(res, 400, { error:'Movimento inválido. Use um de: '+movements.join(', '), movements });
      const photoUrl = saveUpload(b.photo||b.frame1||b.selfie, 350*1024);
      const frame2Url = saveUpload(b.frame2||b.photo2, 350*1024);
      if (!photoUrl || !frame2Url) return sendJson(res, 400, { error:'Envie os dois quadros da selfie (foto + frame2), imagens de até 350 KB.' });
      const r = db.prepare(`INSERT INTO identity_reviews (role,userId,kind,photoUrl,frame2Url,movement,status,createdAt)
        VALUES (?,?,'selfie',?,?,?,'pending',?)`).run(role,userId,photoUrl,frame2Url,movement,now());
      const review = db.prepare('SELECT * FROM identity_reviews WHERE id=?').get(Number(r.lastInsertRowid));
      emitEvent('admin',null,'identity',{reviewId:review.id,role,userId,kind:'selfie'});
      return sendJson(res, 201, { review, status:'pending',
        note:'Selfie enviada para revisão humana do admin. Não fazemos reconhecimento facial/biometria.' });
    }
    if (method === 'POST' && pathname === '/api/identity/document') {
      const b = await readBody(req);
      const role = b.role === 'driver' ? 'driver' : 'passenger';
      const userId = toInt(b.userId);
      if (!identityUser(role,userId)) return sendJson(res, 404, { error: 'Conta não encontrada.' });
      const docType = cleanText(b.docType,20).toLowerCase();
      if (!['cnh','crlv','rg','cpf'].includes(docType)) return sendJson(res, 400, { error:'docType inválido. Use cnh, crlv, rg ou cpf.' });
      const photoUrl = saveUpload(b.photo||b.document||b.image, 350*1024);
      if (!photoUrl) return sendJson(res, 400, { error:'Envie a foto do documento (até 350 KB).' });
      const expiresAt = b.expiresAt && !isNaN(new Date(b.expiresAt)) ? String(b.expiresAt).slice(0,10) : null;
      const kind = role==='passenger' ? 'passenger_document' : 'document';
      const r = db.prepare(`INSERT INTO identity_reviews (role,userId,kind,photoUrl,docType,expiresAt,status,createdAt)
        VALUES (?,?,?,?,?,?,'pending',?)`).run(role,userId,kind,photoUrl,docType,expiresAt,now());
      const review = db.prepare('SELECT * FROM identity_reviews WHERE id=?').get(Number(r.lastInsertRowid));
      emitEvent('admin',null,'identity',{reviewId:review.id,role,userId,kind,docType});
      return sendJson(res, 201, { review, status:'pending',
        note:'Documento enviado para revisão humana do admin.' });
    }
    if (method === 'GET' && pathname === '/api/identity/status') {
      const role = u.searchParams.get('role') === 'driver' ? 'driver' : 'passenger';
      const userId = toInt(u.searchParams.get('userId')||u.searchParams.get('id'));
      const user = identityUser(role,userId);
      if (!user) return sendJson(res, 404, { error: 'Conta não encontrada.' });
      const reviews = db.prepare('SELECT * FROM identity_reviews WHERE role=? AND userId=? ORDER BY id DESC LIMIT 20').all(role,userId);
      return sendJson(res, 200, { role, userId,
        identityVerified: role==='driver' ? !!user.identityVerified : !!user.verifiedBadge,
        verifiedBadge: role==='passenger' ? !!user.verifiedBadge : !!user.identityVerified,
        recheckRequestedAt: role==='driver' ? (user.recheckRequestedAt||null) : null,
        docExpiry: role==='driver' ? (user.docExpiry||null) : null,
        pending: reviews.filter(x=>x.status==='pending').length,
        latest: reviews[0]||null, reviews });
    }
    if (method === 'GET' && pathname === '/api/admin/identity-reviews') {
      if (!requireAdmin(u.searchParams.get('adminPassword')||'')) return sendJson(res, 403, { error:'Senha do admin incorreta.' });
      const status = u.searchParams.get('status');
      const reviews = status
        ? db.prepare('SELECT * FROM identity_reviews WHERE status=? ORDER BY id DESC LIMIT 100').all(status)
        : db.prepare('SELECT * FROM identity_reviews ORDER BY id DESC LIMIT 100').all();
      return sendJson(res, 200, { reviews, pending:reviews.filter(x=>x.status==='pending').length });
    }
    const mIdentityReview = pathname.match(/^\/api\/admin\/identity-reviews\/(\d+)\/review$/);
    if (method === 'POST' && mIdentityReview) {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error:'Senha do admin incorreta.' });
      const review = db.prepare('SELECT * FROM identity_reviews WHERE id=?').get(+mIdentityReview[1]);
      if (!review) return sendJson(res, 404, { error:'Revisão não encontrada.' });
      const decision = ['approved','approve','aprovado'].includes(String(b.decision||'').toLowerCase()) ? 'approved' : 'rejected';
      db.prepare('UPDATE identity_reviews SET status=?,note=?,reviewedAt=? WHERE id=?')
        .run(decision, cleanText(b.note,300)||null, now(), review.id);
      if (decision==='approved') {
        if (review.role==='driver') {
          db.prepare('UPDATE drivers SET identityVerified=1,recheckRequestedAt=NULL WHERE id=?').run(review.userId);
          if (review.expiresAt) db.prepare('UPDATE drivers SET docExpiry=? WHERE id=?').run(review.expiresAt,review.userId);
        } else db.prepare('UPDATE passengers SET verifiedBadge=1 WHERE id=?').run(review.userId);
        notify(review.role,review.userId,'Sua verificação de identidade foi aprovada. Selo de verificado ativo!');
      } else notify(review.role,review.userId,'Sua verificação de identidade não foi aprovada'+(b.note?': '+cleanText(b.note,200):'. Envie novamente com foto nítida.'));
      logAdmin('revisao-identidade','#'+review.id+' '+decision+' ('+review.role+' #'+review.userId+')');
      return sendJson(res, 200, { ok:true, decision,
        review:db.prepare('SELECT * FROM identity_reviews WHERE id=?').get(review.id) });
    }
    if (method === 'POST' && pathname === '/api/admin/identity/request-recheck') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error:'Senha do admin incorreta.' });
      const d = db.prepare('SELECT * FROM drivers WHERE id=?').get(toInt(b.driverId));
      if (!d) return sendJson(res, 404, { error:'Motorista não encontrado.' });
      db.prepare('UPDATE drivers SET recheckRequestedAt=? WHERE id=?').run(now(),d.id);
      notify('driver',d.id,'O admin pediu uma nova verificação de identidade. Envie a selfie com movimento no app.');
      logAdmin('recheck-identidade','motorista #'+d.id);
      return sendJson(res, 200, { ok:true, driverId:d.id, recheckRequestedAt:now() });
    }
    // Chat: sentimento das avaliações
    if (method === 'GET' && pathname === '/api/admin/review-sentiment') {
      return sendJson(res, 200, reviewSentiment());
    }
    // Ops IA
    if (method === 'GET' && pathname === '/api/admin/ops') {
      return sendJson(res, 200, opsData());
    }
    if (method === 'POST' && pathname === '/api/admin/ops/apply') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error:'Senha do admin incorreta.' });
      const sug = (b.suggestion && typeof b.suggestion==='object') ? b.suggestion : b;
      const st = getSettingsRow();
      const bonusCents = Math.max(100, Math.min(10000, toInt(sug.bonusCents, 500)));
      const lat = sug.lat!=null?+sug.lat:(st.queueLat??-23.2833);
      const lng = sug.lng!=null?+sug.lng:(st.queueLng??-47.6722);
      const expiresAt = sug.expiresAt && !isNaN(new Date(sug.expiresAt))
        ? new Date(sug.expiresAt).toISOString()
        : new Date(Date.now()+(toInt(sug.durationMin,120)||120)*60000).toISOString();
      const r = db.prepare(`INSERT INTO ops_incentives (bonusCents,zone,cellKey,centerLat,centerLng,expiresAt,active,createdBy,createdAt)
        VALUES (?,?,?,?,?,?,1,'admin',?)`)
        .run(bonusCents, cleanText(sug.zone||st.queueZoneName||'Centro de Boituva',80),
          sug.cellKey||cellKey(lat,lng), lat, lng, expiresAt, now());
      const incentive = db.prepare('SELECT * FROM ops_incentives WHERE id=?').get(Number(r.lastInsertRowid));
      for (const d of db.prepare("SELECT id FROM drivers WHERE status='approved' AND online=1").all())
        notify('driver',d.id,'Incentivo ativo: bônus de '+BRL(bonusCents)+' por corrida com embarque em '+incentive.zone+'.');
      logAdmin('ops-incentivo',incentive.zone+' '+BRL(bonusCents)+' até '+expiresAt);
      return sendJson(res, 201, { ok:true, incentive, activeIncentives:activeIncentives() });
    }
    if (method === 'POST' && pathname === '/api/admin/ops/auto-pause') {
      const b = await readBody(req); if (!requireAdmin(b)) return sendJson(res, 403, { error:'Senha do admin incorreta.' });
      const d = db.prepare('SELECT * FROM drivers WHERE id=?').get(toInt(b.driverId));
      if (!d) return sendJson(res, 404, { error:'Motorista não encontrado.' });
      db.prepare('UPDATE drivers SET flagged=1,online=0,onlineSince=NULL WHERE id=?').run(d.id);
      db.prepare('UPDATE driver_online_sessions SET endedAt=? WHERE driverId=? AND endedAt IS NULL').run(now(),d.id);
      notify('driver',d.id,'Sua conta foi pausada para revisão de segurança. Fale com o admin.');
      logAdmin('auto-pausa-manual','motorista #'+d.id);
      return sendJson(res, 200, { ok:true, driverId:d.id, flagged:true, online:false, autoPaused:true });
    }
    const mReposition = pathname.match(/^\/api\/drivers\/(\d+)\/reposition$/);
    if (method === 'GET' && mReposition) {
      const d = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mReposition[1]);
      if (!d) return sendJson(res, 404, { error:'Motorista não encontrado.' });
      const lat = u.searchParams.get('lat')!=null?+u.searchParams.get('lat'):d.lat;
      const lng = u.searchParams.get('lng')!=null?+u.searchParams.get('lng'):d.lng;
      if (lat==null||lng==null) return sendJson(res, 400, { error:'Sem posição do motorista. Fique online com GPS.' });
      const st = getSettingsRow();
      const fc = forecastDemand({lat,lng,driverId:d.id});
      const candidates = surgeZones().map(z=>({ zone:z.cellKey, cellKey:z.cellKey, lat:z.lat, lng:z.lng,
          demand:z.demand, supply:z.supply, multiplier:z.multiplier,
          distanceKm:+haversineKm(lat,lng,z.lat,z.lng).toFixed(2) }));
      candidates.push({ zone:st.queueZoneName||'Centro de Boituva', cellKey:cellKey(st.queueLat,st.queueLng),
        lat:st.queueLat, lng:st.queueLng, demand:fc.next3Hours[0]?.expectedRides||0,
        supply:db.prepare("SELECT COUNT(*) c FROM drivers WHERE online=1").get().c,
        multiplier:fc.next3Hours[0]?.expectedSurgeMultiplier||100,
        distanceKm:+haversineKm(lat,lng,st.queueLat,st.queueLng).toFixed(2) });
      for (const c of candidates) c.score=+(c.multiplier+(c.demand-c.supply)*20-c.distanceKm*8).toFixed(1);
      candidates.sort((a,b)=>b.score-a.score);
      const best = candidates[0];
      const route = await streetRoute(lat,lng,best.lat,best.lng);
      return sendJson(res, 200, { driverId:d.id, bestZone:best, zone:best.zone,
        lat:best.lat, lng:best.lng, distanceKm:+route.distanceKm.toFixed(2),
        etaMin:route.durationMin, geometry:route.geometry, route,
        expectedSurgeMultiplier:best.multiplier,
        reason:'Melhor zona agora: '+(best.zone||'Centro')+' — dinâmico '+(best.multiplier/100).toFixed(2).replace('.',',')+'x, '+best.demand+' demanda / '+best.supply+' online, a '+best.distanceKm+' km.',
        candidates:candidates.slice(0,5), weather:weatherSummary(),
        activeIncentives:activeIncentives(best.lat,best.lng) });
    }
    // Manutenção / lucro
    const mMaintenance = pathname.match(/^\/api\/drivers\/(\d+)\/maintenance$/);
    if (method === 'GET' && mMaintenance) {
      const m = maintenanceInfo(+mMaintenance[1]);
      if (!m) return sendJson(res, 404, { error:'Motorista não encontrado.' });
      return sendJson(res, 200, m);
    }
    if (method === 'POST' && mMaintenance) {
      const b = await readBody(req);
      const d = db.prepare('SELECT * FROM drivers WHERE id=?').get(+mMaintenance[1]);
      if (!d) return sendJson(res, 404, { error:'Motorista não encontrado.' });
      const numOr=(v,cur)=>v==null?cur:Math.max(0,+v||0);
      db.prepare(`UPDATE drivers SET odometerKm=?,lastOilKm=?,lastTireKm=?,lastBrakeKm=?,
          lastReviewKm=?,lastReviewAt=?,fuelPriceCents=?,consumptionKmPerLiter=? WHERE id=?`)
        .run(numOr(b.odometerKm,d.odometerKm||0), numOr(b.lastOilKm,d.lastOilKm||0),
          numOr(b.lastTireKm,d.lastTireKm||0), numOr(b.lastBrakeKm,d.lastBrakeKm||0),
          numOr(b.lastReviewKm,d.lastReviewKm||0),
          b.lastReviewAt===undefined?d.lastReviewAt:(b.lastReviewAt||null),
          b.fuelPriceCents==null?d.fuelPriceCents:Math.max(0,toInt(b.fuelPriceCents)),
          b.consumptionKmPerLiter==null?d.consumptionKmPerLiter:Math.max(1,Math.min(40,+b.consumptionKmPerLiter||10)),
          d.id);
      const cost = (b.cost && typeof b.cost==='object') ? b.cost
        : (b.costKind||b.amountCents ? {kind:b.costKind||b.kind,amountCents:b.amountCents,label:b.label} : null);
      let savedCost=null;
      if (cost && toInt(cost.amountCents)>0) {
        const r=db.prepare('INSERT INTO vehicle_costs (driverId,kind,amountCents,label,odometerKm,createdAt) VALUES (?,?,?,?,?,?)')
          .run(d.id, cleanText(cost.kind||'outro',30), toInt(cost.amountCents),
            cleanText(cost.label||'',120), b.odometerKm==null?(d.odometerKm||0):+b.odometerKm, now());
        savedCost=db.prepare('SELECT * FROM vehicle_costs WHERE id=?').get(Number(r.lastInsertRowid));
        // Lançar custo de óleo/pneu/freio/revisão também marca a manutenção feita.
        const odoNow=b.odometerKm==null?(d.odometerKm||0):+b.odometerKm;
        const col={oil:'lastOilKm',oleo:'lastOilKm',tire:'lastTireKm',pneu:'lastTireKm',pneus:'lastTireKm',
          brake:'lastBrakeKm',freio:'lastBrakeKm',freios:'lastBrakeKm',review:'lastReviewKm',revisao:'lastReviewKm'}[normalizePt(cost.kind||'')];
        if(col)db.prepare(`UPDATE drivers SET ${col}=? WHERE id=?`).run(odoNow,d.id);
        if(col==='lastReviewKm')db.prepare('UPDATE drivers SET lastReviewAt=? WHERE id=?').run(now().slice(0,10),d.id);
      }
      return sendJson(res, 200, { ok:true, savedCost, maintenance:maintenanceInfo(d.id) });
    }
    // Personalização
    const mPaxSuggestions = pathname.match(/^\/api\/passengers\/(\d+)\/suggestions$/);
    if (method === 'GET' && mPaxSuggestions) {
      const sug = passengerSuggestions(+mPaxSuggestions[1]);
      if (!sug) return sendJson(res, 404, { error:'Passageiro não encontrado.' });
      return sendJson(res, 200, { ...sug, smartNotifications:smartNotifications('passenger',+mPaxSuggestions[1]) });
    }
    const mShiftPlan = pathname.match(/^\/api\/drivers\/(\d+)\/shift-plan$/);
    if (method === 'GET' && mShiftPlan) {
      const plan = driverShiftPlan(+mShiftPlan[1]);
      if (!plan) return sendJson(res, 404, { error:'Motorista não encontrado.' });
      return sendJson(res, 200, plan);
    }
    if (method === 'GET' && pathname === '/api/smart-notifications') {
      const role = u.searchParams.get('role')==='driver'?'driver':'passenger';
      const userId = toInt(u.searchParams.get('userId')||u.searchParams.get('id'));
      if (!userId) return sendJson(res, 400, { error:'Informe role e userId.' });
      return sendJson(res, 200, { role, userId, notifications:smartNotifications(role,userId),
        smartNotifications:smartNotifications(role,userId) });
    }
    // Modo segurança do passageiro
    const mSafetyMode = pathname.match(/^\/api\/passengers\/(\d+)\/safety-mode$/);
    if (method === 'POST' && mSafetyMode) {
      const b = await readBody(req);
      const p = db.prepare('SELECT * FROM passengers WHERE id=?').get(+mSafetyMode[1]);
      if (!p) return sendJson(res, 404, { error:'Passageiro não encontrado.' });
      if (b.enabled && !getSettingsRow().safetyModeEnabled)
        return sendJson(res, 409, { error:'Modo segurança desativado pelo admin no momento.' });
      db.prepare('UPDATE passengers SET safetyMode=? WHERE id=?').run(b.enabled?1:0,p.id);
      return sendJson(res, 200, { ok:true, passengerId:p.id, safetyMode:!!b.enabled, enabled:!!b.enabled,
        passenger:publicPassenger(db.prepare('SELECT * FROM passengers WHERE id=?').get(p.id)),
        note:b.enabled?'Modo segurança ativo: código obrigatório, compartilhamento automático e preferência por motoristas experientes.':'Modo segurança desativado.' });
    }
    // Áudio de socorro: só a categoria da frase é guardada, nunca a transcrição.
    const mDistress = pathname.match(/^\/api\/rides\/(\d+)\/distress$/);
    if (method === 'POST' && mDistress) {
      const b = await readBody(req);
      const ride = db.prepare('SELECT * FROM rides WHERE id=?').get(+mDistress[1]);
      if (!ride) return sendJson(res, 404, { error:'Corrida não encontrada.' });
      const t = normalizePt(b.transcript||b.text||'');
      if (!t.trim()) return sendJson(res, 400, { error:'Informe a transcrição.' });
      const phrases=[
        ['socorro','pedido de socorro'],['me ajuda','pedido de ajuda'],['preciso de ajuda','pedido de ajuda'],
        ['para o carro','pediu para parar o carro'],['pare o carro','pediu para parar o carro'],
        ['chama a policia','pediu polícia'],['chamar a policia','pediu polícia'],
        ['nao quero','recusa/desconforto'],['sai daqui','pediu para sair'],['me solta','pediu para ser solto'],
        ['estou com medo','relatou medo'],['liga para a policia','pediu polícia']];
      const hit = phrases.find(([p])=>t.includes(p));
      if (!hit) return sendJson(res, 200, { detected:false, phrase:null, action:null });
      const detail='Áudio de socorro detectado na corrida #'+ride.id+': '+hit[1]+' ('+(b.role||'passageiro')+' #'+toInt(b.userId)+'). Transcrição não armazenada.';
      const alert=safetyAlert(ride,'distress_audio',detail,ride.fromLat,ride.fromLng);
      emitEvent('admin',null,'safety',{kind:'distress_audio',rideId:ride.id,detail});
      logAdmin('audio-socorro',detail);
      // Silencioso: só o admin é alertado (não avisa a outra parte no carro).
      return sendJson(res, 200, { detected:true, phrase:hit[0], category:hit[1],
        action:'admin_alerted', alert, emergency:emergencyInfoFor(ride,ride.fromLat,ride.fromLng) });
    }

    if (method === 'GET') return serveStatic(req, res, pathname);
    res.writeHead(404); res.end('não encontrado');
  } catch (e) {
    console.error(e);
    const status=e.status&&e.status>=400&&e.status<600?e.status:500;
    sendJson(res, status, { error: e.expose?e.message:'Erro interno. Tente de novo em instantes.', code:status===500?'internal_error':'request_error' });
  }
});

process.on('unhandledRejection',e=>console.error('unhandledRejection',e));
process.on('uncaughtException',e=>console.error('uncaughtException',e));
server.on('clientError',(e,socket)=>{try{socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');}catch{}});
server.listen(PORT, HOST, () => console.log(`Via (novo) no ar em http://localhost:${PORT} — banco ${DB_PATH}`));
