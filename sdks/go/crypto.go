package xxf

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	TokenVersion           = 1
	MacBytes               = 16
	DefaultMaxTokenBytes   = 16384
	DefaultClockSkewMs     = 5000
	DefaultSessionWindowMs = 1800000
	DefaultSessionSkewMs   = 300000
	sessionKeyDomain       = "xxf-session-v1"
)

var (
	kindToByte = map[string]byte{
		"XXF": 1,
		"UID": 2,
		"BH":  3,
	}
	kindPrefixes = []struct {
		kind   string
		prefix string
	}{
		{"XXF", "XXF1!"},
		{"UID", "UID1."},
		{"BH", "BH1!"},
	}
	b64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
	b64LUT      [128]int16
)

func init() {
	for i := range b64LUT {
		b64LUT[i] = -1
	}
	for i := 0; i < len(b64Alphabet); i++ {
		b64LUT[b64Alphabet[i]] = int16(i)
	}
}

// Base64URLEncode encodes bytes using unpadded RFC 4648 base64url.
func Base64URLEncode(data []byte) string {
	var b strings.Builder
	b.Grow((len(data)*4 + 2) / 3)
	for i := 0; i < len(data); i += 3 {
		b0 := data[i]
		var b1, b2 byte
		if i+1 < len(data) {
			b1 = data[i+1]
		}
		if i+2 < len(data) {
			b2 = data[i+2]
		}
		b.WriteByte(b64Alphabet[(b0>>2)&63])
		b.WriteByte(b64Alphabet[((b0&3)<<4)|(b1>>4)])
		if i+1 < len(data) {
			b.WriteByte(b64Alphabet[((b1&15)<<2)|(b2>>6)])
		}
		if i+2 < len(data) {
			b.WriteByte(b64Alphabet[b2&63])
		}
	}
	return b.String()
}

// Base64URLDecode strictly decodes unpadded RFC 4648 base64url with canonical zero padding bit checks.
func Base64URLDecode(s string) ([]byte, error) {
	if len(s) == 0 {
		return []byte{}, nil
	}
	if len(s)%4 == 1 {
		return nil, errors.New("Invalid base64url length")
	}
	outLen := (len(s) * 3) >> 2
	out := make([]byte, outLen)
	val := func(idx int) int16 {
		if idx >= len(s) {
			return 0
		}
		c := s[idx]
		if c >= 128 {
			return -1
		}
		return b64LUT[c]
	}
	pos := 0
	for i := 0; i < len(s); i += 4 {
		v0, v1, v2, v3 := val(i), val(i+1), val(i+2), val(i+3)
		if (v0 | v1 | v2 | v3) < 0 {
			return nil, errors.New("Invalid base64url character")
		}
		if i+2 >= len(s) && (v1&0x0f) != 0 {
			return nil, errors.New("Non-canonical base64url padding")
		}
		if i+2 < len(s) && i+3 >= len(s) && (v2&0x03) != 0 {
			return nil, errors.New("Non-canonical base64url padding")
		}
		out[pos] = byte((v0 << 2) | (v1 >> 4))
		pos++
		if i+2 < len(s) && pos < outLen {
			out[pos] = byte(((v1 & 15) << 4) | (v2 >> 2))
			pos++
		}
		if i+3 < len(s) && pos < outLen {
			out[pos] = byte(((v2 & 3) << 6) | v3)
			pos++
		}
	}
	return out, nil
}

func streamCipher(data []byte, secretKey string, salt []byte) []byte {
	kb := []byte(secretKey)
	seed := make([]byte, 0, len(kb)+1+len(salt))
	seed = append(seed, kb...)
	seed = append(seed, 0)
	seed = append(seed, salt...)
	baseKey := sha256.Sum256(seed)

	var blockIn [36]byte
	copy(blockIn[:32], baseKey[:])
	out := make([]byte, len(data))
	var ctr uint32
	for off := 0; off < len(data); off += 32 {
		binary.BigEndian.PutUint32(blockIn[32:36], ctr)
		ks := sha256.Sum256(blockIn[:])
		end := off + 32
		if end > len(data) {
			end = len(data)
		}
		for i := off; i < end; i++ {
			out[i] = data[i] ^ ks[i-off]
		}
		ctr++
	}
	return out
}

func computeTokenMAC(headerAndCipher []byte, secretKey string) []byte {
	m := hmac.New(sha256.New, []byte(secretKey))
	m.Write(headerAndCipher)
	return m.Sum(nil)[:MacBytes]
}

