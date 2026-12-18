// Teste v16: telas internas motorista (Menu/Perfil/Conta/Carteira/Via Pro)
// + Conta do passageiro, padrão dos prints reais. Dados reais via API.
// Uso: node server.js & node test-v16.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3124';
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

// ---- estrutura: menu motorista ----
check('assets v18 / SW via-v18', html.includes('/app.js?v=23') && html.includes('/styles.css?v=23') &&
  sw.includes("const CACHE = 'via-v22'") && sw.includes('/app.js?v=23'));
check('menu motorista: foto+nível+avaliação e itens grandes na ordem do print',
  appJs.includes('function renderDriverMenu()') && appJs.includes('level-diamond') &&
  appJs.indexOf('>Indicações<') < appJs.indexOf('>Descubra<') &&
  appJs.indexOf('>Descubra<') < appJs.indexOf('>Via Pro<') &&
  appJs.indexOf('>Via Pro<') < appJs.indexOf('>Carteira<') &&
  appJs.indexOf('>Carteira<') < appJs.indexOf('>Conta<') &&
  appJs.includes('Dicas e informações') && css.includes('.drv-menu-big button'));
check('nunca Uber Pro (marca Via)', !appJs.includes('Uber Pro') && appJs.includes('&#10003; Via Pro'));
check('perfil: cards Viagens/Entregas/Relatórios/Destaques',
  appJs.includes('function openDriverProfile()') && appJs.includes('Avaliação média em estrelas') &&
  appJs.includes('Taxa de cancelamento') && appJs.includes('Taxa de aceitação') &&
  appJs.includes('Taxa de satisfação') && appJs.includes('Taxa de pontualidade') &&
  appJs.includes('Destaques da trajetória') && appJs.includes('Ver perfil público') &&
  css.includes('.v16-grid2') && css.includes('.v16-stat'));
check('conta motorista: veículos + lista completa + trocar conta + sair vermelho',
  appJs.includes('function openDriverConta()') &&
  ['Veículos','Portal de oportunidades','Documentos','Repasse de ganhos','Informações fiscais',
   'Gerenciar conta do Via','Editar endereço','Sobre','Seguro','Privacidade','Configurações do app',
   'Trocar conta'].every(x => appJs.includes(x)) &&
  appJs.includes('v16-sair') && css.includes('.v16-sair'));
check('carteira motorista: saldo enorme, transferir, repasses, pix mascarada',
  appJs.includes('function openDriverWallet()') && appJs.includes('v16-saldo-value') &&
  appJs.includes('Transferir') && appJs.includes('Repasses de ganhos') &&
  appJs.includes('Forma de repasse de ganhos') && appJs.includes('pixKeyMasked'));
check('Via Pro: nível, metas com progresso, benefícios honestos',
  appJs.includes('function openViaPro()') && appJs.includes('Suas metas') &&
  appJs.includes('Benefícios') && appJs.includes('v16-goal'));
check('badge Entrada com não lidas real',
  appJs.includes('function updateEntradaBadge') && appJs.includes('unreadNotifications') &&
  css.includes('.nav-badge'));
check('conta passageiro: nome+chips+avatar, grade 2x2, cartões, lista, versão',
  appJs.includes('function renderPaxAccountV16()') && appJs.includes('Não verificado') &&
  ['Ajuda','Carteira','Segurança','Mensagens','Via Fidelidade','Checagem de segurança',
   'Redução estimada de CO₂','Traga amigos para o Via','Família','Idosos','Novidade',
   'Enviar um presente','Contatos','Ganhe dinheiro dirigindo ou fazendo entregas','Grupos salvos',
   'Crie seu Perfil Corporativo','Via para Empresas','Vantagens de parceiros',
   'Gerenciar conta do Via','Jurídico','Via v22.0.0'].every(x => appJs.includes(x)) &&
  css.includes('.pax-grid2') && css.includes('.pax-ring') && css.includes('.pax-novo'));
check('v15 não regrediu: sugestões de endereço + barra de ação',
  appJs.includes("wireAddressField('dest-input'") && appJs.includes('ensureOverlayMounts') &&
  appJs.includes('live-boarding-code'));

