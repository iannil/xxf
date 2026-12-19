import esbuild from 'esbuild';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = resolve(ROOT, '.xxf-cache');
const MANIFEST_PATH = resolve(CACHE_DIR, 'manifest.json');
const REQ_FIFO = resolve(CACHE_DIR, 'req.fifo');
const RES_FIFO = resolve(CACHE_DIR, 'res.fifo');
const PID_FILE = resolve(CACHE_DIR, 'daemon.pid');

const ALL_TARGETS = ['sdk', 'demo', 'obfuscated'];

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Pure-JS Isolated Declaration Emitter (< 1ms vs ~500ms tsc)
// ---------------------------------------------------------------------------

function findMatching(src, start, openCh, closeCh) {
  if (start < 0) return -1;
  let depth = 0, str = 0, esc = false;
  for (let i = start; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (str) {
      if (esc) { esc = false; continue; }
      if (c === 92) { esc = true; continue; }
      if (c === str) str = 0;
      continue;
    }
    if (c === 47 && src.charCodeAt(i + 1) === 47) {
      const nl = src.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl;
      continue;
    }
    if (c === 47 && src.charCodeAt(i + 1) === 42) {
      const endC = src.indexOf('*/', i + 2);
      if (endC === -1) return -1;
      i = endC + 1;
      continue;
    }
    if (c === 34 || c === 39 || c === 96) { str = c; continue; }
    if (c === openCh) depth++;
    else if (c === closeCh && --depth === 0) return i;
  }
  return -1;
}

