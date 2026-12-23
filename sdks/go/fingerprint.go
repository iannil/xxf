package xxf

import (
	"math"
	"strings"
)

var allCollectorIDs = []string{
	"navigator", "screen", "canvas", "webgl", "fonts",
	"plugins", "mediaCodecs", "webrtc", "mediaDevices", "automation", "audio",
}

// DefaultFingerprintWeights matches src/sdk/core/fingerprint.ts.
var DefaultFingerprintWeights = map[string]float64{
	"webgl":        2.0,
	"audio":        2.0,
	"canvas":       1.8,
	"fonts":        1.5,
	"navigator":    1.2,
	"mediaCodecs":  1.0,
	"screen":       0.8,
	"plugins":      0.4,
	"webrtc":       0.4,
	"mediaDevices": 0.4,
	"automation":   0.2,
}

// FingerprintComparison is the stateless device similarity report.
type FingerprintComparison struct {
	Similarity           float64  `json:"similarity"`
	ComparableCount      int      `json:"comparableCount"`
	Matched              []string `json:"matched"`
	Changed              []string `json:"changed"`
	Missing              []string `json:"missing"`
	SameDeviceLikelihood string   `json:"sameDeviceLikelihood"`
}

// CompareFingerprints computes weighted similarity between two collector hash maps.
func CompareFingerprints(fpA, fpB map[string]string, weights map[string]float64) FingerprintComparison {
	matched := []string{}
	changed := []string{}
	missing := []string{}
	var matchedWeight, totalWeight float64

	for _, id := range allCollectorIDs {
		a := strings.TrimSpace(fpA[id])
		b := strings.TrimSpace(fpB[id])
		if a == "" || b == "" {
			missing = append(missing, id)
			continue
		}
		w := DefaultFingerprintWeights[id]
		if weights != nil {
			if rawW, ok := weights[id]; ok && !math.IsNaN(rawW) && !math.IsInf(rawW, 0) && rawW >= 0 {
				w = rawW
			}
		}
		totalWeight += w
		if a == b {
			matched = append(matched, id)
			matchedWeight += w
		} else {
			changed = append(changed, id)
		}
	}

	comparableCount := len(matched) + len(changed)
	similarity := 0.0
	if totalWeight > 0 {
		similarity = roundDigits(matchedWeight/totalWeight, 4)
	}
	likelihood := "low"
	if comparableCount >= 3 && similarity >= 0.8 {
		likelihood = "high"
	} else if comparableCount >= 2 && similarity >= 0.55 {
		likelihood = "medium"
	}
	return FingerprintComparison{
		Similarity:           similarity,
		ComparableCount:      comparableCount,
		Matched:              matched,
		Changed:              changed,
		Missing:              missing,
		SameDeviceLikelihood: likelihood,
	}
}
