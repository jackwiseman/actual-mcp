// ----------------------------
// TOOL DEFINITION HELPER
// ----------------------------
//
// Wraps a Zod schema + handler in the { schema, handler } shape the MCP
// dispatcher expects. Every write tool goes through this helper so input
// validation is uniform and strict: unknown keys are rejected up-front
// (audit F5), and validation failures turn into a clean MCP error rather
// than an uncaught exception inside the handler.

import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { toJSONSchema, ZodError, ZodType } from 'zod';

import { error } from '../utils/response.js';
import type { ToolInput } from '../types.js';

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
  handler: (args: Schema['_output']) => Promise<CallToolResult>;
}

export interface DefinedTool {
  schema: {
    name: string;
    description: string;
    inputSchema: ToolInput;
  };
  zodSchema: ZodType;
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

  return {
    schema: {
      name: def.name,
      description: def.description,
      inputSchema: jsonSchema,
    },
    zodSchema: def.schema,
    handler: async (rawArgs: unknown): Promise<CallToolResult> => {
      const result = def.schema.safeParse(rawArgs);
      if (!result.success) {
        return error(formatZodError(def.name, result.error));
      }
      return def.handler(result.data);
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