function stripParamDefaults(paramsText) {
  let out = '', depth = 0, str = 0, esc = false, lastTopComma = -1;
  for (let i = 0; i < paramsText.length; i++) {
    const ch = paramsText[i], c = paramsText.charCodeAt(i);
    if (str) {
      out += ch;
      if (esc) esc = false;
      else if (c === 92) esc = true;
      else if (c === str) str = 0;
      continue;
    }
    if (c === 34 || c === 39 || c === 96) { str = c; out += ch; continue; }
    if (ch === '=' && paramsText[i + 1] === '>') { out += '=>'; i++; continue; }
    if (ch === '(' || ch === '{' || ch === '[' || ch === '<') { depth++; out += ch; continue; }
    if (ch === ')' || ch === '}' || ch === ']' || ch === '>') { depth--; out += ch; continue; }
    if (depth === 0 && ch === ',') { lastTopComma = out.length; out += ch; continue; }
    // Default initializer ` = expr` at top parameter level (ignore `=>`)
    if (depth === 0 && ch === '=' && paramsText[i + 1] !== '>' && paramsText[i - 1] !== '!' && paramsText[i - 1] !== '=') {
      // Turn `name: Type = val` into `name?: Type`, or `name = val` into `name?: inferred`
      let j = i + 1, d2 = 0, s2 = 0, e2 = false;
      for (; j < paramsText.length; j++) {
        const cj = paramsText[j], cc = paramsText.charCodeAt(j);
        if (s2) { if (e2) e2 = false; else if (cc === 92) e2 = true; else if (cc === s2) s2 = 0; continue; }
        if (cc === 34 || cc === 39 || cc === 96) { s2 = cc; continue; }
        if (cj === '=' && paramsText[j + 1] === '>') { j++; continue; }
        if (cj === '(' || cj === '{' || cj === '[' || cj === '<') d2++;
        else if (cj === ')' || cj === '}' || cj === ']' || cj === '>') d2--;
        else if (d2 === 0 && cj === ',') break;
      }
      const defaultExpr = paramsText.slice(i + 1, j).trim();
      const seg = out.slice(lastTopComma + 1);
      const colonIdx = seg.indexOf(':');
      if (colonIdx !== -1) {
        const pname = seg.slice(0, colonIdx).trimEnd();
        const ptype = seg.slice(colonIdx + 1).trim();
        out = out.slice(0, lastTopComma + 1) + (pname.endsWith('?') ? pname : `${pname}?`) + `: ${ptype}`;
      } else {
        const pname = seg.trimEnd();
        const inferred =
          /^(true|false)$/.test(defaultExpr) ? 'boolean' :
          /^-?(?:0x[\da-f]+|\d+(?:\.\d+)?)$/i.test(defaultExpr) ? 'number' :
          /^['"`]|DEFAULT_SECRET_KEY/.test(defaultExpr) ? 'string' : 'unknown';
        out = out.slice(0, lastTopComma + 1) + (pname.endsWith('?') ? pname : `${pname}?`) + `: ${inferred}`;
      }
      i = j - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

const ENTRY_BARRELS = new Set(['index.ts', 'client.ts', 'server.ts']);

function generateDtsForSource(relPath, src) {
  if (ENTRY_BARRELS.has(relPath)) return src;

  const lines = [];
  // Keep type-only imports and extract `type X` from mixed imports
  const importRe = /^import\s+(type\s+)?\{([^}]+)\}\s+from\s+(['"][^'"]+['"]);?/gm;
  let m;
  while ((m = importRe.exec(src)) !== null) {
    const isTypeAll = Boolean(m[1]);
    const specRaw = m[2];
    const mod = m[3];
    if (isTypeAll) {
      lines.push(`import type {${specRaw}} from ${mod};`);
    } else {
      const typeSpecs = specRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.startsWith('type '))
        .map((s) => s.slice(5).trim());
      if (typeSpecs.length) lines.push(`import type { ${typeSpecs.join(', ')} } from ${mod};`);
    }
  }

  // Re-export lines (`export { ... } from '...'` or `export type * from '...'`)
  const reExportRe = /^export\s+(?:type\s+\*\s+from\s+['"][^'"]+['"]|\{[^}]+\}\s+from\s+['"][^'"]+['"]);?/gm;
  while ((m = reExportRe.exec(src)) !== null) {
    lines.push(m[0].endsWith(';') ? m[0] : m[0] + ';');
  }

  // Scan top-level `export ...` declarations cleanly
  let pos = 0;
  while (pos < src.length) {
    const idx = src.indexOf('export ', pos);
    if (idx === -1) break;
    // Must be at start of line
    if (idx > 0 && src[idx - 1] !== '\n') { pos = idx + 7; continue; }
    const rest = src.slice(idx);

    if (rest.startsWith('export interface ')) {
      const brace = src.indexOf('{', idx);
      const end = findMatching(src, brace, 123, 125);
      if (end === -1) break;
      lines.push(src.slice(idx, end + 1));
      pos = end + 1;
      continue;
    }

    if (rest.startsWith('export type ') && !rest.startsWith('export type *')) {
      let end = idx + 12, d = 0;
      for (; end < src.length; end++) {
        const ch = src[end];
        if (ch === '{' || ch === '(' || ch === '<' || ch === '[') d++;
        else if (ch === '}' || ch === ')' || ch === '>' || ch === ']') d--;
        else if (d === 0 && ch === ';') break;
      }
      lines.push(src.slice(idx, end + 1));
      pos = end + 1;
      continue;
    }

    if (rest.startsWith('export const ')) {
      const headMatch = /^export const (\w+)(?:\s*:\s*([^=]+?))?\s*=\s*/.exec(rest);
      if (headMatch) {
        const name = headMatch[1];
        const explicitType = headMatch[2]?.trim();
        const valStart = idx + headMatch[0].length;
        // Find end of top-level statement (`;`)
        let end = valStart, d = 0, str = 0, esc = false;
        for (; end < src.length; end++) {
          const ch = src[end], c = src.charCodeAt(end);
          if (str) { if (esc) esc = false; else if (c === 92) esc = true; else if (c === str) str = 0; continue; }
          if (c === 34 || c === 39 || c === 96) { str = c; continue; }
          if (ch === '(' || ch === '{' || ch === '[') d++;
          else if (ch === ')' || ch === '}' || ch === ']') d--;
          else if (d === 0 && ch === ';') break;
        }
        const rhs = src.slice(valStart, end).trim();
        if (explicitType) {
          lines.push(`export declare const ${name}: ${explicitType};`);
        } else if (rhs.startsWith('(')) {
          // Arrow function `export const fn = (params): Ret => ...`
          const closeParen = findMatching(rhs, 0, 40, 41);
          const params = stripParamDefaults(rhs.slice(1, closeParen));
          const afterParen = rhs.slice(closeParen + 1);
          const retMatch = /^\s*:\s*([^=]+?)\s*=>/.exec(afterParen);
          const retType = retMatch ? retMatch[1].trim() : 'unknown';
          lines.push(`export declare const ${name}: (${params}) => ${retType};`);
        } else if (rhs.endsWith('as const')) {
          const inner = rhs.slice(0, -8).trim();
          lines.push(`export declare const ${name}: readonly ${inner};`);
        } else if (/^['"]/.test(rhs)) {
          lines.push(`export declare const ${name} = ${rhs};`);
        } else if (/^\d+$/.test(rhs)) {
          lines.push(`export declare const ${name} = ${rhs};`);
        } else {
          lines.push(`export declare const ${name}: unknown;`);
        }
        pos = end + 1;
        continue;
      }
    }

    if (rest.startsWith('export function ') || rest.startsWith('export async function ')) {
      const fnMatch = /^export (async )?function (\w+)/.exec(rest);
      if (fnMatch) {
        const name = fnMatch[2];
        let cursor = idx + fnMatch[0].length;
        let generics = '';
        if (src[cursor] === '<') {
          const gEnd = findMatching(src, cursor, 60, 62);
          generics = src.slice(cursor, gEnd + 1);
          cursor = gEnd + 1;
        }
        const pStart = src.indexOf('(', cursor);
        const pEnd = findMatching(src, pStart, 40, 41);
        const params = stripParamDefaults(src.slice(pStart + 1, pEnd));
        // Scan until `{` (implementation) or `;` (overload signature)
        let sigEnd = pEnd + 1, d = 0;
        for (; sigEnd < src.length; sigEnd++) {
          const ch = src[sigEnd];
          if (ch === '=' && src[sigEnd + 1] === '>') { sigEnd++; continue; }
          if (ch === '(' || ch === '<' || ch === '[') d++;
          else if (ch === ')' || ch === '>' || ch === ']') d--;
          else if (d === 0 && (ch === '{' || ch === ';')) break;
        }
        const retPart = src.slice(pEnd + 1, sigEnd).trim();
        const isOverloadDecl = src[sigEnd] === ';';
        // Check if previous line already emitted an overload for the same function name; if so, skip the impl header
        const hasPriorOverload = !isOverloadDecl && lines.some((l) => l.startsWith(`export declare function ${name}<`) || l.startsWith(`export declare function ${name}(`));
        if (!hasPriorOverload) {
          lines.push(`export declare function ${name}${generics}(${params})${retPart ? (retPart.startsWith(':') ? retPart : ' ' + retPart) : ': void'};`);
        }
        const nextPos = isOverloadDecl ? sigEnd + 1 : findMatching(src, sigEnd, 123, 125) + 1;
        pos = nextPos > idx ? nextPos : src.length;
        continue;
      }
    }

    pos = idx + 7;
  }

  return lines.join('\n') + '\n';
}

function pruneStale(dir, keepSet) {
  if (!existsSync(dir)) return;
  for (const f of walkFiles(dir)) {
    if (!keepSet.has(f)) rmSync(f, { force: true });
  }
}

function rewriteRelativeSpecifiers(code, srcDir) {
  return code.replace(/(from\s+['"])(\.\.?\/[^'"]+)(['"])/g, (_m, pre, spec, post) => {
    if (/\.(?:[cm]?js|json)$/.test(spec)) return `${pre}${spec}${post}`;
    const suffix = existsSync(join(resolve(srcDir, spec), 'index.ts')) ? '/index.js' : '.js';
    return `${pre}${spec}${suffix}${post}`;
  });
}

function generateCtsEntry(indexDts) {
  const out = [];
  const typeRe = /^export\s+type\s+[^\n]+/gm;
  let m;
  while ((m = typeRe.exec(indexDts)) !== null) out.push(m[0].trim());
  const valRe = /export\s+\{([^}]+)\}\s+from\s+(['"][^'"]+['"]);?/g;
  while ((m = valRe.exec(indexDts)) !== null) {
    const mod = m[2];
    for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const alias = /^(\w+)\s+as\s+(\w+)$/.exec(spec);
      const orig = alias ? alias[1] : spec;
      const exp = alias ? alias[2] : spec;
      out.push(`export declare const ${exp}: typeof import(${mod}).${orig};`);
    }
  }
  return out.join('\n') + '\n';
}

