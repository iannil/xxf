// Zero-dependency seeded Property-Based Testing (PBT) engine with shrinking.

export interface Rng {
  next(): number; // [0, 1)
  uint32(): number;
  int(min: number, max: number): number;
  float(min: number, max: number): number;
  bool(pTrue?: number): boolean;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: readonly T[]): T[];
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0 || 0x9e3779b9;
  const uint32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  const next = () => uint32() / 4294967296;
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const float = (min: number, max: number) => min + next() * (max - min);
  const bool = (pTrue = 0.5) => next() < pTrue;
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)];
  const shuffle = <T>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return { next, uint32, int, float, bool, pick, shuffle };
}

export interface Arb<T> {
  generate(rng: Rng, size: number): T;
  shrink?(value: T): Iterable<T>;
}

export const arb = {
  int(min: number, max: number): Arb<number> {
    return {
      generate: (rng) => rng.int(min, max),
      *shrink(v) {
        if (v === 0 || (min > 0 && v === min) || (max < 0 && v === max)) return;
        const target = min <= 0 && max >= 0 ? 0 : min > 0 ? min : max;
        yield target;
        let cur = v;
        while (Math.abs(cur - target) > 1) {
          cur = target + Math.trunc((cur - target) / 2);
          yield cur;
        }
      }
    };
  },

  float(min: number, max: number): Arb<number> {
    return {
      generate: (rng) => rng.float(min, max),
      *shrink(v) {
        const clamped = Math.max(min, Math.min(max, Math.round(v)));
        if (clamped !== v) yield clamped;
        const target = min <= 0 && max >= 0 ? 0 : min;
        if (target !== v) yield target;
      }
    };
  },

  bool(pTrue = 0.5): Arb<boolean> {
    return {
      generate: (rng) => rng.bool(pTrue),
      *shrink(v) {
        if (v) yield false;
      }
    };
  },

  oneOf<T>(values: readonly T[]): Arb<T> {
    return {
      generate: (rng) => rng.pick(values),
      *shrink(v) {
        const idx = values.indexOf(v);
        if (idx > 0) yield values[0];
      }
    };
  },

  string(minLen = 0, maxLen = 32, alphabet?: string): Arb<string> {
    const chars =
      alphabet ??
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_ !@#$%^&*()[]{}<>/"\'中文测试🔊\n\t';
    return {
      generate(rng) {
        const len = rng.int(minLen, maxLen);
        let out = '';
        for (let i = 0; i < len; i++) out += chars[rng.int(0, chars.length - 1)];
        return out;
      },
      *shrink(s) {
        if (s.length <= minLen) return;
        if (minLen === 0) yield '';
        const half = Math.max(minLen, Math.floor(s.length / 2));
        if (half < s.length) yield s.slice(0, half);
        if (s.length - 1 >= minLen) yield s.slice(0, -1);
      }
    };
  },

  bytes(minLen = 0, maxLen = 64): Arb<Uint8Array> {
    return {
      generate(rng) {
        const len = rng.int(minLen, maxLen);
        const out = new Uint8Array(len);
        for (let i = 0; i < len; i++) out[i] = rng.int(0, 255);
        return out;
      },
      *shrink(b) {
        if (b.length <= minLen) return;
        const half = Math.max(minLen, Math.floor(b.length / 2));
        if (half < b.length) yield b.slice(0, half);
        if (b.length - 1 >= minLen) yield b.slice(0, -1);
      }
    };
  },

  array<T>(itemArb: Arb<T>, minLen = 0, maxLen = 20): Arb<T[]> {
    return {
      generate(rng, size) {
        const len = rng.int(minLen, maxLen);
        return Array.from({ length: len }, () => itemArb.generate(rng, size));
      },
      *shrink(arr) {
        if (arr.length > minLen) {
          const half = Math.max(minLen, Math.floor(arr.length / 2));
          if (half < arr.length) yield arr.slice(0, half);
          yield arr.slice(0, -1);
          if (arr.length > 1 && arr.length - 1 >= minLen) yield arr.slice(1);
        }
        if (itemArb.shrink) {
          for (let i = 0; i < arr.length; i++) {
            for (const smaller of itemArb.shrink(arr[i])) {
              const copy = [...arr];
              copy[i] = smaller;
              yield copy;
              break;
            }
          }
        }
      }
    };
  },

  permutation<T>(items: readonly T[]): Arb<T[]> {
    return {
      generate: (rng) => rng.shuffle(items)
    };
  },

  subset<T>(items: readonly T[]): Arb<T[]> {
    return {
      generate: (rng) => items.filter(() => rng.bool(0.5)),
      *shrink(sub) {
        if (sub.length > 0) yield [];
        if (sub.length > 1) yield sub.slice(0, -1);
      }
    };
  },

  record<T extends Record<string, Arb<unknown>>>(
    shape: T
  ): Arb<{ [K in keyof T]: T[K] extends Arb<infer V> ? V : never }> {
    type Out = { [K in keyof T]: T[K] extends Arb<infer V> ? V : never };
    const keys = Object.keys(shape) as Array<keyof T>;
    return {
      generate(rng, size) {
        const out = {} as Out;
        for (const k of keys) {
          out[k] = shape[k].generate(rng, size) as Out[keyof T];
        }
        return out;
      },
      *shrink(obj) {
        for (const k of keys) {
          const s = shape[k].shrink;
          if (!s) continue;
          for (const smaller of s(obj[k])) {
            yield { ...obj, [k]: smaller };
            break;
          }
        }
      }
    };
  },

  map<A, B>(base: Arb<A>, fn: (a: A) => B): Arb<B> {
    return {
      generate: (rng, size) => fn(base.generate(rng, size))
    };
  }
};

