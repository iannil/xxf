// Keep in sync with package.json "version" — enforced by tests/build-equivalence.test.ts (version parity guard).
export const SDK_VERSION = '1.11.0';
export const ALL_COLLECTOR_IDS = [
  'navigator', 'screen', 'canvas', 'webgl', 'fonts',
  'plugins', 'mediaCodecs', 'webrtc', 'mediaDevices', 'automation', 'audio'
] as const;

export type CollectorId = (typeof ALL_COLLECTOR_IDS)[number];
export type CollectorStatus = 'pending' | 'ok' | 'waiting-gesture' | 'unsupported' | 'timeout' | 'error';
export type RiskVerdictLabel = 'HUMAN' | 'SUSPICIOUS' | 'BOT_OR_AI';
export type TokenKind = 'XXF' | 'UID' | 'BH';
export type SecretKeyInput = string | readonly string[] | Record<string, string>;

export type RiskReasonCode =
  | 'auto.webdriver'
  | 'auto.headless_ua'
  | 'auto.globals'
  | 'auto.cdp_runtime'
  | 'auto.zero_outer'
  | 'auto.tostring_tamper'
  | 'auto.coarse_clock'
  | 'auto.webdriver_own_prop'
  | 'auto.chrome_missing'
  | 'auto.empty_languages'
  | 'auto.iframe_mismatch'
  | 'auto.proto_hook'
  | 'auto.engine_ua_mismatch'
  | 'xcol.software_webgl'
  | 'xcol.os_font_mismatch'
  | 'xcol.mobile_touch_mismatch'
  | 'xcol.screen_bounds'
  | 'xcol.fp_noise_poisoned'
  | 'xcol.gpu_os_mismatch'
  | 'xcol.ua_ch_mismatch'
  | 'xcol.headless_peripherals'
  | 'xcol.http_ua_mismatch'
  | 'xcol.uid_drifted'
  | 'xcol.core_collector_missing'
  | 'bh.untrusted_events'
  | 'bh.cursor_teleport'
  | 'bh.no_approach_multi'
  | 'bh.no_approach_once'
  | 'bh.center_clicks'
  | 'bh.zero_movement'
  | 'bh.low_pointer_entropy'
  | 'bh.short_click_hold'
  | 'bh.uniform_key_cadence'
  | 'bh.zero_key_hold'
  | 'bh.synthetic_input'
  | 'bh.zero_hover_dwell'
  | 'bh.programmatic_scroll'
  | 'bh.ring_stuffing'
  | 'sl.uniform_dt'
  | 'sl.zero_movement'
  | 'sl.no_approach'
  | 'sl.synthetic_trail';

export interface RiskPolicy {
  suspiciousThreshold?: number;
  botThreshold?: number;
  weights?: Partial<Record<RiskReasonCode, number>>;
  disabledCodes?: readonly RiskReasonCode[];
}

export interface TokenContext {
  challenge?: string;
  bind?: string;
}

