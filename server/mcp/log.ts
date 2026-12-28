// Structured server log for MCP. Never pass tool arguments, results or tokens: they hold store data.
export type McpLogLevel = 'info' | 'warn' | 'error';

export function mcpLog(level: McpLogLevel, msg: string, meta: Record<string, unknown> = {}): void {
  process.stderr.write(`${JSON.stringify({ t: new Date().toISOString(), level, msg: `mcp: ${msg}`, ...meta })}\n`);
}

/** What is needed to find a fault. Postgres `detail` and `where` are left out: they quote row values. */
export function errorSummary(err: unknown): { error: string; code?: string; at?: string } {
  if (!(err instanceof Error)) return { error: String(err).slice(0, 300) };
  const code = (err as { code?: unknown }).code;
  const at = err.stack?.split('\n').find((line) => line.trim().startsWith('at '))?.trim();
  return {
    error: `${err.name}: ${err.message}`.slice(0, 300),
    ...(typeof code === 'string' ? { code } : {}),
    ...(at ? { at } : {}),
  };
}
