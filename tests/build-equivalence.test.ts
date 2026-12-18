import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
// @ts-expect-error jsdom has no bundled type declarations
import { JSDOM } from 'jsdom';

const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out.sort();
}

describe('Fast Build Pipeline — Output Equivalence & Cache Invalidation', () => {
  it('produces complete SDK (ESM, IIFE, valid .d.ts), Demo (HTML/JS/CSS), and RC4-obfuscated bundle', async () => {
    // Run clean build of all targets
    execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'all', '--clean'], { cwd: ROOT });

    // 1. SDK artifacts, CJS, sourcemaps & declaration parity
    expect(existsSync(resolve(ROOT, 'dist/sdk/xxf.es.js'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'dist/sdk/xxf.es.js.map'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'dist/sdk/xxf.cjs'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'dist/sdk/xxf.cjs.map'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'dist/sdk/xxf.iife.js'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'dist/sdk/xxf.iife.js.map'))).toBe(true);

    const srcSdkTs = walk(resolve(ROOT, 'src/sdk'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('dist-entry.ts'))
      .map((f) => relative(resolve(ROOT, 'src/sdk'), f).replace(/\.ts$/, '.d.ts'));
    const distSdkDts = walk(resolve(ROOT, 'dist/sdk'))
      .filter((f) => f.endsWith('.d.ts'))
      .map((f) => relative(resolve(ROOT, 'dist/sdk'), f));
    expect(distSdkDts).toEqual(srcSdkTs);

    // Strictly typecheck EVERY emitted .d.ts file with tsc (no skipLibCheck)
    const dtsFullPaths = distSdkDts.map((r) => resolve(ROOT, 'dist/sdk', r));
    expect(existsSync(resolve(ROOT, 'dist/sdk/index.d.cts'))).toBe(true);
    execFileSync(
      resolve(ROOT, 'node_modules/.bin/tsc'),
      ['--noEmit', '--strict', '--target', 'ES2020', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--lib', 'ES2020,DOM,DOM.Iterable', ...dtsFullPaths, resolve(ROOT, 'dist/sdk/index.d.cts')],
      { cwd: ROOT, stdio: 'pipe' }
    );

    // Verify real TypeScript NodeNext consumers (both ESM .mts AND CJS .cts) get strict non-any types
    const tmpConsumer = resolve(ROOT, '.xxf-cache/ts-nodenext-check');
    rmSync(tmpConsumer, { recursive: true, force: true });
    mkdirSync(resolve(tmpConsumer, 'node_modules'), { recursive: true });
    symlinkSync(ROOT, resolve(tmpConsumer, 'node_modules/xxf-risk-sdk'));
    writeFileSync(
      resolve(tmpConsumer, 'consumer.mts'),
      `import { createRiskSDK, decodeToken, decodeTokenAsync, verifyRiskHeaders, evaluateRisk, type DecodedToken, type VerifiedRiskHeaders, type RiskPolicy } from 'xxf-risk-sdk';\n` +
      `const p: Promise<DecodedToken> = decodeTokenAsync('XXF1!abc', ['k2', 'k1'], { expectedScene: 'login', consumeNonce: async () => true });\n` +
      `const pol: RiskPolicy = { botThreshold: 45, weights: { 'xcol.software_webgl': 25 } };\n` +
      `const v: Promise<VerifiedRiskHeaders> = verifyRiskHeaders({ 'xxf-ua': 'XXF1!abc' }, { k1: 'k1' }, { policy: pol });\n` +
      `const ev = evaluateRisk({ behavior: { clicks: 0 } }, pol);\n` +
      `// @ts-expect-error verify createRiskSDK is strictly typed (not any)\n` +
      `const bad: number = createRiskSDK;\n` +
      `export { p, v, ev, bad, decodeToken };\n`
    );
    writeFileSync(
      resolve(tmpConsumer, 'consumer.cts'),
      `import { createRiskSDK, decodeToken, decodeTokenAsync, verifyRiskHeaders, evaluateRisk, type DecodedToken, type VerifiedRiskHeaders } from 'xxf-risk-sdk';\n` +
      `const p: Promise<DecodedToken> = decodeTokenAsync('XXF1!abc', 'k', { consumeNonce: async () => true });\n` +
      `const v: Promise<VerifiedRiskHeaders> = verifyRiskHeaders({ 'xxf-ua': 'XXF1!abc' }, 'k');\n` +
      `const ev = evaluateRisk({});\n` +
      `// @ts-expect-error verify CJS types are strictly typed (not any)\n` +
      `const bad: number = createRiskSDK;\n` +
      `export { p, v, ev, bad, decodeToken };\n`
    );
    writeFileSync(
      resolve(tmpConsumer, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, noEmit: true },
        include: ['consumer.mts', 'consumer.cts']
      })
    );
    try {
      execFileSync(resolve(ROOT, 'node_modules/.bin/tsc'), ['-p', resolve(tmpConsumer, 'tsconfig.json')], { cwd: ROOT, stdio: 'pipe' });
    } finally {
      rmSync(tmpConsumer, { recursive: true, force: true });
    }

    // Verify ESM runtime exports match expected public API
    const esMod = (await import(pathToFileURL(resolve(ROOT, 'dist/sdk/xxf.es.js')).href)) as Record<string, unknown>;
    for (const sym of [
      'createRiskSDK', 'installGlobalFacade', 'uninstallGlobalFacade',
      'evaluateRisk', 'evaluateRiskFromCodes', 'DEFAULT_RISK_POLICY', 'DEFAULT_RISK_WEIGHTS',
      'REASON_CODE_LABELS', 'formatRiskReason', 'isRiskReasonCode',
      'decodeToken', 'decodeTokenAsync', 'verifyRiskHeaders',
      'encodeToken', 'DEFAULT_SECRET_KEY', 'hash64', 'hash128', 'crc32', 'fnv1a32',
      'murmur3_32', 'sha256', 'hmacSha256', 'analyzeSliderTrajectory', 'reconstructSliderFromCompactTrail',
      'ALL_COLLECTOR_IDS', 'SDK_VERSION'
    ]) {
      expect(esMod[sym]).toBeDefined();
    }

    // Verify CJS bundle loads via Node require() with matching exports
    const req = createRequire(import.meta.url);
    const cjsMod = req(resolve(ROOT, 'dist/sdk/xxf.cjs')) as Record<string, unknown>;
    expect(typeof cjsMod.createRiskSDK).toBe('function');
    expect(typeof cjsMod.decodeToken).toBe('function');
    expect(typeof cjsMod.decodeTokenAsync).toBe('function');
    expect(typeof cjsMod.verifyRiskHeaders).toBe('function');
    expect(typeof cjsMod.evaluateRisk).toBe('function');
    expect(typeof cjsMod.hmacSha256).toBe('function');

    // Verify IIFE bundle mounts global XXF object
    const iifeCode = readFileSync(resolve(ROOT, 'dist/sdk/xxf.iife.js'), 'utf8');
    const domIife = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'dangerously' });
    try {
      domIife.window.eval(iifeCode);
      expect(typeof domIife.window.XXF?.createRiskSDK).toBe('function');
      expect(typeof domIife.window.XXF?.encodeToken).toBe('function');
    } finally {
      domIife.window.close();
    }

    // 2. Demo artifacts (HTML + hashed JS + hashed CSS)
    const html = readFileSync(resolve(ROOT, 'dist/demo/index.html'), 'utf8');
    const jsMatch = /src="(\/assets\/index-[^"]+\.js)"/.exec(html);
    const cssMatch = /href="(\/assets\/index-[^"]+\.css)"/.exec(html);
    expect(jsMatch).not.toBeNull();
    expect(cssMatch).not.toBeNull();
    expect(existsSync(resolve(ROOT, 'dist/demo', jsMatch![1].slice(1)))).toBe(true);
    expect(existsSync(resolve(ROOT, 'dist/demo', cssMatch![1].slice(1)))).toBe(true);

    // 3. Obfuscated bundle hides sensitive literals & API properties, strips decoder, avoids deprecated escape()/eval(), and passes runtime verify
    const obfCode = readFileSync(resolve(ROOT, 'dist/obfuscated/xxf.min.js'), 'utf8');
    for (const secretLit of [
      'Unsupported token prefix', 'decodeToken', 'decodeTokenAsync', 'verifyRiskHeaders',
      'navigator.webdriver === true', 'HeadlessChrome', 'XXF1!', 'UID1.', 'BH1!', '__xxf_uid_v1',
      'WEBGL_debug_renderer_info', 'cdc_', 'Automation globals', 'CDP-like pointermove',
      'Slider trajectory synthetic', 'Uniform slider timing',
      '.webdriver', '.OfflineAudioContext', '.movementX', '.getBoundingClientRect',
      'decodeURIComponent(escape(', 'eval(', 'new Function'
    ]) {
      expect(obfCode.includes(secretLit)).toBe(false);
    }
    execFileSync(process.execPath, [resolve(ROOT, 'scripts/verify-obfuscated.mjs')], { cwd: ROOT, stdio: 'pipe' });
  }, 30_000);

  it('supports build-time secretKey/appKey/keyId injection into obfuscated bundle without plaintext leakage', async () => {
    const injectedSecret = 'xxf-ci-build-time-injected-secret-9981';
    const injectedApp = 'edge-checkout';
    const injectedKid = 'rot-2026-q4';
    try {
      execFileSync(
        process.execPath,
        [
          resolve(ROOT, 'scripts/build.mjs'), 'obfuscated', '--clean',
          `--secret-key=${injectedSecret}`, `--app-key=${injectedApp}`, `--key-id=${injectedKid}`
        ],
        { cwd: ROOT, stdio: 'pipe' }
      );
      const obfCode = readFileSync(resolve(ROOT, 'dist/obfuscated/xxf.min.js'), 'utf8');
      expect(obfCode.includes(injectedSecret)).toBe(false);
      expect(obfCode.includes(injectedApp)).toBe(false);
      expect(obfCode.includes(injectedKid)).toBe(false);

      const { verifyRiskHeaders, DEFAULT_SECRET_KEY } = (await import(pathToFileURL(resolve(ROOT, 'dist/sdk/xxf.es.js')).href)) as typeof import('../src/sdk');
      const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://shop.example.test/',
        runScripts: 'dangerously'
      });
      try {
        dom.window.eval(obfCode);
        const headers = dom.window.__xxfModule.getCompactHeaders('pay', { challenge: 'ch-obf-1' });
        const withDefault = await verifyRiskHeaders(headers, DEFAULT_SECRET_KEY);
        expect(withDefault.valid).toBe(false);

        const withInjected = await verifyRiskHeaders(headers, { [injectedKid]: injectedSecret }, {
          expectedAppKey: injectedApp,
          expectedScene: 'pay',
          expectedChallenge: 'ch-obf-1',
          requireUid: true,
          requireBehavior: true
        });
        expect(withInjected.valid).toBe(true);
        expect(withInjected.keyId).toBe(injectedKid);
        expect(withInjected.appKey).toBe(injectedApp);
      } finally {
        await dom.window.__xxfModule?.destroy();
        dom.window.close();
      }
    } finally {
      // Restore default obfuscated bundle for subsequent tests and local workflows
      execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'obfuscated', '--clean'], { cwd: ROOT, stdio: 'pipe' });
    }
  }, 30_000);

  it('invalidates content-addressed cache when an output artifact is deleted', () => {
    const out1 = execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'all'], { cwd: ROOT, encoding: 'utf8' });
    const out2 = execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'all'], { cwd: ROOT, encoding: 'utf8' });
    expect(out2).toContain('(cache)');
    expect(out1.length).toBeGreaterThan(0);

    // Delete an emitted artifact -> cache MUST miss and rebuild it!
    const targetFile = resolve(ROOT, 'dist/sdk/xxf.iife.js');
    rmSync(targetFile, { force: true });
    expect(existsSync(targetFile)).toBe(false);

    const out3 = execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'all'], { cwd: ROOT, encoding: 'utf8' });
    expect(out3).not.toContain('(cache)');
    expect(existsSync(targetFile)).toBe(true);

    // Switching --legacy / --profile=hardened MUST NOT hit fast-obfuscator cache AND must pass runtime verification
    const outLegacy = execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'obfuscated', '--profile=hardened'], { cwd: ROOT, encoding: 'utf8' });
    expect(outLegacy).not.toContain('(cache)');
    execFileSync(process.execPath, [resolve(ROOT, 'scripts/verify-obfuscated.mjs')], { cwd: ROOT, stdio: 'pipe' });
    const outFastAgain = execFileSync(process.execPath, [resolve(ROOT, 'scripts/build.mjs'), 'obfuscated'], { cwd: ROOT, encoding: 'utf8' });
    expect(outFastAgain).not.toContain('(cache)');
  }, 30_000);
});
