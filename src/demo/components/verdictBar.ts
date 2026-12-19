import type { AudioCollectorValue, RiskSnapshot } from '../../sdk';
import type { AutomationFingerprint } from '../../sdk/collectors/automation';
import type { CanvasFingerprint } from '../../sdk/collectors/canvas';
import type { WebGLFingerprint } from '../../sdk/collectors/webgl';
import { DICT, type Copy } from '../i18n';

const el = (tag: string, cls: string, text?: string) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const STYLES = { BOT_OR_AI: ['danger', 'is-bot'], SUSPICIOUS: ['warn', 'is-suspicious'], HUMAN: ['ok', 'is-human'] } as const;

export function renderVerdictBar(
  container: HTMLElement, snapshot: RiskSnapshot, t: Copy = DICT.zh, onResetBehavior?: () => void
): void {
  const { verdict, behavior } = snapshot;
  const cdp = Boolean((snapshot.collectors.automation.value as AutomationFingerprint | null)?.flags.cdpRuntimeDetected);
  const swGpu = Boolean((snapshot.collectors.webgl.value as WebGLFingerprint | null)?.isSoftwareRenderer);
  const farbling = Boolean(
    (snapshot.collectors.canvas.value as CanvasFingerprint | null)?.noisePoisoned ||
    (snapshot.collectors.webgl.value as WebGLFingerprint | null)?.noisePoisoned ||
    (snapshot.collectors.audio.value as AudioCollectorValue | null)?.noisePoisoned
  );
  const [badgeCls, barCls] = STYLES[verdict.label];

  container.className = `panel verdict-bar ${barCls}`;
  const left = el('div', 'verdict-main'), head = el('div', 'verdict-head');
  head.append(el('strong', '', t.verdictTitle), el('span', `badge ${badgeCls}`, `${t.verdictLabels[verdict.label]} · ${verdict.botScore}/100`));

  const reasons = el('div', 'verdict-reasons');
  if (!verdict.reasons.length) reasons.append(el('span', 'verdict-clean', t.verdictClean));
  else {
    verdict.reasons.forEach((r, idx) => {
      const code = verdict.codes[idx];
      reasons.append(el('span', `badge ${verdict.botScore >= 50 ? 'danger' : 'warn'}`, code ? `[${code}] ${r}` : r));
    });
  }
  left.append(head, reasons);

  const right = el('div', 'verdict-stats');
  for (const [k, v] of [
    [t.statCdp, cdp ? t.statDetected : t.statClean],
    [t.statSwGpu, swGpu ? t.statDetected : t.statClean],
    [t.statNoise, farbling ? t.statDetected : t.statClean],
    [t.statTp, behavior.teleportCount],
    [t.statNoApp, behavior.clickWithoutApproachCount],
    [t.statCenter, `${behavior.centerClickCount}/${behavior.clicks}`],
    [t.statZeroMv, `${Math.round(behavior.zeroMovementRatio * 100)}%`],
    [t.statHold, `${behavior.avgClickHoldMs}ms`]
  ]) right.append(el('span', 'badge neutral', `${k}: ${v}`));
  if (onResetBehavior) {
    const resetBtn = el('button', '', t.btnResetBehavior) as HTMLButtonElement;
    resetBtn.id = 'btn-reset-behavior';
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', (ev) => { ev.stopPropagation(); onResetBehavior(); });
    right.append(resetBtn);
  }
  container.replaceChildren(left, right);
}
