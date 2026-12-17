// الإعدادات - استيراد البيانات
import { usePermissions } from '../../security/usePermissions';
import React, { useRef, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useData } from '../../context/DataContext';
import { Upload, CheckCircle, AlertCircle, Download, FileSpreadsheet } from 'lucide-react';
import { readSheetRows, type Cell } from '../../utils/spreadsheet';
import { Select } from '../../components/ui/fields';
import { isVehicleWarehouse } from '../../services/mobileSales';

type ImportTarget = 'menuItems' | 'inventory' | 'customers' | 'suppliers';

interface ImportSummary {
    imported: number;
    skipped: number;
    failed: number;
    errors: string[];
}

const TARGETS: { id: ImportTarget; nameAr: string; nameEn: string; templateAr: string; templateEn: string }[] = [
    { id: 'menuItems', nameAr: 'الأصناف (القائمة)', nameEn: 'Menu Items', templateAr: 'الاسم عربي,الاسم إنجليزي,السعر,التكلفة,الفئة,الباركود', templateEn: 'Name AR,Name EN,Price,Cost,Category,Barcode' },
    { id: 'inventory', nameAr: 'المخزون', nameEn: 'Inventory', templateAr: 'الاسم عربي,الاسم إنجليزي,الوحدة,التكلفة,الحد الأدنى,الكمية', templateEn: 'Name AR,Name EN,Unit,Cost,Min Level,Quantity' },
    { id: 'customers', nameAr: 'العملاء', nameEn: 'Customers', templateAr: 'الاسم,الهاتف,العنوان,الرصيد الافتتاحي,الحد الائتماني', templateEn: 'Name,Phone,Address,Opening Balance,Credit Limit' },
    { id: 'suppliers', nameAr: 'الموردون', nameEn: 'Suppliers', templateAr: 'الاسم,الشركة,الهاتف,العنوان,الرصيد الافتتاحي', templateEn: 'Name,Company,Phone,Address,Opening Balance' },
];

const str = (v: Cell): string => String(v ?? '').trim();
const num = (v: Cell): number => {
    const s = str(v).replace(/,/g, '');
    if (!s) return NaN;
    return Number(s);
};

const normHeader = (h: string): string => h.trim().toLowerCase().replace(/[\s_-]+/g, '');

const findCol = (headers: string[], aliases: { nameAr: string[]; en: string[] }, fallbackIndex: number): number => {
    const all = [...aliases.nameAr, ...aliases.en];
    for (let i = 0; i < headers.length; i++) {
        const h = normHeader(headers[i]);
        if (all.some((a) => h === normHeader(a) || h.includes(normHeader(a)))) return i;
    }
    return fallbackIndex;
};

