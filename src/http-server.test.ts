/**
 * Unit + light integration tests for http-server.ts.
 *
 * These cover the things the audit flagged:
 *  - resolveHttpConfig must fail closed (F2)
 *  - verifyBearerToken must be constant-time and length-safe (F9)
 *  - legacy SSE session id must NOT be accepted on the query string (F11)
 *  - unauthenticated requests must be rejected with 401 (F2)
 *
 * We don't exercise the Actual Budget backend here — createServer is expected
 * to construct fine; we never issue a real MCP initialize that would touch
 * the budget. The goal is to verify transport wiring and auth gating.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import request from 'supertest';

// Mock the deeper server factory so we don't need a live Actual Budget
// backend just to build the Express app.
vi.mock('./server.js', () => ({
  createServer: vi.fn(() => ({
    connect: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  })),
}));

import {
  createHttpApp,
  HttpConfigError,
  MIN_BEARER_TOKEN_LENGTH,
  resolveHttpConfig,
  verifyBearerToken,
  type RawHttpOptions,
  type ResolvedHttpConfig,
} from './http-server.js';

const longToken = 'a'.repeat(MIN_BEARER_TOKEN_LENGTH);

const baseRaw: RawHttpOptions = {
  enableWrite: false,
  enableDestructive: false,
  enableBearer: true,
  insecureNoAuth: false,
  bearerToken: longToken,
};

describe('resolveHttpConfig', () => {
  it('accepts a long token and defaults host/port to loopback:3000', () => {
    const resolved = resolveHttpConfig(baseRaw);
    expect(resolved.host).toBe('127.0.0.1');
    expect(resolved.port).toBe(3000);
    expect(resolved.bearerToken).toBe(longToken);
    expect(resolved.insecureNoAuth).toBe(false);
  });

  it('throws when BEARER_TOKEN is missing', () => {
    expect(() => resolveHttpConfig({ ...baseRaw, bearerToken: undefined })).toThrow(HttpConfigError);
  });

  it('throws when BEARER_TOKEN is too short', () => {
    expect(() => resolveHttpConfig({ ...baseRaw, bearerToken: 'short' })).toThrow(/at least 32/);
  });

  it('allows --insecure-no-auth on loopback with no token', () => {
    const resolved = resolveHttpConfig({
      ...baseRaw,
      bearerToken: undefined,
      insecureNoAuth: true,
      host: '127.0.0.1',
    });
    expect(resolved.insecureNoAuth).toBe(true);
    expect(resolved.bearerToken).toBeUndefined();
  });

  it('allows --insecure-no-auth on localhost and ::1', () => {
    for (const host of ['localhost', '::1']) {
      const resolved = resolveHttpConfig({
        ...baseRaw,
        bearerToken: undefined,
        insecureNoAuth: true,
        host,
      });
      expect(resolved.insecureNoAuth).toBe(true);
      expect(resolved.host).toBe(host);
    }
  });

  it('refuses --insecure-no-auth on a non-loopback host', () => {
    expect(() =>
      resolveHttpConfig({
        ...baseRaw,
        bearerToken: undefined,
        insecureNoAuth: true,
        host: '0.0.0.0',
      })
    ).toThrow(/non-loopback/);
  });

  it('refuses --insecure-no-auth on a public IP', () => {
    expect(() =>
      resolveHttpConfig({
        ...baseRaw,
        bearerToken: undefined,
        insecureNoAuth: true,
        host: '10.0.0.5',
      })
    ).toThrow(HttpConfigError);
  });
});

describe('verifyBearerToken', () => {
  it('returns true for identical tokens', () => {
    expect(verifyBearerToken(longToken, longToken)).toBe(true);
  });

  it('returns false for different same-length tokens', () => {
    const other = 'b'.repeat(MIN_BEARER_TOKEN_LENGTH);
    expect(verifyBearerToken(other, longToken)).toBe(false);
  });

  it('returns false for length mismatch without throwing', () => {
    expect(verifyBearerToken('short', longToken)).toBe(false);
    expect(verifyBearerToken(longToken + 'x', longToken)).toBe(false);
  });

  it('returns false for empty presented token', () => {
    expect(verifyBearerToken('', longToken)).toBe(false);
  });
});

describe('createHttpApp — auth gating', () => {
  const config: ResolvedHttpConfig = {
    enableWrite: false,
    enableDestructive: false,
    host: '127.0.0.1',
    port: 0,
    bearerToken: longToken,
    insecureNoAuth: false,
  };

  let handle: ReturnType<typeof createHttpApp>;

  beforeEach(() => {
    handle = createHttpApp(config);
  });

  it('rejects POST / with no Authorization header', async () => {
    const res = await request(handle.app).post('/').send({});
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Bearer token required' });
  });

  it('rejects POST /mcp with wrong bearer token', async () => {
    const res = await request(handle.app)
      .post('/mcp')
      .set('Authorization', `Bearer ${'z'.repeat(MIN_BEARER_TOKEN_LENGTH)}`)
      .send({});
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Invalid bearer token' });
  });

  it('rejects POST /mcp with length-mismatched bearer token', async () => {
    const res = await request(handle.app).post('/mcp').set('Authorization', 'Bearer short').send({});
    expect(res.status).toBe(401);
  });

  it('rejects GET /sse with no Authorization header', async () => {
    const res = await request(handle.app).get('/sse');
    expect(res.status).toBe(401);
  });

  it('rejects POST /messages/<id> with no Authorization header', async () => {
    const res = await request(handle.app).post('/messages/abc').send({});
    expect(res.status).toBe(401);
  });

  it('returns 404 on unknown OAuth metadata paths', async () => {
    const res = await request(handle.app).get('/.well-known/oauth-authorization-server');
    expect(res.status).toBe(404);
  });

  it('returns 400 for legacy POST /messages with no id', async () => {
    const res = await request(handle.app).post('/messages').set('Authorization', `Bearer ${longToken}`).send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Missing SSE session id/);
  });

  it('returns 404 for POST /messages/<unknown-id> with valid auth', async () => {
    const res = await request(handle.app)
      .post('/messages/does-not-exist')
      .set('Authorization', `Bearer ${longToken}`)
      .send({});
    expect(res.status).toBe(404);
  });

  it('returns 400 for authenticated POST / without initialize body', async () => {
    const res = await request(handle.app)
      .post('/')
      .set('Authorization', `Bearer ${longToken}`)
      .send({ jsonrpc: '2.0', method: 'tools/list', id: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/No valid session ID/);
  });
});

describe('createHttpApp — insecure-no-auth mode', () => {
  const config: ResolvedHttpConfig = {
    enableWrite: false,
    enableDestructive: false,
    host: '127.0.0.1',
    port: 0,
    bearerToken: undefined,
    insecureNoAuth: true,
  };

  it('allows POST / with no Authorization header', async () => {
    const handle = createHttpApp(config);
    const res = await request(handle.app).post('/').send({ jsonrpc: '2.0', method: 'tools/list', id: 1 });
    // Should get through auth (no 401), then fail at session lookup with 400
    expect(res.status).toBe(400);
  });
});

describe('createHttpApp — hardening middleware', () => {
  const config: ResolvedHttpConfig = {
    enableWrite: false,
    enableDestructive: false,
    host: '127.0.0.1',
    port: 0,
    bearerToken: longToken,
    insecureNoAuth: false,
  };

  it('sets security headers from helmet', async () => {
    const handle = createHttpApp(config);
    const res = await request(handle.app).post('/').send({});
    // Helmet sets X-Content-Type-Options and Referrer-Policy unconditionally
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBeDefined();
  });

  it('rejects requests with a cross-origin Origin header', async () => {
    const handle = createHttpApp(config);
    const res = await request(handle.app)
      .post('/')
      .set('Origin', 'https://evil.example.com')
      .set('Authorization', `Bearer ${longToken}`)
      .send({});
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Cross-origin requests are not allowed' });
  });

  it('rejects oversized request bodies with 413', async () => {
    const handle = createHttpApp(config);
    // 300kb > HTTP_BODY_LIMIT (256kb)
    const bigPayload = { data: 'x'.repeat(300 * 1024) };
    const res = await request(handle.app).post('/').set('Authorization', `Bearer ${longToken}`).send(bigPayload);
    expect(res.status).toBe(413);
  });

  it('emits RateLimit headers on authenticated requests', async () => {
    const handle = createHttpApp(config);
    const res = await request(handle.app)
      .post('/')
      .set('Authorization', `Bearer ${longToken}`)
      .send({ jsonrpc: '2.0', method: 'tools/list', id: 1 });
    // express-rate-limit draft-7 format: RateLimit-Policy, RateLimit
    expect(res.headers['ratelimit-policy']).toBeDefined();
  });
});