// ---- fluxo real: corrida completa gera stats reais ----
const suf = Date.now().toString().slice(-6);
const drv = await api('/api/drivers/register', 'POST', { name: 'Motorista V16', phone: '1598' + suf, email: 'drv16' + suf + '@t.com', password: 'senha123', cpf: '111', cnh: '222', carModel: 'HB20 branco', plate: 'V16' + suf.slice(0, 3) });
const drvId = drv.driver.id;
await api(`/api/admin/drivers/${drvId}/approve`, 'POST', {});
await api(`/api/drivers/${drvId}/recharge`, 'POST', { amountCents: 5000 });
await api(`/api/drivers/${drvId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
const pax = await api('/api/passengers/register', 'POST', { name: 'Passageira V16', phone: '1597' + suf, cpf: '333', email: 'pax16' + suf + '@t.com', password: 'senha123' });
const paxId = pax.passenger.id;

const st0 = await api(`/api/drivers/${drvId}/profile-stats`);
check('profile-stats sem corridas: taxas null (nunca inventadas)',
  st0.status === 200 && st0.trips.acceptanceRate === null && st0.trips.cancellationRate === null &&
  st0.avgRating === null && st0.totals.all === 0 && st0.level === 'Via Prata');

const quote = await api('/api/quote', 'POST', { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2795, toLng: -47.6684 });
const req = await api('/api/rides/request', 'POST', {
  passengerId: paxId, categoryId: quote.categories[0].id,
  fromLat: -23.2833, fromLng: -47.6722, toLat: -23.2795, toLng: -47.6684,
  fromLabel: 'Centro de Boituva', toLabel: 'Rua Augusto Vicentim, Boituva', payment: 'pix', quoteToken: quote.quoteToken
});
const rideId = req.ride && req.ride.id;
const offers = await api(`/api/drivers/${drvId}/offers`);
const offerList = Array.isArray(offers) ? offers : (offers.offers || []);
check('oferta despachada', offerList.length >= 1);
await api(`/api/offers/${offerList[0].id}/accept`, 'POST', {});
await api(`/api/rides/${rideId}/arrived`, 'POST', { driverId: drvId });
const live = await api(`/api/rides/${rideId}/live`);
await api(`/api/rides/${rideId}/start`, 'POST', { driverId: drvId, code: live.ride.boardingCode });
const done = await api(`/api/rides/${rideId}/complete`, 'POST', { driverId: drvId });
check('corrida concluída', done.status === 200, 'status=' + done.status);
await api(`/api/rides/${rideId}/rate`, 'POST', { role: 'passenger', rating: 5 });
await api(`/api/rides/${rideId}/rate`, 'POST', { role: 'driver', rating: 5 });

const st = await api(`/api/drivers/${drvId}/profile-stats`);
check('profile-stats reais: 1 viagem, aceitação 100%, cancelamento 0%, nota 5',
  st.totals.trips === 1 && st.totals.all === 1 && st.trips.acceptanceRate === 100 &&
  st.trips.cancellationRate === 0 && st.avgRating === 5 && st.ratingsCount === 1);
check('metas Via Pro calculadas (aceitação/cancelamento ok, identidade pendente)',
  st.goals.acceptance.ok === true && st.goals.cancellation.ok === true &&
  st.goals.rating.ok === true && st.goals.identity.ok === false);
check('entregas sem dado: satisfação/pontualidade null (-- na tela)',
  st.deliveries.satisfactionRate === null && st.deliveries.punctualityRate === null &&
  st.totals.deliveries === 0);
check('carteira: crédito real presente', st.wallet.creditCents > 0 && st.wallet.creditCents < 5000);

const wd = await api(`/api/drivers/${drvId}/withdraw`, 'POST', { amountCents: 500, pixKey: 'motorista16@teste.com' });
const st2 = await api(`/api/drivers/${drvId}/profile-stats`);
check('saque vira repasse + pix mascarada (nunca inteira)',
  (wd.status === 200 || wd.status === 201) && st2.wallet.withdrawals.length >= 1 &&
  !!st2.wallet.pixKeyMasked && !JSON.stringify(st2).includes('motorista16@teste.com'));

const sum = await api(`/api/passengers/${paxId}/account-summary`);
check('account-summary: nota, não verificado, fidelidade, CO2 real',
  sum.status === 200 && sum.avgRating === 5 && sum.verified === false &&
  sum.loyalty && sum.loyalty.points >= 1 && sum.co2.rides === 1 && sum.co2.km > 0);
check('checagem de segurança X/6 real (PIN/compartilhar/emergência contam)',
  sum.safetyCheck.total === 6 && sum.safetyCheck.done >= 3 && sum.safetyCheck.done <= 6 &&
  sum.safetyCheck.items.find(i => i.key === 'verified').done === false);

const health = await api('/api/health');
check('health 18.0.0', health.ok && health.version === '22.0.0');
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path); const t = await r.text();
  check(path + ' 200 assets v18', r.status === 200 && t.includes('/app.js?v=23'));
}
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem hash/token', !ov.includes('passwordHash') && !ov.includes('resetToken') && !ov.includes('adminPasswordHash'));

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