export interface PropertyOptions {
  runs?: number;
  seed?: number;
  maxShrinkSteps?: number;
}

const DEFAULT_SEED = Number(process.env.PBT_SEED ?? 0x20261218) >>> 0;

function formatVal(v: unknown): string {
  try {
    return JSON.stringify(v, (_k, val) => (val instanceof Uint8Array ? `Uint8Array[${Array.from(val).slice(0, 16).join(',')}${val.length > 16 ? ',...' : ''}]` : val));
  } catch {
    return String(v);
  }
}

export function forAll<T>(
  generator: Arb<T>,
  predicate: (value: T, trialIndex: number) => void | boolean,
  options: PropertyOptions = {}
): void {
  const runs = options.runs ?? 100;
  const seed = (options.seed ?? DEFAULT_SEED) >>> 0;
  const maxShrinkSteps = options.maxShrinkSteps ?? 40;
  const rng = createRng(seed);

  for (let i = 0; i < runs; i++) {
    const sample = generator.generate(rng, i);
    let err: unknown = null;
    try {
      const res = predicate(sample, i);
      if (res === false) err = new Error('Property returned false');
    } catch (e) {
      err = e;
    }

    if (err !== null) {
      let minimal = sample;
      let minimalErr: unknown = err;
      if (generator.shrink) {
        for (let step = 0; step < maxShrinkSteps; step++) {
          let shrunk = false;
          for (const candidate of generator.shrink(minimal)) {
            try {
              const res = predicate(candidate, i);
              if (res === false) {
                minimal = candidate;
                minimalErr = new Error('Property returned false');
                shrunk = true;
                break;
              }
            } catch (e) {
              minimal = candidate;
              minimalErr = e;
              shrunk = true;
              break;
            }
          }
          if (!shrunk) break;
        }
      }
      const msg = minimalErr instanceof Error ? minimalErr.message : String(minimalErr);
      throw new Error(
        `Property failed after ${i + 1} run(s) (seed=0x${seed.toString(16)}).\nCounterexample: ${formatVal(minimal)}\nCause: ${msg}`
      );
    }
  }
}

export async function forAllAsync<T>(
  generator: Arb<T>,
  predicate: (value: T, trialIndex: number) => Promise<void | boolean>,
  options: PropertyOptions = {}
): Promise<void> {
  const runs = options.runs ?? 30;
  const seed = (options.seed ?? DEFAULT_SEED) >>> 0;
  const maxShrinkSteps = options.maxShrinkSteps ?? 20;
  const rng = createRng(seed);

  for (let i = 0; i < runs; i++) {
    const sample = generator.generate(rng, i);
    let err: unknown = null;
    try {
      const res = await predicate(sample, i);
      if (res === false) err = new Error('Async property returned false');
    } catch (e) {
      err = e;
    }

    if (err !== null) {
      let minimal = sample;
      let minimalErr: unknown = err;
      if (generator.shrink) {
        for (let step = 0; step < maxShrinkSteps; step++) {
          let shrunk = false;
          for (const candidate of generator.shrink(minimal)) {
            try {
              const res = await predicate(candidate, i);
              if (res === false) {
                minimal = candidate;
                minimalErr = new Error('Async property returned false');
                shrunk = true;
                break;
              }
            } catch (e) {
              minimal = candidate;
              minimalErr = e;
              shrunk = true;
              break;
            }
          }
          if (!shrunk) break;
        }
      }
      const msg = minimalErr instanceof Error ? minimalErr.message : String(minimalErr);
      throw new Error(
        `Async property failed after ${i + 1} run(s) (seed=0x${seed.toString(16)}).\nCounterexample: ${formatVal(minimal)}\nCause: ${msg}`
      );
    }
  }
}
