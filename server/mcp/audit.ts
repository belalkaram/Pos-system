// Audit logging for Tenant MCP (mcp_calls in tenant DB) and Platform MCP (platform_audit in directory DB).
import type { Db, Queryable } from '../db/driver';
import type { McpAuditEntry, PlatformMcpAuditEntry } from './contracts';
import { errorSummary, mcpLog } from './log';

export async function recordTenantMcpCall(
  db: Db,
  dir: Queryable,
  actor: { grantId: string; clientName: string; userId: string },
  entry: McpAuditEntry,
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO mcp_calls (grant_id, client_name, user_id, tool, args, row_count, duration_ms, status, error_code)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
      [
        actor.grantId,
        actor.clientName,
        actor.userId,
        entry.tool,
        JSON.stringify(entry.args ?? {}),
        entry.rowCount,
        entry.durationMs,
        entry.status,
        entry.errorCode ?? null,
      ],
    );
  } catch (err) {
    // The answer still goes out, but a call missing from the audit log must be noticed
    mcpLog('error', 'audit entry not saved', { tool: entry.tool, grantId: actor.grantId, ...errorSummary(err) });
  }
  try {
    await dir.query('UPDATE mcp_grants SET last_used_at = now() WHERE id = $1', [actor.grantId]);
  } catch (err) {
    mcpLog('warn', 'last use of the grant not saved', { grantId: actor.grantId, ...errorSummary(err) });
  }
}

export async function recordPlatformMcpCall(
  dir: Queryable,
  actor: { grantId: string; adminId: string; clientId: string; clientName: string; ip?: string },
  entry: PlatformMcpAuditEntry,
): Promise<void> {
  try {
    await dir.query(
      `INSERT INTO platform_audit (admin_id, action, entity, entity_id, meta, ip)
       VALUES ($1, 'mcp.call', 'mcp_grant', $2, $3::jsonb, $4)`,
      [
        actor.adminId,
        actor.grantId,
        JSON.stringify({
          tool: entry.tool,
          args: entry.args ?? {},
          rowCount: entry.rowCount,
          durationMs: entry.durationMs,
          status: entry.status,
          errorCode: entry.errorCode ?? null,
          clientId: actor.clientId,
          clientName: actor.clientName,
        }),
        actor.ip ?? null,
      ],
    );
  } catch (err) {
    // The answer still goes out, but a call missing from the audit log must be noticed
    mcpLog('error', 'audit entry not saved', { tool: entry.tool, grantId: actor.grantId, ...errorSummary(err) });
  }
  try {
    await dir.query('UPDATE mcp_grants SET last_used_at = now() WHERE id = $1', [actor.grantId]);
  } catch (err) {
    mcpLog('warn', 'last use of the grant not saved', { grantId: actor.grantId, ...errorSummary(err) });
  }
}