export interface CollectorResult<T = unknown> {
  id: CollectorId; status: CollectorStatus; hash: string; value: T | null; durationMs: number; error?: string;
}
export interface AudioCollectorOptions {
  frequency?: number; bufferSize?: 256 | 512 | 1024 | 2048 | 4096 | 8192 | 16384;
  fftSize?: number; autoResumeOnGesture?: boolean; keepStreamAlive?: boolean; includeWaveformPreview?: boolean;
}
export interface AudioCollectorValue {
  state: AudioContextState | 'unsupported';
  sampleRate: number | null; baseLatency: number | null; outputLatency: number | null; maxChannelCount: number | null;
  frequency: number; bufferSize: number; fftSize: number; sampleSum: number | null; rms: number | null;
  sliceHash: string; analyserHash: string; waveformPreview: number[]; framesCaptured: number; streamKeptAlive: boolean;
  compressorUsed?: boolean; noisePoisoned?: boolean;
}
export interface BehaviorSummary {
  dwellMs: number; pointerMoves: number; rawPointerMoves: number; clicks: number;
  keyPresses: number; scrolls: number; visibilityChanges: number; totalEvents: number;
  trustedRatio: number; pointerEntropy: number; keyIntervalStdMs: number;
  teleportCount: number; clickWithoutApproachCount: number;
  centerClickCount: number; centerClickRatio: number; zeroMovementRatio: number;
  avgClickHoldMs: number; shortHoldClickCount: number; avgHoverDwellMs: number;
  hoverDwellSamples: number; wheelEvents: number; programmaticScrollCount: number; coalescedMoveCount: number;
  keyHoldAvgMs: number; keyHoldSamples: number; keyIntervalSamples: number; keyIntervalCv: number;
  pasteOrAutofillCount: number; syntheticInputCount: number;
  ringStuffingCount: number;
}
export interface SliderPoint { x: number; y: number; t: number; mx?: number; my?: number; }
export interface SliderReport {
  pointCount: number; durationMs: number; distanceX: number; targetDistance: number; completed: boolean;
  avgSpeedPxPerMs: number; maxSpeedPxPerMs: number; accelerationJitter: number; yDeviationStd: number;
  linearity: number; overshootPx: number; dtCv: number; zeroMovementRatio: number;
  xSpeedCv: number; ySignFlipRatio: number;
  approachedBeforeDrag: boolean; anomalies: string[]; humanScore: number;
  /** Evidence for approachedBeforeDrag: [dx, dy, dtBeforeDown] relative to the pointerdown point; null/absent = touch or legacy (claim fallback). */
  approachRing?: Array<[number, number, number]> | null;
  /** Per-point hardware-movement flags, row-aligned with compactTrail via pickIndices: 1 = movementX/Y known zero, 0 = known non-zero, -1 = unknown. */
  zeroMvFlags?: number[];
  /** True when the trail was captured from a touch/pen pointer. Uniform-dt is mouse-only: touch dt is compositor-cadence-driven. */
  isTouch?: boolean;
  compactTrail: Array<[number, number, number]>; points: SliderPoint[];
}
export interface SliderSession {
  start(x: number, y: number, t?: number, pointerType?: string): void;
  move(x: number, y: number, t?: number, mx?: number, my?: number): void;
  end(x: number, y: number, t?: number): SliderReport;
  getPoints(): SliderPoint[];
}
export interface RiskVerdict { label: RiskVerdictLabel; botScore: number; codes: RiskReasonCode[]; reasons: string[]; }
export interface RiskSnapshot {
  version: string; appKey: string; initialized: boolean; updatedAt: number;
  uid: string; persistedUid: string | null; compositeHash: string; automationMask: number;
  verdict: RiskVerdict; collectors: Record<CollectorId, CollectorResult>;
  behavior: BehaviorSummary; lastSlider: SliderReport | null;
}
export interface CompactRiskHeaders { 'xxf-ua': string; 'xxf-bh': string; 'xxf-uid': string; 'xxf-kid'?: string; }
export interface RiskHeaders extends CompactRiskHeaders { 'xxf-token': string; }
export type RiskHeaderInput =
  | Headers
  | CompactRiskHeaders
  | RiskHeaders
  | Record<string, string | readonly string[] | undefined>;
export interface ClientEnvClaim { br: string; os: string; mob: boolean; lang: string; }
export interface HttpConsistencyReport { checked: boolean; mismatch: boolean; details: string[]; }
export interface FingerprintComparison {
  similarity: number; comparableCount: number;
  matched: CollectorId[]; changed: CollectorId[]; missing: CollectorId[];
  sameDeviceLikelihood: 'high' | 'medium' | 'low';
}

