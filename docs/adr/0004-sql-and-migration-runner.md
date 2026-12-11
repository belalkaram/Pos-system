# ADR-0004 — SQL صريح + migration runner خاص بدل ORM
- **الحالة:** مقبول · 2026-12-08
- **السياق:** ثلاث مجموعات schema (دليل/Hub/عميل) تُطبَّق على عدد متغير من القواعد، وتحتاج أن تعمل على Postgres حقيقي وعلى PGlite في الاختبارات. Drizzle-kit يفترض قاعدة واحدة لكل config.
- **القرار:** migrations كـ SQL مرقّم في `server/db/migrations/{directory,hub,tenant}.ts`، runner بسيط (`server/db/migrate.ts`) بجدول `schema_migrations` + checksum + transaction لكل migration + قفل `pg_advisory_xact_lock` لمنع تشغيلين متزامنين. الاستعلامات parameterized دائماً (`$1..$n`)، وأسماء الأعمدة في الـ CRUD الديناميكي من whitelist التعريفات فقط.
- **البدائل:** Drizzle/Prisma — يمكن إضافة Drizzle لاحقاً كـ query builder فوق نفس الـ driver دون تغيير الـ migrations.
- **التبعات:** لا type-safety تلقائية للصفوف؛ نعوّضها بـ mappers مختبرة وأنواع TypeScript يدوية.
