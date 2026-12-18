import { createBuilder } from './build.mjs';

const args = process.argv.slice(2);
const readFlag = (name) => {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('-') ? args[idx + 1] : undefined;
};
const profile = readFlag('--profile');
const builder = createBuilder();
const res = await builder.build(['obfuscated'], {
  clean: args.includes('--clean') || args.includes('--no-cache'),
  legacyObfuscator: args.includes('--legacy') || profile === 'hardened',
  secretKey: readFlag('--secret-key') ?? process.env.XXF_SECRET_KEY ?? '',
  appKey: readFlag('--app-key') ?? process.env.XXF_APP_KEY ?? '',
  keyId: readFlag('--key-id') ?? process.env.XXF_KEY_ID ?? ''
});
console.log(`[xxf] Built obfuscated bundle in ${res.durationMs}ms${res.cached ? ' (cache)' : ''}`);
