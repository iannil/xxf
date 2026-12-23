package xxf

import (
	"math"
	"strconv"
)

// UniformDtCvThreshold matches src/sdk/behavior/slider.ts.
const UniformDtCvThreshold = 0.08

// SliderPoint represents a single trajectory sample.
type SliderPoint struct {
	X     float64
	Y     float64
	T     float64
	HasMV bool
	MX    float64
	MY    float64
}

// SliderAnalysisContext configures trajectory analysis.
type SliderAnalysisContext struct {
	ApproachedBeforeDrag *bool
	IgnoreUniformDt      bool
	IsTouch              bool
	ZeroMvFlags          []int
}

// SliderReport holds server-side reconstructed slider metrics.
type SliderReport struct {
	PointCount           int       `json:"pointCount"`
	DurationMs           int       `json:"durationMs"`
	DistanceX            float64   `json:"distanceX"`
	TargetDistance       float64   `json:"targetDistance"`
	Completed            bool      `json:"completed"`
	AvgSpeedPxPerMs      float64   `json:"avgSpeedPxPerMs"`
	MaxSpeedPxPerMs      float64   `json:"maxSpeedPxPerMs"`
	AccelerationJitter   float64   `json:"accelerationJitter"`
	YDeviationStd        float64   `json:"yDeviationStd"`
	Linearity            float64   `json:"linearity"`
	OvershootPx          float64   `json:"overshootPx"`
	DtCv                 float64   `json:"dtCv"`
	ZeroMovementRatio    float64   `json:"zeroMovementRatio"`
	XSpeedCv             float64   `json:"xSpeedCv"`
	YSignFlipRatio       float64   `json:"ySignFlipRatio"`
	ApproachedBeforeDrag bool      `json:"approachedBeforeDrag"`
	Anomalies            []string  `json:"anomalies"`
	HumanScore           int       `json:"humanScore"`
	CompactTrail         [][]int64 `json:"compactTrail"`
}

func jsRound(x float64) float64 {
	return math.Floor(x + 0.5)
}

func roundDigits(n float64, digits int) float64 {
	s := strconv.FormatFloat(n, 'f', digits, 64)
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return n
	}
	return v
}

