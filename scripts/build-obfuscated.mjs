import { createBuilder } from './build.mjs';

const args = process.argv.slice(2);
const builder = createBuilder();
const res = await builder.build(['obfuscated'], {
  clean: args.includes('--clean') || args.includes('--no-cache'),
  legacyObfuscator: args.includes('--legacy')
});
console.log(`[xxf] Built obfuscated bundle in ${res.durationMs}ms${res.cached ? ' (cache)' : ''}`);
