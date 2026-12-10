# دليل العمليات (Runbook)

## Migrations
- **إضافة تغيير على schema العميل**: أضف عنصراً جديداً في `TENANT_MIGRATIONS` (`server/db/migrations/index.ts`) برقم تالٍ. **لا تعدّل migration طُبّقت** — الـ checksum سيرفض التشغيل.
- **التطبيق على الكل**: `npm run platform -- migrate-all` ⇒ جدول بكل قاعدة وما طُبّق عليها، وقائمة `FAILED` إن فشلت قاعدة (exit code 2). فشل عميل لا يوقف الباقي؛ أصلح وأعد التشغيل.
- السيرفر نفسه عند الإقلاع يرحّل الدليل والـ Hubs **ثم كل قواعد المتاجر** (D-12) ويكتب في السجل `store databases migrated` (عدد المتاجر، ما تحدّث، و`failed`). متجر فاشل لا يوقف الـ API؛ أصلح ثم أعد التشغيل أو شغّل الأمر أعلاه.

## التحقق بخطوتين لمشرفي المنصة
- كل مشرف يفعّله من «التحقق بخطوتين» في لوحة المنصة (رمز QR لتطبيق مصادقة + 10 رموز استرداد تُعرض مرة واحدة). **فعّله لكل مشرف في الإنتاج.**
- فقد هاتفه ورموز الاسترداد: مشرف آخر يضغط «إلغاء التحقق بخطوتين» عنده في «مشرفو المنصة» (يُسجَّل وينهي جلساته). لو كان المشرف الوحيد: أنشئ مشرفاً ثانياً بـ `npm run platform -- create-admin` من السيرفر ثم ألغِه منه.
- **تغيير `JWT_SECRET`** يُنهي كل الجلسات ويُبطل أسرار التحقق بخطوتين المخزّنة (D-13): أعد تفعيله بعد التغيير.

## عميل جديد
`POST /api/platform/tenants` (من لوحة السوبر أدمن). إن رجع `PROVISIONING_FAILED`: السبب في `tenant_databases.last_error` بالـ Hub ⇒ أصلح ⇒ `POST /api/platform/tenants/:id/retry-provisioning`.

## إيقاف / تفعيل / إلغاء
`POST /api/platform/tenants/:id/status {status, reason}` — يسري فوراً على الجلسات المفتوحة ويغلق pool القاعدة.

## فتح/قفل موديولات لعميل
`PUT /api/platform/tenants/:id/modules {"modules": {"accounting": true, "tables": false, "loyalty": null}}`
`true` فتح حتى لو خارج الخطة · `false` قفل · `null` رجوع لافتراضي الخطة والفئة. الموديولات الأساسية (`pos`, `invoices`, `inventory`, `basic-data`, `settings`, `dashboard`) لا تُقفل.

## النسخ الاحتياطي
النسخ مدمج في الخادم (`server/ops/backup.ts`) ويغطي **كل** قاعدة: دليل المنصة + قواعد الفئات الثلاث + قاعدة كل متجر.

| المتغير | الافتراضي | المعنى |
|---|---|---|
| `BACKUP_DIR` | (معطّل) | مجلد النسخ؛ ضبطه يفعّل الجدولة التلقائية وزر «نسخة الآن» في لوحة المنصة |
| `BACKUP_INTERVAL_HOURS` | 24 | كل كم ساعة (1-168)؛ أول تشغيل بعد 5 دقائق من بدء الخادم |
| `BACKUP_KEEP_DAYS` | 14 | تُحذف مجلدات النسخ الأقدم (1-3650) |
| `PG_DUMP` | `pg_dump` من PATH | مسار pg_dump (نفس الإصدار الرئيسي للسيرفر أو أحدث) |

- **الشكل**: `<BACKUP_DIR>/<YYYY-MM-DD_HHmmss>[-manual|-tenant]/<db>.dump` + `manifest.json` (حجم + sha256 لكل ملف). صيغة `pg_dump --format=custom --no-owner --no-privileges`.
- **كلمة مرور القاعدة** تُمرَّر لـ pg_dump عبر `PGPASSWORD` وليس سطر الأوامر.
- **يدوياً**: `npm run platform -- backup --dir /var/backups/erp --keep-days 14` (كل القواعد) أو `--tenant <uuid>` (متجر واحد). رمز الخروج 2 لو فشلت أي قاعدة.
- **تحقق**: `npm run platform -- verify-backup --path <مجلد النسخة>` يعيد حساب sha256 لكل ملف.
- **لوحة المنصة**: صفحة المتجر ← «النسخ الاحتياطي» تعرض نسخه و«نسخة الآن» (يُسجَّل في سجل المنصة `tenant.backup`).
- **السجلات**: سطر JSON `backup finished` (عدد الملفات، الحجم، الفاشل) أو `backup crashed` بمستوى error — اربطه بالتنبيهات.
- **خارج السيرفر**: النسخ على نفس القرص لا تحمي من فقدان السيرفر. انقل المجلد يومياً مشفّراً (مثال: `restic`/`rclone` إلى تخزين S3-compatible) واحتفظ 7 يومية + 4 أسبوعية + 12 شهرية هناك.
- **Neon**: لديه استعادة لحظية (PITR) خاصة به؛ نسخ الخادم تبقى مفيدة كنسخة مستقلة عن المزوّد.
- مع قاعدة `pglite:` المحلية (تطوير فقط) تُكتب النسخ كـ `.tar.gz` لمجلد البيانات.

### الاستعادة (متجر واحد، لا تمس أي متجر آخر)
1. أوقف المتجر من لوحة المنصة (إيقاف) حتى لا يكتب أحد أثناء الاستعادة.
2. استعد في قاعدة جديدة أولاً للتأكد:
   `createdb pos_restore_check && pg_restore --no-owner --no-privileges --exit-on-error -d pos_restore_check <run>/pos_t_sm_xxxx.dump`
3. بعد الفحص: `DROP DATABASE pos_t_sm_xxxx WITH (FORCE)` ثم `ALTER DATABASE pos_restore_check RENAME TO pos_t_sm_xxxx`.
4. أعد تشغيل الخادم (أو انتظر إغلاق الاتصالات المخزّنة) ثم فعّل المتجر.
- اختبار استعادة شهري على سيرفر منفصل (نسخة لم تُستعد = ليست نسخة). الاختبار الآلي `server/ops/backup.test.ts` يستعيد نسخة متجر على Postgres حقيقي ويتحقق من بياناته.

## فصل فئة كمنتج مستقل (مثال: الكافيهات)
1. سيرفر جديد + `pg_dump/pg_restore` لـ `pos_hub_cafe` وكل `pos_t_cf_*`.
2. على السيرفر الجديد: `pos_platform_directory` جديد يحوي صف `hubs(cafe)` + صفوف `tenant_directory` الخاصة بالكافيهات فقط + حسابات سوبر أدمن.
3. في المنصة الأصلية: `UPDATE hubs SET status='detached' WHERE vertical='cafe'` وحذف صفوف `tenant_directory` للكافيهات.
لا توجد بيانات مختلطة يجب فصلها لأن كل فئة كانت معزولة من البداية.

## نقل عميل كبير لسيرفر مستقل
`pg_dump` لقاعدته ⇒ `pg_restore` على السيرفر الجديد ⇒ أضف `DATABASE_URL_<KEY>` ⇒ `UPDATE tenant_databases SET server_key='<key>'` ⇒ `POST …/status` (أو إعادة تشغيل) لإغلاق الـ pool القديم.
