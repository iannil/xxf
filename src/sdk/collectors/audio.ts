import { hash64 } from '../crypto/hash';
import type {
  AudioCollectorOptions,
  AudioCollectorValue,
  CollectorResult
} from '../types';

export interface AudioCollectorController {
  start(): Promise<CollectorResult<AudioCollectorValue>>;
  resume(): Promise<AudioContextState | 'unsupported'>;
  release(): Promise<void>;
  getResult(): CollectorResult<AudioCollectorValue>;
}

type AudioContextConstructor = new () => AudioContext;

function getAudioContextCtor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function createRealtimeAudioCollector(
  options: AudioCollectorOptions = {},
  onUpdate?: (result: CollectorResult<AudioCollectorValue>) => void
): AudioCollectorController {
  const frequency = options.frequency ?? 10000;
  const bufferSize = options.bufferSize ?? 4096;
  const fftSize = options.fftSize ?? 2048;
  const autoResumeOnGesture = options.autoResumeOnGesture ?? true;
  const keepStreamAlive = options.keepStreamAlive ?? true;

  let ctx: AudioContext | null = null;
  let oscillator: OscillatorNode | null = null;
  let analyser: AnalyserNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let gainNode: GainNode | null = null;
  let captured = false;
  let frameAttempts = 0;
  let released = false;
  let gestureBound = false;
  let runEpoch = 0;
  let startedAt = nowMs();
  let captureTimer: ReturnType<typeof setTimeout> | null = null;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let resumeRaceResolve: (() => void) | null = null;

  let currentResult: CollectorResult<AudioCollectorValue> = {
    id: 'audio',
    status: 'pending',
    hash: '',
    value: null,
    durationMs: 0
  };

  let pendingResolve: ((res: CollectorResult<AudioCollectorValue>) => void) | null = null;

  const clearCaptureTimer = () => {
    if (captureTimer !== null) {
      clearTimeout(captureTimer);
      captureTimer = null;
    }
  };

  const clearResumeTimer = () => {
    if (resumeTimer !== null) {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  };

  const resolveResumeRace = () => {
    clearResumeTimer();
    if (resumeRaceResolve !== null) {
      const done = resumeRaceResolve;
      resumeRaceResolve = null;
      done();
    }
  };

  const emit = (next: CollectorResult<AudioCollectorValue>) => {
    currentResult = next;
    onUpdate?.(next);
  };

  const buildMetadata = (overrides: Partial<AudioCollectorValue> = {}): AudioCollectorValue => {
    const ext = ctx as (AudioContext & { baseLatency?: number; outputLatency?: number }) | null;
    return {
      state: ctx ? ctx.state : 'unsupported',
      sampleRate: ctx ? ctx.sampleRate : null,
      baseLatency: ext && typeof ext.baseLatency === 'number' ? ext.baseLatency : null,
      outputLatency: ext && typeof ext.outputLatency === 'number' ? ext.outputLatency : null,
      maxChannelCount: ctx?.destination?.maxChannelCount ?? null,
      frequency,
      bufferSize,
      fftSize,
      sampleSum: currentResult.value?.sampleSum ?? null,
      rms: currentResult.value?.rms ?? null,
      sliceHash: currentResult.value?.sliceHash ?? '',
      analyserHash: currentResult.value?.analyserHash ?? '',
      waveformPreview: currentResult.value?.waveformPreview ?? [],
      framesCaptured: currentResult.value?.framesCaptured ?? 0,
      streamKeptAlive: currentResult.value?.streamKeptAlive ?? false,
      ...overrides
    };
  };

  const gestureEvents: ReadonlyArray<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart'];

  const unbindGestureResume = () => {
    if (!gestureBound || typeof window === 'undefined') return;
    gestureBound = false;
    for (const ev of gestureEvents) {
      window.removeEventListener(ev, handleGestureResume);
    }
  };

  const handleGestureResume = () => {
    if (captured || released || !ctx) {
      unbindGestureResume();
      return;
    }
    void resume().then((state) => {
      if (state === 'running' || captured || released || !ctx) {
        unbindGestureResume();
      }
    });
  };

  const bindGestureResume = () => {
    if (!autoResumeOnGesture || gestureBound || typeof window === 'undefined') return;
    gestureBound = true;
    for (const ev of gestureEvents) {
      window.addEventListener(ev, handleGestureResume, { passive: true });
    }
  };

  const finishCapture = (channelData: Float32Array) => {
    captured = true;
    clearCaptureTimer();
    unbindGestureResume();

    let absSum = 0;
    let sqSum = 0;
    for (let i = 0; i < channelData.length; i++) {
      const s = channelData[i];
      absSum += Math.abs(s);
      sqSum += s * s;
    }
    const sampleSum = Number(absSum.toFixed(8));
    const rms = Number(Math.sqrt(sqSum / Math.max(1, channelData.length)).toFixed(8));

    // Fixed-precision sample slice fingerprint
    const sliceParts: string[] = [];
    const slice1End = Math.min(256, channelData.length);
    for (let i = 0; i < slice1End; i++) {
      sliceParts.push(channelData[i].toFixed(6));
    }
    if (channelData.length >= 2304) {
      for (let i = 2048; i < 2304; i++) {
        sliceParts.push(channelData[i].toFixed(6));
      }
    }
    const sliceHash = hash64(sliceParts.join(','));

    // AnalyserNode frequency snapshot
    let analyserHash = '';
    if (analyser && typeof analyser.getFloatFrequencyData === 'function') {
      const freqBins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(freqBins);
      const binSample: string[] = [];
      const step = Math.max(1, Math.floor(freqBins.length / 64));
      for (let i = 0; i < freqBins.length; i += step) {
        const val = Number.isFinite(freqBins[i]) ? freqBins[i].toFixed(3) : '-inf';
        binSample.push(val);
      }
      analyserHash = hash64(binSample.join(','));
    }

    // 128-point downsampled waveform preview for oscilloscope visualization
    const previewLen = 128;
    const waveformPreview: number[] = [];
    if (channelData.length > 0) {
      const stride = Math.max(1, Math.floor(channelData.length / previewLen));
      for (let i = 0; i < previewLen; i++) {
        const idx = Math.min(channelData.length - 1, i * stride);
        waveformPreview.push(Number(channelData[idx].toFixed(5)));
      }
    }

    const value = buildMetadata({
      state: ctx ? ctx.state : 'running',
      sampleSum,
      rms,
      sliceHash,
      analyserHash,
      waveformPreview,
      framesCaptured: frameAttempts,
      streamKeptAlive: keepStreamAlive
    });

    const hashSeed = [
      value.sampleRate,
      value.maxChannelCount,
      value.baseLatency,
      value.sampleSum,
      value.rms,
      value.sliceHash,
      value.analyserHash
    ].join('|');

    const nextResult: CollectorResult<AudioCollectorValue> = {
      id: 'audio',
      status: 'ok',
      hash: hash64(hashSeed),
      value,
      durationMs: Math.round((nowMs() - startedAt) * 100) / 100
    };

    emit(nextResult);
    if (pendingResolve) {
      const resolve = pendingResolve;
      pendingResolve = null;
      resolve(nextResult);
    }

    if (!keepStreamAlive) {
      void release();
    }
  };

  const teardownResources = async (emitClosedUpdate: boolean): Promise<void> => {
    clearCaptureTimer();
    clearResumeTimer();
    unbindGestureResume();

    try {
      if (processor) {
        processor.onaudioprocess = null;
        try {
          processor.disconnect();
        } catch {
          // Ignore disconnect error
        }
        processor = null;
      }
      if (oscillator) {
        try {
          oscillator.stop();
        } catch {
          // Ignore if already stopped
        }
        try {
          oscillator.disconnect();
        } catch {
          // Ignore disconnect error
        }
        oscillator = null;
      }
      if (analyser) {
        try {
          analyser.disconnect();
        } catch {
          // Ignore disconnect error
        }
        analyser = null;
      }
      if (gainNode) {
        try {
          gainNode.disconnect();
        } catch {
          // Ignore disconnect error
        }
        gainNode = null;
      }
      if (ctx) {
        const activeCtx = ctx;
        const closedValue = emitClosedUpdate
          ? buildMetadata({ state: 'closed', streamKeptAlive: false })
          : null;
        ctx = null;
        if (activeCtx.state !== 'closed' && typeof activeCtx.close === 'function') {
          try {
            await activeCtx.close();
          } catch {
            // Ignore close error
          }
        }
        if (closedValue) {
          emit({
            ...currentResult,
            value: closedValue
          });
        }
      }
    } finally {
      if (pendingResolve) {
        const done = pendingResolve;
        pendingResolve = null;
        done(currentResult);
      }
      resolveResumeRace();
    }
  };

  const start = async (): Promise<CollectorResult<AudioCollectorValue>> => {
    const myEpoch = ++runEpoch;
    startedAt = nowMs();
    released = false;
    captured = false;
    frameAttempts = 0;
    if (ctx || processor || oscillator || analyser || gainNode || pendingResolve || resumeRaceResolve) {
      await teardownResources(false);
    } else {
      clearCaptureTimer();
      clearResumeTimer();
      unbindGestureResume();
    }

    if (released || myEpoch !== runEpoch) {
      return currentResult;
    }

    const AudioContextCtor = getAudioContextCtor();
    if (!AudioContextCtor) {
      const unsupported: CollectorResult<AudioCollectorValue> = {
        id: 'audio',
        status: 'unsupported',
        hash: '',
        value: null,
        durationMs: Math.round((nowMs() - startedAt) * 100) / 100,
        error: 'AudioContext API unavailable'
      };
      emit(unsupported);
      return unsupported;
    }

    try {
      ctx = new AudioContextCtor();
      oscillator = ctx.createOscillator();
      oscillator.type = 'sawtooth';
      if (typeof oscillator.frequency.setValueAtTime === 'function') {
        oscillator.frequency.setValueAtTime(frequency, ctx.currentTime);
      } else {
        oscillator.frequency.value = frequency;
      }

      analyser = ctx.createAnalyser();
      analyser.fftSize = fftSize;

      if (typeof ctx.createScriptProcessor !== 'function') {
        throw new Error('ScriptProcessorNode unavailable on AudioContext');
      }
      processor = ctx.createScriptProcessor(bufferSize, 1, 1);

      gainNode = ctx.createGain();
      if (typeof gainNode.gain.setValueAtTime === 'function') {
        gainNode.gain.setValueAtTime(0, ctx.currentTime);
      } else {
        gainNode.gain.value = 0;
      }

      // Realtime Web Audio fingerprint graph:
      // OscillatorNode(sawtooth) -> AnalyserNode -> ScriptProcessorNode -> GainNode(0) -> destination
      oscillator.connect(analyser);
      analyser.connect(processor);
      processor.connect(gainNode);
      gainNode.connect(ctx.destination);

      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (captured || released) return;
        frameAttempts += 1;
        const input = event.inputBuffer.getChannelData(0);
        let hasSignal = false;
        for (let i = 0; i < input.length; i++) {
          if (Math.abs(input[i]) > 1e-7) {
            hasSignal = true;
            break;
          }
        }
        if (hasSignal || frameAttempts >= 10) {
          finishCapture(input);
        }
      };

      oscillator.start(0);

      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        // Chromium/Safari keep ctx.resume() pending indefinitely when autoplay is blocked;
        // race against a short bounded timer so waiting-gesture is emitted promptly.
        await new Promise<void>((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            clearResumeTimer();
            if (resumeRaceResolve === done) {
              resumeRaceResolve = null;
            }
            resolve();
          };
          resumeRaceResolve = done;
          resumeTimer = setTimeout(done, 50);
          try {
            Promise.resolve(ctx!.resume())
              .catch(() => {
                // Blocked by autoplay policy until user gesture
              })
              .then(done);
          } catch {
            done();
          }
        });
      }

      if (!ctx || released || myEpoch !== runEpoch) {
        return currentResult;
      }

      if (ctx.state === 'suspended') {
        bindGestureResume();
        const waiting: CollectorResult<AudioCollectorValue> = {
          id: 'audio',
          status: 'waiting-gesture',
          hash: '',
          value: buildMetadata({ state: 'suspended', streamKeptAlive: false }),
          durationMs: Math.round((nowMs() - startedAt) * 100) / 100
        };
        emit(waiting);
        return waiting;
      }

      if (captured) {
        return currentResult;
      }

      // Wait briefly for first onaudioprocess frame while leaving graph alive
      return await new Promise<CollectorResult<AudioCollectorValue>>((resolve) => {
        pendingResolve = resolve;
        captureTimer = setTimeout(() => {
          captureTimer = null;
          if (pendingResolve) {
            const done = pendingResolve;
            pendingResolve = null;
            if (!captured) {
              const runningPending: CollectorResult<AudioCollectorValue> = {
                id: 'audio',
                status: 'waiting-gesture',
                hash: '',
                value: buildMetadata({ state: ctx?.state ?? 'running', streamKeptAlive: keepStreamAlive }),
                durationMs: Math.round((nowMs() - startedAt) * 100) / 100
              };
              emit(runningPending);
              done(runningPending);
            } else {
              done(currentResult);
            }
          }
        }, 1200);
      });
    } catch (err) {
      if (myEpoch !== runEpoch) {
        return currentResult;
      }
      await teardownResources(false);
      if (released || myEpoch !== runEpoch) {
        return currentResult;
      }
      const failed: CollectorResult<AudioCollectorValue> = {
        id: 'audio',
        status: 'error',
        hash: '',
        value: null,
        durationMs: Math.round((nowMs() - startedAt) * 100) / 100,
        error: err instanceof Error ? err.message : String(err)
      };
      emit(failed);
      return failed;
    }
  };

  const resume = async (): Promise<AudioContextState | 'unsupported'> => {
    if (!ctx || released) return ctx ? ctx.state : 'unsupported';
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        await ctx.resume();
      } catch {
        // Ignore resume rejection
      }
    }
    if (!ctx || released) return 'closed';
    if (ctx.state === 'running') {
      unbindGestureResume();
    }
    if (currentResult.value && currentResult.value.state !== ctx.state) {
      emit({
        ...currentResult,
        value: buildMetadata({ state: ctx.state, streamKeptAlive: keepStreamAlive && ctx.state === 'running' })
      });
    }
    return ctx.state;
  };

  const release = async (): Promise<void> => {
    released = true;
    await teardownResources(true);
  };

  return {
    start,
    resume,
    release,
    getResult: () => currentResult
  };
}
