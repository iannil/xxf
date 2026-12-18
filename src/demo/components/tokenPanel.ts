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
          <button id="btn-dec-fy">反解 bx-ua / FY</button>
          <button id="btn-dec-pp">反解 bx-pp</button>
          <button id="btn-dec-uid">反解 bx-umidtoken</button>
          <button id="btn-dec-custom" class="primary">反解输入</button>
        </div>
      </div>
      <textarea class="token-input" id="token-input" placeholder="粘贴任意 FY1! / PP1! / UID1. token..."></textarea>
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
    decodeStatus.innerHTML = decoded.valid
      ? `<span class="badge ok">CRC32 VALID (${decoded.crc32Hex}) · kind=${decoded.kind} · salt=${decoded.saltHex}</span>`
      : `<span class="badge danger">INVALID: ${decoded.error}</span>`;
    decodeOutput.textContent = JSON.stringify(decoded.valid ? decoded.payload : decoded, null, 2);
  };

  const refresh = () => {
    const sdk = getSdk();
    latestHeaders = sdk.getRiskHeaders(sceneSelect.value);
    const rows: Array<[string, string]> = [
      ['bx-ua / FY', latestHeaders['bx-ua']],
      ['bx-pp', latestHeaders['bx-pp']],
      ['bx-umidtoken', latestHeaders['bx-umidtoken']]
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
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.copyIdx);
        const text = rows[idx]?.[1] ?? '';
        void navigator.clipboard?.writeText(text);
        btn.textContent = '已复制';
        setTimeout(() => {
          btn.textContent = '复制';
        }, 1200);
      });
    });

    runDecode(latestHeaders['bx-ua']);
  };

  container.querySelector('#btn-gen-tokens')?.addEventListener('click', refresh);
  container.querySelector('#btn-dec-fy')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['bx-ua']);
  });
  container.querySelector('#btn-dec-pp')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['bx-pp']);
  });
  container.querySelector('#btn-dec-uid')?.addEventListener('click', () => {
    if (latestHeaders) runDecode(latestHeaders['bx-umidtoken']);
  });
  container.querySelector('#btn-dec-custom')?.addEventListener('click', () => {
    runDecode(tokenInput.value);
  });

  return { refresh };
}
