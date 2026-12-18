// Teste v19: catálogo de veículos populares 2012–2026 + tela Veículos
// padrão print + cartão do carro pro passageiro.
// Uso: node server.js & node test-v19.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3129';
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

check('assets v20 / SW via-v22', html.includes('/app.js?v=23') && html.includes('/styles.css?v=23') &&
  sw.includes("const CACHE = 'via-v22'") && sw.includes('/app.js?v=23'));

// catálogo
const cat = await api('/api/vehicles/catalog');
check('catálogo responde com marcas/modelos', cat.status === 200 && cat.brandCount >= 20 && cat.modelCount >= 110,
  `marcas=${cat.brandCount} modelos=${cat.modelCount}`);
const brandNames = cat.brands.map(b => b.brand);
for (const b of ['Volkswagen','Fiat','Chevrolet','Hyundai','Toyota','Honda','Renault','Nissan','Jeep','Ford',
  'Peugeot','Citroën','Mitsubishi','Kia','Caoa Chery','BYD','GWM','Suzuki','Subaru','BMW','Mercedes-Benz','Audi']) {
  check('catálogo tem ' + b, brandNames.includes(b));
}
const allModels = cat.brands.flatMap(b => b.models);
for (const m of ['Gol','Onix','HB20','Corolla','Civic','Kwid','Renegade','Ka','208','C3','L200 Triton','Sportage',
  'Tiggo 8','Dolphin Mini','Haval H6','Jimny','Forester','Série 3','Classe C','Q3','Strada','Hilux','Master']) {
  check('catálogo tem modelo ' + m, allModels.some(x => x.model === m));
}
check('todos os anos dentro de 2012–2026', allModels.every(m => m.yearStart >= 2012 && m.yearEnd <= 2026 && m.yearStart <= m.yearEnd));
check('carrocerias/lugares/categoria em todos', allModels.every(m =>
  ['hatch','sedan','suv','picape','van'].includes(m.bodyType) && m.seats >= 2 && !!m.category));
check('cores com hex', cat.colors.length >= 12 && cat.colors.every(c => /^#[0-9a-f]{6}$/i.test(c.hex)));
const hb20 = allModels.find(m => m.brand === 'Hyundai' && m.model === 'HB20');
check('HB20 hatch 2012–2026', hb20.bodyType === 'hatch' && hb20.yearStart === 2012 && hb20.yearEnd === 2026);

// ilustração + tela veículos + seletor (estrutural)
check('ilustração 3/4 por carroceria na cor', appJs.includes('function vehicleIllustrationSvg') &&
  ['veh-body','veh-glass','veh-roof','veh-hood','veh-wheel','veh-shadow','veh-headlight','veh-grille'].every(x => appJs.includes(x)) &&
  appJs.includes("shapes[body] || shapes.hatch"));
check('tela Veículos padrão print', appJs.includes('function openDriverVehicles') &&
  appJs.includes('Gerenciar veículos') && appJs.includes('Descubra oportunidades de veículos') &&
  appJs.includes('Mais formas de ganhar') && appJs.includes('Portal de Oportunidades') &&
  appJs.includes('veh-add') && appJs.includes('Viagens + Entrega'));
check('seletor Marca→Modelo→Ano→Cor→Placa no cadastro',
  ['d-veh-brand','d-veh-model','d-veh-year','d-veh-color','d-veh-plate'].every(id => html.includes('id="' + id + '"')) &&
  appJs.includes('function fillVehicleSelectors') && appJs.includes('function readVehicleForm'));
check('ano filtrado pelo modelo', appJs.includes('for (let y = m.yearEnd; y >= m.yearStart; y--)'));
check('cartão do carro pro passageiro', appJs.includes('function passengerVehicleCard') &&
  appJs.includes('Confira o carro e a placa antes de entrar') && css.includes('.pax-vehicle-card'));
check('admin lista veículo completo', appJs.includes('vehicleTitleLabel(d.vehicle, d.carModel)') && appJs.includes('lugares'));

// fluxo real: cadastro com catálogo (HB20 2018 branco, igual print)
const health = await api('/api/health');
check('health 19.0.0', health.ok && health.version === '22.0.0' && health.db === 'ok');
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista V19', phone: '15999991901', email: 'v19@teste.com',
  password: 'senha123', cpf: '11122233377', cnh: '12345678903',
  vehicleBrand: 'Hyundai', vehicleModel: 'HB20', vehicleYear: 2018, vehicleColor: 'Branco', plate: 'V19A19' });
check('cadastro com catálogo salva veículo', d.status === 201 && d.driver.vehicle.brand === 'Hyundai' &&
  d.driver.vehicle.model === 'HB20' && d.driver.vehicle.year === 2018 && d.driver.vehicle.color === 'Branco' &&
  d.driver.vehicle.bodyType === 'hatch' && d.driver.vehicle.label === '2018 Hyundai HB20', JSON.stringify(d.driver && d.driver.vehicle));
