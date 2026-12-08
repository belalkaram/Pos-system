# خطة إعادة الهيكلة الكبرى — من POS إلى منصّة ERP ديناميكية متعددة المستأجرين

> تاريخ: 2026-12-08 · الفرع الحالي: `restructure/r1-platform-core`
> المصادر: هذا المشروع (POS للمطاعم، Electron + SQLite) + مشروع **Market-Flow** (`G:\projects\Market-Flow`، SaaS سوبرماركت: Express + Postgres + Drizzle).

## 1. الهدف بجملة واحدة
منصّة واحدة تبيعها الشركة لـ **3 فئات** (سوبرماركت / مطعم / كافيه)، كل عميل = **Tenant** معزول بقاعدة بياناته، كل قسم وموديول وصفحة وفورم وجدول وعملية CRUD **ديناميكي** (يُفعَّل/يُعطَّل، وتتحكم فيه الصلاحيات حتى مستوى الحقل)، ويتحكم في كل ذلك **Super Admin** واحد للمنصة.

## 2. الوضع الحالي (ما وجدته فعلاً)

| البند | POS System (هنا) | Market-Flow |
|---|---|---|
| التشغيل | Electron desktop، offline | Web SaaS (+ غلاف Electron) |
| البيانات | SQLite محلي، جهاز واحد، **tenant واحد** | Postgres، multi-tenant بعمود `tenant_id` (قاعدة واحدة مشتركة) |
| الصلاحيات | **5 أدوار ثابتة** في الكود (`security/routeGuard.ts`)، على مستوى مجموعات المسارات فقط | جدول `roles/permissions/role_permissions` بنمط `resource:action` + محرر أدوار + فحص في كل route بالسيرفر |
| مستوى الحقل/الصف | لا يوجد | لا يوجد |
| الحفظ | `db-write` يرسل حالة المجموعات كاملة (diff-sync) | REST لكل كيان + Zod |
| Super Admin | شاشات mock (تعمل في وضع الديمو فقط) | حقيقي: متاجر، خطط، اشتراكات، تجربة 10 أيام، أمان، صحة النظام، دعم فني، سجلات |
| الواجهة | React 19 + react-router + Tailwind 3 + تصميم Glass | React + wouter + shadcn + Tailwind 4 + react-query |
| الموديولات | ≈90 صفحة: مطعم (طاولات، مطبخ، وصفات)، محاسبة كاملة بقيود، خزينة، HR، تصنيع، مبيعات متنقلة، ZATCA | 33 صفحة سوبرماركت: POS بالباركود، منتجات موزونة، سلال معلّقة، offline queue، مرتجعات، ورديات، طلبات العملاء/متجر عام، مهام، فروع |
| الاختبارات | 269 اختبار (Vitest) — tsc = 0 | اختبارات API على Postgres (RBAC/IDOR/multi-tenancy) |

**ملاحظات مهمة:**
1. الصلاحيات الحالية هنا "بالدور" وليست "بالإذن": أي تخصيص (كاشير يشوف كذا ولا يحذف كذا) مستحيل بدون تعديل الكود.
2. **`db-write` يرسل كل الجداول**: أي مستخدم مسجّل يستطيع نظرياً الكتابة فوق أي جدول. لا يمكن فرض "يقدر يعدّل لكن لا يحذف" على الخادم بهذا النموذج ⇒ لازم ننتقل لـ **أوامر (commands) لكل مورد** (المرحلة R4).
3. Market-Flow متعدد المستأجرين لكن **بقاعدة واحدة مشتركة**؛ المطلوب هنا **قاعدة لكل مستأجر** ⇒ نأخذ منه الفكرة والشاشات لا طبقة البيانات كما هي.
4. Market-Flow فيه كلمة مرور افتراضية للمتاجر الجديدة (`MarketFlow@2025`) وحسابات ديمو بكلمات مرور معروفة — **لن تُنقل**.

