import { execFileSync, execSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import JavaScriptObfuscator from 'javascript-obfuscator';
import { createBuilder } from './build.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = Number(process.env.BENCH_RUNS ?? 5);

function stats(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return {
    medianMs: Number(s[Math.floor(s.length / 2)].toFixed(2)),
    minMs: Number(s[0].toFixed(2)),
    maxMs: Number(s[s.length - 1].toFixed(2)),
    runs: arr.map((x) => Number(x.toFixed(1)))
  };
}

function benchSync(fn, n = RUNS) {
  const times = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  return stats(times);
}

async function benchAsync(fn, n = RUNS) {
  const times = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    await fn();
    times.push(performance.now() - t0);
  }
  return stats(times);
}

function runBaselineViteSdkDemo() {
  execSync('./node_modules/.bin/vite build --config vite.sdk.config.ts && ./node_modules/.bin/vite build', {
    cwd: ROOT,
    stdio: 'pipe'
  });
}

function runBaselineViteObf() {
  execSync('./node_modules/.bin/vite build --config vite.obfuscated.config.ts', {
    cwd: ROOT,
    stdio: 'pipe'
  });
  const rawPath = resolve(ROOT, 'dist/obfuscated/xxf.raw.js');
  const raw = readFileSync(rawPath, 'utf8');
  const obf = JavaScriptObfuscator.obfuscate(raw, {
    compact: true, controlFlowFlattening: true, controlFlowFlatteningThreshold: 0.65,
    deadCodeInjection: true, deadCodeInjectionThreshold: 0.25, identifierNamesGenerator: 'hexadecimal',
    renameGlobals: false, rotateStringArray: true, selfDefending: false, shuffleStringArray: true,
    splitStrings: true, splitStringsChunkLength: 8, stringArray: true, stringArrayEncoding: ['rc4'],
    stringArrayThreshold: 0.85, transformObjectKeys: true, unicodeEscapeSequence: false
  }).getObfuscatedCode();
  writeFileSync(resolve(ROOT, 'dist/obfuscated/xxf.min.js'), obf, 'utf8');
  rmSync(rawPath, { force: true });
}

console.log(`=== XXF Build Performance Benchmark (N=${RUNS}, Node ${process.version}, ${process.platform}/${process.arch}) ===\n`);

// 1. Baseline Vite + vite-plugin-dts + javascript-obfuscator (on current codebase)
const baseSdkDemo = benchSync(runBaselineViteSdkDemo, 3);
const baseObf = benchSync(runBaselineViteObf, 3);
const baseAllMedian = Number((baseSdkDemo.medianMs + baseObf.medianMs).toFixed(2));
// Original pre-refactor baseline recorded via npm run build (1154ms) & npm run build:obfuscated (821ms) = 1975ms
const origNpmSdkDemo = 1154;
const origNpmAll = 1975;

console.log('[Baseline — Vite + vite-plugin-dts + javascript-obfuscator]');
console.log('  Direct Vite sdk+demo (current code):  ', baseSdkDemo);
console.log('  Direct Vite+jsobf obf (current code): ', baseObf);
console.log('  Direct Vite ALL combined:             ', baseAllMedian + 'ms');
console.log('  Pre-refactor npm run build / all:     ', `${origNpmSdkDemo}ms / ${origNpmAll}ms`);

// 2. New Fast Builder — Cold single-shot CLI (no daemon, no cache)
const cliSdkDemoClean = benchSync(() => execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'sdk', 'demo', '--clean'], { cwd: ROOT, stdio: 'pipe' }));
const cliAllClean = benchSync(() => execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'all', '--clean'], { cwd: ROOT, stdio: 'pipe' }));

// 3. New Fast Builder — In-process warm esbuild.context() clean build (no cache, deletes dist/* each run!)
const builder = createBuilder();
await builder.ensureContexts();
const inProcSdkDemoClean = await benchAsync(() => builder.build(['sdk', 'demo'], { persistent: true, clean: true }));
const inProcObfClean = await benchAsync(() => builder.build(['obfuscated'], { persistent: true, clean: true }));
const inProcAllClean = await benchAsync(() => builder.build(['all'], { persistent: true, clean: true }));
const inProcAllCached = await benchAsync(() => builder.build(['all'], { persistent: true, cache: true }));
await builder.dispose();

