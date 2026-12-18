import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const bundlePath = resolve(process.cwd(), 'dist/obfuscated/fireye-clone.min.js');
const sdkEsPath = resolve(process.cwd(), 'dist/sdk/xxf.es.js');

const code = readFileSync(bundlePath, 'utf8');

// Verify no plaintext decoder error string leaked into obfuscated bundle
if (code.includes('Unsupported token prefix')) {
  throw new Error('Obfuscated bundle unexpectedly contains decoder code!');
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://example.test/',
  runScripts: 'dangerously'
});

dom.window.eval(code);

const fyMod = dom.window.__fyModule;
if (!fyMod || typeof fyMod.getFyToken !== 'function' || typeof dom.window.getUidToken !== 'function') {
  throw new Error('Obfuscated bundle did not mount window.__fyModule / getFyToken / getUidToken');
}

const fyToken = fyMod.getFyToken('obf_verify');
const uidToken = dom.window.getUidToken();
const params = fyMod.getRiskParams('obf_verify');

const { decodeToken } = await import(pathToFileURL(sdkEsPath).href);
const decodedFy = decodeToken(fyToken);
const decodedUid = decodeToken(uidToken);
const decodedPp = decodeToken(params['bx-pp']);

if (!decodedFy.valid || decodedFy.payload?.sc !== 'obf_verify') {
  throw new Error(`Invalid FY token from obfuscated bundle: ${JSON.stringify(decodedFy)}`);
}
if (!decodedUid.valid || typeof decodedUid.payload?.uid !== 'string') {
  throw new Error(`Invalid UID token from obfuscated bundle: ${JSON.stringify(decodedUid)}`);
}
if (!decodedPp.valid) {
  throw new Error(`Invalid PP token from obfuscated bundle: ${JSON.stringify(decodedPp)}`);
}

await fyMod.destroy();
dom.window.close();

console.log('[xxf] Obfuscated bundle verification PASSED:', {
  bundleBytes: code.length,
  fyPrefix: fyToken.slice(0, 12),
  uidPrefix: uidToken.slice(0, 12),
  scene: decodedFy.payload.sc
});
