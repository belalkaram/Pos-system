# خطة الإطلاق (Roadmap) — مراحل مجدولة

القاعدة: لا تنتقل لمرحلة قبل نجاح **"بوابة الخروج"** الخاصة بها. بعد كل مرحلة: `npx tsc --noEmit` + `npm run build` + `npm test` + تحديث هذا الملف وـ `CHANGELOG.md`.

الحالة: ⬜ لم تبدأ · 🟦 جارية · ✅ مكتملة

## المرحلة 0 — الأساس والجودة ⬜ (2-3 أيام)
- إضافة Vitest + ESLint + Prettier + سكربت `npm test`، وGitHub Actions (tsc + build + test).
- إصلاح الـ 34 خطأ TypeScript (توحيد الحقول: `Employee.nameAr/baseSalary`, `InventoryItem.nameAr/sellingPrice`, `Order.createdAt`…).
- حذف `GEMINI_API_KEY` من vite، حذف `database/database.ts` الميت، حذف `console.log` الحساسة.
- **بوابة الخروج:** `tsc` = 0 أخطاء، CI أخضر.

## المرحلة 1 — الأمان ✅ (منفّذة في فرع claude/phase1-security-582ff0، بانتظار الدمج)
1. Electron: `contextIsolation:true`, `nodeIntegration:false`, `sandbox:true`، preload يكشف API محدد عبر `contextBridge` (لا `ipcRenderer` كامل)، إغلاق DevTools في الإنتاج، CSP، منع `window.open`/التنقل الخارجي.
2. المصادقة في الـ main process: hash كلمات المرور (scrypt/argon2)، إجبار تغيير كلمة مرور الأدمن في أول تشغيل، حذف `123456`، قفل بعد محاولات فاشلة، جلسة في الذاكرة (لا `isAuthenticated` في localStorage).
3. صلاحيات حقيقية: فرض الدور في الـ IPC handlers (وليس الواجهة فقط)، تغليف كل الـ routes القديمة بـ `ProtectedRoute`، حماية `/super-admin` أو إخفاؤه من نسخة العميل.
4. تهريب HTML (escape) في الطباعة، استبدال `xlsx`، تحديث `react-router`.
- **بوابة الخروج:** اختبارات تثبت أن كاشير لا يصل لـ `/settings` ولا يستدعي IPC إداري؛ تعديل localStorage لا يمنح دخولاً؛ `npm audit --omit=dev` بدون high.

**ما تم التحقق منه فعلياً (2026-12-04):**
- `npx tsc --noEmit` = 0 أخطاء · `npm test` = 34 اختبار ناجح · `npm run build` ناجح · `npm audit --omit=dev` = 0 ثغرات.
- اختبارات وحدة: scrypt، القفل، سياسة IPC (كاشير مرفوض من backup/إدارة المستخدمين)، `canAccessPath` (كاشير لا يصل لـ /settings,/employees,/super-admin…)، ترحيل كلمات المرور القديمة، `escapeHtml`، جولة exceljs.
- تشغيل حقيقي لـ Electron 31 (CDP على نسخة الإنتاج المبنية): `require/process` غير معرّفة في الصفحة، الجسر موجود، `db-read`/`backup-restore` بدون جلسة ← UNAUTHENTICATED، قناة غير مسموحة ← مرفوضة، إعداد بكلمة 123456 ← WEAK_PASSWORD، دخول admin/123456 ← SETUP_REQUIRED، قفل الحساب بعد 5 محاولات دخول فاشلة في الاختبار الحي، `auth.json` يحوي hash فقط.
- **غير متحقق منه:** (1) سيناريو "موظف كاشير بعد الدخول يُرفض من IPC الإداري" على Electron حي — `better-sqlite3` لم يُحمَّل داخل ملف Electron المتاح (عدم توافق ABI) فلا توجد سجلات موظفين في الاختبار الحي؛ مغطّى بالاختبارات الوحدوية فقط. (2) CSP لم تُختبر مع Tailwind CDN في Electron بصرياً؛ تسمح بـ `unsafe-inline` للسكربت بسبب إعداد Tailwind المضمّن — تُشدَّد عند بناء Tailwind محلياً. (3) `npm run build:exe` ومسار `resourcesPath` للـ preload في النسخة المُثبَّتة. (4) تصدير/استيراد Excel عبر الواجهة (اختُبر الـ util فقط). (5) القفل في الذاكرة فيُصفَّر عند إعادة تشغيل التطبيق.
- متبقٍ مقصود: `UserManagement` (settings/users) ما زالت قائمة localStorage ولا تنشئ حسابات دخول فعلية (لا تخزّن كلمة مرور)؛ تُربط بنموذج المستخدمين عند إعادة تصميمه في مرحلة لاحقة. `console.log` الحساسة في `context/DataContext.tsx` (سطر 212 و275) خارج ملكية هذه المرحلة.