function emitDeclarations(sdkOutDir) {
  const sdkSrcDir = resolve(ROOT, 'src/sdk');
  const files = walkFiles(sdkSrcDir).filter((f) => f.endsWith('.ts') && !f.endsWith('dist-entry.ts'));
  const emitted = [];
  const createdDirs = new Set();
  for (const file of files) {
    const rel = relative(sdkSrcDir, file);
    const outFile = resolve(sdkOutDir, rel.replace(/\.ts$/, '.d.ts'));
    const dir = dirname(outFile);
    if (!createdDirs.has(dir)) { mkdirSync(dir, { recursive: true }); createdDirs.add(dir); }
    const dts = rewriteRelativeSpecifiers(generateDtsForSource(rel, readFileSync(file, 'utf8')), dirname(file));
    writeFileSync(outFile, dts, 'utf8');
    emitted.push(outFile);
    if (ENTRY_BARRELS.has(rel)) {
      const ctsFile = resolve(sdkOutDir, rel.replace(/\.ts$/, '.d.cts'));
      writeFileSync(ctsFile, generateCtsEntry(dts), 'utf8');
      emitted.push(ctsFile);
    }
  }
  return emitted;
}

// ---------------------------------------------------------------------------
// 2. Ultra-Fast RC4 String-Array + Hex-Mangle Obfuscator (~2ms vs ~480ms)
// ---------------------------------------------------------------------------

function rc4Bytes(data, key) {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    const t = s[i]; s[i] = s[j]; s[j] = t;
  }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255; j = (j + s[i]) & 255;
    const t = s[i]; s[i] = s[j]; s[j] = t;
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'case', 'throw', 'typeof', 'void', 'delete', 'in', 'of', 'new', 'instanceof', 'else', 'do', 'yield', 'await'
]);
const REGEX_PRECEDING_PUNCT = new Set('=([,;:?!&|^~+-*%<>{}');
const SENSITIVE_PROPS = new Set([
  'webdriver', 'webdriverOwnProperty', 'cdpRuntimeDetected', 'headlessUa', 'automationGlobals',
  'nativeToStringTampered', 'coarsePerformanceClock', 'chromeRuntimeMissing', 'languagesEmpty',
  'iframeMismatch', 'prototypeHooked', 'engineUaMismatch', 'isSoftwareRenderer', 'noisePoisoned', 'userAgent', 'userAgentData',
  'hardwareConcurrency', 'deviceMemory', 'maxTouchPoints', 'languages', 'pdfViewerEnabled',
  'plugins', 'mimeTypes', 'AudioContext', 'webkitAudioContext', 'OfflineAudioContext',
  'webkitOfflineAudioContext', 'createOscillator', 'createDynamicsCompressor', 'createAnalyser',
  'createScriptProcessor', 'getFloatFrequencyData', 'startRendering', 'RTCPeerConnection',
  'createDataChannel', 'createOffer', 'setLocalDescription', 'mediaDevices', 'enumerateDevices',
  'toDataURL', 'isPointInPath', 'measureText', 'getShaderPrecisionFormat', 'getSupportedExtensions',
  'readPixels', 'getBoundingClientRect', 'movementX', 'movementY', 'isTrusted', 'pointerType',
  'outerWidth', 'outerHeight', 'contentWindow', 'captureStackTrace', 'mozInnerScreenX',
  'getCoalescedEvents', 'getOwnPropertyDescriptor', 'programmaticScrollCount', 'hoverDwellSamples',
  'exposeSnapshotOnFacade'
]);

function decodeTemplateChunk(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      const n = raw[++i];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === 'b') out += '\b';
      else if (n === 'f') out += '\f';
      else if (n === '0') out += '\0';
      else if (n === 'u' || n === 'x') return null; // preserve rare unicode escapes verbatim
      else out += n;
    } else {
      out += raw[i];
    }
  }
  return out;
}

