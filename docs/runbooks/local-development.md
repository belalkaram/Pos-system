# التشغيل المحلي

## المتطلبات
- Node.js 22+ (المجرَّب: 24) · npm 10+
- Postgres 16+ محلي **أو** لا شيء: الاختبارات تعمل على PGlite (Postgres مُدمج) بدون أي سيرفر.

## أسرع طريقة: أمر واحد
```powershell
npm install
npm run dev:local
```
يشغّل كل شيء: Postgres خاص في `.data/pg` (منفذ 55433، localhost فقط) لو PostgreSQL مثبّت وإلا Postgres مُدمج، ثم الترحيل، حساب السوبر أدمن، 3 متاجر تجريبية (`demo-market`, `demo-restaurant`, `demo-cafe`)، الـ API على `:8080` والواجهة على `:3000`. كلمات المرور مولّدة مرة واحدة في `.data/dev.env` (لا تُرفع على Git). النسخ الاحتياطي مفعّل في `.data/backups`.
- السوبر أدمن: `http://localhost:3000/#/platform` — البريد `admin@platform.local`.
- المتاجر: رمز المتجر + `owner` (يُطلب تغيير كلمة المرور أول مرة).
- ⚠️ `npm run dev` وحده يشغّل الواجهة فقط؛ بدون الـ API تظهر `ECONNREFUSED` في الطرفية ورسالة «خادم النظام (API) غير مشغّل».

## أول مرة (يدوياً)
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