## 3. المعمارية المستهدفة

```
                ┌─────────────────────── Control Plane (قاعدة المنصة) ───────────────────────┐
 Super Admin ──►│ tenants · plans · subscriptions · tenant_databases · platform_admins ·       │
   Console      │ module_catalog · tenant_modules · platform_audit · support_tickets · health   │
                └──────────────┬─────────────────────────────────────────────────────────────┘
                               │ provision / migrate / backup / suspend
        ┌──────────────────────┼──────────────────────┐
        ▼                      ▼                      ▼
  tenant_db: market_A    tenant_db: rest_B      tenant_db: cafe_C        ← قاعدة Postgres لكل عميل
        ▲                      ▲                      ▲
        │  API Server (Node/TS): tenant resolver → auth (JWT) → permission engine → command handlers
        │
  ┌─────┴──────────┬─────────────────────┬──────────────────────┐
  Desktop (Electron, SQLite محلي + outbox للعمل بدون إنترنت)   Web (المتصفح)   Mobile (لاحقاً)
```

### القرارات المقترحة (تحتاج تأكيدك — راجع §8)
- **D-04 Hybrid**: سيرفر مركزي (Postgres) هو مصدر الحقيقة، والنسخة المكتبية تبقى تعمل **offline** بـ SQLite محلي كـ cache + طابور مزامنة. (البيع لا يتوقف لو النت فصل.)
- **D-05 Database-per-tenant** في Postgres: عزل قوي، نسخ احتياطي/استعادة/حذف لكل عميل منفصل، وإمكانية نقل عميل كبير لسيرفر مستقل. مع **Control Plane** منفصل يحفظ مكان قاعدة كل عميل. (البديل: schema-per-tenant لو عدد العملاء ضخم جداً.)
- **D-06 Permission engine واحد** مشترك بين الواجهة والسيرفر والـ main process: `resource:action` + **scope** (own/branch/all) + **field access** (hidden/read/write). الواجهة تُخفي، والخادم **يفرض**.
- **D-07 Module Registry**: كل موديول manifest (صفحات، موارد، حقول، فئات مستهدفة، اعتماديات). القائمة الجانبية والـ routes وشاشة الصلاحيات تُولَّد منه — لا قوائم مكررة يدوياً.
- **D-08 Verticals**: سوبرماركت / مطعم / كافيه = حزمة موديولات افتراضية + قوالب أدوار + وضع POS (retail / table-service / quick-service). السوبر أدمن يقدر يضيف/يشيل موديول لأي عميل.
- **D-09 Metadata-driven forms/tables**: تعريف الكيان (حقول، أنواع، قيود) يولّد الفورم والجدول والتحقق — **نفس التعريف يُستخدم للتحقق في الخادم**. حقول مخصّصة لكل tenant (`cf_*`).
- **D-10 الواجهة**: نبقى على Stack هذا المشروع (react-router + Tailwind 3 + الألوان والتصميم الحالي) و**ننقل شاشات Market-Flow إليه** (port) بدل نسخ shadcn/wouter كما هي.

## 4. المراحل (Roadmap إعادة الهيكلة)
الحالة: ⬜ لم تبدأ · 🟦 جارية · ✅ مكتملة. كل مرحلة: tsc + build + test + تحديث CHANGELOG، وcommit منفصل لكل مهمة.

### R0 — الفهم والخطة ✅
- مسح المشروعين، هذه الوثيقة، القرارات D-04..D-10.

