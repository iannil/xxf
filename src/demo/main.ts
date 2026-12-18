import './style.css';
import { createRiskSDK, type RiskSDK, type RiskSnapshot } from '../sdk';
import { renderAudioBar } from './components/audioBar';
import { renderCollectorGrid } from './components/collectorGrid';
import { mountSliderLab } from './components/sliderLab';
import { mountTokenPanel } from './components/tokenPanel';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <div class="lab-shell">
    <header class="lab-header">
      <div>
        <h1>XXF · Browser Fingerprinting &amp; Risk Control SDK Lab</h1>
        <p>独立复刻 AWSC / fireyejs 风格前端风控采集体系（含实时 AudioContext 静音占流链路、11 项设备指纹、滑块轨迹与风控 Token 封包）</p>
      </div>
      <span class="badge neutral">Zero Runtime Deps · window.__fyModule</span>
    </header>
    <section id="audio-bar-slot"></section>
    <section class="split-grid">
      <div class="panel" id="slider-lab-slot"></div>
      <div class="panel" id="token-panel-slot"></div>
    </section>
    <section class="panel" id="collector-grid-slot"></section>
  </div>
`;

const audioBarSlot = document.querySelector<HTMLElement>('#audio-bar-slot')!;
const sliderLabSlot = document.querySelector<HTMLElement>('#slider-lab-slot')!;
const tokenPanelSlot = document.querySelector<HTMLElement>('#token-panel-slot')!;
const collectorGridSlot = document.querySelector<HTMLElement>('#collector-grid-slot')!;

let sdk: RiskSDK = createRiskSDK({ appKey: 'xxf-lab' });
let unsubscribe: (() => void) | null = null;

const tokenControls = mountTokenPanel(tokenPanelSlot, () => sdk);

const renderAll = (snapshot: RiskSnapshot) => {
  renderAudioBar(audioBarSlot, snapshot, {
    onResume: () => {
      void sdk.resumeAudio();
    },
    onRelease: () => {
      void sdk.releaseAudio();
    },
    onReinit: () => {
      void bootFreshSdk();
    }
  });
  renderCollectorGrid(collectorGridSlot, snapshot);
};

async function bootFreshSdk() {
  unsubscribe?.();
  await sdk.destroy();
  sdk = createRiskSDK({ appKey: 'xxf-lab' });
  unsubscribe = sdk.subscribe((snap) => renderAll(snap));
  sdk.init();
  renderAll(sdk.getSnapshot());
  await sdk.ready();
  renderAll(sdk.getSnapshot());
  tokenControls.refresh();
}

mountSliderLab(sliderLabSlot, () => sdk, () => {
  tokenControls.refresh();
});

unsubscribe = sdk.subscribe((snap) => renderAll(snap));
sdk.init();
renderAll(sdk.getSnapshot());
void sdk.ready().then((snap) => {
  renderAll(snap);
  tokenControls.refresh();
});