// KeyCandidate represents a verification key with an optional keyId.
type KeyCandidate struct {
	KeyID string
	HasID bool
	Key   string
}

// KeyMap converts a map of keyId -> secret into a slice of KeyCandidate.
func KeyMap(m map[string]string) []KeyCandidate {
	out := make([]KeyCandidate, 0, len(m))
	for k, v := range m {
		if v != "" {
			out = append(out, KeyCandidate{KeyID: k, HasID: true, Key: v})
		}
	}
	return out
}

// KeyList converts a slice of unnamed secrets into a slice of KeyCandidate.
func KeyList(keys ...string) []KeyCandidate {
	out := make([]KeyCandidate, 0, len(keys))
	for _, k := range keys {
		if k != "" {
			out = append(out, KeyCandidate{Key: k})
		}
	}
	return out
}

// SessionKeyParts represents parsed components of an xxf-kid value.
type SessionKeyParts struct {
	AppKey      string `json:"appKey"`
	WindowStart int64  `json:"windowStart"`
	Nc          string `json:"nc"`
}

// IssuedSessionKey represents the result of IssueSessionKey.
type IssuedSessionKey struct {
	SessionKey  string `json:"sessionKey"`
	Kid         string `json:"kid"`
	WindowStart int64  `json:"windowStart"`
	ExpiresAt   int64  `json:"expiresAt"`
}

// ParseSessionKid parses `<b64url appKey>.<windowStart>.<b64url nc>`.
func ParseSessionKid(kid string) (*SessionKeyParts, bool) {
	parts := strings.Split(kid, ".")
	if len(parts) != 3 {
		return nil, false
	}
	// Require pure ASCII digits to reject empty strings, whitespace, Unicode digits, and leading '+/-'.
	if parts[1] == "" {
		return nil, false
	}
	for i := 0; i < len(parts[1]); i++ {
		if parts[1][i] < '0' || parts[1][i] > '9' {
			return nil, false
		}
	}
	windowStart, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || windowStart < 0 || windowStart > 9007199254740991 {
		return nil, false
	}
	appBytes, err := Base64URLDecode(parts[0])
	if err != nil || !utf8.Valid(appBytes) {
		return nil, false
	}
	ncBytes, err := Base64URLDecode(parts[2])
	if err != nil || !utf8.Valid(ncBytes) {
		return nil, false
	}
	return &SessionKeyParts{
		AppKey:      string(appBytes),
		WindowStart: windowStart,
		Nc:          string(ncBytes),
	}, true
}

// DeriveSessionKey derives the per-window 64-hex session key from serverSecret and kid.
func DeriveSessionKey(serverSecret, kid string) (string, error) {
	parts, ok := ParseSessionKid(kid)
	if !ok {
		return "", errors.New("Malformed session kid")
	}
	msg := fmt.Sprintf("%s:%s:%d:%s", sessionKeyDomain, parts.AppKey, parts.WindowStart, parts.Nc)
	m := hmac.New(sha256.New, []byte(serverSecret))
	m.Write([]byte(msg))
	return hex.EncodeToString(m.Sum(nil)), nil
}

// IssueSessionKey aligns nowMs to windowMs and returns a derived sessionKey and kid.
func IssueSessionKey(serverSecret, appKey, nc string, windowMs, nowMs int64) (IssuedSessionKey, error) {
	if windowMs <= 0 {
		windowMs = DefaultSessionWindowMs
	}
	if nowMs < 0 {
		nowMs = time.Now().UnixMilli()
	}
	windowStart := (nowMs / windowMs) * windowMs
	kid := fmt.Sprintf("%s.%d.%s", Base64URLEncode([]byte(appKey)), windowStart, Base64URLEncode([]byte(nc)))
	sk, err := DeriveSessionKey(serverSecret, kid)
	if err != nil {
		return IssuedSessionKey{}, err
	}
	return IssuedSessionKey{
		SessionKey:  sk,
		Kid:         kid,
		WindowStart: windowStart,
		ExpiresAt:   windowStart + windowMs,
	}, nil
}

