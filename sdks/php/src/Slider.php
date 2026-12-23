<?php

declare(strict_types=1);

namespace Xxf\Server;

final class Slider
{
    public const UNIFORM_DT_CV_THRESHOLD = 0.08;

    public static function jsRound(float $x): int
    {
        return (int) floor($x + 0.5);
    }

    public static function roundDigits(float $n, int $digits = 2): float
    {
        return (float) number_format($n, $digits, '.', '');
    }

    public static function clamp(float $v, float $lo, float $hi): float
    {
        return max($lo, min($hi, $v));
    }

    /** @param array<int, float> $nums */
    public static function stddev(array $nums): float
    {
        $n = count($nums);
        if ($n < 2) {
            return 0.0;
        }
        $mean = array_sum($nums) / $n;
        $sq = 0.0;
        foreach ($nums as $v) {
            $d = $v - $mean;
            $sq += $d * $d;
        }
        return sqrt($sq / $n);
    }

    /** @return array<int, int> */
    public static function pickIndices(int $n, int $max): array
    {
        if ($n <= $max) {
            return $n > 0 ? range(0, $n - 1) : [];
        }
        $out = [];
        for ($i = 0; $i < $max; $i++) {
            $out[] = self::jsRound(($i * ($n - 1)) / ($max - 1));
        }
        return $out;
    }

    /**
     * @param array<int, array<string, mixed>> $pts
     * @return array<int, array<int, int>>
     */
    private static function downsampleTrail(array $pts, int $max = 32): array
    {
        if ($pts === []) {
            return [];
        }
        $idxs = self::pickIndices(count($pts), $max);
        $first = $pts[$idxs[0]];
        $accX = (float) $first['x'];
        $accY = (float) $first['y'];
        $accT = (float) $first['t'];
        $out = [];
        foreach ($idxs as $pos => $idx) {
            if ($pos === 0) {
                $out[] = [0, 0, 0];
                continue;
            }
            $p = $pts[$idx];
            $dx = self::jsRound((float) $p['x'] - $accX);
            $dy = self::jsRound((float) $p['y'] - $accY);
            $dt = self::jsRound((float) $p['t'] - $accT);
            $accX += $dx;
            $accY += $dy;
            $accT += $dt;
            $out[] = [$dx, $dy, $dt];
        }
        return $out;
    }

