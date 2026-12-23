package xxf

import (
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// DeriveSessionOptions enables per-window session key re-derivation from xxf-kid.
type DeriveSessionOptions struct {
	ServerSecret string
	WindowMs     int64
	SkewMs       *int64
}

// VerifyOptions configures VerifyRiskHeaders.
type VerifyOptions struct {
	MaxAgeMs           *int64
	NowMs              *int64
	ClockSkewMs        *int64
	MaxTokenBytes      int
	ExpectedScenes     []string
	ExpectedAppKey     *string
	ExpectedChallenge  *string
	ExpectedBind       *string
	RequireUid         bool
	RequireBehavior    bool
	MaxHeaderDriftMs   *int64
	DisableSliderTrail bool
	DisableHttpHeaders bool
	RequiredCollectors []string
	Policy             RiskPolicy
	DeriveSession      *DeriveSessionOptions
	ConsumeNonce       func(nonce string, maxAgeMs int64) (bool, error)
}

// HttpConsistencyReport describes HTTP header vs JS environment consistency.
type HttpConsistencyReport struct {
	Checked  bool     `json:"checked"`
	Mismatch bool     `json:"mismatch"`
	Details  []string `json:"details"`
}

// VerifiedRiskHeaders is the full result of VerifyRiskHeaders.
type VerifiedRiskHeaders struct {
	Valid              bool                   `json:"valid"`
	Error              string                 `json:"error,omitempty"`
	UID                string                 `json:"uid,omitempty"`
	PersistedUID       *string                `json:"persistedUid,omitempty"`
	HasPersistedUID    bool                   `json:"-"`
	UIDDrifted         *bool                  `json:"uidDrifted,omitempty"`
	Scene              string                 `json:"scene,omitempty"`
	AppKey             string                 `json:"appKey,omitempty"`
	KeyID              string                 `json:"keyId,omitempty"`
	Verdict            *RiskVerdict           `json:"verdict,omitempty"`
	HttpConsistency    *HttpConsistencyReport `json:"httpConsistency,omitempty"`
	ServerSliderReport *SliderReport          `json:"serverSliderReport,omitempty"`
	Tokens             struct {
		UA  *DecodedToken `json:"ua,omitempty"`
		BH  *DecodedToken `json:"bh,omitempty"`
		UID *DecodedToken `json:"uid,omitempty"`
	} `json:"tokens"`
}

// HeadersFromHTTP converts net/http.Header into a generic multi-value header map.
func HeadersFromHTTP(h http.Header) map[string][]string {
	out := make(map[string][]string, len(h))
	for k, vals := range h {
		cp := make([]string, len(vals))
		copy(cp, vals)
		out[k] = cp
	}
	return out
}

func readHeader(headers map[string][]string, name string) (value string, present bool, duplicate bool) {
	target := strings.ToLower(name)
	for k, vals := range headers {
		if strings.ToLower(k) != target {
			continue
		}
		for _, raw := range vals {
			v := strings.TrimSpace(raw)
			if v == "" {
				continue
			}
			if present && value != v {
				return "", false, true
			}
			value = v
			present = true
		}
	}
	return value, present, false
}

var (
	reHeadlessCLI = regexp.MustCompile(`(?i)HeadlessChrome|PhantomJS|Playwright|Puppeteer|curl/|python-requests|Go-http-client|node-fetch|undici|axios/`)
	reEdge        = regexp.MustCompile(`(?i)Edg/`)
	reOpera       = regexp.MustCompile(`(?i)OPR/|Opera`)
	reFirefox     = regexp.MustCompile(`(?i)Firefox/|FxiOS`)
	reChrome      = regexp.MustCompile(`(?i)Chrome/|Chromium/|CriOS`)
	reSafari      = regexp.MustCompile(`(?i)Safari/`)
	reJsdom       = regexp.MustCompile(`(?i)jsdom`)
	reIOS         = regexp.MustCompile(`(?i)iPhone|iPad|iPod|iOS`)
	reAndroid     = regexp.MustCompile(`(?i)Android`)
	reMac         = regexp.MustCompile(`(?i)Macintosh|Mac OS X|macOS`)
	reWin         = regexp.MustCompile(`(?i)Windows`)
	reLinux       = regexp.MustCompile(`(?i)Linux|X11|Ubuntu|Chrome\s*OS|CrOS`)
)

func parseHTTPBrowser(ua string) string {
	switch {
	case reEdge.MatchString(ua):
		return "edge"
	case reOpera.MatchString(ua):
		return "opera"
	case reFirefox.MatchString(ua):
		return "firefox"
	case reChrome.MatchString(ua):
		return "chrome"
	case reSafari.MatchString(ua) && !reJsdom.MatchString(ua):
		return "safari"
	default:
		return "other"
	}
}

func parseHTTPOs(text string) string {
	clean := strings.TrimSpace(strings.Trim(text, `"'`))
	switch {
	case reIOS.MatchString(clean):
		return "ios"
	case reAndroid.MatchString(clean):
		return "android"
	case reMac.MatchString(clean):
		return "macos"
	case reWin.MatchString(clean):
		return "windows"
	case reLinux.MatchString(clean):
		return "linux"
	default:
		return "other"
	}
}

func verifyHTTPConsistency(headers map[string][]string, env map[string]any) HttpConsistencyReport {
	if env == nil {
		return HttpConsistencyReport{Checked: false, Mismatch: false, Details: []string{}}
	}
	httpUa, hasUA, _ := readHeader(headers, "user-agent")
	chPlatform, hasPlat, _ := readHeader(headers, "sec-ch-ua-platform")
	chMobile, hasMob, _ := readHeader(headers, "sec-ch-ua-mobile")
	if !hasUA && !hasPlat && !hasMob {
		return HttpConsistencyReport{Checked: false, Mismatch: false, Details: []string{}}
	}
	envBr, _ := env["br"].(string)
	envOs, _ := env["os"].(string)
	envMob, _ := env["mob"].(bool)

	details := []string{}
	if hasUA {
		if reHeadlessCLI.MatchString(httpUa) && envBr != "other" {
			details = append(details, "http-headless-or-cli-ua")
		}
		hBr := parseHTTPBrowser(httpUa)
		if hBr != "other" && envBr != "other" && hBr != envBr {
			details = append(details, fmt.Sprintf("http-browser:%s!=%s", hBr, envBr))
		}
		hOs := parseHTTPOs(httpUa)
		if hOs != "other" && envOs != "other" && hOs != envOs && !(hOs == "macos" && envOs == "ios") {
			details = append(details, fmt.Sprintf("http-ua-os:%s!=%s", hOs, envOs))
		}
	}
	if hasPlat {
		chOs := parseHTTPOs(chPlatform)
		if chOs != "other" && envOs != "other" && chOs != envOs {
			details = append(details, fmt.Sprintf("http-ch-platform:%s!=%s", chOs, envOs))
		}
	}
	if chMobile == "?1" || chMobile == "?0" {
		mob := chMobile == "?1"
		if mob != envMob {
			details = append(details, fmt.Sprintf("http-ch-mobile:%t!=%t", mob, envMob))
		}
	}
	return HttpConsistencyReport{Checked: true, Mismatch: len(details) > 0, Details: details}
}

func extractCodesFromUA(ua map[string]any) []string {
	var raw []any
	if bc, ok := ua["bc"].([]any); ok {
		raw = bc
	} else if br, ok := ua["br"].([]any); ok {
		raw = br
	}
	out := []string{}
	for _, item := range raw {
		if s, ok := item.(string); ok && IsRiskReasonCode(s) {
			out = append(out, s)
		}
	}
	return out
}

func stringSliceFromAny(v any) []string {
	arr, ok := v.([]any)
	if !ok {
		return []string{}
	}
	out := make([]string, 0, len(arr))
	for _, item := range arr {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// VerifyRiskHeaders performs full fail-closed verification across xxf-ua / xxf-uid / xxf-bh / xxf-kid.
func VerifyRiskHeaders(headers map[string][]string, candidates []KeyCandidate, opts VerifyOptions) VerifiedRiskHeaders {
	res := VerifiedRiskHeaders{}
	fail := func(msg string) VerifiedRiskHeaders {
		res.Valid = false
		res.Error = msg
		return res
	}

	uaVal, hasUA, uaDup := readHeader(headers, "xxf-ua")
	aliasVal, hasAlias, aliasDup := readHeader(headers, "xxf-token")
	bhVal, hasBH, bhDup := readHeader(headers, "xxf-bh")
	uidVal, hasUID, uidDup := readHeader(headers, "xxf-uid")
	kidVal, hasKid, kidDup := readHeader(headers, "xxf-kid")
	if uaDup || aliasDup || bhDup || uidDup || kidDup {
		return fail("Duplicate conflicting risk headers detected")
	}

	uaRaw := uaVal
	if !hasUA {
		uaRaw = aliasVal
	}
	if uaRaw == "" {
		return fail("Missing required xxf-ua header")
	}
	if hasUA && hasAlias && uaVal != aliasVal {
		return fail("Header smuggling mismatch: xxf-token does not match xxf-ua")
	}

	keysForTokens := candidates
	if opts.DeriveSession != nil {
		ds := opts.DeriveSession
		if !hasKid {
			return fail("Missing xxf-kid header required by deriveSession")
		}
		parts, ok := ParseSessionKid(kidVal)
		if !ok {
			return fail("Malformed xxf-kid header (expected <b64url appKey>.<windowStart>.<b64url nc>)")
		}
		windowMs := ds.WindowMs
		if windowMs <= 0 {
			windowMs = DefaultSessionWindowMs
		}
		skewMs := int64(DefaultSessionSkewMs)
		if ds.SkewMs != nil && *ds.SkewMs >= 0 {
			skewMs = *ds.SkewMs
		}
		now := time.Now().UnixMilli()
		if opts.NowMs != nil {
			now = *opts.NowMs
		}
		if now < parts.WindowStart-skewMs || now > parts.WindowStart+windowMs+skewMs {
			return fail(fmt.Sprintf("Session key window out of range (kid window %d, accepted %d–%d, now %d)",
				parts.WindowStart, parts.WindowStart-skewMs, parts.WindowStart+windowMs+skewMs, now))
		}
		derived, err := DeriveSessionKey(ds.ServerSecret, kidVal)
		if err != nil {
			return fail(err.Error())
		}
		keysForTokens = []KeyCandidate{{KeyID: kidVal, HasID: true, Key: derived}}
	}

	uaDec := DecodeToken(uaRaw, keysForTokens, DecodeOptions{
		MaxAgeMs:          opts.MaxAgeMs,
		NowMs:             opts.NowMs,
		ClockSkewMs:       opts.ClockSkewMs,
		MaxTokenBytes:     opts.MaxTokenBytes,
		ExpectedKinds:     []string{"XXF"},
		ExpectedScenes:    opts.ExpectedScenes,
		ExpectedAppKey:    opts.ExpectedAppKey,
		ExpectedChallenge: opts.ExpectedChallenge,
		ExpectedBind:      opts.ExpectedBind,
		ConsumeNonce:      opts.ConsumeNonce,
	})
	res.Tokens.UA = &uaDec
	if !uaDec.Valid || uaDec.Payload == nil {
		if uaDec.Error != "" {
			return fail(uaDec.Error)
		}
		return fail("Invalid xxf-ua token")
	}
	ua := uaDec.Payload
	uaUID, _ := ua["uid"].(string)
	uaScene, _ := ua["sc"].(string)
	uaApp, _ := ua["app"].(string)

	// Verify xxf-uid
	if hasUID {
		uidDec := DecodeToken(uidVal, keysForTokens, DecodeOptions{
			ExpectedKinds: []string{"UID"},
			MaxTokenBytes: opts.MaxTokenBytes,
		})
		res.Tokens.UID = &uidDec
		if !uidDec.Valid || uidDec.Payload == nil {
			if uidDec.Error != "" {
				return fail(uidDec.Error)
			}
			return fail("Invalid xxf-uid token")
		}
		tokenUID, _ := uidDec.Payload["uid"].(string)
		if tokenUID != uaUID {
			return fail("Cross-header UID mismatch between xxf-ua and xxf-uid")
		}
		res.HasPersistedUID = true
		drifted := false
		if p, ok := uidDec.Payload["persistedUid"].(string); ok && p != "" {
			cp := p
			res.PersistedUID = &cp
			drifted = p != uaUID
		}
		res.UIDDrifted = &drifted
	} else if opts.RequireUid {
		return fail("Missing required xxf-uid header")
	}

	// Verify xxf-bh
	var serverSlider *SliderReport
	if hasBH {
		scenes := opts.ExpectedScenes
		if len(scenes) == 0 {
			scenes = []string{uaScene}
		}
		bhDec := DecodeToken(bhVal, keysForTokens, DecodeOptions{
			MaxAgeMs:          opts.MaxAgeMs,
			NowMs:             opts.NowMs,
			ClockSkewMs:       opts.ClockSkewMs,
			MaxTokenBytes:     opts.MaxTokenBytes,
			ExpectedKinds:     []string{"BH"},
			ExpectedScenes:    scenes,
			ExpectedChallenge: opts.ExpectedChallenge,
			ExpectedBind:      opts.ExpectedBind,
			ConsumeNonce:      opts.ConsumeNonce,
		})
		res.Tokens.BH = &bhDec
		if !bhDec.Valid || bhDec.Payload == nil {
			if bhDec.Error != "" {
				return fail(bhDec.Error)
			}
			return fail("Invalid xxf-bh token")
		}
		bh := bhDec.Payload
		maxDrift := int64(5000)
		if opts.MaxHeaderDriftMs != nil {
			maxDrift = *opts.MaxHeaderDriftMs
		}
		uaTs, okUaTs := toFiniteFloat(ua["ts"])
		bhTs, okBhTs := toFiniteFloat(bh["ts"])
		if okUaTs && okBhTs && math.Abs(bhTs-uaTs) > float64(maxDrift) {
			return fail(fmt.Sprintf("Cross-header timestamp drift exceeded %dms", maxDrift))
		}
		bhScene, _ := bh["sc"].(string)
		if bhScene != uaScene {
			return fail("Cross-header scene mismatch between xxf-ua and xxf-bh")
		}

		if slMap, ok := bh["sl"].(map[string]any); ok && slMap != nil && !opts.DisableSliderTrail {
			rawTrail, _ := slMap["compactTrail"].([]any)
			trail := make([][3]float64, 0, len(rawTrail))
			for _, item := range rawTrail {
				arr, ok := item.([]any)
				if !ok || len(arr) < 3 {
					continue
				}
				dx, ok0 := toFiniteFloat(arr[0])
				dy, ok1 := toFiniteFloat(arr[1])
				dt, ok2 := toFiniteFloat(arr[2])
				if ok0 && ok1 && ok2 {
					trail = append(trail, [3]float64{dx, dy, dt})
				}
			}
			completed, _ := slMap["completed"].(bool)
			claimedScore, _ := toFiniteFloat(slMap["humanScore"])
			if len(trail) < 2 {
				if completed || claimedScore > 0 {
					return fail("Slider claims score or completion without compactTrail points")
				}
			} else {
				isDownsampled := len(trail) >= 32
				rawDtCv, hasDtCv := toFiniteFloat(slMap["dtCv"])
				isTouch, _ := slMap["isTouch"].(bool)
				dtCadenceArtifact := isTouch || (isDownsampled && (!hasDtCv || rawDtCv >= UniformDtCvThreshold))

				approached := true
				if v, ok := slMap["approachedBeforeDrag"].(bool); ok {
					approached = v
				}
				if ring, ok := slMap["approachRing"].([]any); ok {
					recent, near := 0, false
					for _, step := range ring {
						arr, ok := step.([]any)
						if !ok || len(arr) < 3 {
							continue
						}
						adx, ok0 := toFiniteFloat(arr[0])
						ady, ok1 := toFiniteFloat(arr[1])
						adt, ok2 := toFiniteFloat(arr[2])
						if !ok0 || !ok1 || !ok2 || adt < 0 || adt > 600 {
							continue
						}
						recent++
						if math.Hypot(adx, ady) <= 90 {
							near = true
						}
					}
					approached = recent >= 2 && near
				}
				var zeroFlags []int
				if rawFlags, ok := slMap["zeroMvFlags"].([]any); ok {
					zeroFlags = make([]int, 0, len(rawFlags))
					for _, f := range rawFlags {
						if fv, ok := toFiniteFloat(f); ok {
							zeroFlags = append(zeroFlags, int(fv))
						}
					}
				}
				targetDist, _ := toFiniteFloat(slMap["targetDistance"])
				claimedDist, _ := toFiniteFloat(slMap["distanceX"])
				rep := ReconstructSliderFromCompactTrail(trail, targetDist, 8, SliderAnalysisContext{
					ApproachedBeforeDrag: &approached,
					IgnoreUniformDt:      dtCadenceArtifact,
					ZeroMvFlags:          zeroFlags,
				})
				serverSlider = &rep
				if math.Abs(rep.DistanceX-claimedDist) > 4 {
					return fail("Slider compactTrail distance mismatch (possible client tampering)")
				}
				if completed && math.Abs(rep.DistanceX-targetDist) > 12 {
					return fail("Slider completion claim contradicts compactTrail endpoint")
				}
				if (claimedScore >= 50 && rep.HumanScore < 45) || claimedScore-float64(rep.HumanScore) > 28 {
					return fail("Slider humanScore inflated beyond compactTrail evidence")
				}
			}
		}
	} else if opts.RequireBehavior {
		return fail("Missing required xxf-bh header")
	}

	httpConsistency := HttpConsistencyReport{Checked: false, Mismatch: false, Details: []string{}}
	if !opts.DisableHttpHeaders {
		if envMap, ok := ua["env"].(map[string]any); ok {
			httpConsistency = verifyHTTPConsistency(headers, envMap)
		}
	}

	extraCodes := []string{}
	if httpConsistency.Mismatch {
		extraCodes = append(extraCodes, "xcol.http_ua_mismatch")
	}
	if res.UIDDrifted != nil && *res.UIDDrifted {
		extraCodes = append(extraCodes, "xcol.uid_drifted")
	}
	if len(opts.RequiredCollectors) > 0 {
		stMap, _ := ua["st"].(map[string]any)
		for _, id := range opts.RequiredCollectors {
			stVal, _ := stMap[id].(string)
			if stVal != "ok" {
				extraCodes = append(extraCodes, "xcol.core_collector_missing")
				break
			}
		}
	}

	uaCodes := make([]string, 0, 8)
	seenCode := map[string]bool{}
	appendUnique := func(list []string) {
		for _, c := range list {
			if !seenCode[c] {
				seenCode[c] = true
				uaCodes = append(uaCodes, c)
			}
		}
	}
	appendUnique(extractCodesFromUA(ua))
	if am, ok := toFiniteFloat(ua["am"]); ok {
		appendUnique(AutomationMaskToCodes(am))
	}
	appendUnique(extraCodes)

	var uaTeleport int
	if uaBh, ok := ua["bh"].(map[string]any); ok {
		if tp, ok := toFiniteFloat(uaBh["tp"]); ok {
			uaTeleport = int(tp)
		}
	}

	var verdict RiskVerdict
	if len(uaCodes) > 0 {
		verdict = EvaluateRiskFromCodes(uaCodes, opts.Policy, uaTeleport)
	} else {
		lbl, _ := ua["vl"].(string)
		bs, _ := toFiniteFloat(ua["bs"])
		verdict = RiskVerdict{
			Label:    lbl,
			BotScore: int(bs),
			Codes:    uaCodes,
			Reasons:  stringSliceFromAny(ua["br"]),
		}
	}

	if res.Tokens.BH != nil && res.Tokens.BH.Valid && res.Tokens.BH.Payload != nil {
		bh := res.Tokens.BH.Payload
		collectorCodes := []string{}
		for _, c := range uaCodes {
			if strings.HasPrefix(c, "auto.") || strings.HasPrefix(c, "xcol.") {
				collectorCodes = append(collectorCodes, c)
			}
		}
		var mergedSlider *sliderInput
		if slMap, ok := bh["sl"].(map[string]any); ok && slMap != nil {
			hs, _ := toFiniteFloat(slMap["humanScore"])
			dtCv, _ := toFiniteFloat(slMap["dtCv"])
			anoms := stringSliceFromAny(slMap["anomalies"])
			if serverSlider != nil {
				if float64(serverSlider.HumanScore) < hs {
					hs = float64(serverSlider.HumanScore)
				}
				seenAnom := map[string]bool{}
				mergedAnoms := []string{}
				for _, a := range append(anoms, serverSlider.Anomalies...) {
					if !seenAnom[a] {
						seenAnom[a] = true
						mergedAnoms = append(mergedAnoms, a)
					}
				}
				anoms = mergedAnoms
			}
			mergedSlider = &sliderInput{humanScore: hs, dtCv: dtCv, anomalies: anoms}
		}
		bhMap, _ := bh["bh"].(map[string]any)
		verdict = evaluateRiskMerged(collectorCodes, bhMap, mergedSlider, opts.Policy)
	}

	res.Valid = true
	res.UID = uaUID
	res.Scene = uaScene
	res.AppKey = uaApp
	res.KeyID = uaDec.KeyID
	res.Verdict = &verdict
	res.HttpConsistency = &httpConsistency
	res.ServerSliderReport = serverSlider
	return res
}
