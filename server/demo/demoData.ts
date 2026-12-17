// Demo data for the local development stores (npm run dev:local). Dev tooling only: never imported by the
// production server or the web bundle. Money is in SAR (decimal); the server converts it to halalas.
// Two write paths, matching what the screens read:
//   - entity API (/api/data/*): categories, customers, suppliers, items (supermarket item card)
//   - web bridge (/api/bridge/sync): menu items, inventory, warehouses, tables (restaurant/cafe screens, POS)

export type DemoVertical = 'supermarket' | 'restaurant' | 'cafe';

export interface DemoStore {
  vertical: DemoVertical;
  slug: string;        // store code used at login
  name: string;
  moduleLabelAr: string;
  moduleLabelEn: string;
}

export const DEMO_STORES: readonly DemoStore[] = [
  { vertical: 'restaurant', slug: 'demo-restaurant', name: 'مطعم تجريبي', moduleLabelAr: 'المطعم', moduleLabelEn: 'Restaurant' },
  { vertical: 'cafe', slug: 'demo-cafe', name: 'كافيه تجريبي', moduleLabelAr: 'الكافيه', moduleLabelEn: 'Cafe' },
  { vertical: 'supermarket', slug: 'demo-market', name: 'سوبر ماركت تجريبي', moduleLabelAr: 'السوبر ماركت', moduleLabelEn: 'Supermarket' },
];

export const DEMO_OWNER_USERNAME = 'owner';

export interface DemoCategory { key: string; nameAr: string; nameEn: string; sortOrder: number }
export interface DemoCustomer { name: string; phone: string; email?: string; address?: string; type: 'individual' | 'business' }
export interface DemoSupplier { name: string; companyName?: string; phone: string; address?: string }
export interface DemoInventoryItem { id: string; nameAr: string; nameEn: string; unit: string; minLevel: number; costPerUnit: number; warehouseQuantities: Record<string, number> }
export interface DemoRecipeLine { inventoryItemId: string; quantity: number }
export interface DemoMenuItem {
  id: string; nameAr: string; nameEn: string; basePrice: number; cost: number; categoryKey: string;
  available: boolean; variants: { id: string; nameAr: string; nameEn: string; price: number }[];
  addons: { id: string; nameAr: string; nameEn: string; price: number }[]; recipe: DemoRecipeLine[];
}
export interface DemoProduct {
  nameAr: string; nameEn: string; barcode: string; categoryKey: string; price: number; costPrice: number; minStock: number; isWeighted?: boolean;
}
export interface DemoTable { id: string; name: string; capacity: number; x: number; y: number }

export interface DemoDataset {
  warehouses: { id: string; name: string; location: string }[];
  categories: DemoCategory[];
  customers: DemoCustomer[];
  suppliers: DemoSupplier[];
  /** restaurant / cafe: bridge collections */
  inventory: DemoInventoryItem[];
  menuItems: DemoMenuItem[];
  tables: DemoTable[];
  /** supermarket: items table through the entity API */
  products: DemoProduct[];
}

const WH_MAIN = 'demo-wh-main';
const WH_KITCHEN = 'demo-wh-kitchen';