function fastObfuscate(rawCode) {
  const seed = randomBytes(8);
  const key = Array.from(seed, (b) => b.toString(16).padStart(2, '0')).join('');
  const keyBytes = Buffer.from(key, 'utf8');
  const fnName = `_0x${seed.subarray(0, 3).toString('hex')}`;
  const arrName = `_0x${seed.subarray(3, 6).toString('hex')}`;
  const cacheName = `_0x${seed.subarray(5, 8).toString('hex')}`;
  const rot = (seed[0] % 31) + 7;

  const strToIdx = new Map();
  const rawStrings = [];
  const intern = (s) => {
    let idx = strToIdx.get(s);
    if (idx === undefined) {
      idx = rawStrings.length;
      rawStrings.push(s);
      strToIdx.set(s, idx);
    }
    return idx;
  };

  // Zero-allocation slice-based JS lexer over minified code (only splits when substituting strings/regexes)
  const out = [];
  let segStart = 0;
  let prevSigChar = ';';
  let prevIdent = '';
  let prevParenOwner = '';
  const parenStack = [];
  const tplBraceStack = [];

  for (let i = 0; i < rawCode.length;) {
    const ch = rawCode[i];

    // Template literal (RC4-encrypt static text chunks while preserving `${ ... }` expressions)
    if (ch === '`') {
      const isTagged = prevSigChar === 'A' || prevSigChar === ')' || prevSigChar === ']';
      let j = i + 1;
      while (j < rawCode.length) {
        if (rawCode[j] === '\\') { j += 2; continue; }
        if (rawCode[j] === '`') { j++; break; }
        if (rawCode[j] === '$' && rawCode[j + 1] === '{') {
          tplBraceStack.push({ depth: 0, tagged: isTagged });
          j += 2;
          break;
        }
        j++;
      }
      const hasExpr = rawCode[j - 2] === '$' && rawCode[j - 1] === '{';
      if (!isTagged) {
        const chunkRaw = rawCode.slice(i + 1, hasExpr ? j - 2 : j - 1);
        const decoded = decodeTemplateChunk(chunkRaw);
        if (decoded !== null && decoded.length >= 2) {
          if (i > segStart) out.push(rawCode.slice(segStart, i));
          const call = `${fnName}(0x${intern(decoded).toString(16)})`;
          out.push(hasExpr ? `\`\${${call}}\${` : call);
          segStart = j;
        }
      }
      prevSigChar = rawCode[j - 1];
      prevIdent = '';
      i = j;
      continue;
    }

    // Resume template literal after matching `}` inside `${ ... }`
    if (ch === '}' && tplBraceStack.length > 0) {
      const top = tplBraceStack[tplBraceStack.length - 1];
      if (top.depth === 0) {
        tplBraceStack.pop();
        let j = i + 1;
        while (j < rawCode.length) {
          if (rawCode[j] === '\\') { j += 2; continue; }
          if (rawCode[j] === '`') { j++; break; }
          if (rawCode[j] === '$' && rawCode[j + 1] === '{') {
            tplBraceStack.push({ depth: 0, tagged: top.tagged });
            j += 2;
            break;
          }
          j++;
        }
        const hasExpr = rawCode[j - 2] === '$' && rawCode[j - 1] === '{';
        if (!top.tagged) {
          const chunkRaw = rawCode.slice(i + 1, hasExpr ? j - 2 : j - 1);
          const decoded = decodeTemplateChunk(chunkRaw);
          if (decoded !== null && decoded.length >= 2) {
            if (i > segStart) out.push(rawCode.slice(segStart, i));
            const call = `${fnName}(0x${intern(decoded).toString(16)})`;
            out.push(hasExpr ? `}\${${call}}\${` : `}\${${call}}\``);
            segStart = j;
          }
        }
        prevSigChar = rawCode[j - 1];
        prevIdent = '';
        i = j;
        continue;
      } else {
        top.depth -= 1;
      }
    } else if (ch === '{' && tplBraceStack.length > 0) {
      tplBraceStack[tplBraceStack.length - 1].depth += 1;
    }

    // Regex literal vs division `/`
    if (ch === '/' && rawCode[i + 1] !== '/' && rawCode[i + 1] !== '*') {
      const isCtrlParen = prevSigChar === ')' && (prevParenOwner === 'if' || prevParenOwner === 'for' || prevParenOwner === 'while' || prevParenOwner === 'with');
      const isRegex = isCtrlParen || REGEX_PRECEDING_PUNCT.has(prevSigChar) || REGEX_PRECEDING_KEYWORDS.has(prevIdent);
      if (isRegex) {
        let j = i + 1, inClass = false;
        while (j < rawCode.length) {
          const rc = rawCode[j];
          if (rc === '\\') { j += 2; continue; }
          if (rc === '[') inClass = true;
          else if (rc === ']') inClass = false;
          else if (rc === '/' && !inClass) { j++; break; }
          j++;
        }
        const pat = rawCode.slice(i + 1, j - 1);
        const flagStart = j;
        while (j < rawCode.length && /[a-z]/i.test(rawCode[j])) j++;
        const flags = rawCode.slice(flagStart, j);
        const pIdx = intern(pat);
        if (i > segStart) out.push(rawCode.slice(segStart, i));
        out.push(
          flags
            ? `(new RegExp(${fnName}(0x${pIdx.toString(16)}),${fnName}(0x${intern(flags).toString(16)})))`
            : `(new RegExp(${fnName}(0x${pIdx.toString(16)})))`
        );
        segStart = j;
        prevSigChar = ')';
        prevIdent = '';
        i = j;
        continue;
      }
    }

    // Single or double quoted string literal
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < rawCode.length) {
        if (rawCode[j] === '\\') { j += 2; continue; }
        if (rawCode[j] === ch) { j++; break; }
        j++;
      }
      const lit = rawCode.slice(i, j);
      let nextIdx = j;
      while (nextIdx < rawCode.length && rawCode[nextIdx] <= ' ') nextIdx++;
      const nextCh = rawCode[nextIdx] ?? '';
      let decoded = null;
      try {
        decoded = ch === '"' ? JSON.parse(lit) : JSON.parse('"' + lit.slice(1, -1).replace(/\\'|"/g, (t) => (t === "\\'" ? "'" : '\\"')) + '"');
      } catch {
        decoded = null;
      }

      const isDirective = decoded === 'use strict';
      const isPropKey = nextCh === ':' && (prevSigChar === '{' || prevSigChar === ',');
      if (decoded !== null && decoded.length >= 2 && !isDirective) {
        if (i > segStart) out.push(rawCode.slice(segStart, i));
        const call = `${fnName}(0x${intern(decoded).toString(16)})`;
        out.push(isPropKey ? `[${call}]` : call);
        segStart = j;
      }
      prevSigChar = ch;
      prevIdent = '';
      i = j;
      continue;
    }

    // Sensitive dot-property access bracket obfuscation: obj.webdriver -> obj[_0x(...)] (and a?.webdriver -> a?.[_0x(...)])
    if (ch === '.' && (prevSigChar === 'A' || prevSigChar === ')' || prevSigChar === ']' || prevSigChar === '?')) {
      const nextCode = rawCode.charCodeAt(i + 1);
      if ((nextCode >= 65 && nextCode <= 90) || (nextCode >= 97 && nextCode <= 122) || nextCode === 95 || nextCode === 36) {
        let j = i + 2;
        while (j < rawCode.length) {
          const cc = rawCode.charCodeAt(j);
          if ((cc >= 65 && cc <= 90) || (cc >= 97 && cc <= 122) || (cc >= 48 && cc <= 57) || cc === 95 || cc === 36) j++;
          else break;
        }
        const prop = rawCode.slice(i + 1, j);
        if (SENSITIVE_PROPS.has(prop)) {
          if (i > segStart) out.push(rawCode.slice(segStart, i));
          const call = `${fnName}(0x${intern(prop).toString(16)})`;
          out.push(rawCode[i - 1] === '?' ? `.[${call}]` : `[${call}]`);
          segStart = j;
          prevSigChar = ']';
          prevIdent = '';
          i = j;
          continue;
        }
      }
    }

    // Identifiers (track keyword context for regex disambiguation)
    const code = ch.charCodeAt(0);
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36) {
      let j = i + 1;
      while (j < rawCode.length) {
        const cc = rawCode.charCodeAt(j);
        if ((cc >= 65 && cc <= 90) || (cc >= 97 && cc <= 122) || (cc >= 48 && cc <= 57) || cc === 95 || cc === 36) j++;
        else break;
      }
      prevIdent = rawCode.slice(i, j);
      prevSigChar = 'A';
      i = j;
      continue;
    }

    if (ch === '(') parenStack.push(prevIdent);
    else if (ch === ')') prevParenOwner = parenStack.pop() ?? '';
    if (ch > ' ') {
      prevSigChar = ch;
      if (ch !== ')') prevParenOwner = '';
      prevIdent = '';
    }
    i++;
  }
  if (segStart < rawCode.length) out.push(rawCode.slice(segStart));

  // Encrypt each string with RC4 + base64, then rotate array by `rot`
  const encodedArr = rawStrings.map((s) => Buffer.from(rc4Bytes(Buffer.from(s, 'utf8'), keyBytes)).toString('base64'));
  const n = encodedArr.length;
  const shift = n ? rot % n : 0;
  const rotated = n ? [...encodedArr.slice(shift), ...encodedArr.slice(0, shift)] : [];

  const runtime =
    `var ${arrName}=${JSON.stringify(rotated)},${cacheName}={};` +
    `(function(_a,_r){for(;_r--;)_a.unshift(_a.pop());})(${arrName},${shift});` +
    `function ${fnName}(_i){if(${cacheName}[_i]!==void 0)return ${cacheName}[_i];` +
    `var _b=atob(${arrName}[_i]),_k=${JSON.stringify(key)},_s=new Uint8Array(256),_o=new Uint8Array(_b.length),_x=0,_y=0,_t;` +
    `for(var _q=0;_q<256;_q++)_s[_q]=_q;` +
    `for(_q=0;_q<256;_q++){_y=(_y+_s[_q]+_k.charCodeAt(_q%_k.length))&255;_t=_s[_q];_s[_q]=_s[_y];_s[_y]=_t;}` +
    `for(_q=0,_x=0,_y=0;_q<_b.length;_q++){_x=(_x+1)&255;_y=(_y+_s[_x])&255;_t=_s[_x];_s[_x]=_s[_y];_s[_y]=_t;_o[_q]=_b.charCodeAt(_q)^_s[(_s[_x]+_s[_y])&255];}` +
    `if(typeof TextDecoder!=="undefined")return ${cacheName}[_i]=new TextDecoder().decode(_o);` +
    `for(var _r="",_p=0;_p<_o.length;){var _c=_o[_p++];_r+=_c<128?String.fromCharCode(_c):(_c&224)===192?String.fromCharCode(((_c&31)<<6)|(_o[_p++]&63)):(_c&240)===224?String.fromCharCode(((_c&15)<<12)|((_o[_p++]&63)<<6)|(_o[_p++]&63)):String.fromCodePoint(((_c&7)<<18)|((_o[_p++]&63)<<12)|((_o[_p++]&63)<<6)|(_o[_p++]&63));}` +
    `return ${cacheName}[_i]=_r;}`;

  return `(function(){${runtime}${out.join('')}})();`;
}

