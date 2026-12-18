import type { RiskSnapshot } from '../../sdk';
import type { AutomationFingerprint } from '../../sdk/collectors/automation';
import { DICT, type Copy } from '../i18n';

const el = (tag: string, cls: string, text?: string) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const STYLES = { BOT_OR_AI: ['danger', 'is-bot'], SUSPICIOUS: ['warn', 'is-suspicious'], HUMAN: ['ok', 'is-human'] } as const;

export function renderVerdictBar(container: HTMLElement, snapshot: RiskSnapshot, t: Copy = DICT.zh): void {
  const { verdict, behavior } = snapshot;
  const cdp = Boolean((snapshot.collectors.automation.value as AutomationFingerprint | null)?.flags.cdpRuntimeDetected);
  const [badgeCls, barCls] = STYLES[verdict.label];

  container.className = `panel verdict-bar ${barCls}`;
  const left = el('div', 'verdict-main'), head = el('div', 'verdict-head');
  head.append(el('strong', '', t.verdictTitle), el('span', `badge ${badgeCls}`, `${t.verdictLabels[verdict.label]} · ${verdict.botScore}/100`));

  const reasons = el('div', 'verdict-reasons');
  if (!verdict.reasons.length) reasons.append(el('span', 'verdict-clean', t.verdictClean));
  else for (const r of verdict.reasons) reasons.append(el('span', `badge ${verdict.botScore >= 50 ? 'danger' : 'warn'}`, r));
  left.append(head, reasons);

  const right = el('div', 'verdict-stats');
  for (const [k, v] of [
    [t.statCdp, cdp ? t.statDetected : t.statClean], [t.statTp, behavior.teleportCount],
    [t.statNoApp, behavior.clickWithoutApproachCount], [t.statCenter, `${behavior.centerClickCount}/${behavior.clicks}`],
    [t.statZeroMv, `${Math.round(behavior.zeroMovementRatio * 100)}%`]
  ]) right.append(el('span', 'badge neutral', `${k}: ${v}`));
  container.replaceChildren(left, right);
}
