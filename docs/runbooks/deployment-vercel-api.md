# نشر الويب: Vercel (الواجهة) + Render (الـ API) + Neon (Postgres)

الواجهة على Vercel لا تحتوي على سيرفر. كل ما تحت `/api/*` يُمرَّر من Vercel إلى الـ API على Render (`vercel.json`)، فيبقى المتصفح يرى أصلاً واحداً والـ cookies `SameSite=Strict` تعمل بدون CORS. بدون الـ API تظهر صفحة `/#/platform` برسالة «حدث خطأ غير متوقع» لأن `/api/me` يرجع 404.

## الخطوات (مرة واحدة)
1. **Neon:** أنشئ مشروعاً، وانسخ رابط الاتصال **المباشر** (بدون `-pooler`) ومعه `?sslmode=require`. هذا هو `DATABASE_URL`.
2. **Render:** New ⇒ Blueprint ⇒ اختر هذا الريبو (يقرأ `render.yaml`). أدخل `DATABASE_URL` عند الطلب؛ `JWT_SECRET` يُولَّد تلقائياً.
   - لو اسم الخدمة `smart-erp-api` محجوز ستحصل على رابط مختلف، فعدّل `destination` في `vercel.json` ليطابق رابط الخدمة.
   - تأكد أن `ALLOWED_ORIGINS` يطابق نطاق Vercel بالضبط (بدون `/` في آخره). ولو ربطت دومين خاص أضِفه (مفصولاً بفاصلة).
3. عند أول تشغيل ينشئ السيرفر قواعد المنصة ويطبّق الـ migrations بنفسه (`bootstrapPlatform`). تأكد من `GET https://<رابط Render>/api/health`.
4. **أنشئ أدمن المنصة** (Render ⇒ Shell، أو محلياً بنفس `DATABASE_URL`):
   ```
   PLATFORM_ADMIN_PASSWORD='<كلمة مرور قوية>' npm run platform -- create-admin --email you@example.com --name "Admin"
   ```
5. ادفع إلى `main` فيعيد Vercel النشر، ثم افتح `/#/platform` وسجّل الدخول.

## ملاحظات
- `TRUST_PROXY_HOPS=2` لأن بين المتصفح والـ API وسيطين (Vercel ثم موازن Render). غير ضبطه يجعل حدّ المحاولات (rate limit) يرى كل المستخدمين كعنوان واحد.
- الخطة المجانية في Render تنام بعد خمول وأول طلب يتأخر؛ `render.yaml` يستعمل `starter`.
- الحدود الخاصة بـ Neon (عدد القواعد، التخزين) في [deployment.md](deployment.md). للإنتاج الكبير انتقل إلى VPS كما هناك.
- النسخ الاحتياطي التلقائي (`BACKUP_DIR`) يحتاج قرصاً دائماً؛ فعّله فقط مع قرص مرفق، وإلا استعمل نسخ Neon.
