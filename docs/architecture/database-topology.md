# طوبولوجيا قواعد البيانات — 3 طبقات

> الحالة: **منفّذة** في `server/db` و`server/platform` (R5-أ). القرار: [ADR-0003](../adr/0003-vertical-hub-databases.md).

## الصورة الكاملة

```mermaid
flowchart TB
    subgraph L0["الطبقة 0 — دليل المنصة (قاعدة واحدة)"]
        DIR[("platform_directory<br/>platform_admins · hubs · tenant_directory · platform_audit")]
    end
    subgraph L1["الطبقة 1 — قاعدة مركزية لكل فئة"]
        HS[("hub_supermarket")]
        HR[("hub_restaurant")]
        HC[("hub_cafe")]
    end
    subgraph L2["الطبقة 2 — قاعدة لكل عميل"]
        T1[("t_sm_…  سوبرماركت أ")]
        T2[("t_sm_…  سوبرماركت ب")]
        T3[("t_rs_…  مطعم ج")]
        T4[("t_cf_…  كافيه د")]
    end
    DIR -->|"vertical → hub"| HS & HR & HC
    HS -->|"tenant → database"| T1 & T2
    HR --> T3
    HC --> T4
```

| الطبقة | القاعدة | ماذا تحفظ | من يكتب فيها |
|---|---|---|---|
| 0 | `platform_directory` | حسابات Super Admin، مكان كل Hub، فهرس `slug → فئة` (للدخول فقط)، سجل تدقيق المنصة | Super Admin |
| 1 | `hub_<vertical>` | العملاء (tenants) والخطط والاشتراكات، الموديولات المفتوحة لكل عميل، مكان قاعدة كل عميل وإصدارها، قوالب الأدوار والإعدادات الافتراضية للفئة، سجل تدقيق الفئة | Super Admin + خدمة الـ provisioning |
| 2 | `t_<vertical>_<id>` | **كل بيانات أعمال العميل**: المستخدمون، الأدوار، الفروع، العملاء، الأصناف، الفواتير، القيود… | مستخدمو العميل عبر الـ API فقط |

## لماذا 3 طبقات؟
1. **الفصل عند الحاجة**: كل فئة (Hub + قواعد عملائها) وحدة مكتملة. لفصل "الكافيهات" كمنتج مستقل: انسخ `hub_cafe` وقواعد `t_cf_*` وصفوف الفئة من الدليل إلى سيرفر جديد — **لا تحتاج فصل بيانات مختلطة**.
2. **العزل**: لا يوجد جدول فيه بيانات عميلين. خطأ برمجي في فلتر لا يمكنه تسريب بيانات عميل آخر لأن الاتصال نفسه بقاعدة مختلفة.
3. **التوسع**: كل Hub وكل عميل يمكن نقله لسيرفر Postgres آخر بتغيير `server_key` (اسم منطقي يقابل متغير بيئة)، دون تغيير الكود.
4. **العمليات**: نسخ احتياطي/استعادة/حذف/تصدير لعميل واحد = قاعدة واحدة.

## الأسماء والسيرفرات
- كل الأسماء تبدأ بـ `DB_PREFIX` (افتراضي `pos_`) حتى تتعايش مع قواعد أخرى على نفس السيرفر/مشروع Neon.
- قاعدة العميل: `<prefix>t_<sm|rs|cf>_<12 hex من معرّف العميل>` — لا تعتمد على اسم العميل (قد يتغير) ولا تحتوي مدخلات مستخدم.
- أي اسم قاعدة يمر بـ `assertSafeIdentifier` (`^[a-z][a-z0-9_]{0,62}$`) قبل `CREATE DATABASE` لأن أسماء القواعد لا تقبل parameters.
- **لا تُخزَّن كلمات مرور السيرفرات في أي قاعدة**: الجداول تحفظ `server_key` فقط (`main`، `eu1`…) والرابط الفعلي في متغير البيئة `DATABASE_URL` (للـ main) أو `DATABASE_URL_<KEY>`.

## دورة حياة عميل جديد (Provisioning)

```mermaid
sequenceDiagram
    participant SA as Super Admin
    participant API
    participant DIR as platform_directory
    participant HUB as hub_<vertical>
    participant PG as Postgres server
    participant T as t_<vertical>_<id>
    SA->>API: POST /api/platform/tenants {vertical, slug, name, plan, owner}
    API->>DIR: حجز slug (unique) في tenant_directory
    API->>HUB: tenants(status=provisioning) + tenant_databases(status=provisioning)
    API->>PG: CREATE DATABASE t_<v>_<id>
    API->>T: migrations (tenant schema)
    API->>T: seed: أدوار الفئة، المالك (scrypt)، الإعدادات (SAR/15%)
    API->>HUB: tenant_databases.status=ready · tenants.status=trial|active
    API-->>SA: 201 + بيانات العميل
```
أي خطوة تفشل ⇒ `tenant_databases.status=failed` + `last_error`، والعملية **قابلة لإعادة التشغيل** (`retryProvisioning`): كل خطوة idempotent (CREATE إن لم توجد، migrations تتخطى المطبَّق، seed بـ `ON CONFLICT DO NOTHING`).

## الدخول
`POST /api/auth/login {tenant, username, password}`:
`tenant_directory(slug)` ← الفئة ← `hub.tenants` (التحقق من الحالة: موقوف/تجربة منتهية) ← `tenant_databases` ← قاعدة العميل ← `users` (scrypt + قفل بعد 5 محاولات). الرد موحّد `INVALID_CREDENTIALS` لكل أسباب الفشل حتى لا يُعرف هل العميل/المستخدم موجود.

## Migrations
ثلاث مجموعات مستقلة: `directory`, `hub`, `tenant` (`server/db/migrations/*`). جدول `schema_migrations(id, checksum)` في كل قاعدة؛ كل migration داخل transaction؛ تعديل migration طُبّقت سابقاً = خطأ checksum (لا تعديل صامت). أمر `migrate:all` يمر على الدليل ثم الـ Hubs ثم كل قواعد العملاء ويُرجع تقريراً لكل قاعدة (فشل عميل لا يوقف الباقي).

## الاختبار
- **PGlite** (Postgres حقيقي مُجمَّع WASM داخل العملية): كل "قاعدة" نسخة مستقلة ⇒ اختبارات العزل والـ provisioning تعمل في CI بدون خدمات.
- **Postgres حقيقي**: نفس الاختبارات على سيرفر فعلي عند ضبط `TEST_PG_ADMIN_URL` (CI يشغّل Postgres 16 كخدمة).
