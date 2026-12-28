// المخزون - طباعة الباركود
import { usePermissions } from '../../security/usePermissions';
import { NumberInput } from '../../components/ui/fields';
import React, { useState, useMemo } from 'react';
import { escapeHtml } from '../../security/escapeHtml';
import { useData } from '../../context/DataContext';
import { useLanguage } from '../../context/LanguageContext';
import { presentDocument } from '../../utils/documentViewer';
import { labelCode } from '../../services/pos/barcode';
import { Printer, Search, CheckSquare, Square, AlertTriangle } from 'lucide-react';

// Code 128 bar/space width patterns, index = symbol value (0..106). Last entry is the STOP symbol.
const CODE128_PATTERNS: string[] = (
    '212222,222122,222221,121223,121322,131222,122213,122312,132212,221213,' +
    '221312,231212,112232,122132,122231,113222,123122,123221,223211,221132,' +
    '221231,213212,223112,312131,311222,321122,321221,312212,322112,322211,' +
    '212123,212321,232121,111323,131123,131321,112313,132113,132311,211313,' +
    '231113,231311,112133,112331,132131,113123,113321,133121,313121,211331,' +
    '231131,213113,213311,213131,311123,311321,331121,312113,312311,332111,' +
    '314111,221411,431111,111224,111422,121124,121421,141122,141221,112214,' +
    '112412,122114,122411,142112,142211,241211,221114,413111,241112,134111,' +
    '111242,121142,121241,114212,124112,124211,411212,421112,421211,212141,' +
    '214121,412121,111143,111341,131141,114113,114311,411113,411311,113141,' +
    '114131,311141,411131,211412,211214,211232,2331112'
).split(',');

const START_B = 104;
const STOP = 106;
const QUIET_MODULES = 10;
const MODULE_PX = 1.5;

export const hasNonAscii = (value: string): boolean => /[^\x20-\x7E]/.test(value || '');

/** Code-128 subset B: printable ASCII 32..126 only. Other characters are replaced with '?'. */
export function computeCode128B(rawCode: string): { rects: { x: number; width: number }[]; modules: number } {
    const text = String(rawCode || '0').split('').map(ch => {
        const c = ch.charCodeAt(0);
        return c >= 32 && c <= 126 ? ch : '?';
    });
    const values = [START_B, ...text.map(ch => ch.charCodeAt(0) - 32)];
    let sum = START_B;
    for (let i = 1; i < values.length; i++) sum += values[i] * i;
    values.push(sum % 103, STOP);

    const rects: { x: number; width: number }[] = [];
    let x = QUIET_MODULES;
    for (const v of values) {
        const pattern = CODE128_PATTERNS[v];
        for (let i = 0; i < pattern.length; i++) {
            const w = Number(pattern[i]);
            if (i % 2 === 0) rects.push({ x, width: w });
            x += w;
        }
    }
    return { rects, modules: x + QUIET_MODULES };
}

