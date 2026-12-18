import { createBehaviorTracker } from '../behavior/tracker';
import { createSliderSession as buildSliderSession } from '../behavior/slider';
import * as col from '../collectors';
import type { AutomationFingerprint } from '../collectors/automation';
import type { AudioCollectorController } from '../collectors/audio';
import { DEFAULT_SECRET_KEY, encodeToken } from '../crypto/codec';
import { hash128, hash64 } from '../crypto/hash';
import {
  ALL_COLLECTOR_IDS, SDK_VERSION,
  type AudioCollectorValue, type BehaviorSummary, type CollectorId, type CollectorResult,
  type RiskHeaders, type RiskSDK, type RiskSDKOptions, type RiskSnapshot, type RiskVerdict,
  type SliderReport, type XxfModuleFacade
} from '../types';
import { runCollector, type CollectorExecutionOutput } from './collector';
import { installGlobalFacade, uninstallGlobalFacade } from './facade';
import { bytesToHex, clamp, cloneValue, randomBytes, safe } from './utils';

const UID_KEY = '__xxf_uid_v1';
const initCollectors = () => Object.fromEntries(ALL_COLLECTOR_IDS.map((id) => [id, { id, status: 'pending', hash: '', value: null, durationMs: 0 }])) as Record<CollectorId, CollectorResult>;
const readUid = () => safe(() => (typeof localStorage !== 'undefined' ? localStorage.getItem(UID_KEY) : null), null);
const writeUid = (uid: string) => { safe(() => { if (typeof localStorage !== 'undefined' && !localStorage.getItem(UID_KEY)) localStorage.setItem(UID_KEY, uid); }); };

