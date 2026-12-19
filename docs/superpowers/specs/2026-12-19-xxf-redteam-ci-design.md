# XXF — Real Red-Team Browser CI Specification (v1.0)

**Date**: 2026-12-19
**Project**: `/Users/rong.zhu/Code/zhurong/xxf`
**Status**: Approved Design (Pending Implementation)

---

## 1. Goal & Scope

Add a real-browser red-team verification gate (`npm run redteam:browsers`) that drives the **obfuscated production bundle** (`dist/obfuscated/xxf.min.js`) with genuine Playwright/CDP automation across 6 adversarial scenarios + 1 humanized control, asserting layered verdicts (environment / cross-collector / behavioral kinematics) and closing the client→server loop with live `verifyRiskHeaders` + slider trail re-evaluation.

The gate validates the project headline claim — "catches stealth AI agents" — against the *actual tools* adversaries use, continuously in CI, instead of only against hand-built synthetic event streams.

### In Scope
- Single self-contained script `scripts/redteam-browser.mjs` (harness HTML template + static server + scenario registry + assertion engine + JSON report), following `scripts/e2e-browser.mjs` conventions.
- Chromium-only red teaming via Playwright high-level API and raw CDP (`Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `Input.insertText`, `Runtime.enable`).
- Layered assertions: attack scenarios must reach a verdict threshold with required behavioral (`bh.*`) / slider (`sl.*`) / automation (`auto.*`) codes present; the humanized control must produce **zero** `bh.*`/`sl.*` codes and must not be labeled BOT.
- Scenario 6 closes the server loop: compact headers captured from the live page are verified in Node with `verifyRiskHeaders`; `serverSliderReport` must reproduce ≥1 `sl.*` code from the real injected trail.
- Deterministic seeded humanizer (mulberry32 seeded per scenario id) for reproducible runs.
- `--calibrate` maintenance mode: prints expected vs observed code tables, never fails.
- New CI job `redteam` (ubuntu-latest, Chromium, ad-hoc Playwright install) uploading `dist/redteam-report.json` as an artifact.
- README updates: one Verification Gates row, one benchmark table row, one positioning sentence ("red-team validated against real Playwright/CDP automation").

### Out of Scope
- Firefox/WebKit red teaming (CDP is Chromium-specific; threat model in README targets Chromium WebViews). Left as a future extension.
- xvfb/headful control runs (future iteration; the scenario registry makes adding one trivial).
- Driving the demo lab UI — the lab keeps its interactive-lab role with its simulated noise bots; the red team uses a dedicated harness so real automation input never mixes with demo simulators.
- Any change to SDK source, `RiskPolicy` weights, or reason codes. This gate is a detection *consumer*; if calibration exposes a threshold problem, that is a separate, explicit change.
- New dependencies. Playwright stays ad-hoc (`npm install --no-save --no-package-lock`), never in `package.json`; the zero-runtime-dependency positioning is untouched.

## 2. Evidence Layering

| Gate | Input | Runs against | Claim |
|---|---|---|---|
| `bench:detection` | synthetic event streams | source-level | fast policy regression; TPR/FPR matrix (0% FPR / 100% TPR on 24 profiles) |
| `e2e:browsers` | benign real users (desktop + touch) | obfuscated bundle | production-bundle integrity + benign touch/autofill invariants |
| `redteam:browsers` **(new)** | real automation attacks + humanized control | obfuscated bundle | TPR against real tools; kinematics layer immune to humanized CDP input; client→server loop holds on real trails |

## 3. Architecture & File Layout

`scripts/redteam-browser.mjs` — single file, five internal sections:

```text
1. REDTEAM_HTML          self-contained harness page template string
2. static server         node:http serving /obfuscated/xxf.min.js from dist/ (e2e pattern)
3. scenario registry     7 scenario specs + CDP injection helpers + seeded humanizer
4. assertion engine      declarative checks (verdict ladder, code subsets/prefix bans, server asserts)
5. runner                browser lifecycle, stabilization waits, report, exit codes
```

Node side imports `verifyRiskHeaders` and `DEFAULT_SECRET_KEY` from `dist/sdk/xxf.es.js` (the same isomorphic pure-TS artifact the e2e page imports; works in Node directly).

## 4. Harness Page

- `<head>` sets `window.__XXF_OPTIONS__ = { exposeSnapshotOnFacade: true }` **before** loading `/obfuscated/xxf.min.js` (e2e pattern). The SDK auto-mounts `__xxfModule` with the default build secret.
- Fixed-geometry elements, designed to make kinematics signals distinguishable:
  - `#rt-slider-track` / `#rt-slider-thumb` — slider drag target
  - `#rt-form-name` — text input for `fill()` / CDP `insertText` / CDP key injection
  - `#rt-btn` — click target, large enough to distinguish exact-center vs off-center clicks
  - `#rt-scroll` — scrollable container
- `window.__RT_API__ = { getSnapshot(), headers(scene, { challenge, bind }), waitSettled(maxMs) }`.
  `waitSettled` resolves when all 11 collectors have left `pending` (10 s cap), mirroring e2e logic.
- Node drives the page via `page.evaluate`; each scenario gets a fresh challenge nonce; no query-param state.

## 5. Scenario Matrix

Common flow per scenario: fresh browser context → goto harness → `waitSettled` → inject input → wait for behavior counters to stabilize (two consecutive identical snapshot reads, 3 s cap) → read verdict/behavior (capture headers for scenario 6) → assert → close context. One browser launch; contexts run sequentially.

Verdict severity ladder for assertions: `HUMAN < SUSPICIOUS < BOT_OR_AI`.

| # | id | Injection (all real automation) | Verdict assertion | requiredCodes (subset) | softCodes (logged, never fail) |
|---|---|---|---|---|---|
| 1 | `raw-playwright` | Playwright high-level API: `click()` / `fill()` / `dragTo()` | exactly `BOT_OR_AI` | `auto.webdriver`, `bh.cursor_teleport`, `bh.center_clicks` | `bh.zero_hover_dwell`, `bh.no_approach_once` |
| 2 | `stealth-patched` | init-script stealth recipe: webdriver=undefined, plugins/languages/chrome spoof, WebGL vendor/renderer spoof, `Function.prototype.toString` native-code spoofing | at least `SUSPICIOUS` (never clean) | `bh.cursor_teleport`, `bh.center_clicks` | `auto.tostring_tamper` (patch-quality dependent) |
| 3 | `cdp-agent` | raw CDP: `Runtime.enable` + `Input.dispatchMouseEvent` single-hop moves + exact-center clicks, no `movementX/Y` | exactly `BOT_OR_AI` | `auto.cdp_runtime`, `bh.center_clicks` | `bh.zero_movement`, `bh.low_pointer_entropy` |
| 4 | `computer-use` | CDP interpolated linear moves *with approach* + ≤5 ms press/release holds + exact-center clicks + uniform-dt slider drag | at least `SUSPICIOUS` | `bh.short_click_hold`, `bh.center_clicks` | `sl.uniform_dt`, `sl.no_approach`, `bh.low_pointer_entropy` |
| 5 | `form-filler` | `fill()` (CDP insertText path) + raw `Input.insertText` + zero-hold uniform-cadence `Input.dispatchKeyEvent` runs | at least `SUSPICIOUS` | `bh.synthetic_input` | `bh.zero_key_hold`, `bh.uniform_key_cadence` |
| 6 | `slider-evasion` | CDP slider drag: linear X + alternating white-noise Y, uniform dt schedule (bench Attack 6 live) | client at least `SUSPICIOUS` **and** server assert | `sl.uniform_dt` | `sl.synthetic_trail`, `sl.zero_movement` |
| C | `humanized-bezier` | seeded humanizer (§5.1) | ~~never `BOT_OR_AI`~~ — see recalibration note below | — `forbiddenCodePrefixes: ['bh.', 'sl.']` | — |

> **Recalibrated 2026-12-19 (post-v1.2 merge):** v1.2 hardened the environment layer — new `auto.proto_hook` detects the stealth recipe's own prototype hooks and `auto.headless_ua` got stricter — so a stealth-patched headless env now saturates the score to `BOT_OR_AI` on environment codes alone, before any behavior is observed. Control C's `never BOT_OR_AI` verdict assertion became environment-driven (unreachable for any headless automation) and was removed per the plan's pattern-fragile demotion rule. The control's actual claim is unchanged and still enforced: **zero `bh.*`/`sl.*` codes** — humanlike input keeps the *behavior* layer silent. Verified on the merged v1.2 tree (both calibrate runs observed exactly `auto.headless_ua` + `auto.proto_hook`, no behavioral codes).

Scenario-specific notes:

- **Scenario 2** proves the layered claim: environment spoofing alone does not pass — the kinematics layer is independent of environment patching. Whether `auto.tostring_tamper` fires depends on spoof quality and is deliberately soft.
- **Scenario 6 server assert**: capture `__RT_API__.headers('checkout', { challenge, bind: 'POST:/api/checkout' })` from the page; in Node run `verifyRiskHeaders(headers, [DEFAULT_SECRET_KEY], { expectedScene: 'checkout', expectedChallenge, expectedBind: 'POST:/api/checkout', requireBehavior: true, maxAgeMs: 60_000, consumeNonce })`; assert `serverSliderReport` reproduces ≥1 `sl.*` code consistent with the injected trail. This is the first end-to-end validation of the signed-header + trail-re-eval claim on real input.

### 5.1 Humanizer (scenario C, ~40 lines inline)

- Cubic-Bezier paths from current point to target with slight overshoot and correction.
- Step timing jittered 12–24 ms (seeded RNG).
- Tremor: small sinusoid + bounded random walk on Y.
- Hover pauses 150–500 ms before clicks; clicks at 30–60% offset from element center.
- Typing via `Input.dispatchKeyEvent` with 80–220 ms variable holds and variable inter-key cadence (no `fill()`, no `insertText`).
- Scrolling via real `Input.dispatchMouseEvent` `mouseWheel` events.
- Slider: eased variable-speed drag with non-uniform dt.
- RNG: mulberry32 seeded with the scenario id (`seed = fnv1a(scenarioId)`), so every run is bit-reproducible.

## 6. Assertion Model

Declarative scenario spec; the engine performs exactly these check types:

```js
{
  id: 'cdp-agent',
  expectedVerdict: { atLeast: 'BOT_OR_AI' },   // ladder check; or { never: 'BOT_OR_AI' } for C
  requiredCodes: ['auto.cdp_runtime', 'bh.center_clicks'],  // subset of snapshot verdict codes
  softCodes: ['bh.zero_movement'],              // recorded in report, never fail
  forbiddenCodePrefixes: null,                  // ['bh.', 'sl.'] for scenario C
  server: null,                                 // scenario 6: { scene, bind, requireBehavior, assert(report) }
}
```

- `requiredCodes` contains only high-confidence, kinematics-*semantic* codes (teleport / center-click / short-hold level) — never exact counts, never event-index assumptions.
- Report: terminal table (scenario | label | botScore | codes | server | PASS/FAIL) + `dist/redteam-report.json` (per-scenario snapshot digest, observed codes, expected vs actual, Chromium + Playwright versions, timings). Exit 1 on any scenario failure.
- `--calibrate`: run all scenarios, print expected vs observed code tables, always exit 0 (maintenance mode).
- requiredCodes are locked during implementation via a calibration run; soft codes observed on every run may be promoted to required in the same change that records the calibration.

## 7. CI Integration

```yaml
redteam:
  needs: verify
  runs-on: ubuntu-latest
  steps:
    - checkout / setup-node 22 / npm ci
    - run: npm run build:all -- --clean
    - run: npm install --no-save --no-package-lock playwright
    - run: npx playwright install --with-deps chromium
    - run: npm run redteam:browsers
    - upload dist/redteam-report.json (actions/upload-artifact, if: always())
```

- New npm script: `"redteam:browsers": "node scripts/redteam-browser.mjs"`.
- `prepublishOnly` is **unchanged** (local gate must not require Playwright).
- README: add one Verification Gates row, one Verified Benchmarks row, and one positioning sentence in the intro block noting red-team validation against real Playwright/CDP automation.

## 8. Flake Prevention & Error Handling

- Determinism: `waitSettled` (10 s cap) + post-injection stabilization poll — the full `BehaviorSummary` serializes identically on two consecutive reads taken ≥100 ms apart (3 s overall cap). No fixed sleeps.
- Isolation: fresh browser context + fresh challenge nonce per scenario; sequential execution within one browser launch.
- Per-scenario 30 s timeout guard; on failure, print scenario id + expected vs actual JSON + snapshot verdict/behavior digest.
- `dist/` missing → instructive error ("run `npm run build:all -- --clean` first").
- Playwright not installed → error with install hint (mirrors the e2e script's message).

## 9. Risks & Calibration Items

1. **movementX/Y semantics of live CDP dispatch are unverified** — bench models zero movement; real Chromium may synthesize deltas. Calibration decides whether scenario 3 keeps `bh.zero_movement` as required or moves it to soft.
2. **Humanizer v1 may trip an unintended kinematics code** — tune until scenario C is clean. This boundary is itself a validity test of the SDK's kinematics thresholds; if the humanizer cannot be made clean without abandoning realism, that finding is reported and escalated as a policy question, not silently absorbed.
3. **Floating Playwright versions may change default move stepping** — assertions stay at kinematics semantics (teleport/center/short-hold) rather than exact event geometry, and `--calibrate` is the maintenance tool.
4. **Headless environment noise** — headless Chromium fires `auto.headless_ua` / `xcol.gpu_os_mismatch` (SwiftShader) in every scenario including C. The layered assertion model is designed around this: environment codes are never forbidden in attack scenarios, and C forbids only behavioral/slider codes and the BOT label.

## 10. Verification Gate Update

New gate command (requires built dist + local Playwright Chromium):

```bash
npm run redteam:browsers           # strict gate (exit 1 on failure)
npm run redteam:browsers -- --calibrate   # maintenance: print code tables, never fails
```
