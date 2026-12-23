package xxf

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

type riskRule struct {
	weight int
	label  string
}

var riskRules = map[string]riskRule{
	"auto.webdriver":              {45, "navigator.webdriver === true"},
	"auto.headless_ua":            {40, "Headless / automation User-Agent"},
	"auto.globals":                {45, "Automation globals"},
	"auto.cdp_runtime":            {45, "CDP Runtime.enable side-channel triggered"},
	"auto.zero_outer":             {25, "Zero outer window dimensions"},
	"auto.tostring_tamper":        {30, "Function.prototype.toString tampered"},
	"auto.coarse_clock":           {5, "Coarse performance.now() clock"},
	"auto.webdriver_own_prop":     {35, "Stealth navigator.webdriver own-property override"},
	"auto.chrome_missing":         {25, "Desktop Chrome UA missing window.chrome runtime"},
	"auto.empty_languages":        {20, "Empty navigator.languages array"},
	"auto.iframe_mismatch":        {40, "Top-window vs iframe navigator mismatch"},
	"auto.proto_hook":             {35, "Native browser prototype getter/method hooked"},
	"auto.engine_ua_mismatch":     {35, "JS engine contradicts claimed browser User-Agent"},
	"xcol.software_webgl":         {20, "Software / virtual WebGL renderer"},
	"xcol.os_font_mismatch":       {22, "Claimed OS contradicts detected system fonts"},
	"xcol.mobile_touch_mismatch":  {20, "Mobile UA contradicts desktop pointer/touch hardware"},
	"xcol.screen_bounds":          {20, "Impossible screen available bounds (> physical dimensions)"},
	"xcol.fp_noise_poisoned":      {18, "Randomized Canvas/WebGL/Audio anti-fingerprint noise detected"},
	"xcol.gpu_os_mismatch":        {24, "Claimed OS contradicts WebGL GPU/driver"},
	"xcol.ua_ch_mismatch":         {24, "User-Agent contradicts platform or Client Hints"},
	"xcol.headless_peripherals":   {16, "Desktop Chrome reports zero media devices and zero plugins"},
	"xcol.http_ua_mismatch":       {28, "HTTP request headers contradict JS navigator claims"},
	"xcol.uid_drifted":            {15, "Session persistedUid differs from current device hardware UID"},
	"xcol.core_collector_missing": {20, "Required browser probe missing or failed"},
	"bh.untrusted_events":         {35, "Untrusted synthetic DOM events"},
	"bh.cursor_teleport":          {22, "Cursor teleported without path"},
	"bh.no_approach_multi":        {30, "Clicks without pointer approach"},
	"bh.no_approach_once":         {18, "Clicked without prior pointer approach (1x)"},
	"bh.center_clicks":            {28, "Exact element-center clicks"},
	"bh.zero_movement":            {30, "CDP-like pointermove: movementX/Y=0"},
	"bh.low_pointer_entropy":      {15, "Low pointer directional entropy"},
	"bh.short_click_hold":         {16, "Programmatic <=5ms click holds"},
	"bh.uniform_key_cadence":      {18, "Robotic uniform typing cadence"},
	"bh.zero_key_hold":            {20, "Synthetic near-zero key hold time"},
	"bh.synthetic_input":          {22, "DOM insertText without keydown"},
	"bh.zero_hover_dwell":         {14, "Instant clicks with near-zero hover dwell"},
	"bh.programmatic_scroll":      {14, "Programmatic scrolling without wheel/touch/key input"},
	"bh.ring_stuffing":            {15, "Press timed like approach-ring stuffing"},
	"sl.uniform_dt":               {20, "Uniform slider timing interval"},
	"sl.zero_movement":            {20, "Slider drag missing hardware movementX/Y"},
	"sl.no_approach":              {15, "Slider grabbed without pointer approach"},
	"sl.synthetic_trail":          {30, "Slider trajectory synthetic"},
}

var automationMaskCodes = []string{
	"auto.webdriver", "auto.headless_ua", "auto.zero_outer", "auto.globals",
	"auto.tostring_tamper", "auto.coarse_clock", "auto.cdp_runtime",
	"auto.webdriver_own_prop", "auto.chrome_missing", "auto.empty_languages",
	"auto.iframe_mismatch", "auto.proto_hook", "auto.engine_ua_mismatch",
}

const (
	DefaultSuspiciousThreshold = 25
	DefaultBotThreshold        = 50
)

// RiskPolicy overrides default thresholds, weights, or disabled codes.
type RiskPolicy struct {
	SuspiciousThreshold *int
	BotThreshold        *int
	Weights             map[string]float64
	DisabledCodes       []string
}

// RiskVerdict represents the scored decision.
type RiskVerdict struct {
	Label    string   `json:"label"`
	BotScore int      `json:"botScore"`
	Codes    []string `json:"codes"`
	Reasons  []string `json:"reasons"`
}

// IsRiskReasonCode reports whether code is a known XXF reason code.
func IsRiskReasonCode(code string) bool {
	_, ok := riskRules[code]
	return ok
}