## المرحلة 2 — طبقة البيانات (SQLite حقيقي) 🔴 ✅ منفّذة (مع الاستثناءات أدناه) (1-1.5 أسبوع)
- نظام migrations مرقّم (`PRAGMA user_version`) وإعادة كتابة `schema.sql` بحيث يطابق الأنواع في `types.ts`.
- استبدال "delete all/insert all" بعمليات CRUD لكل كيان عبر IPC (إدراج/تعديل/حذف فردي داخل transaction).
- نقل بيانات الموديولات الـ 45 ذات `localStorage` إلى جداول SQLite.
- نقل البيانات القديمة من localStorage/`pos_cache` تلقائياً مرة واحدة.
- نسخ احتياطي تلقائي فعلي (SQLite `backup()` + تدوير) + استعادة كاملة مع تحقق.
- **بوابة الخروج:** اختبار: إضافة/تعديل/حذف كل كيان ← إعادة تشغيل ← البيانات سليمة؛ اختبار فشل transaction لا يُفسد شيئاً.
- **الحالة (2026-12-04) — فرع `claude/phase2-data-dfcf6c`:**
  - ✅ migrations بـ `PRAGMA user_version` (`database/migrations.js`)؛ الـ schema الجديد v1 مطابق لـ `types.ts` ويشمل tables/stock_movements/attendance/loans/purchases/notifications/shifts/counters/kv_store/meta. `schema.sql` حُذف (المصدر الوحيد هو migrations.js).
  - ✅ بدل delete-all/insert-all: diff-sync داخل transaction لكل جدول بالـ id (upsert + حذف الغائب، **بما فيه المصفوفة الفارغة**) بدل CRUD فردي عبر IPC — القرار في `docs/DECISIONS.md` D-01.
  - ✅ بيانات الموديولات القديمة (~45 مفتاح localStorage) تُحفظ في `kv_store` داخل SQLite (hydrate قبل React + write-through) وتدخل النسخ الاحتياطي — **لكنها ما زالت JSON blobs وليست جداول مفصّلة** (D-02). تحويلها لجداول حقيقية يتم مع المرحلتين 3/4.
  - ✅ ترحيل لمرة واحدة: localStorage/`pos_cache` ← SQLite (الكيانات الأساسية عند أول حفظ، والـ kv عند أول تشغيل).
  - ✅ نسخ احتياطي تلقائي فعلي (`VACUUM INTO` لملف .db متسق، تدوير 10، عند التشغيل/كل 6 ساعات/عند الإغلاق، بحد أدنى 30 دقيقة بين نسختين) + تصدير/استعادة JSON لكل الجداول مع تحقق (format/schemaVersion/جداول/أعمدة) ونسخة أمان قبل الاستعادة وrollback ذري.
  - **ما تم اختباره فعلاً:** 88 اختبار وحدة (`npm test`) تعمل على **SQLite حقيقي** (`better-sqlite3` تحت Node 24، ملفات مؤقتة) تشمل: round-trip لكل الكيانات الـ 16 + الإعدادات، migrations (ترتيب/rollback/إصدار أحدث/ترقية DB قديمة)، diff-sync (حذف حتى الفارغ، ترتيب، atomic)، kv، النسخ/الاستعادة (JSON + .db + legacy + ملفات تالفة)، ومعالجات IPC الحقيقية عبر ipcMain/dialog وهميين.
  - **ما لم يُختبر:** تشغيل Electron فعلياً (نافذة/preload/dialog حقيقي) وبناء `better-sqlite3` بـ ABI الخاص بـ Electron (يحتاج `electron-rebuild`/`electron-builder install-app-deps` — لم أشغّله)؛ سلوك `DataContext`/`index.tsx` في المتصفح الفعلي (تم التحقق من tsc/build فقط، لا اختبارات React). الاختبار الكامل "إضافة/تعديل/حذف ← إعادة تشغيل" على مستوى التطبيق يحتاج تشغيل يدوي.
  - ⚠️ كلمات مرور الموظفين/الأدمن تُخزَّن كما يسلّمها `AuthContext` في عمودين `password_hash`/`admin_password_hash` — التجزئة مسؤولية جلسة الأمان (المرحلة 1)؛ هذه الجلسة لم تغيّر منطق المصادقة.

