<?php

declare(strict_types=1);

namespace Xxf\Server;

final class Crypto
{
    public const TOKEN_VERSION = 1;
    public const MAC_BYTES = 16;
    public const DEFAULT_MAX_TOKEN_BYTES = 16384;
    public const DEFAULT_CLOCK_SKEW_MS = 5000;
    public const DEFAULT_SESSION_WINDOW_MS = 1800000;
    public const DEFAULT_SESSION_SKEW_MS = 300000;
    private const SESSION_KEY_DOMAIN = 'xxf-session-v1';
    private const MAX_SAFE_INT = 9007199254740991;

    private const KIND_TO_BYTE = [
        'XXF' => 1,
        'UID' => 2,
        'BH' => 3,
    ];

    private const KIND_PREFIXES = [
        ['XXF', 'XXF1!'],
        ['UID', 'UID1.'],
        ['BH', 'BH1!'],
    ];

    private const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

    /** @var array<int, int>|null */
    private static ?array $b64Lut = null;

    /** @return array<int, int> */
    private static function lut(): array
    {
        if (self::$b64Lut === null) {
            self::$b64Lut = array_fill(0, 128, -1);
            $len = strlen(self::B64);
            for ($i = 0; $i < $len; $i++) {
                self::$b64Lut[ord(self::B64[$i])] = $i;
            }
        }
        return self::$b64Lut;
    }

    public static function base64UrlEncode(string $bytes): string
    {
        $len = strlen($bytes);
        $out = '';
        for ($i = 0; $i < $len; $i += 3) {
            $b0 = ord($bytes[$i]);
            $b1 = ($i + 1 < $len) ? ord($bytes[$i + 1]) : 0;
            $b2 = ($i + 2 < $len) ? ord($bytes[$i + 2]) : 0;
            $out .= self::B64[($b0 >> 2) & 63];
            $out .= self::B64[(($b0 & 3) << 4) | ($b1 >> 4)];
            if ($i + 1 < $len) {
                $out .= self::B64[(($b1 & 15) << 2) | ($b2 >> 6)];
            }
            if ($i + 2 < $len) {
                $out .= self::B64[$b2 & 63];
            }
        }
        return $out;
    }

    public static function base64UrlDecode(string $text): string
    {
        $len = strlen($text);
        if ($len === 0) {
            return '';
        }
        if ($len % 4 === 1) {
            throw new \InvalidArgumentException('Invalid base64url length');
        }
        $lut = self::lut();
        $outLen = ($len * 3) >> 2;
        $out = '';
        $val = static function (int $idx) use ($text, $len, $lut): int {
            if ($idx >= $len) {
                return 0;
            }
            $code = ord($text[$idx]);
            return $code < 128 ? $lut[$code] : -1;
        };
        $pos = 0;
        for ($i = 0; $i < $len; $i += 4) {
            $v0 = $val($i);
            $v1 = $val($i + 1);
            $v2 = $val($i + 2);
            $v3 = $val($i + 3);
            if (($v0 | $v1 | $v2 | $v3) < 0) {
                throw new \InvalidArgumentException('Invalid base64url character');
            }
            if ($i + 2 >= $len && ($v1 & 0x0f) !== 0) {
                throw new \InvalidArgumentException('Non-canonical base64url padding');
            }
            if ($i + 2 < $len && $i + 3 >= $len && ($v2 & 0x03) !== 0) {
                throw new \InvalidArgumentException('Non-canonical base64url padding');
            }
            $out .= chr((($v0 << 2) | ($v1 >> 4)) & 0xff);
            $pos++;
            if ($i + 2 < $len && $pos < $outLen) {
                $out .= chr(((($v1 & 15) << 4) | ($v2 >> 2)) & 0xff);
                $pos++;
            }
            if ($i + 3 < $len && $pos < $outLen) {
                $out .= chr(((($v2 & 3) << 6) | $v3) & 0xff);
                $pos++;
            }
        }
        return $out;
    }

    private static function streamCipher(string $data, string $secretKey, string $salt): string
    {
        $baseKey = hash('sha256', $secretKey . "\x00" . $salt, true);
        $len = strlen($data);
        $out = '';
        $ctr = 0;
        for ($off = 0; $off < $len; $off += 32) {
            $ks = hash('sha256', $baseKey . pack('N', $ctr), true);
            $chunk = substr($data, $off, 32);
            $chunkLen = strlen($chunk);
            $out .= $chunk ^ substr($ks, 0, $chunkLen);
            $ctr++;
        }
        return $out;
    }

