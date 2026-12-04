# Changelog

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
