// Teste v13: modo prático/profissional estilo Uber — superfície calma,
// uma tela = uma decisão, avançado atrás de Opções/Conta/expansíveis.
// Uso: node server.js & node test-v13.mjs [baseUrl]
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
const indexHtml = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
const readme = fs.readFileSync(new URL('./README.md', import.meta.url), 'utf8');

function section(html, start, end) {
  const a = html.indexOf(start); const b = html.indexOf(end, a + 1);
  return a >= 0 && b > a ? html.slice(a, b) : '';
}
const paxHome = section(indexHtml, 'data-ppane="ride"', 'data-ppane="history"');
const paxAccount = section(indexHtml, 'data-ppane="account"', 'data-ppane="help"');
const drvHome = section(indexHtml, 'data-dpane="offers"', 'data-dpane="earnings"');
const drvEarnings = section(indexHtml, 'data-dpane="earnings"', 'data-dpane="support"');
const drvAccount = section(indexHtml, 'data-dpane="account"', '<!-- ============ ADMIN');
const adminOverview = section(indexHtml, 'data-apane="overview"', 'data-apane="rides"');

// assets / versão
check('assets v16 / SW via-v18', indexHtml.includes('/app.js?v=20') && indexHtml.includes('/styles.css?v=20') && sw.includes("const CACHE = 'via-v19'") && sw.includes('/app.js?v=20'));

// passageiro: home calma
check('home passageiro: Para onde + 1 primário (Ver preços)', paxHome.includes('Para onde vamos?') && paxHome.includes('id="show-cats-btn"') && (paxHome.match(/primary-cta/g) || []).length === 1);
check('home passageiro sem cards avançados na superfície',
  !paxHome.includes('Notificações inteligentes') && !paxHome.includes('Segurança e compartilhar') &&
  !paxHome.includes('Motoristas próximos') && !paxHome.includes('weather-card') && !paxHome.includes('Fidelidade'));
check('clima vira selinho só com chuva', appJs.includes('weather-badge') && appJs.includes('rainPct >= 50') && !appJs.includes('weather-card'));
check('atalhos limitados a 2 (recentes/sugestões)', appJs.includes('list.slice(0, 2)') && appJs.includes('dests.slice(0, 2)'));
check('opções fechadas por padrão com avançado dentro',
  paxHome.includes('<details id="ride-options" class="calm-options">') && !paxHome.includes('id="ride-options" class="calm-options" open') &&
  ['stop-input', 'coupon-input', 'sched-datetime', 'third-name', 'assistance-flag', 'ride-safety-mode', 'route-alternatives', 'split-phone']
    .every(id => paxHome.indexOf('id="ride-options"') < paxHome.indexOf('id="' + id + '"')));
check('fluxo em passos: categorias substituem Ver preços (1 primário)',
  appJs.includes("$('show-cats-btn').classList.add('hidden')") && appJs.includes('confirm-ride-btn') && appJs.includes('openRideOptions'));
check('preço limpo: detalhamento só na categoria selecionada',
  css.includes('.cat-row .price-breakdown{display:none}') && css.includes('.cat-row.selected .price-breakdown{display:block}'));

// motorista: home calma
check('home motorista: hoje + ficar online (1 primário)',
  drvHome.includes('id="drv-today-mini"') && drvHome.includes('id="online-btn"') &&
  (drvHome.match(/primary-cta/g) || []).length === 1);
check('home motorista sem cards empilhados',
  !drvHome.includes('stat-grid') && !drvHome.includes('Meta do dia') && !drvHome.includes('Recarregar') &&
  !drvHome.includes('<h3>Ofertas'));
check('1 dica contextual fina (clima/reposicionamento)',
  drvHome.includes('id="drv-context"') && css.includes('.context-slot .reposition-card h3{display:none}'));
check('oferta enxuta: valor/tempo/destino/Aceitar/Recusar, resto em Mais opções',
  appJs.includes('offer-meta') && appJs.includes('class="offer-more"') &&
  appJs.indexOf('offer-accept') < appJs.indexOf('offer-more') &&
  !appJs.includes('chip-stat'));
