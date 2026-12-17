// Which cost center an automatic journal entry belongs to.
import { Account } from './chart';
import { LineInput } from './journal';

export interface CostCenterRule {
  id: string;
  isActive: boolean;
  /** Sales made from this warehouse/branch go to this center. */
  warehouseId?: string;
  /** Receives everything no warehouse rule claims (salaries, rent, depreciation...). */
  isDefault?: boolean;
}

export const pickCostCenter = (centers: CostCenterRule[] | undefined, warehouseId?: string): string | undefined => {
  const active = (centers ?? []).filter(c => c.isActive);
  return (warehouseId ? active.find(c => c.warehouseId === warehouseId) : undefined)?.id ?? active.find(c => c.isDefault)?.id;
};

/** Tags only revenue and expense lines: cash, stock and VAT are not a department's profit or cost. */
export const tagCostCenter = (lines: LineInput[], accounts: Account[], costCenterId?: string): LineInput[] => {
  if (!costCenterId) return lines;
  return lines.map(l => {
    const type = accounts.find(a => a.code === l.accountCode)?.type;
    return !l.costCenterId && (type === 'revenue' || type === 'expense') ? { ...l, costCenterId } : l;
  });
};