// AutomationMaskToCodes expands the ua.am bitmask into ordered reason codes.
func AutomationMaskToCodes(mask float64) []string {
	if math.IsNaN(mask) || math.IsInf(mask, 0) || mask <= 0 {
		return []string{}
	}
	m := int64(mask)
	out := make([]string, 0, 4)
	for i, code := range automationMaskCodes {
		if (m & (1 << i)) != 0 {
			out = append(out, code)
		}
	}
	return out
}

func (p RiskPolicy) disabledSet() map[string]bool {
	s := make(map[string]bool, len(p.DisabledCodes))
	for _, c := range p.DisabledCodes {
		s[c] = true
	}
	return s
}

func (p RiskPolicy) weight(code string, disabled map[string]bool) float64 {
	if disabled[code] {
		return 0
	}
	if p.Weights != nil {
		if v, ok := p.Weights[code]; ok && !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 0 {
			return v
		}
	}
	return float64(riskRules[code].weight)
}

func (p RiskPolicy) verdict(score float64, codes, reasons []string) RiskVerdict {
	botScore := int(clampFloat(jsRound(score), 0, 100))
	suspTh := DefaultSuspiciousThreshold
	if p.SuspiciousThreshold != nil {
		suspTh = *p.SuspiciousThreshold
	}
	botTh := DefaultBotThreshold
	if p.BotThreshold != nil {
		botTh = *p.BotThreshold
	}
	label := "HUMAN"
	if botScore >= botTh {
		label = "BOT_OR_AI"
	} else if botScore >= suspTh {
		label = "SUSPICIOUS"
	}
	return RiskVerdict{Label: label, BotScore: botScore, Codes: codes, Reasons: reasons}
}

// EvaluateRiskFromCodes computes a RiskVerdict from a deduplicated list of reason codes.
func EvaluateRiskFromCodes(inputCodes []string, policy RiskPolicy, teleportCount int) RiskVerdict {
	disabled := policy.disabledSet()
	seen := make(map[string]bool, len(inputCodes))
	codes := []string{}
	reasons := []string{}
	var score, sliderAnomPts float64

	for _, code := range inputCodes {
		if !IsRiskReasonCode(code) || disabled[code] || seen[code] {
			continue
		}
		seen[code] = true
		if code == "sl.synthetic_trail" {
			continue
		}
		pts := policy.weight(code, disabled)
		if code == "bh.cursor_teleport" {
			tp := 1.0
			if teleportCount > 1 {
				tp = float64(teleportCount)
			}
			pts = math.Min(math.Max(40, pts), tp*pts)
		}
		if code == "sl.uniform_dt" || code == "sl.zero_movement" || code == "sl.no_approach" {
			sliderAnomPts += pts
		}
		score += pts
		codes = append(codes, code)
		reasons = append(reasons, riskRules[code].label)
	}

	if seen["sl.synthetic_trail"] && !disabled["sl.synthetic_trail"] {
		score += math.Max(0, policy.weight("sl.synthetic_trail", disabled)-sliderAnomPts)
		codes = append(codes, "sl.synthetic_trail")
		reasons = append(reasons, riskRules["sl.synthetic_trail"].label)
	}
	return policy.verdict(score, codes, reasons)
}

type sliderInput struct {
	humanScore float64
	dtCv       float64
	anomalies  []string
}