function buildBarcodeSvgHtml(code: string, height = 40): string {
    const { rects, modules } = computeCode128B(code);
    const bars = rects.map(r => `<rect x="${r.x}" y="0" width="${r.width}" height="${height}" fill="#000"/>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${modules} ${height}" width="${modules * MODULE_PX}" height="${height}" shape-rendering="crispEdges"><rect width="${modules}" height="${height}" fill="#fff"/>${bars}</svg>`;
}

const BarcodeSvg: React.FC<{ code: string; height?: number }> = ({ code, height = 34 }) => {
    const { rects, modules } = useMemo(() => computeCode128B(code), [code]);
    return (
        <div className="bg-white rounded-lg p-1 flex justify-center overflow-hidden">
            <svg viewBox={`0 0 ${modules} ${height}`} width={modules * MODULE_PX} height={height} shapeRendering="crispEdges" style={{ maxWidth: '100%' }}>
                {rects.map((r, idx) => (
                    <rect key={idx} x={r.x} y={0} width={r.width} height={height} fill="#000" />
                ))}
            </svg>
        </div>
    );
};

type Source = 'sell' | 'inventory';

const PrintBarcode: React.FC = () => {
    const { can: allowed } = usePermissions();
    const { menuItems, inventory, settings } = useData();
    const { language } = useLanguage();
    const isAr = language === 'ar';
    const currency = isAr ? settings.currencyAr : settings.currencyEn;

    const [searchQuery, setSearchQuery] = useState('');
    const [selected, setSelected] = useState<string[]>([]);
    const [copies, setCopies] = useState(1);
    const [source, setSource] = useState<Source>('sell');

    const printableItems = useMemo(() => {
        // Labels carry the code the POS scanner resolves and the selling price - also for the inventory tab,
        // where printing the stock record would give an unreadable id and put the cost price on the shelf.
        const sellable = new Map(menuItems.map(item => [item.id, item]));
        if (source === 'inventory') {
            return (inventory || []).map(item => {
                const sold = sellable.get(item.id);
                return {
                    id: item.id,
                    name: (isAr ? item.nameAr : item.nameEn) || '',
                    price: sold?.basePrice,
                    code: labelCode(sold ?? { id: item.id })
                };
            });
        }
        return menuItems.map(item => ({
            id: item.id,
            name: (isAr ? item.nameAr : item.nameEn) || '',
            price: item.basePrice,
            code: labelCode(item)
        }));
    }, [menuItems, inventory, isAr, source]);

    const q = searchQuery.toLowerCase();
    const filtered = printableItems.filter(i => i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q));
    const nonAsciiSelected = printableItems.filter(i => selected.includes(i.id) && hasNonAscii(i.code));

    const changeSource = (s: Source) => {
        setSource(s);
        setSelected([]);
    };

    const toggleSelect = (id: string) => {
        setSelected(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
    };

    const selectAll = () => {
        if (selected.length === filtered.length) setSelected([]);
        else setSelected(filtered.map(i => i.id));
    };

    const handlePrint = () => {
        const printItems = printableItems.filter(i => selected.includes(i.id));
        if (printItems.length === 0) return;
        const copyCount = Math.max(1, copies);
        let html = '<style>body{font-family:Arial;margin:10px;}.label{display:inline-block;padding:8px;border:1px solid #ccc;margin:5px;text-align:center;vertical-align:top;background:#fff;}.label svg{display:block;margin:0 auto;}.code{font-family:monospace;font-size:11px;margin-top:2px;}.name{font-size:12px;margin:4px 0;max-width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}</style>';
        printItems.forEach(item => {
            const svg = buildBarcodeSvgHtml(item.code);
            for (let i = 0; i < copyCount; i++) {
                html += `<div class="label">${svg}<div class="code">${escapeHtml(item.code)}</div><div class="name">${escapeHtml(item.name)}</div>${item.price === undefined ? '' : `<div><strong>${escapeHtml(item.price)} ${escapeHtml(currency)}</strong></div>`}</div>`;
            }
        });
        presentDocument(html, isAr ? 'طباعة الباركود' : 'Print Barcode', 'a4');
    };

    const tabCls = (active: boolean) => `px-4 py-2 rounded-xl text-sm font-black transition-all ${active ? 'bg-primary text-background' : 'bg-surface border border-cardAccent text-secondary'}`;

    return (
        <div className="space-y-4 pb-6 font-cairo">
            <div className="flex justify-between items-center flex-wrap gap-4">
                <div>
                    <h2 className="text-xl sm:text-2xl font-black text-textPrimary">{isAr ? 'طباعة الباركود' : 'Print Barcode'}</h2>
                    <p className="text-secondary text-sm font-bold mt-1">{isAr ? 'إنشاء وطباعة ملصقات الباركود للأصناف والمنتجات' : 'Generate and print barcode labels for products'}</p>
                </div>
                <div className="flex flex-wrap gap-3 items-center">
                    <div className="flex gap-2">
                        <button onClick={() => changeSource('sell')} className={tabCls(source === 'sell')}>{isAr ? 'أصناف البيع' : 'Sell items'}</button>
                        <button onClick={() => changeSource('inventory')} className={tabCls(source === 'inventory')}>{isAr ? 'أصناف المخزون' : 'Inventory items'}</button>
                    </div>
                    <div className="relative"><Search className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={18} /><input type="text" placeholder={isAr ? 'بحث...' : 'Search...'} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="bg-surface border border-cardAccent rounded-2xl py-3 px-12 text-sm font-bold text-textPrimary w-48" /></div>
                    <NumberInput placeholder={language === 'ar' ? "عدد النسخ" : "Number of copies"} type="number" min={1} value={copies} onChange={e => setCopies(Math.max(1, Number(e.target.value) || 1))} className="w-20 p-3 bg-surface border border-cardAccent rounded-2xl text-textPrimary font-bold text-center" />
                    <span className="text-secondary text-sm">{isAr ? 'نسخة' : 'copies'}</span>
                    {allowed('barcodes', 'print') && <button onClick={handlePrint} disabled={selected.length === 0} className="flex items-center gap-2 bg-primary text-background px-6 py-3 rounded-2xl glow-primary font-black text-sm disabled:opacity-50"><Printer size={20} />{isAr ? 'طباعة' : 'Print'} ({selected.length})</button>}
                </div>
            </div>

            {nonAsciiSelected.length > 0 && (
                <div className="flex items-start gap-2 bg-warning/10 border border-warning/30 text-warning rounded-2xl p-3 text-sm font-bold">
                    <AlertTriangle size={18} className="shrink-0 mt-0.5" />
                    <span>{isAr
                        ? `${nonAsciiSelected.length} صنف يحتوي رمزه على أحرف غير ASCII (لن تُقرأ بشكل صحيح وسيتم استبدالها بـ "?"): ${nonAsciiSelected.map(i => i.name).slice(0, 5).join('، ')}`
                        : `${nonAsciiSelected.length} selected item code(s) contain non-ASCII characters; Code-128B will substitute "?": ${nonAsciiSelected.map(i => i.name).slice(0, 5).join(', ')}`}</span>
                </div>
            )}

            <div className="bg-surface p-4 rounded-2xl border border-cardAccent flex justify-between items-center">
                <button onClick={selectAll} className="flex items-center gap-2 text-primary font-bold">{selected.length === filtered.length && filtered.length > 0 ? <CheckSquare size={20} /> : <Square size={20} />}{isAr ? 'تحديد الكل' : 'Select All'}</button>
                <span className="text-secondary">{isAr ? `تم تحديد ${selected.length} صنف` : `${selected.length} items selected`}</span>
            </div>

            {filtered.length === 0 ? (
                <div className="bg-surface p-10 rounded-2xl border border-cardAccent text-center text-secondary font-bold">{isAr ? 'لا توجد أصناف' : 'No items found'}</div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4">
                    {filtered.map(item => (
                        <div key={item.id} onClick={() => toggleSelect(item.id)} className={`bg-surface p-4 rounded-2xl border cursor-pointer transition-all ${selected.includes(item.id) ? 'border-primary bg-primary/5' : 'border-cardAccent hover:border-primary/40'}`}>
                            <div className="flex justify-between items-start mb-2">{selected.includes(item.id) ? <CheckSquare size={18} className="text-primary" /> : <Square size={18} className="text-secondary/50" />}</div>
                            <BarcodeSvg code={item.code} height={32} />
                            <p className="font-black text-textPrimary text-sm truncate mt-2">{item.name}</p>
                            <p className="text-secondary text-xs font-mono truncate">{item.code}</p>
                            {item.price !== undefined && <p className="text-primary font-bold mt-1">{item.price} {currency}</p>}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default PrintBarcode;
