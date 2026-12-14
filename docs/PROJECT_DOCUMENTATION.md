<div dir="rtl">

# Smart Accountant — التوثيق الشامل للمشروع

> **منصة نقاط بيع وERP سحابية متعددة العملاء** للسوبر ماركت والمطاعم والكافيهات، بواجهة عربية (RTL)، متوافقة مع متطلبات السعودية (ضريبة 15%، ريال سعودي، فاتورة ZATCA).

| | |
|---|---|
| **الإصدار** | `2.5.0` (`package.json`) |
| **آخر تحديث للوثيقة** | 2026-12-15 |
| **الفرع الحالي** | `restructure/r1-platform-core` |
| **مصدر المعلومات** | الكود نفسه (`core/`, `server/`, `App.tsx`, `services/`) والوثائق داخل `docs/` |
| **حالة المنتج** | 🟦 جاهز للتشغيل التجريبي والتجاري للمرحلة 1 من ZATCA — تتبقى متطلبات المرحلة 2 وبعض الوحدات المؤسسية (انظر §14) |

---

## فهرس المحتويات

1. [الملخص التنفيذي](#1-الملخص-التنفيذي)
2. [التقنيات المستخدمة](#2-التقنيات-المستخدمة)
3. [المعمارية العامة](#3-المعمارية-العامة)
4. [نظام الفصل والعزل (Multi-Tenancy)](#4-نظام-الفصل-والعزل-multi-tenancy)
5. [الفئات (Verticals)](#5-الفئات-verticals)
6. [الموديولات (Modules)](#6-الموديولات-modules)
7. [الصفحات والمسارات](#7-الصفحات-والمسارات)
8. [البوابات وطبقات الحماية](#8-البوابات-وطبقات-الحماية)
9. [نظام الصلاحيات والأدوار](#9-نظام-الصلاحيات-والأدوار)
10. [الخطط والاشتراكات](#10-الخطط-والاشتراكات)
11. [طبقة البيانات](#11-طبقة-البيانات)
12. [المنطق المالي والمحاسبي وZATCA](#12-المنطق-المالي-والمحاسبي-وzatca)
13. [واجهة الـ API](#13-واجهة-الـ-api)
14. [الجاهزية والنواقص المعروفة](#14-الجاهزية-والنواقص-المعروفة)
15. [التشغيل والبناء والنشر](#15-التشغيل-والبناء-والنشر)
16. [الاختبارات والجودة](#16-الاختبارات-والجودة)
17. [بنية المجلدات](#17-بنية-المجلدات)
18. [قواعد التطوير الإلزامية](#18-قواعد-التطوير-الإلزامية)
19. [خريطة الوثائق المرجعية](#19-خريطة-الوثائق-المرجعية)

---

## 1. الملخص التنفيذي

بدأ المشروع كنظام POS مكتبي (Electron + SQLite) لمطعم واحد، ثم أُعيدت هيكلته إلى **منصة SaaS متعددة العملاء**:

- **تطبيق واحد وكود واحد** يخدم ثلاث فئات: سوبر ماركت، مطعم، كافيه. الفئة صفة على حساب المتجر تحدد الموديولات والأدوار الافتراضية.
- **سيرفر مركزي** (Node 22 + Express 5 + Postgres) يخدم كل المتاجر، و**لكل متجر قاعدة بيانات مستقلة**.
- **لوحة سوبر أدمن** (صاحب المنصة) لإنشاء المتاجر وإدارة الخطط والاشتراكات والنسخ الاحتياطي.
- **صلاحيات مفروضة من السيرفر** حتى مستوى الحقل (مثلاً: الكاشير لا يرى سعر التكلفة).
- **نسخة Electron للويندوز** ما زالت موجودة (SQLite محلي)، والمزامنة الأوفلاين مع السيرفر مخططة (R9).

### أرقام سريعة

| المؤشر | القيمة |
|---|---|
| الموديولات المسجّلة | **27** (20 للمتاجر + 1 للمنصة + 6 مخططة) |
| الموارد (Resources) القابلة للصلاحية | 86 |
| ملفات الصفحات (`pages/`) | 94 |
| قوالب الأدوار الجاهزة | 9 |
| الخطط | 4 (تجريبي، أساسي، احترافي، مؤسسي) |
| الاختبارات (آخر تشغيل موثّق 2026-12-15) | 51 ملف · 532 ناجح · 1 متخطى |
| أخطاء TypeScript | 0 |

---

## 2. التقنيات المستخدمة

| الطبقة | التقنية |
|---|---|
| الواجهة | React 19 · TypeScript · Vite 8 · React Router (HashRouter) · Tailwind (محلي) · خط Cairo مدمج |
| إدارة الحالة | React Context (`AuthContext`, `DataContext`, `LanguageContext`, `ThemeContext`) + Zustand (السلة، التنبيهات، الحوارات) |
| الرسوم والجداول | Recharts · ExcelJS · qrcode.react · lucide-react |
| السيرفر | Node 22 · Express 5 · helmet · jose (JWT) · pg |
| قاعدة السيرفر | Postgres (Neon مؤقتاً ← VPS) · PGlite (Postgres WASM) للاختبارات والتطوير المحلي |
| سطح المكتب | Electron 45 · better-sqlite3 13 (Node-API، لا يحتاج إعادة بناء) · electron-builder 26 |
| الاختبارات | Vitest |
| البناء | Vite (الواجهة) · esbuild (السيرفر ← `dist-server/index.cjs`) |

---

## 3. المعمارية العامة

### 3.1 الصورة الكبيرة

```mermaid
flowchart LR
    subgraph Clients["العملاء (الواجهات)"]
        WEB["تطبيق الويب<br/>React 19 + Vite"]
        DESK["تطبيق سطح المكتب<br/>Electron 45 + SQLite"]
        SA["لوحة السوبر أدمن<br/>/#/platform"]
    end
    subgraph API["سيرفر الـ API — Node 22 · Express 5"]
        MW["الحماية العامة<br/>requestId · helmet · Origin · rate limit · 256KB"]
        AUTH["المصادقة<br/>tenant / platform · JWT cookie"]
        PERM["محرك الصلاحيات<br/>core/permissions"]
        DATA["البيانات<br/>/api/data (مكتوب) · /api/bridge (جسر)"]
        PLAT["المنصة<br/>provisioning · tenants · backups"]
        TOPO["الطوبولوجيا<br/>directory → hub → tenant"]
    end
    PG[("Postgres")]
    WEB -->|/api| MW
    SA -->|/api/platform| MW
    DESK -.->|"مزامنة لاحقاً (R9)"| MW
    MW --> AUTH --> PERM --> DATA --> TOPO
    AUTH --> PLAT --> TOPO
    TOPO --> PG
```

### 3.2 وضعا التشغيل (Runtimes)

نفس الواجهة تعمل في وضعين، ويُحدَّد الوضع بـ `services/web/runtime.ts` (`isWebRuntime()`):

| | **وضع الويب (الأساسي)** | **وضع سطح المكتب (Electron)** |
|---|---|---|
| الدخول | رمز المتجر + اسم المستخدم + كلمة المرور | مستخدم محلي (scrypt في الـ main process) |
| مصدر البيانات | قاعدة المتجر على Postgres عبر الـ API | SQLite محلي عبر IPC |
| الصلاحيات | من السيرفر (`/api/me`) — نفس المحرك الذي يفرضه الـ API | أدوار قديمة (`security/legacyPermissions.ts`) مُثبت تكافؤها باختبار |
| تعدد المتاجر | ✅ | ❌ متجر واحد |
| أوفلاين | ❌ (مخطط R9) | ✅ |

### 3.3 طبقات الكود

| المجلد | الدور | يعتمد على |
|---|---|---|
| `core/` | **منطق نقي مشترك** بلا React ولا Electron: الموديولات، الصلاحيات، الفئات والخطط، تعريف الكيانات والتحقق، تعريف الجسر | لا شيء |
| `services/` | منطق مالي/مخزني مختبر: المجاميع، الضريبة، القيود، المخزون، ZATCA، العروض، الطاولات | `core` |
| `server/` | الـ API: قواعد البيانات، المصادقة، CRUD، المنصة، الجسر، النسخ الاحتياطي | `core`, `services` |
| `pages/`, `components/`, `context/`, `features/`, `store/` | الواجهة | `core`, `services` |
| `electron-main.js`, `preload.js`, `database/`, `security/*.js` | نسخة سطح المكتب | — |

> **مبدأ أساسي (ADR-0007):** محرك صلاحيات واحد في `core/` تستخدمه الواجهة (لإخفاء ما لا يُسمح به) والسيرفر (لفرضه). **الواجهة تخفي، والسيرفر يفرض.**

---

## 4. نظام الفصل والعزل (Multi-Tenancy)

هذا أهم جزء معماري في المشروع. الفصل يتم على **أربعة مستويات**:

```mermaid
flowchart TB
    A["① فصل المنصة عن المتاجر<br/>(Super Admin ≠ مالك المتجر)"] --> B["② فصل الفئات<br/>(Hub مستقل لكل فئة)"]
    B --> C["③ فصل المتاجر<br/>(قاعدة بيانات لكل متجر)"]
    C --> D["④ فصل داخل المتجر<br/>(موديولات + أدوار + فروع + نطاق السجلات)"]
```

### 4.1 طوبولوجيا قواعد البيانات — 3 طبقات (ADR-0003)

```mermaid
flowchart TB
    subgraph L0["الطبقة 0 — دليل المنصة (قاعدة واحدة)"]
        DIR[("platform_directory<br/>platform_admins · hubs · tenant_directory<br/>platform_audit · rate_limits")]
    end
    subgraph L1["الطبقة 1 — قاعدة مركزية لكل فئة"]
        HS[("hub_supermarket")]
        HR[("hub_restaurant")]
        HC[("hub_cafe")]
    end
    subgraph L2["الطبقة 2 — قاعدة لكل متجر"]
        T1[("t_sm_…  سوبرماركت أ")]
        T2[("t_sm_…  سوبرماركت ب")]
        T3[("t_rs_…  مطعم ج")]
        T4[("t_cf_…  كافيه د")]
    end
    DIR -->|"الفئة ← الـ Hub"| HS & HR & HC
    HS -->|"المتجر ← قاعدته"| T1 & T2
    HR --> T3
    HC --> T4
```

| الطبقة | القاعدة | محتواها | من يكتب فيها |
|---|---|---|---|
| **0** | `platform_directory` | حسابات السوبر أدمن، مكان كل Hub، فهرس `رمز المتجر ← الفئة`، سجل تدقيق المنصة، عدّادات rate limit | السوبر أدمن |
| **1** | `hub_<vertical>` | المتاجر، الخطط، الاشتراكات، الموديولات المفتوحة لكل متجر، مكان قاعدة كل متجر وإصدارها، سجل تدقيق الفئة | السوبر أدمن + خدمة الإنشاء |
| **2** | `t_<sm\|rs\|cf>_<id>` | **كل بيانات الأعمال**: المستخدمون، الأدوار، الفروع، العملاء، الأصناف، الفواتير، المخزون، القيود، سجل المتجر | مستخدمو المتجر عبر الـ API فقط |

### 4.2 لماذا هذا التصميم؟

1. **عزل حقيقي:** لا يوجد جدول فيه بيانات متجرين. خطأ في فلتر لا يمكنه تسريب بيانات متجر آخر لأن **الاتصال نفسه بقاعدة مختلفة**.
2. **فصل الفئة كمنتج مستقل:** لفصل "الكافيهات" مثلاً: انقل `hub_cafe` وقواعد `t_cf_*` إلى سيرفر جديد — بلا فك بيانات مختلطة.
3. **التوسع:** كل Hub وكل متجر يُنقل لسيرفر Postgres آخر بتغيير `server_key` (اسم منطقي يقابل متغير بيئة `DATABASE_URL_<KEY>`).
4. **العمليات:** نسخ/استعادة/تصدير/حذف متجر = قاعدة واحدة.

### 4.3 ضمانات العزل المنفّذة

| الضمان | التنفيذ | الدليل |
|---|---|---|
| قاعدة لكل متجر | `server/db/topology.ts` | 🧪 `server/isolation.test.ts` (10 حالات) |
| التحقق من هوية القاعدة قبل فتحها | جدول `tenant_info` داخل كل قاعدة يُطابق مع المتجر المطلوب | 🧪 `platform.test.ts` |
| منع الكتابة في متجر خطأ عند فتح متجرين في تبويبين | كل تبويب يرسل `X-Expect-Session` ← `409 SESSION_CHANGED` بلا تنفيذ | 🧪 `sessionIsolation.test.ts` |
| مسح بقايا متجر سابق على متصفح مشترك | مسح التخزين المحلي والسلة والطلبات المعلّقة مع كل دخول/خروج | `services/web/webBridge.ts` |
| أسماء قواعد آمنة | `<prefix>t_<v>_<12 hex>` لا تحتوي مدخلات مستخدم + `assertSafeIdentifier` | `server/db/identifiers.ts` |
| لا كلمات مرور سيرفرات في القواعد | تُخزَّن `server_key` فقط، والرابط في متغير بيئة | `server/config.ts` |
| فصل جلسة المتجر عن جلسة المنصة | مفاتيح توقيع و`aud` مختلفة، وكوكي مختلف (`erp_session` / `erp_platform`) | `server/auth/tokens.ts` |

### 4.4 دورة حياة متجر جديد (Provisioning)

```mermaid
sequenceDiagram
    participant SA as السوبر أدمن
    participant API
    participant DIR as platform_directory
    participant HUB as hub_<vertical>
    participant PG as Postgres
    participant T as t_<vertical>_<id>
    SA->>API: POST /api/platform/tenants {vertical, slug, name, plan, owner}
    API->>DIR: حجز رمز المتجر (فريد)
    API->>HUB: tenants + tenant_databases (status=provisioning)
    API->>PG: CREATE DATABASE
    API->>T: تطبيق migrations
    API->>T: seed: أدوار الفئة + المالك (scrypt) + الإعدادات (SAR / 15%)
    API->>HUB: status=ready · trial | active
    API-->>SA: 201 + بيانات المتجر
```

كل خطوة **idempotent**؛ أي فشل يُسجَّل (`status=failed` + `last_error`) ويمكن إعادة المحاولة (`retry-provisioning`) بلا ضرر.

### 4.5 الـ Migrations

- ثلاث مجموعات مستقلة: `directory` · `hub` · `tenant` (`server/db/migrations/`).
- كل قاعدة فيها `schema_migrations(id, checksum)`؛ كل migration داخل transaction؛ **تعديل migration مطبّقة سابقاً = خطأ checksum**.
- عند كل تشغيل للـ API تُرحَّل كل القواعد تلقائياً قبل استقبال الطلبات (D-12)؛ فشل متجر لا يوقف الباقي.

---

## 5. الفئات (Verticals)

المصدر: `core/tenancy/tenancy.ts` (`VERTICALS`).

| | 🛒 **سوبر ماركت** | 🍽️ **مطعم** | ☕ **كافيه** |
|---|---|---|---|
| المعرّف | `supermarket` | `restaurant` | `cafe` |
| وضع البيع (`posMode`) | `retail` | `table-service` | `quick-service` |
| الأدوار الافتراضية | مالك، مدير فرع، كاشير، محاسب، أمين مخزن، مسؤول مشتريات | + ويتر، شيف | مالك، مدير فرع، كاشير، **باريستا**، محاسب، أمين مخزن |
| ما يميّزها | باركود وملصقات الميزان، أصناف بالوزن، تواريخ الصلاحية، فريق المبيعات، المبيعات المتنقلة | الطاولات (حساب مفتوح، تقسيم، دمج، نقل)، المطبخ، الوصفات والتصنيع | الطاولات والمطبخ والوصفات |

> ⚠️ `posMode` محفوظ في إعدادات المتجر لكن **شاشة البيع حالياً واحدة للكل** — لا يوجد كود في الواجهة يقرأه بعد.

### الموديولات الافتراضية لكل فئة

| الموديول | سوبر ماركت | مطعم | كافيه |
|---|:-:|:-:|:-:|
| الأساسية (لوحة التحكم، البيانات الأساسية، الفواتير، المخزون، نقطة البيع، الإعدادات) | ✅ | ✅ | ✅ |
| العملاء، الموردون، الخزينة، المحاسبة، الموارد البشرية، التقارير، العروض | ✅ | ✅ | ✅ |
| التصنيع والوصفات | — | ✅ | ✅ |
| الطاولات والصالة | — | ✅ | ✅ |
| المطبخ | — | ✅ | ✅ |
| فريق المبيعات، المبيعات المتنقلة، بيع التجزئة (باركود وميزان)، الصلاحية | ✅ | — | — |
| مخطط: الطلبات الإلكترونية، الولاء | ✅ | ✅ (ولاء) | ✅ (ولاء) |
| مخطط: التوصيل، الحجوزات، الإضافات | — | ✅ | ✅ (إضافات) |
| مخطط: شاشة عرض الطلبات | — | — | ✅ |

---

## 6. الموديولات (Modules)

### 6.1 سجل الموديولات — مصدر الحقيقة الوحيد

الملف: `core/modules/registry.ts`. كل موديول يُعرَّف مرة واحدة (`ModuleManifest`)، ومنه تُولَّد تلقائياً:

- **القائمة الجانبية** (`core/modules/navigation.ts`)
- **حماية المسارات** في الواجهة
- **مصفوفة الصلاحيات** في شاشة الأدوار
- **فرض الصلاحيات** في السيرفر

```ts
interface ModuleManifest {
  id: string;                 // 'pos', 'inventory', …
  group: NavGroupId;          // مجموعة القائمة
  verticals: Vertical[];      // الفئات المسموح لها
  core?: boolean;             // أساسي: لا يمكن إيقافه
  platform?: boolean;         // للمنصة فقط (لا يدخل أي متجر)
  status?: 'active' | 'planned';
  requires?: string[];        // اعتماديات (مثلاً tables يحتاج pos)
  resources: ResourceDef[];   // ما تُمنح عليه الصلاحيات
  pages: PageDef[];           // الصفحات ومسار كل منها
}
```

### 6.2 كيف تُحسب موديولات متجر؟ (`effectiveModules`)

```
الموديولات الفعلية = الأساسية
                  ∪ (الافتراضية للفئة ∩ الخطة)
                  ∪ ما فتحه السوبر أدمن يدوياً
                  − ما قفله السوبر أدمن يدوياً (عدا الأساسية)
                  − موديولات المنصة والمخططة
                  − أي موديول اعتمادياته غير متوفرة (تكرار حتى الاستقرار)
```

### 6.3 مجموعات القائمة

| الترتيب | المجموعة | المعرّف |
|:-:|---|---|
| 0 | الرئيسية | `overview` |
| 1 | البيانات الأساسية | `basicData` |
| 2 | العمليات التجارية | `operations` |
| 3 | المخزون والتصنيع | `inventory` |
| 4 | المبيعات | `sales` |
| 5 | المالية | `finance` |
| 6 | الموارد البشرية | `hr` |
| 7 | النظام | `system` |
| 8 | المنصة | `platform` |

### 6.4 الموديولات المفعّلة (20)

> 🔒 = أساسي (لا يُوقف) · الفئات: **ك** = الكل، **غ** = مطعم + كافيه، **س** = سوبر ماركت

| # | الموديول | المعرّف | المجموعة | الفئات | يعتمد على | أهم الموارد |
|:-:|---|---|---|:-:|---|---|
| 1 | 🔒 لوحة التحكم | `dashboard` | الرئيسية | ك | — | `dashboard` |
| 2 | 🔒 البيانات الأساسية | `basic-data` | البيانات الأساسية | ك | — | `customers`, `suppliers`, `branches`, `categories`, `items`, `price_lists`, `banks`, `agents` |
| 3 | إدارة العملاء | `customers` | العمليات | ك | basic-data | `customer_receipts`, `customer_accounts`, `customer_pricing`, `customer_discounts` |
| 4 | إدارة الموردين | `suppliers` | العمليات | ك | basic-data | `supplier_payments`, `supplier_accounts`, `supplier_discounts` |
| 5 | 🔒 الفواتير | `invoices` | العمليات | ك | — | `sales_invoices`, `purchase_invoices`, `sales_returns`, `purchase_returns`, `invoice_reports`, `deleted_invoices` |
| 6 | 🔒 المخزون | `inventory` | المخزون | ك | — | `stock_balances`, `stock_movements`, `stock_orders`, `stock_counts`, `stock_shortage`, `barcodes`, `item_profits`, `warehouses` |
| 7 | التصنيع والوصفات | `manufacturing` | المخزون | ك | inventory | `bom`, `manufacturing_orders`, `manufacturing_movement` |
| 8 | تواريخ الصلاحية والدفعات | `expiry` | المخزون | س | inventory | `batches` |
| 9 | 🔒 نقطة البيع والكاشير | `pos` | المبيعات | ك | — | `pos`, `shifts`, `pos_reports` |
| 10 | الطاولات والصالة | `tables` | المبيعات | غ | pos | `tables` |
| 11 | المطبخ | `kitchen` | المبيعات | غ | pos | `kitchen` |
| 12 | بيع التجزئة (باركود وميزان) | `retail-pos` | المبيعات | س | pos | `held_carts`, `scale_barcodes` |
| 13 | العروض والخصومات | `promotions` | المبيعات | ك | — | `promotions` |
| 14 | فريق المبيعات | `sales-team` | المبيعات | س | — | `sales_team_dashboard`, `agent_targets`, `commissions` |
| 15 | المبيعات المتنقلة | `mobile-sales` | المبيعات | س | inventory | `vehicles`, `vehicle_inventory`, `mobile_operations`, `mobile_routes`, `settlements` |
| 16 | الخزينة والبنوك | `treasury` | المالية | ك | — | `cash`, `daily_journal`, `monthly_profits`, `installments`, `transfers`, `bank_statements`, `reconciliation`, `checks`, `treasury` |
| 17 | الحسابات العامة | `accounting` | المالية | ك | — | `chart_of_accounts`, `journal_entries`, `general_ledger`, `cost_centers`, `fixed_assets`, `financial_statements`, `accounting_periods` |
| 18 | التقارير | `reports` | المالية | ك | — | `reports` |
| 19 | الموارد البشرية | `hr` | الموارد البشرية | ك | — | `employees`, `attendance`, `payroll`, `loans` |
| 20 | 🔒 الإعدادات | `settings` | النظام | ك | — | `users`, `roles`, `system_settings`, `data_import`, `audit_log`, `backup` |

بالإضافة إلى موديول **`platform`** (لوحة المنصة) وهو خاص بالسوبر أدمن ولا يدخل أي متجر.

### 6.5 الموديولات المخططة (6) — مسجّلة للخطط والصلاحيات، بلا صفحات بعد

| الموديول | المعرّف | الفئات | يعتمد على |
|---|---|---|---|
| الطلبات الإلكترونية والمتجر | `online-orders` | الكل | pos |
| التوصيل | `delivery` | مطعم، كافيه | pos |
| الحجوزات | `reservations` | مطعم | tables |
| الإضافات والتخصيص | `modifiers` | مطعم، كافيه | basic-data |
| شاشة عرض الطلبات | `order-display` | كافيه | pos |
| برنامج الولاء | `loyalty` | الكل | basic-data |

> ملاحظة: محرر الإضافات موجود فعلياً داخل نموذج الصنف (منذ 2026-12-11)، لكن موديول `modifiers` المستقل ما زال مخططاً.

---

## 7. الصفحات والمسارات

التوجيه بـ `HashRouter` (الروابط بشكل `/#/path`). كل صفحة تُحمَّل بـ `React.lazy` (chunk منفصل) وداخل `ErrorBoundary` حتى لا يُسقط خطأ صفحة التطبيق كله.

### 7.1 نقاط الدخول الرئيسية

| المسار | الوصف | الحماية |
|---|---|---|
| `/#/login` | تسجيل دخول المتجر (رمز المتجر + المستخدم + كلمة المرور) | عام |
| `/#/platform/*` | **لوحة السوبر أدمن** (`pages/platform/PlatformApp.tsx`) — في وضع الويب فقط | جلسة منصة + TOTP اختياري |
| `/#/pos` | شاشة الكاشير — **ملء الشاشة خارج الـ Layout** | جلسة متجر + `pos` |
| `/#/` | لوحة التحكم داخل الـ Layout (قائمة جانبية + رأس) | جلسة متجر + `dashboard` |
| `/#/super-admin/*` | لوحة إدارة قديمة (Mock) — مستبدلة بـ `/#/platform` | محمية بموديول `platform` |

### 7.2 خريطة الصفحات حسب الموديول

<details open>
<summary><b>الرئيسية والبيانات الأساسية</b></summary>

| المسار | الصفحة | المورد |
|---|---|---|
| `/` | لوحة التحكم | `dashboard` |
| `/presentation` | عن النظام | (أي مستخدم) |
| `/basic-data/customers` | دليل العملاء | `customers` |
| `/basic-data/suppliers` | دليل الموردين | `suppliers` |
| `/basic-data/branches` | الفروع والمخازن | `branches` |
| `/basic-data/categories` | أقسام وفئات الأصناف | `categories` |
| `/basic-data/items` | قائمة الأصناف | `items` |
| `/basic-data/price-lists` | قوائم الأسعار | `price_lists` |
| `/basic-data/banks` | الحسابات البنكية | `banks` |
| `/basic-data/agents` | مندوبو المبيعات | `agents` |

في وضع الويب: العملاء والموردون والفئات (والأصناف للسوبر ماركت) تُعرض بشاشات `EntityPage` الديناميكية المرتبطة بالـ API المكتوب.
</details>

<details>
<summary><b>العملاء والموردون والفواتير</b></summary>

| المسار | الصفحة | المورد |
|---|---|---|
| `/customers/receipts` | تحصيلات العملاء | `customer_receipts` |
| `/customers/accounts` | كشف حساب العملاء | `customer_accounts` |
| `/customers/pricing` | أسعار خاصة للعملاء | `customer_pricing` |
| `/customers/discounts` | خصومات العملاء | `customer_discounts` |
| `/suppliers/payments` | مدفوعات الموردين | `supplier_payments` |
| `/suppliers/accounts` | كشف حساب الموردين | `supplier_accounts` |
| `/suppliers/discounts` | خصومات الموردين | `supplier_discounts` |
| `/invoices/sales` | فواتير المبيعات | `sales_invoices` |
| `/invoices/purchases` | فواتير المشتريات | `purchase_invoices` |
| `/invoices/sales-returns` | مرتجعات المبيعات | `sales_returns` |
| `/invoices/purchase-returns` | مرتجعات المشتريات | `purchase_returns` |
| `/invoices/reports` | تقارير الفواتير | `invoice_reports` |
| `/invoices/deleted` | الفواتير المحذوفة | `deleted_invoices` |
</details>

<details>
<summary><b>المخزون والتصنيع</b></summary>

| المسار | الصفحة | المورد |
|---|---|---|
| `/inventory/balances` | أرصدة المخزون | `stock_balances` |
| `/inventory/movement` | حركة المخزون | `stock_movements` |
| `/inventory/orders` | أذونات الصرف والإضافة | `stock_orders` |
| `/inventory/count` | جرد المخزون | `stock_counts` |
| `/inventory/shortage` | نواقص المخزون | `stock_shortage` |
| `/inventory/barcode` | طباعة الباركود | `barcodes` |
| `/inventory/profits` | أرباح الأصناف | `item_profits` |
| `/inventory/expiry` | تواريخ الصلاحية (سوبر ماركت) | `batches` |
| `/manufacturing/bom` | مكونات التصنيع والوصفات | `bom` |
| `/manufacturing/orders` | أوامر الإنتاج والتصنيع | `manufacturing_orders` |
| `/manufacturing/movement` | حركة خامات التصنيع | `manufacturing_movement` |
</details>

<details>
<summary><b>المبيعات ونقطة البيع</b></summary>

| المسار | الصفحة | المورد |
|---|---|---|
| `/pos` | شاشة الكاشير | `pos` |
| `/pos/shifts` | الورديات وتقفيل الكاشير | `shifts` |
| `/pos/reports` | تقارير الكاشير | `pos_reports` |
| `/pos/tables` | الطاولات والصالة (مطعم/كافيه) | `tables` |
| `/pos/kitchen` | شاشة طلبات المطبخ (مطعم/كافيه) | `kitchen` |
| `/pos/promotions` | العروض والخصومات | `promotions` |
| `/sales-team/dashboard` | متابعة المبيعات | `sales_team_dashboard` |
| `/sales-team/targets` | أهداف المندوبين | `agent_targets` |
| `/sales-team/commissions` | العمولات والأداء | `commissions` |
| `/mobile-sales/vehicles` | سيارات التوزيع | `vehicles` |
| `/mobile-sales/inventory` | مخزون السيارات | `vehicle_inventory` |
| `/mobile-sales/operations` | زيارات المندوبين | `mobile_operations` |
| `/mobile-sales/routes` | خطوط السير | `mobile_routes` |
| `/mobile-sales/settlements` | تسويات العهدة | `settlements` |
</details>

<details>
<summary><b>المالية والموارد البشرية والإعدادات</b></summary>

| المسار | الصفحة | المورد |
|---|---|---|
| `/treasury/cash` | الخزينة والنقدية | `cash` |
| `/treasury/daily` | حركة الخزينة اليومية | `daily_journal` |
| `/treasury/monthly-profits` | الأرباح الشهرية | `monthly_profits` |
| `/treasury/installments` | الأقساط والتحصيل | `installments` |
| `/treasury/transfers` | تحويلات بين الخزائن | `transfers` |
| `/treasury/bank-statements` | كشوف حساب البنوك | `bank_statements` |
| `/treasury/reconciliation` | مطابقة الحسابات البنكية | `reconciliation` |
| `/treasury/checks` | الشيكات والأوراق المالية | `checks` |
| `/accounting/chart` | دليل الحسابات | `chart_of_accounts` |
| `/accounting/journal` | القيود المحاسبية | `journal_entries` |
| `/accounting/ledger` | دفتر الأستاذ العام | `general_ledger` |
| `/accounting/cost-centers` | مراكز التكلفة | `cost_centers` |
| `/accounting/fixed-assets` | الأصول الثابتة | `fixed_assets` |
| `/accounting/trial-balance` | ميزان المراجعة | `financial_statements` |
| `/accounting/balance-sheet` | الميزانية العمومية | `financial_statements` |
| `/accounting/income-statement` | قائمة الدخل والأرباح | `financial_statements` |
| `/hr/employees` | شؤون الموظفين | `employees` |
| `/hr/attendance` | الحضور والانصراف | `attendance` |
| `/hr/payroll` | الرواتب والأجور | `payroll` |
| `/hr/loans` | سلف الموظفين | `loans` |
| `/settings/users` | المستخدمون والصلاحيات | `users` |
| `/settings/system` | إعدادات المنشأة والنظام | `system_settings` |
| `/settings/import` | استيراد البيانات | `data_import` |
| `/settings/audit` | سجل النشاط والمراجعة | `audit_log` |
| `/settings/backup` | النسخ الاحتياطي والاستعادة | `backup` |
</details>

**مسارات قديمة مخفية** (تعمل كأسماء بديلة ولا تظهر في القائمة): `/menu`, `/categories`, `/sales`, `/purchases`, `/inventory`, `/warehouses`, `/shifts`, `/tables`, `/kitchen`, `/treasury`, `/employees`, `/reports`, `/settings`.

**مطابقة المسار:** `findPage()` تختار **أطول مسار مطابق** (`/pos/kitchen` يتغلب على `/pos`).

### 7.3 لوحة السوبر أدمن (`/#/platform`)

| الشاشة | ما تفعله |
|---|---|
| الفئات | عدد المتاجر بكل حالة لكل فئة + الخطط |
| المتاجر | قائمة كل المتاجر عبر كل الـ Hubs مع حالة قواعدها، بحث وفلترة |
| إنشاء متجر | الفئة، الرمز، الاسم، الخطة، فترة التجربة، بيانات المالك |
| تفاصيل متجر | الحالة (تفعيل/إيقاف/إلغاء)، الخطة، فتح/قفل الموديولات، تمديد التجربة، كلمة مرور مؤقتة للمالك، الاستخدام، النسخ الاحتياطي، إعادة الإنشاء |
| المشرفون | إضافة/إيقاف مشرفي المنصة، إعادة ضبط التحقق بخطوتين لمشرف آخر |
| حسابي | تغيير كلمة المرور، تفعيل/إلغاء التحقق بخطوتين (TOTP + 10 رموز استرداد) |
| السجل | آخر عمليات المنصة مع اسم المشرف |

---

## 8. البوابات وطبقات الحماية

كل طلب يمر بسلسلة بوابات؛ **فشل أي بوابة يوقف الطلب**.

### 8.1 بوابات الواجهة

```mermaid
flowchart LR
    U["المستخدم يفتح مسار"] --> G1{"مسجّل دخول؟"}
    G1 -- لا --> L["/login"]
    G1 -- نعم --> G2{"تغيير كلمة مرور إجباري؟"}
    G2 -- نعم --> L
    G2 -- لا --> G3{"الموديول مفعّل +<br/>صلاحية view على المورد؟"}
    G3 -- لا --> H["تحويل لأول صفحة مسموحة<br/>أو «لا توجد شاشات متاحة»"]
    G3 -- نعم --> G4["WebSessionGate<br/>(وضع الويب)"]
    G4 --> D["DataProvider ← الصفحة"]
```

| البوابة | الملف | الدور |
|---|---|---|
| `ProtectedRoute` | `App.tsx` | الدخول + تغيير كلمة المرور الإجباري + صلاحية المسار (`canAccessPath`) |
| `usePermissions` | `security/usePermissions.ts` | يبني الصلاحيات من رد `/api/me` (ويب) أو الدور المحلي (مكتب) |
| `WebSessionGate` | `components/web/WebSessionGate.tsx` | يضمن جلسة ويب صالحة ويربط التبويب بها |
| `DataProvider` | `context/DataContext.tsx` | لا يُحمَّل إلا بعد الدخول (يمنع تحميل/حفظ بيانات قديمة قبل الجلسة) |
| القائمة الجانبية | `core/modules/navigation.ts` | تعرض فقط ما يملك المستخدم صلاحيته في الموديولات المفعّلة |

### 8.2 بوابات السيرفر (مسار طلب نموذجي `PATCH /api/data/items/:id`)

```mermaid
flowchart TB
    R["الطلب"] --> B1["① requestId + helmet + حد 256KB"]
    B1 --> B2["② فحص Origin/Referer للطلبات المعدِّلة (CSRF)"]
    B2 --> B3["③ rate limit مشترك (الدخول/كلمة المرور/النسخ)"]
    B3 --> B4["④ requireTenant: التحقق من JWT"]
    B4 --> B5["⑤ حالة المتجر في الـ Hub<br/>(موقوف؟ ملغي؟ تجربة منتهية؟ متأخر؟)"]
    B5 --> B6["⑥ المستخدم نشط؟ session_version مطابق؟<br/>X-Expect-Session مطابق؟"]
    B6 --> B7["⑦ تغيير كلمة مرور معلّق؟ ← 403"]
    B7 --> B8["⑧ الموديول مفعّل للمتجر؟ ← MODULE_DISABLED"]
    B8 --> B9["⑨ can(action) مع نطاق السجل (own/branch/all)"]
    B9 --> B10["⑩ guardWrite: الحقول المسموح كتابتها + الحقول المحمية"]
    B10 --> B11["⑪ validateRecord (نفس قواعد الواجهة)"]
    B11 --> B12["⑫ UPDATE … WHERE version = n ← audit_log"]
    B12 --> B13["⑬ projectRecord: إخفاء الحقول الممنوعة في الرد"]
```

### 8.3 ملخص الضوابط الأمنية

| التهديد | الضابط |
|---|---|
| تسرب بين المتاجر | قاعدة لكل متجر + فحص `tenant_info` |
| تجاوز الصلاحيات / IDOR | محرك صلاحيات في السيرفر، UUID، السجل خارج النطاق = 404 |
| Mass assignment | whitelist من تعريف الكيان، حقول محمية، رفض الحقول المجهولة و`__proto__` |
| SQL injection | parameters دائماً، المعرّفات من whitelist فقط |
| سرقة الجلسة | JWT في كوكي `HttpOnly; SameSite=Strict; Secure` — لا localStorage |
| CSRF | SameSite=Strict + فحص `Origin` |
| تخمين كلمات المرور | scrypt مملّح، قفل بعد 5 محاولات لمدة 15 دقيقة، رسالة فشل موحّدة + hash وهمي |
| جلسات بعد الإيقاف | `session_version` + حالة المتجر تُفحص في **كل** طلب |
| حساب السوبر أدمن | تحقق بخطوتين TOTP (السر مختوم AES-256-GCM)، رموز استرداد SHA-256 |
| تزوير التوكن | `HS256` فقط |
| فقدان البيانات | نسخ احتياطي آلي لكل قاعدة + sha256 + تدوير، استعادة مختبرة |
| أسرار في الكود | كل الأسرار من متغيرات البيئة، لا كلمات مرور افتراضية |
| Electron | `contextIsolation`، بلا `nodeIntegration`، `sandbox`، preload محدود، CSP |
| XSS في الطباعة | `escapeHtml` في كل قوالب الطباعة |

### 8.4 بوابات الجودة (للتطوير)

كل مرحلة في الـ Roadmap لها **"بوابة خروج"** لا يُنتقل بعدها إلا بنجاح: `npx tsc --noEmit` = 0 · `npm run build` ناجح · `npm test` ناجح · تحديث `ROADMAP.md` و`CHANGELOG.md`.

---

## 9. نظام الصلاحيات والأدوار

الكود: `core/permissions/engine.ts` · القوالب: `core/roles/templates.ts`.

### 9.1 المفاهيم

| المفهوم | القيم |
|---|---|
| **المورد (Resource)** | أي مورد مسجّل في سجل الموديولات (`items`, `pos`, `journal_entries`…) |
| **الفعل (Action)** | `view` · `create` · `update` · `delete` · `export` · `print` · `approve` · `void` · `refund` · `discount` · `price_override` · `manage` |
| **النطاق (Scope)** | `own` (سجلاتي) < `branch` (فرعي) < `all` (الكل) |
| **وصول الحقل** | `hidden` · `read` · `write` |
| **الدور** | مجموعة grants + قواعد حقول؛ قوالب النظام تُنسخ لكل متجر ويمكن تعديلها |
| **Superuser** | المالك داخل متجره فقط (لا علاقة له بالسوبر أدمن) |

### 9.2 القواعد الذهبية

1. **الرفض هو الافتراضي** — لا صلاحية بلا grant صريح.
2. **دمج الأدوار: الأوسع يفوز** (في النطاق والحقل).
3. **قاعدة الحقل لا توسّع الصلاحية:** `write` على حقل لمستخدم عنده `view` فقط ⇒ `read`.
4. **الحقول المحمية** (`id`, `version`, `balance`, `stock`, `createdBy`…) لا تُكتب من أي طلب حتى للمالك.
5. **السجل خارج النطاق = غير موجود** (404 وليس 403).
6. **الموديول المعطّل** يرفض كل موارده قبل فحص الدور.
7. **منع التصعيد:** لا يمكنك منح صلاحية/نطاق/حقل أوسع مما تملكه، ولا تعديل دورك أو إيقاف نفسك، وحساب المالك لا يعدّله إلا المالك.

### 9.3 من يقرر ماذا؟

```mermaid
flowchart LR
    SA["السوبر أدمن"] -->|"الخطة + فتح/قفل الموديولات"| MODS["موديولات المتجر"]
    OWNER["مالك المتجر"] -->|"الأدوار والصلاحيات<br/>(داخل الموديولات المفتوحة)"| ROLES["أدوار المتجر"]
    MODS --> ACCESS{"وصول المستخدم"}
    ROLES --> ACCESS
```

### 9.4 قوالب الأدوار الجاهزة

| الدور | المعرّف | أهم الصلاحيات | قيود الحقول |
|---|---|---|---|
| المالك | `owner` | كل شيء (superuser) | — |
| مدير فرع | `branch_manager` | البيانات الأساسية (بدون حذف)، البيع والفواتير والمخزون والتصنيع **على مستوى الفرع**، الموظفين والحضور، عرض السجل والتقارير | — |
| كاشير | `cashier` | البيع والطباعة، وردياته وفواتيره **فقط** (`own`)، إضافة عملاء، الطاولات | يخفي التكلفة وسعر الشراء؛ حد الائتمان قراءة فقط |
| ويتر | `waiter` | البيع (`own`)، الطاولات، عرض المطبخ والأصناف | يخفي التكلفة |
| شيف | `chef` | المطبخ كاملاً، عرض الوصفات والأرصدة والأصناف | يخفي التكلفة |
| باريستا | `barista` | المطبخ، البيع (`own`)، الطاولات | يخفي التكلفة |
| محاسب | `accountant` | كل المالية والخزينة والمحاسبة، المقبوضات والمدفوعات، الرواتب والسلف، عرض الفواتير | — |
| أمين مخزن | `inventory_manager` | كل المخزون والتصنيع والأصناف والفئات، عرض المشتريات والموردين | — |
| مسؤول مشتريات | `purchasing_officer` | فواتير ومرتجعات الشراء، الموردين، إنشاء مدفوعات، عرض الأرصدة والنواقص | — |

شاشة **المستخدمين والأدوار** (`/settings/users`) تعرض مصفوفة صلاحيات كاملة: مورد × فعل × نطاق، مع قواعد الحقول.

---

## 10. الخطط والاشتراكات

المصدر: `core/tenancy/tenancy.ts` (`DEFAULT_PLANS`).

| الخطة | الموديولات | المستخدمون | الفروع | الأجهزة | الأصناف |
|---|---|:-:|:-:|:-:|:-:|
| **تجريبي** `trial` | الكل | 3 | 1 | 1 | 200 |
| **أساسي** `basic` | بدون الخزينة/المحاسبة/HR/التصنيع/العروض | 5 | 1 | 2 | 1,000 |
| **احترافي** `pro` | الكل عدا فريق المبيعات والمبيعات المتنقلة | 20 | 3 | 10 | 20,000 |
| **مؤسسي** `enterprise` | الكل | ∞ | ∞ | ∞ | ∞ |

### حالات المتجر

| الحالة | السماح بالعمل | رمز الرفض |
|---|:-:|---|
| `active` | ✅ | — |
| `trial` (قبل الانتهاء) | ✅ (مع عدد الأيام المتبقية) | — |
| `trial` (بعد الانتهاء) | ❌ | `TENANT_TRIAL_EXPIRED` |
| `suspended` | ❌ | `TENANT_SUSPENDED` |
| `cancelled` | ❌ | `TENANT_CANCELLED` |
| `past_due` | ❌ | `TENANT_PAST_DUE` |

- الحالة تُفحص **عند الدخول ومع كل طلب**.
- الموديولات المقفولة بالخطة **ممنوعة من السيرفر** (`MODULE_DISABLED`).
- حدود المستخدمين والفروع **مفروضة** (`PLAN_LIMIT`). ⚠️ حدود الأجهزة والأصناف **غير مفروضة بعد**.
- تغيير الخطة من السوبر أدمن فقط — **لا يوجد شراء ذاتي ولا بوابة دفع**.

---

## 11. طبقة البيانات

### 11.1 ثلاث طرق للحفظ (حالة انتقالية)

المشروع في منتصف نقل الشاشات القديمة إلى API مكتوب (نمط **Strangler** — ADR-0008):

| الطريقة | ماذا يُحفظ بها | الملفات |
|---|---|---|
| **① جداول حقيقية + API مكتوب** `/api/data/:resource` | العملاء، الموردون، الأصناف، الفئات، العروض، الدفعات (الصلاحية) | `server/entities/crud.ts`, `core/forms/entities.ts` |
| **② الجسر** `/api/bridge/*` | الطلبات/الفواتير، المخزون، حركات المخزون، الخزينة، الطاولات، الموظفين، المشتريات، الورديات… كـ JSON داخل قاعدة المتجر (`bridge_records`) | `core/bridge/collections.ts`, `server/bridge/service.ts` |
| **③ مخزن مفاتيح** `/api/bridge/kv` | شاشات قديمة: دليل الحسابات، القيود، الأصول الثابتة، مراكز التكلفة، العدادات | `utils/kvBridge.ts`, `services/web/webBridge.ts` |

```mermaid
flowchart LR
    subgraph UI["الواجهة"]
        EP["EntityPage<br/>(شاشات جديدة)"]
        DC["DataContext<br/>(شاشات قديمة)"]
        LS["localStorage<br/>(شاشات أقدم)"]
    end
    EP -->|"/api/data"| TYPED[("جداول مكتوبة<br/>customers · items · …")]
    DC -->|"/api/bridge/sync"| BR[("bridge_records")]
    LS -->|"/api/bridge/kv"| KV[("bridge_kv")]
    BR -. "الجسر يقرأ ويكتب الجداول المكتوبة<br/>للمجموعات المنقولة" .-> TYPED
```

### 11.2 صلاحيات الجسر وحمايته (تحديث 2026-12-15)

كل مجموعة في الجسر لها قائمة موارد للقراءة وقائمة للكتابة (`BRIDGE_COLLECTIONS`). مثال: مجموعة `orders` يقرأها من يملك `view` على البيع أو المطبخ أو الطاولات أو التقارير…، ويكتبها البيع والمطبخ والطاولات فقط.
- **حماية `kv` والمزامنة (2026-12-15):** أُغلقت ثغرة `canWriteKv` باعتماد الرفض الافتراضي (default-deny)، وتُدمج مفاتيح `kvSet` ذرياً باستخدام قفل `FOR UPDATE` في Postgres، مع عزل مبدئي حسب الفرع (`branchId`) في `server/bridge/service.ts`، وتنبيه انقطاع الشبكة وإعادة الإرسال في `services/web/webBridge.ts`، وتمرير `creditLimit` في `typedCollections.ts`. الصلاحية على الجسر ما زالت **على مستوى المجموعة** للعمليات القديمة حتى استكمال نقل الفواتير والمخزون.

### 11.3 جداول قاعدة المتجر (الطبقة 2)

| المجال | الجداول |
|---|---|
| الهوية | `tenant_info` |
| المستخدمون والصلاحيات | `users`, `roles`, `role_grants`, `role_field_rules`, `user_roles`, `user_branches`, `branches` |
| الإعدادات والتدقيق | `settings`, `audit_log` |
| البيانات المكتوبة | `customers`, `suppliers`, `categories`, `items`, `promotions`, `batches` |
| الجسر | `bridge_records`, `bridge_tombstones`, `bridge_values`, `bridge_kv` |

**قواعد عامة:** المبالغ بالهللة (أعداد صحيحة)، حذف منطقي (`deleted_at`)، تحكم بالتزامن (`version` ← `409 VERSION_CONFLICT`)، كل كتابة في `audit_log`.

### 11.4 نسخة سطح المكتب (SQLite v1–v3)

SQLite عبر `better-sqlite3` في الـ main process، migrations بـ `PRAGMA user_version` (**الإصدارات v1، v2، v3** المضافة في 2026-12-15 لحفظ الحقول المالية والمرتجعات والطاولات والأصناف الموزونة وحقول الدفع المقسّم و`branchId` والرقم الضريبي)، مزامنة diff-sync داخل transaction (D-01)، الموديولات القديمة في `kv_store` (D-02)، نسخ تلقائي (`VACUUM INTO`) مع تدوير 10 نسخ.

---

## 12. المنطق المالي والمحاسبي وZATCA

كل المنطق المالي في `services/` كدوال نقية مختبرة، **بالهللة** (لا أخطاء floating point).

| الملف | المسؤولية |
|---|---|
| `services/money.ts`, `totals.ts` | المبالغ بالهللة، المجاميع، الضريبة، الخدمة |
| `services/business.ts` | البيع (بما فيه الدفع المقسّم `cash` + `card` وحد الائتمان `creditLimit`)، الشراء (متوسط التكلفة المرجح `applyPurchaseCost`)، المرتجعات (`refundedVat` وتجميع الأسطر)، الإلغاء، عكس حركات الموارد البشرية والأصول (`revertHrCash` / `revertAssetPurchase`)، التحويل ← أثرها على المخزون والخزينة والقيود |
| `services/inventory.ts` | خصم المخزون حسب الوصفة، تحويل الوحدات (`g`/`kg`، `ml`/`l`)، ربط أصناف التصنيع `FG-*`، حركات المخزون، منع البيع بالسالب |
| `services/accounting/*` | دليل حسابات سعودي، قيود يومية تلقائية، الأستاذ، إقفال الفترات، إشعارات التحديث `subscribeLedger`، التقارير المالية (**إقرار ضريبة القيمة المضافة `vatReturnReport`**، **التدفقات النقدية `cashFlowStatement`**، **أعمار الديون `partyAgingReport`**، ميزان المراجعة، الدخل، الميزانية) |
| `services/numbering.ts` | ترقيم فواتير متسلسل |
| `services/orderCheck.ts` | **إعادة حساب الفاتورة في السيرفر** قبل الحفظ |
| `services/pricing.ts` | أسعار العملاء وقوائم الأسعار والخصومات |
| `services/pos/promotions.ts` | محرك العروض: نسبة %، مبلغ لكل وحدة/كيلو، اشترِ X واحصل على Y — أفضل عرض لكل سطر |
| `services/pos/barcode.ts` | قراءة باركود الميزان (PLU + وزن/سعر) وتوليد باركود **Code-128B** الفعلي بـ SVG في `PrintBarcode` |
| `services/pos/tableTabs.ts` | حساب الطاولة المفتوح: جولات، تقسيم، دمج، نقل، قسمة بالتساوي |
| `services/mobileSales.ts`, `salesTeam.ts` | السيارة = مخزن، التحميل = نقل، التسوية تُرحَّل؛ العمولات والأهداف ولوحة الفريق (`agentMonthSales`) |
| `services/zatca/*` | QR بصيغة TLV/Base64 ورسمه فعلياً بـ `QRCodeSVG` في قوالب الطباعة 80mm وA4 (B2B/B2C) + تقرير إقفال الوردية `printShiftZReport` + UBL XML (`InstructionNote` و`AllowanceCharge`) وسلسلة hash (تحضير المرحلة 2) |

### التدفق المتكامل للبيع

```mermaid
flowchart LR
    S["فاتورة بيع"] --> I["خصم المخزون<br/>(حسب الوصفة)"]
    S --> J["قيد يومية تلقائي<br/>(مبيعات + ضريبة + تكلفة)"]
    S --> T["حركة خزينة<br/>(نقدي) أو ذمة عميل (آجل)"]
    J --> TB["ميزان المراجعة<br/>متوازن دائماً"]
    S --> Q["QR ZATCA على الإيصال"]
```

> 🧪 property test: 40 بذرة × 60 عملية عشوائية ← ميزان المراجعة والميزانية متوازنان دائماً.

### ZATCA

| | الحالة |
|---|---|
| المرحلة 1 (QR مشفّر TLV + رسم `QRCodeSVG` في 80mm وA4 B2B/B2C) | ✅ منفّذة ومختبرة ومطبوعة فعلياً مع الرقم التسلسلي والتحقق من الرقم الضريبي |
| UBL XML (`InstructionNote` + `AllowanceCharge`) + سلسلة hash (`ICV/PIH`) + إقرار VAT | ✅ مولّدات جاهزة ومختبرة + تقرير `vatReturnReport` |
| المرحلة 2 (التوقيع XAdES-BES، C14N11، CSID، الربط مع Fatoora) | ❌ تحتاج بيانات اعتماد Sandbox — انظر `docs/ZATCA_STATUS.md` |

> ⚠️ **نقطة مهمة:** حساب المخزون والقيود والخزينة يتم حالياً **في المتصفح** (`services/business.ts`). السيرفر يعيد حساب **إجمالي الفاتورة والضريبة فقط** ويرفضها إن اختلفت، لكنه **لا يتحقق** من أرصدة المخزون أو القيود المرسلة. نقل هذا المنطق للسيرفر مخطط (R4).

---

## 13. واجهة الـ API

الأساس `/api` · JSON · المصادقة بكوكي (`erp_session` للمتجر، `erp_platform` للمنصة) أو `Authorization: Bearer`.

### 13.1 صيغة الخطأ الموحّدة

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "تحقق من البيانات المدخلة",
  "fields": { "vatNumber": "الرقم الضريبي: 15 رقماً يبدأ وينتهي بـ 3" }, "requestId": "…" } }
```

| HTTP | أبرز الرموز |
|:-:|---|
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS`, `TOTP_REQUIRED`, `TOTP_INVALID` |
| 403 | `FORBIDDEN`, `FIELD_FORBIDDEN`, `MODULE_DISABLED`, `ESCALATION`, `PLAN_LIMIT`, `PASSWORD_CHANGE_REQUIRED`, `TENANT_*` |
| 404 | `NOT_FOUND` (أو خارج نطاقك) |
| 409 | `VERSION_CONFLICT`, `SESSION_CHANGED`, `SLUG_TAKEN`, `ROLE_IN_USE`, `LAST_BRANCH` … |
| 422 | `VALIDATION_FAILED`, `UNKNOWN_FIELDS`, `WEAK_PASSWORD`, `INVALID_REFERENCE` |
| 423 | `ACCOUNT_LOCKED` (5 محاولات ← 15 دقيقة) |
| 429 | `RATE_LIMITED` |

### 13.2 مجموعات الـ Endpoints

| المجموعة | المسارات | الغرض |
|---|---|---|
| **المصادقة** | `POST /auth/login`, `/auth/logout`, `GET /me`, `POST /me/password` | دخول المتجر؛ `/me` يرجع المستخدم والمتجر والموديولات والصلاحيات والقائمة الجاهزة |
| **البيانات المكتوبة** | `GET/POST /data/:resource`, `GET/PATCH/DELETE /data/:resource/:id` | CRUD عام مع بحث وترقيم ونطاق وإخفاء حقول |
| **نقطة البيع** | `GET /pos/promotions` | العروض السارية اليوم |
| **إدارة المتجر** | `/admin/catalog`, `/admin/users`, `/admin/roles`, `/admin/branches`, `/admin/audit` | المستخدمون والأدوار والفروع والسجل — مع منع التصعيد |
| **الجسر** | `GET /bridge/state`, `POST /bridge/sync`, `GET /bridge/changes`, `/bridge/kv` | حفظ ومزامنة الشاشات القديمة بين الأجهزة |
| **المنصة** | `/platform/auth/login`, `/platform/tenants/*`, `/platform/admins/*`, `/platform/me/2fa/*`, `/platform/audit` | كل عمليات السوبر أدمن |
| **الصحة** | `GET /health` | فحص حي |

المرجع الكامل لكل endpoint: [`docs/api/README.md`](api/README.md).

---

## 14. الجاهزية والنواقص المعروفة

### 14.1 الجاهزية حسب الفئة

| الفئة | الحالة | الجاهز | الناقص قبل البيع كمنتج كامل |
|---|---|---|---|
| 🛒 سوبر ماركت | 🟦 جاهز للتجربة والتشغيل للمرحلة 1 | بيع بالباركود والميزان، `ensureRetailInventoryItem`، طباعة باركود Code-128B، أصناف بالوزن، عروض، دفع مقسّم، جرد أعمى للوردية وتقرير Z، دفعات الصلاحية، مرتجعات جزئية، مخزون ومشتريات (15% VAT وتكلفة مرجحة)، ZATCA QR في 80mm/A4 + إقرار الضريبة، صلاحيات حتى الحقل | ZATCA المرحلة 2 (Fatoora)، دورة `PO/GRN`، `GOSI/WPS SIF`، خصم الدفعات تلقائياً عند البيع، طابور أوفلاين PWA، الولاء والمتجر الإلكتروني، تجربة أجهزة POS حقيقية |
| 🍽️ مطعم | 🟦 جاهز للتجربة والتشغيل للمرحلة 1 | شاشة البيع بوضع `posMode`، صالة/تيك أواي/دليفري، طاولات بحساب مفتوح وتقسيم ودمج ونقل، المطبخ، الدفع المقسّم، تقرير Z والجرد الأعمى، المنيو، التصنيع (`FG-*` وتحويل الوحدات)، HR والمحاسبة وإقرار الضريبة | ZATCA المرحلة 2 (Fatoora)، الحجوزات، التوصيل كموديول، طابور أوفلاين PWA، `GOSI/WPS SIF` |
| ☕ كافيه | 🟦 جاهز للتجربة والتشغيل للمرحلة 1 | نفس شاشة المطعم بوضع `posMode` + الطاولات والمطبخ والعروض والدفع المقسّم والجرد الأعمى وإقرار الضريبة | ZATCA المرحلة 2 (Fatoora)، شاشة عرض الطلبات، الولاء، طابور أوفلاين PWA |

### 14.2 مراحل إعادة الهيكلة (R0–R11)

| المرحلة | الحالة |
|---|:-:|
| R0 الفهم والخطة | ✅ |
| R1 نواة المنصة (`core/`) | ✅ |
| R2 الصلاحيات الديناميكية في التطبيق | ✅ |
| R3 سيرفر الـ API | 🟦 |
| R4 نقل الصفحات للـ API المكتوب | 🟦 |
| R5 تعدد العملاء والقواعد | ✅ |
| R6 مكتبة الواجهة الديناميكية (`DataTable`, `EntityForm`, `EntityPage`) | 🟦 |
| R7 الفئات | 🟦 |
| R8 لوحة السوبر أدمن | ✅ |
| R9 Electron + أوفلاين | 🟦 |
| R10 الأمان الشامل | 🟦 |
| R11 الترحيل والإطلاق | ⬜ |

### 14.3 نواقص مثبتة

| # | الناقص | الأثر |
|:-:|---|---|
| 1 | السيرفر لا يتحقق من أرصدة المخزون والقيود المرسلة من المتصفح (الفواتير والضريبة تُفحص فقط، والجسر أُغلق بـ `canWriteKv` default-deny + `FOR UPDATE` + عزل مبدئي بـ `branchId`) | يعتمد المخزون والقيود على سلامة الواجهة حتى اكتمال R4 |
| 2 | دورة المشتريات المؤسسية الكاملة (`PO / GRN`) وملفات الالتزام (`GOSI / WPS SIF`) غير منفّذة بعد | مطلوب للمنشآت الأكبر |
| 3 | حدود الأجهزة والأصناف غير مفروضة | يمكن تجاوز الخطة |
| 4 | الحجوزات، التوصيل، الطلبات الإلكترونية، الولاء، شاشة الطلبات، وطابور الأوفلاين PWA غير منفّذة | ناقص حسب الفئة |
| 5 | الصلاحية (الدفعات) لا تُخصم تلقائياً عند البيع | سوبر ماركت |
| 6 | لا شراء ذاتي للخطة ولا بوابة دفع | التحصيل يدوي |
| 7 | لا اختبارات واجهة (React) ولا E2E | الاعتماد على الجولات اليدوية |
| 8 | حساب الطاولة على الجسر: جهازان يعدّلان نفس الطاولة لحظياً ← آخر حفظ يكسب | مطعم/كافيه |
| 9 | ZATCA المرحلة 2 (Fatoora CSID/XAdES-BES/Clearance) غير مربوطة | مطلوب للمنشآت المشمولة |
| 10 | المثبّت بلا توقيع رقمي ولا تحديث تلقائي ولم يُختبر على جهاز نظيف | توزيع سطح المكتب |

### 14.4 مستجدات المعمارية والجاهزية التجارية (2026-12-15)

أُنجزت جولتان شاملتان في 2026-12-15 لرفع الجاهزية التجارية والمعمارية:
1. **SQLite v2 & v3 والجسر الآمن:** ترقية مخطط SQLite (`database/migrations.js`) إلى v2 وv3 لحفظ الحقول المالية والمرتجعات والطاولات والموزونات والدفع المقسّم و`branchId` والرقم الضريبي؛ تأمين `server/bridge/service.ts` بـ `canWriteKv` (default-deny)، الدمج الذري بـ `FOR UPDATE` في `kvSet`، عزل `branchId`، وتمرير `creditLimit` في `typedCollections.ts`.
2. **توحيد الشاشات وحذف الوهميات:** إزالة `pages/admin/*` و`AdminLayout` والشاشات المكررة؛ تفعيل `ImportData` و`AuditLog` وربط `UserManagement` بـ `employees` + `saveEmployeeCredentials`؛ ربط `posMode` في `POS.tsx` وفحص صلاحية `void` في `Sales.tsx`.
3. **ZATCA والطباعة وتقرير Z:** رسم `QRCodeSVG` الفعلي في الإيصالات الحرارية 80mm وفواتير A4 (B2B/B2C) مع الرقم التسلسلي وتصحيح التفقيط العربي، إضافة `printShiftZReport` والجرد الأعمى للوردية وقيد فروق الصندوق (`processShiftVariance`)، ومشفّر **Code-128B** الفعلي بـ SVG.
4. **التقارير المالية والدفع المقسّم وتجربة المستخدم:** إضافة **إقرار ضريبة القيمة المضافة (`vatReturnReport`)**، **التدفقات النقدية (`cashFlowStatement`)**، و**أعمار الديون (`partyAgingReport`)**؛ دعم الدفع المقسّم (`cash` + `card`)؛ إصلاح تباين الوضع النهاري ودعم LTR و`Ctrl+K` وقائمة التأسيس ذات الـ 5 خطوات في `Dashboard` وقائمة الموبايل في `PlatformApp`.

---

## 15. التشغيل والبناء والنشر

### 15.1 الأوامر

| الأمر | الوظيفة |
|---|---|
| `npm install` | تثبيت الحزم |
| `npm run dev` | الواجهة فقط (Vite على المنفذ 3000) |
| `npm run dev:local` | **المنصة كاملة محلياً**: Postgres خاص + API + الواجهة (كلمات المرور في `.data/dev.env`) |
| `npm run electron:dev` | Vite + Electron |
| `npm run server:dev` | السيرفر مع إعادة التشغيل التلقائي |
| `npm run platform -- <cmd>` | أوامر CLI للمنصة (إنشاء سوبر أدمن، `migrate-all`، `reset-2fa`…) |
| `npx tsc --noEmit` | فحص الأنواع |
| `npm test` / `npm run test:server` | كل الاختبارات / اختبارات السيرفر |
| `npm run build` | بناء الواجهة (`dist/`) |
| `npm run server:build` / `server:start` | بناء وتشغيل السيرفر (`dist-server/index.cjs`) |
| `npm run build:exe` / `build:portable` | مثبّت ويندوز / نسخة محمولة |
| `VITE_DEMO_DATA=true npm run dev` | تشغيل ببيانات تجريبية |

### 15.2 متغيرات البيئة للسيرفر

| المتغير | إلزامي | الوصف |
|---|:-:|---|
| `DATABASE_URL` | ✅ | Postgres الرئيسي (مستخدم بصلاحية `CREATEDB`، اتصال مباشر) — أو `pglite:<dir>` محلياً |
| `DATABASE_URL_<KEY>` | — | سيرفرات إضافية تشير إليها `server_key` |
| `JWT_SECRET` | ✅ | ≥ 32 حرفاً عشوائياً؛ تغييره يُخرج الجميع ويُبطل أسرار 2FA |
| `ALLOWED_ORIGINS` | ✅ إنتاج | نطاقات الواجهة |
| `NODE_ENV` | ✅ إنتاج | `production` (يفعّل كوكي `Secure`) |
| `PORT` | — | افتراضي 8080 |
| `STATIC_DIR` | — | مسار `dist/`: السيرفر يقدّم الموقع بنفسه مع CSP صارم |
| `DB_PREFIX` | — | بادئة القواعد (افتراضي `pos_`) |
| `DB_MAINTENANCE_DB` | — | قاعدة تنفيذ `CREATE DATABASE` (افتراضي `postgres`) |
| `RATE_LIMIT_STORE` | — | `postgres` (افتراضي) أو `memory` |
| `BACKUP_DIR`, `BACKUP_INTERVAL_HOURS`, `BACKUP_KEEP_DAYS` | — | النسخ الاحتياطي الآلي (افتراضي كل 24 ساعة، احتفاظ 14 يوماً) |

### 15.3 الاستضافة (ADR-0006)

**Neon مؤقتاً ← VPS للإنتاج.** الكود لا يعرف المزوّد؛ الفرق كله في متغيرات البيئة. التفاصيل: [`docs/runbooks/deployment.md`](runbooks/deployment.md).

---

## 16. الاختبارات والجودة

| النوع | الأداة | التغطية |
|---|---|---|
| وحدة — المنطق المالي | Vitest | المجاميع، الضريبة، البيع/الشراء/المرتجع/الإلغاء/التحويل، القيود، property test للميزان |
| وحدة — ZATCA | Vitest | TLV مقابل vector معروف، UBL، سلسلة hash |
| وحدة — الصلاحيات | Vitest | المحرك، القوالب، منع التصعيد، مصفوفة الأدوار، تكافؤ الأدوار القديمة |
| تكامل — السيرفر | Vitest + PGlite / Postgres حقيقي | الإنشاء، العزل (10 حالات)، المصادقة، القفل، 2FA (متجهات RFC 6238)، rate limit المتزامن، النسخ والاستعادة |
| حماية من التراجع | `noNativeFields.test.ts` | يفشل لو عاد `<select>` أو `<input type="date">` |
| يدوي | المتصفح | جولة 2026-12-11: الكافيه 85 مساراً، المطعم 70، السوبر ماركت 52 — بلا أخطاء |

**آخر تشغيل موثّق (2026-12-15):** `npx tsc --noEmit` = 0 أخطاء · `npm run build` ناجح (2417 وحدة) · `npm test` = 51 ملف ناجح، 532 ناجح، 1 متخطى (`pg_dump` في `server/ops/backup.test.ts`).

---

## 17. بنية المجلدات

```
POS System/
├── App.tsx                  # المسارات + ProtectedRoute
├── index.tsx                # نقطة البدء
├── types.ts                 # أنواع الأعمال المشتركة
├── constants.ts             # ثوابت وإعدادات افتراضية (SAR / 15%)
│
├── core/                    # ⭐ منطق نقي مشترك (واجهة + سيرفر)
│   ├── modules/             #   سجل الموديولات + توليد القائمة
│   ├── permissions/         #   محرك الصلاحيات
│   ├── roles/               #   قوالب الأدوار
│   ├── tenancy/             #   الفئات والخطط وحالة المتجر
│   ├── forms/               #   تعريف الكيانات والتحقق
│   └── bridge/              #   مجموعات الجسر وصلاحياتها
│
├── server/                  # ⭐ سيرفر الـ API
│   ├── db/                  #   drivers · migrations · topology
│   ├── auth/                #   كلمات المرور · التوكنات · TOTP
│   ├── platform/            #   bootstrap · provisioning · إدارة المتاجر
│   ├── tenant/              #   إدارة المستخدمين والأدوار والفروع
│   ├── entities/            #   CRUD عام مفروض الصلاحيات
│   ├── bridge/              #   خدمة الجسر
│   ├── pos/                 #   العروض
│   ├── ops/                 #   النسخ الاحتياطي
│   ├── http/                #   Express · middleware · الأخطاء · rate limit
│   ├── cli.ts               #   أوامر المنصة
│   └── index.ts             #   نقطة تشغيل السيرفر
│
├── services/                # ⭐ المنطق المالي والمخزني المختبر
│   ├── accounting/  pos/  zatca/  web/
│   └── business.ts  inventory.ts  totals.ts  money.ts  orderCheck.ts …
│
├── pages/                   # الشاشات حسب الموديول (94 ملفاً)
│   ├── BasicData/ CustomerManagement/ SupplierManagement/ Invoices/
│   ├── Inventory/ Manufacturing/ SalesTeam/ MobileSales/ POS/
│   ├── TreasuryBanks/ Accounting/ HumanResources/ Settings/
│   └── platform/            #   لوحة السوبر أدمن (حُذفت pages/admin/* القديمة)
│
├── components/
│   ├── dynamic/             #   DataTable · EntityForm · EntityPage
│   ├── ui/fields/           #   Select · DateInput · MonthInput (إلزامية)
│   ├── web/                 #   WebSessionGate
│   └── Layout.tsx  ErrorBoundary.tsx  DocumentViewer.tsx …
│
├── context/                 # Auth · Data · Language · Theme
├── store/                   # Zustand: السلة · التنبيهات · الحوارات
├── features/pos/            # hooks شاشة البيع
├── security/                # حراس المسارات · الأدوار القديمة · escapeHtml · IPC guard
├── utils/                   # الطباعة · ZATCA · النسخ · الجداول
│
├── electron-main.js  preload.js  database/   # نسخة سطح المكتب
├── tests/  scripts/
└── docs/                    # كل الوثائق
```

---

## 18. قواعد التطوير الإلزامية

مأخوذة من `CLAUDE.md`:

1. **العمل على مراحل:** مرحلة واحدة من `ROADMAP.md` ← تنفيذ ← اختبار ← ✅ قبل التالية.
2. **كل تعديل يتبعه اختبار:** `npx tsc --noEmit` + `npm run build` + `npm test`. أي منطق مالي/مخزني/أمني جديد له unit test.
3. **لا "يعمل" بدون دليل:** اذكر الأمر ونتيجته الفعلية.
4. **التوثيق بعد كل مرحلة:** `ROADMAP.md` + `CHANGELOG.md`، والقرارات الكبيرة في `DECISIONS.md` / `adr/`.
5. **commit صغير ومنفصل لكل مهمة.**
6. **الأمان أولاً:** لا كلمات مرور نصية، لا مفاتيح في الكود، لا `nodeIntegration`، الـ hash في الـ main process/السيرفر فقط.
7. **مصدر الحقيقة:** قاعدة البيانات عبر السيرفر/الـ main process — ممنوع `localStorage` كمخزن أعمال جديد.
8. **المنطق المالي** في طبقة الخدمات وبالهللة، وليس داخل مكوّنات React.
9. **السعودية:** 15% وSAR وZATCA المرحلة 1 كحد أدنى — لا قيم مصرية افتراضية.
10. **اللغة:** التواصل بالعربية؛ الكود والتعليقات بالإنجليزية أو عربي مختصر.
11. **الحقول:** ممنوع `<select>` / `<option>` / `<input type="date|month">` — استخدم `Select` و`DateInput` و`MonthInput` من `components/ui/fields`.

---

## 19. خريطة الوثائق المرجعية

| الوثيقة | المحتوى |
|---|---|
| [`STATUS.md`](STATUS.md) | لوحة الحالة والجاهزية لكل فئة |
| [`SYSTEM_STATE.md`](SYSTEM_STATE.md) | حالة النظام بلغة بسيطة مع نوع الدليل لكل سطر |
| [`ROADMAP.md`](ROADMAP.md) · [`RESTRUCTURE_PLAN.md`](RESTRUCTURE_PLAN.md) | خطة المراحل |
| [`CHANGELOG.md`](CHANGELOG.md) | سجل التغييرات مع التحقق |
| [`DECISIONS.md`](DECISIONS.md) · [`adr/`](adr/README.md) | القرارات المعمارية (D-01..D-13، ADR-0001..0008) |
| [`architecture/overview.md`](architecture/overview.md) | المعمارية |
| [`architecture/database-topology.md`](architecture/database-topology.md) | طبقات قواعد البيانات |
| [`architecture/permissions.md`](architecture/permissions.md) | نموذج الصلاحيات |
| [`api/README.md`](api/README.md) | مرجع الـ API الكامل |
| [`engineering/security.md`](engineering/security.md) | الضوابط الأمنية ونموذج التهديد |
| [`engineering/pipeline.md`](engineering/pipeline.md) | CI والجودة |
| [`runbooks/`](runbooks/) | التطوير المحلي، النشر، التشغيل والنسخ |
| [`ZATCA_STATUS.md`](ZATCA_STATUS.md) | حالة الفوترة الإلكترونية |

### القرارات المعمارية (ADR)

| ADR | القرار |
|---|---|
| 0001 | توثيق القرارات بصيغة ADR |
| 0002 | الويب أولاً ثم Hybrid (أوفلاين لاحقاً) |
| 0003 | قاعدة مركزية لكل فئة + قاعدة لكل عميل |
| 0004 | SQL صريح + migration runner خاص بدل ORM |
| 0005 | الجلسات: JWT في كوكي httpOnly + session version |
| 0006 | الاستضافة: Neon مؤقتاً ثم VPS |
| 0007 | محرك صلاحيات واحد للواجهة والسيرفر |
| 0008 | جسر ويب للصفحات القديمة (Strangler Bridge) |

---

<p align="center"><sub>Smart Accountant POS / ERP · التوثيق الشامل · آخر تحديث 2026-12-15</sub></p>

</div>
