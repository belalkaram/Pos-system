# Changelog

## المرحلة 1 — الأمان (فرع claude/phase1-security-582ff0)
**Electron**
- `contextIsolation:true`, `nodeIntegration:false`, `sandbox:true`; الـ preload يكشف `window.ipcRenderer.invoke` فقط عبر `contextBridge` مع whitelist للقنوات (`db-*`, `backup-*`, `auth-*`, `get-app-path`, `open-data-folder`).
- DevTools للتطوير فقط (غير مُعبّأ)، حجب `will-navigate`/`window.open` (مسموح فقط نافذة الطباعة الفارغة)، رفض كل permission requests، CSP في `index.html`.
- إصلاح مسار الـ preload عند التشغيل غير المُعبّأ (`app.isPackaged`).

**المصادقة والصلاحيات (main process)**
- `security/`: `password.js` (scrypt بملح عشوائي)، `lockout.js` (5 محاولات ← قفل 5 دقائق)، `auth-service.js`، `roles.js` (سياسة القنوات)، `ipc-guard.js`، `sanitize.js`.
- IPC جديدة: `auth-status/setup/login/logout/session/change-password/set-user-password/rename-user/set-admin-credentials`. الجلسة في ذاكرة الـ main فقط.
- حُذف `admin/123456` الافتراضي: أول تشغيل يفرض إنشاء حساب مدير بكلمة مرور قوية (≥8، غير شائعة). كلمات مرور الموظفين النصية القديمة تُحوَّل لـ hash عند أول محاولة دخول (ضعيفة مثل 123456 ← إجبار تغيير).
- `ipc-guard` يغلّف **كل** `ipcMain.handle` (حتى المسجّلة من وحدات أخرى): يتحقق من الجلسة والدور والمُرسل، ويمسح `password`/`adminPassword` من `db-read` و`db-write`.
- `backup-*` و`open-data-folder` و`auth-set-*` للمدير فقط داخل الـ main.
- الواجهة: `AuthContext` يعتمد على الجلسة من الـ main (لا `localStorage`)، `Login` يدعم الإعداد الأول وتغيير كلمة المرور الإجباري ورسائل القفل، وضع تجريبي للمتصفح موسوم "غير آمن" لا يعمل أبداً على `file://`.
- `App.tsx`: كل المسارات القديمة و`/super-admin` داخل `ProtectedRoute` بمجموعات أدوار مشتركة (`security/routeGuard.ts`)، إصلاح حلقة إعادة توجيه الشيف، و`DataProvider` يُركَّب بعد تسجيل الدخول فقط.
- `Employees`/`Settings`: كلمات المرور تُرسل للـ main لتُهَشّ ولا تُخزَّن في سجل الموظف/الإعدادات.
- `utils/encryption.ts`: حُذف الاعتماد على `window.require` والمفتاح الثابت وSHA-256 غير المملّح.

**تهريب HTML**: `security/escapeHtml.ts` يُطبَّق على كل النصوص في `utils/printService.ts` و`PrintBarcode.tsx`.

**الاعتماديات**: استبدال `xlsx` بـ `exceljs` (`utils/spreadsheet.ts`، تحميل كسول)، `react-router-dom` ← 7.18.7، override لـ `uuid` ← ^11.1.1؛ `npm audit --omit=dev` = 0 ثغرات. حُذف `GEMINI_API_KEY` من `vite.config.ts`.

