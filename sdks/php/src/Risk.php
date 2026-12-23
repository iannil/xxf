<?php

declare(strict_types=1);

namespace Xxf\Server;

final class Risk
{
    public const DEFAULT_SUSPICIOUS_THRESHOLD = 25;
    public const DEFAULT_BOT_THRESHOLD = 50;

    /** @var array<string, array{0: int, 1: string}> */
    public const RULES = [
        'auto.webdriver' => [45, 'navigator.webdriver === true'],
        'auto.headless_ua' => [40, 'Headless / automation User-Agent'],
        'auto.globals' => [45, 'Automation globals'],
        'auto.cdp_runtime' => [45, 'CDP Runtime.enable side-channel triggered'],
        'auto.zero_outer' => [25, 'Zero outer window dimensions'],
        'auto.tostring_tamper' => [30, 'Function.prototype.toString tampered'],
        'auto.coarse_clock' => [5, 'Coarse performance.now() clock'],
        'auto.webdriver_own_prop' => [35, 'Stealth navigator.webdriver own-property override'],
        'auto.chrome_missing' => [25, 'Desktop Chrome UA missing window.chrome runtime'],
        'auto.empty_languages' => [20, 'Empty navigator.languages array'],
        'auto.iframe_mismatch' => [40, 'Top-window vs iframe navigator mismatch'],
        'auto.proto_hook' => [35, 'Native browser prototype getter/method hooked'],
        'auto.engine_ua_mismatch' => [35, 'JS engine contradicts claimed browser User-Agent'],
        'xcol.software_webgl' => [20, 'Software / virtual WebGL renderer'],
        'xcol.os_font_mismatch' => [22, 'Claimed OS contradicts detected system fonts'],
        'xcol.mobile_touch_mismatch' => [20, 'Mobile UA contradicts desktop pointer/touch hardware'],
        'xcol.screen_bounds' => [20, 'Impossible screen available bounds (> physical dimensions)'],
        'xcol.fp_noise_poisoned' => [18, 'Randomized Canvas/WebGL/Audio anti-fingerprint noise detected'],
        'xcol.gpu_os_mismatch' => [24, 'Claimed OS contradicts WebGL GPU/driver'],
        'xcol.ua_ch_mismatch' => [24, 'User-Agent contradicts platform or Client Hints'],
        'xcol.headless_peripherals' => [16, 'Desktop Chrome reports zero media devices and zero plugins'],
        'xcol.http_ua_mismatch' => [28, 'HTTP request headers contradict JS navigator claims'],
        'xcol.uid_drifted' => [15, 'Session persistedUid differs from current device hardware UID'],
        'xcol.core_collector_missing' => [20, 'Required browser probe missing or failed'],
        'bh.untrusted_events' => [35, 'Untrusted synthetic DOM events'],
        'bh.cursor_teleport' => [22, 'Cursor teleported without path'],
        'bh.no_approach_multi' => [30, 'Clicks without pointer approach'],
        'bh.no_approach_once' => [18, 'Clicked without prior pointer approach (1x)'],
        'bh.center_clicks' => [28, 'Exact element-center clicks'],
        'bh.zero_movement' => [30, 'CDP-like pointermove: movementX/Y=0'],
        'bh.low_pointer_entropy' => [15, 'Low pointer directional entropy'],
        'bh.short_click_hold' => [16, 'Programmatic <=5ms click holds'],
        'bh.uniform_key_cadence' => [18, 'Robotic uniform typing cadence'],
        'bh.zero_key_hold' => [20, 'Synthetic near-zero key hold time'],
        'bh.synthetic_input' => [22, 'DOM insertText without keydown'],
        'bh.zero_hover_dwell' => [14, 'Instant clicks with near-zero hover dwell'],
        'bh.programmatic_scroll' => [14, 'Programmatic scrolling without wheel/touch/key input'],
        'bh.ring_stuffing' => [15, 'Press timed like approach-ring stuffing'],
        'sl.uniform_dt' => [20, 'Uniform slider timing interval'],
        'sl.zero_movement' => [20, 'Slider drag missing hardware movementX/Y'],
        'sl.no_approach' => [15, 'Slider grabbed without pointer approach'],
        'sl.synthetic_trail' => [30, 'Slider trajectory synthetic'],
    ];

    /** @var array<int, string> */
    private const AUTOMATION_MASK_CODES = [
        'auto.webdriver', 'auto.headless_ua', 'auto.zero_outer', 'auto.globals',
        'auto.tostring_tamper', 'auto.coarse_clock', 'auto.cdp_runtime',
        'auto.webdriver_own_prop', 'auto.chrome_missing', 'auto.empty_languages',
        'auto.iframe_mismatch', 'auto.proto_hook', 'auto.engine_ua_mismatch',
    ];

    public static function isReasonCode(string $code): bool
    {
        return array_key_exists($code, self::RULES);
    }

