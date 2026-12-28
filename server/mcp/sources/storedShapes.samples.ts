// Test data: the bridge_kv documents exactly as the screens write them. Change a sample only together with its screen.
export function createBridgeSample(): Record<string, unknown> {
  return {
    // context/DataContext.tsx logReturn
    sales_returns: [{ id: '1', date: '2026-12-05', originalInvoice: 'INV-1', orderId: 'o-1', customerId: 'c-1', customerName: 'عميل',
      items: [{ itemId: 'm-1', name: 'قهوة', qty: 1, price: 15 }], total: 15, reason: 'تالف' }],
    purchase_returns: [{ id: '2', date: '2026-12-05', originalInvoice: 'PUR-1', purchaseId: 'p-1', supplierId: 's-1', supplierName: 'مورد',
      items: [{ itemId: 'raw-1', name: 'بن', qty: 2 }], total: 40, reason: 'تالف' }],
    // pages/Suppliers, pages/Inventory, pages/Customers
    supplier_earned_discounts: [{ id: '1', supplierId: 's-1', supplierName: 'مورد', date: '2026-12-01', amount: 20, reason: 'كمية', type: 'cash' }],
    stock_orders: [
      { id: '1', date: '2026-12-01', type: 'add', items: [{ itemId: 'raw-1', quantity: 5 }], warehouseId: 'w-1', status: 'completed', notes: 'وارد' },
      { id: '2', date: '2026-12-02', type: 'transfer', items: [], fromWarehouseId: 'w-1', toWarehouseId: 'w-2', status: 'completed', notes: '' },
    ],
    customer_prices: [{ id: '1', customerId: 'c-1', customerName: 'عميل', itemId: 'm-1', itemName: 'قهوة', standardPrice: 15, customPrice: 12.5 }],
    customer_discounts: [{ id: '1', customerId: 'c-1', customerName: 'عميل', discountType: 'percent', discountValue: 5, minPurchase: 100, maxDiscount: 50, isActive: true }],
    price_lists: [{ id: '1', name: 'جملة', description: 'أسعار الجملة', discountPercent: 10, items: [{ itemId: 'm-1', price: 13 }], isActive: true }],
    // pages/TreasuryBanks, pages/BasicData/Banks
    installments: [{ id: '1', customerId: 'c-1', customerName: 'عميل', totalAmount: 1000.2, paidAmount: 300.1, monthlyAmount: 100, startDate: '2026-10-01', months: 10, status: 'active' }],
    checks: [{ id: '1', number: '000123', bank: 'الراجحي', amount: 500, date: '2026-12-01', dueDate: '2026-12-30', type: 'received', status: 'pending', party: 'عميل', partyId: 'c-1' }],
    banks_list: [{ id: 'bank-1', name: 'الراجحي', accountNumber: '123', iban: 'SA00', balance: 5000, branch: 'العليا', isActive: true }],
    internal_transfers: [{ id: '1', date: '2026-12-01', fromAccount: 'cash', toAccount: 'bank-1', amount: 700, notes: 'إيداع' }],
    bank_reconciliation: { bankBalance: 100, adjustments: [], clearedIds: [] },
    'bank_reconciliation_bank-1': { bankBalance: 5000, adjustments: [{ id: 'a', desc: 'رسوم', amount: -5, posted: false }], clearedIds: ['t-1'] },
    bank_reconciliation_selected_bank: 'bank-1',
    // pages/Accounting
    chart_of_accounts: [
      { id: '1', code: '1', nameAr: 'الأصول', nameEn: 'Assets', type: 'asset', level: 1, isActive: true, postable: false },
      { id: '11', code: '11', nameAr: 'النقدية', nameEn: 'Cash', type: 'asset', parentId: '1', level: 2, isActive: true, postable: true },
    ],
    cost_centers: [{ id: '1', code: 'CC1', name: 'الفرع', description: 'المركز الرئيسي', budget: 1000, spent: 200, isActive: true, warehouseId: 'w-1', isDefault: true }],
    fixed_assets: [{ id: '1', code: 'FA1', name: 'ثلاجة', category: 'معدات', purchaseDate: '2026-01-01', purchaseValue: 5000, currentValue: 4500, depreciationRate: 10,
      location: 'المحل', status: 'active', accumulatedDepreciation: 500, depreciatedPeriods: ['2026-11'] }],
    // pages/HumanResources/Payroll.tsx
    payroll_records: [{ id: 'e-1-2026-11', employeeId: 'e-1', employeeName: 'أحمد', month: '2026-11', baseSalary: 4500, allowances: 100, absenceDays: 1,
      absenceDeduction: 150, loanDeduction: 200, deductions: 350, netSalary: 4250, status: 'paid', paidDate: '2026-12-01' }],
    // pages/MobileSales, pages/SalesTeam, pages/BasicData/Agents
    mobile_sales_vehicles: [{ id: 'v-1', plateNumber: 'أ ب ج 123', model: 'هايس', driverId: 'e-2', driverName: 'علي', status: 'active', notes: 'توزيع' }],
    mobile_sales_operations: [{ id: '1', vehicleId: 'v-1', vehiclePlate: 'أ ب ج 123', driverName: 'علي', customerId: 'c-1', customerName: 'عميل', routeId: 'r-1',
      routeName: 'الشمال', priceListId: '1', items: 2, lines: [{ itemId: 'm-1', quantity: 2, price: 13 }], paymentMethod: 'cash', orderId: 'o-1', total: 26,
      status: 'completed', date: '2026-12-01', notes: 'زيارة' }],
    vehicle_settlements: [{ id: '1', vehicleId: 'v-1', vehiclePlate: 'أ ب ج 123', driverName: 'علي', date: '2026-12-01', salesTotal: 26, expectedCash: 26, cashCollected: 26,
      debtsCollected: 10, expenses: 5, netAmount: 31, status: 'settled', notes: 'تمت' }],
    sales_routes: [{ id: 'r-1', name: 'الشمال', vehicleId: 'v-1', vehiclePlate: 'أ ب ج 123', dayOfWeek: 0, customers: ['c-1'], isActive: true }],
    sales_agents_list: [{ id: 'agent-1', name: 'خالد', phone: '0500000000', area: 'الرياض', commissionRate: 3, isActive: true }],
    sales_targets: [{ id: '1', agentId: 'agent-1', agentName: 'خالد', month: '2026-12', targetAmount: 10000, achievedAmount: 2500, notes: 'هدف' }],
  };
}