const RESTAURANT: DemoDataset = {
  warehouses: [
    { id: WH_MAIN, name: 'المخزن الرئيسي', location: 'الدور الأول' },
    { id: WH_KITCHEN, name: 'مخزن المطبخ', location: 'المطبخ' },
  ],
  categories: [
    { key: 'starters', nameAr: 'المقبلات', nameEn: 'Starters', sortOrder: 1 },
    { key: 'mains', nameAr: 'الوجبات الرئيسية', nameEn: 'Main Dishes', sortOrder: 2 },
    { key: 'grills', nameAr: 'المشويات', nameEn: 'Grills', sortOrder: 3 },
    { key: 'drinks', nameAr: 'المشروبات', nameEn: 'Drinks', sortOrder: 4 },
    { key: 'desserts', nameAr: 'الحلويات', nameEn: 'Desserts', sortOrder: 5 },
  ],
  customers: [
    { name: 'شركة الفجر للتموين', phone: '0500000001', address: 'الرياض - حي العليا', type: 'business' },
    { name: 'محمد عبدالرحمن', phone: '0500000002', type: 'individual' },
    { name: 'فندق الواحة', phone: '0500000003', address: 'جدة - الحمراء', type: 'business' },
  ],
  suppliers: [
    { name: 'شركة الأمل للحوم', companyName: 'الأمل للحوم المبردة', phone: '0510000001', address: 'الرياض - المنطقة الصناعية' },
    { name: 'مزارع الوادي', companyName: 'خضروات الوادي', phone: '0510000002', address: 'القصيم' },
  ],
  inventory: [
    { id: 'demo-inv-chicken', nameAr: 'دجاج طازج', nameEn: 'Fresh Chicken', unit: 'kg', minLevel: 10, costPerUnit: 18, warehouseQuantities: { [WH_KITCHEN]: 30, [WH_MAIN]: 20 } },
    { id: 'demo-inv-beef', nameAr: 'لحم بقري', nameEn: 'Beef', unit: 'kg', minLevel: 8, costPerUnit: 55, warehouseQuantities: { [WH_KITCHEN]: 15 } },
    { id: 'demo-inv-rice', nameAr: 'أرز بسمتي', nameEn: 'Basmati Rice', unit: 'kg', minLevel: 20, costPerUnit: 6, warehouseQuantities: { [WH_MAIN]: 80 } },
    { id: 'demo-inv-bread', nameAr: 'خبز', nameEn: 'Bread', unit: 'piece', minLevel: 50, costPerUnit: 0.5, warehouseQuantities: { [WH_KITCHEN]: 120 } },
    { id: 'demo-inv-oil', nameAr: 'زيت زيتون', nameEn: 'Olive Oil', unit: 'l', minLevel: 5, costPerUnit: 30, warehouseQuantities: { [WH_MAIN]: 12 } },
    { id: 'demo-inv-veg', nameAr: 'خضار مشكلة', nameEn: 'Mixed Vegetables', unit: 'kg', minLevel: 10, costPerUnit: 4, warehouseQuantities: { [WH_KITCHEN]: 25 } },
    { id: 'demo-inv-juice', nameAr: 'عصير برتقال طبيعي', nameEn: 'Orange Juice', unit: 'l', minLevel: 10, costPerUnit: 8, warehouseQuantities: { [WH_KITCHEN]: 40 } },
  ],
  menuItems: [
    { id: 'demo-menu-hummus', nameAr: 'حمص', nameEn: 'Hummus', basePrice: 12, cost: 3, categoryKey: 'starters', available: true, variants: [], addons: [], recipe: [] },
    { id: 'demo-menu-fattoush', nameAr: 'فتوش', nameEn: 'Fattoush', basePrice: 18, cost: 5, categoryKey: 'starters', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'demo-inv-veg', quantity: 0.15 }, { inventoryItemId: 'demo-inv-bread', quantity: 1 }] },
    { id: 'demo-menu-kabsa', nameAr: 'كبسة دجاج', nameEn: 'Chicken Kabsa', basePrice: 45, cost: 17, categoryKey: 'mains', available: true, variants: [], addons: [{ id: 'a-salad', nameAr: 'سلطة إضافية', nameEn: 'Extra Salad', price: 5 }], recipe: [{ inventoryItemId: 'demo-inv-chicken', quantity: 0.25 }, { inventoryItemId: 'demo-inv-rice', quantity: 0.2 }] },
    { id: 'demo-menu-mandi', nameAr: 'مندي لحم', nameEn: 'Lamb Mandi', basePrice: 85, cost: 34, categoryKey: 'mains', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'demo-inv-beef', quantity: 0.3 }, { inventoryItemId: 'demo-inv-rice', quantity: 0.25 }] },
    { id: 'demo-menu-mixed-grill', nameAr: 'مشاوي مشكلة', nameEn: 'Mixed Grill', basePrice: 120, cost: 50, categoryKey: 'grills', available: true, variants: [{ id: 'v-s', nameAr: 'نص كيلو', nameEn: 'Half kilo', price: 0 }, { id: 'v-l', nameAr: 'كيلو', nameEn: 'One kilo', price: 60 }], addons: [], recipe: [{ inventoryItemId: 'demo-inv-chicken', quantity: 0.2 }, { inventoryItemId: 'demo-inv-beef', quantity: 0.2 }] },
    { id: 'demo-menu-shawarma', nameAr: 'شاورما دجاج', nameEn: 'Chicken Shawarma', basePrice: 22, cost: 8, categoryKey: 'grills', available: true, variants: [], addons: [{ id: 'a-cheese', nameAr: 'جبنة', nameEn: 'Cheese', price: 4 }], recipe: [{ inventoryItemId: 'demo-inv-chicken', quantity: 0.15 }, { inventoryItemId: 'demo-inv-bread', quantity: 1 }] },
    { id: 'demo-menu-juice', nameAr: 'عصير برتقال', nameEn: 'Orange Juice', basePrice: 15, cost: 4, categoryKey: 'drinks', available: true, variants: [{ id: 'v-m', nameAr: 'وسط', nameEn: 'Medium', price: 0 }, { id: 'v-b', nameAr: 'كبير', nameEn: 'Large', price: 5 }], addons: [], recipe: [{ inventoryItemId: 'demo-inv-juice', quantity: 0.4 }] },
    { id: 'demo-menu-cola', nameAr: 'مشروب غازي', nameEn: 'Soft Drink', basePrice: 6, cost: 2, categoryKey: 'drinks', available: true, variants: [], addons: [], recipe: [] },
    { id: 'demo-menu-kunafa', nameAr: 'كنافة بالجبن', nameEn: 'Cheese Kunafa', basePrice: 25, cost: 8, categoryKey: 'desserts', available: true, variants: [], addons: [{ id: 'a-cream', nameAr: 'آيس كريم', nameEn: 'Ice Cream', price: 8 }], recipe: [] },
  ],
  tables: [
    { id: 'demo-table-1', name: 'طاولة 1', capacity: 4, x: 50, y: 50 },
    { id: 'demo-table-2', name: 'طاولة 2', capacity: 4, x: 150, y: 50 },
    { id: 'demo-table-3', name: 'طاولة 3', capacity: 6, x: 250, y: 50 },
    { id: 'demo-table-4', name: 'طاولة 4', capacity: 2, x: 50, y: 150 },
    { id: 'demo-table-5', name: 'طاولة العائلات', capacity: 8, x: 150, y: 150 },
    { id: 'demo-table-6', name: 'طاولة VIP', capacity: 10, x: 250, y: 150 },
  ],
  products: [],
};

