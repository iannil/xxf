import { hash64 } from '../crypto/hash';
import type { CollectorId, CollectorResult, CollectorStatus } from '../types';

export interface CollectorExecutionOutput<T> {
  status: CollectorStatus;
  value: T | null;
  hashInput?: string;
  error?: string;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => stableStringify(v)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

export async function runCollector<T>(
  id: CollectorId,
  fn: () => Promise<CollectorExecutionOutput<T>> | CollectorExecutionOutput<T>,
  timeoutMs = 1500
): Promise<CollectorResult<T>> {
  const started = nowMs();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const execPromise = Promise.resolve().then(() => fn());
    // Attach no-op catch so a late rejection after timeout does not trigger unhandledRejection
    void execPromise.catch(() => {});
    const timeoutPromise = new Promise<CollectorExecutionOutput<T>>((resolve) => {
      timer = setTimeout(() => {
        resolve({
          status: 'timeout',
          value: null,
          error: `Collector "${id}" timeout after ${timeoutMs}ms`
        });
      }, timeoutMs);
    });

    const output = await Promise.race([execPromise, timeoutPromise]);
    const durationMs = Math.round((nowMs() - started) * 100) / 100;
    const hash =
      output.status === 'ok' && output.value !== null
        ? hash64(output.hashInput ?? stableStringify(output.value))
        : '';

    return {
      id,
      status: output.status,
      hash,
      value: output.value,
      durationMs,
      ...(output.error ? { error: output.error } : {})
    };
  } catch (err) {
    const durationMs = Math.round((nowMs() - started) * 100) / 100;
    return {
      id,
      status: 'error',
      hash: '',
      value: null,
      durationMs,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