    /** @return array<int, string> */
    public static function automationMaskToCodes(mixed $mask): array
    {
        if ((!is_int($mask) && !is_float($mask)) || !is_finite((float) $mask) || (float) $mask <= 0) {
            return [];
        }
        $m = (int) $mask;
        $out = [];
        foreach (self::AUTOMATION_MASK_CODES as $i => $code) {
            if (($m & (1 << $i)) !== 0) {
                $out[] = $code;
            }
        }
        return $out;
    }

    /**
     * @param array<string, mixed> $policy
     * @param array<string, bool> $disabled
     */
    private static function weight(string $code, array $policy, array $disabled): float
    {
        if (isset($disabled[$code])) {
            return 0.0;
        }
        $custom = $policy['weights'][$code] ?? null;
        if ((is_int($custom) || is_float($custom)) && is_finite((float) $custom) && (float) $custom >= 0) {
            return (float) $custom;
        }
        return (float) self::RULES[$code][0];
    }

    /**
     * @param array<int, string> $codes
     * @param array<int, string> $reasons
     * @param array<string, mixed> $policy
     * @return array{label: string, botScore: int, codes: array<int, string>, reasons: array<int, string>}
     */
    private static function verdict(float $score, array $codes, array $reasons, array $policy): array
    {
        $botScore = (int) Slider::clamp((float) Slider::jsRound($score), 0.0, 100.0);
        $suspTh = $policy['suspiciousThreshold'] ?? self::DEFAULT_SUSPICIOUS_THRESHOLD;
        $botTh = $policy['botThreshold'] ?? self::DEFAULT_BOT_THRESHOLD;
        $label = $botScore >= $botTh ? 'BOT_OR_AI' : ($botScore >= $suspTh ? 'SUSPICIOUS' : 'HUMAN');
        return ['label' => $label, 'botScore' => $botScore, 'codes' => $codes, 'reasons' => $reasons];
    }

    /**
     * @param array<int, string> $inputCodes
     * @param array<string, mixed> $policy
     * @return array{label: string, botScore: int, codes: array<int, string>, reasons: array<int, string>}
     */
    public static function evaluateFromCodes(array $inputCodes, array $policy = [], int $teleportCount = 0): array
    {
        $disabled = array_fill_keys($policy['disabledCodes'] ?? [], true);
        $seen = [];
        $codes = [];
        $reasons = [];
        $score = 0.0;
        $sliderAnomPts = 0.0;

        foreach ($inputCodes as $code) {
            if (!is_string($code) || !self::isReasonCode($code) || isset($disabled[$code]) || isset($seen[$code])) {
                continue;
            }
            $seen[$code] = true;
            if ($code === 'sl.synthetic_trail') {
                continue;
            }
            $pts = self::weight($code, $policy, $disabled);
            if ($code === 'bh.cursor_teleport') {
                $tp = $teleportCount > 1 ? $teleportCount : 1;
                $pts = min(max(40.0, $pts), $tp * $pts);
            }
            if ($code === 'sl.uniform_dt' || $code === 'sl.zero_movement' || $code === 'sl.no_approach') {
                $sliderAnomPts += $pts;
            }
            $score += $pts;
            $codes[] = $code;
            $reasons[] = self::RULES[$code][1];
        }

        if (isset($seen['sl.synthetic_trail']) && !isset($disabled['sl.synthetic_trail'])) {
            $score += max(0.0, self::weight('sl.synthetic_trail', $policy, $disabled) - $sliderAnomPts);
            $codes[] = 'sl.synthetic_trail';
            $reasons[] = self::RULES['sl.synthetic_trail'][1];
        }

        return self::verdict($score, $codes, $reasons, $policy);
    }

