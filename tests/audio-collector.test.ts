import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRealtimeAudioCollector } from '../src/sdk/collectors/audio';

interface MockGraphState {
  connections: Array<[string, string]>;
  oscType: string;
  oscFreq: number;
  oscStarted: boolean;
  oscStopped: boolean;
  gainValue: number;
  fftSize: number;
  bufferSize: number;
  state: AudioContextState;
  closedCount: number;
  resumedCount: number;
  disconnectedNodes: string[];
  triggerProcess: (samples: Float32Array) => void;
}

function installMockAudioContext(initialState: AudioContextState = 'running'): MockGraphState {
  const tracker: MockGraphState = {
    connections: [],
    oscType: '',
    oscFreq: 0,
    oscStarted: false,
    oscStopped: false,
    gainValue: 1,
    fftSize: 0,
    bufferSize: 0,
    state: initialState,
    closedCount: 0,
    resumedCount: 0,
    disconnectedNodes: [],
    triggerProcess: () => {}
  };

  class MockAudioContext {
    sampleRate = 48000;
    baseLatency = 0.005333;
    outputLatency = 0.012;
    currentTime = 0;
    destination = { __name: 'destination', maxChannelCount: 2 };

    get state(): AudioContextState {
      return tracker.state;
    }

    createOscillator() {
      const node = {
        __name: 'oscillator',
        _type: 'sine',
        get type() {
          return this._type;
        },
        set type(v: string) {
          this._type = v;
          tracker.oscType = v;
        },
        frequency: {
          setValueAtTime: (val: number) => {
            tracker.oscFreq = val;
          },
          set value(val: number) {
            tracker.oscFreq = val;
          },
          get value() {
            return tracker.oscFreq;
          }
        },
        connect: (target: { __name: string }) => {
          tracker.connections.push(['oscillator', target.__name]);
          return target;
        },
        start: () => {
          tracker.oscStarted = true;
        },
        stop: () => {
          tracker.oscStopped = true;
        },
        disconnect: () => {
          tracker.disconnectedNodes.push('oscillator');
        }
      };
      return node;
    }

    createAnalyser() {
      const node = {
        __name: 'analyser',
        frequencyBinCount: 1024,
        _fftSize: 2048,
        get fftSize() {
          return this._fftSize;
        },
        set fftSize(v: number) {
          this._fftSize = v;
          this.frequencyBinCount = v / 2;
          tracker.fftSize = v;
        },
        getFloatFrequencyData: (arr: Float32Array) => {
          for (let i = 0; i < arr.length; i++) arr[i] = -60 + (i % 17) * 0.5;
        },
        connect: (target: { __name: string }) => {
          tracker.connections.push(['analyser', target.__name]);
          return target;
        },
        disconnect: () => {
          tracker.disconnectedNodes.push('analyser');
        }
      };
      return node;
    }

    createScriptProcessor(bufferSize: number) {
      tracker.bufferSize = bufferSize;
      const node = {
        __name: 'scriptProcessor',
        onaudioprocess: null as ((ev: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null,
        connect: (target: { __name: string }) => {
          tracker.connections.push(['scriptProcessor', target.__name]);
          return target;
        },
        disconnect: () => {
          tracker.disconnectedNodes.push('scriptProcessor');
        }
      };
      tracker.triggerProcess = (samples: Float32Array) => {
        if (node.onaudioprocess) {
          node.onaudioprocess({
            inputBuffer: {
              getChannelData: () => samples
            }
          });
        }
      };
      return node;
    }

    createGain() {
      return {
        __name: 'gain',
        gain: {
          setValueAtTime: (val: number) => {
            tracker.gainValue = val;
          },
          set value(val: number) {
            tracker.gainValue = val;
          },
          get value() {
            return tracker.gainValue;
          }
        },
        connect: (target: { __name: string }) => {
          tracker.connections.push(['gain', target.__name]);
          return target;
        },
        disconnect: () => {
          tracker.disconnectedNodes.push('gain');
        }
      };
    }

    async resume() {
      tracker.resumedCount += 1;
      if (tracker.state === 'suspended') {
        tracker.state = 'running';
      }
    }

    async close() {
      tracker.closedCount += 1;
      tracker.state = 'closed';
    }
  }

  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: MockAudioContext
  });
  return tracker;
}

afterEach(() => {
  vi.restoreAllMocks();
  // @ts-expect-error clean mock
  delete window.AudioContext;
});