export interface RiskSDKOptions {
  appKey?: string; secretKey?: string; keyId?: string; profile?: 'lab' | 'production'; allowDefaultSecret?: boolean;
  consent?: boolean; disabledCollectors?: CollectorId[]; nonBlockingCollectors?: CollectorId[];
  enableCdpConsoleProbe?: boolean; enableIframeProbe?: boolean; retainDebugArtifacts?: boolean;
  exposeSnapshotOnFacade?: boolean;
  policy?: RiskPolicy; compactTokenReasons?: boolean; sliderFreshnessMs?: number;
  autoMountFacade?: boolean; mountGlobalShortcuts?: boolean; persistUid?: boolean;
  asyncTimeoutMs?: number; audio?: AudioCollectorOptions; webrtc?: { iceServers?: RTCIceServer[]; timeoutMs?: number };
}
export interface RiskSDK {
  init(): RiskSDK;
  ready(timeoutMs?: number): Promise<RiskSnapshot>;
  getSnapshot(): RiskSnapshot;
  subscribe(listener: (snapshot: RiskSnapshot) => void): () => void;
  getXxfToken(scene?: string, context?: TokenContext): string;
  getUidToken(): string;
  getRiskHeaders(scene?: string, context?: TokenContext): RiskHeaders;
  getCompactHeaders(scene?: string, context?: TokenContext): CompactRiskHeaders;
  attachHeaders(init?: RequestInit, scene?: string, context?: TokenContext): RequestInit;
  createSliderSession(targetDistance: number): SliderSession;
  getLastSliderReport(): SliderReport | null;
  resetBehavior(): void;
  clearSliderReport(): void;
  resumeAudio(): Promise<AudioContextState | 'unsupported'>;
  releaseAudio(): Promise<void>;
  destroy(): Promise<void>;
}
export interface XxfModuleFacade {
  version: string; getXxfToken(scene?: string, context?: TokenContext): string; getUidToken(): string;
  getRiskParams(scene?: string, context?: TokenContext): RiskHeaders;
  getCompactHeaders(scene?: string, context?: TokenContext): CompactRiskHeaders;
  getSnapshot?: () => RiskSnapshot; resetBehavior(): void; clearSliderReport(): void;
  resumeAudio(): Promise<AudioContextState | 'unsupported'>; releaseAudio(): Promise<void>; destroy(): Promise<void>;
}
export interface DecodeTokenOptions {
  maxAgeMs?: number; nowMs?: number; clockSkewMs?: number; maxTokenBytes?: number;
  expectedKind?: TokenKind | readonly TokenKind[];
  expectedScene?: string | readonly string[];
  expectedAppKey?: string;
  expectedChallenge?: string;
  expectedBind?: string;
  seenNonces?: Set<string>; consumeNonce?: (nonce: string, maxAgeMs?: number) => boolean;
}
export interface DecodeTokenAsyncOptions extends Omit<DecodeTokenOptions, 'consumeNonce'> {
  consumeNonce?: (nonce: string, maxAgeMs?: number) => boolean | Promise<boolean>;
}
export interface DecodedToken<T = Record<string, unknown>> {
  valid: boolean; kind?: TokenKind; version?: number; prefix?: string; keyId?: string;
  saltHex?: string; macHex?: string; crc32Hex?: string; payload?: T; error?: string;
}
export interface SessionKeyParts { appKey: string; windowStart: number; nc: string; }
export interface IssuedSessionKey { sessionKey: string; kid: string; windowStart: number; expiresAt: number; }
export interface XxfTokenPayload {
  v: number; app: string; sc: string; ts: number; nc: string; uid: string;
  au: string; am: number; bs: number; vl: RiskVerdictLabel;
  br: string[]; bc?: RiskReasonCode[]; kid?: string; ch?: string; bd?: string; env?: ClientEnvClaim;
  fp: Record<string, string>; st: Record<string, CollectorStatus>;
  bh: Record<string, number>; sl: Record<string, unknown> | null;
}
export interface BhTokenPayload {
  v: number; ts: number; nc: string; sc: string; kid?: string; ch?: string; bd?: string;
  vd: RiskVerdict; bh: BehaviorSummary;
  sl: Omit<SliderReport, 'pointCount' | 'points'> | null;
}
export interface UidTokenPayload {
  v: number; uid: string; fpCount: number; persistedUid?: string; kid?: string;
}
export interface VerifyRiskHeadersOptions extends Omit<DecodeTokenAsyncOptions, 'expectedKind'> {
  requireUid?: boolean;
  requireBehavior?: boolean;
  maxHeaderDriftMs?: number;
  verifySliderTrail?: boolean;
  verifyHttpHeaders?: boolean;
  requiredCollectors?: readonly CollectorId[];
  policy?: RiskPolicy;
  deriveSession?: { serverSecret: string; windowMs?: number; skewMs?: number };
}
export interface VerifiedRiskHeaders {
  valid: boolean;
  error?: string;
  uid?: string;
  persistedUid?: string | null;
  uidDrifted?: boolean;
  scene?: string;
  appKey?: string;
  keyId?: string;
  verdict?: RiskVerdict;
  httpConsistency?: HttpConsistencyReport;
  serverSliderReport?: SliderReport | null;
  tokens: {
    ua?: DecodedToken<XxfTokenPayload>;
    bh?: DecodedToken<BhTokenPayload>;
    uid?: DecodedToken<UidTokenPayload>;
  };
}
