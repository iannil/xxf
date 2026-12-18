export const SDK_VERSION = '1.0.0-xxf';
export const ALL_COLLECTOR_IDS = [
  'navigator', 'screen', 'canvas', 'webgl', 'fonts',
  'plugins', 'mediaCodecs', 'webrtc', 'mediaDevices', 'automation', 'audio'
] as const;

export type CollectorId = (typeof ALL_COLLECTOR_IDS)[number];
export type CollectorStatus = 'pending' | 'ok' | 'waiting-gesture' | 'unsupported' | 'timeout' | 'error';
export type RiskVerdictLabel = 'HUMAN' | 'SUSPICIOUS' | 'BOT_OR_AI';
export type TokenKind = 'XXF' | 'UID' | 'BH';

export interface CollectorResult<T = unknown> {
  id: CollectorId; status: CollectorStatus; hash: string; value: T | null; durationMs: number; error?: string;
}
export interface AudioCollectorOptions {
  frequency?: number; bufferSize?: 256 | 512 | 1024 | 2048 | 4096 | 8192 | 16384;
  fftSize?: number; autoResumeOnGesture?: boolean; keepStreamAlive?: boolean;
}
export interface AudioCollectorValue {
  state: AudioContextState | 'unsupported';
  sampleRate: number | null; baseLatency: number | null; outputLatency: number | null; maxChannelCount: number | null;
  frequency: number; bufferSize: number; fftSize: number; sampleSum: number | null; rms: number | null;
  sliceHash: string; analyserHash: string; waveformPreview: number[]; framesCaptured: number; streamKeptAlive: boolean;
}
export interface BehaviorSummary {
  dwellMs: number; pointerMoves: number; rawPointerMoves: number; clicks: number;
  keyPresses: number; scrolls: number; visibilityChanges: number; totalEvents: number;
  trustedRatio: number; pointerEntropy: number; keyIntervalStdMs: number;
  teleportCount: number; clickWithoutApproachCount: number;
  centerClickCount: number; centerClickRatio: number; zeroMovementRatio: number;
}
export interface SliderPoint { x: number; y: number; t: number; mx?: number; my?: number; }
export interface SliderReport {
  pointCount: number; durationMs: number; distanceX: number; targetDistance: number; completed: boolean;
  avgSpeedPxPerMs: number; maxSpeedPxPerMs: number; accelerationJitter: number; yDeviationStd: number;
  linearity: number; overshootPx: number; dtCv: number; zeroMovementRatio: number;
  approachedBeforeDrag: boolean; anomalies: string[]; humanScore: number;
  compactTrail: Array<[number, number, number]>; points: SliderPoint[];
}
export interface SliderSession {
  start(x: number, y: number, t?: number, pointerType?: string): void;
  move(x: number, y: number, t?: number, mx?: number, my?: number): void;
  end(x: number, y: number, t?: number): SliderReport;
  getPoints(): SliderPoint[];
}
export interface RiskVerdict { label: RiskVerdictLabel; botScore: number; reasons: string[]; }
export interface RiskSnapshot {
  version: string; appKey: string; initialized: boolean; updatedAt: number;
  uid: string; persistedUid: string | null; compositeHash: string; automationMask: number;
  verdict: RiskVerdict; collectors: Record<CollectorId, CollectorResult>;
  behavior: BehaviorSummary; lastSlider: SliderReport | null;
}
export interface RiskHeaders { 'xxf-ua': string; 'xxf-bh': string; 'xxf-uid': string; 'xxf-token': string; }
export interface RiskSDKOptions {
  appKey?: string; secretKey?: string; profile?: 'lab' | 'production'; allowDefaultSecret?: boolean;
  consent?: boolean; disabledCollectors?: CollectorId[]; enableCdpConsoleProbe?: boolean;
  autoMountFacade?: boolean; mountGlobalShortcuts?: boolean; persistUid?: boolean;
  asyncTimeoutMs?: number; audio?: AudioCollectorOptions; webrtc?: { iceServers?: RTCIceServer[] };
}
export interface RiskSDK {
  init(): RiskSDK;
  ready(timeoutMs?: number): Promise<RiskSnapshot>;
  getSnapshot(): RiskSnapshot;
  subscribe(listener: (snapshot: RiskSnapshot) => void): () => void;
  getXxfToken(scene?: string): string;
  getUidToken(): string;
  getRiskHeaders(scene?: string): RiskHeaders;
  createSliderSession(targetDistance: number): SliderSession;
  getLastSliderReport(): SliderReport | null;
  resumeAudio(): Promise<AudioContextState | 'unsupported'>;
  releaseAudio(): Promise<void>;
  destroy(): Promise<void>;
}
export interface XxfModuleFacade {
  version: string; getXxfToken(scene?: string): string; getUidToken(): string;
  getRiskParams(scene?: string): RiskHeaders; getSnapshot(): RiskSnapshot;
  resumeAudio(): Promise<AudioContextState | 'unsupported'>; releaseAudio(): Promise<void>; destroy(): Promise<void>;
}
export interface DecodeTokenOptions {
  maxAgeMs?: number; nowMs?: number; clockSkewMs?: number;
  seenNonces?: Set<string>; consumeNonce?: (nonce: string, maxAgeMs?: number) => boolean;
}
export interface DecodeTokenAsyncOptions extends Omit<DecodeTokenOptions, 'consumeNonce'> {
  consumeNonce?: (nonce: string, maxAgeMs?: number) => boolean | Promise<boolean>;
}
export interface DecodedToken<T = Record<string, unknown>> {
  valid: boolean; kind?: TokenKind; version?: number; prefix?: string;
  saltHex?: string; macHex?: string; crc32Hex?: string; payload?: T; error?: string;
}
