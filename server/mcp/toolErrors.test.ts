// Internal tool errors and lost audit entries reach the server log, without store data (fix C2).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { Db } from '../db/driver';
import { recordPlatformMcpCall, recordTenantMcpCall } from './audit';
import { McpToolUserError, registerMcpTools } from './contracts';

describe('MCP error logging', () => {
  let lines: Record<string, unknown>[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      lines.push(JSON.parse(String(chunk)));
      return true;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const call = async (handler: () => Promise<never>) => {
    let run: ((args: unknown) => Promise<any>) | undefined;
    const server = { registerTool: (_n: string, _d: unknown, fn: typeof run) => { run = fn; } } as unknown as McpServer;
    registerMcpTools(server, { scopes: new Set<string>(), grantId: 'grant-1', requestId: 'req-1' }, [
      { name: 'demo', title: 'd', description: 'd', inputSchema: z.object({}), handler },
    ]);
    return run!({ customer: 'سري' });
  };

  it('logs an internal error with the requestId the assistant shows, and no arguments', async () => {
    const res = await call(async () => { throw Object.assign(new Error('column x does not exist'), { code: '42703', detail: 'سري' }); });
    expect(JSON.parse(res.content[0].text)).toMatchObject({ error: 'INTERNAL_ERROR', requestId: 'req-1' });
    expect(res.content[0].text).not.toContain('column x');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'error', tool: 'demo', requestId: 'req-1', grantId: 'grant-1', code: '42703' });
    expect(String(lines[0].error)).toContain('column x does not exist');
    expect(JSON.stringify(lines)).not.toContain('سري');
  });

  it('does not log mistakes of the caller', async () => {
    await call(async () => { throw new McpToolUserError('INVALID_FIELD', 'no such field'); });
    expect(lines).toHaveLength(0);
  });

  it('logs an audit entry that could not be saved and still returns', async () => {
    const down = { query: () => Promise.reject(new Error('db down')) } as unknown as Db;
    const entry = { tool: 'demo', args: { q: 'سري' }, rowCount: 0, durationMs: 1, status: 'ok' as const };
    await recordTenantMcpCall(down, down, { grantId: 'g', clientName: 'c', userId: 'u' }, entry);
    await recordPlatformMcpCall(down, { grantId: 'g', adminId: 'a', clientId: 'c', clientName: 'c' }, entry);
    expect(lines.map((l) => l.msg)).toEqual([
      'mcp: audit entry not saved', 'mcp: last use of the grant not saved',
      'mcp: audit entry not saved', 'mcp: last use of the grant not saved',
    ]);
    expect(JSON.stringify(lines)).not.toContain('سري');
  });
});