// ---------------------------------------------------------------------------
// 3. Content-Addressed Cache Fingerprinting
// ---------------------------------------------------------------------------

function computeInputFingerprint(targets, opts = {}) {
  const h = createHash('sha256');
  const buildDefineDigest = createHash('sha256')
    .update(JSON.stringify([opts.secretKey ?? '', opts.appKey ?? '', opts.keyId ?? '']))
    .digest('hex');
  h.update('xxf-build-v4|' + [...targets].sort().join(',') + '|legacy=' + (opts.legacyObfuscator ? '1' : '0') + '|def=' + buildDefineDigest);
  const files = [
    ...walkFiles(resolve(ROOT, 'src')),
    resolve(ROOT, 'index.html'),
    resolve(ROOT, 'package.json'),
    resolve(ROOT, 'scripts/build.mjs')
  ].sort();
  for (const f of files) {
    if (!existsSync(f)) continue;
    h.update('|' + relative(ROOT, f) + ':');
    h.update(readFileSync(f));
  }
  return h.digest('hex');
}

function checkCacheHit(targets, fingerprint) {
  if (!existsSync(MANIFEST_PATH)) return false;
  try {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
    if (manifest.fingerprint !== fingerprint) return false;
    for (const t of targets) {
      const files = manifest.outputs?.[t];
      if (!Array.isArray(files) || !files.length) return false;
      for (const rel of files) {
        if (!existsSync(resolve(ROOT, rel))) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function saveManifest(fingerprint, outputsByTarget) {
  mkdirSync(CACHE_DIR, { recursive: true });
  let prev = { outputs: {} };
  if (existsSync(MANIFEST_PATH)) {
    try { prev = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')); } catch { /* ignore */ }
  }
  const next = {
    fingerprint,
    outputs: { ...(prev.outputs ?? {}), ...outputsByTarget }
  };
  writeFileSync(MANIFEST_PATH, JSON.stringify(next), 'utf8');
}

// ---------------------------------------------------------------------------
// 4. Core Builder (Supports Both Single-Shot & Persistent esbuild.context())
// ---------------------------------------------------------------------------

export function createBuilder() {
  let contexts = null;

  async function ensureContexts() {
    if (contexts) return contexts;
    const sdkOut = resolve(ROOT, 'dist/sdk');
    const [sdkEs, sdkCjs, sdkIife, clientEs, clientCjs, serverEs, serverCjs, demo, obfRaw] = await Promise.all([
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/sdk/index.ts')],
        bundle: true, format: 'esm', target: 'es2020', minify: true, sourcemap: true,
        outfile: resolve(sdkOut, 'xxf.es.js'), write: false
      }),
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/sdk/index.ts')],
        bundle: true, format: 'cjs', target: 'es2020', minify: true, sourcemap: true,
        outfile: resolve(sdkOut, 'xxf.cjs'), write: false
      }),
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/sdk/index.ts')],
        bundle: true, format: 'iife', globalName: 'XXF', target: 'es2020', minify: true, sourcemap: true,
        outfile: resolve(sdkOut, 'xxf.iife.js'), write: false,
        footer: { js: 'if(typeof globalThis!=="undefined")globalThis.XXF=XXF;' }
      }),
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/sdk/client.ts')],
        bundle: true, format: 'esm', target: 'es2020', minify: true, sourcemap: true,
        outfile: resolve(sdkOut, 'xxf-client.es.js'), write: false
      }),
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/sdk/client.ts')],
        bundle: true, format: 'cjs', target: 'es2020', minify: true, sourcemap: true,
        outfile: resolve(sdkOut, 'xxf-client.cjs'), write: false
      }),
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/sdk/server.ts')],
        bundle: true, format: 'esm', target: 'es2020', minify: true, sourcemap: true,
        outfile: resolve(sdkOut, 'xxf-server.es.js'), write: false
      }),
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/sdk/server.ts')],
        bundle: true, format: 'cjs', target: 'es2020', minify: true, sourcemap: true,
        outfile: resolve(sdkOut, 'xxf-server.cjs'), write: false
      }),
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/demo/main.ts')],
        bundle: true, format: 'esm', target: 'es2020', minify: true,
        entryNames: 'assets/index-[hash]', assetNames: 'assets/[name]-[hash]',
        outdir: resolve(ROOT, 'dist/demo'), metafile: true, write: false
      }),
      esbuild.context({
        entryPoints: [resolve(ROOT, 'src/sdk/dist-entry.ts')],
        bundle: true, format: 'iife', globalName: '__XXF_BUNDLE__', target: 'es2020', minify: true, write: false,
        define: { __XXF_BUILD_SECRET__: '""', __XXF_BUILD_APP_KEY__: '""', __XXF_BUILD_KEY_ID__: '""' }
      })
    ]);
    contexts = { sdkEs, sdkCjs, sdkIife, clientEs, clientCjs, serverEs, serverCjs, demo, obfRaw };
    return contexts;
  }

  async function build(targets = ['sdk', 'demo'], opts = {}) {
    const t0 = performance.now();
    const resolvedTargets = targets.includes('all') ? ALL_TARGETS : targets;
    const useCache = opts.cache !== false && !opts.clean;
    const fp = useCache ? computeInputFingerprint(resolvedTargets, opts) : '';
    if (useCache && checkCacheHit(resolvedTargets, fp)) {
      return { cached: true, targets: resolvedTargets, durationMs: Number((performance.now() - t0).toFixed(2)) };
    }

    const ctx = opts.persistent ? await ensureContexts() : null;
    const runBuild = (name, cfg) => (ctx ? ctx[name].rebuild() : esbuild.build(cfg));
    const outputsByTarget = {};

    const tasks = [];

    if (resolvedTargets.includes('sdk')) {
      tasks.push((async () => {
        const sdkOut = resolve(ROOT, 'dist/sdk');
        mkdirSync(sdkOut, { recursive: true });
        const [esRes, cjsRes, iifeRes, clientEsRes, clientCjsRes, serverEsRes, serverCjsRes] = await Promise.all([
          runBuild('sdkEs', {
            entryPoints: [resolve(ROOT, 'src/sdk/index.ts')],
            bundle: true, format: 'esm', target: 'es2020', minify: true, sourcemap: true,
            outfile: resolve(sdkOut, 'xxf.es.js'), write: false
          }),
          runBuild('sdkCjs', {
            entryPoints: [resolve(ROOT, 'src/sdk/index.ts')],
            bundle: true, format: 'cjs', target: 'es2020', minify: true, sourcemap: true,
            outfile: resolve(sdkOut, 'xxf.cjs'), write: false
          }),
          runBuild('sdkIife', {
            entryPoints: [resolve(ROOT, 'src/sdk/index.ts')],
            bundle: true, format: 'iife', globalName: 'XXF', target: 'es2020', minify: true, sourcemap: true,
            outfile: resolve(sdkOut, 'xxf.iife.js'), write: false,
            footer: { js: 'if(typeof globalThis!=="undefined")globalThis.XXF=XXF;' }
          }),
          runBuild('clientEs', {
            entryPoints: [resolve(ROOT, 'src/sdk/client.ts')],
            bundle: true, format: 'esm', target: 'es2020', minify: true, sourcemap: true,
            outfile: resolve(sdkOut, 'xxf-client.es.js'), write: false
          }),
          runBuild('clientCjs', {
            entryPoints: [resolve(ROOT, 'src/sdk/client.ts')],
            bundle: true, format: 'cjs', target: 'es2020', minify: true, sourcemap: true,
            outfile: resolve(sdkOut, 'xxf-client.cjs'), write: false
          }),
          runBuild('serverEs', {
            entryPoints: [resolve(ROOT, 'src/sdk/server.ts')],
            bundle: true, format: 'esm', target: 'es2020', minify: true, sourcemap: true,
            outfile: resolve(sdkOut, 'xxf-server.es.js'), write: false
          }),
          runBuild('serverCjs', {
            entryPoints: [resolve(ROOT, 'src/sdk/server.ts')],
            bundle: true, format: 'cjs', target: 'es2020', minify: true, sourcemap: true,
            outfile: resolve(sdkOut, 'xxf-server.cjs'), write: false
          })
        ]);
        const keep = new Set();
        for (const f of [
          ...esRes.outputFiles, ...cjsRes.outputFiles, ...iifeRes.outputFiles,
          ...clientEsRes.outputFiles, ...clientCjsRes.outputFiles,
          ...serverEsRes.outputFiles, ...serverCjsRes.outputFiles
        ]) {
          writeFileSync(f.path, f.contents);
          keep.add(f.path);
        }
        for (const dtsPath of emitDeclarations(sdkOut)) keep.add(dtsPath);
        pruneStale(sdkOut, keep);
        outputsByTarget.sdk = Array.from(keep, (f) => relative(ROOT, f));
      })());
    }

    if (resolvedTargets.includes('demo')) {
      tasks.push((async () => {
        const demoOut = resolve(ROOT, 'dist/demo');
        mkdirSync(resolve(demoOut, 'assets'), { recursive: true });
        const demoRes = await runBuild('demo', {
          entryPoints: [resolve(ROOT, 'src/demo/main.ts')],
          bundle: true, format: 'esm', target: 'es2020', minify: true,
          entryNames: 'assets/index-[hash]', assetNames: 'assets/[name]-[hash]',
          outdir: demoOut, metafile: true, write: false
        });
        let jsHref = '', cssHref = '';
        const keep = new Set();
        for (const f of demoRes.outputFiles) {
          writeFileSync(f.path, f.contents);
          keep.add(f.path);
          const relHref = '/' + relative(demoOut, f.path).replace(/\\/g, '/');
          if (extname(f.path) === '.js') jsHref = relHref;
          else if (extname(f.path) === '.css') cssHref = relHref;
        }
        const tpl = readFileSync(resolve(ROOT, 'index.html'), 'utf8')
          .replace(/\s*<script\s+type="module"\s+src="\/src\/demo\/main\.ts"><\/script>/, '')
          .replace('</head>', `    <script type="module" crossorigin src="${jsHref}"></script>\n    <link rel="stylesheet" crossorigin href="${cssHref}">\n  </head>`);
        const htmlPath = resolve(demoOut, 'index.html');
        writeFileSync(htmlPath, tpl, 'utf8');
        keep.add(htmlPath);
        pruneStale(demoOut, keep);
        outputsByTarget.demo = Array.from(keep, (f) => relative(ROOT, f));
      })());
    }

    if (resolvedTargets.includes('obfuscated')) {
      tasks.push((async () => {
        const obfOut = resolve(ROOT, 'dist/obfuscated');
        mkdirSync(obfOut, { recursive: true });
        const buildSecret = opts.secretKey ?? '';
        const buildAppKey = opts.appKey ?? '';
        const buildKeyId = opts.keyId ?? '';
        const hasCustomDefine = Boolean(buildSecret || buildAppKey || buildKeyId || opts.legacyObfuscator);
        const obfCfg = {
          entryPoints: [resolve(ROOT, 'src/sdk/dist-entry.ts')],
          bundle: true, format: 'iife', globalName: '__XXF_BUNDLE__',
          // Lower ES2020 optional calls (`fn?.()`) to ES2019 before javascript-obfuscator control-flow flattening
          target: opts.legacyObfuscator ? 'es2019' : 'es2020',
          minify: true, write: false,
          define: {
            __XXF_BUILD_SECRET__: JSON.stringify(buildSecret),
            __XXF_BUILD_APP_KEY__: JSON.stringify(buildAppKey),
            __XXF_BUILD_KEY_ID__: JSON.stringify(buildKeyId)
          }
        };
        const rawRes = hasCustomDefine ? await esbuild.build(obfCfg) : await runBuild('obfRaw', obfCfg);
        const rawCode = rawRes.outputFiles[0].text;
        for (const sig of ['Unsupported token prefix', 'decodeToken', 'decodeTokenAsync', 'verifyRiskHeaders']) {
          if (rawCode.includes(sig)) throw new Error(`Raw bundle unexpectedly contains decoder signature: ${sig}`);
        }
        const obfCode = opts.legacyObfuscator
          ? (await import('javascript-obfuscator')).default.obfuscate(rawCode, {
              compact: true, controlFlowFlattening: true, controlFlowFlatteningThreshold: 0.65,
              deadCodeInjection: true, deadCodeInjectionThreshold: 0.25, identifierNamesGenerator: 'hexadecimal',
              renameGlobals: false, rotateStringArray: true, selfDefending: false, shuffleStringArray: true,
              splitStrings: true, splitStringsChunkLength: 8, stringArray: true, stringArrayEncoding: ['rc4'],
              stringArrayThreshold: 0.85, transformObjectKeys: true, unicodeEscapeSequence: false
            }).getObfuscatedCode()
          : fastObfuscate(rawCode);
        const outFile = resolve(obfOut, 'xxf.min.js');
        writeFileSync(outFile, obfCode, 'utf8');
        pruneStale(obfOut, new Set([outFile]));
        outputsByTarget.obfuscated = [relative(ROOT, outFile)];
      })());
    }

    await Promise.all(tasks);
    if (fp) saveManifest(fp, outputsByTarget);
    return { cached: false, targets: resolvedTargets, durationMs: Number((performance.now() - t0).toFixed(2)) };
  }

  async function dispose() {
    if (!contexts) return;
    await Promise.all(Object.values(contexts).map((c) => c.dispose()));
    contexts = null;
  }

  return { build, ensureContexts, dispose };
}