// 4. New Fast Builder — Persistent Warm FIFO Daemon (real terminal wall-clock via scripts/fast-build.sh!)
const daemon = spawn(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), '--daemon'], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe']
});

await new Promise((resolveReady, rejectReady) => {
  const timer = setTimeout(() => rejectReady(new Error('Daemon startup timeout')), 5000);
  daemon.stdout.on('data', (chunk) => {
    if (chunk.toString().includes('Ready')) {
      clearTimeout(timer);
      resolveReady();
    }
  });
  daemon.on('exit', (code) => {
    clearTimeout(timer);
    rejectReady(new Error(`Daemon exited early with code ${code}`));
  });
});

let daemonSdkDemoClean, daemonAllClean, daemonAllCached;
try {
  const fastSh = resolve(ROOT, 'scripts/fast-build.sh');
  daemonSdkDemoClean = benchSync(() => execFileSync(fastSh, ['sdk', 'demo', '--clean'], { cwd: ROOT, stdio: 'pipe' }));
  daemonAllClean = benchSync(() => execFileSync(fastSh, ['all', '--clean'], { cwd: ROOT, stdio: 'pipe' }));
  // Prime cache once, then measure cached wall-clock
  execFileSync(fastSh, ['all'], { cwd: ROOT, stdio: 'pipe' });
  daemonAllCached = benchSync(() => execFileSync(fastSh, ['all'], { cwd: ROOT, stdio: 'pipe' }));
} finally {
  const reqFifo = resolve(ROOT, '.xxf-cache/req.fifo');
  const resFifo = resolve(ROOT, '.xxf-cache/res.fifo');
  if (existsSync(reqFifo)) {
    writeFileSync(reqFifo, '__STOP__\n', 'utf8');
    if (existsSync(resFifo)) readFileSync(resFifo, 'utf8');
  }
  daemon.kill('SIGTERM');
}

const fmt = (base, now) => `${(base / now).toFixed(1)}x`;

console.log('\n[Optimized — esbuild + Isolated .d.ts + Fast RC4 Obfuscator]');
console.log('  In-process clean sdk+demo:       ', inProcSdkDemoClean, `(${fmt(baseSdkDemo.medianMs, inProcSdkDemoClean.medianMs)} vs Vite, ${fmt(origNpmSdkDemo, inProcSdkDemoClean.medianMs)} vs orig npm)`);
console.log('  In-process clean obfuscated:     ', inProcObfClean, `(${fmt(baseObf.medianMs, inProcObfClean.medianMs)} vs Vite+jsobf)`);
console.log('  In-process clean ALL:            ', inProcAllClean, `(${fmt(baseAllMedian, inProcAllClean.medianMs)} vs Vite, ${fmt(origNpmAll, inProcAllClean.medianMs)} vs orig npm)`);
console.log('  In-process cached ALL:           ', inProcAllCached, `(${fmt(origNpmAll, inProcAllCached.medianMs)} vs orig npm)`);
console.log('  Daemon CLI clean sdk+demo:       ', daemonSdkDemoClean, `(${fmt(baseSdkDemo.medianMs, daemonSdkDemoClean.medianMs)} vs Vite, ${fmt(origNpmSdkDemo, daemonSdkDemoClean.medianMs)} vs orig npm)`);
console.log('  Daemon CLI clean ALL:            ', daemonAllClean, `(${fmt(baseAllMedian, daemonAllClean.medianMs)} vs Vite, ${fmt(origNpmAll, daemonAllClean.medianMs)} vs orig npm)`);
console.log('  Daemon CLI cached ALL:           ', daemonAllCached, `(${fmt(origNpmAll, daemonAllCached.medianMs)} vs orig npm)`);
console.log('  Cold single-shot CLI sdk+demo:   ', cliSdkDemoClean, `(${fmt(origNpmSdkDemo, cliSdkDemoClean.medianMs)} vs orig npm)`);
console.log('  Cold single-shot CLI ALL:        ', cliAllClean, `(${fmt(origNpmAll, cliAllClean.medianMs)} vs orig npm)`);
