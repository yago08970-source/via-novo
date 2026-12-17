// Teste v9 MÁXIMO: mapa livre (barra compacta), carro premium, voz PT-BR,
// navegação interna OSRM, previsão, rotas alternativas, embarque inteligente,
// risco/antifraude, acessibilidade e resumo do admin. Uso: node test-v9.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3119';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
async function api(path, method = 'GET', body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
const FROM = { fromLat: -23.2833, fromLng: -47.6722, toLat: -23.305, toLng: -47.645, fromLabel: 'Centro', toLabel: 'Bairro' };
const appJs = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const styles = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');

// 1. MAPA LIVRE: barra compacta recolhida <= 24dvh, expandir/recolher
check('sheet ativo recolhido com max-height 24dvh (mapa livre)',
  /#drv-active\.map-overlay\.ride-sheet\{\s*max-height:24dvh/.test(styles));
check('sheet do passageiro recolhido com max-height 24dvh',
  /#pax-live\.map-overlay\{max-height:24dvh/.test(styles));
check('expandido pode crescer, recolhido esconde detalhes',
  styles.includes('#drv-active.map-overlay.ride-sheet.expanded') &&
  styles.includes('.ride-sheet.collapsed .ride-details{display:none}'));
check('alça de expandir/recolher nos dois apps',
  indexHtml.includes("toggleRideSheet('driver')") && appJs.includes("toggleRideSheet('passenger')"));
check('recolhe sozinho ao aceitar (nova corrida ativa)',
  appJs.includes('isNewActive') && appJs.includes("setRideSheetExpanded('driver', false)"));
check('compacto mostra ETA + próxima ação + código compacto',
  indexHtml.includes('drv-compact-eta') && indexHtml.includes('drv-next-action') && indexHtml.includes('board-code-compact'));
check('próxima ação muda por estado (Cheguei/Iniciar/Finalizar)',
  appJs.includes('function driverNextAction') && appJs.includes("btn.textContent = 'Cheguei'") &&
  appJs.includes("btn.textContent = 'Iniciar viagem'") && appJs.includes("btn.textContent = 'Finalizar'"));
check('padding do mapa deixa rota/carro acima da barra',
  appJs.includes('padding: { top: 110, bottom: Math.round(window.innerHeight * 0.30)') &&
  appJs.includes('padding: { top: 90, bottom: Math.round(window.innerHeight * 0.32)'));
check('banner de manobra no topo + velocímetro',
  indexHtml.includes('id="nav-banner"') && indexHtml.includes('id="speedometer"') &&
  styles.includes('.nav-banner') && appJs.includes('function updateNavBanner'));

// 2. CARRO PREMIUM: gradientes, canopy, LED, sem halo/anel
for (const part of ['car-body', 'car-glass-canopy', 'car-glass-reflection', 'car-wheels',
                    'car-headlights', 'car-taillights', 'car-mirrors', 'car-shadow', 'car-roof']) {
  check('carro premium tem ' + part, appJs.includes(part));
}
check('v18 carro preto brilhante teto branco', appJs.includes('linearGradient') && appJs.includes('stop-color="#05070a"') && appJs.includes('fill="#ffffff" stroke="#d4dbe6"'));
check('sem halo cartoon e sem anel pulsante', !appJs.includes('car-body-halo') && !appJs.includes('car-live-ring'));
check('v18 carro ao vivo 54px, próximos/admin 40px',
  appJs.includes('makeCarEl(heading || 0, 54)') &&
  (appJs.match(/makeCarEl\(d\.heading \|\| 0, 40\)/g) || []).length === 2);

// 3. VOZ: parser PT-BR (extraído e executado de verdade)
const fnMatch = appJs.match(/function normalizeVoice[\s\S]*?\n}\nfunction parseVoiceCommand[\s\S]*?\n}\n/);
check('parser de voz existe no cliente', !!fnMatch);
if (fnMatch) {
  const parseVoiceCommand = new Function(fnMatch[0] + '; return parseVoiceCommand;')();
  const cases = [['aceitar', 'accept'], ['Aceita a corrida', 'accept'], ['recusar', 'reject'],
    ['cheguei', 'arrived'], ['iniciar viagem', 'start'], ['começar', 'start'],
    ['finalizar', 'complete'], ['concluir', 'complete'], ['navegar', 'navigate'],
    ['abrir o waze', 'navigate'], ['cancelar', 'cancel'], ['bom dia', null], ['', null]];
  for (const [phrase, want] of cases) {
    check('voz "' + phrase + '" -> ' + want, parseVoiceCommand(phrase) === want, String(parseVoiceCommand(phrase)));
  }
}
check('reconhecimento de voz PT-BR com fallback',
  appJs.includes('SpeechRecognition') && appJs.includes("lang = 'pt-BR'") &&
  appJs.includes('não suportado neste navegador'));
check('avisos falados + destino por voz',
  appJs.includes('speechSynthesis') && appJs.includes('Nova corrida') && appJs.includes('function voiceDestination'));
check('toggles de voz nas configurações do motorista',
  indexHtml.includes('set-drv-voice-alerts') && indexHtml.includes('set-drv-voice-commands'));

// 4. ACESSIBILIDADE
check('texto grande + alto contraste (CSS + toggles)',
  styles.includes('body.large-text') && styles.includes('body.high-contrast') &&
  indexHtml.includes('set-large-text') && indexHtml.includes('set-high-contrast') &&
  appJs.includes('via_accessibility'));
check('flag de assistência + nota de entrada no pedido',
  indexHtml.includes('assistance-flag') && indexHtml.includes('cadeira de rodas') && indexHtml.includes('entrance-note'));

// ---- backend ----
let p = await api('/api/passengers/register', 'POST', { name: 'Passageira V9', cpf: '99988877755', phone: '15993330002', email: 'v9@teste.com', password: 'senha123' });
const paxId = p.passenger.id;
let d = await api('/api/drivers/register', 'POST', { name: 'Motorista V9', phone: '15993330001', email: 'mot@v9.com', password: 'senha123', cpf: '11122233355', cnh: '123', carModel: 'HB20 branco', plate: 'V9A01', vehicleType: 'carro' });
const drvId = d.driver.id;
await api(`/api/admin/drivers/${drvId}/approve`, 'POST');
await api(`/api/drivers/${drvId}/recharge`, 'POST', { amountCents: 30000, method: 'Pix' });
await api(`/api/drivers/${drvId}/online`, 'POST', { online: true, lat: -23.2840, lng: -47.6728, heading: 90 });

// 5. rotas alternativas + steps + dica de surge na cotação
let q = await api('/api/quote', 'POST', { ...FROM });
check('cotação traz rotas alternativas com preço por categoria',
  Array.isArray(q.routeAlternatives) && q.routeAlternatives.length >= 1 &&
  q.routeAlternatives.every(a => a.id && a.distanceKm > 0 && a.durationMin > 0 && a.fareByCategory && a.fareByCategory[1] > 0),
  JSON.stringify((q.routeAlternatives || []).map(a => [a.label, a.distanceKm, a.durationMin])));
check('cotação traz instruções passo a passo', Array.isArray(q.steps) && q.steps.length >= 1 && !!q.steps[0].instruction);
check('cotação traz dica de melhor hora (surgeHint)', !!q.surgeHint && typeof q.surgeHint.multiplier === 'number');
let routeAlt = await api(`/api/route?fromLat=${FROM.fromLat}&fromLng=${FROM.fromLng}&toLat=${FROM.toLat}&toLng=${FROM.toLng}&alternatives=1&categoryId=1`);
check('endpoint /api/route?alternatives=1 com tarifa por alternativa',
  Array.isArray(routeAlt.alternatives) && routeAlt.alternatives.length >= 1 && routeAlt.alternatives[0].fareCents > 0);
let nav = await api(`/api/navigation?fromLat=${FROM.fromLat}&fromLng=${FROM.fromLng}&toLat=${FROM.toLat}&toLng=${FROM.toLng}`);
check('endpoint /api/navigation com próxima manobra',
  !!nav.nextStep && !!nav.nextStep.instruction && Array.isArray(nav.steps) && nav.speedLimitKmh > 0,
  nav.nextStep?.instruction);

// 6. embarque inteligente
let pick = await api(`/api/pickup-suggestions?lat=${FROM.fromLat}&lng=${FROM.fromLng}`);
check('sugestões de embarque com distância a pé',
  Array.isArray(pick.suggestions) && pick.suggestions.length >= 1 &&
  typeof pick.suggestions[0].walkingM === 'number' && /Encontre-me aqui/.test(pick.suggestions[0].guidance),
  JSON.stringify(pick.suggestions?.[0]));

// 7. previsão / onde ganhar mais / meta
let fc = await api(`/api/forecast?lat=${FROM.fromLat}&lng=${FROM.fromLng}&driverId=${drvId}`);
check('previsão das próximas 3 horas', Array.isArray(fc.next3Hours) && fc.next3Hours.length === 3 &&
  fc.next3Hours.every(h => h.label && h.surgeLabel && h.demandLevel), JSON.stringify(fc.next3Hours?.map(h => h.label + ' ' + h.surgeLabel)));
check('recomendação onde ganhar mais + otimizador de meta',
  !!fc.bestZone && !!fc.recommendation && !!fc.goalOptimizer && typeof fc.goalOptimizer.ridesNeeded === 'number',
  fc.recommendation);
check('dica de surge pro passageiro na previsão', !!fc.surgeHint && !!fc.surgeHint.text);
let earn = await api(`/api/drivers/${drvId}/earnings`);
check('ganhos trazem previsão v9', !!earn.forecast && Array.isArray(earn.forecast.next3Hours));

// 8. risco da corrida + assistência visível ao motorista
let ride = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'cash',
  assistanceFlag: 'cadeira de rodas', entranceNote: 'portão azul, entrada lateral' });