## المرحلة 3 — تكامل المنطق التجاري 🔴 ⬜ (1.5-2 أسبوع)
- طبقة خدمات (`services/`) نقية وقابلة للاختبار: بيع، شراء، مرتجعات، تحويل مخزون، خزينة.
- **بيع ⇒ خصم مخزون** (حسب الوصفة recipe) + `stock_movements` + منع البيع بالسالب (قابل للضبط).
- مرتجع بيع/شراء يعكس المخزون والخزينة والذمم.
- ذمم العملاء/الموردين من القيود (وليس حقول منفصلة).
- ترقيم فواتير متسلسل وغير قابل للتعديل، حذف = إلغاء بإشعار (لا حذف فعلي).
- **بوابة الخروج:** اختبارات وحدة لكل سيناريو (بيع، بيع آجل، مرتجع، شراء، تحويل) تتحقق من المخزون والخزينة والرصيد.

## المرحلة 4 — المحاسبة المتكاملة ⬜ (1.5-2 أسبوع)
- دليل حسابات افتراضي سعودي، قيود يومية **تلقائية** من كل عملية (مبيعات، ضريبة، مشتريات، مصروفات، رواتب، إهلاك).
- ميزان المراجعة/الأستاذ/قائمة الدخل/الميزانية تُحسب من القيود فقط، مع إقفال فترات.
- قيد مزدوج مفروض (مدين = دائن) على مستوى الخدمة والقاعدة.
- **بوابة الخروج:** ميزان المراجعة متوازن دائماً بعد مجموعة سيناريوهات عشوائية (property test).

## المرحلة 5 — السعودية وZATCA ⬜ (1-2 أسبوع)
- افتراضيات: SAR، ضريبة 15%، إزالة قيم مصر. دعم الرقم الضريبي (15 رقم) والسجل التجاري والعنوان الوطني.
- فاتورة ضريبية/مبسطة، إشعار دائن/مدين، QR صحيح (التحقق بقارئ رسمي).
- المرحلة الثانية (Fatoora): توليد UBL XML، توقيع، hash chain، ICV/PIH، onboarding وCSID، إرسال reporting/clearance.
- **بوابة الخروج:** اجتياز بيئة sandbox الخاصة بهيئة الزكاة (ZATCA).

## المرحلة 6 — الإنتاج والتوزيع ⬜ (3-5 أيام)
- `electron-builder`: `asarUnpack` لـ `better-sqlite3`، `electron-rebuild`، أيقونة، توقيع الكود، تحديث تلقائي، تقليل `files`.
- Code-splitting (`React.lazy`)، Tailwind كـ build محلي (يعمل offline).
- تسجيل أخطاء (logs مدوّرة)، دليل مستخدم، دليل نشر، اختبار تثبيت على جهاز نظيف.
- **بوابة الخروج:** تثبيت على Windows نظيف، تشغيل offline، سيناريو يوم كامل (فتح وردية ← بيع ← إقفال ← تقرير ← نسخة احتياطية ← استعادة).

## ما بعد الإطلاق (اختياري)
Backend/Cloud ومتعدد الفروع، تطبيق موبايل للمبيعات المتنقلة، لوحة Super Admin حقيقية (حالياً mock)، تكامل مدفوعات (مدى/Apple Pay).