### R1 — نواة المنصة (Platform Core) 🟦 *(بدأت في هذا الفرع)*
كود TypeScript نقي في `core/` بلا React ولا Electron، يعمل في الواجهة والسيرفر:
- `core/permissions` — محرك الصلاحيات: `can`, `scopeOf`, `fieldAccess`, `projectRecord` (إخفاء الحقول عند القراءة), `guardWrite` (منع mass-assignment والكتابة على حقول ممنوعة), دمج عدة أدوار.
- `core/modules` — سجل الموديولات (كل صفحات النظام الحالية + الموديولات المخططة) + `buildNavigation` + `canAccessPath`.
- `core/tenancy` — الفئات الثلاث، الخطط والحدود، `effectiveModules` (فئة ∩ خطة ± تعديلات السوبر أدمن + الاعتماديات)، `tenantAccess` (تجربة/موقوف/منتهي).
- `core/roles` — قوالب أدوار لكل فئة (مالك، مدير، مدير فرع، كاشير، محاسب، أمين مخزن، مشتريات، شيف، ويتر، باريستا) + **محوّل للأدوار القديمة** يعطي نفس السلوك الحالي بالضبط (مثبت باختبار تكافؤ).
- `core/forms` — تعريف الكيانات والتحقق والتعقيم: أنواع (نص، رقم، مبلغ، نسبة، تاريخ، بريد، جوال سعودي، رقم ضريبي 15 رقم، سجل تجاري، باركود، اختيار، علاقة)، رسائل عربية، رفض الحقول غير المعروفة و`__proto__`، حقول مخصّصة.
- ربط أولي: القائمة الجانبية تُفلتر حسب الصلاحيات (كانت تعرض كل شيء للكاشير ثم تعيد توجيهه).
- **بوابة الخروج:** اختبارات وحدة للمحرك + اختبار تكافؤ مع `routeGuard` القديم + tsc/build/test خضراء.

### R2 — الصلاحيات الديناميكية داخل التطبيق الحالي ⬜
- جداول SQLite: `users`, `roles`, `role_grants`, `role_field_rules`, `user_roles`, `user_branches` (migration v-next) — تحل محل `auth.json` وأدوار الموظفين الثابتة.
- شاشة **إدارة الأدوار** (مصفوفة: موديول/صفحة × عرض/إضافة/تعديل/حذف/تصدير/طباعة/اعتماد/إلغاء/خصم + نطاق + حقول) مستوحاة من `RolesPage` في Market-Flow، وشاشة مستخدمين حقيقية (إنشاء حساب دخول بكلمة مرور مُهشّة).
- الجلسة في الـ main تحمل `PermissionSet` مُجمَّع؛ `App.tsx` يحمي كل route بـ `resource` بدل الأدوار؛ أزرار الحذف/التعديل/التصدير وحقول التكلفة تظهر حسب الإذن.
- **بوابة:** كاشير بدور مخصّص "بدون حذف" لا يرى زر الحذف **ولا يستطيع** الحذف عبر IPC (اختبار).

### R3 — Monorepo + سيرفر API ⬜
- إعادة التنظيم: `apps/desktop` (الحالي)، `apps/web`، `apps/server`، `packages/core` (من `core/`)، `packages/db`، `packages/ui`.
- سيرفر Node/TypeScript (Express 5 أو Fastify) + Drizzle + Postgres، Zod على كل مدخل، error handler موحّد، logging (pino)، rate limiting، health.
- نقل أفضل ما في Market-Flow API: `requirePermission`، `safeUpdate`، `money.ts`، `stock.service`، `sales.service` (idempotency، أسعار من القاعدة لا من العميل)، اختبارات IDOR.

### R4 — طبقة البيانات القائمة على الأوامر (Command API) ⬜
- استبدال `db-write` (حالة كاملة) بأوامر لكل مورد: `list/get/create/update/delete/void/approve…` كل أمر يمر بـ: مصادقة ← tenant ← إذن + نطاق ← تحقق الحقول ← منطق الخدمة ← transaction ← audit log.
- Generic CRUD من تعريفات الكيانات (ترقيم صفحات، فلترة، ترتيب، بحث)، soft delete، `version` للتعارض، `idempotencyKey`.
- نفس الواجهة البرمجية محلياً (IPC → SQLite) وسحابياً (HTTP → Postgres) عبر **Repository adapter**.

