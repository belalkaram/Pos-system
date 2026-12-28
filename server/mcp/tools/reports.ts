// Combined registry of all 23 financial & operational MCP report tools (MCP_PLAN §6.3).
import type { TenantMcpToolDef } from '../contracts';
import { ACCOUNTING_REPORT_TOOLS } from './accountingReports';
import { OPS_REPORT_TOOLS } from './opsReports';
import { SALES_REPORT_TOOLS } from './salesReports';

export const REPORT_MCP_TOOLS: readonly TenantMcpToolDef[] = [
  ...SALES_REPORT_TOOLS,
  ...ACCOUNTING_REPORT_TOOLS,
  ...OPS_REPORT_TOOLS,
];
