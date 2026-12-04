# تقرير جاهزية الإنتاج — Smart Accountant POS

تاريخ الفحص: 2026-12-04 — فحص ثابت للكود + تشغيل `tsc` و`vite build` و`npm audit`.

## الخلاصة
**المشروع غير جاهز للإنتاج.** الواجهة مكتملة شكلاً (≈90 صفحة، كلها مربوطة بالقائمة والـ routes وتُبنى بنجاح)، لكن الأساس (حفظ البيانات، الأمان، الربط المحاسبي) به عيوب جوهرية. يصلح كـ prototype / عرض تجريبي فقط.

## ما يعمل فعلاً
- `vite build` ينجح (2502 module، bundle واحد 1.9MB).
- كل مسارات القائمة الجانبية في `Layout.tsx` لها route مطابق في `App.tsx` (لا روابط ميتة).
- تدفق الـ POS الأساسي (سلة، طاولات، مطبخ، ورديات، طباعة) موجود.
- ZATCA QR (TLV Base64) موجود للمرحلة الأولى فقط.

## المشاكل المؤثرة فعلاً (مرتبة بالأولوية)

### 🔴 حرجة — تمنع الإنتاج
| # | المشكلة | الدليل | الأثر |
|---|---|---|---|
| 1 | **حفظ SQLite يفشل غالباً**: أعمدة `INSERT` في `saveBulk` لا تطابق `schema.sql` (مثلاً `inventory_items` يُدخل `quantity, min_quantity, cost_price…` والجدول فيه `min_level, cost_per_unit`؛ `shifts` يُدخل `start_cash…` والجدول فيه `start_balance…`؛ `customers.total_spent/notes` غير موجودة) | `database/db-service.js:94-260` vs `schema.sql` | المعاملة كلها تتراجع ⇒ لا شيء يُحفظ في القاعدة، والتطبيق يرجع بصمت لـ localStorage. فقدان بيانات عند مسح المتصفح/الكاش |
| 2 | **استراتيجية الحفظ "احذف الكل ثم أدخل الكل"** كل ثانيتين، وتُنفَّذ فقط لو المصفوفة غير فارغة | `db-service.js` | حذف آخر عميل/صنف لا يُحذف من القاعدة؛ وأي خطأ وسط الحفظ = فقدان؛ لا تعمل مع أكثر من جهاز |
| 3 | **جداول بلا حفظ أصلاً**: `tables`, `stock_movements`, `attendance`, `loans`, `purchases`, `notifications` تُحمَّل لكن لا تُحفظ | `saveBulk` | مشتريات وحضور وسلف تضيع عند إعادة التشغيل |
| 4 | **كلمات المرور نصية + افتراضية**: `admin / 123456` في `constants.ts`، وتُخزَّن وتُقارَن كنص، والموظفون كذلك (`password_encrypted` يخزن النص الخام) | `AuthContext.tsx:92-109`, `constants.ts:44-45` | أي شخص يقرأ DB/localStorage يرى كل الباسوردات |
| 5 | **الجلسة في localStorage**: `isAuthenticated=true` و`userRole=admin` يمكن كتابتها يدوياً من DevTools ⇒ دخول كأدمن بدون كلمة مرور. وفوق ذلك `openDevTools()` مفعّل دائماً في الإنتاج | `AuthContext.tsx:18-33`, `electron-main.js:~105` | تجاوز كامل للمصادقة |
| 6 | **Electron غير آمن**: `nodeIntegration:true` + `contextIsolation:false` + preload يكشف `ipcRenderer` كاملاً | `electron-main.js:~72`, `preload.js` | أي XSS = تنفيذ أوامر على الجهاز |
| 7 | **لوحة Super Admin بلا أي مصادقة**: `/super-admin/*` خارج `ProtectedRoute` ولا تستخدم `useAuth` | `App.tsx:366`, `AdminLayout.tsx` | وصول مفتوح (وهي mock أصلاً) |
| 8 | **المسارات القديمة بلا حماية أدوار**: `/settings`, `/employees`, `/treasury`, `/reports`… خارج أي `allowedRoles`، و`Settings.tsx` فيها تغيير بيانات الأدمن | `App.tsx:348-360` | كاشير يفتح `/#/settings` ويغيّر كلمة مرور الأدمن |
| 9 | **المحاسبة منفصلة عن العمليات**: دليل الحسابات والقيود في `localStorage` (`chart_of_accounts`, `journal_entries`)، وميزان المراجعة يقرأ أرصدة مُدخلة يدوياً. لا قيود تلقائية من المبيعات/المشتريات/الخزينة | `TrialBalance.tsx:14`, `DataContext.addOrder` | القوائم المالية لا تعكس الواقع ⇒ لا تصلح كنظام ERP |
| 10 | **البيع لا يخصم المخزون**: `addOrder` و`POS.tsx` لا يمسّان `inventory` ولا يولّدان `stockMovements` | `DataContext.tsx:435`, `POS.tsx:158` | أرصدة المخزون وتكلفة البضاعة خاطئة |

