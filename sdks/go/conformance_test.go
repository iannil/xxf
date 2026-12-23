package xxf

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

type conformanceVectors struct {
	SessionKeys struct {
		IssueCases []struct {
			Name         string           `json:"name"`
			ServerSecret string           `json:"serverSecret"`
			AppKey       string           `json:"appKey"`
			Nc           string           `json:"nc"`
			WindowMs     int64            `json:"windowMs"`
			Now          int64            `json:"now"`
			Expected     IssuedSessionKey `json:"expected"`
		} `json:"issueCases"`
		MalformedKids []string `json:"malformedKids"`
	} `json:"sessionKeys"`
	Tokens []struct {
		Name    string         `json:"name"`
		Token   string         `json:"token"`
		Keys    any            `json:"keys"`
		Options map[string]any `json:"options"`
		Expected struct {
			Valid         bool   `json:"valid"`
			Kind          string `json:"kind"`
			KeyID         string `json:"keyId"`
			SaltHex       string `json:"saltHex"`
			MacHex        string `json:"macHex"`
			CRC32Hex      string `json:"crc32Hex"`
			ErrorContains string `json:"errorContains"`
		} `json:"expected"`
	} `json:"tokens"`
	Headers []struct {
		Name    string         `json:"name"`
		Headers map[string]any `json:"headers"`
		Keys    any            `json:"keys"`
		Options map[string]any `json:"options"`
		Expected struct {
			Valid              bool                   `json:"valid"`
			UID                string                 `json:"uid"`
			PersistedUID       *string                `json:"persistedUid"`
			UIDDrifted         *bool                  `json:"uidDrifted"`
			Scene              string                 `json:"scene"`
			AppKey             string                 `json:"appKey"`
			KeyID              string                 `json:"keyId"`
			HttpConsistency    *HttpConsistencyReport `json:"httpConsistency"`
			Verdict            *struct {
				Label    string   `json:"label"`
				BotScore int      `json:"botScore"`
				Codes    []string `json:"codes"`
			} `json:"verdict"`
			ServerSliderReport *struct {
				DistanceX  float64  `json:"distanceX"`
				Completed  bool     `json:"completed"`
				HumanScore int      `json:"humanScore"`
				Anomalies  []string `json:"anomalies"`
			} `json:"serverSliderReport"`
			ErrorContains string `json:"errorContains"`
		} `json:"expected"`
	} `json:"headers"`
	Fingerprints []struct {
		Name     string                `json:"name"`
		FpA      map[string]string     `json:"fpA"`
		FpB      map[string]string     `json:"fpB"`
		Expected FingerprintComparison `json:"expected"`
	} `json:"fingerprints"`
	Risk []struct {
		Name              string   `json:"name"`
		Mask              float64  `json:"mask"`
		Codes             []string `json:"codes"`
		TeleportCount     int      `json:"teleportCount"`
		ExpectedMaskCodes []string `json:"expectedMaskCodes"`
		ExpectedVerdict   struct {
			Label    string   `json:"label"`
			BotScore int      `json:"botScore"`
			Codes    []string `json:"codes"`
		} `json:"expectedVerdict"`
	} `json:"risk"`
}

func loadCandidates(raw any) []KeyCandidate {
	switch k := raw.(type) {
	case string:
		return KeyList(k)
	case []any:
		list := make([]string, 0, len(k))
		for _, item := range k {
			if s, ok := item.(string); ok {
				list = append(list, s)
			}
		}
		return KeyList(list...)
	case map[string]any:
		m := make(map[string]string, len(k))
		for id, val := range k {
			if s, ok := val.(string); ok {
				m[id] = s
			}
		}
		return KeyMap(m)
	default:
		return nil
	}
}

func toHeadersMap(raw map[string]any) map[string][]string {
	out := make(map[string][]string, len(raw))
	for k, v := range raw {
		switch val := v.(type) {
		case string:
			out[k] = []string{val}
		case []any:
			arr := make([]string, 0, len(val))
			for _, item := range val {
				if s, ok := item.(string); ok {
					arr = append(arr, s)
				}
			}
			out[k] = arr
		}
	}
	return out
}

