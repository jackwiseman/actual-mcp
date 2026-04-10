// ----------------------------
// TOOL EXECUTION CONTEXT
// ----------------------------
//
// A tiny module-level holder for flags that individual tools need to
// consult at runtime — currently just enableDestructive, which gates
// import-transactions's non-dry-run path.
//
// Safe because each MCP Server instance handles requests sequentially,
// so we never have two concurrent tool invocations on the same process
// racing on this state.

export interface ToolContext {
  enableDestructive: boolean;
}

let current: ToolContext = { enableDestructive: false };

export function setToolContext(ctx: ToolContext): void {
  current = ctx;
}

export function getToolContext(): ToolContext {
  return current;
}
