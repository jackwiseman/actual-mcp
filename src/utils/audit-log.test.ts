// ----------------------------
// AUDIT LOG TESTS
// ----------------------------
//
// Verify the two contracts the audit helper must uphold:
//   1. emitAuditEvent always writes a single valid JSON line to stderr.
//   2. summarizeArgs never leaks long/free-form content and rejects
//      object/function values that could exfiltrate PII.

import { describe, it, expect, vi, afterEach } from 'vitest';

import { emitAuditEvent, summarizeArgs } from './audit-log.js';

describe('emitAuditEvent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes exactly one JSON line to stderr with the expected shape', () => {
    const writeSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const traceId = emitAuditEvent({
      tool: 'create-transaction',
      level: 'write',
      status: 'invoked',
      summary: 'account=abc',
    });

    expect(writeSpy).toHaveBeenCalledTimes(1);
    const line = writeSpy.mock.calls[0][0] as string;
    expect(line.startsWith('AUDIT ')).toBe(true);
    expect(line.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(line.slice('AUDIT '.length));
    expect(parsed.tool).toBe('create-transaction');
    expect(parsed.level).toBe('write');
    expect(parsed.status).toBe('invoked');
    expect(parsed.summary).toBe('account=abc');
    expect(parsed.traceId).toBe(traceId);
    // Timestamp must be ISO-ish; just check it parses.
    expect(Number.isNaN(Date.parse(parsed.timestamp))).toBe(false);
  });

  it('reuses a provided traceId across correlated events', () => {
    const writeSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    const traceId = emitAuditEvent({ tool: 't', level: 'write', status: 'invoked' });
    emitAuditEvent({ traceId, tool: 't', level: 'write', status: 'ok' });

    const first = JSON.parse((writeSpy.mock.calls[0][0] as string).slice('AUDIT '.length));
    const second = JSON.parse((writeSpy.mock.calls[1][0] as string).slice('AUDIT '.length));
    expect(first.traceId).toBe(traceId);
    expect(second.traceId).toBe(traceId);
    expect(second.status).toBe('ok');
  });

  it('labels destructive events with level=destructive', () => {
    const writeSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    emitAuditEvent({ tool: 'delete-transaction', level: 'destructive', status: 'invoked' });

    const parsed = JSON.parse((writeSpy.mock.calls[0][0] as string).slice('AUDIT '.length));
    expect(parsed.level).toBe('destructive');
  });
});

describe('summarizeArgs', () => {
  it('returns empty string for null or non-object input', () => {
    expect(summarizeArgs(null)).toBe('');
    expect(summarizeArgs(undefined)).toBe('');
    expect(summarizeArgs('not an object')).toBe('');
    expect(summarizeArgs(42)).toBe('');
  });

  it('includes scalar and boolean values verbatim', () => {
    const out = summarizeArgs({ id: 'abc123', amount: -500, cleared: true });
    expect(out).toContain('id=abc123');
    expect(out).toContain('amount=-500');
    expect(out).toContain('cleared=true');
  });

  it('truncates long strings to 40 chars (to avoid leaking PII)', () => {
    const longValue = 'x'.repeat(200);
    const out = summarizeArgs({ notes: longValue });
    expect(out).toMatch(/notes=x{37}\.\.\./);
    expect(out.length).toBeLessThan(80);
  });

  it('represents arrays as their length only, never their contents', () => {
    const out = summarizeArgs({ transactions: [{ secret: 'one' }, { secret: 'two' }] });
    expect(out).toBe('transactions=[2]');
    expect(out).not.toContain('secret');
  });

  it('ignores nested objects so we do not stringify unexpected shapes', () => {
    const out = summarizeArgs({ account: 'checking', meta: { token: 'hunter2' } });
    expect(out).toContain('account=checking');
    expect(out).not.toContain('hunter2');
    expect(out).not.toContain('meta');
  });

  it('caps the number of fields at 6 to bound the summary length', () => {
    const wide = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`key${i}`, `value${i}`]));
    const out = summarizeArgs(wide);
    // 6 entries → 5 spaces
    expect(out.split(' ').length).toBe(6);
  });
});
