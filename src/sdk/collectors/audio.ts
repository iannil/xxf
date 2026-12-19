import { hash64 } from '../crypto/hash';
import { errMsg, nowMs, round, safe } from '../core/utils';
import type { AudioCollectorOptions, AudioCollectorValue, CollectorResult, CollectorStatus } from '../types';

export interface AudioCollectorController {
  start(): Promise<CollectorResult<AudioCollectorValue>>;
  resume(): Promise<AudioContextState | 'unsupported'>;
  release(): Promise<void>;
  getResult(): CollectorResult<AudioCollectorValue>;
}

type AudioCtor = new () => AudioContext;
type OfflineAudioCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;
const GESTURES: ReadonlyArray<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];
const setParam = (p: AudioParam, v: number, t: number) => (typeof p.setValueAtTime === 'function' ? p.setValueAtTime(v, t) : (p.value = v));

function summarizeSamples(ch: Float32Array, includePreview = true) {
  let absSum = 0, sqSum = 0;
  for (let i = 0; i < ch.length; i++) { absSum += Math.abs(ch[i]); sqSum += ch[i] * ch[i]; }
  const sampleSum = round(absSum, 8), rms = round(Math.sqrt(sqSum / Math.max(1, ch.length)), 8);
  const sliceParts: string[] = [];
  for (let i = 0; i < Math.min(256, ch.length); i++) sliceParts.push(ch[i].toFixed(6));
  if (ch.length >= 2304) for (let i = 2048; i < 2304; i++) sliceParts.push(ch[i].toFixed(6));
  const waveformPreview: number[] = [];
  if (includePreview && ch.length > 0) {
    const stride = Math.max(1, Math.floor(ch.length / 128));
    for (let i = 0; i < 128; i++) waveformPreview.push(round(ch[Math.min(ch.length - 1, i * stride)], 5));
  }
  return { sampleSum, rms, sliceHash: hash64(sliceParts.join(',')), waveformPreview };
}

