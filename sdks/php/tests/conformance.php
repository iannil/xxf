<?php

declare(strict_types=1);

require_once __DIR__ . '/../src/Crypto.php';
require_once __DIR__ . '/../src/Slider.php';
require_once __DIR__ . '/../src/Risk.php';
require_once __DIR__ . '/../src/Fingerprint.php';
require_once __DIR__ . '/../src/Verifier.php';

use Xxf\Server\Crypto;
use Xxf\Server\Fingerprint;
use Xxf\Server\Risk;
use Xxf\Server\Verifier;

$vectorsPath = __DIR__ . '/../../../tests/conformance/vectors.json';
$vectors = json_decode((string) file_get_contents($vectorsPath), true, 512, JSON_THROW_ON_ERROR);

$failures = 0;
$assert = static function (bool $cond, string $msg) use (&$failures): void {
    if (!$cond) {
        fwrite(STDERR, "FAIL: {$msg}\n");
        $failures++;
    }
};

// sessionKeys
foreach ($vectors['sessionKeys']['issueCases'] as $sc) {
    $got = Crypto::issueSessionKey($sc['serverSecret'], $sc['appKey'], $sc['nc'], $sc['windowMs'], $sc['now']);
    $assert($got === $sc['expected'], "sessionKey issue {$sc['name']}");
    $assert(Crypto::deriveSessionKey($sc['serverSecret'], $got['kid']) === $got['sessionKey'], "sessionKey derive {$sc['name']}");
    $parsed = Crypto::parseSessionKid($got['kid']);
    $assert(
        $parsed === ['appKey' => $sc['appKey'], 'windowStart' => $got['windowStart'], 'nc' => $sc['nc']],
        "sessionKey parse {$sc['name']}"
    );
}
foreach ($vectors['sessionKeys']['malformedKids'] as $bad) {
    $assert(Crypto::parseSessionKid($bad) === null, "malformed kid {$bad}");
}

// tokens
foreach ($vectors['tokens'] as $tc) {
    $opts = $tc['options'];
    if (!empty($opts['replayCheck'])) {
        unset($opts['replayCheck']);
        $opts['consumeNonce'] = static fn (string $nc, mixed $ttl): bool => true;
    } elseif (isset($opts['replaySeen'])) {
        $seen = array_fill_keys($opts['replaySeen'], true);
        unset($opts['replaySeen']);
        $opts['consumeNonce'] = static function (string $nc, mixed $ttl) use (&$seen): bool {
            if (isset($seen[$nc])) {
                return false;
            }
            $seen[$nc] = true;
            return true;
        };
    }
    $got = Crypto::decodeToken($tc['token'], $tc['keys'], $opts);
    $exp = $tc['expected'];
    $assert($got['valid'] === $exp['valid'], "token {$tc['name']} valid");
    if (!$exp['valid']) {
        $assert(str_contains((string) ($got['error'] ?? ''), $exp['errorContains']), "token {$tc['name']} error: " . ($got['error'] ?? ''));
    } else {
        $assert($got['kind'] === $exp['kind'], "token {$tc['name']} kind");
        if (isset($exp['keyId'])) {
            $assert(($got['keyId'] ?? null) === $exp['keyId'], "token {$tc['name']} keyId");
        }
        $assert($got['saltHex'] === $exp['saltHex'], "token {$tc['name']} saltHex");
        $assert($got['macHex'] === $exp['macHex'], "token {$tc['name']} macHex");
        $assert($got['crc32Hex'] === $exp['crc32Hex'], "token {$tc['name']} crc32Hex");
    }
}

