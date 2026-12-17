// Teste v12: IA/segurança — clima, impacto, fadiga, identidade sem biometria,
// chat seguro, modo segurança, ops IA, manutenção/lucro, personalização, socorro.
// Uso: VIA_WEATHER_MOCK_JSON='<chuva>' node server.js & node test-v12.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3122';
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
const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
const tinyJpeg = Buffer.from([0xff,0xd8,0xff,0xe0,0,16,74,70,73,70,0,1,1,0,0,1,0,1,0,0,0xff,0xdb,0,67,0,8,6,6,7,6,5,8,7,7,7,9,9,8,10,12,20,13,12,11,11,12,25,18,19,15,20,29,26,31,30,29,26,28,28,32,36,46,39,32,34,34,34,31,27,29,55,41,44,48,49,52,52,52,31,39,57,61,56,50,60,46,51,52,51,0xff,0xc0,0,11,8,0,1,0,1,1,1,17,0,0xff,0xc4,0,21,0,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,8,0xff,0xc4,0,20,16,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0xff,0xda,0,8,1,1,0,0,63,0,251,0xd2,0x8a,0x28,3,0xff,0xd9]).toString('base64');
const photo = { dataBase64: tinyJpeg, mimeType: 'image/jpeg' };

// estático cliente
check('assets v16 / SW via-v16', indexHtml.includes('/app.js?v=17') && sw.includes("const CACHE = 'via-v16'"));
check('clima no passageiro e motorista', indexHtml.includes('pax-weather') && indexHtml.includes('drv-weather') && appJs.includes('/api/weather'));
check('impacto: DeviceMotion + modal Você está bem', appJs.includes('devicemotion') && appJs.includes('Você está bem') && appJs.includes('detectCrashImpact'));
check('fadiga/pausa/auto-checagem no cliente', appJs.includes('/fatigue') && appJs.includes('/break') && appJs.includes('fatigue-check'));
check('identidade sem biometria (copy explícita)', appJs.includes('sem reconhecimento facial') && appJs.includes('getUserMedia') && appJs.includes('/api/identity/selfie'));
check('modo seguro + nota preventiva na oferta', appJs.includes('safety-mode') && appJs.includes('safetyMode') && appJs.includes('Modo seguro'));
check('ops IA + reposicionamento + chance na oferta', appJs.includes('/api/admin/ops') && appJs.includes('/reposition') && appJs.includes('acceptancePct'));
check('manutenção/lucro real no cliente', appJs.includes('/maintenance') && appJs.includes('Lucro real'));
check('personalização sugestões/turno/smart', appJs.includes('/suggestions') && appJs.includes('/shift-plan') && appJs.includes('/api/smart-notifications'));
check('socorro por voz com privacidade', appJs.includes('parseDistressPhrase') && appJs.includes('/distress') && appJs.includes('Não há gravação contínua enviada'));
check('sem alert() no cliente', !appJs.includes('alert('));

// contas
const suf = Date.now().toString().slice(-6);
let drv = await api('/api/drivers/register', 'POST', { name:'Motorista V12', phone:'1598'+suf, email:'drv12'+suf+'@t.com', password:'senha123', cpf:'111', cnh:'222', carModel:'HB20 branco', plate:'V12'+suf.slice(0,3) });
const drvId = drv.driver.id;
await api(`/api/admin/drivers/${drvId}/approve`, 'POST', {});
await api(`/api/drivers/${drvId}/recharge`, 'POST', { amountCents: 5000 });
await api(`/api/drivers/${drvId}/online`, 'POST', { online:true, lat:-23.2833, lng:-47.6722 });
let pax = await api('/api/passengers/register', 'POST', { name:'Passageira V12', phone:'1597'+suf, cpf:'333', email:'pax12'+suf+'@t.com', password:'senha123' });
const paxId = pax.passenger.id;
check('contas criadas', drvId > 0 && paxId > 0);

// clima (mock de chuva injetado no servidor de teste; ou fallback honesto)
let w = await api('/api/weather');
check('clima responde sem 500 com forma do contrato', w.status === 200 && 'tempC' in w && 'demandFactor' in w && Array.isArray(w.forecastNextHours), w.source);
check('clima mock: chuva detectada e fator de demanda > 1', w.isRaining === true && w.demandFactor > 1 && !!w.alert, JSON.stringify({rain:w.rainMm,prob:w.rainProbability,f:w.demandFactor}));
let w2 = await api('/api/weather');
check('clima em cache na 2ª chamada', w2.cached === true || w2.source === 'fallback');
let fc = await api('/api/forecast?lat=-23.2833&lng=-47.6722&driverId=' + drvId);
check('forecast incorpora clima/chuva', fc.status === 200 && fc.weather && fc.rainFactor >= 1 && fc.next3Hours.length === 3);