    /**
     * @param array<int, array<string, mixed>> $points
     * @param array<string, mixed> $context
     * @return array<string, mixed>
     */
    public static function analyze(array $points, float $targetDistance, float $tolerancePx = 8.0, array $context = []): array
    {
        $approached = array_key_exists('approachedBeforeDrag', $context) ? (bool) $context['approachedBeforeDrag'] : true;
        $ignoreUniformDt = (bool) ($context['ignoreUniformDt'] ?? false);
        $isTouch = (bool) ($context['isTouch'] ?? false);

        $n = count($points);
        if ($n < 2) {
            return [
                'pointCount' => $n,
                'durationMs' => 0,
                'distanceX' => 0.0,
                'targetDistance' => $targetDistance,
                'completed' => false,
                'avgSpeedPxPerMs' => 0.0,
                'maxSpeedPxPerMs' => 0.0,
                'accelerationJitter' => 0.0,
                'yDeviationStd' => 0.0,
                'linearity' => 1.0,
                'overshootPx' => 0.0,
                'dtCv' => 0.0,
                'zeroMovementRatio' => 0.0,
                'xSpeedCv' => 0.0,
                'ySignFlipRatio' => 0.0,
                'approachedBeforeDrag' => $approached,
                'anomalies' => ['insufficient-points'],
                'humanScore' => 0,
                'compactTrail' => self::downsampleTrail($points),
            ];
        }

        $startIdx = 0;
        $endIdx = $n - 1;
        while ($endIdx > $startIdx && hypot((float) $points[$endIdx]['x'] - (float) $points[$endIdx - 1]['x'], (float) $points[$endIdx]['y'] - (float) $points[$endIdx - 1]['y']) == 0.0) {
            $endIdx--;
        }
        while ($startIdx < $endIdx && hypot((float) $points[$startIdx + 1]['x'] - (float) $points[$startIdx]['x'], (float) $points[$startIdx + 1]['y'] - (float) $points[$startIdx]['y']) == 0.0) {
            $startIdx++;
        }

        $first = $points[$startIdx];
        $last = $points[$endIdx];
        $activeCount = $endIdx - $startIdx + 1;
        $durationMs = max(1, self::jsRound((float) $last['t'] - (float) $first['t']));
        $distanceX = self::roundDigits((float) $last['x'] - (float) $first['x'], 2);

        $speeds = [];
        $xSpeeds = [];
        $accels = [];
        $dts = [];
        $yOffsets = [];
        $pathLen = 0.0;
        $maxX = (float) $first['x'];
        $mvChecked = 0;
        $zeroMv = 0;
        $prevDySign = 0;
        $dySignChecks = 0;
        $dySignFlips = 0;

        for ($i = $startIdx; $i <= $endIdx; $i++) {
            $p = $points[$i];
            $yOffsets[] = (float) $p['y'] - (float) $first['y'];
            if ((float) $p['x'] > $maxX) {
                $maxX = (float) $p['x'];
            }
            if ($i === $startIdx) {
                continue;
            }
            $prev = $points[$i - 1];
            $dt = max(1.0, (float) $p['t'] - (float) $prev['t']);
            $dx = (float) $p['x'] - (float) $prev['x'];
            $dy = (float) $p['y'] - (float) $prev['y'];
            $seg = hypot($dx, $dy);
            $pathLen += $seg;
            $dts[] = $dt;
            $sp = $seg / $dt;
            $speeds[] = $sp;
            if (abs($dx) > 0.2) {
                $xSpeeds[] = abs($dx) / $dt;
            }
            if (abs($dy) > 0.05) {
                $sign = $dy > 0 ? 1 : -1;
                if ($prevDySign !== 0) {
                    $dySignChecks++;
                    if ($sign !== $prevDySign) {
                        $dySignFlips++;
                    }
                }
                $prevDySign = $sign;
            }
            if (count($speeds) >= 2) {
                $accels[] = ($sp - $speeds[count($speeds) - 2]) / $dt;
            }
            if ($seg > 1 && isset($p['mx']) && isset($p['my'])) {
                $mvChecked++;
                if ((float) $p['mx'] == 0.0 && (float) $p['my'] == 0.0) {
                    $zeroMv++;
                }
            }
        }

        $effectiveDur = max((float) $durationMs, array_sum($dts));
        $accelJitter = self::roundDigits(self::stddev($accels), 5);
        $yDevStd = self::roundDigits(self::stddev($yOffsets), 3);
        $straightDist = hypot((float) $last['x'] - (float) $first['x'], (float) $last['y'] - (float) $first['y']);
        $linearity = (is_finite($straightDist) && is_finite($pathLen) && $pathLen > 0)
            ? self::clamp(self::roundDigits($straightDist / $pathLen, 4), 0.0, 1.0)
            : 1.0;
        $overshootPx = self::roundDigits(max(0.0, $maxX - (float) $last['x']), 2);
        $meanDt = $dts !== [] ? array_sum($dts) / count($dts) : 0.0;
        $dtCv = $meanDt > 0 ? self::roundDigits(self::stddev($dts) / $meanDt, 4) : 0.0;
        $meanXSp = $xSpeeds !== [] ? array_sum($xSpeeds) / count($xSpeeds) : 0.0;
        $xSpeedCv = $meanXSp > 0 ? self::roundDigits(self::stddev($xSpeeds) / $meanXSp, 4) : 0.0;
        $ySignFlipRatio = $dySignChecks >= 6 ? self::roundDigits($dySignFlips / $dySignChecks, 3) : 0.0;
        $zeroMvRatio = $mvChecked >= 6 ? self::roundDigits($zeroMv / $mvChecked, 3) : 0.0;
        $speedStd = self::stddev($speeds);

        $anomalies = [];
        $score = 15.0
            + ($activeCount >= 12 ? 15.0 : ($activeCount >= 6 ? 7.0 : 0.0))
            + (($speedStd > 0.05 && $accelJitter > 0.0005) ? 20.0 : ($speedStd > 0.01 ? 8.0 : 0.0))
            + (($linearity < 0.9995 || $overshootPx > 0.5) ? 10.0 : 0.0);

        if ($durationMs >= 220 && $durationMs <= 4500) {
            $score += 22.0;
        } elseif ($durationMs >= 120 && $durationMs < 220) {
            $score += 8.0;
        } elseif ($durationMs < 80) {
            $score -= 12.0;
            $anomalies[] = 'instant-teleport';
        }

        if ($yDevStd >= 0.4 && $yDevStd <= 18) {
            $score += 22.0;
        } elseif ($yDevStd > 0 && $yDevStd < 0.4) {
            $score += 8.0;
        } elseif ($yDevStd == 0.0 && $activeCount >= 6) {
            $anomalies[] = 'zero-y-jitter';
        }

        if (!$ignoreUniformDt && !$isTouch && count($dts) >= 8 && $dtCv < self::UNIFORM_DT_CV_THRESHOLD) {
            $score -= 26.0;
            $anomalies[] = 'uniform-dt-cadence';
        }
        if ($mvChecked >= 6 && $zeroMvRatio >= 0.8) {
            $score -= 24.0;
            $anomalies[] = 'zero-movement-delta';
        }
        if (!$approached) {
            $score -= 20.0;
            $anomalies[] = 'no-approach-before-drag';
        }
        if ($activeCount >= 12 && count($xSpeeds) >= 10 && $xSpeedCv < 0.12 && $ySignFlipRatio >= 0.65) {
            $score = min($score - 26.0, 38.0);
            $anomalies[] = 'synthetic-y-noise';
        }
        if ($yDevStd == 0.0 && $speedStd < 0.02) {
            $score = min($score, 32.0);
            $anomalies[] = 'robotic-linear';
        }

        return [
            'pointCount' => $n,
            'durationMs' => $durationMs,
            'distanceX' => $distanceX,
            'targetDistance' => $targetDistance,
            'completed' => abs($distanceX - $targetDistance) <= $tolerancePx,
            'avgSpeedPxPerMs' => self::roundDigits(abs($distanceX) / $effectiveDur, 4),
            'maxSpeedPxPerMs' => self::roundDigits($speeds !== [] ? max($speeds) : 0.0, 4),
            'accelerationJitter' => $accelJitter,
            'yDeviationStd' => $yDevStd,
            'linearity' => $linearity,
            'overshootPx' => $overshootPx,
            'dtCv' => $dtCv,
            'zeroMovementRatio' => $zeroMvRatio,
            'xSpeedCv' => $xSpeedCv,
            'ySignFlipRatio' => $ySignFlipRatio,
            'approachedBeforeDrag' => $approached,
            'anomalies' => $anomalies,
            'humanScore' => (int) self::clamp((float) self::jsRound($score), 0.0, 100.0),
            'compactTrail' => self::downsampleTrail($points),
        ];
    }