// EncodeToken encodes a JSON object payload into an XXF1!/UID1./BH1! token.
func EncodeToken(kind string, payload map[string]any, secretKey string) (string, error) {
	kindByte, ok := kindToByte[kind]
	if !ok {
		return "", fmt.Errorf("unsupported token kind: %s", kind)
	}
	prefix := ""
	for _, p := range kindPrefixes {
		if p.kind == kind {
			prefix = p.prefix
			break
		}
	}
	rawJSON, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	salt := make([]byte, 4)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	cipher := streamCipher(rawJSON, secretKey, salt)
	cipherEnd := 6 + len(cipher)
	macEnd := cipherEnd + MacBytes
	pkt := make([]byte, macEnd+4)
	pkt[0] = TokenVersion
	pkt[1] = kindByte
	copy(pkt[2:6], salt)
	copy(pkt[6:cipherEnd], cipher)
	copy(pkt[cipherEnd:macEnd], computeTokenMAC(pkt[:cipherEnd], secretKey))
	binary.BigEndian.PutUint32(pkt[macEnd:], crc32.ChecksumIEEE(pkt[:macEnd]))
	return prefix + Base64URLEncode(pkt), nil
}

// DecodeOptions configures DecodeToken.
type DecodeOptions struct {
	MaxAgeMs          *int64
	NowMs             *int64
	ClockSkewMs       *int64
	MaxTokenBytes     int
	ExpectedKinds     []string
	ExpectedScenes    []string
	ExpectedAppKey    *string
	ExpectedChallenge *string
	ExpectedBind      *string
	ConsumeNonce      func(nonce string, maxAgeMs int64) (bool, error)
}

// DecodedToken is the result of DecodeToken.
type DecodedToken struct {
	Valid    bool           `json:"valid"`
	Kind     string         `json:"kind,omitempty"`
	Version  int            `json:"version,omitempty"`
	Prefix   string         `json:"prefix,omitempty"`
	KeyID    string         `json:"keyId,omitempty"`
	SaltHex  string         `json:"saltHex,omitempty"`
	MacHex   string         `json:"macHex,omitempty"`
	CRC32Hex string         `json:"crc32Hex,omitempty"`
	Payload  map[string]any `json:"payload,omitempty"`
	Error    string         `json:"error,omitempty"`
}

func matchesList(actual string, allowed []string) bool {
	for _, a := range allowed {
		if actual == a {
			return true
		}
	}
	return false
}

