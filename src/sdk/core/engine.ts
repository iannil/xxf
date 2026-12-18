import { createBehaviorTracker } from '../behavior/tracker';
import { createSliderSession as buildSliderSession } from '../behavior/slider';
import {
  STABLE_UID_COLLECTORS,
  collectAutomation,
  collectCanvas,
  collectFonts,
  collectMediaCodecs,
  collectMediaDevices,
  collectNavigator,
  collectPlugins,
  collectScreen,
  collectWebGL,
  collectWebRTC,
  createRealtimeAudioCollector
} from '../collectors';
import type { AutomationFingerprint } from '../collectors/automation';
import type { AudioCollectorController } from '../collectors/audio';
import { DEFAULT_SECRET_KEY, encodeToken } from '../crypto/codec';
import { hash128, hash64 } from '../crypto/hash';
import {
  ALL_COLLECTOR_IDS,
  SDK_VERSION,
  type AudioCollectorValue,
  type CollectorId,
  type CollectorResult,
  type FireyeModuleFacade,
  type RiskHeaders,
  type RiskSDK,
  type RiskSDKOptions,
  type RiskSnapshot,
  type SliderReport,
  type SliderSession
} from '../types';
import { runCollector } from './collector';
import { installGlobalFacade, uninstallGlobalFacade } from './facade';

const UMID_STORAGE_KEY = '__xxf_umid_v1';

function createInitialCollectors(): Record<CollectorId, CollectorResult> {
  const map = {} as Record<CollectorId, CollectorResult>;
  for (const id of ALL_COLLECTOR_IDS) {
    map[id] = {
      id,
      status: 'pending',
      hash: '',
      value: null,
      durationMs: 0
    };
  }
  return map;
}

function readPersistedUid(): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(UMID_STORAGE_KEY);
    }
  } catch {
    // Ignore restricted storage
  }
  return null;
}

function writePersistedUid(uid: string): void {
  try {
    if (typeof localStorage !== 'undefined' && !localStorage.getItem(UMID_STORAGE_KEY)) {
      localStorage.setItem(UMID_STORAGE_KEY, uid);
    }
  } catch {
    // Ignore restricted storage
  }
}

