import type { AudioCollectorValue, RiskSnapshot } from '../../sdk';

export interface AudioBarHandlers { onResume: () => void; onRelease: () => void; onReinit: () => void; }

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

export function renderAudioBar(container: HTMLElement, snapshot: RiskSnapshot, h: AudioBarHandlers): void {
  const res = snapshot.collectors.audio;
  const val = res.value as AudioCollectorValue | null;
  const state = val?.state ?? (res.status === 'unsupported' ? 'unsupported' : 'pending');
  const alive = Boolean(val?.streamKeptAlive && state === 'running');
  const copy = alive
    ? '实时静音流占流中（Oscillator -> Analyser -> ScriptProcessor -> Gain(0) -> destination 未调用 close()，macOS CoreAudio / 蓝牙多点耳机将视为活跃播放）'
    : state === 'suspended'
      ? 'AudioContext 被浏览器自动播放策略挂起（suspended），点击页面或点击右侧按钮即可恢复并触发波形采样'
      : state === 'closed'
        ? 'AudioContext 已显式关闭（closed），系统音频输出流已释放'
        : `当前状态：${esc(res.status)}`;

  container.className = `panel audio-bar ${alive ? 'is-running' : state === 'closed' ? 'is-closed' : ''}`;
  container.innerHTML = `
    <div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <strong>Realtime Web Audio 音频流状态</strong>
        <span class="badge ${alive ? 'danger' : state === 'closed' ? 'ok' : 'warn'}">AudioContext: ${esc(state)}</span>
        ${alive ? '<span class="badge danger">STREAM ACTIVE (UNCLOSED)</span>' : ''}
      </div>
      <div style="color:var(--muted);font-size:0.84rem;margin-top:6px;">${copy}</div>
    </div>
    <div class="btn-row">
      <button id="btn-resume-audio" ${state !== 'suspended' ? 'disabled' : ''}>唤醒 AudioContext</button>
      <button id="btn-release-audio" class="danger" ${state === 'closed' || state === 'unsupported' ? 'disabled' : ''}>释放音频流 releaseAudio()</button>
      <button id="btn-reinit-sdk" class="primary">重新初始化 SDK</button>
    </div>`;

  container.querySelector('#btn-resume-audio')?.addEventListener('click', h.onResume);
  container.querySelector('#btn-release-audio')?.addEventListener('click', h.onRelease);
  container.querySelector('#btn-reinit-sdk')?.addEventListener('click', h.onReinit);
}
