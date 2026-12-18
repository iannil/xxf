import './style.css';
import { createRiskSDK, type RiskSDK, type RiskSnapshot } from '../sdk';
import { DICT, getInitialLang, saveLang, type Lang } from './i18n';
import { renderAudioBar } from './components/audioBar';
import { renderCollectorGrid } from './components/collectorGrid';
import { mountSliderLab } from './components/sliderLab';
import { mountTokenPanel } from './components/tokenPanel';
import { renderVerdictBar } from './components/verdictBar';

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
let lang: Lang = getInitialLang();
const getCopy = () => DICT[lang];

$('#app').innerHTML = `<main class="lab-shell">
  <header class="lab-header"><div><h1 id="lab-title"></h1><p id="lab-subtitle"></p></div>
  <div class="lang-switch" role="group" aria-label="Language"><button id="btn-lang-zh" type="button">中文</button><button id="btn-lang-en" type="button">EN</button></div></header>
  <section id="verdict-bar-slot"></section><section id="audio-bar-slot"></section>
  <section class="split-grid"><div class="panel" id="slider-lab-slot"></div><div class="panel" id="token-panel-slot"></div></section>
  <section class="panel" id="collector-grid-slot"></section></main>`;

const [verdictSlot, audioSlot, sliderSlot, tokenSlot, gridSlot] = ['#verdict-bar-slot', '#audio-bar-slot', '#slider-lab-slot', '#token-panel-slot', '#collector-grid-slot'].map($);
const [titleEl, subEl, zhBtn, enBtn] = ['#lab-title', '#lab-subtitle', '#btn-lang-zh', '#btn-lang-en'].map($);

let sdk: RiskSDK = createRiskSDK({ appKey: 'xxf-lab' }), unsub: (() => void) | null = null, booting = false;
const tokenControls = mountTokenPanel(tokenSlot, () => sdk, getCopy);
const sliderControls = mountSliderLab(sliderSlot, () => sdk, () => tokenControls.refresh(), getCopy);

const renderHeader = () => {
  const t = getCopy();
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = t.docTitle;
  titleEl.textContent = t.title;
  subEl.textContent = t.subtitle;
  zhBtn.className = lang === 'zh' ? 'active' : '';
  enBtn.className = lang === 'en' ? 'active' : '';
};

const renderAll = (snap: RiskSnapshot) => {
  const t = getCopy();
  renderVerdictBar(verdictSlot, snap, t, () => { sdk.resetBehavior(); tokenControls.refresh(); });
  renderAudioBar(audioSlot, snap, { onResume: () => { void sdk.resumeAudio(); }, onRelease: () => { void sdk.releaseAudio(); }, onReinit: () => { void startSdk(true); } }, t);
  renderCollectorGrid(gridSlot, snap, t);
};

const setLang = (next: Lang) => {
  if (next === lang) return;
  lang = next; saveLang(next); renderHeader();
  sliderControls.setLang(); tokenControls.setLang(); renderAll(sdk.getSnapshot());
};
zhBtn.addEventListener('click', () => setLang('zh'));
enBtn.addEventListener('click', () => setLang('en'));

async function startSdk(recreate: boolean) {
  if (recreate && booting) return;
  booting = true;
  try {
    if (recreate) { unsub?.(); unsub = null; await sdk.destroy(); sdk = createRiskSDK({ appKey: 'xxf-lab' }); }
    const cur = sdk;
    unsub = cur.subscribe((s) => { if (sdk === cur) renderAll(s); });
    cur.init(); renderAll(cur.getSnapshot());
    const snap = await cur.ready();
    if (sdk !== cur) return;
    renderAll(snap); tokenControls.refresh();
  } finally { booting = false; }
}

renderHeader();
void startSdk(false);