check('corrida com score de risco calculado',
  ride.risk && typeof ride.risk.score === 'number' && ['baixo', 'médio', 'alto'].includes(ride.risk.level) && ride.risk.reasons.length >= 1,
  JSON.stringify(ride.risk));
check('conta nova + dinheiro pontuam no risco', ride.risk.score >= 40, 'score=' + ride.risk.score);
let offers = await (await fetch(BASE + `/api/drivers/${drvId}/offers`)).json();
check('oferta mostra assistência e nota de entrada',
  (Array.isArray(offers) ? offers : offers.offers || []).some(o => o.assistanceFlag === 'cadeira de rodas' && /portão azul/.test(o.entranceNote || '')),
  JSON.stringify((Array.isArray(offers) ? offers[0] : null)?.assistanceFlag));
let acc = await api(`/api/offers/${ride.dispatched.id}/accept`, 'POST', {});
check('aceite segue funcionando', acc.status === 200);
let live = await api(`/api/rides/${ride.ride.id}/live`);
check('live traz navegação (manobra + limite) e assistência',
  !!live.navigation && !!live.navigation.nextStep && live.navigation.speedLimitKmh > 0 &&
  live.ride.assistanceFlag === 'cadeira de rodas',
  live.navigation?.instruction);
await api(`/api/rides/${ride.ride.id}/arrived`, 'POST');
await api(`/api/rides/${ride.ride.id}/start`, 'POST', { code: ride.ride.boardingCode });
let done = await api(`/api/rides/${ride.ride.id}/complete`, 'POST', { lat: FROM.toLat, lng: FROM.toLng });
check('corrida completa com assistência', done.status === 200);