const driverId = d.driver.id;
let bad = await api('/api/drivers/register', 'POST', { name: 'Ano Errado', phone: '15999991902', email: 'ano@teste.com',
  password: 'senha123', cpf: '111', cnh: '222', vehicleBrand: 'Fiat', vehicleModel: 'Uno', vehicleYear: 2026, vehicleColor: 'Preto', plate: 'ANO1A11' });
check('ano fora do modelo é recusado', bad.status === 400);
let legacy = await api('/api/drivers/register', 'POST', { name: 'Motorista Legado', phone: '15999991903', email: 'legado@teste.com',
  password: 'senha123', cpf: '333', cnh: '444', carModel: 'Onix prata', plate: 'LEG1A11' });
check('cadastro antigo (carModel texto) continua e ganha veículo', legacy.status === 201 &&
  legacy.driver.vehicle.model === 'Onix' && legacy.driver.vehicle.color === 'Prata');

// segundo veículo + troca do ativo
let add = await api(`/api/drivers/${driverId}/vehicles`, 'POST',
  { vehicleBrand: 'Toyota', vehicleModel: 'Corolla', vehicleYear: 2022, vehicleColor: 'Preto', plate: 'V19B22', activate: true });
check('segundo veículo adicionado e ativo', add.status === 201 && add.vehicles.length === 2 &&
  add.vehicle.model === 'Corolla' && add.driver.carModel === 'Toyota Corolla' && add.driver.plate === 'V19B22');
const hb20Id = add.vehicles.find(v => v.model === 'HB20').id;
let act = await api(`/api/drivers/${driverId}/vehicles/${hb20Id}/activate`, 'POST', {});
check('trocar veículo ativo volta pro HB20', act.status === 200 && act.vehicle.model === 'HB20' &&
  act.driver.plate === 'V19A19' && act.vehicles.filter(v => v.active).length === 1);
let edit = await api(`/api/drivers/${driverId}/vehicles/${hb20Id}`, 'POST',
  { vehicleBrand: 'Hyundai', vehicleModel: 'HB20', vehicleYear: 2019, vehicleColor: 'Vermelho', plate: 'V19A19' });
check('editar veículo (ano/cor) salva e sincroniza', edit.status === 200 && edit.vehicle.year === 2019 &&
  edit.vehicle.color === 'Vermelho' && edit.driver.vehicleColor === 'Vermelho');
let list = await api(`/api/drivers/${driverId}/vehicles`);
check('lista de veículos do motorista', list.status === 200 && list.vehicles.length === 2 && list.vehicle.model === 'HB20');

// passageiro vê o carro na corrida ativa
await api(`/api/admin/drivers/${driverId}/approve`, 'POST');
await api(`/api/drivers/${driverId}/recharge`, 'POST', { amountCents: 20000, method: 'Pix' });
await api(`/api/drivers/${driverId}/online`, 'POST', { online: true, lat: -23.2745, lng: -47.6635 });
let p = await api('/api/passengers/register', 'POST', { name: 'Passageiro V19', cpf: '99988877755', phone: '15999991904', email: 'paxv19@teste.com', password: 'senha123' });
let ride = await api('/api/rides/request', 'POST', { passengerId: p.passenger.id, categoryId: 1,
  fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2887, toLng: -47.6707, fromLabel: 'Centro, Boituva', toLabel: 'Praça, Boituva', payment: 'cash' });
const offers = await api(`/api/rides/${ride.ride.id}`);
const offer = offers.offers.find(o => o.status === 'pending');
let acc = await api(`/api/offers/${offer.id}/accept`, 'POST', {});
check('motorista aceita', acc.status === 200 && acc.ride?.status === 'accepted');
let live = await api(`/api/rides/${ride.ride.id}/live`);
check('passageiro vê veículo completo no live', live.driver?.vehicle?.brand === 'Hyundai' &&
  live.driver?.vehicle?.model === 'HB20' && live.driver?.vehicle?.year === 2019 &&
  live.driver?.vehicle?.color === 'Vermelho' && live.driver?.vehicle?.plate === 'V19A19' &&
  live.driver?.vehicle?.bodyType === 'hatch', JSON.stringify(live.driver && live.driver.vehicle));
const ov = await api('/api/overview');
const ovDriver = ov.drivers.find(x => x.id === driverId);
check('overview/admin com veículo e sem hash', ovDriver.vehicle.model === 'HB20' && ovDriver.vehicles.length === 2 &&
  !JSON.stringify(ov).includes('passwordHash'));

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
