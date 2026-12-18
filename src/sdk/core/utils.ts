export const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
export const round = (n: number, digits = 2): number => Number(n.toFixed(digits));
export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const toHex8 = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
export const bytesToHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function randomBytes(len: number): Uint8Array {
  const out = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(out);
  else for (let i = 0; i < len; i++) out[i] = Math.floor(Math.random() * 256) & 0xff;
  return out;
}

export function writeU32BE(buf: Uint8Array, off: number, val: number): void {
  for (let i = 0; i < 4; i++) buf[off + i] = (val >>> (24 - i * 8)) & 0xff;
}

export const readU32BE = (b: Uint8Array, o: number): number =>
  (((b[o] << 24) >>> 0) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

export function stddev(nums: number[]): number {
  if (nums.length < 2) return 0;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  return Math.sqrt(nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / nums.length);
}

export function cloneValue<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(cloneValue) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v as Record<string, unknown>)) out[k] = cloneValue((v as Record<string, unknown>)[k]);
  return out as T;
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function safe<T>(fn: () => T): T | undefined;
export function safe<T>(fn: () => T, fallback: T): T;
export function safe<T>(fn: () => T, fallback?: T): T | undefined {
  try { return fn(); } catch { return fallback; }
}