## 2026-12-04 — المرحلة 2: طبقة البيانات
- **إصلاح خطأ حرج:** `saveBulk` القديم كان يفشل دائماً (أعمدة INSERT لا تطابق الـ schema فيتراجع الـ transaction كله) فلم يُحفظ أي شيء في SQLite؛ وكان يتجاهل المصفوفات الفارغة (فلا يمكن حذف آخر سجل) ولا يحفظ tables/stock_movements/attendance/loans/purchases/notifications.
- `database/migrations.js`: نظام migrations بـ `PRAGMA user_version` (كل خطوة داخل transaction)؛ v1 يطابق `types.ts`، يحوّل جداول النسخة القديمة إلى `legacy_*` إن كانت تحوي بيانات، وافتراضيات السعودية (SAR / 15%). حُذف `schema.sql`.
- `database/mappers.js` + `database/store.js`: تحويل camelCase⇄snake_case لكل كيان، diff-sync بالـ id داخل transaction (مع حذف المصفوفة الفارغة، حفظ ترتيب القوائم `sort_order`)، جدول `counters` للترقيم المتسلسل، `kv_store`، تصدير/استيراد snapshot.
- `database/backup.js` + `database/ipc.js`: نسخ تلقائي حقيقي (`VACUUM INTO` + تدوير)، تصدير/استعادة كل الجداول مع تحقق ونسخة أمان وrollback؛ `electron-main.js` تغيّر بسطرين فقط (استدعاء `registerDataIpc` الذي يستبدل المعالجات القديمة؛ الكود القديم المكرر ما زال موجوداً ويُنظَّف لاحقاً).
- `context/DataContext.tsx` (قسم الحفظ/التحميل فقط): لا كتابة قبل نجاح القراءة الأولى، حفظ مؤجَّل + flush عند الإغلاق، ترحيل DB فارغة من localStorage/`pos_cache`، `restoreData` يستعيد كل المجموعات (كانت 4).
- `utils/kvBridge.ts` + `index.tsx`: كل موديولات localStorage (غير الأساسية) تُحمَّل من SQLite قبل رسم React وتُكتب فيه عند كل `setItem/removeItem`؛ ترحيل لمرة واحدة؛ مفاتيح الجلسة/الواجهة/مفتاح التشفير مستثناة.
- `utils/backup.ts` + `pages/Settings/Backup.tsx`: واجهة نسخ/استعادة حقيقية (كانت تنسخ 4 مفاتيح خام وتعتمد كتابة نص غير مشفّر).
- اختبارات: 88 اختبار على SQLite حقيقي (`tests/dataLayer.test.ts`, `tests/ipcAndBridge.test.ts`). `tsc`: 34 خطأ (نفس خط الأساس، لا أخطاء جديدة). `npm run build` ينجح.

## 2026-12-04
- إجراء فحص شامل للمشروع وإضافة `CLAUDE.md` و`docs/PRODUCTION_READINESS.md` و`docs/ROADMAP.md`.
- لم يتم تعديل أي كود تشغيلي بعد (المرحلة 0 لم تبدأ).

