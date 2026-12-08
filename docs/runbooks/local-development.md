# التشغيل المحلي

## المتطلبات
- Node.js 22+ (المجرَّب: 24) · npm 10+
- Postgres 16+ محلي **أو** لا شيء: الاختبارات تعمل على PGlite (Postgres مُدمج) بدون أي سيرفر.

## أول مرة
```powershell
npm install
copy .env.example .env      # ثم عدّل القيم
```
`.env` (لا يُرفع على Git):
```
DATABASE_URL=postgres://erp_admin:<كلمة-مرور>@localhost:5432/postgres
JWT_SECRET=<32 حرفاً عشوائياً على الأقل>
ALLOWED_ORIGINS=http://localhost:3000
DB_PREFIX=pos_
```
المستخدم في `DATABASE_URL` يحتاج صلاحية `CREATEDB` (لإنشاء قواعد العملاء):
```sql
CREATE ROLE erp_admin LOGIN PASSWORD '...' CREATEDB;
```

## الأوامر
| الأمر | ماذا يفعل |
|---|---|
| `npm run platform -- bootstrap` | ينشئ ويرحّل `pos_platform_directory` + 3 Hubs ويزرع الخطط |
| `npm run platform -- create-admin --email you@x.com --name "اسمك"` | ينشئ حساب Super Admin (كلمة المرور من `PLATFORM_ADMIN_PASSWORD` فقط، لا تُكتب في الأمر) |
| `npm run server:dev` | API على `:8080` مع إعادة تشغيل عند التعديل |
| `npm run dev` | واجهة الويب على `:3000` (تمرر `/api` إلى `:8080`) |
| `npm test` | كل الاختبارات (الواجهة + السيرفر على PGlite) |
| `npm run test:server` | اختبارات السيرفر فقط |
| `$env:TEST_PG_ADMIN_URL="postgres://…/postgres"; npm run test:server` | نفس اختبارات السيرفر على Postgres حقيقي (تنشئ قواعد ببادئة عشوائية وتحذفها في النهاية) |
| `npx tsc --noEmit` | فحص الأنواع |
| `npm run server:build` | حزمة الإنتاج `dist-server/index.cjs` |

## تجربة سريعة بـ curl
```powershell
# دخول السوبر أدمن
curl -c sa.txt -H "content-type: application/json" -d '{\"email\":\"you@x.com\",\"password\":\"...\"}' http://localhost:8080/api/platform/auth/login
# إنشاء سوبرماركت
curl -b sa.txt -H "content-type: application/json" -d '{\"vertical\":\"supermarket\",\"slug\":\"my-market\",\"name\":\"سوبرماركت النور\",\"planId\":\"pro\",\"owner\":{\"username\":\"owner\",\"displayName\":\"أحمد\",\"password\":\"...\"}}' http://localhost:8080/api/platform/tenants
```