func clampFloat(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func stddev(nums []float64) float64 {
	if len(nums) < 2 {
		return 0
	}
	sum := 0.0
	for _, v := range nums {
		sum += v
	}
	mean := sum / float64(len(nums))
	sq := 0.0
	for _, v := range nums {
		d := v - mean
		sq += d * d
	}
	return math.Sqrt(sq / float64(len(nums)))
}

func pickIndices(n, max int) []int {
	if n <= max {
		out := make([]int, n)
		for i := 0; i < n; i++ {
			out[i] = i
		}
		return out
	}
	out := make([]int, max)
	for i := 0; i < max; i++ {
		out[i] = int(jsRound(float64(i*(n-1)) / float64(max-1)))
	}
	return out
}

func downsampleTrail(pts []SliderPoint, max int) [][]int64 {
	if len(pts) == 0 {
		return [][]int64{}
	}
	idxs := pickIndices(len(pts), max)
	out := make([][]int64, len(idxs))
	accX, accY, accT := pts[idxs[0]].X, pts[idxs[0]].Y, pts[idxs[0]].T
	for i, idx := range idxs {
		if i == 0 {
			out[i] = []int64{0, 0, 0}
			continue
		}
		p := pts[idx]
		dx := int64(jsRound(p.X - accX))
		dy := int64(jsRound(p.Y - accY))
		dt := int64(jsRound(p.T - accT))
		accX += float64(dx)
		accY += float64(dy)
		accT += float64(dt)
		out[i] = []int64{dx, dy, dt}
	}
	return out
}

// AnalyzeSliderTrajectory computes kinematic metrics and humanScore matching src/sdk/behavior/slider.ts.
func AnalyzeSliderTrajectory(points []SliderPoint, targetDistance, tolerancePx float64, ctx SliderAnalysisContext) SliderReport {
	approached := true
	if ctx.ApproachedBeforeDrag != nil {
		approached = *ctx.ApproachedBeforeDrag
	}
	if len(points) < 2 {
		return SliderReport{
			PointCount:           len(points),
			TargetDistance:       targetDistance,
			Linearity:            1,
			ApproachedBeforeDrag: approached,
			Anomalies:            []string{"insufficient-points"},
			HumanScore:           0,
			CompactTrail:         downsampleTrail(points, 32),
		}
	}

	startIdx, endIdx := 0, len(points)-1
	for endIdx > startIdx && math.Hypot(points[endIdx].X-points[endIdx-1].X, points[endIdx].Y-points[endIdx-1].Y) == 0 {
		endIdx--
	}
	for startIdx < endIdx && math.Hypot(points[startIdx+1].X-points[startIdx].X, points[startIdx+1].Y-points[startIdx].Y) == 0 {
		startIdx++
	}

	first, last := points[startIdx], points[endIdx]
	activeCount := endIdx - startIdx + 1
	durationMs := int(jsRound(last.T - first.T))
	if durationMs < 1 {
		durationMs = 1
	}
	distanceX := roundDigits(last.X-first.X, 2)
	speeds := make([]float64, 0, activeCount)
	xSpeeds := make([]float64, 0, activeCount)
	accels := make([]float64, 0, activeCount)
	dts := make([]float64, 0, activeCount)
	yOffsets := make([]float64, 0, activeCount)
	var pathLen, maxX float64 = 0, first.X
	var mvChecked, zeroMv, prevDySign, dySignChecks, dySignFlips int
	var dtSum float64

	for i := startIdx; i <= endIdx; i++ {
		p := points[i]
		yOffsets = append(yOffsets, p.Y-first.Y)
		if p.X > maxX {
			maxX = p.X
		}
		if i == startIdx {
			continue
		}
		prev := points[i-1]
		dt := p.T - prev.T
		if dt < 1 {
			dt = 1
		}
		dx, dy := p.X-prev.X, p.Y-prev.Y
		seg := math.Hypot(dx, dy)
		pathLen += seg
		dts = append(dts, dt)
		dtSum += dt
		sp := seg / dt
		speeds = append(speeds, sp)
		if math.Abs(dx) > 0.2 {
			xSpeeds = append(xSpeeds, math.Abs(dx)/dt)
		}
		if math.Abs(dy) > 0.05 {
			sign := -1
			if dy > 0 {
				sign = 1
			}
			if prevDySign != 0 {
				dySignChecks++
				if sign != prevDySign {
					dySignFlips++
				}
			}
			prevDySign = sign
		}
		if len(speeds) >= 2 {
			accels = append(accels, (sp-speeds[len(speeds)-2])/dt)
		}
		if seg > 1 && p.HasMV {
			mvChecked++
			if p.MX == 0 && p.MY == 0 {
				zeroMv++
			}
		}
	}

	effectiveDur := float64(durationMs)
	if dtSum > effectiveDur {
		effectiveDur = dtSum
	}
	accelerationJitter := roundDigits(stddev(accels), 5)
	yDeviationStd := roundDigits(stddev(yOffsets), 3)
	straightDist := math.Hypot(last.X-first.X, last.Y-first.Y)
	linearity := 1.0
	if !math.IsNaN(straightDist) && !math.IsInf(straightDist, 0) && !math.IsNaN(pathLen) && !math.IsInf(pathLen, 0) && pathLen > 0 {
		linearity = clampFloat(roundDigits(straightDist/pathLen, 4), 0, 1)
	}
	overshootPx := roundDigits(math.Max(0, maxX-last.X), 2)
	meanDt := 0.0
	if len(dts) > 0 {
		meanDt = dtSum / float64(len(dts))
	}
	dtCv := 0.0
	if meanDt > 0 {
		dtCv = roundDigits(stddev(dts)/meanDt, 4)
	}
	meanXSp := 0.0
	if len(xSpeeds) > 0 {
		sum := 0.0
		for _, s := range xSpeeds {
			sum += s
		}
		meanXSp = sum / float64(len(xSpeeds))
	}
	xSpeedCv := 0.0
	if meanXSp > 0 {
		xSpeedCv = roundDigits(stddev(xSpeeds)/meanXSp, 4)
	}
	ySignFlipRatio := 0.0
	if dySignChecks >= 6 {
		ySignFlipRatio = roundDigits(float64(dySignFlips)/float64(dySignChecks), 3)
	}
	zeroMovementRatio := 0.0
	if mvChecked >= 6 {
		zeroMovementRatio = roundDigits(float64(zeroMv)/float64(mvChecked), 3)
	}
	speedStd := stddev(speeds)
	maxSpeed := 0.0
	for _, s := range speeds {
		if s > maxSpeed {
			maxSpeed = s
		}
	}

	anomalies := []string{}
	score := 15.0
	if activeCount >= 12 {
		score += 15
	} else if activeCount >= 6 {
		score += 7
	}
	if speedStd > 0.05 && accelerationJitter > 0.0005 {
		score += 20
	} else if speedStd > 0.01 {
		score += 8
	}
	if linearity < 0.9995 || overshootPx > 0.5 {
		score += 10
	}

	if durationMs >= 220 && durationMs <= 4500 {
		score += 22
	} else if durationMs >= 120 && durationMs < 220 {
		score += 8
	} else if durationMs < 80 {
		score -= 12
		anomalies = append(anomalies, "instant-teleport")
	}

	if yDeviationStd >= 0.4 && yDeviationStd <= 18 {
		score += 22
	} else if yDeviationStd > 0 && yDeviationStd < 0.4 {
		score += 8
	} else if yDeviationStd == 0 && activeCount >= 6 {
		anomalies = append(anomalies, "zero-y-jitter")
	}

	if !ctx.IgnoreUniformDt && !ctx.IsTouch && len(dts) >= 8 && dtCv < UniformDtCvThreshold {
		score -= 26
		anomalies = append(anomalies, "uniform-dt-cadence")
	}
	if mvChecked >= 6 && zeroMovementRatio >= 0.8 {
		score -= 24
		anomalies = append(anomalies, "zero-movement-delta")
	}
	if !approached {
		score -= 20
		anomalies = append(anomalies, "no-approach-before-drag")
	}
	if activeCount >= 12 && len(xSpeeds) >= 10 && xSpeedCv < 0.12 && ySignFlipRatio >= 0.65 {
		score = math.Min(score-26, 38)
		anomalies = append(anomalies, "synthetic-y-noise")
	}
	if yDeviationStd == 0 && speedStd < 0.02 {
		score = math.Min(score, 32)
		anomalies = append(anomalies, "robotic-linear")
	}

	return SliderReport{
		PointCount:           len(points),
		DurationMs:           durationMs,
		DistanceX:            distanceX,
		TargetDistance:       targetDistance,
		Completed:            math.Abs(distanceX-targetDistance) <= tolerancePx,
		AvgSpeedPxPerMs:      roundDigits(math.Abs(distanceX)/effectiveDur, 4),
		MaxSpeedPxPerMs:      roundDigits(maxSpeed, 4),
		AccelerationJitter:   accelerationJitter,
		YDeviationStd:        yDeviationStd,
		Linearity:            linearity,
		OvershootPx:          overshootPx,
		DtCv:                 dtCv,
		ZeroMovementRatio:    zeroMovementRatio,
		XSpeedCv:             xSpeedCv,
		YSignFlipRatio:       ySignFlipRatio,
		ApproachedBeforeDrag: approached,
		Anomalies:            anomalies,
		HumanScore:           int(clampFloat(jsRound(score), 0, 100)),
		CompactTrail:         downsampleTrail(points, 32),
	}
}

// ReconstructSliderFromCompactTrail reconstructs and scores a compact [dx, dy, dt] trail.
func ReconstructSliderFromCompactTrail(compactTrail [][3]float64, targetDistance, tolerancePx float64, ctx SliderAnalysisContext) SliderReport {
	var x, y, t float64
	pts := make([]SliderPoint, 0, len(compactTrail))
	for i, step := range compactTrail {
		dx, dy, dt := step[0], step[1], step[2]
		if math.IsNaN(dx) || math.IsInf(dx, 0) || math.IsNaN(dy) || math.IsInf(dy, 0) || math.IsNaN(dt) || math.IsInf(dt, 0) {
			continue
		}
		if i > 0 {
			x += dx
			y += dy
			if dt > 0 {
				t += dt
			}
		}
		p := SliderPoint{X: x, Y: y, T: t}
		if i < len(ctx.ZeroMvFlags) {
			p.HasMV = true
			if ctx.ZeroMvFlags[i] == 1 {
				p.MX, p.MY = 0, 0
			} else {
				p.MX, p.MY = 1, 1
			}
		}
		pts = append(pts, p)
	}
	return AnalyzeSliderTrajectory(pts, targetDistance, tolerancePx, ctx)
}
