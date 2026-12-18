const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function murmur3_32(input: string, seed = 0x9747b28c): number {
  let h = seed >>> 0;
  const len = input.length;
  let i = 0;

  while (i + 2 <= len) {
    let k = (input.charCodeAt(i) & 0xffff) | ((input.charCodeAt(i + 1) & 0xffff) << 16);
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
    i += 2;
  }

  if (i < len) {
    let k = input.charCodeAt(i) & 0xffff;
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
  }

  h ^= len;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function toHex8(n: number): string {
  return (n >>> 0).toString(16).padStart(8, '0');
}

export function hash64(input: string): string {
  const h1 = fnv1a32(input, 0x811c9dc5);
  const h2 = murmur3_32(input, 0x9747b28c ^ h1);
  return toHex8(h1) + toHex8(h2);
}

export function hash128(input: string): string {
  const h1 = fnv1a32(input, 0x811c9dc5);
  const h2 = murmur3_32(input, 0x9747b28c);
  const h3 = fnv1a32(input + '|#3', 0x243f6a88 ^ h2);
  const h4 = murmur3_32(input + '|#4', 0x85a308d3 ^ h1);
  return toHex8(h1) + toHex8(h2) + toHex8(h3) + toHex8(h4);
}

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
