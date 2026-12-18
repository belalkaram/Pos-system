# النشر المؤقت: Vercel (الواجهة + الـ API) + Neon

الواجهة ملفات ثابتة، والـ API (Express) يعمل كدالة Vercel واحدة: `api/index.js` يحمّل `dist-server/vercel.cjs` الذي يبنيه `npm run api:build` (مصدره `server/vercelEntry.ts`) ضمن `buildCommand` في `vercel.json`. التجميع في ملف واحد ضروري لأن مكتبات ESM فقط مثل `jose` لا يقبل تشغيل Vercel `require()` عليها. `vercel.json` يوجّه كل `/api/*` إليها، فيبقى المتصفح على أصل واحد وcookies `SameSite=Strict` تعمل بدون CORS.

## المتغيرات (Vercel ⇒ Settings ⇒ Environment Variables)
| المتغير | القيمة |
|---|---|
| `DATABASE_URL` | رابط Neon **المباشر** (بدون `-pooler` وبدون `channel_binding`) مع `?sslmode=require` |
| `DB_MAINTENANCE_DB` | `neondb` |
| `JWT_SECRET` | ≥ 32 حرفاً عشوائياً (تغييره يُخرج الجميع) |
| `ALLOWED_ORIGINS` | `https://pos-system-three-psi.vercel.app` (وأي دومين خاص) |
| `PG_POOL_MAX` | اختياري، الافتراضي 2 على Vercel (كل نسخة دالة لها اتصالاتها) |
| `RUN_MIGRATIONS_ON_START` | `false` لتخطي فحص الـ migrations عند كل بداية باردة |

لا تضع `VITE_` قبل أي منها: متغيرات `VITE_` تُدمج في ملفات الواجهة وتظهر للجميع.

## أول مرة
1. `npm run platform -- create-admin --email <بريدك> --name "Admin"` محلياً بنفس `DATABASE_URL` ومعه `PLATFORM_ADMIN_PASSWORD` كمتغير بيئة.
2. افتح `/#/platform` وسجّل الدخول.

## حدود هذا الوضع (لذلك هو مؤقت)
- **حجم الطلب 4.5MB** كحد أقصى في دوال Vercel، بينما مزامنة الجسر (`/api/bridge/*`) قد تصل 8MB.
- **بداية باردة:** أول طلب بعد خمول أبطأ (فحص الـ migrations + فتح الاتصالات). `RUN_MIGRATIONS_ON_START=false` يخففها لكن يلزم بعدها `npm run platform -- migrate-all` بعد أي نشر فيه migration جديد.
- **لا نسخ احتياطي مجدول** (`BACKUP_DIR`)؛ اعتمد على نسخ Neon.
- **مهلة الدالة 30 ثانية.**
- **الاتصالات:** Neon يحدّ الاتصالات المباشرة؛ مع زيادة العملاء فكّر في VPS ([deployment.md](deployment.md)).
