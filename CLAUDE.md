# CLAUDE.md — قواعد العمل على مشروع Smart Accountant POS / ERP

## نبذة
تطبيق Electron + React 19 + TypeScript + Vite + SQLite (better-sqlite3)، واجهة عربية RTL، لنقطة البيع والـ ERP (مخزون، مشتريات، خزينة، محاسبة، HR، تصنيع، مبيعات متنقلة).
الحالة الحالية وخطة الإطلاق: راجع [docs/PRODUCTION_READINESS.md](docs/PRODUCTION_READINESS.md) و[docs/ROADMAP.md](docs/ROADMAP.md).

## أوامر
- `npm install` ثم `npm run dev` (واجهة فقط) أو `npm run electron:dev`
- `npx tsc --noEmit` — فحص الأنواع (الحالي: 0 أخطاء)
- `npm run build` — بناء Vite
- `npm run build:exe` — مثبّت ويندوز
- `npm test` — اختبارات Vitest
- Electron 45 + better-sqlite3 13 (ملف Node-API جاهز يعمل مع Node وElectron): لا حاجة لإعادة البناء ولا Visual Studio
- `npm run dev:local` — المنصة كاملة محلياً (Postgres خاص + API + الواجهة)؛ كلمات المرور في `.data/dev.env`
- `VITE_DEMO_DATA=true npm run dev` — تشغيل ببيانات تجريبية (افتراضياً لا توجد بيانات تجريبية)

## قواعد التنفيذ (إلزامية)
1. **اشتغل على مراحل مجدولة**: خذ مرحلة واحدة من `docs/ROADMAP.md`، ونفّذها، ثم اختبرها، ثم علّم عليها ✅ قبل الانتقال للتالية.
2. **كل تعديل يتبعه اختبار**: بعد أي تغيير شغّل `npx tsc --noEmit` و`npm run build` و`npm test`. أي منطق مالي أو مخزني أو أمني جديد يُكتب له اختبار وحدة (unit test) قبل اعتباره مكتملاً.
3. **لا تعلن أن شيئاً "يعمل" بدون دليل**: اذكر الأمر الذي شغّلته ونتيجته الفعلية. لو فشل شيء قُله صراحة.
4. **التوثيق**: بعد كل مرحلة حدّث `docs/ROADMAP.md` (الحالة) و`docs/CHANGELOG.md` (ما تغيّر ولماذا). القرارات المعمارية الكبيرة في `docs/DECISIONS.md`.
5. **commit صغير ومنفصل لكل مهمة**، برسالة واضحة. لا تدمج إصلاحات غير مرتبطة في commit واحد.
6. **الأمان أولاً**: لا كلمات مرور نصية، لا مفاتيح في الكود، لا `nodeIntegration`. أي تعامل مع كلمات المرور يكون بـ hash (bcrypt/argon2/scrypt) في الـ main process فقط.
7. **مصدر الحقيقة الوحيد للبيانات هو SQLite عبر main process**. ممنوع إضافة `localStorage` كمخزن بيانات أعمال جديد.
8. **المنطق المالي** (مجاميع، ضريبة، قيود) يُحسب في طبقة خدمات قابلة للاختبار وليس داخل مكوّنات React، وبأرقام صحيحة بالهللة/بدون أخطاء floating point.
9. **السعودية**: الضريبة 15% وعملة SAR وفاتورة ZATCA المرحلة الأولى كحد أدنى (QR مشفّر TLV). لا تُبقِ قيم مصر (14% / EGP) كإعدادات افتراضية.
10. **اللغة**: التواصل مع المستخدم بالعربية؛ الكود والتعليقات التقنية بالإنجليزية أو عربي مختصر.
11. **القوائم والتواريخ**: ممنوع `<select>` أو `<input type="date|month">` أو `<option>` في الكود. استخدم `Select` و`DateInput` و`MonthInput` من `components/ui/fields` (نفس الـ props والقيم). الاختبار `noNativeFields.test.ts` يفشل إذا خالفت ذلك.

## بنية المشروع
- `App.tsx` — الـ routes وحماية الأدوار (`ProtectedRoute`)
- `context/DataContext.tsx` — حالة الأعمال + المزامنة مع SQLite
- `context/AuthContext.tsx` — تسجيل الدخول
- `database/schema.sql`, `database/db-service.js` — SQLite (main process)
- `electron-main.js`, `preload.js` — Electron
- `pages/**` — الشاشات حسب الموديول
- `utils/printService.ts`, `utils/zatca.ts` — الطباعة وQR
