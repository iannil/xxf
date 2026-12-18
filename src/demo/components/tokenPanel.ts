import { decodeToken, type RiskHeaders, type RiskSDK } from '../../sdk';

export function mountTokenPanel(container: HTMLElement, getSdk: () => RiskSDK): { refresh: () => void } {
  let latestHeaders: RiskHeaders | null = null;

  container.innerHTML = `
    <div class="panel-title">
      <span>风控 Token 签发 &amp; 反解检视器</span>
      <div class="btn-row">
        <select id="scene-select">
          <option value="login">scene: login</option>
          <option value="register">scene: register</option>
          <option value="slider_verify">scene: slider_verify</option>
          <option value="checkout">scene: checkout</option>
        </select>
        <button id="btn-gen-tokens" class="primary">生成风控参数</button>
      </div>
    </div>
    <div id="token-outputs"></div>
    <div style="margin-top:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:0.88rem;">Token 反解器（CRC32 校验 + 解密明文）</strong>
        <div class="btn-row">
          <button id="btn-dec-xxf">反解 xxf-ua / XXF</button>
          <button id="btn-dec-bh">反解 xxf-bh</button>
          <button id="btn-dec-uid">反解 xxf-uid</button>
          <button id="btn-dec-custom" class="primary">反解输入</button>
        </div>
      </div>
      <textarea class="token-input" id="token-input" placeholder="粘贴任意 XXF1! / BH1! / UID1. token..."></textarea>
      <div id="decode-status" style="margin-top:8px;"></div>
      <pre class="json-out" id="decode-output"></pre>
    </div>
  `;

  const sceneSelect = container.querySelector<HTMLSelectElement>('#scene-select')!;
  const outputsEl = container.querySelector<HTMLDivElement>('#token-outputs')!;
  const tokenInput = container.querySelector<HTMLTextAreaElement>('#token-input')!;
  const decodeStatus = container.querySelector<HTMLDivElement>('#decode-status')!;
  const decodeOutput = container.querySelector<HTMLPreElement>('#decode-output')!;

  const runDecode = (raw: string) => {
    tokenInput.value = raw;
    const decoded = decodeToken(raw);
    const badge = document.createElement('span');
    if (decoded.valid) {
      badge.className = 'badge ok';
      badge.textContent = `CRC32 VALID (${decoded.crc32Hex}) · kind=${decoded.kind} · salt=${decoded.saltHex}`;
    } else {
      badge.className = 'badge danger';
      badge.textContent = `INVALID: ${decoded.error ?? 'Unknown error'}`;
    }
    decodeStatus.textContent = '';
    decodeStatus.appendChild(badge);
    decodeOutput.textContent = JSON.stringify(decoded.valid ? decoded.payload : decoded, null, 2);
  };

  const refresh = () => {
    const sdk = getSdk();
    latestHeaders = sdk.getRiskHeaders(sceneSelect.value);
    const rows: Array<[string, string]> = [
      ['xxf-ua / XXF', latestHeaders['xxf-ua']],
      ['xxf-bh', latestHeaders['xxf-bh']],
      ['xxf-uid', latestHeaders['xxf-uid']]
    ];
    outputsEl.innerHTML = rows
      .map(
        ([label, val], idx) => `
          <div class="token-line">
            <span style="font-family:var(--mono);font-size:0.8rem;color:var(--muted);">${label}</span>
            <code title="${val}">${val}</code>
            <button data-copy-idx="${idx}">复制</button>
          </div>
        `
      )
      .join('');

    outputsEl.querySelectorAll<HTMLButtonElement>('button[data-copy-idx]').forEach((btn) => {
      let resetTimer: number | undefined;
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.copyIdx);
        const text = rows[idx]?.[1] ?? '';
        const showFeedback = (label: string) => {
          btn.textContent = label;
          if (resetTimer !== undefined) {
            window.clearTimeout(resetTimer);
          }
          resetTimer = window.setTimeout(() => {
            btn.textContent = '复制';
          }, 1200);
        };
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
          showFeedback('复制失败');
          return;
        }
        navigator.clipboard
          .writeText(text)
          .then(() => showFeedback('已复制'))
          .catch(() => showFeedback('复制失败'));
      });
    });

    runDecode(latestHeaders['xxf-ua']);
  };

  container.querySelector('#btn-gen-tokens')?.addEventListener('click', refresh);
  container.querySelector('#btn-dec-xxf')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['xxf-ua']);
  });
  container.querySelector('#btn-dec-bh')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['xxf-bh']);
  });
  container.querySelector('#btn-dec-uid')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['xxf-uid']);
  });
  container.querySelector('#btn-dec-custom')?.addEventListener('click', () => {
    runDecode(tokenInput.value);
  });

  return { refresh };
}
