import { execSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JavaScriptObfuscator from 'javascript-obfuscator';

const root = process.cwd();
const rawPath = resolve(root, 'dist/obfuscated/fireye-clone.raw.js');
const outPath = resolve(root, 'dist/obfuscated/fireye-clone.min.js');

console.log('[xxf] Building standalone IIFE bundle from src/sdk/dist-entry.ts...');
execSync('npx vite build --config vite.obfuscated.config.ts', {
  stdio: 'inherit',
  cwd: root
});

const rawCode = readFileSync(rawPath, 'utf8');
for (const signature of ['Unsupported token prefix', 'decodeToken']) {
  if (rawCode.includes(signature)) {
    throw new Error(`Raw bundle unexpectedly contains decoder signature: ${signature}`);
  }
}
console.log(`[xxf] Obfuscating bundle (${rawCode.length} bytes)...`);

const obfuscated = JavaScriptObfuscator.obfuscate(rawCode, {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.65,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.25,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  rotateStringArray: true,
  selfDefending: false,
  shuffleStringArray: true,
  splitStrings: true,
  splitStringsChunkLength: 8,
  stringArray: true,
  stringArrayEncoding: ['rc4'],
  stringArrayThreshold: 0.85,
  transformObjectKeys: true,
  unicodeEscapeSequence: false
});

const outputCode = obfuscated.getObfuscatedCode();
writeFileSync(outPath, outputCode, 'utf8');
rmSync(rawPath, { force: true });

console.log(`[xxf] Obfuscated bundle written to ${outPath} (${outputCode.length} bytes).`);
