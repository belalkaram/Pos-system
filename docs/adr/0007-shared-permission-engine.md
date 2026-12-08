# ADR-0007 — محرك صلاحيات واحد للواجهة والسيرفر
- **الحالة:** مقبول · 2026-12-08
- **القرار:** `core/permissions` (resource:action + scope + field access) و`core/modules` و`core/tenancy` و`core/forms` كود TypeScript نقي يستورده الـ renderer والسيرفر. الواجهة تُخفي، **السيرفر يفرض** (`requirePermission`, `guardWrite`, `projectRecord`, `validateRecord`).
- **التبعات:** أي مورد جديد يُسجَّل في `core/modules/registry.ts` أولاً؛ الاختبارات تفشل إن استُخدم مورد غير مسجّل.
