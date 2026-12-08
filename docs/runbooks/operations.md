# دليل العمليات (Runbook)

## Migrations
- **إضافة تغيير على schema العميل**: أضف عنصراً جديداً في `TENANT_MIGRATIONS` (`server/db/migrations/index.ts`) برقم تالٍ. **لا تعدّل migration طُبّقت** — الـ checksum سيرفض التشغيل.
- **التطبيق على الكل**: `npm run platform -- migrate-all` ⇒ جدول بكل قاعدة وما طُبّق عليها، وقائمة `FAILED` إن فشلت قاعدة (exit code 2). فشل عميل لا يوقف الباقي؛ أصلح وأعد التشغيل.
- السيرفر نفسه عند الإقلاع يرحّل الدليل والـ Hubs فقط (سريع). قواعد العملاء تُرحَّل بالأمر أعلاه ضمن خطوة النشر.

## عميل جديد
`POST /api/platform/tenants` (من لوحة السوبر أدمن). إن رجع `PROVISIONING_FAILED`: السبب في `tenant_databases.last_error` بالـ Hub ⇒ أصلح ⇒ `POST /api/platform/tenants/:id/retry-provisioning`.

## إيقاف / تفعيل / إلغاء
`POST /api/platform/tenants/:id/status {status, reason}` — يسري فوراً على الجلسات المفتوحة ويغلق pool القاعدة.

## فتح/قفل موديولات لعميل
`PUT /api/platform/tenants/:id/modules {"modules": {"accounting": true, "tables": false, "loyalty": null}}`
`true` فتح حتى لو خارج الخطة · `false` قفل · `null` رجوع لافتراضي الخطة والفئة. الموديولات الأساسية (`pos`, `invoices`, `inventory`, `basic-data`, `settings`, `dashboard`) لا تُقفل.

## النسخ الاحتياطي
- يومياً لكل قاعدة: `pg_dump -Fc -d <db> -f <db>-<date>.dump` (القائمة: `npm run platform -- list-databases`).
- الاحتفاظ: 7 يومية + 4 أسبوعية + 12 شهرية، مشفّرة، خارج السيرفر.
- اختبار استعادة شهري على سيرفر منفصل (نسخة لم تُستعد = ليست نسخة).
- استعادة عميل واحد لا تمس أي عميل آخر (قاعدة منفصلة).

## فصل فئة كمنتج مستقل (مثال: الكافيهات)
1. سيرفر جديد + `pg_dump/pg_restore` لـ `pos_hub_cafe` وكل `pos_t_cf_*`.
2. على السيرفر الجديد: `pos_platform_directory` جديد يحوي صف `hubs(cafe)` + صفوف `tenant_directory` الخاصة بالكافيهات فقط + حسابات سوبر أدمن.
3. في المنصة الأصلية: `UPDATE hubs SET status='detached' WHERE vertical='cafe'` وحذف صفوف `tenant_directory` للكافيهات.
لا توجد بيانات مختلطة يجب فصلها لأن كل فئة كانت معزولة من البداية.

## نقل عميل كبير لسيرفر مستقل
`pg_dump` لقاعدته ⇒ `pg_restore` على السيرفر الجديد ⇒ أضف `DATABASE_URL_<KEY>` ⇒ `UPDATE tenant_databases SET server_key='<key>'` ⇒ `POST …/status` (أو إعادة تشغيل) لإغلاق الـ pool القديم.
