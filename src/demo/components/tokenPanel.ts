import { DEFAULT_SECRET_KEY, decodeToken, verifyRiskHeaders, type RiskHeaders, type RiskSDK } from '../../sdk';
import { DICT, type Copy } from '../i18n';

export function mountTokenPanel(
  container: HTMLElement, getSdk: () => RiskSDK, getCopy: () => Copy = () => DICT.zh
): { refresh: () => void; setLang: () => void } {
  let latest: RiskHeaders | null = null, lastRaw = '', lastMode: 'decode' | 'verify' = 'decode';
  container.innerHTML = `<div class="panel-title"><span id="token-title"></span><div class="btn-row"><select id="scene-select"><option value="login">scene: login</option><option value="register">scene: register</option><option value="slider_verify">scene: slider_verify</option><option value="checkout">scene: checkout</option></select><button id="btn-gen-tokens" class="primary"></button></div></div>
    <div id="token-outputs"></div>
    <div class="decoder-box"><div class="decoder-head"><strong id="decoder-title" style="font-size:0.86rem;"></strong><div class="btn-row"><button id="btn-dec-xxf"></button><button id="btn-dec-bh"></button><button id="btn-dec-uid"></button><button id="btn-verify-bundle"></button><button id="btn-dec-custom" class="primary"></button></div></div>
    <textarea class="token-input" id="token-input"></textarea><div id="decode-status" style="margin-top:8px;"></div><pre class="json-out" id="decode-output"></pre></div>`;

  const q = <T extends HTMLElement>(s: string) => container.querySelector<T>(s)!;
  const sceneEl = q<HTMLSelectElement>('#scene-select'), outputsEl = q<HTMLDivElement>('#token-outputs');
  const inputEl = q<HTMLTextAreaElement>('#token-input'), statusEl = q<HTMLDivElement>('#decode-status'), outEl = q<HTMLPreElement>('#decode-output');

  const runDecode = (raw: string) => {
    lastMode = 'decode'; lastRaw = raw; inputEl.value = raw;
    const t = getCopy(), dec = decodeToken(raw), badge = document.createElement('span');
    badge.className = `badge ${dec.valid ? 'ok' : 'danger'}`;
    badge.textContent = dec.valid ? `${t.validPrefix} (${dec.crc32Hex}) · ${dec.kind} · salt=${dec.saltHex}` : `${t.invalidPrefix}: ${dec.error ?? 'Error'}`;
    statusEl.replaceChildren(badge);
    outEl.textContent = JSON.stringify(dec.valid ? dec.payload : dec, null, 2);
  };

  const runVerifyBundle = async () => {
    if (!latest) return;
    lastMode = 'verify';
    const curHeaders = latest, scene = sceneEl.value;
    const res = await verifyRiskHeaders(curHeaders, DEFAULT_SECRET_KEY, {
      expectedScene: scene, requireUid: true, requireBehavior: true, maxAgeMs: 60_000
    });
    const t = getCopy(), badge = document.createElement('span');
    badge.className = `badge ${res.valid ? 'ok' : 'danger'}`;
    badge.textContent = res.valid
      ? `${t.verifyPass} · ${res.verdict?.label ?? 'HUMAN'} (${res.verdict?.botScore ?? 0}/100) · scene=${res.scene}`
      : `${t.verifyFail}: ${res.error ?? 'Error'}`;
    statusEl.replaceChildren(badge);
    outEl.textContent = JSON.stringify({
      valid: res.valid, ...(res.error ? { error: res.error } : {}),
      uid: res.uid, scene: res.scene, appKey: res.appKey,
      verdict: res.verdict,
      serverSliderReport: res.serverSliderReport
        ? { completed: res.serverSliderReport.completed, distanceX: res.serverSliderReport.distanceX, humanScore: res.serverSliderReport.humanScore, anomalies: res.serverSliderReport.anomalies }
        : null
    }, null, 2);
  };

  const renderRows = () => {
    if (!latest) return;
    const t = getCopy();
    const rows: Array<[string, string]> = [['xxf-ua / XXF', latest['xxf-ua']], ['xxf-bh', latest['xxf-bh']], ['xxf-uid', latest['xxf-uid']]];
    outputsEl.innerHTML = rows.map(([l, v], i) => `<div class="token-line"><span class="token-label">${l}</span><code title="${v}">${v}</code><button data-copy-idx="${i}">${t.btnCopy}</button></div>`).join('');
    outputsEl.querySelectorAll<HTMLButtonElement>('button[data-copy-idx]').forEach((btn) => {
      let timer: number | undefined;
      btn.addEventListener('click', () => {
        const cur = getCopy();
        const flash = (txt: string) => { btn.textContent = txt; if (timer !== undefined) window.clearTimeout(timer); timer = window.setTimeout(() => { btn.textContent = getCopy().btnCopy; }, 1200); };
        const text = rows[Number(btn.dataset.copyIdx)]?.[1] ?? '';
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') { flash(cur.copyFail); return; }
        navigator.clipboard.writeText(text).then(() => flash(cur.copied)).catch(() => flash(cur.copyFail));
      });
    });
  };

  const refresh = () => { latest = getSdk().getRiskHeaders(sceneEl.value); renderRows(); runDecode(latest['xxf-ua']); };
  const setLang = () => {
    const t = getCopy();
    q('#token-title').textContent = t.tokenTitle; q('#btn-gen-tokens').textContent = t.btnGen;
    q('#decoder-title').textContent = t.decoderTitle; q('#btn-dec-xxf').textContent = t.btnDecXxf;
    q('#btn-dec-bh').textContent = t.btnDecBh; q('#btn-dec-uid').textContent = t.btnDecUid;
    q('#btn-verify-bundle').textContent = t.btnVerifyBundle;
    q('#btn-dec-custom').textContent = t.btnDecCustom; inputEl.placeholder = t.tokenPh;
    renderRows();
    if (lastMode === 'verify' && latest) void runVerifyBundle();
    else if (lastRaw) runDecode(lastRaw);
  };

  q('#btn-gen-tokens').addEventListener('click', refresh);
  q('#btn-dec-xxf').addEventListener('click', () => latest && runDecode(latest['xxf-ua']));
  q('#btn-dec-bh').addEventListener('click', () => latest && runDecode(latest['xxf-bh']));
  q('#btn-dec-uid').addEventListener('click', () => latest && runDecode(latest['xxf-uid']));
  q('#btn-verify-bundle').addEventListener('click', () => { void runVerifyBundle(); });
  q('#btn-dec-custom').addEventListener('click', () => runDecode(inputEl.value));
  setLang();
  return { refresh, setLang };
}