// rota alternativa escolhida recalcula preço honestamente
const alt = q.routeAlternatives[q.routeAlternatives.length - 1];
let rideAlt = await api('/api/rides/request', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'pix',
  routeAlternative: { id: alt.id, label: alt.label, distanceKm: alt.distanceKm, durationMin: alt.durationMin, geometry: alt.geometry } });
check('alternativa escolhida salva e distancia usada',
  rideAlt.routeAlternative?.id === alt.id && Math.abs(rideAlt.ride.distanceKm - alt.distanceKm) < 0.01,
  `dist=${rideAlt.ride.distanceKm} alt=${alt.distanceKm}`);
if (rideAlt.ride?.id) await api(`/api/rides/${rideAlt.ride.id}/cancel`, 'POST', { by: 'passageiro', reason: 'teste alternativa' });

// agendada com assistência + risco
const when = new Date(Date.now() + 86400000).toISOString();
let sched = await api('/api/rides/schedule', 'POST', { passengerId: paxId, categoryId: 1, ...FROM, payment: 'pix',
  scheduledFor: when, assistanceFlag: 'ajuda para embarcar', entranceNote: 'bloco B' });
check('agendada salva assistência e risco', sched.status === 201 && !!sched.risk, JSON.stringify(sched.risk));

// 9. antifraude: teleporte GPS
await api(`/api/drivers/${drvId}/position`, 'POST', { lat: -23.2840, lng: -47.6728, heading: 90, speedKmh: 0 });
let tele = await api(`/api/drivers/${drvId}/position`, 'POST', { lat: -22.9000, lng: -47.0600, heading: 90, speedKmh: 0 });
check('teleporte GPS gera flag antifraude',
  !!tele.fraudFlag && tele.fraudFlag.kind === 'gps_teleport' && tele.fraudFlag.impliedSpeedKmh > 180,
  JSON.stringify(tele.fraudFlag));
let normal = await api(`/api/drivers/${drvId}/position`, 'POST', { lat: -22.9010, lng: -47.0610, heading: 90, speedKmh: 30 });
check('movimento normal não gera flag nova', !normal.fraudFlag || normal.fraudFlag.alreadyFlagged === true);

// 10. admin IA: resumo + anomalias + export
let summary = await api('/api/admin/summary');
check('resumo do dia gerado automaticamente',
  !!summary.summaryText && typeof summary.rides === 'number' && Array.isArray(summary.anomalies) &&
  Array.isArray(summary.topDrivers), summary.summaryText);
check('resumo lista corridas de risco e flags antifraude',
  summary.riskRides.length >= 1 && summary.fraudFlags.some(f => f.kind === 'gps_teleport'));
const csvRes = await fetch(BASE + '/api/admin/summary?format=csv');
const csv = await csvRes.text();
check('export do resumo em CSV', csvRes.status === 200 && csv.includes('Resumo do dia') && csv.includes('faturamento'));
let ops = await api('/api/admin/operations');
check('operações incluem o resumo v9', !!ops.summary && !!ops.summary.summaryText);

// 11. assets / apps / vazamento
check('assets v16 / SW via-v18', indexHtml.includes('/app.js?v=20') && indexHtml.includes('/styles.css?v=20') &&
  sw.includes("const CACHE = 'via-v19'") && sw.includes('/app.js?v=20'));
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path);
  check(path + ' serve 200', r.status === 200);
}
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem passwordHash/resetToken/adminPasswordHash',
  !ov.includes('passwordHash') && !ov.includes('resetToken') && !ov.includes('adminPasswordHash'));
console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