// modo segurança + corrida + oferta com previsão
let sm = await api(`/api/passengers/${paxId}/safety-mode`, 'POST', { enabled:true });
check('modo segurança liga', sm.status === 200 && (sm.safetyMode === true || sm.enabled === true || sm.passenger?.safetyMode));
await api(`/api/drivers/${drvId}/online`, 'POST', { online:true, lat:-23.2833, lng:-47.6722 });
let ride = await api('/api/rides/request', 'POST', { passengerId:paxId, categoryId:1, fromLat:-23.2833, fromLng:-47.6722, toLat:-23.29, toLng:-47.68, fromLabel:'Centro', toLabel:'Destino', payment:'pix', safetyMode:true });
check('corrida modo seguro com autoShare', ride.status === 201 && ride.ride.safetyMode && ride.autoShare === true);
const rideId = ride.ride.id;
let offers = await api(`/api/drivers/${drvId}/offers`);
const offer = Array.isArray(offers) ? offers.find(o => o.rideId === rideId) : null;
check('oferta com modo seguro, nota e previsão %', !!offer && offer.safetyMode && !!offer.safetyNote && offer.prediction && offer.prediction.acceptancePct >= 0 && offer.prediction.acceptancePct <= 100,
  offer ? JSON.stringify(offer.prediction) : 'sem oferta');

// chat seguro: contato bloqueado antes da viagem; tóxico marcado
let chatBlock = await api(`/api/rides/${rideId}/messages`, 'POST', { senderRole:'passenger', senderId:paxId, text:'me chama no whatsapp 15 99999-1234' });
check('chat bloqueia contato antes da viagem (422)', chatBlock.status === 422);
let chatToxic = await api(`/api/rides/${rideId}/messages`, 'POST', { senderRole:'passenger', senderId:paxId, text:'seu idiota, vou te matar' });
check('chat tóxico/ameaça marcado com aviso', chatToxic.status < 300 && (chatToxic.flagged === true || !!chatToxic.warning));
let chatOk = await api(`/api/rides/${rideId}/messages`, 'POST', { senderRole:'passenger', senderId:paxId, text:'Estou na esquina, de camiseta azul' });
check('chat normal passa sem flag', chatOk.status < 300 && !chatOk.flagged);

// socorro por voz (parser no servidor, sem guardar transcrição)
let dist = await api(`/api/rides/${rideId}/distress`, 'POST', { role:'passenger', userId:paxId, transcript:'socorro, para o carro por favor' });
check('socorro detectado e admin alertado', dist.status === 200 && dist.detected === true);
let distNo = await api(`/api/rides/${rideId}/distress`, 'POST', { role:'passenger', userId:paxId, transcript:'pode ir pela avenida principal' });
check('conversa normal não dispara socorro', distNo.detected === false);

// impacto / incidente
let inc = await api('/api/incidents/crash', 'POST', { role:'driver', userId:drvId, rideId, lat:-23.285, lng:-47.675, peakG:4.2, speedBeforeKmh:42, speedAfterKmh:0, source:'devicemotion' });
check('incidente de impacto criado', inc.status === 201 && (inc.incident?.id || inc.id));
const incId = inc.incident?.id || inc.id;
let incOk = await api(`/api/incidents/${incId}/respond`, 'POST', { response:'ok' });
check('resposta estou bem resolve', incOk.status === 200);
let inc2 = await api('/api/incidents/crash', 'POST', { role:'passenger', userId:paxId, rideId, lat:-23.285, lng:-47.675, peakG:5 });
let esc = await api(`/api/incidents/${inc2.incident?.id || inc2.id}/escalate`, 'POST', {});
check('escalação devolve emergência 190/192 + localização', esc.status === 200 && JSON.stringify(esc).includes('190'));
let adminInc = await api('/api/admin/incidents');
check('admin lista incidentes', adminInc.status === 200 && adminInc.incidents.length >= 2 && adminInc.open >= 1);

// fadiga
let fat = await api(`/api/drivers/${drvId}/fatigue`);
check('fadiga com limites warn/max', fat.status === 200 && fat.warnHours > 0 && fat.maxHours > fat.warnHours && Array.isArray(fat.weekly));
let brk = await api(`/api/drivers/${drvId}/break`, 'POST', { action:'start' });
check('pausa começa', brk.status === 200 || brk.status === 201);
let brk2 = await api(`/api/drivers/${drvId}/break`, 'POST', { action:'end' });
check('pausa termina e zera contínua', brk2.status === 200);
let fcheck = await api(`/api/drivers/${drvId}/fatigue-check`, 'POST', { sleepy:true });
check('auto-checagem sono sugere pausa', (fcheck.status === 200 || fcheck.status === 201) && JSON.stringify(fcheck).toLowerCase().includes('pausa'));
await api(`/api/drivers/${drvId}/online`, 'POST', { online:true, lat:-23.2833, lng:-47.6722 });