func TestConformanceVectors(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "tests", "conformance", "vectors.json"))
	if err != nil {
		t.Fatalf("read vectors.json: %v", err)
	}
	var v conformanceVectors
	if err := json.Unmarshal(data, &v); err != nil {
		t.Fatalf("parse vectors.json: %v", err)
	}

	t.Run("sessionKeys", func(t *testing.T) {
		for _, sc := range v.SessionKeys.IssueCases {
			got, err := IssueSessionKey(sc.ServerSecret, sc.AppKey, sc.Nc, sc.WindowMs, sc.Now)
			if err != nil {
				t.Fatalf("%s: unexpected error: %v", sc.Name, err)
			}
			if got != sc.Expected {
				t.Errorf("%s: got %+v, want %+v", sc.Name, got, sc.Expected)
			}
			derived, err := DeriveSessionKey(sc.ServerSecret, sc.Expected.Kid)
			if err != nil || derived != sc.Expected.SessionKey {
				t.Errorf("%s: derive mismatch got=%s err=%v want=%s", sc.Name, derived, err, sc.Expected.SessionKey)
			}
			parsed, ok := ParseSessionKid(sc.Expected.Kid)
			if !ok || parsed.AppKey != sc.AppKey || parsed.Nc != sc.Nc || parsed.WindowStart != sc.Expected.WindowStart {
				t.Errorf("%s: parse mismatch got=%+v ok=%v", sc.Name, parsed, ok)
			}
		}
		for _, bad := range v.SessionKeys.MalformedKids {
			if parsed, ok := ParseSessionKid(bad); ok {
				t.Errorf("malformed kid %q unexpectedly parsed as %+v", bad, parsed)
			}
		}
	})

	t.Run("tokens", func(t *testing.T) {
		for _, tc := range v.Tokens {
			opts := DecodeOptions{}
			if n, ok := tc.Options["maxTokenBytes"].(float64); ok {
				opts.MaxTokenBytes = int(n)
			}
			if n, ok := tc.Options["maxAgeMs"].(float64); ok {
				val := int64(n)
				opts.MaxAgeMs = &val
			}
			if n, ok := tc.Options["nowMs"].(float64); ok {
				val := int64(n)
				opts.NowMs = &val
			}
			if n, ok := tc.Options["clockSkewMs"].(float64); ok {
				val := int64(n)
				opts.ClockSkewMs = &val
			}
			if s, ok := tc.Options["expectedKind"].(string); ok {
				opts.ExpectedKinds = []string{s}
			}
			if s, ok := tc.Options["expectedScene"].(string); ok {
				opts.ExpectedScenes = []string{s}
			}
			if s, ok := tc.Options["expectedAppKey"].(string); ok {
				val := s
				opts.ExpectedAppKey = &val
			}
			if s, ok := tc.Options["expectedChallenge"].(string); ok {
				val := s
				opts.ExpectedChallenge = &val
			}
			if s, ok := tc.Options["expectedBind"].(string); ok {
				val := s
				opts.ExpectedBind = &val
			}
			if b, ok := tc.Options["replayCheck"].(bool); ok && b {
				opts.ConsumeNonce = func(string, int64) (bool, error) { return true, nil }
			}
			if arr, ok := tc.Options["replaySeen"].([]any); ok {
				seen := map[string]bool{}
				for _, item := range arr {
					if s, ok := item.(string); ok {
						seen[s] = true
					}
				}
				opts.ConsumeNonce = func(nc string, _ int64) (bool, error) {
					if seen[nc] {
						return false, nil
					}
					seen[nc] = true
					return true, nil
				}
			}

			got := DecodeToken(tc.Token, loadCandidates(tc.Keys), opts)
			if got.Valid != tc.Expected.Valid {
				t.Errorf("%s: valid=%v (err=%q), want %v", tc.Name, got.Valid, got.Error, tc.Expected.Valid)
				continue
			}
			if !tc.Expected.Valid {
				if !strings.Contains(got.Error, tc.Expected.ErrorContains) {
					t.Errorf("%s: error=%q missing substring %q", tc.Name, got.Error, tc.Expected.ErrorContains)
				}
				continue
			}
			if got.Kind != tc.Expected.Kind || got.SaltHex != tc.Expected.SaltHex || got.MacHex != tc.Expected.MacHex || got.CRC32Hex != tc.Expected.CRC32Hex {
				t.Errorf("%s: mismatch got=%+v want=%+v", tc.Name, got, tc.Expected)
			}
			if tc.Expected.KeyID != "" && got.KeyID != tc.Expected.KeyID {
				t.Errorf("%s: keyId=%q want %q", tc.Name, got.KeyID, tc.Expected.KeyID)
			}
		}
	})

	t.Run("headers", func(t *testing.T) {
		for _, hc := range v.Headers {
			opts := VerifyOptions{}
			if n, ok := hc.Options["maxAgeMs"].(float64); ok {
				val := int64(n)
				opts.MaxAgeMs = &val
			}
			if n, ok := hc.Options["nowMs"].(float64); ok {
				val := int64(n)
				opts.NowMs = &val
			}
			if n, ok := hc.Options["maxHeaderDriftMs"].(float64); ok {
				val := int64(n)
				opts.MaxHeaderDriftMs = &val
			}
			if s, ok := hc.Options["expectedAppKey"].(string); ok {
				val := s
				opts.ExpectedAppKey = &val
			}
			if s, ok := hc.Options["expectedScene"].(string); ok {
				opts.ExpectedScenes = []string{s}
			}
			if s, ok := hc.Options["expectedChallenge"].(string); ok {
				val := s
				opts.ExpectedChallenge = &val
			}
			if s, ok := hc.Options["expectedBind"].(string); ok {
				val := s
				opts.ExpectedBind = &val
			}
			if b, ok := hc.Options["requireUid"].(bool); ok {
				opts.RequireUid = b
			}
			if b, ok := hc.Options["requireBehavior"].(bool); ok {
				opts.RequireBehavior = b
			}
			if arr, ok := hc.Options["requiredCollectors"].([]any); ok {
				for _, item := range arr {
					if s, ok := item.(string); ok {
						opts.RequiredCollectors = append(opts.RequiredCollectors, s)
					}
				}
			}
			if ds, ok := hc.Options["deriveSession"].(map[string]any); ok {
				dso := &DeriveSessionOptions{}
				dso.ServerSecret, _ = ds["serverSecret"].(string)
				if wm, ok := ds["windowMs"].(float64); ok {
					dso.WindowMs = int64(wm)
				}
				if sm, ok := ds["skewMs"].(float64); ok {
					val := int64(sm)
					dso.SkewMs = &val
				}
				opts.DeriveSession = dso
			}

			got := VerifyRiskHeaders(toHeadersMap(hc.Headers), loadCandidates(hc.Keys), opts)
			if got.Valid != hc.Expected.Valid {
				t.Errorf("%s: valid=%v (err=%q), want %v", hc.Name, got.Valid, got.Error, hc.Expected.Valid)
				continue
			}
			if !hc.Expected.Valid {
				if !strings.Contains(got.Error, hc.Expected.ErrorContains) {
					t.Errorf("%s: error=%q missing %q", hc.Name, got.Error, hc.Expected.ErrorContains)
				}
				continue
			}
			if got.UID != hc.Expected.UID || got.Scene != hc.Expected.Scene || got.AppKey != hc.Expected.AppKey {
				t.Errorf("%s: identity mismatch got=(%s,%s,%s)", hc.Name, got.UID, got.Scene, got.AppKey)
			}
			if hc.Expected.KeyID != "" && got.KeyID != hc.Expected.KeyID {
				t.Errorf("%s: keyId=%q want %q", hc.Name, got.KeyID, hc.Expected.KeyID)
			}
			if hc.Expected.UIDDrifted != nil {
				if got.UIDDrifted == nil || *got.UIDDrifted != *hc.Expected.UIDDrifted {
					t.Errorf("%s: uidDrifted=%v want %v", hc.Name, got.UIDDrifted, *hc.Expected.UIDDrifted)
				}
			}
			if !reflect.DeepEqual(got.HttpConsistency, hc.Expected.HttpConsistency) {
				t.Errorf("%s: httpConsistency got=%+v want=%+v", hc.Name, got.HttpConsistency, hc.Expected.HttpConsistency)
			}
			if got.Verdict.Label != hc.Expected.Verdict.Label ||
				got.Verdict.BotScore != hc.Expected.Verdict.BotScore ||
				!reflect.DeepEqual(got.Verdict.Codes, hc.Expected.Verdict.Codes) {
				t.Errorf("%s: verdict got=(%s,%d,%v) want=%+v", hc.Name, got.Verdict.Label, got.Verdict.BotScore, got.Verdict.Codes, *hc.Expected.Verdict)
			}
			if hc.Expected.ServerSliderReport != nil {
				if got.ServerSliderReport == nil {
					t.Errorf("%s: expected serverSliderReport, got nil", hc.Name)
				} else if got.ServerSliderReport.DistanceX != hc.Expected.ServerSliderReport.DistanceX ||
					got.ServerSliderReport.Completed != hc.Expected.ServerSliderReport.Completed ||
					got.ServerSliderReport.HumanScore != hc.Expected.ServerSliderReport.HumanScore ||
					!reflect.DeepEqual(got.ServerSliderReport.Anomalies, hc.Expected.ServerSliderReport.Anomalies) {
					t.Errorf("%s: slider got=%+v want=%+v", hc.Name, got.ServerSliderReport, hc.Expected.ServerSliderReport)
				}
			}
		}
	})

	t.Run("fingerprints", func(t *testing.T) {
		for _, fc := range v.Fingerprints {
			got := CompareFingerprints(fc.FpA, fc.FpB, nil)
			if !reflect.DeepEqual(got, fc.Expected) {
				t.Errorf("%s: got=%+v want=%+v", fc.Name, got, fc.Expected)
			}
		}
	})

	t.Run("risk", func(t *testing.T) {
		for _, rc := range v.Risk {
			gotMask := AutomationMaskToCodes(rc.Mask)
			if !reflect.DeepEqual(gotMask, rc.ExpectedMaskCodes) {
				t.Errorf("%s: maskCodes got=%v want=%v", rc.Name, gotMask, rc.ExpectedMaskCodes)
			}
			merged := append([]string{}, gotMask...)
			merged = append(merged, rc.Codes...)
			got := EvaluateRiskFromCodes(merged, RiskPolicy{}, rc.TeleportCount)
			if got.Label != rc.ExpectedVerdict.Label ||
				got.BotScore != rc.ExpectedVerdict.BotScore ||
				!reflect.DeepEqual(got.Codes, rc.ExpectedVerdict.Codes) {
				t.Errorf("%s: verdict got=(%s,%d,%v) want=%+v", rc.Name, got.Label, got.BotScore, got.Codes, rc.ExpectedVerdict)
			}
		}
	})

	t.Run("regressions", func(t *testing.T) {
		for _, bad := range []string{"AA.².AA", "AA..AA", "AA.+123.AA", "AA.-1.AA", "AA. 123.AA", "AA.9007199254740992.AA"} {
			if got, ok := ParseSessionKid(bad); ok {
				t.Errorf("ParseSessionKid(%q) unexpectedly succeeded: %+v", bad, got)
			}
		}
		tc := v.Tokens[0]
		dupOK := VerifyRiskHeaders(map[string][]string{"XXF-UA": {tc.Token, "  " + tc.Token + "  "}}, loadCandidates(tc.Keys), VerifyOptions{})
		if !dupOK.Valid {
			t.Errorf("duplicate identical header should pass, got error: %s", dupOK.Error)
		}
	})
}
