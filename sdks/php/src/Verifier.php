<?php

declare(strict_types=1);

namespace Xxf\Server;

final class Verifier
{
    /**
     * @param array<string, string|array<int, string>|null> $headers
     * @return array{value: ?string, duplicate: bool}
     */
    private static function readHeader(array $headers, string $name): array
    {
        $target = strtolower($name);
        $found = null;
        foreach ($headers as $k => $raw) {
            if (strtolower((string) $k) !== $target || $raw === null) {
                continue;
            }
            $vals = is_string($raw) ? [$raw] : (is_array($raw) ? $raw : []);
            foreach ($vals as $item) {
                if (!is_string($item)) {
                    continue;
                }
                $v = trim($item);
                if ($v === '') {
                    continue;
                }
                if ($found !== null && $found !== $v) {
                    return ['value' => null, 'duplicate' => true];
                }
                $found = $v;
            }
        }
        return ['value' => $found, 'duplicate' => false];
    }

    private static function parseHttpBrowser(string $ua): string
    {
        if (preg_match('/Edg\//i', $ua) === 1) {
            return 'edge';
        }
        if (preg_match('/OPR\/|Opera/i', $ua) === 1) {
            return 'opera';
        }
        if (preg_match('/Firefox\/|FxiOS/i', $ua) === 1) {
            return 'firefox';
        }
        if (preg_match('/Chrome\/|Chromium\/|CriOS/i', $ua) === 1) {
            return 'chrome';
        }
        if (preg_match('/Safari\//i', $ua) === 1 && preg_match('/jsdom/i', $ua) !== 1) {
            return 'safari';
        }
        return 'other';
    }

    private static function parseHttpOs(string $text): string
    {
        $clean = trim(trim($text, "\"'"));
        if (preg_match('/iPhone|iPad|iPod|iOS/i', $clean) === 1) {
            return 'ios';
        }
        if (preg_match('/Android/i', $clean) === 1) {
            return 'android';
        }
        if (preg_match('/Macintosh|Mac OS X|macOS/i', $clean) === 1) {
            return 'macos';
        }
        if (preg_match('/Windows/i', $clean) === 1) {
            return 'windows';
        }
        if (preg_match('/Linux|X11|Ubuntu|Chrome\s*OS|CrOS/i', $clean) === 1) {
            return 'linux';
        }
        return 'other';
    }

    /**
     * @param array<string, mixed> $headers
     * @param array<string, mixed>|null $env
     * @return array{checked: bool, mismatch: bool, details: array<int, string>}
     */
    private static function verifyHttpConsistency(array $headers, ?array $env): array
    {
        if ($env === null) {
            return ['checked' => false, 'mismatch' => false, 'details' => []];
        }
        $httpUa = self::readHeader($headers, 'user-agent')['value'];
        $chPlatform = self::readHeader($headers, 'sec-ch-ua-platform')['value'];
        $chMobile = self::readHeader($headers, 'sec-ch-ua-mobile')['value'];
        if ($httpUa === null && $chPlatform === null && $chMobile === null) {
            return ['checked' => false, 'mismatch' => false, 'details' => []];
        }

        $details = [];
        $envBr = (string) ($env['br'] ?? '');
        $envOs = (string) ($env['os'] ?? '');
        $envMob = (bool) ($env['mob'] ?? false);

        if ($httpUa !== null) {
            if (preg_match('/HeadlessChrome|PhantomJS|Playwright|Puppeteer|curl\/|python-requests|Go-http-client|node-fetch|undici|axios\//i', $httpUa) === 1 && $envBr !== 'other') {
                $details[] = 'http-headless-or-cli-ua';
            }
            $hBr = self::parseHttpBrowser($httpUa);
            if ($hBr !== 'other' && $envBr !== 'other' && $hBr !== $envBr) {
                $details[] = "http-browser:{$hBr}!={$envBr}";
            }
            $hOs = self::parseHttpOs($httpUa);
            if ($hOs !== 'other' && $envOs !== 'other' && $hOs !== $envOs && !($hOs === 'macos' && $envOs === 'ios')) {
                $details[] = "http-ua-os:{$hOs}!={$envOs}";
            }
        }
        if ($chPlatform !== null) {
            $chOs = self::parseHttpOs($chPlatform);
            if ($chOs !== 'other' && $envOs !== 'other' && $chOs !== $envOs) {
                $details[] = "http-ch-platform:{$chOs}!={$envOs}";
            }
        }
        if ($chMobile === '?1' || $chMobile === '?0') {
            $mob = $chMobile === '?1';
            if ($mob !== $envMob) {
                $details[] = 'http-ch-mobile:' . ($mob ? 'true' : 'false') . '!=' . ($envMob ? 'true' : 'false');
            }
        }
        return ['checked' => true, 'mismatch' => $details !== [], 'details' => $details];
    }