function randomNonceHex(): string {
  const arr = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < 4; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createRiskSDK(options: RiskSDKOptions = {}): RiskSDK {
  const appKey = options.appKey ?? 'xxf-demo';
  const secretKey = options.secretKey ?? DEFAULT_SECRET_KEY;
  const autoMountFacade = options.autoMountFacade ?? true;
  const mountGlobalShortcuts = options.mountGlobalShortcuts ?? true;
  const persistUid = options.persistUid ?? true;
  const asyncTimeoutMs = options.asyncTimeoutMs ?? 1500;

  let collectors = createInitialCollectors();
  const tracker = createBehaviorTracker();
  const listeners = new Set<(snapshot: RiskSnapshot) => void>();

  let audioController: AudioCollectorController | null = null;
  let mountedFacade: FireyeModuleFacade | null = null;
  let initialized = false;
  let epoch = 0;
  let lastSlider: SliderReport | null = null;
  let readyPromise: Promise<RiskSnapshot> | null = null;
  let persistedUid: string | null = persistUid ? readPersistedUid() : null;

  const computeUid = (): string => {
    const seed = STABLE_UID_COLLECTORS.map((id) => `${id}:${collectors[id].hash || collectors[id].status}`).join('|');
    return hash128(seed);
  };

  const computeCompositeHash = (): string => {
    const seed = ALL_COLLECTOR_IDS.map((id) => `${id}:${collectors[id].hash || collectors[id].status}`).join('|');
    return hash64(seed);
  };

  const getAutomationMask = (): number => {
    const val = collectors.automation.value as AutomationFingerprint | null;
    return val?.riskMask ?? 0;
  };

  const buildSnapshot = (): RiskSnapshot => {
    const uid = computeUid();
    const stableSettled = STABLE_UID_COLLECTORS.every(
      (id) => collectors[id].status !== 'pending' && collectors[id].status !== 'waiting-gesture'
    );
    if (persistUid && initialized && stableSettled) {
      if (!persistedUid) {
        writePersistedUid(uid);
        persistedUid = readPersistedUid() ?? uid;
      }
    }
    const copy = {} as Record<CollectorId, CollectorResult>;
    for (const id of ALL_COLLECTOR_IDS) {
      copy[id] = { ...collectors[id] };
    }
    return {
      version: SDK_VERSION,
      appKey,
      initialized,
      updatedAt: Date.now(),
      uid,
      persistedUid,
      compositeHash: computeCompositeHash(),
      automationMask: getAutomationMask(),
      collectors: copy,
      behavior: tracker.getSummary(),
      lastSlider
    };
  };

  const notify = () => {
    const snap = buildSnapshot();
    for (const fn of listeners) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors
      }
    }
  };

  const updateCollector = (result: CollectorResult, expectedEpoch: number) => {
    if (expectedEpoch !== epoch || !initialized) return;
    collectors[result.id] = result;
    notify();
  };

  const getFyToken = (scene = 'default'): string => {
    const snap = buildSnapshot();
    const fp: Record<string, string> = {};
    const st: Record<string, string> = {};
    for (const id of ALL_COLLECTOR_IDS) {
      fp[id] = snap.collectors[id].hash;
      st[id] = snap.collectors[id].status;
    }

    const audioVal = snap.collectors.audio.value as AudioCollectorValue | null;
    const payload = {
      v: 1,
      app: appKey,
      sc: scene,
      ts: Date.now(),
      nc: randomNonceHex(),
      uid: snap.uid,
      au: audioVal?.state ?? snap.collectors.audio.status,
      am: snap.automationMask,
      fp,
      st,
      bh: {
        dw: snap.behavior.dwellMs,
        mv: snap.behavior.pointerMoves,
        ck: snap.behavior.clicks,
        kp: snap.behavior.keyPresses,
        tr: snap.behavior.trustedRatio,
        pe: snap.behavior.pointerEntropy
      },
      sl: snap.lastSlider
        ? {
            ok: snap.lastSlider.completed,
            ms: snap.lastSlider.durationMs,
            hs: snap.lastSlider.humanScore,
            yd: snap.lastSlider.yDeviationStd,
            ln: snap.lastSlider.linearity
          }
        : null
    };

    return encodeToken('FY', payload, secretKey);
  };

  const getUidToken = (): string => {
    const snap = buildSnapshot();
    let fpCount = 0;
    for (const id of STABLE_UID_COLLECTORS) {
      if (snap.collectors[id].status === 'ok') fpCount += 1;
    }
    const payload: Record<string, unknown> = {
      v: 1,
      uid: snap.uid,
      fpCount
    };
    if (snap.persistedUid) {
      payload.persistedUid = snap.persistedUid;
    }
    return encodeToken('UID', payload, secretKey);
  };

  const getPpToken = (scene = 'default'): string => {
    const snap = buildSnapshot();
    const payload = {
      v: 1,
      ts: Date.now(),
      sc: scene,
      bh: snap.behavior,
      sl: snap.lastSlider
        ? {
            completed: snap.lastSlider.completed,
            durationMs: snap.lastSlider.durationMs,
            distanceX: snap.lastSlider.distanceX,
            targetDistance: snap.lastSlider.targetDistance,
            avgSpeedPxPerMs: snap.lastSlider.avgSpeedPxPerMs,
            maxSpeedPxPerMs: snap.lastSlider.maxSpeedPxPerMs,
            accelerationJitter: snap.lastSlider.accelerationJitter,
            yDeviationStd: snap.lastSlider.yDeviationStd,
            linearity: snap.lastSlider.linearity,
            overshootPx: snap.lastSlider.overshootPx,
            humanScore: snap.lastSlider.humanScore,
            compactTrail: snap.lastSlider.compactTrail
          }
        : null
    };
    return encodeToken('PP', payload, secretKey);
  };

  const getRiskHeaders = (scene = 'default'): RiskHeaders => {
    const fy = getFyToken(scene);
    return {
      'bx-ua': fy,
      'bx-pp': getPpToken(scene),
      'bx-umidtoken': getUidToken(),
      'fy-token': fy
    };
  };

  const sdk: RiskSDK = {
    init() {
      if (initialized) return sdk;
      epoch += 1;
      const currentEpoch = epoch;
      collectors = createInitialCollectors();
      persistedUid = persistUid ? readPersistedUid() : null;
      initialized = true;
      tracker.start();

      if (autoMountFacade) {
        mountedFacade = installGlobalFacade(sdk, mountGlobalShortcuts);
      }

      const onCollectorDone = (res: CollectorResult) => updateCollector(res, currentEpoch);

      const syncTasks: Array<Promise<void>> = [
        runCollector('navigator', collectNavigator, asyncTimeoutMs).then(onCollectorDone),
        runCollector('screen', collectScreen, asyncTimeoutMs).then(onCollectorDone),
        runCollector('canvas', collectCanvas, asyncTimeoutMs).then(onCollectorDone),
        runCollector('webgl', collectWebGL, asyncTimeoutMs).then(onCollectorDone),
        runCollector('fonts', collectFonts, asyncTimeoutMs).then(onCollectorDone),
        runCollector('plugins', collectPlugins, asyncTimeoutMs).then(onCollectorDone),
        runCollector('mediaCodecs', collectMediaCodecs, asyncTimeoutMs).then(onCollectorDone),
        runCollector('automation', collectAutomation, asyncTimeoutMs).then(onCollectorDone)
      ];

      const asyncTasks: Array<Promise<void>> = [
        runCollector('webrtc', () => collectWebRTC(options.webrtc?.iceServers), asyncTimeoutMs).then(onCollectorDone),
        runCollector('mediaDevices', collectMediaDevices, asyncTimeoutMs).then(onCollectorDone)
      ];

      audioController = createRealtimeAudioCollector(options.audio, onCollectorDone);
      asyncTasks.push(audioController.start().then(() => undefined));

      readyPromise = Promise.all([...syncTasks, ...asyncTasks]).then(() => buildSnapshot());
      return sdk;
    },

    async ready(timeoutMs = asyncTimeoutMs + 500): Promise<RiskSnapshot> {
      if (!initialized) sdk.init();
      if (!readyPromise) return buildSnapshot();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          readyPromise,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, timeoutMs);
          })
        ]);
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }
      return buildSnapshot();
    },

    getSnapshot: () => buildSnapshot(),

    subscribe(listener: (snapshot: RiskSnapshot) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getFyToken,
    getUidToken,
    getRiskHeaders,

    createSliderSession(targetDistance: number): SliderSession {
      return buildSliderSession(targetDistance, (report) => {
        lastSlider = report;
        notify();
      });
    },

    getLastSliderReport: () => lastSlider,

    async resumeAudio() {
      if (!audioController) return 'unsupported';
      return audioController.resume();
    },

    async releaseAudio() {
      if (!audioController) return;
      await audioController.release();
    },

    async destroy() {
      epoch += 1;
      const destroyEpoch = epoch;
      initialized = false;
      readyPromise = null;
      tracker.stop();
      const ctrl = audioController;
      audioController = null;
      const facadeToUninstall = mountedFacade;
      mountedFacade = null;
      if (facadeToUninstall) {
        uninstallGlobalFacade(facadeToUninstall);
      }
      if (ctrl) {
        await ctrl.release();
      }
      if (epoch !== destroyEpoch) {
        return;
      }
      if (ctrl) {
        collectors.audio = ctrl.getResult();
      }
      notify();
      listeners.clear();
    }
  };

  return sdk;
}
