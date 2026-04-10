/**
 * Unit tests for defineTool() — the wrapper every write tool goes through.
 *
 * These lock in the audit F5 fix: unknown keys are rejected, required-field
 * omissions are rejected, and validation failures come back as a clean
 * isError=true result rather than throwing and triggering the generic
 * dispatcher error.
 */
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { defineTool } from './define-tool.js';

describe('defineTool', () => {
  const schema = z
    .object({
      name: z.string().min(1),
      count: z.number().int().optional(),
    })
    .strict();

  it('exposes a JSON schema with name/description/inputSchema', () => {
    const inner = vi.fn().mockResolvedValue({ content: [] });
    const tool = defineTool({ name: 'thing', description: 'does things', schema, handler: inner });
    expect(tool.schema.name).toBe('thing');
    expect(tool.schema.description).toBe('does things');
    expect(tool.schema.inputSchema).toBeDefined();
    const inputSchema = tool.schema.inputSchema as { type?: string; properties?: Record<string, unknown> };
    expect(inputSchema.type).toBe('object');
    expect(inputSchema.properties?.name).toBeDefined();
  });

  it('invokes the underlying handler with parsed data on valid input', async () => {
    const inner = vi.fn().mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] });
    const tool = defineTool({ name: 'thing', description: '', schema, handler: inner });

    const result = await tool.handler({ name: 'hello', count: 3 });

    expect(inner).toHaveBeenCalledWith({ name: 'hello', count: 3 });
    expect(result).toEqual({ content: [{ type: 'text', text: 'ok' }] });
  });

  it('rejects unknown keys with a validation error and never calls the handler', async () => {
    const inner = vi.fn();
    const tool = defineTool({ name: 'thing', description: '', schema, handler: inner });

    const result = await tool.handler({ name: 'hello', evil: 'dropped' });

    expect(inner).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    const text = (result.content[0] as { text: string }).text;
    expect(text).toMatch(/Invalid arguments for thing/);
    expect(text).toMatch(/evil/);
  });

  it('rejects missing required keys without calling the handler', async () => {
    const inner = vi.fn();
    const tool = defineTool({ name: 'thing', description: '', schema, handler: inner });

    const result = await tool.handler({});

    expect(inner).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    const text = (result.content[0] as { text: string }).text;
    expect(text).toMatch(/name/);
  });

  it('rejects wrong types without calling the handler', async () => {
    const inner = vi.fn();
    const tool = defineTool({ name: 'thing', description: '', schema, handler: inner });

    const result = await tool.handler({ name: 'hello', count: 'not-a-number' });

    expect(inner).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  it('accepts a totally bogus input (null) without throwing', async () => {
    const inner = vi.fn();
    const tool = defineTool({ name: 'thing', description: '', schema, handler: inner });

    const result = await tool.handler(null);

    expect(inner).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });
});
