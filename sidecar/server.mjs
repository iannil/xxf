#!/usr/bin/env node
/**
 * Zero-dependency HTTP Sidecar for xxf-risk-sdk/server.
 * Lets any backend language (PHP, Go, Python, Java, Rust, C#) verify XXF headers
 * over localhost / Unix socket with zero rule drift against the canonical JS engine.
 *
 * Environment variables:
 *   PORT               Listening port (default: 8787)
 *   HOST               Listening host (default: 127.0.0.1)
 *   XXF_KEYS_JSON      JSON object of keyId -> secret, e.g. '{"k2026":"...","k2025":"..."}'
 *   XXF_SECRET_KEY     Single secret key (fallback if XXF_KEYS_JSON is unset)
 *   XXF_SERVER_SECRET  Master secret for session-derived keys (enables /v1/session-key and deriveSession)
 *   XXF_SESSION_WINDOW_MS  Optional session window ms (default: 1800000)
 *   XXF_SESSION_SKEW_MS    Optional session skew ms (default: 300000)
 *   XXF_SIDECAR_TOKEN  Optional shared bearer token for authenticating internal callers
 *   MAX_BODY_BYTES     Max JSON request body size (default: 262144)
 */
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  SDK_VERSION,
  compareFingerprints,
  issueSessionKey,
  verifyRiskHeaders
} from '../dist/sdk/xxf-server.es.js';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES ?? 262_144);
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS ?? 10_000);
const HEADERS_TIMEOUT_MS = Number(process.env.HEADERS_TIMEOUT_MS ?? 5_000);
const KEEP_ALIVE_TIMEOUT_MS = Number(process.env.KEEP_ALIVE_TIMEOUT_MS ?? 65_000);
const SHUTDOWN_TIMEOUT_MS = Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10_000);
const AUTH_TOKEN = process.env.XXF_SIDECAR_TOKEN ?? '';
const SERVER_SECRET = process.env.XXF_SERVER_SECRET ?? '';
const SESSION_WINDOW_MS = process.env.XXF_SESSION_WINDOW_MS ? Number(process.env.XXF_SESSION_WINDOW_MS) : undefined;
const SESSION_SKEW_MS = process.env.XXF_SESSION_SKEW_MS ? Number(process.env.XXF_SESSION_SKEW_MS) : undefined;

function logEvent(level, event, extra = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, service: 'xxf-sidecar', version: SDK_VERSION, event, ...extra });
  if (level === 'error') console.error(line);
  else console.log(line);
}

function loadStaticKeys() {
  if (process.env.XXF_KEYS_JSON) {
    const parsed = JSON.parse(process.env.XXF_KEYS_JSON);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('XXF_KEYS_JSON must be a JSON object mapping keyId -> secret');
    }
    return parsed;
  }
  if (process.env.XXF_SECRET_KEY) return process.env.XXF_SECRET_KEY;
  return null;
}

