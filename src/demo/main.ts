import './style.css';
import { createRiskSDK, type RiskSDK, type RiskSnapshot } from '../sdk';
import { renderAudioBar } from './components/audioBar';
import { renderCollectorGrid } from './components/collectorGrid';
import { mountSliderLab } from './components/sliderLab';
import { mountTokenPanel } from './components/tokenPanel';
import { renderVerdictBar } from './components/verdictBar';

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
$('#app').innerHTML = `<div class="lab-shell">
  <header class="lab-header"><div><h1>小旋风 XXF · 浏览器指纹与人机风控 SDK 实验室</h1>
  <p>零依赖独立前端风控采集体系（实时 AudioContext 音频指纹与占流监控、11 项设备探针、滑块运动学轨迹、AI/CDP 行为检测与加密风控 Token）</p></div>
  <span class="badge neutral">Zero Runtime Deps · window.__xxfModule</span></header>
  <section id="verdict-bar-slot"></section><section id="audio-bar-slot"></section>
  <section class="split-grid"><div class="panel" id="slider-lab-slot"></div><div class="panel" id="token-panel-slot"></div></section>
  <section class="panel" id="collector-grid-slot"></section></div>`;

const [verdictSlot, audioSlot, sliderSlot, tokenSlot, gridSlot] = ['#verdict-bar-slot', '#audio-bar-slot', '#slider-lab-slot', '#token-panel-slot', '#collector-grid-slot'].map($);
let sdk: RiskSDK = createRiskSDK({ appKey: 'xxf-lab' }), unsub: (() => void) | null = null, booting = false;
const tokenControls = mountTokenPanel(tokenSlot, () => sdk);
const renderAll = (snap: RiskSnapshot) => {
  renderVerdictBar(verdictSlot, snap);
  renderAudioBar(audioSlot, snap, { onResume: () => { void sdk.resumeAudio(); }, onRelease: () => { void sdk.releaseAudio(); }, onReinit: () => { void startSdk(true); } });
  renderCollectorGrid(gridSlot, snap);
};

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

mountSliderLab(sliderSlot, () => sdk, () => tokenControls.refresh());
void startSdk(false);
