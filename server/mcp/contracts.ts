// Shared contracts between Lead and parallel MCP agents (A, B, C).
// Defines contexts, tool registration, result metadata, error types, and Connect UI/API DTOs.
import type { McpServer } from '@modelcontextprotocol/server';
import type * as z from 'zod/v4';
import type { Vertical } from '../../core/modules/registry';
import type { Queryable } from '../db/driver';
import { MCP_LIMITS } from './config';
import { errorSummary, mcpLog } from './log';

export type McpRealm = 'tenant' | 'platform';
export type TenantMcpScope = 'erp:read' | 'erp:hr' | 'erp:contacts';
export type PlatformMcpScope = 'platform:read' | 'platform:contacts';

export const MCP_READONLY_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

export interface StoreProfileSummary {
  tenantId: string;
  slug: string;
  name: string;
  vertical: Vertical;
  planId: string;
  status: string;
  countryCode: string;
  timezone: string;
  currency: string;
  currencyAr: string;
  vatRate: number;
}

export interface McpAuditEntry {
  tool: string;
  args: Record<string, unknown>;
  rowCount: number;
  durationMs: number;
  status: 'ok' | 'user_error' | 'internal_error';
  errorCode?: string | null;
}

export interface PlatformMcpAuditEntry {
  tool: string;
  args: Record<string, unknown>;
  rowCount: number;
  durationMs: number;
  status: 'ok' | 'user_error' | 'internal_error';
  errorCode?: string | null;
}

export interface McpContext {
  realm: 'tenant';
  grantId: string;
  clientId: string;
  clientName: string;
  tenantId: string;
  vertical: Vertical;
  userId: string;
  username: string;
  displayName: string;
  isOwner: true;
  scopes: ReadonlySet<TenantMcpScope>;
  modules: ReadonlySet<string>;
  disabledResources: ReadonlySet<string>;
  store: StoreProfileSummary;
  /** Runs inside a READ ONLY transaction with 10s statement timeout; tools never receive Db directly. */
  runReadOnly: <T>(fn: (q: Queryable) => Promise<T>) => Promise<T>;
  onToolCall?: (entry: McpAuditEntry) => Promise<void> | void;
  requestId?: string;
}

export interface PlatformMcpContext {
  realm: 'platform';
  grantId: string;
  clientId: string;
  clientName: string;
  adminId: string;
  adminEmail: string;
  adminName: string;
  scopes: ReadonlySet<PlatformMcpScope>;
  /** S10: super-admin MCP only reads directory and hub databases, never store databases. */
  runDirectoryReadOnly: <T>(fn: (q: Queryable) => Promise<T>) => Promise<T>;
  runHubReadOnly: <T>(vertical: Vertical, fn: (q: Queryable) => Promise<T>) => Promise<T>;
  onToolCall?: (entry: PlatformMcpAuditEntry) => Promise<void> | void;
  requestId?: string;
}

export interface McpResultMeta {
  storeName: string;
  currency: string;
  timezone: string;
  period?: { preset?: string; from: string | null; to: string | null };
  truncated: boolean;
  nextCursor: string | null;
  rowCount?: number;
  /** What the numbers leave out, in words the assistant can repeat to the owner. */
  note?: string;
}

export interface MissingStoreSummary {
  tenantId: string;
  slug: string;
  name: string;
  vertical: Vertical;
  reason: string;
}

export interface PlatformMcpResultMeta {
  asOf: string | null;
  missingStores: MissingStoreSummary[];
  /** Verticals whose hub could not be read; when not empty the totals are incomplete. */
  unavailableVerticals: Vertical[];
  includeDemo: boolean;
  period?: { preset?: string; from: string | null; to: string | null };
  truncated: boolean;
  nextCursor: string | null;
}

export class McpToolUserError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly hint?: string,
  ) {
    super(message);
    this.name = 'McpToolUserError';
  }
}

export interface McpToolResult<TData extends Record<string, unknown> = Record<string, unknown>> {
  data: TData;
  rowCount?: number;
}

export interface McpToolDefinition<TCtx, TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  title: string;
  description: string;
  inputSchema: TInput;
  requiredScopes?: readonly string[];
  handler: (ctx: TCtx, input: z.infer<TInput>) => Promise<McpToolResult>;
}

export type TenantMcpToolDef = McpToolDefinition<McpContext, any>;
export type PlatformMcpToolDef = McpToolDefinition<PlatformMcpContext, any>;

const SENSITIVE_ARG_KEYS = new Set(['password', 'secret', 'token', 'client_secret', 'code', 'refresh_token']);

function sanitizeArgs(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (SENSITIVE_ARG_KEYS.has(k.toLowerCase())) continue;
    out[k] = v;
  }
  return out;
}

function estimateRowCount(data: Record<string, unknown>, explicit?: number): number {
  if (typeof explicit === 'number' && Number.isFinite(explicit)) return explicit;
  for (const key of ['rows', 'records', 'items', 'stores', 'sources', 'batches', 'entries']) {
    const val = data[key];
    if (Array.isArray(val)) return val.length;
  }
  return 1;
}

export function registerMcpTools<
  TCtx extends {
    scopes: ReadonlySet<string>;
    grantId?: string;
    requestId?: string;
    onToolCall?: (entry: {
      tool: string;
      args: Record<string, unknown>;
      rowCount: number;
      durationMs: number;
      status: 'ok' | 'user_error' | 'internal_error';
      errorCode?: string | null;
    }) => Promise<void> | void;
  },
