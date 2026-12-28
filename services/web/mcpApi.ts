// Typed frontend client for Tenant & Platform MCP Connect APIs.
import { api } from './apiClient';
import type {
  McpApproveConsentInput,
  McpConsentDecisionResult,
  McpConsentRequestView,
  McpCreatedManualClientResult,
  PlatformMcpApproveConsentInput,
  PlatformMcpConsentRequestView,
  PlatformMcpStatusResponse,
  TenantMcpOversightSummary,
  TenantMcpStatusResponse,
} from '../../server/mcp/contracts';

export interface CreateManualClientInput {
  name: string;
  redirectUris: string[];
}

export const tenantMcpApi = {
  status: () => api<TenantMcpStatusResponse>('GET', '/api/mcp-connect/status'),
  createClient: (body: CreateManualClientInput) =>
    api<McpCreatedManualClientResult>('POST', '/api/mcp-connect/clients', body),
  deleteClient: (id: string) =>
    api<{ ok: boolean }>('DELETE', `/api/mcp-connect/clients/${encodeURIComponent(id)}`),
  revokeGrant: (id: string) =>
    api<{ ok: boolean }>('POST', `/api/mcp-connect/grants/${encodeURIComponent(id)}/revoke`),
  revokeAllGrants: () =>
    api<{ ok: boolean; revoked: number }>('POST', '/api/mcp-connect/grants/revoke-all'),
  getConsentRequest: (requestId: string) =>
    api<McpConsentRequestView>('GET', `/api/mcp-connect/requests/${encodeURIComponent(requestId)}`),
  approveConsent: (requestId: string, body: McpApproveConsentInput) =>
    api<McpConsentDecisionResult>('POST', `/api/mcp-connect/requests/${encodeURIComponent(requestId)}/approve`, body),
  denyConsent: (requestId: string) =>
    api<McpConsentDecisionResult>('POST', `/api/mcp-connect/requests/${encodeURIComponent(requestId)}/deny`),
};

export const platformMcpApi = {
  status: () => api<PlatformMcpStatusResponse>('GET', '/api/platform/mcp-connect/status'),
  createClient: (body: CreateManualClientInput) =>
    api<McpCreatedManualClientResult>('POST', '/api/platform/mcp-connect/clients', body),
  deleteClient: (id: string) =>
    api<{ ok: boolean }>('DELETE', `/api/platform/mcp-connect/clients/${encodeURIComponent(id)}`),
  revokeGrant: (id: string) =>
    api<{ ok: boolean }>('POST', `/api/platform/mcp-connect/grants/${encodeURIComponent(id)}/revoke`),
  refreshMetrics: () =>
    api<{ ok: boolean; result: unknown }>('POST', '/api/platform/mcp-connect/metrics/refresh'),
  getConsentRequest: (requestId: string) =>
    api<PlatformMcpConsentRequestView>('GET', `/api/platform/mcp-connect/requests/${encodeURIComponent(requestId)}`),
  approveConsent: (requestId: string, body: PlatformMcpApproveConsentInput) =>
    api<McpConsentDecisionResult>(
      'POST',
      `/api/platform/mcp-connect/requests/${encodeURIComponent(requestId)}/approve`,
      body,
    ),
  denyConsent: (requestId: string) =>
    api<McpConsentDecisionResult>('POST', `/api/platform/mcp-connect/requests/${encodeURIComponent(requestId)}/deny`),
  getTenantOversight: (tenantId: string) =>
    api<TenantMcpOversightSummary>('GET', `/api/platform/tenants/${encodeURIComponent(tenantId)}/mcp`),
  revokeAllTenantGrants: (tenantId: string) =>
    api<{ ok: boolean; revoked: number }>(
      'POST',
      `/api/platform/tenants/${encodeURIComponent(tenantId)}/mcp/revoke-all`,
    ),
};
