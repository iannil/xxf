import type { RiskSnapshot } from '../../sdk';
import type { AutomationFingerprint } from '../../sdk/collectors/automation';

export function renderVerdictBar(container: HTMLElement, snapshot: RiskSnapshot): void {
  const { verdict, behavior } = snapshot;
  const auto = snapshot.collectors.automation.value as AutomationFingerprint | null;
  const cdpFlag = Boolean(auto?.flags.cdpRuntimeDetected);

  const labelText =
    verdict.label === 'BOT_OR_AI'
      ? 'BOT / AI AGENT DETECTED'
      : verdict.label === 'SUSPICIOUS'
        ? 'SUSPICIOUS BEHAVIOR'
        : 'LIKELY HUMAN';
  const badgeCls =
    verdict.label === 'BOT_OR_AI' ? 'danger' : verdict.label === 'SUSPICIOUS' ? 'warn' : 'ok';
  const barCls =
    verdict.label === 'BOT_OR_AI'
      ? 'is-bot'
      : verdict.label === 'SUSPICIOUS'
        ? 'is-suspicious'
        : 'is-human';

  container.className = `panel verdict-bar ${barCls}`;
  container.replaceChildren();

  const left = document.createElement('div');
  left.className = 'verdict-main';

  const headerRow = document.createElement('div');
  headerRow.className = 'verdict-head';

  const title = document.createElement('strong');
  title.textContent = '实时人机风控判定（AI / CDP / 行为综合引擎）';
  headerRow.appendChild(title);

  const labelBadge = document.createElement('span');
  labelBadge.className = `badge ${badgeCls}`;
  labelBadge.textContent = `${labelText} · botScore ${verdict.botScore}/100`;
  headerRow.appendChild(labelBadge);

  left.appendChild(headerRow);

  const reasonsWrap = document.createElement('div');
  reasonsWrap.className = 'verdict-reasons';
  if (verdict.reasons.length === 0) {
    const cleanText = document.createElement('span');
    cleanText.className = 'verdict-clean';
    cleanText.textContent =
      '未检测到 CDP 侧信道、光标瞬移、几何中心点击或合成轨迹特征（当前表现为真实人类交互）';
    reasonsWrap.appendChild(cleanText);
  } else {
    for (const reason of verdict.reasons) {
      const chip = document.createElement('span');
      chip.className = `badge ${verdict.botScore >= 50 ? 'danger' : 'warn'}`;
      chip.textContent = reason;
      reasonsWrap.appendChild(chip);
    }
  }
  left.appendChild(reasonsWrap);

  const right = document.createElement('div');
  right.className = 'verdict-stats';
  const statItems: Array<[string, string]> = [
    ['CDP', cdpFlag ? 'DETECTED' : 'clean'],
    ['Teleports', String(behavior.teleportCount)],
    ['No-Approach', String(behavior.clickWithoutApproachCount)],
    ['Center Clicks', `${behavior.centerClickCount}/${behavior.clicks}`],
    ['Zero MoveXY', `${Math.round(behavior.zeroMovementRatio * 100)}%`]
  ];
  for (const [k, v] of statItems) {
    const item = document.createElement('span');
    item.className = 'badge neutral';
    item.textContent = `${k}: ${v}`;
    right.appendChild(item);
  }

  container.appendChild(left);
  container.appendChild(right);
}
