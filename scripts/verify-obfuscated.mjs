import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const bundlePath = resolve(process.cwd(), 'dist/obfuscated/xxf.min.js');
const sdkEsPath = resolve(process.cwd(), 'dist/sdk/xxf.es.js');

const code = readFileSync(bundlePath, 'utf8');

// Verify no plaintext decoder error string or sensitive probe property leaked into obfuscated bundle
for (const forbidden of [
  'Unsupported token prefix', 'decodeTokenAsync', 'verifyRiskHeaders',
  '.webdriver', '.OfflineAudioContext', '.movementX', '.getBoundingClientRect',
  '.prototypeHooked', '.captureStackTrace', '.getCoalescedEvents'
]) {
  if (code.includes(forbidden)) {
    throw new Error(`Obfuscated bundle unexpectedly contains plaintext symbol: ${forbidden}`);
  }
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://example.test/',
  runScripts: 'dangerously'
});

let xxfMod;
try {
  dom.window.eval(code);

  xxfMod = dom.window.__xxfModule;
  if (
    !xxfMod ||
    typeof xxfMod.getXxfToken !== 'function' ||
    typeof dom.window.getXxfToken !== 'function' ||
    typeof dom.window.getUidToken !== 'function'
  ) {
    throw new Error('Obfuscated bundle did not mount window.__xxfModule / getXxfToken / getUidToken');
  }

  if (
    dom.window.decodeToken !== undefined ||
    dom.window.__XXF_BUNDLE__?.decodeToken !== undefined ||
    dom.window.__XXF_BUNDLE__?.verifyRiskHeaders !== undefined ||
    xxfMod.decodeToken !== undefined ||
    xxfMod.verifyRiskHeaders !== undefined ||
    xxfMod.getSnapshot !== undefined
  ) {
    throw new Error('Obfuscated bundle unexpectedly exposed decoder, verifier, or production scoring oracle (getSnapshot)!');
  }

  const xxfToken = xxfMod.getXxfToken('obf_verify');
  const globalXxfToken = dom.window.getXxfToken('obf_verify');
  const uidToken = dom.window.getUidToken();
  const params = xxfMod.getRiskParams('obf_verify');

  const { decodeToken } = await import(pathToFileURL(sdkEsPath).href);
  const decodedXxf = decodeToken(xxfToken);
  const decodedGlobalXxf = decodeToken(globalXxfToken);
  const decodedUid = decodeToken(uidToken);
  const decodedBh = decodeToken(params['xxf-bh']);

  if (!decodedXxf.valid || decodedXxf.payload?.sc !== 'obf_verify') {
    throw new Error(`Invalid XXF token from obfuscated bundle: ${JSON.stringify(decodedXxf)}`);
  }
  if (!decodedGlobalXxf.valid || decodedGlobalXxf.payload?.sc !== 'obf_verify') {
    throw new Error(`Invalid global XXF token from obfuscated bundle: ${JSON.stringify(decodedGlobalXxf)}`);
  }
  if (!decodedUid.valid || typeof decodedUid.payload?.uid !== 'string') {
    throw new Error(`Invalid UID token from obfuscated bundle: ${JSON.stringify(decodedUid)}`);
  }
  if (!decodedBh.valid) {
    throw new Error(`Invalid BH token from obfuscated bundle: ${JSON.stringify(decodedBh)}`);
  }

  console.log('[xxf] Obfuscated bundle verification PASSED:', {
    bundleBytes: code.length,
    xxfPrefix: xxfToken.slice(0, 12),
    globalXxfPrefix: globalXxfToken.slice(0, 12),
    uidPrefix: uidToken.slice(0, 12),
    scene: decodedXxf.payload.sc
  });
} finally {
  await xxfMod?.destroy();
  dom.window.close();
}
