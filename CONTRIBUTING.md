# Contributing to XXF (小旋风)

Thanks for helping improve **XXF**! We keep the SDK small, auditable, and strictly zero-dependency.

## Local Setup

Requires **Node.js `>= 20`** and `npm`.

```bash
git clone https://github.com/iannil/xxf.git
cd xxf
npm install
npm run dev
```

## Contribution Rules

1. **Zero runtime dependencies**: Do not add anything to `dependencies` in `package.json`.
2. **Test every behavior change**: Add or update Vitest coverage under `tests/` (and update `scripts/bench-detection.mjs` if detection weights or rules change).
3. **Preserve formal invariants**: Keep all invariants in [docs/formal-invariants.md](./docs/formal-invariants.md) green, especially touch/Safari/autofill false-positive exemptions and fail-closed verification.
4. **Run the full release gate before opening a PR**:

```bash
npm run prepublishOnly
```

This runs `tsc --noEmit`, a clean `build:all`, `verify:obfuscated`, all Vitest suites, and `bench:detection`. CI additionally runs Node `20`/`22`/`24` and Playwright E2E across Chromium, Firefox, and WebKit.
