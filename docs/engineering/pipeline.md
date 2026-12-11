# خط سير العمل (Pipeline)

```mermaid
flowchart LR
    A["فرع مهمة<br/>restructure/… · feat/… · fix/…"] --> B["commits صغيرة<br/>Conventional Commits"]
    B --> C["محلياً:<br/>tsc · test · build"]
    C --> D["Pull Request"]
    D --> E{"CI"}
    E --> E1["verify<br/>tsc · unit+platform (PGlite) · web build · server build"]
    E --> E2["postgres<br/>platform suite على Postgres 16 حقيقي"]
    E --> E3["audit<br/>npm audit --omit=dev (high+)"]
    E1 & E2 & E3 --> F["مراجعة + دمج في main"]
    F --> G["Release tag vX.Y.Z"]
    G --> H["نشر: migrate-all ثم إعادة تشغيل API"]
```

## الفروع والـ commits
- لا عمل مباشر على `main`. فرع لكل مرحلة/مهمة: `restructure/r5-multi-db`, `feat/pos-retail`, `fix/…`.
- رسائل [Conventional Commits](https://www.conventionalcommits.org): `feat(server): …`, `fix(crud): …`, `docs: …`, `test: …`, `chore(ci): …`.
- commit لكل مهمة منفصلة (قاعدة CLAUDE.md رقم 5).

## بوابات الجودة (يجب أن تكون خضراء قبل الدمج)
| البوابة | الأمر | يحمي من |
|---|---|---|
| الأنواع | `npx tsc --noEmit` | أخطاء التكامل بين الطبقات |
| الاختبارات | `npm test` | انحدار المنطق المالي/الصلاحيات/العزل |
| Postgres حقيقي | `TEST_PG_ADMIN_URL=… npm run test:server` | فروقات PGlite عن Postgres (CREATE DATABASE، pools) |
| البناء | `npm run build && npm run server:build` | أخطاء الحزم |
| الاعتماديات | `npm audit --omit=dev --audit-level=high` | ثغرات معروفة |

## تعريف "منتهٍ" (Definition of Done)
1. الكود + اختبار لكل منطق مالي/مخزني/أمني جديد.
2. البوابات أعلاه خضراء، مع ذكر الأوامر ونتائجها في وصف الـ PR.
3. `docs/STATUS.md` و`docs/CHANGELOG.md` محدّثان؛ ADR لأي قرار معماري.
4. لا أسرار في الكود (`.env` فقط)، لا كلمات مرور افتراضية.

## الإصدار والنشر
1. `main` أخضر ⇒ tag `vX.Y.Z` (SemVer).
2. على السيرفر: سحب الإصدار ⇒ `npm ci` ⇒ `npm run build && npm run server:build` ⇒ **نسخة احتياطية** ⇒ `npm run platform -- migrate-all` ⇒ إعادة تشغيل الخدمة ⇒ `GET /api/health`.
3. الرجوع: إعادة تشغيل الإصدار السابق (migrations إضافية فقط — لا حذف أعمدة في نفس إصدار إزالة استخدامها).