    private static function computeTokenMac(string $headerAndCipher, string $secretKey): string
    {
        return substr(hash_hmac('sha256', $headerAndCipher, $secretKey, true), 0, self::MAC_BYTES);
    }

    /**
     * @param string|array<int|string, string> $secretKey
     * @return array<int, array{keyId: ?string, key: string}>
     */
    private static function resolveKeyCandidates(string|array $secretKey): array
    {
        if (is_string($secretKey)) {
            return $secretKey !== '' ? [['keyId' => null, 'key' => $secretKey]] : [];
        }
        $isAssoc = false;
        $idx = 0;
        foreach (array_keys($secretKey) as $k) {
            if ($k !== $idx++) {
                $isAssoc = true;
                break;
            }
        }
        $out = [];
        foreach ($secretKey as $k => $v) {
            if (!is_string($v) || $v === '') {
                continue;
            }
            $out[] = ['keyId' => $isAssoc ? (string) $k : null, 'key' => $v];
        }
        return $out;
    }

    /** @return array{appKey: string, windowStart: int, nc: string}|null */
    public static function parseSessionKid(string $kid): ?array
    {
        $parts = explode('.', $kid);
        if (count($parts) !== 3) {
            return null;
        }
        if ($parts[1] === '' || !ctype_digit($parts[1])) {
            return null;
        }
        $windowStart = (int) $parts[1];
        if ($windowStart < 0 || $windowStart > self::MAX_SAFE_INT) {
            return null;
        }
        try {
            $appKey = self::base64UrlDecode($parts[0]);
            $nc = self::base64UrlDecode($parts[2]);
            if (preg_match('//u', $appKey) !== 1 || preg_match('//u', $nc) !== 1) {
                return null;
            }
            return ['appKey' => $appKey, 'windowStart' => $windowStart, 'nc' => $nc];
        } catch (\InvalidArgumentException) {
            return null;
        }
    }

    public static function deriveSessionKey(string $serverSecret, string $kid): string
    {
        $parts = self::parseSessionKid($kid);
        if ($parts === null) {
            throw new \InvalidArgumentException('Malformed session kid');
        }
        $msg = self::SESSION_KEY_DOMAIN . ':' . $parts['appKey'] . ':' . $parts['windowStart'] . ':' . $parts['nc'];
        return hash_hmac('sha256', $msg, $serverSecret);
    }

    /** @return array{sessionKey: string, kid: string, windowStart: int, expiresAt: int} */
    public static function issueSessionKey(
        string $serverSecret,
        string $appKey,
        string $nc,
        int $windowMs = self::DEFAULT_SESSION_WINDOW_MS,
        ?int $nowMs = null
    ): array {
        if ($windowMs <= 0) {
            $windowMs = self::DEFAULT_SESSION_WINDOW_MS;
        }
        $now = $nowMs ?? (int) floor(microtime(true) * 1000);
        $windowStart = (int) (floor($now / $windowMs) * $windowMs);
        $kid = self::base64UrlEncode($appKey) . '.' . $windowStart . '.' . self::base64UrlEncode($nc);
        return [
            'sessionKey' => self::deriveSessionKey($serverSecret, $kid),
            'kid' => $kid,
            'windowStart' => $windowStart,
            'expiresAt' => $windowStart + $windowMs,
        ];
    }

    /**
     * @param array<string, mixed> $payload
     */
    public static function encodeToken(string $kind, array $payload, string $secretKey): string
    {
        if (!isset(self::KIND_TO_BYTE[$kind])) {
            throw new \InvalidArgumentException("Unsupported token kind: {$kind}");
        }
        $prefix = '';
        foreach (self::KIND_PREFIXES as [$k, $p]) {
            if ($k === $kind) {
                $prefix = $p;
                break;
            }
        }
        $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $salt = random_bytes(4);
        $cipher = self::streamCipher($json, $secretKey, $salt);
        $headerAndCipher = chr(self::TOKEN_VERSION) . chr(self::KIND_TO_BYTE[$kind]) . $salt . $cipher;
        $mac = self::computeTokenMac($headerAndCipher, $secretKey);
        $body = $headerAndCipher . $mac;
        $crc = crc32($body) & 0xffffffff;
        return $prefix . self::base64UrlEncode($body . pack('N', $crc));
    }

