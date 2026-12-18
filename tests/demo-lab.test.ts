import { afterEach, describe, expect, it } from 'vitest';
import { createRiskSDK, uninstallGlobalFacade } from '../src/sdk';
import { mountSliderLab } from '../src/demo/components/sliderLab';
import { mountTokenPanel } from '../src/demo/components/tokenPanel';
import { renderVerdictBar } from '../src/demo/components/verdictBar';
import { DICT } from '../src/demo/i18n';

afterEach(() => {
  uninstallGlobalFacade();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('Interactive Lab Demo v1.1 UI integration', () => {
  it('renders verdict reason codes + resetBehavior button, detects white-noise evasion slider, and runs live verifyRiskHeaders', async () => {
    const sdk = createRiskSDK({ appKey: 'demo-v11', autoMountFacade: false, persistUid: false, asyncTimeoutMs: 50 }).init();
    const verdictEl = document.createElement('section');
    const sliderEl = document.createElement('div');
    const tokenEl = document.createElement('div');
    document.body.append(verdictEl, sliderEl, tokenEl);

    const tokenCtl = mountTokenPanel(tokenEl, () => sdk, () => DICT.en);
    const sliderCtl = mountSliderLab(sliderEl, () => sdk, () => tokenCtl.refresh(), () => DICT.en);

    // 1. Trigger evasion white-noise bot simulation -> catches synthetic-y-noise
    const simNoiseBtn = sliderEl.querySelector<HTMLButtonElement>('#btn-sim-noise')!;
    simNoiseBtn.click();
    const lastRep = sdk.getLastSliderReport();
    expect(lastRep).not.toBeNull();
    expect(lastRep?.anomalies).toContain('synthetic-y-noise');

    // 2. Render verdict bar -> includes [sl.synthetic_trail] code badge & working reset button
    let resetCalls = 0;
    renderVerdictBar(verdictEl, sdk.getSnapshot(), DICT.en, () => {
      resetCalls += 1;
      sdk.resetBehavior();
    });
    expect(verdictEl.textContent).toContain('[sl.synthetic_trail]');
    const resetBtn = verdictEl.querySelector<HTMLButtonElement>('#btn-reset-behavior')!;
    expect(resetBtn).not.toBeNull();

    // 3. Run live Verify Bundle (verifyRiskHeaders) in tokenPanel
    tokenCtl.refresh();
    const verifyBtn = tokenEl.querySelector<HTMLButtonElement>('#btn-verify-bundle')!;
    verifyBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const statusBadge = tokenEl.querySelector('#decode-status .badge')!;
    const jsonOut = tokenEl.querySelector('#decode-output')!.textContent ?? '';
    expect(statusBadge.textContent).toContain('BUNDLE VERIFIED');
    expect(jsonOut).toContain('"valid": true');
    expect(jsonOut).toContain('"serverSliderReport"');

    // 4. Reset behavior clears slider report cleanly
    resetBtn.click();
    expect(resetCalls).toBe(1);
    expect(sdk.getLastSliderReport()).toBeNull();

    sliderCtl.destroy();
    await sdk.destroy();
  });
});
