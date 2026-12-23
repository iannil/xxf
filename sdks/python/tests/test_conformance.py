import json
import sys
import unittest
from pathlib import Path

SDK_ROOT = Path(__file__).resolve().parents[1]
VECTORS_PATH = SDK_ROOT.parents[1] / "tests" / "conformance" / "vectors.json"
sys.path.insert(0, str(SDK_ROOT))

from xxf_server import (  # noqa: E402
    automation_mask_to_codes,
    compare_fingerprints,
    decode_token,
    derive_session_key,
    evaluate_risk_from_codes,
    issue_session_key,
    parse_session_kid,
    verify_risk_headers,
)


class ConformanceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.vectors = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))

    def test_session_keys(self) -> None:
        for sc in self.vectors["sessionKeys"]["issueCases"]:
            with self.subTest(sc["name"]):
                got = issue_session_key(
                    sc["serverSecret"], sc["appKey"], sc["nc"], sc["windowMs"], sc["now"]
                )
                self.assertEqual(got, sc["expected"])
                self.assertEqual(derive_session_key(sc["serverSecret"], got["kid"]), got["sessionKey"])
                self.assertEqual(
                    parse_session_kid(got["kid"]),
                    {"appKey": sc["appKey"], "windowStart": got["windowStart"], "nc": sc["nc"]},
                )
        for bad in self.vectors["sessionKeys"]["malformedKids"]:
            with self.subTest(bad=bad):
                self.assertIsNone(parse_session_kid(bad))

    def test_tokens(self) -> None:
        for tc in self.vectors["tokens"]:
            with self.subTest(tc["name"]):
                raw_opts = tc["options"]
                kwargs = {}
                if "maxTokenBytes" in raw_opts:
                    kwargs["max_token_bytes"] = raw_opts["maxTokenBytes"]
                if "maxAgeMs" in raw_opts:
                    kwargs["max_age_ms"] = raw_opts["maxAgeMs"]
                if "nowMs" in raw_opts:
                    kwargs["now_ms"] = raw_opts["nowMs"]
                if "clockSkewMs" in raw_opts:
                    kwargs["clock_skew_ms"] = raw_opts["clockSkewMs"]
                if "expectedKind" in raw_opts:
                    kwargs["expected_kind"] = raw_opts["expectedKind"]
                if "expectedScene" in raw_opts:
                    kwargs["expected_scene"] = raw_opts["expectedScene"]
                if "expectedAppKey" in raw_opts:
                    kwargs["expected_app_key"] = raw_opts["expectedAppKey"]
                if "expectedChallenge" in raw_opts:
                    kwargs["expected_challenge"] = raw_opts["expectedChallenge"]
                if "expectedBind" in raw_opts:
                    kwargs["expected_bind"] = raw_opts["expectedBind"]
                if raw_opts.get("replayCheck"):
                    kwargs["consume_nonce"] = lambda _nc, _ttl: True
                elif "replaySeen" in raw_opts:
                    seen = set(raw_opts["replaySeen"])

                    def _consume(nc: str, _ttl, s=seen) -> bool:
                        if nc in s:
                            return False
                        s.add(nc)
                        return True

                    kwargs["consume_nonce"] = _consume

                got = decode_token(tc["token"], tc["keys"], **kwargs)
                exp = tc["expected"]
                self.assertEqual(got["valid"], exp["valid"])
                if not exp["valid"]:
                    self.assertIn(exp["errorContains"], got.get("error", ""))
                else:
                    self.assertEqual(got["kind"], exp["kind"])
                    if "keyId" in exp:
                        self.assertEqual(got.get("keyId"), exp["keyId"])
                    self.assertEqual(got["saltHex"], exp["saltHex"])
                    self.assertEqual(got["macHex"], exp["macHex"])
                    self.assertEqual(got["crc32Hex"], exp["crc32Hex"])

    def test_headers(self) -> None:
        for hc in self.vectors["headers"]:
            with self.subTest(hc["name"]):
                raw_opts = hc["options"]
                kwargs = {}
                mapping = {
                    "maxAgeMs": "max_age_ms",
                    "nowMs": "now_ms",
                    "maxHeaderDriftMs": "max_header_drift_ms",
                    "expectedAppKey": "expected_app_key",
                    "expectedScene": "expected_scene",
                    "expectedChallenge": "expected_challenge",
                    "expectedBind": "expected_bind",
                    "requireUid": "require_uid",
                    "requireBehavior": "require_behavior",
                    "requiredCollectors": "required_collectors",
                    "deriveSession": "derive_session",
                }
                for js_k, py_k in mapping.items():
                    if js_k in raw_opts:
                        kwargs[py_k] = raw_opts[js_k]

                got = verify_risk_headers(hc["headers"], hc["keys"], **kwargs)
                exp = hc["expected"]
                self.assertEqual(got["valid"], exp["valid"], got.get("error"))
                if not exp["valid"]:
                    self.assertIn(exp["errorContains"], got.get("error", ""))
                    continue
                self.assertEqual(got["uid"], exp["uid"])
                self.assertEqual(got["scene"], exp["scene"])
                self.assertEqual(got["appKey"], exp["appKey"])
                if "keyId" in exp:
                    self.assertEqual(got.get("keyId"), exp["keyId"])
                if "uidDrifted" in exp:
                    self.assertEqual(got.get("uidDrifted"), exp["uidDrifted"])
                if "persistedUid" in exp:
                    self.assertEqual(got.get("persistedUid"), exp["persistedUid"])
                self.assertEqual(got["httpConsistency"], exp["httpConsistency"])
                self.assertEqual(
                    {"label": got["verdict"]["label"], "botScore": got["verdict"]["botScore"], "codes": got["verdict"]["codes"]},
                    exp["verdict"],
                )
                if "serverSliderReport" in exp:
                    sl = got["serverSliderReport"]
                    self.assertEqual(
                        {
                            "distanceX": sl["distanceX"],
                            "completed": sl["completed"],
                            "humanScore": sl["humanScore"],
                            "anomalies": sl["anomalies"],
                        },
                        exp["serverSliderReport"],
                    )

    def test_fingerprints(self) -> None:
        for fc in self.vectors["fingerprints"]:
            with self.subTest(fc["name"]):
                self.assertEqual(compare_fingerprints(fc["fpA"], fc["fpB"]), fc["expected"])

    def test_risk(self) -> None:
        for rc in self.vectors["risk"]:
            with self.subTest(rc["name"]):
                mask_codes = automation_mask_to_codes(rc["mask"])
                self.assertEqual(mask_codes, rc["expectedMaskCodes"])
                merged = list(dict.fromkeys(mask_codes + rc["codes"]))
                verdict = evaluate_risk_from_codes(merged, teleport_count=rc["teleportCount"])
                self.assertEqual(
                    {"label": verdict["label"], "botScore": verdict["botScore"], "codes": verdict["codes"]},
                    rc["expectedVerdict"],
                )

    def test_regressions(self) -> None:
        # Unicode digits, empty, leading sign, and > MAX_SAFE_INT must return None (never raise)
        for bad in ("AA.².AA", "AA.١٢٣.AA", "AA..AA", "AA.+123.AA", "AA.-1.AA", "AA.9007199254740992.AA"):
            with self.subTest(bad_kid=bad):
                self.assertIsNone(parse_session_kid(bad))

        # consume_nonce exception must fail closed
        tc = self.vectors["tokens"][0]

        def _boom(_nc: str, _ttl) -> bool:
            raise RuntimeError("redis down")

        got = decode_token(tc["token"], tc["keys"], consume_nonce=_boom)
        self.assertFalse(got["valid"])
        self.assertIn("Nonce store error", got["error"])

        # Duplicate identical risk headers (with whitespace & case variation) must pass
        ua = tc["token"]
        dup_ok = verify_risk_headers({"XXF-UA": [ua, f"  {ua}  "]}, tc["keys"])
        self.assertTrue(dup_ok["valid"], dup_ok.get("error"))


if __name__ == "__main__":
    unittest.main()
