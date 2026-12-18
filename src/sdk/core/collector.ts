import { hash64 } from '../crypto/hash';
import type { CollectorId, CollectorResult, CollectorStatus } from '../types';
import { errMsg, nowMs, round } from './utils';

export interface CollectorExecutionOutput<T> {
  status: CollectorStatus;
  value: T | null;
  hashInput?: string;
  error?: string;
}

export function stableStringify(value: unknown, seen: WeakSet<object> = new WeakSet()): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (seen.has(value)) return '"[Circular]"';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (value instanceof RegExp) return JSON.stringify(value.toString());
  seen.add(value);
  try {
    if (Array.isArray(value)) return '[' + value.map((v) => (v === undefined ? 'null' : stableStringify(v, seen))).join(',') + ']';
    if (value instanceof Set) return '{"$set":' + stableStringify(Array.from(value), seen) + '}';
    if (value instanceof Map) return '{"$map":' + stableStringify(Array.from(value.entries()), seen) + '}';
    const obj = value as Record<string, unknown>;
    const entries = Object.keys(obj).sort().filter((k) => obj[k] !== undefined && typeof obj[k] !== 'function');
    return '{' + entries.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k], seen)}`).join(',') + '}';
  } finally {
    seen.delete(value);
  }
}

export async function runCollector<T>(
  id: CollectorId,
  fn: () => Promise<CollectorExecutionOutput<T>> | CollectorExecutionOutput<T>,
  timeoutMs = 1500
): Promise<CollectorResult<T>> {
  const started = nowMs();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const execP = Promise.resolve().then(() => fn());
    void execP.catch(() => {});
    const timeoutP = new Promise<CollectorExecutionOutput<T>>((resolve) => {
      timer = setTimeout(() => resolve({ status: 'timeout', value: null, error: `Collector "${id}" timeout after ${timeoutMs}ms` }), timeoutMs);
    });
    const out = await Promise.race([execP, timeoutP]);
    const hash = out.status === 'ok' && out.value !== null ? hash64(out.hashInput ?? stableStringify(out.value)) : '';
    return { id, status: out.status, hash, value: out.value, durationMs: Math.max(0, round(nowMs() - started, 2)), ...(out.error ? { error: out.error } : {}) };
  } catch (err) {
    return { id, status: 'error', hash: '', value: null, durationMs: Math.max(0, round(nowMs() - started, 2)), error: errMsg(err) };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