describe('collectors/audio (realtime Web Audio chain)', () => {
  it('wires exact Oscillator(sawtooth)->Analyser->ScriptProcessor->Gain(0)->destination chain and keeps stream alive by default', async () => {
    const graph = installMockAudioContext('running');
    const updates: string[] = [];
    const controller = createRealtimeAudioCollector({}, (res) => {
      updates.push(res.status);
    });

    const startPromise = controller.start();

    // Verify exact realtime audio node topology
    expect(graph.oscType).toBe('sawtooth');
    expect(graph.oscFreq).toBe(10000);
    expect(graph.oscStarted).toBe(true);
    expect(graph.gainValue).toBe(0);
    expect(graph.bufferSize).toBe(4096);
    expect(graph.connections).toEqual([
      ['oscillator', 'analyser'],
      ['analyser', 'scriptProcessor'],
      ['scriptProcessor', 'gain'],
      ['gain', 'destination']
    ]);

    // Simulate non-zero sawtooth audio buffer from onaudioprocess
    const samples = new Float32Array(4096);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = ((i % 64) / 32) - 1;
    }
    graph.triggerProcess(samples);

    const result = await startPromise;
    expect(result.status).toBe('ok');
    expect(result.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(result.value?.sampleRate).toBe(48000);
    expect(result.value?.sampleSum).toBeGreaterThan(0);
    expect(result.value?.waveformPreview).toHaveLength(128);
    expect(result.value?.streamKeptAlive).toBe(true);

    // Realtime stream retention: AudioContext is NOT closed automatically by default
    expect(graph.closedCount).toBe(0);
    expect(graph.oscStopped).toBe(false);
    expect(graph.state).toBe('running');

    // Explicit release disconnects graph and closes AudioContext
    await controller.release();
    expect(graph.closedCount).toBe(1);
    expect(graph.oscStopped).toBe(true);
    expect(graph.disconnectedNodes).toEqual(
      expect.arrayContaining(['oscillator', 'analyser', 'scriptProcessor', 'gain'])
    );
    expect(controller.getResult().value?.state).toBe('closed');
    expect(controller.getResult().value?.streamKeptAlive).toBe(false);
    expect(updates).toContain('ok');
  });

  it('reports waiting-gesture when AudioContext starts suspended and resumes on pointerdown', async () => {
    const graph = installMockAudioContext('suspended');
    // Keep suspended during initial auto-resume attempt to simulate autoplay block
    const origProtoResume = (window.AudioContext as unknown as { prototype: { resume: () => Promise<void> } }).prototype.resume;
    let blockFirst = true;
    (window.AudioContext as unknown as { prototype: { resume: () => Promise<void> } }).prototype.resume = async function () {
      if (blockFirst) {
        blockFirst = false;
        return;
      }
      return origProtoResume.call(this);
    };

    const statuses: string[] = [];
    const controller = createRealtimeAudioCollector({ autoResumeOnGesture: true }, (res) => {
      statuses.push(res.status);
    });

    const initial = await controller.start();
    expect(initial.status).toBe('waiting-gesture');
    expect(initial.value?.state).toBe('suspended');

    // User gesture triggers resume
    window.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve();
    expect(graph.state).toBe('running');

    const samples = new Float32Array(4096).fill(0.25);
    graph.triggerProcess(samples);

    expect(controller.getResult().status).toBe('ok');
    expect(statuses).toContain('ok');
    await controller.release();
  });

  it('returns unsupported when AudioContext is unavailable', async () => {
    const controller = createRealtimeAudioCollector();
    const res = await controller.start();
    expect(res.status).toBe('unsupported');
    expect(res.value).toBeNull();
  });

  it('preserves closed state if release() is called while initial ctx.resume() is pending', async () => {
    const graph = installMockAudioContext('suspended');
    let resolveResume!: () => void;
    (window.AudioContext as unknown as { prototype: { resume: () => Promise<void> } }).prototype.resume =
      () =>
        new Promise<void>((resolve) => {
          resolveResume = resolve;
        });

    const statuses: string[] = [];
    const controller = createRealtimeAudioCollector({}, (res) => {
      statuses.push(res.status);
    });

    const startPromise = controller.start();
    await controller.release();
    resolveResume();

    const startResult = await startPromise;
    expect(graph.closedCount).toBe(1);
    expect(startResult.status).not.toBe('error');
    expect(startResult.value?.state).toBe('closed');
    expect(controller.getResult().value?.state).toBe('closed');
    expect(statuses).not.toContain('error');
  });

  it('cleans up prior AudioContext when start() is called again', async () => {
    const graph = installMockAudioContext('running');
    const controller = createRealtimeAudioCollector();

    const p1 = controller.start();
    graph.triggerProcess(new Float32Array(4096).fill(0.5));
    await p1;
    expect(graph.closedCount).toBe(0);

    const p2 = controller.start();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(graph.closedCount).toBe(1);
    expect(graph.oscStopped).toBe(true);
    graph.state = 'running';

    graph.triggerProcess(new Float32Array(4096).fill(0.25));
    const r2 = await p2;
    expect(r2.status).toBe('ok');

    await controller.release();
    expect(graph.closedCount).toBe(2);
  });

  it('tears down partially initialized nodes and closes AudioContext on setup error without overwriting error status', async () => {
    const graph = installMockAudioContext('running');
    Object.defineProperty(
      (window.AudioContext as unknown as { prototype: Record<string, unknown> }).prototype,
      'createScriptProcessor',
      { configurable: true, writable: true, value: undefined }
    );

    const emitted: Array<{ status: string; state?: string | null }> = [];
    const controller = createRealtimeAudioCollector({}, (res) => {
      emitted.push({ status: res.status, state: res.value?.state ?? null });
    });

    const res = await controller.start();
    expect(res.status).toBe('error');
    expect(res.value).toBeNull();
    expect(res.error).toContain('ScriptProcessorNode unavailable');
    expect(graph.closedCount).toBe(1);
    expect(graph.disconnectedNodes).toEqual(expect.arrayContaining(['oscillator', 'analyser']));
    expect(controller.getResult().status).toBe('error');
    expect(emitted[emitted.length - 1]).toEqual({ status: 'error', state: null });
  });

  it('does not deadlock when ctx.resume() never resolves on suspended context and recovers on pointerdown', async () => {
    const graph = installMockAudioContext('suspended');
    let allowGestureResume = false;
    (window.AudioContext as unknown as { prototype: { resume: () => Promise<void> } }).prototype.resume =
      function () {
        if (!allowGestureResume) {
          return new Promise<void>(() => {
            // Simulate Chromium/Safari autoplay block where resume() hangs until user activation
          });
        }
        graph.state = 'running';
        return Promise.resolve();
      };

    const statuses: string[] = [];
    const controller = createRealtimeAudioCollector({ autoResumeOnGesture: true }, (res) => {
      statuses.push(res.status);
    });

    const t0 = performance.now();
    const initial = await controller.start();
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(400);
    expect(initial.status).toBe('waiting-gesture');
    expect(initial.value?.state).toBe('suspended');

    // Non-activating keydown must not drop gesture listeners while still suspended
    window.dispatchEvent(new Event('keydown'));
    await Promise.resolve();
    expect(graph.state).toBe('suspended');

    // Actual activating pointerdown resumes and captures
    allowGestureResume = true;
    window.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve();
    await Promise.resolve();
    expect(graph.state).toBe('running');

    const samples = new Float32Array(2304).fill(0.25);
    graph.triggerProcess(samples);

    const done = controller.getResult();
    expect(done.status).toBe('ok');
    expect(done.value?.waveformPreview).toHaveLength(128);
    expect(statuses).toContain('waiting-gesture');
    expect(statuses).toContain('ok');
    await controller.release();
  });

  it('handles empty channelData frames gracefully without throwing in waveformPreview', async () => {
    const graph = installMockAudioContext('running');
    const controller = createRealtimeAudioCollector();
    const startPromise = controller.start();

    const empty = new Float32Array(0);
    for (let i = 0; i < 10; i++) {
      graph.triggerProcess(empty);
    }

    const res = await startPromise;
    expect(res.status).toBe('ok');
    expect(res.value?.waveformPreview).toEqual([]);
    await controller.release();
  });

  it('times out a hanging OfflineAudioContext.startRendering() and aborts cleanly on release()', async () => {
    vi.useFakeTimers();
    class HangingOfflineAudioContext {
      sampleRate = 44100;
      destination = { maxChannelCount: 1 };
      createOscillator() {
        return { type: 'sine', frequency: { setValueAtTime: vi.fn(), value: 0 }, connect: vi.fn(), start: vi.fn() };
      }
      startRendering() {
        return new Promise(() => {
          // Simulate hung background-tab WebKit OfflineAudioContext
        });
      }
    }
    Object.defineProperty(window, 'OfflineAudioContext', {
      configurable: true,
      writable: true,
      value: HangingOfflineAudioContext
    });

    try {
      // 1. Timeout falls back cleanly instead of hanging forever (no AudioContext -> unsupported)
      const c1 = createRealtimeAudioCollector({ keepStreamAlive: false });
      const p1 = c1.start();
      await vi.advanceTimersByTimeAsync(1250);
      const r1 = await p1;
      expect(r1.status).toBe('unsupported');

      // 2. release() aborts mid-render immediately
      const c2 = createRealtimeAudioCollector({ keepStreamAlive: false });
      const p2 = c2.start();
      await c2.release();
      const r2 = await p2;
      expect(r2.status).toBe('pending');
    } finally {
      vi.useRealTimers();
      delete (window as unknown as Record<string, unknown>).OfflineAudioContext;
    }
  });
});