    /**
     * @param array<string, string|array<int, string>|null> $headers
     * @param string|array<int|string, string> $secretKey
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public static function verifyRiskHeaders(array $headers, string|array $secretKey = '', array $options = []): array
    {
        $tokens = [];
        $fail = static function (string $error) use (&$tokens): array {
            return ['valid' => false, 'error' => $error, 'tokens' => $tokens];
        };

        $uaHdr = self::readHeader($headers, 'xxf-ua');
        $aliasHdr = self::readHeader($headers, 'xxf-token');
        $bhHdr = self::readHeader($headers, 'xxf-bh');
        $uidHdr = self::readHeader($headers, 'xxf-uid');
        $kidHdr = self::readHeader($headers, 'xxf-kid');
        if ($uaHdr['duplicate'] || $aliasHdr['duplicate'] || $bhHdr['duplicate'] || $uidHdr['duplicate'] || $kidHdr['duplicate']) {
            return $fail('Duplicate conflicting risk headers detected');
        }

        $uaRaw = $uaHdr['value'] ?? $aliasHdr['value'];
        if ($uaRaw === null) {
            return $fail('Missing required xxf-ua header');
        }
        if ($uaHdr['value'] !== null && $aliasHdr['value'] !== null && $uaHdr['value'] !== $aliasHdr['value']) {
            return $fail('Header smuggling mismatch: xxf-token does not match xxf-ua');
        }

        $keyForTokens = $secretKey;
        if (isset($options['deriveSession']) && is_array($options['deriveSession'])) {
            $ds = $options['deriveSession'];
            $kid = $kidHdr['value'];
            if ($kid === null) {
                return $fail('Missing xxf-kid header required by deriveSession');
            }
            $parts = Crypto::parseSessionKid($kid);
            if ($parts === null) {
                return $fail('Malformed xxf-kid header (expected <b64url appKey>.<windowStart>.<b64url nc>)');
            }
            $windowMs = (isset($ds['windowMs']) && (is_int($ds['windowMs']) || is_float($ds['windowMs'])) && $ds['windowMs'] > 0)
                ? (int) $ds['windowMs']
                : Crypto::DEFAULT_SESSION_WINDOW_MS;
            $skewMs = (isset($ds['skewMs']) && (is_int($ds['skewMs']) || is_float($ds['skewMs'])) && $ds['skewMs'] >= 0)
                ? (int) $ds['skewMs']
                : Crypto::DEFAULT_SESSION_SKEW_MS;
            $now = isset($options['nowMs']) ? (float) $options['nowMs'] : floor(microtime(true) * 1000);
            if ($now < $parts['windowStart'] - $skewMs || $now > $parts['windowStart'] + $windowMs + $skewMs) {
                return $fail(sprintf(
                    'Session key window out of range (kid window %d, accepted %d–%d, now %d)',
                    $parts['windowStart'],
                    $parts['windowStart'] - $skewMs,
                    $parts['windowStart'] + $windowMs + $skewMs,
                    (int) $now
                ));
            }
            $keyForTokens = [$kid => Crypto::deriveSessionKey((string) $ds['serverSecret'], $kid)];
        }

        $uaOpts = $options;
        $uaOpts['expectedKind'] = 'XXF';
        $uaDec = Crypto::decodeToken($uaRaw, $keyForTokens, $uaOpts);
        $tokens['ua'] = $uaDec;
        if (!$uaDec['valid'] || !isset($uaDec['payload'])) {
            return $fail((string) ($uaDec['error'] ?? 'Invalid xxf-ua token'));
        }
        $ua = $uaDec['payload'];

        $hasUid = false;
        $persistedUid = null;
        $uidDrifted = null;
        if ($uidHdr['value'] !== null) {
            $uidOpts = ['expectedKind' => 'UID'];
            if (isset($options['maxTokenBytes'])) {
                $uidOpts['maxTokenBytes'] = $options['maxTokenBytes'];
            }
            $uidDec = Crypto::decodeToken($uidHdr['value'], $keyForTokens, $uidOpts);
            $tokens['uid'] = $uidDec;
            if (!$uidDec['valid'] || !isset($uidDec['payload'])) {
                return $fail((string) ($uidDec['error'] ?? 'Invalid xxf-uid token'));
            }
            if (($uidDec['payload']['uid'] ?? null) !== ($ua['uid'] ?? null)) {
                return $fail('Cross-header UID mismatch between xxf-ua and xxf-uid');
            }
            $hasUid = true;
            $persistedUid = isset($uidDec['payload']['persistedUid']) && is_string($uidDec['payload']['persistedUid']) && $uidDec['payload']['persistedUid'] !== ''
                ? $uidDec['payload']['persistedUid']
                : null;
            $uidDrifted = $persistedUid !== null && $persistedUid !== ($ua['uid'] ?? null);
        } elseif (!empty($options['requireUid'])) {
            return $fail('Missing required xxf-uid header');
        }

        $serverSlider = null;
        if ($bhHdr['value'] !== null) {
            $bhOpts = $options;
            unset($bhOpts['expectedAppKey']);
            $bhOpts['expectedKind'] = 'BH';
            $bhOpts['expectedScene'] = $options['expectedScene'] ?? ($ua['sc'] ?? null);
            $bhDec = Crypto::decodeToken($bhHdr['value'], $keyForTokens, $bhOpts);
            $tokens['bh'] = $bhDec;
            if (!$bhDec['valid'] || !isset($bhDec['payload'])) {
                return $fail((string) ($bhDec['error'] ?? 'Invalid xxf-bh token'));
            }
            $bh = $bhDec['payload'];

            $maxDrift = isset($options['maxHeaderDriftMs']) ? (float) $options['maxHeaderDriftMs'] : 5000.0;
            if (isset($ua['ts'], $bh['ts']) && (is_int($ua['ts']) || is_float($ua['ts'])) && (is_int($bh['ts']) || is_float($bh['ts'])) && abs((float) $bh['ts'] - (float) $ua['ts']) > $maxDrift) {
                return $fail('Cross-header timestamp drift exceeded ' . (int) $maxDrift . 'ms');
            }
            if (($bh['sc'] ?? null) !== ($ua['sc'] ?? null)) {
                return $fail('Cross-header scene mismatch between xxf-ua and xxf-bh');
            }

            $verifyTrail = $options['verifySliderTrail'] ?? true;
            if (isset($bh['sl']) && is_array($bh['sl']) && $verifyTrail !== false) {
                $sl = $bh['sl'];
                $trail = isset($sl['compactTrail']) && is_array($sl['compactTrail']) ? $sl['compactTrail'] : [];
                if (count($trail) < 2) {
                    if (!empty($sl['completed']) || ((float) ($sl['humanScore'] ?? 0)) > 0) {
                        return $fail('Slider claims score or completion without compactTrail points');
                    }
                } else {
                    $isDownsampled = count($trail) >= 32;
                    $rawDtCv = $sl['dtCv'] ?? null;
                    $isTouch = ($sl['isTouch'] ?? false) === true;
                    $dtArtifact = $isTouch || ($isDownsampled && (!(is_int($rawDtCv) || is_float($rawDtCv)) || !is_finite((float) $rawDtCv) || (float) $rawDtCv >= Slider::UNIFORM_DT_CV_THRESHOLD));
                    $approached = array_key_exists('approachedBeforeDrag', $sl) ? (bool) $sl['approachedBeforeDrag'] : true;
                    if (isset($sl['approachRing']) && is_array($sl['approachRing'])) {
                        $recent = 0;
                        $near = false;
                        foreach ($sl['approachRing'] as $step) {
                            if (!is_array($step) || count($step) < 3 || !((is_int($step[0]) || is_float($step[0])) && (is_int($step[1]) || is_float($step[1])) && (is_int($step[2]) || is_float($step[2])))) {
                                continue;
                            }
                            $adx = (float) $step[0];
                            $ady = (float) $step[1];
                            $adt = (float) $step[2];
                            if (!is_finite($adx) || !is_finite($ady) || !is_finite($adt) || $adt < 0 || $adt > 600) {
                                continue;
                            }
                            $recent++;
                            if (hypot($adx, $ady) <= 90) {
                                $near = true;
                            }
                        }
                        $approached = $recent >= 2 && $near;
                    }
                    $ctx = [
                        'approachedBeforeDrag' => $approached,
                        'ignoreUniformDt' => $dtArtifact,
                    ];
                    if (isset($sl['zeroMvFlags']) && is_array($sl['zeroMvFlags'])) {
                        $ctx['zeroMvFlags'] = $sl['zeroMvFlags'];
                    }
                    $targetDist = (float) ($sl['targetDistance'] ?? 0);
                    $claimedDist = (float) ($sl['distanceX'] ?? 0);
                    $claimedScore = (float) ($sl['humanScore'] ?? 0);
                    $serverSlider = Slider::reconstructFromCompactTrail($trail, $targetDist, 8.0, $ctx);
                    if (abs($serverSlider['distanceX'] - $claimedDist) > 4) {
                        return $fail('Slider compactTrail distance mismatch (possible client tampering)');
                    }
                    if (!empty($sl['completed']) && abs($serverSlider['distanceX'] - $targetDist) > 12) {
                        return $fail('Slider completion claim contradicts compactTrail endpoint');
                    }
                    if (($claimedScore >= 50 && $serverSlider['humanScore'] < 45) || $claimedScore - $serverSlider['humanScore'] > 28) {
                        return $fail('Slider humanScore inflated beyond compactTrail evidence');
                    }
                }
            }
        } elseif (!empty($options['requireBehavior'])) {
            return $fail('Missing required xxf-bh header');
        }

        $verifyHttp = $options['verifyHttpHeaders'] ?? true;
        $env = isset($ua['env']) && is_array($ua['env']) ? $ua['env'] : null;
        $httpConsistency = $verifyHttp !== false
            ? self::verifyHttpConsistency($headers, $env)
            : ['checked' => false, 'mismatch' => false, 'details' => []];

        $extraCodes = [];
        if ($httpConsistency['mismatch']) {
            $extraCodes[] = 'xcol.http_ua_mismatch';
        }
        if ($uidDrifted === true) {
            $extraCodes[] = 'xcol.uid_drifted';
        }
        if (!empty($options['requiredCollectors']) && is_array($options['requiredCollectors'])) {
            $stMap = isset($ua['st']) && is_array($ua['st']) ? $ua['st'] : [];
            foreach ($options['requiredCollectors'] as $cid) {
                if (($stMap[$cid] ?? null) !== 'ok') {
                    $extraCodes[] = 'xcol.core_collector_missing';
                    break;
                }
            }
        }

        $rawCodes = isset($ua['bc']) && is_array($ua['bc']) ? $ua['bc'] : (isset($ua['br']) && is_array($ua['br']) ? $ua['br'] : []);
        $uaCodes = [];
        foreach (array_merge($rawCodes, Risk::automationMaskToCodes($ua['am'] ?? 0), $extraCodes) as $c) {
            if (is_string($c) && Risk::isReasonCode($c) && !in_array($c, $uaCodes, true)) {
                $uaCodes[] = $c;
            }
        }

        $policy = isset($options['policy']) && is_array($options['policy']) ? $options['policy'] : [];
        $tp = isset($ua['bh']['tp']) && (is_int($ua['bh']['tp']) || is_float($ua['bh']['tp'])) ? (int) $ua['bh']['tp'] : 0;
        $verdict = $uaCodes !== []
            ? Risk::evaluateFromCodes($uaCodes, $policy, $tp)
            : [
                'label' => $ua['vl'] ?? 'HUMAN',
                'botScore' => $ua['bs'] ?? 0,
                'codes' => $uaCodes,
                'reasons' => isset($ua['br']) && is_array($ua['br']) ? array_values($ua['br']) : [],
            ];

        if (isset($tokens['bh']) && $tokens['bh']['valid'] && isset($tokens['bh']['payload'])) {
            $bh = $tokens['bh']['payload'];
            $collectorCodes = array_values(array_filter(
                $uaCodes,
                static fn (string $c): bool => str_starts_with($c, 'auto.') || str_starts_with($c, 'xcol.')
            ));
            $mergedSlider = null;
            if (isset($bh['sl']) && is_array($bh['sl'])) {
                $sl = $bh['sl'];
                $anoms = isset($sl['anomalies']) && is_array($sl['anomalies']) ? array_values($sl['anomalies']) : [];
                $hs = (float) ($sl['humanScore'] ?? 0);
                if ($serverSlider !== null) {
                    $hs = min($hs, (float) $serverSlider['humanScore']);
                    foreach ($serverSlider['anomalies'] as $a) {
                        if (!in_array($a, $anoms, true)) {
                            $anoms[] = $a;
                        }
                    }
                }
                $mergedSlider = ['humanScore' => $hs, 'dtCv' => $sl['dtCv'] ?? 0, 'anomalies' => $anoms];
            }
            $behavior = isset($bh['bh']) && is_array($bh['bh']) ? $bh['bh'] : null;
            $verdict = Risk::evaluateMerged($collectorCodes, $behavior, $mergedSlider, $policy);
        }

        $out = [
            'valid' => true,
            'uid' => $ua['uid'] ?? null,
            'scene' => $ua['sc'] ?? null,
            'appKey' => $ua['app'] ?? null,
            'verdict' => $verdict,
            'httpConsistency' => $httpConsistency,
            'serverSliderReport' => $serverSlider,
            'tokens' => $tokens,
        ];
        if ($hasUid) {
            $out['persistedUid'] = $persistedUid;
            $out['uidDrifted'] = $uidDrifted;
        }
        if (isset($uaDec['keyId'])) {
            $out['keyId'] = $uaDec['keyId'];
        }
        return $out;
    }
}
