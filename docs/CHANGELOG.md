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
