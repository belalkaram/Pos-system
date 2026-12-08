# النشر — Neon مؤقتاً ثم VPS

القرار: [ADR-0006](../adr/0006-hosting-neon-then-vps.md). الكود لا يعرف المزوّد؛ كل الفرق في متغيرات البيئة.

## المتغيرات
| المتغير | إلزامي | الوصف |
|---|---|---|
| `DATABASE_URL` | ✅ | سيرفر Postgres الرئيسي (`main`). مستخدم بصلاحية `CREATEDB`. **اتصال مباشر لا pooled** |
| `DATABASE_URL_<KEY>` | — | سيرفرات إضافية (مثال `DATABASE_URL_EU1`)؛ تُشير إليها `hubs.server_key` / `tenant_databases.server_key` |
| `DB_MAINTENANCE_DB` | — | قاعدة تنفيذ `CREATE DATABASE` (افتراضي `postgres`؛ في Neon غالباً `neondb`) |
| `DB_PREFIX` | — | بادئة كل القواعد (افتراضي `pos_`) |
| `JWT_SECRET` | ✅ | ≥ 32 حرفاً عشوائياً. تغييره يُخرج كل المستخدمين |
| `ALLOWED_ORIGINS` | ✅ إنتاج | نطاقات الواجهة مفصولة بفواصل |
| `NODE_ENV` | ✅ إنتاج | `production` (يفعّل cookies `Secure`) |
| `PORT` | — | افتراضي 8080 |
| `STATIC_DIR` | — | مسار `dist/` المبني: السيرفر يقدّم الموقع بنفسه من نفس الأصل مع CSP صارم (بدونه = API فقط وnginx يقدّم الملفات) |

## المرحلة المؤقتة: Neon
1. مشروع Neon ⇒ branch `main` ⇒ role بصلاحية إنشاء قواعد (role المالك في Neon يملكها).
2. `DATABASE_URL` = الرابط **المباشر** (بدون `-pooler`) و`?sslmode=require`، و`DB_MAINTENANCE_DB=neondb`.
3. `npm run platform -- bootstrap` ثم `create-admin`.
4. حدود يجب مراقبتها: عدد القواعد لكل branch، حجم التخزين، الاتصالات المتزامنة. عند الاقتراب: انقل Hub (مع عملائه) لمشروع آخر عبر `DATABASE_URL_<KEY>`.

## الإنتاج: VPS
```mermaid
flowchart LR
    U[المستخدمون] -->|HTTPS 443| NG[nginx<br/>TLS + gzip + static]
    NG -->|/| WEB[dist/ — الواجهة]
    NG -->|/api| API[API ×N<br/>systemd / pm2]
    API --> PG[(Postgres 16<br/>localhost فقط)]
    PG --> BK[(نسخ احتياطي خارجي)]
```
1. Ubuntu LTS، مستخدم غير root، جدار ناري: 22/80/443 فقط، Postgres يستمع على `localhost`.
2. Postgres 16+، role `erp_admin` بـ `CREATEDB` (ليس superuser).
3. `npm ci && npm run build && npm run server:build` ⇒ انسخ `dist/` و`dist-server/`.
4. خدمة systemd لـ `node dist-server/index.cjs` مع `EnvironmentFile=/etc/smart-erp.env` (صلاحيات 600).
5. nginx: TLS (Let's Encrypt)، `proxy_pass` لـ `/api`، ملفات الواجهة الثابتة، رؤوس أمان، `client_max_body_size 10m` (مزامنة الجسر حتى 8MB).
6. النسخ الاحتياطي: انظر [operations.md](operations.md#النسخ-الاحتياطي).

## النقل من Neon إلى VPS
لكل قاعدة (الدليل، 3 Hubs، كل العملاء): `pg_dump -Fc` من Neon ⇒ `pg_restore` على VPS بنفس الاسم ⇒ تغيير `DATABASE_URL` ⇒ `npm run platform -- migrate-all` للتحقق. الأسماء ثابتة فلا تحتاج تعديل أي جدول.