const CAFE: DemoDataset = {
  warehouses: [{ id: WH_MAIN, name: 'المخزن الرئيسي', location: 'الدور الأول' }],
  categories: [
    { key: 'hot', nameAr: 'المشروبات الساخنة', nameEn: 'Hot Drinks', sortOrder: 1 },
    { key: 'cold', nameAr: 'المشروبات الباردة', nameEn: 'Cold Drinks', sortOrder: 2 },
    { key: 'sandwiches', nameAr: 'السندويتشات', nameEn: 'Sandwiches', sortOrder: 3 },
    { key: 'sweets', nameAr: 'الحلويات', nameEn: 'Sweets', sortOrder: 4 },
  ],
  customers: [
    { name: 'كافيه الوادي', phone: '0500000011', address: 'مدينة نصر', type: 'business' },
    { name: 'أحمد سعيد', phone: '0500000012', type: 'individual' },
  ],
  suppliers: [
    { name: 'شركة القهوة الفاخرة', companyName: 'البن الفاخر', phone: '0510000011', address: 'جدة' },
    { name: 'شركة النسيم للألبان', companyName: 'ألبان النسيم', phone: '0510000012', address: 'الرياض' },
  ],
  inventory: [
    { id: 'demo-inv-beans', nameAr: 'حبوب قهوة', nameEn: 'Coffee Beans', unit: 'kg', minLevel: 3, costPerUnit: 120, warehouseQuantities: { [WH_MAIN]: 12 } },
    { id: 'demo-inv-milk', nameAr: 'حليب طازج', nameEn: 'Fresh Milk', unit: 'l', minLevel: 10, costPerUnit: 5, warehouseQuantities: { [WH_MAIN]: 40 } },
    { id: 'demo-inv-sugar', nameAr: 'سكر', nameEn: 'Sugar', unit: 'kg', minLevel: 5, costPerUnit: 4, warehouseQuantities: { [WH_MAIN]: 25 } },
    { id: 'demo-inv-syrup', nameAr: 'شراب فانيليا', nameEn: 'Vanilla Syrup', unit: 'l', minLevel: 2, costPerUnit: 35, warehouseQuantities: { [WH_MAIN]: 6 } },
    { id: 'demo-inv-bread-c', nameAr: 'خبز توست', nameEn: 'Toast Bread', unit: 'piece', minLevel: 20, costPerUnit: 1, warehouseQuantities: { [WH_MAIN]: 60 } },
    { id: 'demo-inv-cheese', nameAr: 'جبنة شيدر', nameEn: 'Cheddar Cheese', unit: 'kg', minLevel: 2, costPerUnit: 60, warehouseQuantities: { [WH_MAIN]: 5 } },
  ],
  menuItems: [
    { id: 'demo-cafe-espresso', nameAr: 'إسبريسو', nameEn: 'Espresso', basePrice: 10, cost: 2, categoryKey: 'hot', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'demo-inv-beans', quantity: 0.018 }] },
    { id: 'demo-cafe-latte', nameAr: 'لاتيه', nameEn: 'Latte', basePrice: 18, cost: 5, categoryKey: 'hot', available: true, variants: [{ id: 'v-s', nameAr: 'صغير', nameEn: 'Small', price: 0 }, { id: 'v-l', nameAr: 'كبير', nameEn: 'Large', price: 5 }], addons: [{ id: 'a-choc', nameAr: 'شوكولاتة', nameEn: 'Chocolate', price: 3 }], recipe: [{ inventoryItemId: 'demo-inv-beans', quantity: 0.016 }, { inventoryItemId: 'demo-inv-milk', quantity: 0.2 }] },
    { id: 'demo-cafe-cappuccino', nameAr: 'كابتشينو', nameEn: 'Cappuccino', basePrice: 16, cost: 4, categoryKey: 'hot', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'demo-inv-beans', quantity: 0.016 }, { inventoryItemId: 'demo-inv-milk', quantity: 0.15 }] },
    { id: 'demo-cafe-iced-latte', nameAr: 'آيس لاتيه', nameEn: 'Iced Latte', basePrice: 20, cost: 6, categoryKey: 'cold', available: true, variants: [], addons: [{ id: 'a-vanilla', nameAr: 'فانيليا', nameEn: 'Vanilla', price: 3 }], recipe: [{ inventoryItemId: 'demo-inv-beans', quantity: 0.016 }, { inventoryItemId: 'demo-inv-milk', quantity: 0.2 }] },
    { id: 'demo-cafe-mojito', nameAr: 'موهيتو ليمون', nameEn: 'Lemon Mojito', basePrice: 17, cost: 4, categoryKey: 'cold', available: true, variants: [], addons: [], recipe: [] },
    { id: 'demo-cafe-club', nameAr: 'كلوب ساندويتش', nameEn: 'Club Sandwich', basePrice: 28, cost: 11, categoryKey: 'sandwiches', available: true, variants: [], addons: [{ id: 'a-cheese-c', nameAr: 'جبنة إضافية', nameEn: 'Extra Cheese', price: 6 }], recipe: [{ inventoryItemId: 'demo-inv-bread-c', quantity: 3 }, { inventoryItemId: 'demo-inv-cheese', quantity: 0.04 }] },
    { id: 'demo-cafe-brownie', nameAr: 'براوني', nameEn: 'Brownie', basePrice: 15, cost: 5, categoryKey: 'sweets', available: true, variants: [], addons: [], recipe: [{ inventoryItemId: 'demo-inv-sugar', quantity: 0.04 }] },
  ],
  tables: [
    { id: 'demo-table-1', name: 'طاولة 1', capacity: 2, x: 50, y: 50 },
    { id: 'demo-table-2', name: 'طاولة 2', capacity: 4, x: 150, y: 50 },
    { id: 'demo-table-3', name: 'طاولة الحديقة', capacity: 4, x: 50, y: 150 },
  ],
  products: [],
};