### R5 — تعدد المستأجرين وتعدد القواعد ⬜
- Control plane DB + provisioning: إنشاء قاعدة العميل، تشغيل migrations، seed (دليل حسابات سعودي، أدوار الفئة، إعدادات SAR/15%).
- Migration runner لكل قواعد العملاء (مع تقرير فشل لكل عميل)، pool اتصالات لكل tenant (LRU + حد أقصى)، تحديد الـ tenant من رمز المتجر/النطاق عند الدخول.
- نسخ احتياطي/استعادة لكل عميل، تعليق/تفعيل فوري، حدود الخطة (مستخدمين/فروع/أجهزة/أصناف).
- **بوابة:** اختبار عزل: مستخدم tenant A لا يصل لأي سجل من B حتى بتزوير المعرّفات.

### R6 — مكتبة الواجهة الديناميكية + معالجة الأخطاء ⬜
- `DataTable` (أعمدة من التعريف والصلاحيات، فرز، بحث، ترقيم، تصدير)، `DynamicForm` (تحقق فوري بنفس قواعد الخادم)، `EmptyState`، `ErrorState` (مع إعادة المحاولة)، `LoadingSkeleton`، `ConfirmDialog`، `PageHeader` (عنوان، breadcrumbs، أزرار حسب الإذن)، Toasts.
- كل صفحة: حالة تحميل/فارغة/خطأ/بدون صلاحية. `ErrorBoundary` موجود ويُعمَّم.
- نقل الصفحات تدريجياً للمكوّنات الجديدة (الأبسط أولاً: العملاء، الموردين، الفئات، الأصناف، الفروع).

### R7 — الفئات (Verticals) ⬜
- **سوبرماركت** (من Market-Flow): POS بالباركود والميزان (باركود الوزن)، أصناف موزونة، سلال معلّقة، بيع offline، مرتجعات جزئية، طلبات العملاء والمتجر العام، صلاحية/انتهاء المنتجات، عروض وخصومات، طلبات الشراء.
- **مطعم**: الطاولات، المطبخ KDS، الإضافات/المتغيرات، الوصفات (خصم المخزون)، سفري/توصيل/محلي، تقسيم الفاتورة، خدمة.
- **كافيه**: بيع سريع برقم طلب، شاشة عرض الطلبات للعميل، شاشة البار، برنامج ولاء، تخصيص المشروب (حجم/حليب/سكر).
- POS واحد بثلاثة أوضاع (`retail` / `table-service` / `quick-service`) يختارها الـ vertical.

### R8 — لوحة Super Admin ⬜
من Market-Flow (لوحة، متاجر، خطط، مدراء المنصة، الأمان، صحة النظام والصيانة، الدعم الفني، سجلات النشاط) + الجديد:
- إنشاء عميل باختيار الفئة والخطة ⇒ provisioning تلقائي.
- تفعيل/تعطيل موديولات لكل عميل، تعديل حدود الخطة، تمديد التجربة.
- حالة قاعدة كل عميل (الحجم، آخر نسخة، إصدار migrations)، دخول كمستخدم للدعم (impersonation) **مُسجَّل ومحدود الوقت**.
- إحصاءات الاستخدام، 2FA إلزامي للسوبر أدمن.

### R9 — المزامنة offline-first للنسخة المكتبية ⬜
- Outbox محلي للأوامر، إعادة إرسال آمنة بـ idempotency، سحب التغييرات (cursor)، قواعد تعارض (المخزون والأرصدة يحسمها الخادم).

### R10 — الأمان الشامل ⬜
تحقق مدخلات في الخادم (لا ثقة بالعميل)، استعلامات parameterized فقط، rate limit، JWT قصير + refresh rotation، CSP صارم، حماية IDOR/mass-assignment، تشفير النسخ الاحتياطية، سجل تدقيق غير قابل للتعديل، اختبارات اختراق آلية (RBAC/IDOR/tenant isolation)، `npm audit` نظيف.