func evaluateRiskMerged(presetCodes []string, behavior map[string]any, slider *sliderInput, policy RiskPolicy) RiskVerdict {
	disabled := policy.disabledSet()
	seen := map[string]bool{}
	codes := []string{}
	reasons := []string{}
	var score float64

	add := func(cond bool, code, detail string, overridePts *float64) float64 {
		if !cond || disabled[code] || seen[code] {
			return 0
		}
		pts := policy.weight(code, disabled)
		if overridePts != nil {
			pts = *overridePts
		}
		seen[code] = true
		score += pts
		codes = append(codes, code)
		label := riskRules[code].label
		if detail != "" {
			label = label + " " + detail
		}
		reasons = append(reasons, label)
		return pts
	}

	for _, c := range presetCodes {
		if IsRiskReasonCode(c) {
			add(true, c, "", nil)
		}
	}

	numOr := func(m map[string]any, key string, def float64) (float64, bool) {
		v, exists := m[key]
		if !exists || v == nil {
			return def, false
		}
		f, ok := toFiniteFloat(v)
		if !ok {
			return def, false
		}
		return f, true
	}

	if behavior != nil {
		totalEvents, _ := numOr(behavior, "totalEvents", 0)
		trustedRatio, _ := numOr(behavior, "trustedRatio", 1)
		teleportCount, _ := numOr(behavior, "teleportCount", 0)
		noApp, _ := numOr(behavior, "clickWithoutApproachCount", 0)
		clicks, _ := numOr(behavior, "clicks", 0)
		cc, _ := numOr(behavior, "centerClickCount", 0)
		ccRatio, _ := numOr(behavior, "centerClickRatio", 0)
		rawMv, _ := numOr(behavior, "rawPointerMoves", 0)
		zm, _ := numOr(behavior, "zeroMovementRatio", 0)
		pm, _ := numOr(behavior, "pointerMoves", 0)
		pe, hasPE := numOr(behavior, "pointerEntropy", 0)
		sh, _ := numOr(behavior, "shortHoldClickCount", 0)
		kp, _ := numOr(behavior, "keyPresses", 0)
		kc, hasKC := numOr(behavior, "keyIntervalCv", 0)
		kis, hasKIS := numOr(behavior, "keyIntervalSamples", 0)
		khs, _ := numOr(behavior, "keyHoldSamples", 0)
		kh, _ := numOr(behavior, "keyHoldAvgMs", 0)
		si, _ := numOr(behavior, "syntheticInputCount", 0)
		hds, _ := numOr(behavior, "hoverDwellSamples", 0)
		hd, _ := numOr(behavior, "avgHoverDwellMs", 0)
		psc, _ := numOr(behavior, "programmaticScrollCount", 0)
		rs, _ := numOr(behavior, "ringStuffingCount", 0)

		add(totalEvents >= 3 && trustedRatio < 0.5, "bh.untrusted_events", fmt.Sprintf("(%d%% trusted)", int(jsRound(trustedRatio*100))), nil)
		if teleportCount > 0 {
			unit := policy.weight("bh.cursor_teleport", disabled)
			pts := math.Min(math.Max(40, unit), teleportCount*unit)
			add(true, "bh.cursor_teleport", fmt.Sprintf("(%sx)", formatNum(teleportCount)), &pts)
		}
		add(noApp >= 2, "bh.no_approach_multi", fmt.Sprintf("(%sx)", formatNum(noApp)), nil)
		add(noApp == 1, "bh.no_approach_once", "", nil)
		add(rs >= 1, "bh.ring_stuffing", fmt.Sprintf("(%s)", formatNum(rs)), nil)
		add(clicks >= 2 && ccRatio >= 0.6, "bh.center_clicks", fmt.Sprintf("(%s/%s)", formatNum(cc), formatNum(clicks)), nil)
		add(rawMv >= 8 && zm >= 0.75, "bh.zero_movement", fmt.Sprintf("(%d%%)", int(jsRound(zm*100))), nil)
		add(hasPE && rawMv >= 15 && pm >= 20 && pe >= 0 && pe < 0.35, "bh.low_pointer_entropy", fmt.Sprintf("(%s)", formatNum(pe)), nil)
		add(clicks >= 3 && sh >= 3 && sh/clicks >= 0.6, "bh.short_click_hold", fmt.Sprintf("(%s/%s)", formatNum(sh), formatNum(clicks)), nil)
		hasKeyCadence := hasKC && ((hasKIS && kis >= 5) || (!hasKIS && kc > 0))
		add(kp >= 8 && hasKeyCadence && kc >= 0 && kc < 0.08, "bh.uniform_key_cadence", fmt.Sprintf("(cv=%s)", formatNum(kc)), nil)
		add(khs >= 5 && kh >= 0 && kh < 8, "bh.zero_key_hold", fmt.Sprintf("(%sms)", formatNum(kh)), nil)
		add(si >= 2, "bh.synthetic_input", fmt.Sprintf("(%sx)", formatNum(si)), nil)
		add(hds >= 3 && hd >= 0 && hd <= 12, "bh.zero_hover_dwell", fmt.Sprintf("(%sms)", formatNum(hd)), nil)
		add(psc >= 5, "bh.programmatic_scroll", fmt.Sprintf("(%sx)", formatNum(psc)), nil)
	}

	if slider != nil {
		hasAnom := func(name string) bool {
			for _, a := range slider.anomalies {
				if a == name {
					return true
				}
			}
			return false
		}
		var anomalyPts float64
		anomalyPts += add(hasAnom("uniform-dt-cadence"), "sl.uniform_dt", fmt.Sprintf("(dtCv=%s)", formatNum(slider.dtCv)), nil)
		anomalyPts += add(hasAnom("zero-movement-delta"), "sl.zero_movement", "", nil)
		anomalyPts += add(hasAnom("no-approach-before-drag"), "sl.no_approach", "", nil)
		if slider.humanScore < 45 {
			detail := fmt.Sprintf("(%s/100)", formatNum(slider.humanScore))
			if len(slider.anomalies) > 0 {
				detail = fmt.Sprintf("(%s/100: %s)", formatNum(slider.humanScore), strings.Join(slider.anomalies, ", "))
			}
			pts := math.Max(0, policy.weight("sl.synthetic_trail", disabled)-anomalyPts)
			add(true, "sl.synthetic_trail", detail, &pts)
		}
	}

	return policy.verdict(score, codes, reasons)
}

func formatNum(n float64) string {
	return strconv.FormatFloat(n, 'f', -1, 64)
}