    /**
     * @param string|array<int|string, string> $secretKey
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    public static function decodeToken(string $token, string|array $secretKey, array $options = []): array
    {
        $trimmed = trim($token);
        if ($trimmed === '') {
            return ['valid' => false, 'error' => 'Empty or non-string token'];
        }
        $maxBytes = isset($options['maxTokenBytes']) && is_int($options['maxTokenBytes']) && $options['maxTokenBytes'] > 0
            ? $options['maxTokenBytes']
            : self::DEFAULT_MAX_TOKEN_BYTES;
        if (strlen($token) > $maxBytes) {
            return ['valid' => false, 'error' => "Token exceeds maximum allowed size ({$maxBytes} bytes)"];
        }

        $kind = null;
        $prefix = '';
        foreach (self::KIND_PREFIXES as [$k, $p]) {
            if (str_starts_with($trimmed, $p)) {
                $kind = $k;
                $prefix = $p;
                break;
            }
        }
        if ($kind === null) {
            return ['valid' => false, 'error' => 'Unsupported token prefix (expected XXF1!, UID1., or BH1!)'];
        }

        try {
            $packet = self::base64UrlDecode(substr($trimmed, strlen($prefix)));
        } catch (\InvalidArgumentException $e) {
            return ['valid' => false, 'error' => 'Base64URL decode failed: ' . $e->getMessage()];
        }

        $pktLen = strlen($packet);
        if ($pktLen < 6 + 1 + self::MAC_BYTES + 4) {
            return ['valid' => false, 'error' => 'Token packet too short'];
        }

        $version = ord($packet[0]);
        $kindByte = ord($packet[1]);
        $meta = ['kind' => $kind, 'version' => $version, 'prefix' => $prefix];
        if ($version !== self::TOKEN_VERSION) {
            return ['valid' => false] + $meta + ['error' => "Unsupported token version: {$version}"];
        }
        if ($kindByte !== self::KIND_TO_BYTE[$kind]) {
            return ['valid' => false] + $meta + ['error' => "Token kind mismatch (prefix={$kind}, byte={$kindByte})"];
        }
        if (isset($options['expectedKind']) && !self::matchesExpected($kind, $options['expectedKind'])) {
            return ['valid' => false] + $meta + ['error' => "Unexpected token kind: {$kind}"];
        }

        $macEnd = $pktLen - 4;
        $cipherEnd = $macEnd - self::MAC_BYTES;
        $unpacked = unpack('Ncrc', substr($packet, $macEnd, 4));
        $expectedCrc = ((int) $unpacked['crc']) & 0xffffffff;
        $actualCrc = crc32(substr($packet, 0, $macEnd)) & 0xffffffff;
        if ($actualCrc !== $expectedCrc) {
            return ['valid' => false] + $meta + [
                'error' => sprintf('CRC32 checksum mismatch (expected %x, got %x)', $expectedCrc, $actualCrc),
            ];
        }

        $candidates = self::resolveKeyCandidates($secretKey);
        if ($candidates === []) {
            return ['valid' => false] + $meta + ['error' => 'No secret keys configured for token verification'];
        }

        $headerAndCipher = substr($packet, 0, $cipherEnd);
        $macTag = substr($packet, $cipherEnd, self::MAC_BYTES);
        $matched = null;
        foreach ($candidates as $cand) {
            if (hash_equals($macTag, self::computeTokenMac($headerAndCipher, $cand['key']))) {
                $matched = $cand;
                break;
            }
        }
        if ($matched === null) {
            return ['valid' => false] + $meta + ['error' => 'HMAC-SHA256 authentication failed (tampered payload or wrong secret key)'];
        }

        $salt = substr($packet, 2, 4);
        $plain = self::streamCipher(substr($packet, 6, $cipherEnd - 6), $matched['key'], $salt);
        $objCheck = json_decode($plain, false);
        if (!($objCheck instanceof \stdClass)) {
            $err = json_last_error() !== JSON_ERROR_NONE
                ? 'Decryption succeeded auth check but JSON parse failed'
                : 'Decoded payload is not a JSON object';
            return ['valid' => false] + $meta + ['error' => $err];
        }
        /** @var array<string, mixed> $payload */
        $payload = json_decode($plain, true);