check('ganhos: hero + detalhes em expansíveis fechados',
  drvEarnings.includes('id="drv-earnings"') &&
  (drvEarnings.match(/<details class="calm-details">/g) || []).length >= 4 &&
  !drvEarnings.includes('calm-details" open'));

// contas em lista estilo Uber
check('conta passageiro em lista (Carteira/Fidelidade/Segurança/Entregas/Assistente/Ajuda)',
  paxAccount.includes('account-menu') && (paxAccount.match(/menu-row/g) || []).length >= 7 &&
  paxAccount.includes('Via Entregas') && paxAccount.includes('Assistente Via'));
check('conta motorista em lista (Veículo/Documentos/Destino/Config/Voz-segurança)',
  drvAccount.includes('account-menu') && (drvAccount.match(/menu-row/g) || []).length >= 6 &&
  drvAccount.includes('Modo destino') && drvAccount.includes('Segurança e identidade'));

// admin: operação limpa primeiro
check('admin: KPIs + operação + mapa antes das análises',
  adminOverview.indexOf('admin-kpis') < adminOverview.indexOf('admin-operations') &&
  adminOverview.indexOf('admin-operations') < adminOverview.indexOf('admin-map') &&
  adminOverview.indexOf('admin-map') < adminOverview.indexOf('Mais análises') &&
  adminOverview.includes('<details class="calm-details admin-more">'));

// geral: hierarquia, alvos, sem sobreposição (regressão v11)
check('tipografia/alvos Uber (título 26, primário 56, menu 60)',
  css.includes('.subpane h2{font-size:26px') && css.includes('min-height:56px') && css.includes('.menu-row{') && css.includes('min-height:60px'));
check('controles do mapa 44px mantidos', css.includes('.map-ctl{width:44px;height:44px'));
check('sem FAB sobre navegação (v11)', css.includes('body.mode-passenger .via-assist-fab,body.mode-driver .via-assist-fab{display:none!important}'));
check('auditoria de toques documentada no README', readme.includes('Auditoria de toques') && readme.includes('≤4 toques'));

// fluxo real: pedir em poucos passos + aceitar em 1 toque (API)
const suf = Date.now().toString().slice(-6);
let drv = await api('/api/drivers/register', 'POST', { name: 'Motorista V13', phone: '1598' + suf, email: 'drv13' + suf + '@t.com', password: 'senha123', cpf: '111', cnh: '222', carModel: 'HB20 branco', plate: 'V13' + suf.slice(0, 3) });
const drvId = drv.driver.id;
await api(`/api/admin/drivers/${drvId}/approve`, 'POST', {});
await api(`/api/drivers/${drvId}/recharge`, 'POST', { amountCents: 5000 });
const on = await api(`/api/drivers/${drvId}/online`, 'POST', { online: true, lat: -23.2833, lng: -47.6722 });
check('ficar online em 1 toque (1 chamada)', on.status === 200 && !!on.driver.online);
let pax = await api('/api/passengers/register', 'POST', { name: 'Passageira V13', phone: '1597' + suf, cpf: '333', email: 'pax13' + suf + '@t.com', password: 'senha123' });
const paxId = pax.passenger.id;
const quote = await api('/api/quote', 'POST', { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.30, toLng: -47.69 });
check('ver preços (cotação com categorias)', quote.status === 200 && Array.isArray(quote.categories) && quote.categories.length >= 1);
const req = await api('/api/rides/request', 'POST', {
  passengerId: paxId, categoryId: quote.categories[0].id,
  fromLat: -23.2833, fromLng: -47.6722, toLat: -23.30, toLng: -47.69,
  fromLabel: 'Centro', toLabel: 'Destino V13', payment: 'pix', quoteToken: quote.quoteToken
});
check('confirmar pede a corrida', req.status === 201 || req.status === 200, 'status=' + req.status);
const offers = await api(`/api/drivers/${drvId}/offers`);
const offerList = Array.isArray(offers) ? offers : (offers.offers || []);
check('oferta chega ao motorista', offerList.length >= 1);
if (offerList.length) {
  const acc = await api(`/api/offers/${offerList[0].id}/accept`, 'POST', { idempotencyKey: 'v13-accept-' + offerList[0].id });
  check('aceitar em 1 toque', acc.status === 200);
}

// health / apps / sem hash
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
