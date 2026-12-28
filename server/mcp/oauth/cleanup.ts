// Deletes OAuth rows that can no longer be used. Grants stay: they are the connection history the owner sees.
import type { Queryable } from '../../db/driver';
import { errorSummary, mcpLog } from '../log';
import { cleanupUnusedDcrClients } from './clients';

export interface OauthCleanupResult {
  authRequests: number;
  codes: number;
  refreshTokens: number;
  clients: number;
}

/** A row stays some days after it expires, so a replayed code or token is still recognised and ends its grant. */
const KEEP_DAYS = { authRequests: 1, codes: 7, refreshTokens: 7 } as const;

export async function cleanupExpiredOauth(dir: Queryable): Promise<OauthCleanupResult> {
  const purge = async (table: 'mcp_auth_requests' | 'mcp_codes' | 'mcp_refresh_tokens', days: number) =>
    (await dir.query(`DELETE FROM ${table} WHERE expires_at < now() - make_interval(days => $1::int) RETURNING 1`, [days])).rows.length;
  return {
    authRequests: await purge('mcp_auth_requests', KEEP_DAYS.authRequests),
    codes: await purge('mcp_codes', KEEP_DAYS.codes),
    refreshTokens: await purge('mcp_refresh_tokens', KEEP_DAYS.refreshTokens),
    clients: await cleanupUnusedDcrClients(dir),
  };
}

/** Same, for schedules: a failure is logged and never stops the caller. */
export async function runOauthCleanup(dir: Queryable): Promise<OauthCleanupResult | null> {
  try {
    const result = await cleanupExpiredOauth(dir);
    mcpLog('info', 'expired oauth rows deleted', { ...result });
    return result;
  } catch (err) {
    mcpLog('error', 'oauth cleanup failed', errorSummary(err));
    return null;
  }
}

/** Every hour on a server that stays up (VPS). Vercel runs the same cleanup from the cron route. */
export function startOauthCleanupSchedule(dir: () => Queryable, intervalMs = 60 * 60_000): () => void {
  const first = setTimeout(() => void runOauthCleanup(dir()), 60_000);
  const every = setInterval(() => void runOauthCleanup(dir()), intervalMs);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