// ---------------------------------------------------------------------------
// 5. Persistent Warm FIFO Daemon (Zero Node/esbuild cold start for CLI calls!)
// ---------------------------------------------------------------------------

async function runDaemon() {
  mkdirSync(CACHE_DIR, { recursive: true });
  rmSync(REQ_FIFO, { force: true });
  rmSync(RES_FIFO, { force: true });
  execFileSync('mkfifo', [REQ_FIFO, RES_FIFO]);
  writeFileSync(PID_FILE, String(process.pid), 'utf8');

  const builder = createBuilder();
  await builder.ensureContexts();

  const cleanup = async () => {
    await builder.dispose();
    rmSync(REQ_FIFO, { force: true });
    rmSync(RES_FIFO, { force: true });
    rmSync(PID_FILE, { force: true });
    process.exit(0);
  };
  process.on('SIGINT', () => { void cleanup(); });
  process.on('SIGTERM', () => { void cleanup(); });

  console.log(`[xxf-daemon] Ready (pid=${process.pid})`);

  while (true) {
    let line;
    try {
      line = readFileSync(REQ_FIFO, 'utf8').trim();
    } catch {
      break;
    }
    if (!line) continue;
    if (line === '__STOP__') {
      writeFileSync(RES_FIFO, 'STOPPED\n', 'utf8');
      await cleanup();
      break;
    }
    const tokens = line.split(/\s+/).filter(Boolean);
    const clean = tokens.includes('--clean') || tokens.includes('--no-cache');
    const legacy = tokens.includes('--legacy');
    const targets = tokens.filter((t) => !t.startsWith('-'));
    try {
      const res = await builder.build(targets.length ? targets : ['sdk', 'demo'], {
        persistent: true, clean, legacyObfuscator: legacy
      });
      writeFileSync(RES_FIFO, `[xxf] Built [${res.targets.join(', ')}] in ${res.durationMs}ms${res.cached ? ' (cache)' : ''}\n`, 'utf8');
    } catch (err) {
      writeFileSync(RES_FIFO, `ERROR: ${err instanceof Error ? err.message : String(err)}\n`, 'utf8');
    }
  }
}