        if ($matched['keyId'] !== null && isset($payload['kid']) && is_string($payload['kid']) && $payload['kid'] !== $matched['keyId']) {
            return ['valid' => false] + $meta + ['error' => "Token keyId mismatch (expected {$matched['keyId']}, got {$payload['kid']})"];
        }
        if (isset($options['expectedScene']) && !self::matchesExpected($payload['sc'] ?? null, $options['expectedScene'])) {
            $got = isset($payload['sc']) ? (string) $payload['sc'] : 'missing';
            return ['valid' => false] + $meta + ['error' => "Token scene mismatch (got {$got})"];
        }
        if (isset($options['expectedAppKey']) && ($payload['app'] ?? null) !== $options['expectedAppKey']) {
            $got = isset($payload['app']) ? (string) $payload['app'] : 'missing';
            return ['valid' => false] + $meta + ['error' => "Token appKey mismatch (got {$got})"];
        }
        if (isset($options['expectedChallenge']) && ($payload['ch'] ?? null) !== $options['expectedChallenge']) {
            return ['valid' => false] + $meta + ['error' => 'Token challenge mismatch or missing'];
        }
        if (isset($options['expectedBind']) && ($payload['bd'] ?? null) !== $options['expectedBind']) {
            return ['valid' => false] + $meta + ['error' => 'Token request binding (bd) mismatch or missing'];
        }
        if (isset($options['maxAgeMs']) && (is_int($options['maxAgeMs']) || is_float($options['maxAgeMs']))) {
            $ts = $payload['ts'] ?? null;
            if (!is_int($ts) && !is_float($ts) || !is_finite((float) $ts)) {
                return ['valid' => false] + $meta + ['error' => 'Token missing timestamp (ts) required for maxAgeMs check'];
            }
            $now = isset($options['nowMs']) ? (float) $options['nowMs'] : floor(microtime(true) * 1000);
            $skew = isset($options['clockSkewMs']) ? (float) $options['clockSkewMs'] : (float) self::DEFAULT_CLOCK_SKEW_MS;
            $maxAge = (float) $options['maxAgeMs'];
            if ($now - (float) $ts > $maxAge || (float) $ts - $now > $skew) {
                return ['valid' => false] + $meta + ['error' => 'Token timestamp expired or out of skew window'];
            }
        }

        if (isset($options['consumeNonce']) && is_callable($options['consumeNonce'])) {
            $nc = $payload['nc'] ?? null;
            if (!is_string($nc) || strlen($nc) < 8) {
                return ['valid' => false] + $meta + ['error' => 'Token missing nonce (nc) required for replay check'];
            }
            try {
                $accepted = ($options['consumeNonce'])($nc, $options['maxAgeMs'] ?? null);
            } catch (\Throwable $e) {
                return ['valid' => false] + $meta + ['error' => 'Nonce store error: ' . $e->getMessage()];
            }
            if (!is_bool($accepted)) {
                return ['valid' => false] + $meta + ['error' => 'consumeNonce must return a boolean'];
            }
            if (!$accepted) {
                return ['valid' => false] + $meta + ['error' => 'Replayed token nonce detected'];
            }
        }

        $keyId = $matched['keyId'] ?? (isset($payload['kid']) && is_string($payload['kid']) ? $payload['kid'] : null);
        $out = [
            'valid' => true,
            'kind' => $kind,
            'version' => $version,
            'prefix' => $prefix,
            'saltHex' => bin2hex($salt),
            'macHex' => bin2hex($macTag),
            'crc32Hex' => sprintf('%08x', $actualCrc),
            'payload' => $payload,
        ];
        if ($keyId !== null && $keyId !== '') {
            $out['keyId'] = $keyId;
        }
        return $out;
    }

    /** @param string|array<int, string> $expected */
    private static function matchesExpected(mixed $actual, string|array $expected): bool
    {
        if (!is_string($actual)) {
            return false;
        }
        return is_array($expected) ? in_array($actual, $expected, true) : $actual === $expected;
    }
}