const SUPERMARKET: DemoDataset = {
  warehouses: [{ id: WH_MAIN, name: 'المخزن الرئيسي', location: 'الدور الأول' }],
  categories: [
    { key: 'dairy', nameAr: 'الألبان', nameEn: 'Dairy', sortOrder: 1 },
    { key: 'drinks', nameAr: 'المشروبات', nameEn: 'Beverages', sortOrder: 2 },
    { key: 'pantry', nameAr: 'المواد الغذائية', nameEn: 'Pantry', sortOrder: 3 },
    { key: 'produce', nameAr: 'الخضار والفواكه', nameEn: 'Produce', sortOrder: 4, },
    { key: 'cleaning', nameAr: 'المنظفات', nameEn: 'Cleaning', sortOrder: 5 },
  ],
  customers: [
    { name: 'مطعم النيل', phone: '0500000021', address: 'الرياض - العليا', type: 'business' },
    { name: 'فندق الأهرامات', phone: '0500000022', address: 'جدة - البلد', type: 'business' },
    { name: 'سارة محمد', phone: '0500000023', type: 'individual' },
  ],
  suppliers: [
    { name: 'شركة الألبان الوطنية', companyName: 'الألبان الوطنية', phone: '0510000021', address: 'الدمام' },
    { name: 'مطاحن الشمال', companyName: 'مطاحن الشمال', phone: '0510000022', address: 'حائل' },
    { name: 'مزارع الواحة', companyName: 'خضروات الواحة', phone: '0510000023', address: 'الأحساء' },
  ],
  inventory: [],
  menuItems: [],
  tables: [],
  products: [
    { nameAr: 'حليب طازج 1 لتر', nameEn: 'Fresh Milk 1L', barcode: '6281000000011', categoryKey: 'dairy', price: 6.5, costPrice: 5, minStock: 20 },
    { nameAr: 'لبن زبادي 500 جم', nameEn: 'Yogurt 500g', barcode: '6281000000028', categoryKey: 'dairy', price: 4, costPrice: 2.8, minStock: 15 },
    { nameAr: 'جبنة شيدر 200 جم', nameEn: 'Cheddar 200g', barcode: '6281000000035', categoryKey: 'dairy', price: 9.5, costPrice: 7, minStock: 10 },
    { nameAr: 'ماء معدني 1.5 لتر', nameEn: 'Mineral Water 1.5L', barcode: '6281000000042', categoryKey: 'drinks', price: 2, costPrice: 1.2, minStock: 48 },
    { nameAr: 'عصير برتقال 1 لتر', nameEn: 'Orange Juice 1L', barcode: '6281000000059', categoryKey: 'drinks', price: 8, costPrice: 5.5, minStock: 12 },
    { nameAr: 'أرز بسمتي 5 كجم', nameEn: 'Basmati Rice 5kg', barcode: '6281000000066', categoryKey: 'pantry', price: 42, costPrice: 34, minStock: 10 },
    { nameAr: 'زيت زيتون 1 لتر', nameEn: 'Olive Oil 1L', barcode: '6281000000073', categoryKey: 'pantry', price: 38, costPrice: 30, minStock: 8 },
    { nameAr: 'سكر أبيض 1 كجم', nameEn: 'White Sugar 1kg', barcode: '6281000000080', categoryKey: 'pantry', price: 4.5, costPrice: 3.4, minStock: 20 },
    { nameAr: 'طماطم', nameEn: 'Tomatoes', barcode: '6281000000097', categoryKey: 'produce', price: 7, costPrice: 4.5, minStock: 15, isWeighted: true },
    { nameAr: 'موز', nameEn: 'Bananas', barcode: '6281000000103', categoryKey: 'produce', price: 6, costPrice: 4, minStock: 15, isWeighted: true },
    { nameAr: 'مسحوق غسيل 3 كجم', nameEn: 'Laundry Powder 3kg', barcode: '6281000000110', categoryKey: 'cleaning', price: 34, costPrice: 26, minStock: 6 },
    { nameAr: 'منظف أرضيات 1 لتر', nameEn: 'Floor Cleaner 1L', barcode: '6281000000127', categoryKey: 'cleaning', price: 14, costPrice: 9, minStock: 8 },
  ],
};

export const DEMO_DATASETS: Record<DemoVertical, DemoDataset> = {
  restaurant: RESTAURANT,
  cafe: CAFE,
  supermarket: SUPERMARKET,
};