## 2026-12-04 — المراحل 3 و4 و5 (فرع claude/phase345-business-2300ec)
### المرحلة 3 — المنطق التجاري (`services/`)
- `services/money.ts`: حساب بالهللة (أعداد صحيحة)؛ `totals.ts`: مجاميع الفاتورة (خصم، خدمة، VAT شاملة/غير شاملة) — `useCartCalculation` صار غلافاً رفيعاً عليها. **تغيير سلوك:** رسوم الخدمة صارت خاضعة للضريبة وتُحسب على القيمة قبل الضريبة، والعميل يدفع سعر المنيو بالضبط عند غياب الخدمة.
- `inventory.ts`/`business.ts`: بيع ⇒ خصم المخزون حسب الوصفة من مخزن واحد (المفضّل ثم أول مخزن يكفي) + `stock_movements`؛ منع البيع بالسالب (إعداد `settings.allowNegativeStock`، الافتراضي ممنوع)؛ بيع آجل يرفع رصيد العميل ولا يدخل الخزينة؛ شراء نقدي/آجل؛ مرتجعات جزئية/كاملة للبيع والشراء تعكس المخزون والخزينة والذمم؛ تحويل مخزون يسجّل حركتين؛ ترقيم متسلسل بلا فجوات لكل نوع (`INV-000001`…).
- حذف الفاتورة = **إلغاء بسبب** (لا حذف فعلي): يعكس كل الآثار ويظهر في «الفواتير الملغاة» (`deleted_invoices` مع السبب والمستخدم). مبيعات: زر إلغاء؛ مشتريات: «إلغاء الفاتورة» بسبب.
- `DataContext`: `addOrder/updateOrderStatus/addPurchase/deletePurchase/transferStock` تفوّض للخدمات وتعيد `{ok,message}`؛ إضافة `returnSale/returnPurchase`؛ الخطأ يظهر للمستخدم (POS يعرض toast). حضور: تاريخ محلي بدل UTC ومنع تسجيل دخول مكرر. إغلاق الوردية: المتوقع = الافتتاح + المبيعات النقدية − المرتجعات النقدية (بطاقة/آجل لا تدخل الدرج).
- صفحات مرتجعات المبيعات/المشتريات صارت حقيقية (كانت تسجل في localStorage فقط دون أي أثر).
- إصلاح: سعر الصنف مع «حجم/نوع» كان يُستبدل بسعر المتغير (فيظهر 0) — صار `basePrice + سعر المتغير` (`store/cartStore.ts`).
### المرحلة 4 — المحاسبة
- دليل حسابات سعودي افتراضي (`accounting/chart.ts`) يتوافق مع شكل `ChartOfAccounts`؛ الدليل القديم/التجريبي يُؤرشف (`chart_of_accounts_legacy`).
- قيود تلقائية متوازنة: مبيعات (نقد/بطاقة/آجل + VAT + خدمة + تكلفة المبيعات)، مشتريات، مرتجعات، إلغاءات (عكس)، مصروفات/إيرادات الخزينة، سداد ذمم العملاء/الموردين، رواتب، إهلاك. القيد المزدوج مفروض في `journal.buildLines` (بالهللة) ويُرفض أي قيد غير متوازن أو بحساب غير صالح/غير قابل للترحيل أو بفترة مقفلة، مع منع التكرار.
- ميزان المراجعة والأستاذ وقائمة الدخل والميزانية تُحسب **من القيود المرحّلة فقط**؛ إقفال فترة (قيد إقفال + قفل التاريخ) من شاشة القيود.
- دفتر مساعد للعملاء/الموردين من القيود (`partyBalance`) مع `reconcileParties`.
### المرحلة 5 — السعودية وZATCA
- افتراضيات: SAR / `ر.س` / VAT 15% / خدمة 0 / رقم ضريبي تجريبي صالح؛ إزالة قيم مصر من `constants.ts`.
- `utils/zatca.ts` أُعيد بناؤه على `services/zatca/tlv.ts` (أطوال UTF-8 بالبايت، طابع ISO UTC، مبالغ بخانتين، وسوم 6–9 اختيارية، رفض >255 بايت). التحقق من الرقم الضريبي (15 رقم يبدأ وينتهي بـ 3) والسجل التجاري.
- قوالب: فاتورة مبسطة/ضريبية/إشعار دائن/مدين؛ سلسلة ICV/PIH؛ مولّد UBL 2.1 نقي. **التفاصيل وما لا يمكن إثباته بدون Sandbox في `docs/ZATCA_STATUS.md`.**

## 2026-12-04 — دمج المراحل + المرحلة 6 + إصلاحات من الاختبار اليدوي
- دُمجت المراحل 1-5؛ حُذفت معالجات db/backup القديمة من `electron-main.js`.
- الإنتاج يبدأ **بدون بيانات تجريبية** (`VITE_DEMO_DATA=true` لتفعيلها)؛ `/super-admin` (mock) مخفي خارج الوضع التجريبي؛ الرقم الضريبي الافتراضي فارغ.
- إصلاح: فقدان بيانات عند الطباعة (حفظ فوري `flushNow` قبل `window.print` + حفظ فوري عند تغيّر الطلبات/المشتريات/الخزينة/حركات المخزون).
- إصلاح: رصيد المخزون السالب في الميزانية — الرصيد الافتتاحي يُرحَّل الآن (مدين مخزون / دائن رأس المال) + 4 اختبارات.
- إصلاح: كشف حساب العميل/المورد يعرض رقم الفاتورة الحقيقي.
- المرحلة 6: Tailwind/PostCSS محلي، خط Cairo مدمج، lazy routes + manualChunks، CSP إنتاج، إصلاح preload في asar، asarUnpack، صوت المطبخ محلي، إزالة Google Fonts من نوافذ الطباعة.