### R11 — ترحيل العملاء الحاليين + الإطلاق ⬜
أداة ترحيل من SQLite الحالي إلى قاعدة tenant، دليل تثبيت، اختبار يوم كامل لكل فئة، ZATCA المرحلة الثانية.

## 5. نموذج الصلاحيات (تفصيل)
```
Permission = resource : action [ @ scope ]
  resource : من سجل الموديولات (customers, items, sales_invoices, pos.sales, …)
  action   : view | create | update | delete | export | print | approve | void | refund | discount | price_override | manage
  scope    : own (سجلاته فقط) < branch (فرعه) < all
FieldRule = resource.field → hidden | read | write    (مثال: items.costPrice → hidden للكاشير)
Role      = مجموعة Grants + FieldRules (قوالب نظام غير قابلة للحذف + أدوار مخصصة لكل tenant)
User      = عدة أدوار + فروع ⇒ PermissionSet مُجمَّع (الأعلى يفوز)
Owner     = superuser داخل الـ tenant فقط. Super Admin = مستوى المنصة (خارج الـ tenant).
```
الواجهة تستخدمه لإخفاء الصفحات/الأزرار/الحقول، **والخادم يستخدم نفس الكود للفرض** — ولو اختلفا، الخادم هو الحكم.

## 6. ما نأخذه من Market-Flow وكيف
| من Market-Flow | إلى | الطريقة |
|---|---|---|
| `roles/permissions` + `requirePermission` + `RolesPage` | `core/permissions` + R2 | إعادة كتابة مع scope وحقول |
| `tenants/plans/subscriptions/platform_*` | Control plane (R5) | الجداول نفسها تقريباً + `tenant_databases` + `tenant_modules` + `vertical` |
| صفحات `superadmin/*` (9 صفحات) | `pages/platform/*` (R8) | port إلى react-router + Tailwind 3 + ألوان هذا المشروع |
| `POSPage` (باركود/موزون/معلّق/offline) | POS وضع retail (R7) | port للمنطق إلى `services/` مع اختبارات |
| `sales.service`/`stock.service`/`money.ts`/`safeUpdate` | `apps/server` (R3/R4) | نقل شبه مباشر |
| اختبارات RBAC/IDOR/multitenancy | `apps/server` tests | نقل وتكييف |
| `EmptyState`/`LoadingSkeleton`/`PageHeader`/`DataTable` | `components/ui` (R6) | port بالتصميم الحالي |

## 7. المخاطر
- **حجم العمل**: هذا إعادة بناء منصة (تقديري 10–16 أسبوع عمل لمطوّر واحد مع Claude). التنفيذ مرحلي والتطبيق يبقى يعمل بعد كل مرحلة.
- **البنية التحتية**: Postgres + سيرفر مستضاف + نطاق + شهادات + نسخ احتياطي مُدار ⇒ تكلفة تشغيل شهرية.
- **تعارض offline/multi-tenant**: المزامنة أصعب جزء تقنياً؛ لذلك R9 بعد استقرار الـ API.
- **ZATCA المرحلة الثانية** تحتاج بيانات Sandbox لكل عميل (CSID لكل جهاز/فرع).

## 8. قرارات مطلوبة منك
1. **نموذج التشغيل**: Hybrid (سحابة + ديسكتوب يعمل offline) — موصى به؟ أم سحابة فقط مثل Market-Flow؟
2. **قاعدة لكل عميل** (موصى به) أم schema لكل عميل؟
3. **الاستضافة**: VPS خاص (Postgres عليه) أم خدمة مُدارة (Neon/Supabase/RDS)؟
4. **الأسعار والخطط**: هل الخطة تحدد الموديولات (مثلاً المحاسبة الكاملة في الخطة الاحترافية فقط)؟