### 🟠 مهمة
- **إعدادات مصرية بدل سعودية**: ضريبة 14%، خدمة 12%، عملة EGP/ج.م (الافتراضي في `constants.ts` و`schema.sql`). الضريبة السعودية 15% و SAR.
- **ZATCA ناقصة**: QR المرحلة الأولى فقط؛ لا توقيع/XML/ربط Fatoora (المرحلة الثانية إلزامية للمنشآت المشمولة). لا ترقيم فواتير متسلسل غير قابل للتلاعب، ولا إشعارات دائن/مدين حقيقية.
- **34 خطأ TypeScript**: صفحات تستخدم حقولاً غير موجودة (`Employee.name/salary`, `InventoryItem.name/price`, `Order.date/orderNumber/customerName`, `DataContext.transactions`…). تعني أن شاشات (الرواتب، السلف، BOM، تسعير العملاء، حسابات العملاء، أرباح الأصناف) تعرض `undefined`/NaN فعلياً. البناء ينجح فقط لأن Vite لا يفحص الأنواع.
- **موديولات بيانات `localStorage` فقط (≈45 ملف)**: محاسبة، تصنيع، مبيعات متنقلة، مرتجعات، قوائم أسعار، بنوك، شيكات، تقسيط، فريق مبيعات. غير مرتبطة بالمخزون/الخزينة، ولا تدخل في النسخ الاحتياطي (`backup.ts` يحفظ 18 مفتاحاً فقط).
- **النسخ الاحتياطي**: `autoBackup()` في `electron-main.js` لا يكتب شيئاً (سجل فقط)؛ `restoreData` يستعيد 4 جداول فقط من 19.
- **`window.open + document.write`** لطباعة HTML مبني من نصوص المستخدم بدون escaping ⇒ ثغرة XSS (`printService.ts`, `PrintBarcode.tsx`).
- **ثغرات الحزم**: `npm audit` = 4 high: `xlsx` (Prototype Pollution + ReDoS، لا يوجد إصلاح على npm — استبدله بـ `exceljs` أو حزمة SheetJS الرسمية من CDN)، `react-router` (تحديث).
- **التشفير** (`utils/encryption.ts`): مفتاح AES يُخزَّن في localStorage بجانب البيانات، وفي المتصفح fallback = base64 (ليس تشفيراً).
- **لا اختبارات، لا CI، لا ESLint/Prettier**. 5 commits فقط.
- **`package.json`**: `@types/react` v18 مع React 19؛ `files: ["**/*"]` يحزم كل شيء (بما فيها الكود المصدري) داخل المثبّت؛ لا أيقونة `icon.png` موجودة؛ `better-sqlite3` يحتاج `electron-rebuild`/`asarUnpack` وإلا يفشل في النسخة المثبّتة.
- **`vite.config.ts`** يحقن `GEMINI_API_KEY` في الـ bundle (غير مستخدم؛ احذفه لتجنب تسريب مفتاح).

### 🟡 تحسينات
- bundle واحد 1.9MB بدون code-splitting (استخدم `React.lazy` لكل موديول).
- `FinancialReports.tsx` مستورد لكن غير مربوط بـ route.
- ملفات متكررة: `Customers.tsx` vs `BasicData/CustomersSetup.tsx`، `Suppliers.tsx` vs `SupplierAccounts.tsx` vs `SupplierManagement/*`، `database/database.ts` (كود ميت).
- `console.log` كثيرة (تطبع بيانات الموظفين وكلمات المرور في الـ console).
- Tailwind غير مثبّت كحزمة (يُحمَّل غالباً من CDN في `index.html` ⇒ لا يعمل offline) — تحقق وانقله لـ build.
- seed data تُحمَّل تلقائياً أول تشغيل (طلبات/مشتريات وهمية) — يجب أن تكون خياراً للديمو فقط.

## هل الصفحات مربوطة ببعضها؟
- **التنقل: نعم** — القائمة ⇄ الـ routes متطابقة.
- **البيانات: لا** — ثلاث "جزر" منفصلة: (1) النواة (POS/مخزون/مشتريات/خزينة/موظفين) على DataContext؛ (2) ≈45 صفحة على `localStorage` بمفاتيح خاصة؛ (3) Super Admin بيانات وهمية. لا يوجد تدفق مثل: فاتورة بيع → خصم مخزون → قيد يومية → ميزان مراجعة.

## الحكم
| الاستخدام | الجاهزية |
|---|---|
| عرض تجريبي/Demo | ✅ |
| محل صغير بجهاز واحد (بعد المرحلتين 0-2 في الـ Roadmap) | ⚠️ ممكن |
| نظام ERP متكامل متوافق مع ZATCA | ❌ يحتاج المراحل 0-6 (تقدير 8–12 أسبوع عمل) |
