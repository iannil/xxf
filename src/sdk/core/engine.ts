import { createBehaviorTracker } from '../behavior/tracker';
import { createSliderSession as buildSliderSession } from '../behavior/slider';
import * as col from '../collectors';
import type { AutomationFingerprint } from '../collectors/automation';
import type { AudioCollectorController } from '../collectors/audio';
import type { NavigatorFingerprint } from '../collectors/navigator';
import { DEFAULT_SECRET_KEY, encodeToken } from '../crypto/codec';
import { hash128, hash64 } from '../crypto/hash';
import {
  ALL_COLLECTOR_IDS, SDK_VERSION,
  type AudioCollectorValue, type CollectorId, type CollectorResult, type CompactRiskHeaders,
  type RiskHeaders, type RiskSDK, type RiskSDKOptions, type RiskSnapshot,
  type SliderReport, type TokenContext, type XxfModuleFacade
} from '../types';
import { runCollector, type CollectorExecutionOutput } from './collector';
import { installGlobalFacade, uninstallGlobalFacade } from './facade';
import { evaluateRisk } from './risk';
import { bytesToHex, cloneValue, randomBytes, safe } from './utils';

const UID_KEY = '__xxf_uid_v1';
const initCollectors = () => Object.fromEntries(ALL_COLLECTOR_IDS.map((id) => [id, { id, status: 'pending', hash: '', value: null, durationMs: 0 }])) as Record<CollectorId, CollectorResult>;
const readUid = () => safe(() => (typeof localStorage !== 'undefined' ? localStorage.getItem(UID_KEY) : null), null);
const writeUid = (uid: string) => { safe(() => { if (typeof localStorage !== 'undefined' && !localStorage.getItem(UID_KEY)) localStorage.setItem(UID_KEY, uid); }); };
const classifyBrowser = (ua: string): string =>
  /Edg\//i.test(ua) ? 'edge'
    : /OPR\/|Opera/i.test(ua) ? 'opera'
    : /Firefox\/|FxiOS/i.test(ua) ? 'firefox'
    : /Chrome\/|Chromium\/|CriOS/i.test(ua) ? 'chrome'
    : /Safari\//i.test(ua) && !/jsdom/i.test(ua) ? 'safari' : 'other';
const classifyOs = (text: string): string =>
  /iPhone|iPad|iPod|iOS/i.test(text) ? 'ios'
    : /Android/i.test(text) ? 'android'
    : /Macintosh|Mac OS X|MacIntel|macOS/i.test(text) ? 'macos'
    : /Windows NT|Win32|Win64|Windows/i.test(text) ? 'windows'
    : /Linux|X11|Ubuntu|CrOS/i.test(text) ? 'linux' : 'other';

