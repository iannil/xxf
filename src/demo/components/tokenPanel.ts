import { decodeToken, type RiskHeaders, type RiskSDK } from '../../sdk';

export function mountTokenPanel(container: HTMLElement, getSdk: () => RiskSDK): { refresh: () => void } {
  let latest: RiskHeaders | null = null;
  container.innerHTML = `<div class="panel-title"><span>风控 Token 签发 &amp; 反解检视器</span><div class="btn-row"><select id="scene-select"><option value="login">scene: login</option><option value="register">scene: register</option><option value="slider_verify">scene: slider_verify</option><option value="checkout">scene: checkout</option></select><button id="btn-gen-tokens" class="primary">生成风控参数</button></div></div>
    <div id="token-outputs"></div>
    <div style="margin-top:14px;"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap;"><strong style="font-size:0.88rem;">Token 反解器（CRC32 校验 + 解密明文）</strong><div class="btn-row"><button id="btn-dec-xxf">反解 xxf-ua / XXF</button><button id="btn-dec-bh">反解 xxf-bh</button><button id="btn-dec-uid">反解 xxf-uid</button><button id="btn-dec-custom" class="primary">反解输入</button></div></div>
    <textarea class="token-input" id="token-input" placeholder="粘贴任意 XXF1! / BH1! / UID1. token..."></textarea><div id="decode-status" style="margin-top:8px;"></div><pre class="json-out" id="decode-output"></pre></div>`;

  const q = <T extends HTMLElement>(s: string) => container.querySelector<T>(s)!;
  const sceneEl = q<HTMLSelectElement>('#scene-select'), outputsEl = q<HTMLDivElement>('#token-outputs');
  const inputEl = q<HTMLTextAreaElement>('#token-input'), statusEl = q<HTMLDivElement>('#decode-status'), outEl = q<HTMLPreElement>('#decode-output');

  const runDecode = (raw: string) => {
    inputEl.value = raw;
    const dec = decodeToken(raw), badge = document.createElement('span');
    badge.className = `badge ${dec.valid ? 'ok' : 'danger'}`;
    badge.textContent = dec.valid ? `HMAC+CRC32 VALID (${dec.crc32Hex}) · kind=${dec.kind} · salt=${dec.saltHex}` : `INVALID: ${dec.error ?? 'Unknown error'}`;
    statusEl.replaceChildren(badge);
    outEl.textContent = JSON.stringify(dec.valid ? dec.payload : dec, null, 2);
  };

  const refresh = () => {
    latest = getSdk().getRiskHeaders(sceneEl.value);
    const rows: Array<[string, string]> = [['xxf-ua / XXF', latest['xxf-ua']], ['xxf-bh', latest['xxf-bh']], ['xxf-uid', latest['xxf-uid']]];
    outputsEl.innerHTML = rows.map(([l, v], i) => `<div class="token-line"><span style="font-family:var(--mono);font-size:0.8rem;color:var(--muted);">${l}</span><code title="${v}">${v}</code><button data-copy-idx="${i}">复制</button></div>`).join('');
    outputsEl.querySelectorAll<HTMLButtonElement>('button[data-copy-idx]').forEach((btn) => {
      let timer: number | undefined;
      btn.addEventListener('click', () => {
        const flash = (t: string) => { btn.textContent = t; if (timer !== undefined) window.clearTimeout(timer); timer = window.setTimeout(() => { btn.textContent = '复制'; }, 1200); };
        const text = rows[Number(btn.dataset.copyIdx)]?.[1] ?? '';
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') { flash('复制失败'); return; }
        navigator.clipboard.writeText(text).then(() => flash('已复制')).catch(() => flash('复制失败'));
      });
    });
    runDecode(latest['xxf-ua']);
  };

  q('#btn-gen-tokens').addEventListener('click', refresh);
  q('#btn-dec-xxf').addEventListener('click', () => latest && runDecode(latest['xxf-ua']));
  q('#btn-dec-bh').addEventListener('click', () => latest && runDecode(latest['xxf-bh']));
  q('#btn-dec-uid').addEventListener('click', () => latest && runDecode(latest['xxf-uid']));
  q('#btn-dec-custom').addEventListener('click', () => runDecode(inputEl.value));
  return { refresh };
}
