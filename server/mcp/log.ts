// Structured server log for MCP. Never pass tool arguments, results or tokens: they hold store data.
export type McpLogLevel = 'info' | 'warn' | 'error';

export function mcpLog(level: McpLogLevel, msg: string, meta: Record<string, unknown> = {}): void {
  process.stderr.write(`${JSON.stringify({ t: new Date().toISOString(), level, msg: `mcp: ${msg}`, ...meta })}\n`);
}