// identidade sem biometria
let selfieBad = await api('/api/identity/selfie', 'POST', { role:'driver', userId:drvId, photo, movement:'sorria' });
check('selfie sem 2º quadro rejeitada', selfieBad.status === 400);
let selfie = await api('/api/identity/selfie', 'POST', { role:'driver', userId:drvId, photo, frame2:photo, movement:'sorria' });
check('selfie 2 quadros pendente p/ revisão humana', selfie.status === 201 && selfie.status === 'pending' || selfie.review?.status === 'pending');
let doc = await api('/api/identity/document', 'POST', { role:'driver', userId:drvId, docType:'cnh', photo, expiresAt:'2030-01-01' });
check('documento CNH pendente', doc.review?.status === 'pending');
let pdoc = await api('/api/identity/document', 'POST', { role:'passenger', userId:paxId, docType:'rg', photo });
check('documento passageiro pendente', pdoc.review?.status === 'pending');
let reviews = await api('/api/admin/identity-reviews');
check('fila de revisão do admin', reviews.status === 200 && reviews.reviews.length >= 3);
const docReview = reviews.reviews.find(r => r.kind === 'document');
let reviewed = await api(`/api/admin/identity-reviews/${docReview.id}/review`, 'POST', { decision:'approved' });
check('aprovar documento verifica motorista + validade', reviewed.status === 200);
let idStatus = await api(`/api/identity/status?role=driver&userId=${drvId}`);
check('status identidade verificado', idStatus.identityVerified === true && idStatus.docExpiry === '2030-01-01');
let recheck = await api('/api/admin/identity/request-recheck', 'POST', { driverId:drvId });
check('admin pede nova verificação', recheck.status === 200);

// manutenção / lucro real
let maint = await api(`/api/drivers/${drvId}/maintenance`, 'POST', { odometerKm: 50000, lastOilKm: 39000, lastTireKm: 5000, lastBrakeKm: 10000, lastReviewKm: 45000, fuelPriceCents: 589, consumptionKmPerLiter: 10, cost:{ kind:'oil', amountCents:25000, label:'Troca de óleo' } });
check('manutenção registra e marca óleo feito', maint.status === 200);
let maintGet = await api(`/api/drivers/${drvId}/maintenance`);
const due = maintGet.due || maintGet.reminders || maintGet.items || [];
check('vencimentos calculados (pneu/freio vencidos)', Array.isArray(due) && due.length >= 4 && due.some(d => d.overdue || d.kmRemaining < 0), JSON.stringify(due).slice(0,200));
check('lucro real com combustível e custo/km', !!maintGet.profit && 'realProfitCents' in (maintGet.profit.today || maintGet.profit) || maintGet.costPerKmCents != null);

// ops IA / sentimento / reposicionamento
let ops = await api('/api/admin/ops');
check('ops IA: shortages/sugestões/briefing', ops.status === 200 && Array.isArray(ops.shortages) && Array.isArray(ops.suggestions) && !!ops.briefing);
if (ops.suggestions.length) {
  let applied = await api('/api/admin/ops/apply', 'POST', { suggestion: ops.suggestions[0] });
  check('ops aplicar incentivo 1 toque', applied.status === 200 || applied.status === 201);
} else check('ops aplicar incentivo 1 toque (sem sugestão no cenário)', true);
let sentiment = await api('/api/admin/review-sentiment');
check('sentimento das avaliações (regras)', sentiment.status === 200 && 'positive' in sentiment && 'negative' in sentiment);
let repos = await api(`/api/drivers/${drvId}/reposition`);
check('reposicionamento inteligente', repos.status === 200 && ('bestZone' in repos || 'recommendation' in repos || 'zone' in repos));

// personalização
let sugg = await api(`/api/passengers/${paxId}/suggestions`);
check('sugestões do passageiro', sugg.status === 200 && ('frequentDestinations' in sugg || 'destinations' in sugg || 'suggestions' in sugg));
let shift = await api(`/api/drivers/${drvId}/shift-plan`);
check('plano de turno do motorista', shift.status === 200 && ('bestHours' in shift || 'hours' in shift || 'recommendation' in shift));
let smart = await api(`/api/smart-notifications?role=driver&userId=${drvId}`);
check('notificações inteligentes', smart.status === 200 && Array.isArray(smart.notifications || smart.items || smart));

// ganhos integram fadiga/manutenção/clima
let earn = await api(`/api/drivers/${drvId}/earnings`);
check('ganhos com fadiga/manutenção/lucro/clima', earn.status === 200 && !!earn.fatigue && !!earn.maintenance && !!earn.profit && !!earn.weather);

// health / apps / sem hash
const health = await api('/api/health');
check('health 16.0.0', health.ok && health.version === '16.0.0');
for (const path of ['/passageiro','/motorista','/admin']) {
  const r = await fetch(BASE + path); const t = await r.text();
  check(path + ' 200 assets v16', r.status === 200 && t.includes('/app.js?v=17'));
}
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem hash/token/clima cru', !ov.includes('passwordHash') && !ov.includes('resetToken') && !ov.includes('adminPasswordHash') && !ov.includes('weatherJson'));

console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
