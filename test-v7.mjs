// Teste v7 do Via (novo): carrinho estilo Waze/Google + layout padrão Uber.
// Carrinho desenhado do zero (SVG próprio): para-brisa, vidro traseiro, teto com
// faixa verde Via, retrovisores, 4 rodas, faróis, lanternas, sombra e halo branco.
// Layout Uber: mapa herói, barra "Para onde?" flutuante, campos cinza, categorias
// selecionáveis com botão preto de confirmar, monocromático (verde só sinal).
// Uso: node test-v7.mjs [baseUrl]  (banco fresco)
import { readFileSync } from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:3108';
let pass = 0, fail = 0;
function check(name, cond, extra = '') { if (cond) { pass++; console.log('PASS', name, extra); } else { fail++; console.log('FAIL', name, extra); } }

const appJs = readFileSync(new URL('./public/app.js', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
const styles = readFileSync(new URL('./public/styles.css', import.meta.url), 'utf8');
const sw = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');

// ---- carrinho estilo Waze/Google (SVG próprio, detalhado) ----
check('carSvg existe (desenho próprio)', appJs.includes('function carSvg()'));
for (const part of ['car-windshield', 'car-glass-reflection', 'car-roof', 'car-stripe', 'car-mirrors',
  'car-wheels', 'car-headlights', 'car-taillights', 'car-shadow', 'car-glass-canopy', 'car-cone']) {
  check('carrinho tem ' + part, appJs.includes(part));
}
check('faixa de LED na frente e lanternas vermelhas atrás',
  appJs.includes('#fef9c3') && appJs.includes('car-taillights') && appJs.includes('#ef4444'));
check('faixa verde Via no teto', appJs.includes('car-stripe') && appJs.includes('#16a34a'));
check('carro premium sem halo cartoon (v9)', !appJs.includes('car-body-halo') && appJs.includes('car-glass-canopy'));
check('carrinho ao vivo grande (52px) com cone nav',
  appJs.includes('makeCarEl(heading || 0, 52, { nav: true })') && styles.includes('.car-live.nav .car-cone'));
check('carrinhos próximos e frota admin menores (36px)',
  (appJs.match(/makeCarEl\(d\.heading \|\| 0, 36\)/g) || []).length === 2);
check('fallback Leaflet usa o mesmo carrinho (divIcon com rotação)',
  appJs.includes('function makeCarIcon(') && appJs.includes('L.divIcon') &&
  (appJs.match(/makeCarIcon\(d\.heading \|\| 0, 36\)/g) || []).length === 2 &&
  appJs.includes('makeCarIcon(heading || 0, 52, { nav: true })'));
check('marcador ancora no centro e gira com o mapa',
  appJs.includes("anchor: 'center', rotationAlignment: 'map'") && appJs.includes('iconAnchor: [px / 2, px / 2]'));

// rotação pelo menor ângulo (comportamento, extraído do app.js)
const m = appJs.match(/function shortestAngle\(a, b\) \{[^}]+\}/);
check('shortestAngle existe', !!m);
if (m) {
  const shortestAngle = eval('(' + m[0].replace('function shortestAngle', 'function') + ')');
  check('350° -> 10° gira +20 (não -340)', shortestAngle(350, 10) === 20);
  check('10° -> 350° gira -20 (não +340)', shortestAngle(10, 350) === -20);
  check('0° -> 90° gira +90', shortestAngle(0, 90) === 90);
  check('interpolação usa shortestAngle', appJs.includes('shortestAngle(fromPos.heading, target.heading)'));
}

// ---- layout padrão Uber ----
check('mapa herói (68dvh)', styles.includes('.map-wrap{height:min(68dvh,560px)}'));
check('barra "Para onde?" flutuante sobre o mapa',
  indexHtml.includes('id="where-bar"') && indexHtml.includes('Para onde?') &&
  styles.includes('.where-bar{') && styles.includes('height:56px') &&
  styles.includes('body.mode-passenger:not(.auth-needed) .where-bar{display:flex}'));
check('botão agendar (relógio) na barra', indexHtml.includes('where-clock') && appJs.includes('function focusSchedule()'));
check('barra foca o destino', appJs.includes('function focusWhere()'));
check('campos de busca cinza preenchidos sem borda',
  styles.includes('.searchbar .srow{background:#f3f3f3') && styles.includes('.searchbar{background:transparent;border:0'));
check('sugestões com ícone de lugar + nome forte/endereço cinza',
  appJs.includes("icon('pin')") && appJs.includes('sug-text') && styles.includes('.sug-text small'));
check('sheet com cantos 16px e alça 36x4',
  styles.includes('.sheet{border-radius:16px 16px 0 0') && styles.includes('.sheet::before{width:36px;height:4px'));
check('categorias selecionáveis (borda preta 2px + fundo #f6f6f6)',
  appJs.includes('function selectCategory(') && appJs.includes('data-cat=') &&
  styles.includes('.cat-row.selected{border-color:#111;background:#f6f6f6}') &&
  styles.includes('.cat-row{min-height:84px'));
check('categoria mostra lugares, chegada e preço bold à direita',
  appJs.includes('cat-seats') && appJs.includes('Chegada às') && styles.includes('.cat-price{font-size:18px}'));
check('ilustração lateral do carro na linha de categoria (v14)', appJs.includes("'<span class=\"cat-car\">' + carSideSvg()") && appJs.includes('function carSideSvg()'));
check('linha de pagamento + botão primário PRETO de confirmar',
  appJs.includes('pay-line') && appJs.includes('id="confirm-ride-btn"') &&
  appJs.includes("'Escolher Via ' + name") && styles.includes('.choose-actions .confirm-ride'));
check('botão grande 56px', styles.includes('.btn.big{min-height:56px'));
check('placa grande no cartão do motorista', styles.includes('.plate-badge{font-size:19px'));
check('motorista: online pill gigante e uma ação gigante',
  styles.includes('.online-big{min-height:60px;border-radius:999px') &&
  styles.includes('#drv-active .drv-main-action{min-height:64px') &&
  indexHtml.includes('drv-main-action'));
check('oferta com valor manchete', styles.includes('.offer-fare{font-size:44px}'));
check('monocromático: logos pretos, verde só sinal',
  styles.includes('.brand .logo,.auth-logo{background:#111}') &&
  styles.includes('.admin-nav button.active .ic{color:#111}'));

// ---- assets v16 / cache ----
check('assets versionados v15', indexHtml.includes('/styles.css?v=18') && indexHtml.includes('/app.js?v=18'));
check('service worker via-v17 com shell v10', sw.includes("const CACHE = 'via-v17'") && sw.includes('/app.js?v=18'));

// ---- os 3 apps servem localmente ----
for (const path of ['/passageiro', '/motorista', '/admin']) {
  const r = await fetch(BASE + path);
  const t = await r.text();
  check(path + ' serve 200 com assets v16 e barra Para onde', r.status === 200 && t.includes('/app.js?v=18') && t.includes('where-bar'));
}
const ov = await (await fetch(BASE + '/api/overview')).text();
check('overview sem passwordHash', !ov.includes('passwordHash') && !ov.includes('resetToken'));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