export function createRiskSDK(options: RiskSDKOptions = {}): RiskSDK {
  const isProd = options.profile === 'production';
  if (isProd && !options.allowDefaultSecret && (!options.secretKey || options.secretKey === DEFAULT_SECRET_KEY)) {
    throw new Error('XXF production profile requires an explicit non-default secretKey (or set allowDefaultSecret: true)');
  }
  const consent = options.consent ?? true;
  const disabled = new Set<CollectorId>(options.disabledCollectors ?? []);
  const appKey = options.appKey ?? 'xxf-demo', secretKey = options.secretKey ?? DEFAULT_SECRET_KEY;
  const autoMountFacade = options.autoMountFacade ?? true, mountGlobalShortcuts = options.mountGlobalShortcuts ?? true;
  const persistUid = consent && (options.persistUid ?? true), asyncTimeoutMs = options.asyncTimeoutMs ?? 1500;
  const enableCdpProbe = options.enableCdpConsoleProbe ?? !isProd;
  const audioOpts = { keepStreamAlive: !isProd, ...(options.audio ?? {}) };

  let collectors = initCollectors(), audioCtrl: AudioCollectorController | null = null, mountedFacade: XxfModuleFacade | null = null;
  let initialized = false, epoch = 0, lastSlider: SliderReport | null = null, readyPromise: Promise<RiskSnapshot> | null = null;
  let persistedUid: string | null = persistUid ? readUid() : null;
  const listeners = new Set<(s: RiskSnapshot) => void>();

  const seedOf = (ids: readonly CollectorId[]) => ids.map((id) => `${id}:${collectors[id].hash || collectors[id].status}`).join('|');

  const computeVerdict = (b: BehaviorSummary): RiskVerdict => {
    let score = 0;
    const reasons: string[] = [];
    const add = (cond: boolean, pts: number, msg: string) => { if (cond) { score += pts; reasons.push(msg); } };

    const f = (collectors.automation.value as AutomationFingerprint | null)?.flags;
    if (f) {
      add(f.webdriver, 45, 'navigator.webdriver === true');
      add(f.headlessUa, 40, 'Headless / automation User-Agent');
      add(f.automationGlobals.length > 0, 45, `Automation globals: ${f.automationGlobals.join(', ')}`);
      add(f.cdpRuntimeDetected, 45, 'CDP Runtime.enable side-channel triggered');
      add(f.zeroOuterSize, 25, 'Zero outer window dimensions');
      add(f.nativeToStringTampered, 30, 'Function.prototype.toString tampered');
      add(f.coarsePerformanceClock, 5, 'Coarse performance.now() clock');
    }

    add(b.totalEvents >= 3 && b.trustedRatio < 0.5, 35, `Untrusted synthetic DOM events (${Math.round(b.trustedRatio * 100)}% trusted)`);
    add(b.teleportCount > 0, Math.min(40, b.teleportCount * 22), `Cursor teleported without path (${b.teleportCount}x)`);
    add(b.clickWithoutApproachCount >= 2, 30, `Clicks without pointer approach (${b.clickWithoutApproachCount}x)`);
    add(b.clickWithoutApproachCount === 1, 18, 'Clicked without prior pointer approach (1x)');
    add(b.clicks >= 2 && b.centerClickRatio >= 0.6, 28, `Exact element-center clicks (${b.centerClickCount}/${b.clicks})`);
    add(b.rawPointerMoves >= 8 && b.zeroMovementRatio >= 0.75, 30, `CDP-like pointermove: movementX/Y=0 (${Math.round(b.zeroMovementRatio * 100)}%)`);

    if (lastSlider) {
      const s = lastSlider;
      let anomalyPts = 0;
      const addAnom = (cond: boolean, pts: number, msg: string) => { if (cond) { anomalyPts += pts; add(true, pts, msg); } };
      addAnom(s.anomalies.includes('uniform-dt-cadence'), 20, `Uniform slider timing interval (dtCv=${s.dtCv})`);
      addAnom(s.anomalies.includes('zero-movement-delta'), 20, 'Slider drag missing hardware movementX/Y');
      addAnom(s.anomalies.includes('no-approach-before-drag'), 15, 'Slider grabbed without pointer approach');
      if (s.humanScore < 45) {
        const detail = s.anomalies.length ? `: ${s.anomalies.join(', ')}` : '';
        add(true, Math.max(0, 30 - anomalyPts), `Slider trajectory synthetic (${s.humanScore}/100${detail})`);
      }
    }
    const botScore = clamp(Math.round(score), 0, 100);
    return { label: botScore >= 50 ? 'BOT_OR_AI' : botScore >= 25 ? 'SUSPICIOUS' : 'HUMAN', botScore, reasons };
  };

  let tracker!: ReturnType<typeof createBehaviorTracker>;
  const buildSnapshot = (): RiskSnapshot => {
    const uid = hash128(seedOf(col.STABLE_UID_COLLECTORS));
    if (persistUid && initialized && !persistedUid && col.STABLE_UID_COLLECTORS.every((id) => collectors[id].status !== 'pending' && collectors[id].status !== 'waiting-gesture')) {
      writeUid(uid); persistedUid = readUid() ?? uid;
    }
    const behavior = tracker.getSummary();
    return {
      version: SDK_VERSION, appKey, initialized, updatedAt: Date.now(), uid, persistedUid,
      compositeHash: hash64(seedOf(ALL_COLLECTOR_IDS)),
      automationMask: (collectors.automation.value as AutomationFingerprint | null)?.riskMask ?? 0,
      verdict: computeVerdict(behavior),
      collectors: Object.fromEntries(ALL_COLLECTOR_IDS.map((id) => [id, cloneValue(collectors[id])])) as Record<CollectorId, CollectorResult>,
      behavior, lastSlider: lastSlider ? cloneValue(lastSlider) : null
    };
  };

  const notify = () => { const snap = buildSnapshot(); for (const fn of listeners) safe(() => fn(snap)); };
  tracker = createBehaviorTracker(() => { if (initialized) notify(); });

  const getXxfToken = (scene = 'default'): string => {
    const s = buildSnapshot(), av = s.collectors.audio.value as AudioCollectorValue | null, { behavior: b, lastSlider: sl } = s;
    return encodeToken('XXF', {
      v: 1, app: appKey, sc: scene, ts: Date.now(), nc: bytesToHex(randomBytes(16)),
      uid: s.uid, au: av?.state ?? s.collectors.audio.status, am: s.automationMask,
      bs: s.verdict.botScore, vl: s.verdict.label, br: s.verdict.reasons,
      fp: Object.fromEntries(ALL_COLLECTOR_IDS.map((id) => [id, s.collectors[id].hash])),
      st: Object.fromEntries(ALL_COLLECTOR_IDS.map((id) => [id, s.collectors[id].status])),
      bh: { dw: b.dwellMs, mv: b.pointerMoves, ck: b.clicks, kp: b.keyPresses, tr: b.trustedRatio, pe: b.pointerEntropy, tp: b.teleportCount, na: b.clickWithoutApproachCount, cc: b.centerClickRatio, zm: b.zeroMovementRatio },
      sl: sl ? { ok: sl.completed, ms: sl.durationMs, hs: sl.humanScore, yd: sl.yDeviationStd, ln: sl.linearity, dtCv: sl.dtCv, an: sl.anomalies } : null
    }, secretKey);
  };

  const getUidToken = (): string => {
    const s = buildSnapshot();
    const fpCount = col.STABLE_UID_COLLECTORS.filter((id) => s.collectors[id].status === 'ok').length;
    return encodeToken('UID', { v: 1, uid: s.uid, fpCount, ...(s.persistedUid ? { persistedUid: s.persistedUid } : {}) }, secretKey);
  };

  const getBhToken = (scene = 'default'): string => {
    const s = buildSnapshot();
    const sl = s.lastSlider ? (({ pointCount: _pc, points: _pts, ...rest }) => rest)(s.lastSlider) : null;
    return encodeToken('BH', { v: 1, ts: Date.now(), nc: bytesToHex(randomBytes(16)), sc: scene, vd: s.verdict, bh: s.behavior, sl }, secretKey);
  };

  const getRiskHeaders = (scene = 'default'): RiskHeaders => {
    const t = getXxfToken(scene);
    return { 'xxf-ua': t, 'xxf-bh': getBhToken(scene), 'xxf-uid': getUidToken(), 'xxf-token': t };
  };

  const sdk: RiskSDK = {
    init() {
      if (initialized) return sdk;
      const curEpoch = ++epoch;
      collectors = initCollectors(); lastSlider = null; persistedUid = persistUid ? readUid() : null; initialized = true;
      tracker.reset(); tracker.start();
      if (autoMountFacade) mountedFacade = installGlobalFacade(sdk, mountGlobalShortcuts);

      const onDone = (res: CollectorResult) => { if (curEpoch === epoch && initialized) { collectors[res.id] = res; notify(); } };
      const skip = (id: CollectorId, err: string) => Promise.resolve({ id, status: 'unsupported' as const, hash: '', value: null, durationMs: 0, error: err }).then(onDone);
      const specs: Array<[CollectorId, () => Promise<CollectorExecutionOutput<unknown>> | CollectorExecutionOutput<unknown>]> = [
        ['navigator', col.collectNavigator], ['screen', col.collectScreen], ['canvas', col.collectCanvas], ['webgl', col.collectWebGL],
        ['fonts', col.collectFonts], ['plugins', col.collectPlugins], ['mediaCodecs', col.collectMediaCodecs],
        ['automation', () => col.collectAutomation(enableCdpProbe)], ['webrtc', () => col.collectWebRTC(options.webrtc?.iceServers)], ['mediaDevices', col.collectMediaDevices]
      ];
      const tasks = specs.map(([id, fn]) =>
        !consent ? skip(id, 'Consent required') : disabled.has(id) ? skip(id, 'Disabled by configuration') : runCollector(id, fn, asyncTimeoutMs).then(onDone)
      );
      if (!consent) { audioCtrl = null; tasks.push(skip('audio', 'Consent required')); }
      else if (disabled.has('audio')) { audioCtrl = null; tasks.push(skip('audio', 'Disabled by configuration')); }
      else { audioCtrl = col.createRealtimeAudioCollector(audioOpts, onDone); tasks.push(audioCtrl.start().then(() => undefined)); }
      readyPromise = Promise.all(tasks).then(buildSnapshot);
      return sdk;
    },

    async ready(timeoutMs = asyncTimeoutMs + 500) {
      if (!initialized) sdk.init();
      if (!readyPromise) return buildSnapshot();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { await Promise.race([readyPromise, new Promise<void>((r) => { timer = setTimeout(r, timeoutMs); })]); }
      finally { if (timer !== undefined) clearTimeout(timer); }
      return buildSnapshot();
    },

    getSnapshot: buildSnapshot,
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    getXxfToken, getUidToken, getRiskHeaders,
    createSliderSession: (target) => {
      const sessionEpoch = epoch;
      return buildSliderSession(target, (r) => { if (initialized && sessionEpoch === epoch) { lastSlider = r; notify(); } }, (x, y) => tracker.isRecentTouch() || tracker.hasRecentApproach(x, y));
    },
    getLastSliderReport: () => (lastSlider ? cloneValue(lastSlider) : null),
    resumeAudio: async () => (audioCtrl ? audioCtrl.resume() : 'unsupported'),
    releaseAudio: async () => { await audioCtrl?.release(); },

    async destroy() {
      const destroyEpoch = ++epoch;
      initialized = false; readyPromise = null; tracker.stop();
      const ctrl = audioCtrl; audioCtrl = null;
      const facade = mountedFacade; mountedFacade = null;
      if (facade) uninstallGlobalFacade(facade);
      if (ctrl) await ctrl.release();
      if (epoch !== destroyEpoch) return;
      if (ctrl) collectors.audio = ctrl.getResult();
      notify(); listeners.clear();
    }
  };
  return sdk;
}