export function createRealtimeAudioCollector(
  options: AudioCollectorOptions = {},
  onUpdate?: (result: CollectorResult<AudioCollectorValue>) => void
): AudioCollectorController {
  const { frequency = 10000, bufferSize = 4096, fftSize = 2048, autoResumeOnGesture = true, keepStreamAlive = true, includeWaveformPreview = true } = options;
  let ctx: AudioContext | null = null, osc: OscillatorNode | null = null, analyser: AnalyserNode | null = null;
  let proc: ScriptProcessorNode | null = null, gain: GainNode | null = null;
  let captured = false, released = false, gestureBound = false, frameAttempts = 0, runEpoch = 0, startedAt = nowMs();
  let captureTimer: ReturnType<typeof setTimeout> | null = null, resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let resumeRaceResolve: (() => void) | null = null;
  let pendingResolve: ((res: CollectorResult<AudioCollectorValue>) => void) | null = null;
  let current: CollectorResult<AudioCollectorValue> = { id: 'audio', status: 'pending', hash: '', value: null, durationMs: 0 };

  const clearTimer = (kind: 'cap' | 'res') => {
    const t = kind === 'cap' ? captureTimer : resumeTimer;
    if (t !== null) clearTimeout(t);
    if (kind === 'cap') captureTimer = null; else resumeTimer = null;
  };
  const emit = (next: CollectorResult<AudioCollectorValue>) => { current = next; onUpdate?.(next); };
  const makeRes = (status: CollectorStatus, value: AudioCollectorValue | null, hash = '', error?: string): CollectorResult<AudioCollectorValue> =>
    ({ id: 'audio', status, hash, value, durationMs: Math.max(0, round(nowMs() - startedAt, 2)), ...(error ? { error } : {}) });

  const buildMeta = (over: Partial<AudioCollectorValue> = {}): AudioCollectorValue => {
    const ext = ctx as (AudioContext & { baseLatency?: number; outputLatency?: number }) | null, p = current.value;
    return {
      state: ctx ? ctx.state : 'unsupported', sampleRate: ctx ? ctx.sampleRate : null,
      baseLatency: ext && typeof ext.baseLatency === 'number' ? ext.baseLatency : null,
      outputLatency: ext && typeof ext.outputLatency === 'number' ? ext.outputLatency : null,
      maxChannelCount: ctx?.destination?.maxChannelCount ?? null, frequency, bufferSize, fftSize,
      sampleSum: p?.sampleSum ?? null, rms: p?.rms ?? null, sliceHash: p?.sliceHash ?? '', analyserHash: p?.analyserHash ?? '',
      waveformPreview: p?.waveformPreview ?? [], framesCaptured: p?.framesCaptured ?? 0, streamKeptAlive: p?.streamKeptAlive ?? false,
      compressorUsed: p?.compressorUsed ?? false, noisePoisoned: p?.noisePoisoned ?? false,
      ...over
    };
  };

  const toggleGesture = (on: boolean) => {
    if (typeof window === 'undefined' || on === gestureBound || (on && !autoResumeOnGesture)) return;
    gestureBound = on;
    for (const ev of GESTURES) {
      if (on) window.addEventListener(ev, onGesture, { passive: true });
      else window.removeEventListener(ev, onGesture);
    }
  };
  const onGesture = () => {
    if (captured || released || !ctx) { toggleGesture(false); return; }
    void resume().then((st) => { if (st === 'running' || captured || released || !ctx) toggleGesture(false); });
  };

  const emitOk = (val: AudioCollectorValue) => {
    captured = true;
    // Exclude volatile hardware baseLatency (Bluetooth/headphone switches) and randomized PCM when noise-poisoned
    const stableParts = val.noisePoisoned
      ? [val.sampleRate, val.maxChannelCount, 'poisoned']
      : [val.sampleRate, val.maxChannelCount, val.sampleSum, val.rms, val.sliceHash, val.analyserHash];
    const next = makeRes('ok', val, hash64(stableParts.join('|')));
    emit(next); return next;
  };
  const finishCapture = (ch: Float32Array) => {
    clearTimer('cap'); toggleGesture(false);
    let analyserHash = '';
    if (analyser && typeof analyser.getFloatFrequencyData === 'function') {
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      const step = Math.max(1, Math.floor(bins.length / 64)), parts: string[] = [];
      for (let i = 0; i < bins.length; i += step) parts.push(Number.isFinite(bins[i]) ? bins[i].toFixed(3) : '-inf');
      analyserHash = hash64(parts.join(','));
    }
    const next = emitOk(buildMeta({ state: ctx ? ctx.state : 'running', ...summarizeSamples(ch, includeWaveformPreview), analyserHash, framesCaptured: frameAttempts, streamKeptAlive: keepStreamAlive }));
    const done = pendingResolve; pendingResolve = null; done?.(next);
    if (!keepStreamAlive) void release();
  };

  const teardown = async (emitClosed: boolean, expectedEpoch: number): Promise<void> => {
    clearTimer('cap'); clearTimer('res'); toggleGesture(false);
    const donePending = pendingResolve; pendingResolve = null;
    const doneRace = resumeRaceResolve; resumeRaceResolve = null;
    try {
      if (proc) proc.onaudioprocess = null;
      if (osc) safe(() => osc!.stop());
      for (const n of [proc, osc, analyser, gain]) if (n) safe(() => n.disconnect());
      proc = osc = analyser = gain = null;
      if (ctx) {
        const activeCtx = ctx, closedVal = emitClosed ? buildMeta({ state: 'closed', streamKeptAlive: false }) : null;
        ctx = null;
        if (activeCtx.state !== 'closed' && typeof activeCtx.close === 'function') { try { await activeCtx.close(); } catch { /* ignore */ } }
        if (closedVal && expectedEpoch === runEpoch) emit({ ...current, value: closedVal });
      }
    } finally {
      donePending?.(current);
      doneRace?.();
    }
  };

  const renderOfflineOnce = async (
    OfflineCtor: OfflineAudioCtor, len: number, timeoutMs: number
  ): Promise<{ buffer: AudioBuffer; sampleRate: number; maxChannelCount: number; compressorUsed: boolean }> => {
    const offline = new OfflineCtor(1, len, 44100);
    const oOsc = offline.createOscillator();
    oOsc.type = 'sawtooth';
    setParam(oOsc.frequency, frequency, 0);
    let compressorUsed = false;
    if (typeof offline.createDynamicsCompressor === 'function') {
      const comp = offline.createDynamicsCompressor();
      setParam(comp.threshold, -50, 0);
      setParam(comp.knee, 40, 0);
      setParam(comp.ratio, 12, 0);
      setParam(comp.attack, 0, 0);
      setParam(comp.release, 0.25, 0);
      oOsc.connect(comp);
      comp.connect(offline.destination);
      compressorUsed = true;
    } else {
      oOsc.connect(offline.destination);
    }
    oOsc.start(0);
    const buffer = await new Promise<AudioBuffer>((resolve, reject) => {
      let settled = false;
      const finish = (cb: () => void) => {
        if (settled) return; settled = true; clearTimer('cap');
        if (resumeRaceResolve === abort) resumeRaceResolve = null;
        cb();
      };
      const abort = () => finish(() => reject(new Error('OfflineAudioContext aborted')));
      resumeRaceResolve = abort;
      captureTimer = setTimeout(() => finish(() => reject(new Error('OfflineAudioContext render timeout'))), timeoutMs);
      Promise.resolve(offline.startRendering()).then((buf) => finish(() => resolve(buf)), (err) => finish(() => reject(err)));
    });
    return { buffer, sampleRate: offline.sampleRate, maxChannelCount: offline.destination?.maxChannelCount ?? 1, compressorUsed };
  };

  const start = async (): Promise<CollectorResult<AudioCollectorValue>> => {
    const myEpoch = ++runEpoch;
    startedAt = nowMs(); released = captured = false; frameAttempts = 0;
    if (ctx || proc || osc || analyser || gain || pendingResolve || resumeRaceResolve) await teardown(false, myEpoch);
    else { clearTimer('cap'); clearTimer('res'); toggleGesture(false); }
    if (released || myEpoch !== runEpoch) return current;

    const w = typeof window !== 'undefined' ? (window as unknown as {
      AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor;
      OfflineAudioContext?: OfflineAudioCtor; webkitOfflineAudioContext?: OfflineAudioCtor;
    }) : null;

    // Production path (keepStreamAlive === false): OfflineAudioContext + DynamicsCompressorNode (zero stream lock, high DSP entropy)
    const OfflineCtor = !keepStreamAlive ? (w?.OfflineAudioContext ?? w?.webkitOfflineAudioContext ?? null) : null;
    if (OfflineCtor) {
      try {
        const first = await renderOfflineOnce(OfflineCtor, bufferSize, 1200);
        if (released || myEpoch !== runEpoch) return current;
        const ch1 = first.buffer.getChannelData(0);
        const summary1 = summarizeSamples(ch1, includeWaveformPreview);

        // Fast second render check detects per-render audio noise poisoning (farbling / anti-detect)
        let noisePoisoned = false;
        if (first.compressorUsed) {
          try {
            const second = await renderOfflineOnce(OfflineCtor, bufferSize, 400);
            if (released || myEpoch !== runEpoch) return current;
            const summary2 = summarizeSamples(second.buffer.getChannelData(0), false);
            noisePoisoned = summary2.sliceHash !== summary1.sliceHash || Math.abs(summary2.sampleSum - summary1.sampleSum) > 1e-6;
          } catch {
            if (released || myEpoch !== runEpoch) return current;
          }
        }

        return emitOk(buildMeta({
          state: 'closed', sampleRate: first.sampleRate, maxChannelCount: first.maxChannelCount,
          ...summary1, analyserHash: '', framesCaptured: 1, streamKeptAlive: false,
          compressorUsed: first.compressorUsed, noisePoisoned
        }));
      } catch { if (released || myEpoch !== runEpoch) return current; /* fallback to realtime AudioContext below */ }
    }

    const AudioCtorRef = w?.AudioContext ?? w?.webkitAudioContext ?? null;
    if (!AudioCtorRef) { const r = makeRes('unsupported', null, '', 'AudioContext API unavailable'); emit(r); return r; }

    try {
      ctx = new AudioCtorRef();
      osc = ctx.createOscillator(); osc.type = 'sawtooth'; setParam(osc.frequency, frequency, ctx.currentTime);
      analyser = ctx.createAnalyser(); analyser.fftSize = fftSize;
      if (typeof ctx.createScriptProcessor !== 'function') throw new Error('ScriptProcessorNode unavailable on AudioContext');
      proc = ctx.createScriptProcessor(bufferSize, 1, 1);
      gain = ctx.createGain(); setParam(gain.gain, 0, ctx.currentTime);
      osc.connect(analyser); analyser.connect(proc); proc.connect(gain); gain.connect(ctx.destination);
      proc.onaudioprocess = (ev: AudioProcessingEvent) => {
        if (captured || released || myEpoch !== runEpoch) return;
        frameAttempts += 1;
        const input = ev.inputBuffer.getChannelData(0);
        if (frameAttempts >= 10 || input.some((s) => Math.abs(s) > 1e-7)) finishCapture(input);
      };
      osc.start(0);

      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        await new Promise<void>((resolve) => {
          let settled = false;
          const done = () => { if (settled) return; settled = true; clearTimer('res'); if (resumeRaceResolve === done) resumeRaceResolve = null; resolve(); };
          resumeRaceResolve = done; resumeTimer = setTimeout(done, 50);
          try { Promise.resolve(ctx!.resume()).catch(() => {}).then(done); } catch { done(); }
        });
      }
      if (!ctx || released || myEpoch !== runEpoch) return current;
      if (ctx.state === 'suspended') {
        toggleGesture(true);
        const wRes = makeRes('waiting-gesture', buildMeta({ state: 'suspended', streamKeptAlive: false }));
        emit(wRes); return wRes;
      }
      if (captured) return current;

      return await new Promise<CollectorResult<AudioCollectorValue>>((resolve) => {
        pendingResolve = resolve;
        captureTimer = setTimeout(() => {
          captureTimer = null;
          if (myEpoch !== runEpoch) return;
          const done = pendingResolve; pendingResolve = null;
          if (!done) return;
          if (captured) { done(current); return; }
          const pend = makeRes('waiting-gesture', buildMeta({ state: ctx?.state ?? 'running', streamKeptAlive: keepStreamAlive }));
          emit(pend); done(pend);
        }, 1200);
      });
    } catch (err) {
      if (myEpoch !== runEpoch) return current;
      await teardown(false, myEpoch);
      if (released || myEpoch !== runEpoch) return current;
      const failed = makeRes('error', null, '', errMsg(err));
      emit(failed); return failed;
    }
  };

  const resume = async (): Promise<AudioContextState | 'unsupported'> => {
    if (!ctx || released) return ctx ? ctx.state : 'unsupported';
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') { try { await ctx.resume(); } catch { /* ignore */ } }
    if (!ctx || released) return 'closed';
    if (ctx.state === 'running') toggleGesture(false);
    if (current.value && current.value.state !== ctx.state) {
      emit({ ...current, value: buildMeta({ state: ctx.state, streamKeptAlive: keepStreamAlive && ctx.state === 'running' }) });
    }
    return ctx.state;
  };

  const release = async (): Promise<void> => { released = true; await teardown(true, runEpoch); };
  return { start, resume, release, getResult: () => current };
}