// headers
foreach ($vectors['headers'] as $hc) {
    $got = Verifier::verifyRiskHeaders($hc['headers'], $hc['keys'], $hc['options']);
    $exp = $hc['expected'];
    $assert($got['valid'] === $exp['valid'], "header {$hc['name']} valid: " . ($got['error'] ?? ''));
    if (!$exp['valid']) {
        $assert(str_contains((string) ($got['error'] ?? ''), $exp['errorContains']), "header {$hc['name']} error");
        continue;
    }
    $assert($got['uid'] === $exp['uid'], "header {$hc['name']} uid");
    $assert($got['scene'] === $exp['scene'], "header {$hc['name']} scene");
    $assert($got['appKey'] === $exp['appKey'], "header {$hc['name']} appKey");
    if (isset($exp['keyId'])) {
        $assert(($got['keyId'] ?? null) === $exp['keyId'], "header {$hc['name']} keyId");
    }
    if (array_key_exists('uidDrifted', $exp)) {
        $assert(($got['uidDrifted'] ?? null) === $exp['uidDrifted'], "header {$hc['name']} uidDrifted");
    }
    if (array_key_exists('persistedUid', $exp)) {
        $assert(($got['persistedUid'] ?? null) === $exp['persistedUid'], "header {$hc['name']} persistedUid");
    }
    $assert($got['httpConsistency'] === $exp['httpConsistency'], "header {$hc['name']} httpConsistency");
    $gotVerdict = [
        'label' => $got['verdict']['label'],
        'botScore' => $got['verdict']['botScore'],
        'codes' => $got['verdict']['codes'],
    ];
    $assert($gotVerdict === $exp['verdict'], "header {$hc['name']} verdict");
    if (isset($exp['serverSliderReport'])) {
        $sl = $got['serverSliderReport'];
        $assert(abs((float) $sl['distanceX'] - (float) $exp['serverSliderReport']['distanceX']) < 1e-6, "header {$hc['name']} slider distanceX");
        $assert($sl['completed'] === $exp['serverSliderReport']['completed'], "header {$hc['name']} slider completed");
        $assert($sl['humanScore'] === $exp['serverSliderReport']['humanScore'], "header {$hc['name']} slider humanScore");
        $assert($sl['anomalies'] === $exp['serverSliderReport']['anomalies'], "header {$hc['name']} slider anomalies");
    }
}

// fingerprints
foreach ($vectors['fingerprints'] as $fc) {
    $got = Fingerprint::compare($fc['fpA'], $fc['fpB']);
    $exp = $fc['expected'];
    $assert(abs((float) $got['similarity'] - (float) $exp['similarity']) < 1e-6, "fingerprint {$fc['name']} similarity");
    $assert($got['comparableCount'] === $exp['comparableCount'], "fingerprint {$fc['name']} comparableCount");
    $assert($got['matched'] === $exp['matched'], "fingerprint {$fc['name']} matched");
    $assert($got['changed'] === $exp['changed'], "fingerprint {$fc['name']} changed");
    $assert($got['missing'] === $exp['missing'], "fingerprint {$fc['name']} missing");
    $assert($got['sameDeviceLikelihood'] === $exp['sameDeviceLikelihood'], "fingerprint {$fc['name']} sameDeviceLikelihood");
}

// risk
foreach ($vectors['risk'] as $rc) {
    $maskCodes = Risk::automationMaskToCodes($rc['mask']);
    $assert($maskCodes === $rc['expectedMaskCodes'], "risk {$rc['name']} maskCodes");
    $merged = array_values(array_unique(array_merge($maskCodes, $rc['codes'])));
    $v = Risk::evaluateFromCodes($merged, [], (int) $rc['teleportCount']);
    $got = ['label' => $v['label'], 'botScore' => $v['botScore'], 'codes' => $v['codes']];
    $assert($got === $rc['expectedVerdict'], "risk {$rc['name']} verdict");
}

// regressions
foreach (['AA.².AA', 'AA..AA', 'AA.+123.AA', 'AA.-1.AA', 'AA.9007199254740992.AA'] as $bad) {
    $assert(Crypto::parseSessionKid($bad) === null, "regression malformed kid {$bad}");
}
$firstTok = $vectors['tokens'][0];
// expectedKind passed by caller must NOT override 'XXF' on xxf-ua
$overrideRes = Verifier::verifyRiskHeaders(['xxf-ua' => $firstTok['token']], $firstTok['keys'], ['expectedKind' => 'UID']);
$assert($overrideRes['valid'] === true, 'regression expectedKind cannot override XXF on xxf-ua');
// numeric strings in behavior payload must be ignored (strict int/float parity with JS/Go/Python)
$strBhVerdict = Risk::evaluateMerged([], ['clicks' => '5', 'centerClickRatio' => '0.9'], null);
$assert($strBhVerdict['codes'] === [], 'regression numeric string behavior fields ignored');
// duplicate identical risk headers must pass
$dupOk = Verifier::verifyRiskHeaders(['XXF-UA' => [$firstTok['token'], '  ' . $firstTok['token'] . '  ']], $firstTok['keys']);
$assert($dupOk['valid'] === true, 'regression duplicate identical header allowed');
// consumeNonce exception must fail closed
$boom = Crypto::decodeToken($firstTok['token'], $firstTok['keys'], [
    'consumeNonce' => static fn (): bool => throw new \RuntimeException('redis down'),
]);
$assert($boom['valid'] === false && str_contains((string) ($boom['error'] ?? ''), 'Nonce store error'), 'regression consumeNonce exception fail-closed');

if ($failures > 0) {
    fwrite(STDERR, "\n{$failures} conformance check(s) failed.\n");
    exit(1);
}
echo "OK: all PHP conformance vectors passed.\n";
