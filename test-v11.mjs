// Teste v11: correção da tela do motorista (print real do usuário) —
// mapa nunca preto, splash/onboarding sem travar, controles 44px,
// PT-BR sem "approved" cru, nada flutuando sobre a navegação.
// Uso: node test-v11.mjs [baseUrl]
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3121';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }
const appJs = fs.readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const styles = fs.readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');

// 1. Mapa preto/vazio
check('loading visível do mapa (nunca preto mudo)',
  indexHtml.includes('id="map-loading"') && indexHtml.includes('Carregando mapa') &&
  appJs.includes('setMapLoading(true') && appJs.includes('setMapLoading(false)') &&
  styles.includes('.map-loading'));
check('estilo certo desde o 1º frame (motorista=dark sem troca no load)',
  appJs.includes("seg === 'motorista' ? 'dark' : 'light'") &&
  appJs.includes("style: mapStyleNow === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT"));
check('ruas do estilo escuro clareadas (dark era #181818 sobre #0c0c0c)',
  appJs.includes('brightenDarkMap') && appJs.includes("'highway_minor', 'line-color', '#5a6675'") &&
  appJs.includes("'background', 'background-color', '#232b36'"));
check('fallback automático dark->claro->Leaflet (erro e watchdog)',
  appJs.includes('armMapLoadWatchdog') && appJs.includes('mapStyleFallbackTried') &&
  appJs.includes("map.on('error'") && appJs.includes('initLeafletFallback'));
check('WebGL falhando cai para Leaflet', appJs.includes('WebGL indisponível'));
check('resize após splash/onboarding/layout/orientação',
  appJs.includes('function resizeMapSoon') && appJs.includes("addEventListener('orientationchange', resizeMapSoon)") &&
  (appJs.match(/resizeMapSoon\(\)/g) || []).length >= 5);
check('fundo do mapa neutro (não preto puro)',
  styles.includes('.map-wrap{background:#dfe7ee}') && styles.includes('body.driver-mode .map-wrap{background:#1a2129}'));

// 2. Splash/onboarding travado e cortado
check('splash some sozinho em ~1s e no toque',
  appJs.includes('setTimeout(dismissSplash,900)') && appJs.includes("splash.addEventListener('click',dismissSplash)"));
check('onboarding acima de sheet/topbar/nav (z 3900, splash 4000)',
  styles.includes('.via-onboard{z-index:3900') && styles.includes('.via-splash{z-index:4000}'));
check('onboarding tela cheia centrado com botões visíveis',
  styles.includes('place-items:center') && styles.includes('max-height:calc(100dvh') &&
  appJs.includes('id="onboard-next"') && appJs.includes('id="onboard-skip"'));
check('quem está online/em corrida nunca fica preso no onboarding',
  appJs.includes("(driver&&driver.online)||rideId"));
check('onboarding visto nunca mais aparece + fecha com resize',
  appJs.includes("localStorage.setItem(key,'1')") && appJs.includes("classList.remove('via-onboarding')"));

// 3. Controles gigantes -> círculos 44px só ícone
check('controles do mapa 44x44 circulares',
  styles.includes('.map-ctl{width:44px;height:44px;min-height:44px;border-radius:50%'));
check('texto dos controles escondido (só ícone, 3D mantém rótulo curto)',
  styles.includes('.map-ctl span{display:none}') && styles.includes('.map-ctl-text span{display:block'));
check('controles com aria-label/pressed',
  indexHtml.includes('aria-label="Apontar o mapa para o norte"') &&
  indexHtml.includes('aria-label="Mostrar demanda no mapa"') &&
  appJs.includes("setAttribute('aria-pressed'"));

// 4. "approved" cru na tela
check('status traduzido no cabeçalho/perfil/admin',
  appJs.includes('statusLabel(driver.status)') && appJs.includes('statusLabel(d.status)') &&
  !appJs.includes("+ driver.status +") && !appJs.includes('>${d.status}</span>'));
check('pagamento/veículo/status traduzidos nas listas',
  appJs.includes('paymentLabel(r.payment)') && appJs.includes('vehicleLabel(d.vehicleType)') &&
  appJs.includes("approved:'Aprovado'") && appJs.includes("cash:'Dinheiro'"));
check('cabeçalho do motorista compacto (nome + sublinha)',
  indexHtml.includes('id="drv-sub"') && appJs.includes("$('drv-name').textContent = driver.name;"));

// 5. Sobreposições na nav/badge/ferramentas
check('badge fora do motorista/mobile/onboarding',
  styles.includes('body.driver-mode .map-badge{display:none}') &&
  styles.includes('body.via-onboarding .map-badge{display:none}') &&
  styles.includes('@media (max-width:760px){.map-badge{display:none}}'));
check('FAB do assistente fora dos apps com bottom nav (acesso pela Conta)',
  styles.includes('body.mode-passenger .via-assist-fab,body.mode-driver .via-assist-fab{display:none!important}') &&
  (appJs.match(/toggleAssistant\(true\)/g) || []).length >= 2);
check('idioma/tema dentro do topbar (não flutua sobre mapa/nav)',
  appJs.includes('topbar.insertBefore(tools,topSwitch)') && styles.includes('.via-tools{position:static'));
check('assistente/modal acima do sheet e da nav',
  styles.includes('.via-assistant{z-index:3700') && styles.includes('.via-modal{z-index:3800}'));
check('topbar mobile sem estourar (360px)',
  styles.includes('@media (max-width:560px)') && styles.includes('.top-switch span{display:none}'));
check('assets v16 / SW via-v16',
  indexHtml.includes('/app.js?v=17') && indexHtml.includes('/styles.css?v=17') &&
  sw.includes("const CACHE = 'via-v16'") && sw.includes('/app.js?v=17'));

// HTTP: apps, health, overview sem hash, estilos do mapa acessíveis
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path); const t = await r.text();
  check(path + ' 200 com assets v16 + loading do mapa',
    r.status === 200 && t.includes('/app.js?v=17') && t.includes('map-loading'));
}
const health = await (await fetch(BASE + '/api/health')).json();
check('health versão 16.0.0', health.ok && health.version === '16.0.0' && health.db === 'ok');
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem hash/token', !ov.includes('passwordHash') && !ov.includes('resetToken') && !ov.includes('adminPasswordHash'));
for (const style of ['dark', 'liberty']) {
  try {
    const r = await fetch('https://tiles.openfreemap.org/styles/' + style, { signal: AbortSignal.timeout(10000) });
    check('estilo OpenFreeMap ' + style + ' acessível (HTTP ' + r.status + ')', r.status === 200);
  } catch (e) { check('estilo OpenFreeMap ' + style + ' acessível', false, String(e.message || e)); }
}
console.log(`\nRESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