    /**
     * @param array<int, mixed> $compactTrail
     * @param array<string, mixed> $context
     * @return array<string, mixed>
     */
    public static function reconstructFromCompactTrail(array $compactTrail, float $targetDistance, float $tolerancePx = 8.0, array $context = []): array
    {
        $x = 0.0;
        $y = 0.0;
        $t = 0.0;
        $pts = [];
        $flags = isset($context['zeroMvFlags']) && is_array($context['zeroMvFlags']) ? $context['zeroMvFlags'] : null;

        foreach ($compactTrail as $i => $step) {
            if (!is_array($step) || count($step) < 3) {
                continue;
            }
            if (!is_numeric($step[0]) || !is_numeric($step[1]) || !is_numeric($step[2])) {
                continue;
            }
            $dx = (float) $step[0];
            $dy = (float) $step[1];
            $dt = (float) $step[2];
            if (!is_finite($dx) || !is_finite($dy) || !is_finite($dt)) {
                continue;
            }
            if ($i > 0) {
                $x += $dx;
                $y += $dy;
                $t += max(0.0, $dt);
            }
            $pt = ['x' => $x, 'y' => $y, 't' => $t];
            if ($flags !== null && array_key_exists($i, $flags) && (is_int($flags[$i]) || is_float($flags[$i])) && is_finite((float) $flags[$i])) {
                $mv = ((float) $flags[$i] == 1.0) ? 0 : 1;
                $pt['mx'] = $mv;
                $pt['my'] = $mv;
            }
            $pts[] = $pt;
        }
        return self::analyze($pts, $targetDistance, $tolerancePx, $context);
    }
}
