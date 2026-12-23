<?php

declare(strict_types=1);

namespace Xxf\Server;

final class Fingerprint
{
    /** @var array<int, string> */
    public const ALL_COLLECTOR_IDS = [
        'navigator', 'screen', 'canvas', 'webgl', 'fonts',
        'plugins', 'mediaCodecs', 'webrtc', 'mediaDevices', 'automation', 'audio',
    ];

    /** @var array<string, float> */
    public const DEFAULT_WEIGHTS = [
        'webgl' => 2.0,
        'audio' => 2.0,
        'canvas' => 1.8,
        'fonts' => 1.5,
        'navigator' => 1.2,
        'mediaCodecs' => 1.0,
        'screen' => 0.8,
        'plugins' => 0.4,
        'webrtc' => 0.4,
        'mediaDevices' => 0.4,
        'automation' => 0.2,
    ];

    /**
     * @param array<string, string> $fpA
     * @param array<string, string> $fpB
     * @param array<string, float> $weights
     * @return array<string, mixed>
     */
    public static function compare(array $fpA, array $fpB, array $weights = []): array
    {
        $matched = [];
        $changed = [];
        $missing = [];
        $matchedWeight = 0.0;
        $totalWeight = 0.0;

        foreach (self::ALL_COLLECTOR_IDS as $id) {
            $a = isset($fpA[$id]) && is_string($fpA[$id]) ? trim($fpA[$id]) : '';
            $b = isset($fpB[$id]) && is_string($fpB[$id]) ? trim($fpB[$id]) : '';
            if ($a === '' || $b === '') {
                $missing[] = $id;
                continue;
            }
            $rawW = $weights[$id] ?? null;
            $w = (is_int($rawW) || is_float($rawW)) && is_finite((float) $rawW) && (float) $rawW >= 0
                ? (float) $rawW
                : self::DEFAULT_WEIGHTS[$id];
            $totalWeight += $w;
            if ($a === $b) {
                $matched[] = $id;
                $matchedWeight += $w;
            } else {
                $changed[] = $id;
            }
        }

        $comparable = count($matched) + count($changed);
        $similarity = $totalWeight > 0 ? Slider::roundDigits($matchedWeight / $totalWeight, 4) : 0.0;
        $likelihood = ($comparable >= 3 && $similarity >= 0.8)
            ? 'high'
            : (($comparable >= 2 && $similarity >= 0.55) ? 'medium' : 'low');

        return [
            'similarity' => $similarity,
            'comparableCount' => $comparable,
            'matched' => $matched,
            'changed' => $changed,
            'missing' => $missing,
            'sameDeviceLikelihood' => $likelihood,
        ];
    }
}