function parseCliOptions(args, env = process.env) {
  const readFlag = (name) => {
    const eq = args.find((a) => a.startsWith(`${name}=`));
    if (eq) return eq.slice(name.length + 1);
    const idx = args.indexOf(name);
    return idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('-') ? args[idx + 1] : undefined;
  };
  const consumedValues = new Set();
  for (const name of ['--secret-key', '--app-key', '--key-id', '--profile']) {
    const idx = args.indexOf(name);
    if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('-')) consumedValues.add(idx + 1);
  }
  const profile = readFlag('--profile');
  const targets = args.filter((a, i) => !a.startsWith('-') && !consumedValues.has(i));
  return {
    targets,
    clean: args.includes('--clean') || args.includes('--no-cache'),
    legacyObfuscator: args.includes('--legacy') || profile === 'hardened',
    secretKey: readFlag('--secret-key') ?? env.XXF_SECRET_KEY ?? '',
    appKey: readFlag('--app-key') ?? env.XXF_APP_KEY ?? '',
    keyId: readFlag('--key-id') ?? env.XXF_KEY_ID ?? ''
  };
}

// CLI entrypoint
const isMain = process.argv[1] && statSync(process.argv[1]).ino === statSync(fileURLToPath(import.meta.url)).ino;
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes('--daemon')) {
    await runDaemon();
  } else {
    const parsed = parseCliOptions(args);
    const builder = createBuilder();
    const res = await builder.build(parsed.targets.length ? parsed.targets : ['sdk', 'demo'], {
      clean: parsed.clean,
      legacyObfuscator: parsed.legacyObfuscator,
      secretKey: parsed.secretKey,
      appKey: parsed.appKey,
      keyId: parsed.keyId
    });
    console.log(`[xxf] Built [${res.targets.join(', ')}] in ${res.durationMs}ms${res.cached ? ' (cache)' : ''}`);
  }
}
