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
  type BehaviorSummary,
  type CollectorId,
  type CollectorResult,
  type FireyeModuleFacade,
  type RiskHeaders,
  type RiskSDK,
  type RiskSDKOptions,
  type RiskSnapshot,
  type RiskVerdict,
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

  const computeVerdict = (behavior: BehaviorSummary): RiskVerdict => {
    let botScore = 0;
    const reasons: string[] = [];

    const auto = collectors.automation.value as AutomationFingerprint | null;
    if (auto) {
      if (auto.flags.webdriver) {
        botScore += 45;
        reasons.push('navigator.webdriver === true');
      }
      if (auto.flags.headlessUa) {
        botScore += 40;
        reasons.push('Headless / automation User-Agent');
      }
      if (auto.flags.automationGlobals.length > 0) {
        botScore += 45;
        reasons.push(`Automation globals: ${auto.flags.automationGlobals.join(', ')}`);
      }
      if (auto.flags.cdpRuntimeDetected) {
        botScore += 45;
        reasons.push('CDP Runtime.enable side-channel triggered');
      }
      if (auto.flags.zeroOuterSize) {
        botScore += 25;
        reasons.push('Zero outer window dimensions');
      }
      if (auto.flags.nativeToStringTampered) {
        botScore += 30;
        reasons.push('Function.prototype.toString tampered');
      }
    }

    if (behavior.totalEvents >= 3 && behavior.trustedRatio < 0.5) {
      botScore += 35;
      reasons.push(`Untrusted synthetic DOM events (${Math.round(behavior.trustedRatio * 100)}% trusted)`);
    }
    if (behavior.teleportCount > 0) {
      botScore += Math.min(40, behavior.teleportCount * 22);
      reasons.push(`Cursor teleported without path (${behavior.teleportCount}x)`);
    }
    if (behavior.clickWithoutApproachCount >= 2) {
      botScore += 30;
      reasons.push(`Clicks without pointer approach (${behavior.clickWithoutApproachCount}x)`);
    } else if (behavior.clickWithoutApproachCount === 1) {
      botScore += 18;
      reasons.push('Clicked without prior pointer approach (1x)');
    }
    if (behavior.clicks >= 2 && behavior.centerClickRatio >= 0.6) {
      botScore += 28;
      reasons.push(`Exact element-center clicks (${behavior.centerClickCount}/${behavior.clicks})`);
    }
    if (behavior.rawPointerMoves >= 8 && behavior.zeroMovementRatio >= 0.75) {
      botScore += 30;
      reasons.push(`CDP-like pointermove: movementX/Y=0 (${Math.round(behavior.zeroMovementRatio * 100)}%)`);
    }

    if (lastSlider) {
      if (lastSlider.humanScore < 45) {
        botScore += 30;
        const detail = lastSlider.anomalies.length > 0 ? `: ${lastSlider.anomalies.join(', ')}` : '';
        reasons.push(`Slider trajectory synthetic (${lastSlider.humanScore}/100${detail})`);
      } else {
        if (lastSlider.anomalies.includes('uniform-dt-cadence')) {
          botScore += 20;
          reasons.push(`Uniform slider timing interval (dtCv=${lastSlider.dtCv})`);
        }
        if (lastSlider.anomalies.includes('zero-movement-delta')) {
          botScore += 20;
          reasons.push('Slider drag missing hardware movementX/Y');
        }
        if (lastSlider.anomalies.includes('no-approach-before-drag')) {
          botScore += 15;
          reasons.push('Slider grabbed without pointer approach');
        }
      }
    }

    botScore = Math.max(0, Math.min(100, Math.round(botScore)));
    const label = botScore >= 50 ? 'BOT_OR_AI' : botScore >= 25 ? 'SUSPICIOUS' : 'HUMAN';
    return { label, botScore, reasons };
  };

  let tracker!: ReturnType<typeof createBehaviorTracker>;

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
    const behavior = tracker.getSummary();
    return {
      version: SDK_VERSION,
      appKey,
      initialized,
      updatedAt: Date.now(),
      uid,
      persistedUid,
      compositeHash: computeCompositeHash(),
      automationMask: getAutomationMask(),
      verdict: computeVerdict(behavior),
      collectors: copy,
      behavior,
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

  tracker = createBehaviorTracker(() => {
    if (initialized) notify();
  });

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
      bs: snap.verdict.botScore,
      vl: snap.verdict.label,
      br: snap.verdict.reasons,
      fp,
      st,
      bh: {
        dw: snap.behavior.dwellMs,
        mv: snap.behavior.pointerMoves,
        ck: snap.behavior.clicks,
        kp: snap.behavior.keyPresses,
        tr: snap.behavior.trustedRatio,
        pe: snap.behavior.pointerEntropy,
        tp: snap.behavior.teleportCount,
        na: snap.behavior.clickWithoutApproachCount,
        cc: snap.behavior.centerClickRatio,
        zm: snap.behavior.zeroMovementRatio
      },
      sl: snap.lastSlider
        ? {
            ok: snap.lastSlider.completed,
            ms: snap.lastSlider.durationMs,
            hs: snap.lastSlider.humanScore,
            yd: snap.lastSlider.yDeviationStd,
            ln: snap.lastSlider.linearity,
            dtCv: snap.lastSlider.dtCv,
            an: snap.lastSlider.anomalies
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
      vd: snap.verdict,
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
            dtCv: snap.lastSlider.dtCv,
            zeroMovementRatio: snap.lastSlider.zeroMovementRatio,
            approachedBeforeDrag: snap.lastSlider.approachedBeforeDrag,
            anomalies: snap.lastSlider.anomalies,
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
      return buildSliderSession(
        targetDistance,
        (report) => {
          lastSlider = report;
          notify();
        },
        (x, y) => tracker.hasRecentApproach(x, y)
      );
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