export function createRiskSDK(options: RiskSDKOptions = {}): RiskSDK {
  const isProd = options.profile === 'production';
  if (isProd && !options.allowDefaultSecret && (!options.secretKey || options.secretKey === DEFAULT_SECRET_KEY)) {
    throw new Error('XXF production profile requires an explicit non-default secretKey (or set allowDefaultSecret: true)');
  }
  if (!isProd && (!options.secretKey || options.secretKey === DEFAULT_SECRET_KEY)) {
    console.warn('[xxf] Using the default secretKey: tokens are forgeable by anyone with the public bundle. Configure a custom secretKey and verify server-side (README production P0 section).');
  }
  const consent = options.consent ?? true;
  const disabled = new Set<CollectorId>(options.disabledCollectors ?? []);
  const nonBlocking = new Set<CollectorId>(options.nonBlockingCollectors ?? []);
  const appKey = options.appKey ?? 'xxf-demo', secretKey = options.secretKey ?? DEFAULT_SECRET_KEY;
  const keyId = options.keyId;
  const compactTokenReasons = options.compactTokenReasons ?? isProd;
  const retainDebugArtifacts = options.retainDebugArtifacts ?? !isProd;
  const exposeSnapshotOnFacade = options.exposeSnapshotOnFacade ?? !isProd;
  const sliderFreshnessMs = options.sliderFreshnessMs;
  const autoMountFacade = options.autoMountFacade ?? true, mountGlobalShortcuts = options.mountGlobalShortcuts ?? true;
  const persistUid = consent && (options.persistUid ?? true), asyncTimeoutMs = options.asyncTimeoutMs ?? 1500;
  const enableCdpProbe = options.enableCdpConsoleProbe ?? !isProd;
  const enableIframeProbe = options.enableIframeProbe ?? false;
  const audioOpts = { keepStreamAlive: !isProd, includeWaveformPreview: retainDebugArtifacts, ...(options.audio ?? {}) };

  let collectors = initCollectors(), audioCtrl: AudioCollectorController | null = null, mountedFacade: XxfModuleFacade | null = null;
  let initialized = false, epoch = 0, lastSlider: SliderReport | null = null, lastSliderAt = 0;
  let readyPromise: Promise<RiskSnapshot> | null = null;
  let persistedUid: string | null = persistUid ? readUid() : null;
  const listeners = new Set<(s: RiskSnapshot) => void>();

  const seedOf = (ids: readonly CollectorId[]) => ids.map((id) => `${id}:${collectors[id].hash || collectors[id].status}`).join('|');

  const getActiveSlider = (): SliderReport | null => {
    if (!lastSlider) return null;
    if (typeof sliderFreshnessMs === 'number' && sliderFreshnessMs > 0 && Date.now() - lastSliderAt > sliderFreshnessMs) {
      return null;
    }
    return lastSlider;
  };

  const syncPersistedUid = (uid?: string): string => {
    const curUid = uid ?? hash128(seedOf(col.STABLE_UID_COLLECTORS));
    if (persistUid && initialized && !persistedUid && col.STABLE_UID_COLLECTORS.every((id) => collectors[id].status !== 'pending' && collectors[id].status !== 'waiting-gesture')) {
      writeUid(curUid); persistedUid = readUid() ?? curUid;
    }
    return curUid;
  };

  let tracker!: ReturnType<typeof createBehaviorTracker>;
  const buildSnapshot = (): RiskSnapshot => {
    const uid = syncPersistedUid();
    const behavior = tracker.getSummary();
    const activeSlider = getActiveSlider();
    return {
      version: SDK_VERSION, appKey, initialized, updatedAt: Date.now(), uid, persistedUid,
      compositeHash: hash64(seedOf(ALL_COLLECTOR_IDS)),
      automationMask: (collectors.automation.value as AutomationFingerprint | null)?.riskMask ?? 0,
      verdict: evaluateRisk({ collectors, behavior, slider: activeSlider }, options.policy),
      collectors: Object.fromEntries(ALL_COLLECTOR_IDS.map((id) => [id, cloneValue(collectors[id])])) as Record<CollectorId, CollectorResult>,
      behavior, lastSlider: activeSlider ? cloneValue(activeSlider) : null
    };
  };

  const notify = () => {
    if (!listeners.size) return;
    const snap = buildSnapshot();
    for (const fn of listeners) safe(() => fn(snap));
  };
  tracker = createBehaviorTracker(() => { if (initialized) notify(); });

  const getXxfToken = (scene = 'default', context?: TokenContext): string => {
    const s = buildSnapshot(), av = s.collectors.audio.value as AudioCollectorValue | null, { behavior: b, lastSlider: sl } = s;
    const nav = s.collectors.navigator.status === 'ok' ? (s.collectors.navigator.value as NavigatorFingerprint | null) : null;
    const env = nav ? {
      br: classifyBrowser(nav.userAgent),
      os: classifyOs(nav.uaPlatform || nav.userAgent || nav.platform),
      mob: nav.uaMobile ?? /Mobile|Android|iPhone|iPad/i.test(nav.userAgent),
      lang: (nav.language || '').split('-')[0].toLowerCase()
    } : undefined;
    return encodeToken('XXF', {
      v: 1, app: appKey, sc: scene, ts: Date.now(), nc: bytesToHex(randomBytes(16)),
      ...(keyId ? { kid: keyId } : {}),
      ...(context?.challenge ? { ch: context.challenge } : {}),
      ...(context?.bind ? { bd: context.bind } : {}),
      ...(env ? { env } : {}),
      uid: s.uid, au: av?.state ?? s.collectors.audio.status, am: s.automationMask,
      bs: s.verdict.botScore, vl: s.verdict.label,
      br: compactTokenReasons ? s.verdict.codes : s.verdict.reasons,
      ...(compactTokenReasons ? {} : { bc: s.verdict.codes }),
      fp: Object.fromEntries(ALL_COLLECTOR_IDS.map((id) => [id, s.collectors[id].hash])),
      st: Object.fromEntries(ALL_COLLECTOR_IDS.map((id) => [id, s.collectors[id].status])),
      bh: {
        dw: b.dwellMs, mv: b.pointerMoves, ck: b.clicks, kp: b.keyPresses, tr: b.trustedRatio,
        pe: b.pointerEntropy, tp: b.teleportCount, na: b.clickWithoutApproachCount,
        cc: b.centerClickRatio, zm: b.zeroMovementRatio, sh: b.shortHoldClickCount,
        kh: b.keyHoldAvgMs, kc: b.keyIntervalCv, si: b.syntheticInputCount,
        hd: b.avgHoverDwellMs, ps: b.programmaticScrollCount
      },
      sl: sl ? { ok: sl.completed, ms: sl.durationMs, hs: sl.humanScore, yd: sl.yDeviationStd, ln: sl.linearity, dtCv: sl.dtCv, an: sl.anomalies } : null
    }, secretKey);
  };

  const getUidToken = (): string => {
    const s = buildSnapshot();
    const fpCount = col.STABLE_UID_COLLECTORS.filter((id) => s.collectors[id].status === 'ok').length;
    return encodeToken('UID', {
      v: 1, uid: s.uid, fpCount,
      ...(s.persistedUid ? { persistedUid: s.persistedUid } : {}),
      ...(keyId ? { kid: keyId } : {})
    }, secretKey);
  };

  const getBhToken = (scene = 'default', context?: TokenContext): string => {
    const s = buildSnapshot();
    const sl = s.lastSlider ? (({ pointCount: _pc, points: _pts, ...rest }) => rest)(s.lastSlider) : null;
    const vd = compactTokenReasons
      ? { label: s.verdict.label, botScore: s.verdict.botScore, codes: s.verdict.codes, reasons: s.verdict.codes }
      : s.verdict;
    return encodeToken('BH', {
      v: 1, ts: Date.now(), nc: bytesToHex(randomBytes(16)), sc: scene,
      ...(keyId ? { kid: keyId } : {}),
      ...(context?.challenge ? { ch: context.challenge } : {}),
      ...(context?.bind ? { bd: context.bind } : {}),
      vd, bh: s.behavior, sl
    }, secretKey);
  };

  const getCompactHeaders = (scene = 'default', context?: TokenContext): CompactRiskHeaders => ({
    'xxf-ua': getXxfToken(scene, context),
    'xxf-bh': getBhToken(scene, context),
    'xxf-uid': getUidToken(),
    ...(keyId ? { 'xxf-kid': keyId } : {})
  });

  const getRiskHeaders = (scene = 'default', context?: TokenContext): RiskHeaders => {
    const compact = getCompactHeaders(scene, context);
    return { ...compact, 'xxf-token': compact['xxf-ua'] };
  };

  const attachHeaders = (init: RequestInit = {}, scene = 'default', context?: TokenContext): RequestInit => {
    const compact = getCompactHeaders(scene, context);
    if (typeof Headers !== 'undefined') {
      const merged = new Headers(init.headers);
      merged.set('xxf-ua', compact['xxf-ua']);
      merged.set('xxf-bh', compact['xxf-bh']);
      merged.set('xxf-uid', compact['xxf-uid']);
      if (keyId) merged.set('xxf-kid', keyId);
      return { ...init, headers: merged };
    }
    const prev = init.headers && typeof init.headers === 'object' && !Array.isArray(init.headers) ? (init.headers as Record<string, string>) : {};
    return { ...init, headers: { ...prev, ...compact } };
  };

  const sdk: RiskSDK = {
    init() {
      if (initialized) return sdk;
      const curEpoch = ++epoch;
      collectors = initCollectors(); lastSlider = null; lastSliderAt = 0; persistedUid = persistUid ? readUid() : null; initialized = true;
      tracker.reset(); tracker.start();
      if (autoMountFacade) mountedFacade = installGlobalFacade(sdk, mountGlobalShortcuts, exposeSnapshotOnFacade);

      const onDone = (res: CollectorResult) => {
        if (curEpoch === epoch && initialized) {
          collectors[res.id] = res;
          syncPersistedUid();
          notify();
        }
      };
      const skip = (id: CollectorId, err: string) => Promise.resolve({ id, status: 'unsupported' as const, hash: '', value: null, durationMs: 0, error: err }).then(onDone);
      const specs: Array<[CollectorId, () => Promise<CollectorExecutionOutput<unknown>> | CollectorExecutionOutput<unknown>]> = [
        ['navigator', col.collectNavigator], ['screen', col.collectScreen], ['canvas', () => col.collectCanvas(retainDebugArtifacts)], ['webgl', col.collectWebGL],
        ['fonts', col.collectFonts], ['plugins', col.collectPlugins], ['mediaCodecs', col.collectMediaCodecs],
        ['automation', () => col.collectAutomation(enableCdpProbe, enableIframeProbe)], ['webrtc', () => col.collectWebRTC(options.webrtc?.iceServers, options.webrtc?.timeoutMs)], ['mediaDevices', col.collectMediaDevices]
      ];
      const blockingTasks: Array<Promise<unknown>> = [];
      const trackTask = (id: CollectorId, p: Promise<unknown>) => {
        void p.catch(() => {});
        if (!nonBlocking.has(id)) blockingTasks.push(p);
      };
      for (const [id, fn] of specs) {
        trackTask(
          id,
          !consent ? skip(id, 'Consent required') : disabled.has(id) ? skip(id, 'Disabled by configuration') : runCollector(id, fn, asyncTimeoutMs).then(onDone)
        );
      }
      if (!consent) { audioCtrl = null; trackTask('audio', skip('audio', 'Consent required')); }
      else if (disabled.has('audio')) { audioCtrl = null; trackTask('audio', skip('audio', 'Disabled by configuration')); }
      else { audioCtrl = col.createRealtimeAudioCollector(audioOpts, onDone); trackTask('audio', audioCtrl.start().then(() => undefined)); }
      readyPromise = Promise.all(blockingTasks).then(buildSnapshot);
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
    getXxfToken, getUidToken, getRiskHeaders, getCompactHeaders, attachHeaders,
    createSliderSession: (target) => {
      const sessionEpoch = epoch;
      let down: { x: number; y: number; tWall: number } | null = null, downTouch = false;
      return buildSliderSession(target, (r) => {
        r.approachRing = !down || downTouch ? null : tracker.snapshotApproachRing(down.x, down.y, down.tWall);
        if (initialized && sessionEpoch === epoch) { lastSlider = r; lastSliderAt = Date.now(); notify(); }
      }, (x, y) => {
        down = { x, y, tWall: Date.now() };
        downTouch = tracker.isRecentTouch();
        return downTouch || tracker.hasRecentApproach(x, y);
      });
    },
    getLastSliderReport: () => {
      const s = getActiveSlider();
      return s ? cloneValue(s) : null;
    },
    resetBehavior() {
      tracker.reset();
      lastSlider = null; lastSliderAt = 0;
      if (initialized) notify();
    },
    clearSliderReport() {
      lastSlider = null; lastSliderAt = 0;
      if (initialized) notify();
    },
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