const STATIC_KEYS = loadStaticKeys();
if (!STATIC_KEYS && !SERVER_SECRET) {
  console.error('[xxf-sidecar] Refusing to start without XXF_KEYS_JSON, XXF_SECRET_KEY, or XXF_SERVER_SECRET.');
  process.exit(1);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error(`Request body exceeds ${MAX_BODY_BYTES} bytes`), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function isAuthorized(req) {
  if (!AUTH_TOKEN) return true;
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return false;
  const presented = Buffer.from(auth.slice(7));
  const expected = Buffer.from(AUTH_TOKEN);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

function buildVerifyOptions(rawOpts = {}, useDeriveSession = false) {
  const opts = {};
  const allow = [
    'expectedAppKey', 'expectedScene', 'expectedChallenge', 'expectedBind',
    'maxAgeMs', 'clockSkewMs', 'maxTokenBytes', 'maxHeaderDriftMs',
    'requireUid', 'requireBehavior', 'verifySliderTrail', 'verifyHttpHeaders',
    'requiredCollectors', 'policy'
  ];
  for (const key of allow) {
    if (rawOpts[key] !== undefined) opts[key] = rawOpts[key];
  }
  if (useDeriveSession) {
    if (!SERVER_SECRET) {
      throw Object.assign(new Error('deriveSession requested but XXF_SERVER_SECRET is not configured'), { status: 400 });
    }
    opts.deriveSession = {
      serverSecret: SERVER_SECRET,
      ...(SESSION_WINDOW_MS !== undefined ? { windowMs: SESSION_WINDOW_MS } : {}),
      ...(SESSION_SKEW_MS !== undefined ? { skewMs: SESSION_SKEW_MS } : {})
    };
  }
  return opts;
}

const server = createServer(async (req, res) => {
  const url = (req.url ?? '/').split('?')[0];

  if (req.method === 'GET' && url === '/healthz') {
    return sendJson(res, 200, {
      ok: true,
      version: SDK_VERSION,
      hasStaticKeys: Boolean(STATIC_KEYS),
      hasSessionSecret: Boolean(SERVER_SECRET)
    });
  }

  if (!isAuthorized(req)) {
    return sendJson(res, 401, { error: 'Unauthorized' });
  }

  try {
    if (req.method === 'POST' && url === '/v1/verify') {
      const body = await readJsonBody(req);
      if (!body.headers || typeof body.headers !== 'object' || Array.isArray(body.headers)) {
        return sendJson(res, 400, { error: 'Missing required "headers" object' });
      }
      const hasKid = Object.keys(body.headers).some((k) => k.toLowerCase() === 'xxf-kid');
      const useDeriveSession = body.useDeriveSession === true || (!STATIC_KEYS && Boolean(SERVER_SECRET)) || (Boolean(SERVER_SECRET) && hasKid);
      const opts = buildVerifyOptions(body.options, useDeriveSession);
      const result = await verifyRiskHeaders(body.headers, STATIC_KEYS ?? {}, opts);
      // Surface nonces so non-JS callers can execute Redis SET NX PX replay checks atomically.
      const nonces = [];
      if (result.tokens.ua?.payload?.nc) nonces.push({ kind: 'XXF', nc: result.tokens.ua.payload.nc });
      if (result.tokens.bh?.payload?.nc) nonces.push({ kind: 'BH', nc: result.tokens.bh.payload.nc });
      return sendJson(res, 200, { ...result, nonces });
    }

    if (req.method === 'POST' && url === '/v1/session-key') {
      if (!SERVER_SECRET) {
        return sendJson(res, 501, { error: 'XXF_SERVER_SECRET is not configured' });
      }
      const body = await readJsonBody(req);
      if (typeof body.appKey !== 'string' || !body.appKey.trim()) {
        return sendJson(res, 400, { error: 'Missing required "appKey" string' });
      }
      const nc = typeof body.nc === 'string' && body.nc.length >= 8 ? body.nc : randomBytes(16).toString('hex');
      const issued = issueSessionKey({
        serverSecret: SERVER_SECRET,
        appKey: body.appKey,
        nc,
        ...(SESSION_WINDOW_MS !== undefined ? { windowMs: SESSION_WINDOW_MS } : {})
      });
      return sendJson(res, 200, issued);
    }

    if (req.method === 'POST' && url === '/v1/compare-fp') {
      const body = await readJsonBody(req);
      if (!body.fpA || !body.fpB || typeof body.fpA !== 'object' || typeof body.fpB !== 'object') {
        return sendJson(res, 400, { error: 'Missing required "fpA" and "fpB" objects' });
      }
      return sendJson(res, 200, compareFingerprints(body.fpA, body.fpB, body.weights));
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const message = err instanceof Error ? err.message : String(err);
    if (status >= 500) logEvent('error', 'request_error', { method: req.method, path: url, status, error: message });
    return sendJson(res, status, { error: message });
  }
});

server.requestTimeout = REQUEST_TIMEOUT_MS;
server.headersTimeout = HEADERS_TIMEOUT_MS;
server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
server.on('clientError', (_err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logEvent('info', 'shutdown_start', { signal });
  const forceTimer = setTimeout(() => {
    logEvent('error', 'shutdown_forced', { signal, timeoutMs: SHUTDOWN_TIMEOUT_MS });
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();
  server.close((err) => {
    clearTimeout(forceTimer);
    if (err) {
      logEvent('error', 'shutdown_error', { signal, error: err.message });
      process.exit(1);
    }
    logEvent('info', 'shutdown_complete', { signal });
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(PORT, HOST, () => {
  logEvent('info', 'listening', { host: HOST, port: PORT, hasStaticKeys: Boolean(STATIC_KEYS), hasSessionSecret: Boolean(SERVER_SECRET), authEnabled: Boolean(AUTH_TOKEN) });
});
