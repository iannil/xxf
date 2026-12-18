import type { AudioCollectorValue, RiskSnapshot } from '../../sdk';
import { DICT, type Copy } from '../i18n';

export interface AudioBarHandlers { onResume: () => void; onRelease: () => void; onReinit: () => void; }
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

export function renderAudioBar(container: HTMLElement, snapshot: RiskSnapshot, h: AudioBarHandlers, t: Copy = DICT.zh): void {
  const res = snapshot.collectors.audio, val = res.value as AudioCollectorValue | null;
  const state = val?.state ?? (res.status === 'unsupported' ? 'unsupported' : 'pending');
  const alive = Boolean(val?.streamKeptAlive && state === 'running');
  const copy = alive ? t.audioRunning : state === 'suspended' ? t.audioSuspended : state === 'closed' ? t.audioClosed : `${t.audioOther}${esc(res.status)}`;

  container.className = `panel audio-bar ${alive ? 'is-running' : state === 'closed' ? 'is-closed' : ''}`;
  container.innerHTML = `<div class="verdict-main">
      <div class="verdict-head"><strong>${esc(t.audioTitle)}</strong>
        <span class="badge ${alive ? 'danger' : state === 'closed' ? 'ok' : 'warn'}">${esc(state)}</span>
        ${alive ? `<span class="badge danger">${esc(t.audioActiveTag)}</span>` : ''}</div>
      <div class="verdict-clean">${copy}</div></div>
    <div class="btn-row">
      <button id="btn-resume-audio" ${state !== 'suspended' ? 'disabled' : ''}>${esc(t.btnResume)}</button>
      <button id="btn-release-audio" class="danger" ${state === 'closed' || state === 'unsupported' ? 'disabled' : ''}>${esc(t.btnRelease)}</button>
      <button id="btn-reinit-sdk" class="primary">${esc(t.btnReinit)}</button></div>`;

  container.querySelector('#btn-resume-audio')?.addEventListener('click', h.onResume);
  container.querySelector('#btn-release-audio')?.addEventListener('click', h.onRelease);
  container.querySelector('#btn-reinit-sdk')?.addEventListener('click', h.onReinit);
}
