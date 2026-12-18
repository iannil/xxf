import type { RiskSnapshot } from '../../sdk';
import type { AutomationFingerprint } from '../../sdk/collectors/automation';

const el = (tag: string, cls: string, text?: string) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const LABELS = {
  BOT_OR_AI: ['BOT / AI AGENT DETECTED', 'danger', 'is-bot'],
  SUSPICIOUS: ['SUSPICIOUS BEHAVIOR', 'warn', 'is-suspicious'],
  HUMAN: ['LIKELY HUMAN', 'ok', 'is-human']
} as const;

export function renderVerdictBar(container: HTMLElement, snapshot: RiskSnapshot): void {
  const { verdict, behavior } = snapshot;
  const cdp = Boolean((snapshot.collectors.automation.value as AutomationFingerprint | null)?.flags.cdpRuntimeDetected);
  const [labelText, badgeCls, barCls] = LABELS[verdict.label];

  container.className = `panel verdict-bar ${barCls}`;
  const left = el('div', 'verdict-main');
  const head = el('div', 'verdict-head');
  head.append(el('strong', '', '实时人机风控判定（AI / CDP / 行为综合引擎）'), el('span', `badge ${badgeCls}`, `${labelText} · botScore ${verdict.botScore}/100`));

  const reasons = el('div', 'verdict-reasons');
  if (!verdict.reasons.length) {
    reasons.append(el('span', 'verdict-clean', '未检测到 CDP 侧信道、光标瞬移、几何中心点击或合成轨迹特征（当前表现为真实人类交互）'));
  } else {
    const cls = `badge ${verdict.botScore >= 50 ? 'danger' : 'warn'}`;
    for (const r of verdict.reasons) reasons.append(el('span', cls, r));
  }
  left.append(head, reasons);

  const right = el('div', 'verdict-stats');
  const stats = [
    ['CDP', cdp ? 'DETECTED' : 'clean'], ['Teleports', behavior.teleportCount],
    ['No-Approach', behavior.clickWithoutApproachCount], ['Center Clicks', `${behavior.centerClickCount}/${behavior.clicks}`],
    ['Zero MoveXY', `${Math.round(behavior.zeroMovementRatio * 100)}%`]
  ];
  for (const [k, v] of stats) right.append(el('span', 'badge neutral', `${k}: ${v}`));
  container.replaceChildren(left, right);
}