// DecodeToken verifies and decrypts an XXF1!/UID1./BH1! token.
func DecodeToken(token string, candidates []KeyCandidate, opts DecodeOptions) DecodedToken {
	fail := func(msg string, meta DecodedToken) DecodedToken {
		meta.Valid = false
		meta.Error = msg
		return meta
	}
	trimmed := strings.TrimSpace(token)
	if trimmed == "" {
		return fail("Empty or non-string token", DecodedToken{})
	}
	maxBytes := opts.MaxTokenBytes
	if maxBytes <= 0 {
		maxBytes = DefaultMaxTokenBytes
	}
	if len(token) > maxBytes {
		return fail(fmt.Sprintf("Token exceeds maximum allowed size (%d bytes)", maxBytes), DecodedToken{})
	}
	var kind, prefix string
	for _, kp := range kindPrefixes {
		if strings.HasPrefix(trimmed, kp.prefix) {
			kind = kp.kind
			prefix = kp.prefix
			break
		}
	}
	if kind == "" {
		return fail("Unsupported token prefix (expected XXF1!, UID1., or BH1!)", DecodedToken{})
	}
	pkt, err := Base64URLDecode(trimmed[len(prefix):])
	if err != nil {
		return fail("Base64URL decode failed: "+err.Error(), DecodedToken{})
	}
	if len(pkt) < 6+1+MacBytes+4 {
		return fail("Token packet too short", DecodedToken{})
	}
	version := int(pkt[0])
	kindByte := pkt[1]
	meta := DecodedToken{Kind: kind, Version: version, Prefix: prefix}
	if version != TokenVersion {
		return fail(fmt.Sprintf("Unsupported token version: %d", version), meta)
	}
	if kindByte != kindToByte[kind] {
		return fail(fmt.Sprintf("Token kind mismatch (prefix=%s, byte=%d)", kind, kindByte), meta)
	}
	if len(opts.ExpectedKinds) > 0 && !matchesList(kind, opts.ExpectedKinds) {
		return fail("Unexpected token kind: "+kind, meta)
	}

	macEnd := len(pkt) - 4
	cipherEnd := macEnd - MacBytes
	expectedCRC := binary.BigEndian.Uint32(pkt[macEnd:])
	actualCRC := crc32.ChecksumIEEE(pkt[:macEnd])
	if actualCRC != expectedCRC {
		return fail(fmt.Sprintf("CRC32 checksum mismatch (expected %x, got %x)", expectedCRC, actualCRC), meta)
	}
	if len(candidates) == 0 {
		return fail("No secret keys configured for token verification", meta)
	}
	headerAndCipher := pkt[:cipherEnd]
	macTag := pkt[cipherEnd:macEnd]
	var matched *KeyCandidate
	for i := range candidates {
		if hmac.Equal(macTag, computeTokenMAC(headerAndCipher, candidates[i].Key)) {
			matched = &candidates[i]
			break
		}
	}
	if matched == nil {
		return fail("HMAC-SHA256 authentication failed (tampered payload or wrong secret key)", meta)
	}

	salt := pkt[2:6]
	plain := streamCipher(pkt[6:cipherEnd], matched.Key, salt)
	var decoded any
	if err := json.Unmarshal(plain, &decoded); err != nil {
		return fail("Decryption succeeded auth check but JSON parse failed", meta)
	}
	rec, ok := decoded.(map[string]any)
	if !ok || rec == nil {
		return fail("Decoded payload is not a JSON object", meta)
	}

	if matched.HasID {
		if kidVal, ok := rec["kid"].(string); ok && kidVal != matched.KeyID {
			return fail(fmt.Sprintf("Token keyId mismatch (expected %s, got %s)", matched.KeyID, kidVal), meta)
		}
	}
	if len(opts.ExpectedScenes) > 0 {
		sc, ok := rec["sc"].(string)
		if !ok || !matchesList(sc, opts.ExpectedScenes) {
			got := "missing"
			if v, exists := rec["sc"]; exists && v != nil {
				got = fmt.Sprint(v)
			}
			return fail(fmt.Sprintf("Token scene mismatch (got %s)", got), meta)
		}
	}
	if opts.ExpectedAppKey != nil {
		app, ok := rec["app"].(string)
		if !ok || app != *opts.ExpectedAppKey {
			got := "missing"
			if v, exists := rec["app"]; exists && v != nil {
				got = fmt.Sprint(v)
			}
			return fail(fmt.Sprintf("Token appKey mismatch (got %s)", got), meta)
		}
	}
	if opts.ExpectedChallenge != nil {
		ch, ok := rec["ch"].(string)
		if !ok || ch != *opts.ExpectedChallenge {
			return fail("Token challenge mismatch or missing", meta)
		}
	}
	if opts.ExpectedBind != nil {
		bd, ok := rec["bd"].(string)
		if !ok || bd != *opts.ExpectedBind {
			return fail("Token request binding (bd) mismatch or missing", meta)
		}
	}
	if opts.MaxAgeMs != nil {
		ts, ok := toFiniteFloat(rec["ts"])
		if !ok {
			return fail("Token missing timestamp (ts) required for maxAgeMs check", meta)
		}
		now := float64(time.Now().UnixMilli())
		if opts.NowMs != nil {
			now = float64(*opts.NowMs)
		}
		skew := float64(DefaultClockSkewMs)
		if opts.ClockSkewMs != nil {
			skew = float64(*opts.ClockSkewMs)
		}
		if now-ts > float64(*opts.MaxAgeMs) || ts-now > skew {
			return fail("Token timestamp expired or out of skew window", meta)
		}
	}

	if opts.ConsumeNonce != nil {
		nc, ok := rec["nc"].(string)
		if !ok || len(nc) < 8 {
			return fail("Token missing nonce (nc) required for replay check", meta)
		}
		var ttl int64
		if opts.MaxAgeMs != nil {
			ttl = *opts.MaxAgeMs
		}
		accepted, err := opts.ConsumeNonce(nc, ttl)
		if err != nil {
			return fail("Nonce store error: "+err.Error(), meta)
		}
		if !accepted {
			return fail("Replayed token nonce detected", meta)
		}
	}

	keyID := ""
	if matched.HasID {
		keyID = matched.KeyID
	} else if kidVal, ok := rec["kid"].(string); ok {
		keyID = kidVal
	}
	return DecodedToken{
		Valid:    true,
		Kind:     kind,
		Version:  version,
		Prefix:   prefix,
		KeyID:    keyID,
		SaltHex:  hex.EncodeToString(salt),
		MacHex:   hex.EncodeToString(macTag),
		CRC32Hex: fmt.Sprintf("%08x", actualCRC),
		Payload:  rec,
	}
}

func toFiniteFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		if math.IsNaN(n) || math.IsInf(n, 0) {
			return 0, false
		}
		return n, true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	default:
		return 0, false
	}
}
