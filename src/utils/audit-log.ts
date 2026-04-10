// ----------------------------
// AUDIT LOG
// ----------------------------
//
// Every write and destructive tool invocation emits a single JSON line on
// stderr with a trace id, the tool name, the audit level, a short status,
// and a small amount of sanitized detail. This gives the operator a
// forensic trail without having to enable verbose logging — and without
// leaking full argument blobs (which can carry PII or token material from
// error messages).

import { randomUUID } from 'node:crypto';

/**
 * Shape of a single audit event. Kept deliberately flat and JSON-stable so
 * operators can `grep` or pipe into jq.
 */
export interface AuditEvent {
  timestamp: string;
  traceId: string;
  tool: string;
  level: 'write' | 'destructive';
  status: 'invoked' | 'ok' | 'error' | 'rejected';
  summary?: string;
}

/**
 * Emit an audit event to stderr. Returns the trace id so the caller can
 * correlate a later error log with the original invocation.
 */
export function emitAuditEvent(event: Omit<AuditEvent, 'timestamp' | 'traceId'> & { traceId?: string }): string {
  const traceId = event.traceId ?? randomUUID();
  const full: AuditEvent = {
    timestamp: new Date().toISOString(),
    traceId,
    tool: event.tool,
    level: event.level,
    status: event.status,
    summary: event.summary,
  };
  process.stderr.write(`AUDIT ${JSON.stringify(full)}\n`);
  return traceId;
}

/**
 * Build a short, non-sensitive summary string from an arbitrary args
 * object. Strings longer than 40 chars are truncated and numbers are
 * kept verbatim, so we can identify which resource was touched without
 * persisting free-form text.
 */
export function summarizeArgs(args: unknown): string {
  if (args == null || typeof args !== 'object') {
    return '';
  }
  const entries: string[] = [];
  for (const [key, value] of Object.entries(args as Record<string, unknown>)) {
    if (value == null) continue;
    if (typeof value === 'string') {
      const v = value.length > 40 ? `${value.slice(0, 37)}...` : value;
      entries.push(`${key}=${v}`);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      entries.push(`${key}=${String(value)}`);
    } else if (Array.isArray(value)) {
      entries.push(`${key}=[${value.length}]`);
    }
    if (entries.length >= 6) break;
  }
  return entries.join(' ');
}