const ImportData: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { language } = useLanguage();
    const ar = language === 'ar';
    const { categories, warehouses, settings, addMenuItem, addInventoryItem, addCustomer, addSupplier } = useData();
    const fileRef = useRef<HTMLInputElement>(null);

    const [target, setTarget] = useState<ImportTarget>('menuItems');
    const [dragging, setDragging] = useState(false);
    const [importing, setImporting] = useState(false);
    const [summary, setSummary] = useState<ImportSummary | null>(null);
    const [fileError, setFileError] = useState<string | null>(null);

    const defaultWarehouseId =
        settings.salesWarehouseId ||
        warehouses.find((w) => !isVehicleWarehouse(w.id))?.id ||
        warehouses[0]?.id ||
        'WH-MAIN';

    const processFile = async (file: File) => {
        setImporting(true);
        setSummary(null);
        setFileError(null);
        try {
            const buffer = await file.arrayBuffer();
            const rawRows = await readSheetRows(buffer, file.name);
            const rows = rawRows.filter((r) => r.some((cell) => str(cell) !== ''));

            if (rows.length < 2) {
                setFileError(ar ? 'الملف فارغ أو لا يحتوي على صفوف بيانات بعد الترويسة' : 'File is empty or has no data rows after header');
                return;
            }

            const headers = rows[0].map((c) => str(c));
            const dataRows = rows.slice(1);
            let imported = 0;
            let skipped = 0;
            let failed = 0;
            const errors: string[] = [];
            const baseId = Date.now();

            dataRows.forEach((row, idx) => {
                const rowNum = idx + 2;
                if (row.every((c) => str(c) === '')) {
                    skipped++;
                    return;
                }

                try {
                    if (target === 'menuItems') {
                        const nameAr = str(row[findCol(headers, { nameAr: ['الاسمعربي', 'الاسم'], en: ['namear', 'name'] }, 0)]);
                        const nameEn = str(row[findCol(headers, { nameAr: ['الاسمإنجليزي'], en: ['nameen'] }, 1)]) || nameAr;
                        const priceVal = num(row[findCol(headers, { nameAr: ['السعر'], en: ['baseprice', 'price'] }, 2)]);
                        const costVal = num(row[findCol(headers, { nameAr: ['التكلفة'], en: ['cost'] }, 3)]);
                        const catVal = str(row[findCol(headers, { nameAr: ['الفئة', 'القسم'], en: ['category'] }, 4)]);
                        const barcode = str(row[findCol(headers, { nameAr: ['الباركود'], en: ['barcode'] }, 5)]);

                        if (!nameAr || !Number.isFinite(priceVal) || priceVal < 0) {
                            skipped++;
                            errors.push(ar ? `سطر ${rowNum}: اسم الصنف والسعر الصحيح مطلوبان` : `Row ${rowNum}: valid name and price required`);
                            return;
                        }

                        const matchedCat = categories.find(
                            (c) => c.id === catVal || c.nameAr === catVal || c.nameEn.toLowerCase() === catVal.toLowerCase()
                        );
                        addMenuItem({
                            id: `${baseId}-${idx}`,
                            nameAr,
                            nameEn,
                            basePrice: priceVal,
                            cost: Number.isFinite(costVal) && costVal >= 0 ? costVal : 0,
                            categoryId: matchedCat?.id || categories[0]?.id || '1',
                            image: '',
                            available: true,
                            variants: [],
                            addons: [],
                            ...(barcode ? { barcode } : {}),
                        });
                        imported++;
                    } else if (target === 'inventory') {
                        const nameAr = str(row[findCol(headers, { nameAr: ['الاسمعربي', 'الاسم'], en: ['namear', 'name'] }, 0)]);
                        const nameEn = str(row[findCol(headers, { nameAr: ['الاسمإنجليزي'], en: ['nameen'] }, 1)]) || nameAr;
                        const unit = str(row[findCol(headers, { nameAr: ['الوحدة'], en: ['unit'] }, 2)]) || (ar ? 'قطعة' : 'pcs');
                        const costVal = num(row[findCol(headers, { nameAr: ['التكلفة'], en: ['costperunit', 'cost'] }, 3)]);
                        const minVal = num(row[findCol(headers, { nameAr: ['الحدالأدنى'], en: ['minlevel', 'min'] }, 4)]);
                        const qtyVal = num(row[findCol(headers, { nameAr: ['الكمية'], en: ['quantity', 'qty'] }, 5)]);

                        if (!nameAr) {
                            skipped++;
                            errors.push(ar ? `سطر ${rowNum}: اسم صنف المخزون مطلوب` : `Row ${rowNum}: inventory item name required`);
                            return;
                        }
                        if ((Number.isFinite(costVal) && costVal < 0) || (Number.isFinite(qtyVal) && qtyVal < 0)) {
                            skipped++;
                            errors.push(ar ? `سطر ${rowNum}: التكلفة والكمية يجب ألا تكونا سالبتين` : `Row ${rowNum}: cost and qty must be non-negative`);
                            return;
                        }

                        const res = addInventoryItem({
                            id: `${baseId}-${idx}`,
                            nameAr,
                            nameEn,
                            unit,
                            costPerUnit: Number.isFinite(costVal) ? costVal : 0,
                            minLevel: Number.isFinite(minVal) && minVal >= 0 ? minVal : 0,
                            warehouseQuantities: {
                                [defaultWarehouseId]: Number.isFinite(qtyVal) ? qtyVal : 0,
                            },
                        });
                        if (res.ok) imported++;
                        else {
                            failed++;
                            errors.push(ar ? `سطر ${rowNum}: ${res.message || 'تعذر الإضافة'}` : `Row ${rowNum}: ${res.message || 'Failed'}`);
                        }
                    } else if (target === 'customers') {
                        const name = str(row[findCol(headers, { nameAr: ['الاسم'], en: ['name'] }, 0)]);
                        const phone = str(row[findCol(headers, { nameAr: ['الهاتف'], en: ['phone'] }, 1)]);
                        const address = str(row[findCol(headers, { nameAr: ['العنوان'], en: ['address'] }, 2)]);
                        const balVal = num(row[findCol(headers, { nameAr: ['الرصيد'], en: ['balance'] }, 3)]);
                        const limitVal = num(row[findCol(headers, { nameAr: ['الحدالائتماني'], en: ['creditlimit'] }, 4)]);

                        if (!name) {
                            skipped++;
                            errors.push(ar ? `سطر ${rowNum}: اسم العميل مطلوب` : `Row ${rowNum}: customer name required`);
                            return;
                        }
                        const res = addCustomer({
                            id: `${baseId}-${idx}`,
                            name,
                            phone,
                            address,
                            balance: Number.isFinite(balVal) ? balVal : 0,
                            ...(Number.isFinite(limitVal) && limitVal >= 0 ? { creditLimit: limitVal } : {}),
                        });
                        if (res.ok) imported++;
                        else {
                            failed++;
                            errors.push(ar ? `سطر ${rowNum}: ${res.message || 'تعذر الإضافة'}` : `Row ${rowNum}: ${res.message || 'Failed'}`);
                        }
                    } else if (target === 'suppliers') {
                        const name = str(row[findCol(headers, { nameAr: ['الاسم'], en: ['name'] }, 0)]);
                        const companyName = str(row[findCol(headers, { nameAr: ['الشركة'], en: ['company'] }, 1)]);
                        const phone = str(row[findCol(headers, { nameAr: ['الهاتف'], en: ['phone'] }, 2)]);
                        const address = str(row[findCol(headers, { nameAr: ['العنوان'], en: ['address'] }, 3)]);
                        const balVal = num(row[findCol(headers, { nameAr: ['الرصيد'], en: ['balance'] }, 4)]);

                        if (!name) {
                            skipped++;
                            errors.push(ar ? `سطر ${rowNum}: اسم المورد مطلوب` : `Row ${rowNum}: supplier name required`);
                            return;
                        }
                        const res = addSupplier({
                            id: `${baseId}-${idx}`,
                            name,
                            companyName,
                            phone,
                            address,
                            balance: Number.isFinite(balVal) ? balVal : 0,
                        });
                        if (res.ok) imported++;
                        else {
                            failed++;
                            errors.push(ar ? `سطر ${rowNum}: ${res.message || 'تعذر الإضافة'}` : `Row ${rowNum}: ${res.message || 'Failed'}`);
                        }
                    }
                } catch (err) {
                    failed++;
                    errors.push(ar ? `سطر ${rowNum}: خطأ في معالجة الصف` : `Row ${rowNum}: row processing error`);
                }
            });

            setSummary({ imported, skipped, failed, errors: errors.slice(0, 10) });
        } catch (err: any) {
            setFileError(err?.message || (ar ? 'تعذر قراءة الملف' : 'Failed to parse file'));
        } finally {
            setImporting(false);
        }
    };

    const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) await processFile(file);
    };

    const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) await processFile(file);
    };

    const downloadTemplate = (tId: ImportTarget) => {
        const spec = TARGETS.find((x) => x.id === tId);
        if (!spec) return;
        const blob = new Blob(['\uFEFF' + (ar ? spec.templateAr : spec.templateEn) + '\n'], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${tId}_template.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-xl sm:text-xl font-black text-textPrimary">{ar ? 'استيراد البيانات' : 'Import Data'}</h2>
                    <p className="text-secondary text-xs mt-1 font-bold">{ar ? 'استيراد فعلي من ملفات Excel (.xlsx) أو CSV مع التحقق من البيانات' : 'Import from Excel (.xlsx) or CSV files with row validation'}</p>
                </div>
                <div className="w-64">
                    <Select
                        value={target}
                        onChange={(e) => { setTarget(e.target.value as ImportTarget); setSummary(null); setFileError(null); }}
                        className="w-full px-3 py-2 bg-surface border border-cardAccent rounded-2xl text-textPrimary font-bold"
                    >
                        {TARGETS.map((t) => (
                            <option key={t.id} value={t.id}>{ar ? t.nameAr : t.nameEn}</option>
                        ))}
                    </Select>
                </div>
            </div>

            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                {TARGETS.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        onClick={() => downloadTemplate(t.id)}
                        className={`bg-surface p-4 rounded-2xl border transition-all flex items-center gap-3 ${target === t.id ? 'border-primary/60 bg-primary/5' : 'border-cardAccent hover:border-primary/40'}`}
                    >
                        <Download size={20} className="text-primary shrink-0" />
                        <span className="font-bold text-textPrimary text-sm">{ar ? `قالب ${t.nameAr}` : `${t.nameEn} Template`}</span>
                    </button>
                ))}
            </div>

            {allowed('data_import', 'create') && <div
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                className={`bg-surface p-6 sm:p-10 rounded-3xl border-2 border-dashed transition-all cursor-pointer text-center ${dragging ? 'border-primary bg-primary/5' : 'border-cardAccent hover:border-primary/40'}`}
            >
                <input ref={fileRef} type="file" accept=".csv,.xlsx" onChange={handleFileSelect} className="hidden" />
                {dragging ? <FileSpreadsheet size={48} className="mx-auto text-primary mb-4" /> : <Upload size={48} className="mx-auto text-secondary/50 mb-4" />}
                <p className="text-textPrimary font-bold text-lg mb-2">{ar ? 'اضغط لاختيار ملف أو اسحبه وأفلته هنا' : 'Click to select or drag & drop file here'}</p>
                <p className="text-secondary text-sm">{ar ? 'الملفات المدعومة: .xlsx, .csv (الهدف المختار: ' + (TARGETS.find(x => x.id === target)?.nameAr ?? '') + ')' : 'Supported: .xlsx, .csv (' + (TARGETS.find(x => x.id === target)?.nameEn ?? '') + ')'}</p>
            </div>}

            {importing && (
                <div className="bg-primary/10 p-4 rounded-2xl flex items-center gap-4">
                    <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                    <span className="text-primary font-bold">{ar ? 'جاري قراءة الملف واستيراد البيانات...' : 'Parsing and importing rows...'}</span>
                </div>
            )}

            {fileError && (
                <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center gap-3 text-red-500 font-bold">
                    <AlertCircle size={22} className="shrink-0" />
                    <span>{fileError}</span>
                </div>
            )}

            {summary && (
                <div className="bg-surface p-4 rounded-3xl border border-cardAccent space-y-3">
                    <div className="flex flex-wrap items-center gap-4">
                        <div className="flex items-center gap-2 text-accentGreen font-black">
                            <CheckCircle size={20} />
                            <span>{ar ? `تم استيراد: ${summary.imported}` : `Imported: ${summary.imported}`}</span>
                        </div>
                        <span className="text-amber-500 font-black text-sm">{ar ? `تم تخطي: ${summary.skipped}` : `Skipped: ${summary.skipped}`}</span>
                        <span className="text-red-500 font-black text-sm">{ar ? `فشل: ${summary.failed}` : `Failed: ${summary.failed}`}</span>
                    </div>
                    {summary.errors.length > 0 && (
                        <ul className="text-xs font-bold text-secondary space-y-1 bg-background p-3 rounded-2xl border border-cardAccent">
                            {summary.errors.map((err, i) => <li key={i}>• {err}</li>)}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
};

export default ImportData;