>(server: McpServer, ctx: TCtx, defs: readonly McpToolDefinition<TCtx, any>[]): void {
  for (const def of defs) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.inputSchema,
        annotations: MCP_READONLY_ANNOTATIONS,
      },
      async (args: unknown) => {
        const started = Date.now();
        const safeArgs = sanitizeArgs(args);
        try {
          if (def.requiredScopes?.length) {
            const missing = def.requiredScopes.filter((s) => !ctx.scopes.has(s));
            if (missing.length) {
              throw new McpToolUserError(
                'INSUFFICIENT_SCOPE',
                `Missing required scope: ${missing.join(', ')}`,
                'Reconnect the AI client with the required scope enabled.',
              );
            }
          }
          const result = await def.handler(ctx, args);
          const text = JSON.stringify(result.data);
          if (text.length > MCP_LIMITS.maxResponseChars) {
            throw new McpToolUserError(
              'RESPONSE_TOO_LARGE',
              `Result size (${text.length} chars) exceeds the ${MCP_LIMITS.maxResponseChars} character limit.`,
              'Narrow the dateRange, add filters, select fewer fields, or reduce limit.',
            );
          }
          const rowCount = estimateRowCount(result.data, result.rowCount);
          const durationMs = Math.max(0, Date.now() - started);
          await ctx.onToolCall?.({ tool: def.name, args: safeArgs, rowCount, durationMs, status: 'ok', errorCode: null });
          return {
            structuredContent: result.data,
            content: [{ type: 'text' as const, text }],
          };
        } catch (err) {
          const durationMs = Math.max(0, Date.now() - started);
          if (err instanceof McpToolUserError) {
            await ctx.onToolCall?.({
              tool: def.name,
              args: safeArgs,
              rowCount: 0,
              durationMs,
              status: 'user_error',
              errorCode: err.code,
            });
            return {
              isError: true,
              content: [{
                type: 'text' as const,
                text: JSON.stringify({ error: err.code, message: err.message, ...(err.hint ? { hint: err.hint } : {}) }),
              }],
            };
          }
          // The assistant only gets the requestId; the cause is here (no arguments or results: they hold store data)
          mcpLog('error', 'tool failed', {
            tool: def.name,
            requestId: ctx.requestId ?? null,
            grantId: ctx.grantId ?? null,
            durationMs,
            ...errorSummary(err),
          });
          await ctx.onToolCall?.({
            tool: def.name,
            args: safeArgs,
            rowCount: 0,
            durationMs,
            status: 'internal_error',
            errorCode: 'INTERNAL_ERROR',
          });
          return {
            isError: true,
            content: [{
              type: 'text' as const,
              text: JSON.stringify({
                error: 'INTERNAL_ERROR',
                message: 'An internal error occurred while executing the tool.',
                requestId: ctx.requestId ?? null,
              }),
            }],
          };
        }
      },
    );
  }
}

// ---------------- Connect UI / API DTOs ----------------

export type McpClientKind = 'dcr' | 'cimd' | 'manual';

export interface McpConsentRequestView {
  requestId: string;
  realm: 'tenant';
  clientId: string;
  clientName: string;
  clientKind: McpClientKind;
  /** Host that receives the authorization code; the client name is self-declared, this is not. */
  redirectHost: string;
  requestedScopes: TenantMcpScope[];
  storeName: string;
  storeSlug: string;
  vertical: Vertical;
  expiresAt: string;
}

export interface PlatformMcpConsentRequestView {
  requestId: string;
  realm: 'platform';
  clientId: string;
  clientName: string;
  clientKind: McpClientKind;
  redirectHost: string;
  requestedScopes: PlatformMcpScope[];
  adminEmail: string;
  adminName: string;
  totpEnabled: boolean;
  expiresAt: string;
}

export interface McpApproveConsentInput {
  password: string;
  scopes: TenantMcpScope[];
}

export interface PlatformMcpApproveConsentInput {
  password: string;
  code: string;
  scopes: PlatformMcpScope[];
}

export interface McpConsentDecisionResult {
  redirectTo: string;
}

export interface McpGrantView {
  id: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
}

export interface McpManualClientView {
  id: string;
  clientId: string;
  name: string;
  redirectUris: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface McpCreatedManualClientResult {
  client: McpManualClientView;
  clientSecret: string;
}

export interface McpCallLogView {
  id: number;
  at: string;
  grantId: string;
  clientName: string;
  tool: string;
  args: Record<string, unknown>;
  rowCount: number;
  durationMs: number;
  status: string;
  errorCode: string | null;
}

export interface TenantMcpStatusResponse {
  enabled: boolean;
  mcpUrl: string | null;
  grants: McpGrantView[];
  manualClients: McpManualClientView[];
  recentCalls: McpCallLogView[];
}

export interface PlatformMetricsStatusView {
  lastSuccessAt: string | null;
  lastFullAt: string | null;
  failedStores: Array<{
    tenantId: string;
    slug: string;
    name: string;
    vertical: Vertical;
    lastError: string;
    lastSuccessAt: string | null;
  }>;
}

export interface PlatformMcpStatusResponse {
  enabled: boolean;
  mcpUrl: string | null;
  totpEnabled: boolean;
  grants: McpGrantView[];
  manualClients: McpManualClientView[];
  metrics: PlatformMetricsStatusView;
}

export interface TenantMcpOversightSummary {
  activeGrants: number;
  lastUsedAt: string | null;
}