    /**
     * @param array<int, string> $presetCodes
     * @param array<string, mixed>|null $behavior
     * @param array<string, mixed>|null $slider
     * @param array<string, mixed> $policy
     * @return array{label: string, botScore: int, codes: array<int, string>, reasons: array<int, string>}
     */
    public static function evaluateMerged(array $presetCodes, ?array $behavior, ?array $slider, array $policy = []): array
    {
        $disabled = array_fill_keys($policy['disabledCodes'] ?? [], true);
        $seen = [];
        $codes = [];
        $reasons = [];
        $score = 0.0;

        $add = static function (bool $cond, string $code, string $detail = '', ?float $overridePts = null) use (&$score, &$seen, &$codes, &$reasons, $policy, $disabled): float {
            if (!$cond || isset($disabled[$code]) || isset($seen[$code])) {
                return 0.0;
            }
            $pts = $overridePts ?? self::weight($code, $policy, $disabled);
            $seen[$code] = true;
            $score += $pts;
            $codes[] = $code;
            $reasons[] = $detail !== '' ? self::RULES[$code][1] . ' ' . $detail : self::RULES[$code][1];
            return $pts;
        };

        foreach ($presetCodes as $c) {
            if (self::isReasonCode($c)) {
                $add(true, $c);
            }
        }

        if ($behavior !== null) {
            $isNum = static fn (mixed $v): bool => (is_int($v) || is_float($v)) && is_finite((float) $v);
            $num = static fn (string $k, float $def = 0.0): float => (isset($behavior[$k]) && $isNum($behavior[$k])) ? (float) $behavior[$k] : $def;
            $totalEvents = $num('totalEvents');
            $trustedRatio = $num('trustedRatio', 1.0);
            $teleportCount = $num('teleportCount');
            $noApp = $num('clickWithoutApproachCount');
            $clicks = $num('clicks');
            $cc = $num('centerClickCount');
            $ccRatio = $num('centerClickRatio');
            $rawMv = $num('rawPointerMoves');
            $zm = $num('zeroMovementRatio');
            $pm = $num('pointerMoves');
            $hasPe = isset($behavior['pointerEntropy']) && $isNum($behavior['pointerEntropy']);
            $pe = $num('pointerEntropy');
            $sh = $num('shortHoldClickCount');
            $kp = $num('keyPresses');
            $hasKc = isset($behavior['keyIntervalCv']) && $isNum($behavior['keyIntervalCv']);
            $kc = $num('keyIntervalCv');
            $hasKis = isset($behavior['keyIntervalSamples']) && $isNum($behavior['keyIntervalSamples']);
            $kis = $num('keyIntervalSamples');
            $khs = $num('keyHoldSamples');
            $kh = $num('keyHoldAvgMs');
            $si = $num('syntheticInputCount');
            $hds = $num('hoverDwellSamples');
            $hd = $num('avgHoverDwellMs');
            $psc = $num('programmaticScrollCount');
            $rs = $num('ringStuffingCount');

            $add($totalEvents >= 3 && $trustedRatio < 0.5, 'bh.untrusted_events', '(' . Slider::jsRound($trustedRatio * 100) . '% trusted)');
            if ($teleportCount > 0) {
                $unit = self::weight('bh.cursor_teleport', $policy, $disabled);
                $add(true, 'bh.cursor_teleport', "({$teleportCount}x)", min(max(40.0, $unit), $teleportCount * $unit));
            }
            $add($noApp >= 2, 'bh.no_approach_multi', "({$noApp}x)");
            $add($noApp == 1.0, 'bh.no_approach_once');
            $add($rs >= 1, 'bh.ring_stuffing', "({$rs})");
            $add($clicks >= 2 && $ccRatio >= 0.6, 'bh.center_clicks', "({$cc}/{$clicks})");
            $add($rawMv >= 8 && $zm >= 0.75, 'bh.zero_movement', '(' . Slider::jsRound($zm * 100) . '%)');
            $add($hasPe && $rawMv >= 15 && $pm >= 20 && $pe >= 0 && $pe < 0.35, 'bh.low_pointer_entropy', "({$pe})");
            $add($clicks >= 3 && $sh >= 3 && $sh / $clicks >= 0.6, 'bh.short_click_hold', "({$sh}/{$clicks})");
            $hasKeyCadence = $hasKc && ($hasKis ? $kis >= 5 : $kc > 0);
            $add($kp >= 8 && $hasKeyCadence && $kc >= 0 && $kc < 0.08, 'bh.uniform_key_cadence', "(cv={$kc})");
            $add($khs >= 5 && $kh >= 0 && $kh < 8, 'bh.zero_key_hold', "({$kh}ms)");
            $add($si >= 2, 'bh.synthetic_input', "({$si}x)");
            $add($hds >= 3 && $hd >= 0 && $hd <= 12, 'bh.zero_hover_dwell', "({$hd}ms)");
            $add($psc >= 5, 'bh.programmatic_scroll', "({$psc}x)");
        }

        if ($slider !== null) {
            $anomalies = $slider['anomalies'] ?? [];
            $dtCv = $slider['dtCv'] ?? 0;
            $humanScore = (float) ($slider['humanScore'] ?? 0);
            $anomPts = 0.0;
            $anomPts += $add(in_array('uniform-dt-cadence', $anomalies, true), 'sl.uniform_dt', "(dtCv={$dtCv})");
            $anomPts += $add(in_array('zero-movement-delta', $anomalies, true), 'sl.zero_movement');
            $anomPts += $add(in_array('no-approach-before-drag', $anomalies, true), 'sl.no_approach');
            if ($humanScore < 45) {
                $detail = $anomalies !== [] ? "({$humanScore}/100: " . implode(', ', $anomalies) . ')' : "({$humanScore}/100)";
                $add(true, 'sl.synthetic_trail', $detail, max(0.0, self::weight('sl.synthetic_trail', $policy, $disabled) - $anomPts));
            }
        }

        return self::verdict($score, $codes, $reasons, $policy);
    }
}
