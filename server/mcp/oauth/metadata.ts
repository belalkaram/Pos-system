// OAuth 2.1 Authorization Server Metadata (RFC 8414) and Protected Resource Metadata (RFC 9728).
import type { Express } from 'express';
import { PLATFORM_MCP_SCOPES, TENANT_MCP_SCOPES, type McpConfig } from '../config';

export function mountOAuthMetadataRoutes(app: Express, cfg: McpConfig): void {
  const sendTenantResource = (_req: unknown, res: { status: (c: number) => any; json: (b: unknown) => void; setHeader: (k: string, v: string) => void }) => {
    if (!cfg.enabled || !cfg.urls) {
      res.status(404).json({ error: 'not_found', error_description: 'Tenant MCP is disabled' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      resource: cfg.urls.tenantResource,
      authorization_servers: [cfg.urls.issuer],
      scopes_supported: [...TENANT_MCP_SCOPES],
      bearer_methods_supported: ['header'],
    });
  };

  app.get('/.well-known/oauth-protected-resource', sendTenantResource);
  app.get('/.well-known/oauth-protected-resource/api/mcp', sendTenantResource);

  app.get('/.well-known/oauth-protected-resource/api/platform-mcp', (_req, res) => {
    if (!cfg.platformEnabled || !cfg.urls) {
      res.status(404).json({ error: 'not_found', error_description: 'Platform MCP is disabled' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      resource: cfg.urls.platformResource,
      authorization_servers: [cfg.urls.issuer],
      scopes_supported: [...PLATFORM_MCP_SCOPES],
      bearer_methods_supported: ['header'],
    });
  });

  app.get('/.well-known/oauth-authorization-server', (_req, res) => {
    if (!cfg.urls || (!cfg.enabled && !cfg.platformEnabled)) {
      res.status(404).json({ error: 'not_found', error_description: 'MCP OAuth is disabled' });
      return;
    }
    const scopes: string[] = [
      ...(cfg.enabled ? TENANT_MCP_SCOPES : []),
      ...(cfg.platformEnabled ? PLATFORM_MCP_SCOPES : []),
    ];
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      issuer: cfg.urls.issuer,
      authorization_endpoint: cfg.urls.authorizationEndpoint,
      token_endpoint: cfg.urls.tokenEndpoint,
      registration_endpoint: cfg.urls.registrationEndpoint,
      revocation_endpoint: cfg.urls.revocationEndpoint,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      scopes_supported: scopes,
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });
}
