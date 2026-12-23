import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  automationMaskToCodes,
  compareFingerprints,
  decodeToken,
  deriveSessionKey,
  evaluateRiskFromCodes,
  issueSessionKey,
  parseSessionKid,
  verifyRiskHeaders
} from '../src/sdk/server';

const vectors = JSON.parse(readFileSync(resolve(__dirname, 'conformance/vectors.json'), 'utf8'));

describe('cross-language conformance vectors stay in sync with TS server SDK', () => {
  it('sessionKeys: issue / derive / parse match vectors', () => {
    for (const sc of vectors.sessionKeys.issueCases) {
      const issued = issueSessionKey({
        serverSecret: sc.serverSecret,
        appKey: sc.appKey,
        nc: sc.nc,
        windowMs: sc.windowMs,
        now: sc.now
      });
      expect(issued, sc.name).toEqual(sc.expected);
      expect(deriveSessionKey(sc.serverSecret, sc.expected.kid), sc.name).toBe(sc.expected.sessionKey);
      const parsed = parseSessionKid(sc.expected.kid);
      expect(parsed, sc.name).toEqual({
        appKey: sc.appKey,
        windowStart: sc.expected.windowStart,
        nc: sc.nc
      });
    }
    for (const bad of vectors.sessionKeys.malformedKids) {
      expect(parseSessionKid(bad), bad).toBeNull();
    }
  });

  it('tokens: decodeToken matches all vectors', () => {
    for (const tc of vectors.tokens) {
      const opts = { ...tc.options };
      if (opts.replayCheck) {
        delete opts.replayCheck;
        opts.consumeNonce = () => true;
      } else if (opts.replaySeen) {
        const seen = new Set<string>(opts.replaySeen);
        delete opts.replaySeen;
        opts.consumeNonce = (nc: string) => {
          if (seen.has(nc)) return false;
          seen.add(nc);
          return true;
        };
      }
      const res = decodeToken(tc.token, tc.keys, opts);
      expect(res.valid, tc.name).toBe(tc.expected.valid);
      if (tc.expected.valid) {
        expect(res.kind, tc.name).toBe(tc.expected.kind);
        if (tc.expected.keyId !== undefined) expect(res.keyId, tc.name).toBe(tc.expected.keyId);
        expect(res.saltHex, tc.name).toBe(tc.expected.saltHex);
        expect(res.macHex, tc.name).toBe(tc.expected.macHex);
        expect(res.crc32Hex, tc.name).toBe(tc.expected.crc32Hex);
      } else {
        expect(res.error ?? '', tc.name).toContain(tc.expected.errorContains);
      }
    }
  });

  it('headers: verifyRiskHeaders matches all vectors', async () => {
    for (const hc of vectors.headers) {
      const res = await verifyRiskHeaders(hc.headers, hc.keys, hc.options);
      expect(res.valid, hc.name).toBe(hc.expected.valid);
      if (!hc.expected.valid) {
        expect(res.error ?? '', hc.name).toContain(hc.expected.errorContains);
        continue;
      }
      expect(res.uid, hc.name).toBe(hc.expected.uid);
      expect(res.persistedUid, hc.name).toBe(hc.expected.persistedUid);
      expect(res.uidDrifted, hc.name).toBe(hc.expected.uidDrifted);
      expect(res.scene, hc.name).toBe(hc.expected.scene);
      expect(res.appKey, hc.name).toBe(hc.expected.appKey);
      expect(res.keyId, hc.name).toBe(hc.expected.keyId);
      expect(res.httpConsistency, hc.name).toEqual(hc.expected.httpConsistency);
      expect(
        { label: res.verdict?.label, botScore: res.verdict?.botScore, codes: res.verdict?.codes },
        hc.name
      ).toEqual(hc.expected.verdict);
      if (hc.expected.serverSliderReport) {
        expect(
          {
            distanceX: res.serverSliderReport?.distanceX,
            completed: res.serverSliderReport?.completed,
            humanScore: res.serverSliderReport?.humanScore,
            anomalies: res.serverSliderReport?.anomalies
          },
          hc.name
        ).toEqual(hc.expected.serverSliderReport);
      }
    }
  });

  it('fingerprints: compareFingerprints matches all vectors', () => {
    for (const fc of vectors.fingerprints) {
      expect(compareFingerprints(fc.fpA, fc.fpB), fc.name).toEqual(fc.expected);
    }
  });

  it('risk: automationMaskToCodes and evaluateRiskFromCodes match all vectors', () => {
    for (const rc of vectors.risk) {
      const maskCodes = automationMaskToCodes(rc.mask);
      expect(maskCodes, rc.name).toEqual(rc.expectedMaskCodes);
      const merged = Array.from(new Set([...maskCodes, ...rc.codes]));
      const verdict = evaluateRiskFromCodes(merged, {}, null, { teleportCount: rc.teleportCount });
      expect({ label: verdict.label, botScore: verdict.botScore, codes: verdict.codes }, rc.name).toEqual(rc.expectedVerdict);
    }
  });
});
