// ----------------------------
// TOOL DEFINITION HELPER
// ----------------------------
//
// Wraps a Zod schema + handler in the { schema, handler } shape the MCP
// dispatcher expects. Every write tool goes through this helper so input
// validation is uniform and strict: unknown keys are rejected up-front
// (audit F5), and validation failures turn into a clean MCP error rather
// than an uncaught exception inside the handler.
//
// Tools that mutate data also opt into audit logging (F7): every
// invocation emits a trace id on stderr, and thrown exceptions from the
// inner handler are scrubbed before they reach the caller so the client
// only sees the trace id rather than internal stack frames or SQL
// details (F14).

import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { toJSONSchema, ZodError, ZodType } from 'zod';

import { emitAuditEvent, summarizeArgs } from '../utils/audit-log.js';
import { error } from '../utils/response.js';
import type { ToolInput } from '../types.js';

/** Audit level controls both logging and the destructive-flag gate. */
export type AuditLevel = 'read' | 'write' | 'destructive';

export interface ToolDefinition<Schema extends ZodType> {
  name: string;
  description: string;
  /**
   * Zod schema used for *both* JSON-schema generation (for the tools/list
   * response) and runtime validation (inside the wrapped handler). Use
   * `z.strictObject` or `z.object(...).strict()` so unknown keys become a
   * validation error instead of silently being passed through to the
   * Actual Budget API.
   */
  schema: Schema;
  /**
   * "read" = read-only, no audit log; "write" = mutates data, logged;
   * "destructive" = deletes or overwrites, logged AND gated by
   * --enable-destructive. Defaults to "write".
   */
  audit?: AuditLevel;
  handler: (args: Schema['_output']) => Promise<CallToolResult>;
}

export interface DefinedTool {
  schema: {
    name: string;
    description: string;
    inputSchema: ToolInput;
  };
  zodSchema: ZodType;
  audit: AuditLevel;
  handler: (rawArgs: unknown) => Promise<CallToolResult>;
}

/**
 * Build a tool module's { schema, handler } pair from a Zod schema. The
 * returned handler always safeParses its input first; on failure, it
 * returns an error result listing exactly which fields were bad, without
 * ever calling the underlying Actual Budget API. This fails closed — the
 * default behavior is "reject", not "let through".
 */
export function defineTool<Schema extends ZodType>(def: ToolDefinition<Schema>): DefinedTool {
  const jsonSchema = toJSONSchema(def.schema) as ToolInput;
  const audit: AuditLevel = def.audit ?? 'write';

  return {
    schema: {
      name: def.name,
      description: def.description,
      inputSchema: jsonSchema,
    },
    zodSchema: def.schema,
    audit,
    handler: async (rawArgs: unknown): Promise<CallToolResult> => {
      const parsed = def.schema.safeParse(rawArgs);
      if (!parsed.success) {
        // Validation failures go through the audit log too — they're
        // often the fingerprint of a misbehaving client or an injection
        // attempt that tried to smuggle extra keys.
        if (audit !== 'read') {
          emitAuditEvent({
            tool: def.name,
            level: audit === 'destructive' ? 'destructive' : 'write',
            status: 'rejected',
            summary: 'validation_error',
          });
        }
        return error(formatZodError(def.name, parsed.error));
      }

      if (audit === 'read') {
        return def.handler(parsed.data);
      }

      const level: 'write' | 'destructive' = audit === 'destructive' ? 'destructive' : 'write';
      const traceId = emitAuditEvent({
        tool: def.name,
        level,
        status: 'invoked',
        summary: summarizeArgs(parsed.data),
      });

      try {
        const result = await def.handler(parsed.data);
        emitAuditEvent({
          traceId,
          tool: def.name,
          level,
          status: result.isError ? 'error' : 'ok',
        });
        return result;
      } catch (err) {
        // Uncaught exceptions from inside the handler are scrubbed
        // (F14). The full error goes to stderr with the trace id so
        // an operator can correlate it; the client only sees the id.
        const details = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        process.stderr.write(`AUDIT_ERROR traceId=${traceId} tool=${def.name} ${details}\n`);
        emitAuditEvent({
          traceId,
          tool: def.name,
          level,
          status: 'error',
        });
        return error(`${def.name} failed (trace: ${traceId})`);
      }
    },
  };
}

/**
 * Flatten a Zod validation error into a single line the LLM can read.
 * Includes the tool name so the model knows which call it needs to fix.
 */
function formatZodError(toolName: string, zodError: ZodError): string {
  const issues = zodError.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '<root>';
    return `${path}: ${issue.message}`;
  });
  return `Invalid arguments for ${toolName}: ${issues.join('; ')}`;
}
