# API Reference (v0)

الأساس: `/api`. كل الردود JSON. المصادقة بـ cookie (`erp_session` للعميل، `erp_platform` للمنصة) أو `Authorization: Bearer` (للتطبيق المكتبي لاحقاً).

## صيغة الأخطاء (موحّدة)
```json
{ "error": { "code": "VALIDATION_FAILED", "message": "تحقق من البيانات المدخلة", "fields": { "vatNumber": "الرقم الضريبي: 15 رقماً يبدأ وينتهي بـ 3" }, "requestId": "…" } }
```
| HTTP | code | المعنى |
|---|---|---|
| 400 | `BAD_JSON`, `BAD_REQUEST` | جسم غير صالح |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` | لا جلسة / جلسة منتهية أو مُلغاة / بيانات دخول خاطئة (رسالة واحدة لكل الأسباب) |
| 401 | `TOTP_REQUIRED`, `TOTP_INVALID` | مشرف منصة مفعّل له التحقق بخطوتين: كلمة المرور صحيحة وينقص الرمز / الرمز خاطئ أو مستخدم من قبل (يُحسب ضمن محاولات القفل) |
| 403 | `ESCALATION`, `OWN_ROLE`, `SELF_CHANGE` (ومنها إيقاف مشرف لنفسه), `OWNER_PROTECTED`, `ROLE_LOCKED`, `PLAN_LIMIT`, `PASSWORD_CHANGE_REQUIRED`, `FORBIDDEN`, `FIELD_FORBIDDEN`, `MODULE_DISABLED`, `BAD_ORIGIN`, `TENANT_SUSPENDED`, `TENANT_TRIAL_EXPIRED`, `TENANT_CANCELLED`, `TENANT_PAST_DUE` | |
| 404 | `NOT_FOUND` | غير موجود **أو خارج نطاقك** |
| 409 | `VERSION_CONFLICT`, `SLUG_TAKEN`, `DUPLICATE`, `INVALID_STATE`, `USERNAME_TAKEN`, `ROLE_SYSTEM`, `ROLE_IN_USE`, `LAST_BRANCH`, `LAST_ADMIN`, `NO_OWNER`, `BACKUPS_DISABLED`, `TENANT_NOT_READY` | |
| 409 | `SESSION_CHANGED` | التبويب أرسل `X-Expect-Session: <tenantId>:<userId>` والكوكي الآن لجلسة أخرى (دخول بمتجر/مستخدم آخر في تبويب آخر). لا يُنفَّذ شيء؛ الواجهة تعيد التحميل |
| 413 | `PAYLOAD_TOO_LARGE` | أكبر من 256KB |
| 422 | `VALIDATION_FAILED`, `UNKNOWN_FIELDS`, `WEAK_PASSWORD` | `fields` فيها رسالة عربية لكل حقل (ومنها خرق قيد CHECK في القاعدة) |
| 422 | `INVALID_REFERENCE` | مرجع لسجل غير موجود (صنف/فئة/…) أو معرّف بصيغة خاطئة |
| 423 | `ACCOUNT_LOCKED` | 5 محاولات فاشلة ⇒ 15 دقيقة |
| 429 | `RATE_LIMITED` | |
| 500/503 | `INTERNAL`, `PROVISIONING_FAILED`, `TENANT_NOT_READY`, `BACKUP_FAILED` | التفاصيل في سجل السيرفر عبر `requestId` |

## العميل (Tenant)
| Method | Path | الصلاحية | الوصف |
|---|---|---|---|
| POST | `/api/auth/login` | — | `{tenant, username, password}` ⇒ cookie |
| POST | `/api/auth/logout` | — | |
| GET | `/api/me` | جلسة | المستخدم، المتجر (الفئة، وضع POS)، الموديولات، `permissions`، `navigation` جاهزة للقائمة |
| POST | `/api/me/password` | جلسة | `{oldPassword, newPassword}` — يُلغي كل الجلسات |
| GET | `/api/data/:resource?q=&limit=&offset=&sort=&dir=` | `view` | قائمة مع ترقيم وبحث؛ تُطبّق نطاق own/branch وإخفاء الحقول |
| GET | `/api/data/:resource/:id` | `view` | |
| POST | `/api/data/:resource` | `create` + كتابة كل حقل مُرسل | |
| PATCH | `/api/data/:resource/:id` | `update` | أرسل `version` لمنع الكتابة فوق تعديل غيرك (409) |
| DELETE | `/api/data/:resource/:id` | `delete` | حذف منطقي (`deleted_at`) |

الموارد المتاحة حالياً: `customers`, `suppliers`, `items`, `categories`, `promotions`, `batches` (تُضاف البقية مع نقل الصفحات — R4).

| Method | Path | الصلاحية | الوصف |
|---|---|---|---|
| GET | `/api/pos/promotions` | `pos:create` أو `promotions:view` | العروض **السارية اليوم** لشاشة البيع (مراجع الصنف/الفئة بمعرّفات الشاشات القديمة)؛ `[]` إذا كان موديول العروض مغلقاً |

### إدارة المتجر (`/api/admin/*`)
السيرفر يمنع **تصعيد الصلاحيات**: لا يمكن منح صلاحية أو نطاق أو وصول حقل أوسع مما تملكه، ولا `*`، ولا تعديل دور مُسند إليك، ولا تغيير أدوارك/فروعك/إيقاف نفسك، وحساب المالك لا يعدّله إلا المالك. حدود الخطة (`PLAN_LIMIT`) تُفرض عند إضافة/تفعيل مستخدم أو فرع أو صنف.
| Method | Path | الصلاحية | الوصف |
|---|---|---|---|
| GET | `/api/admin/catalog` | `roles:view` | الموديولات المفعّلة ← الموارد ← الأفعال والحقول (لبناء مصفوفة الصلاحيات) |
| GET/POST | `/api/admin/users` | `users:view` / `users:create` | إنشاء: `{username, displayName, email?, password, roles[], branchIds[], mustChangePassword?}` |
| PATCH | `/api/admin/users/:id` | `users:update` | `{displayName?, email?, isActive?, roles?, branchIds?}` — الإيقاف يُنهي جلساته |
| POST | `/api/admin/users/:id/password` | `users:update` | كلمة مرور مؤقتة؛ يُجبر على تغييرها ويُنهي جلساته |
| GET/POST | `/api/admin/roles` | `roles:view` / `roles:create` | `{slug, nameAr, nameEn, grants:[{resource, action, scope}], fieldRules:[{resource, field, access}]}` |
| PUT/DELETE | `/api/admin/roles/:id` | `roles:update` / `roles:delete` | الأدوار الأساسية لا تُحذف؛ دور مُسند لمستخدمين لا يُحذف (`ROLE_IN_USE`) |
| GET/POST | `/api/admin/branches` | جلسة / `branches:create` | `{code, name}` |
| PATCH | `/api/admin/branches/:id` | `branches:update` | `{name?, isActive?}` — لا يمكن إيقاف آخر فرع |
| GET | `/api/admin/audit?limit=&before=` | `audit_log:view` | سجل المتجر، الأحدث أولاً |

### جسر الشاشات الحالية (`/api/bridge/*`, ADR-0008)
| Method | Path | الوصف |
|---|---|---|
| GET | `/api/bridge/state` | كل المجموعات المسموح لك بقراءتها + القيم + `rev` + `access {read, write}` |
| POST | `/api/bridge/sync` | `{collections:{name:{upsert:[{id, seq, data}], delete:[id]}}, values:{…}}` — حتى 8MB، كل سجل ≤ 256KB؛ المرفوض بالصلاحية يعود في `denied`، و**فاتورة مبيعات** مجاميعها لا تطابق إعادة الحساب بنسب المتجر (الضريبة/الخدمة) أو خصمها أكبر من الإجمالي تعود في `rejected: [{collection, id, code: ORDER_*, message}]` ولا تُحفظ (وتُسجَّل `order_rejected` في سجل المتجر) |
| GET | `/api/bridge/changes?since=<rev>` | تغييرات الأجهزة الأخرى (يُستبعد رأس `X-Client-Id` الخاص بك) |
| GET/PUT/DELETE | `/api/bridge/kv[/:key]` | مخزن مفاتيح للحسابات والعدادات (≤ 2MB للقيمة) |

> كل ما سبق يتطلب ألا يكون على المستخدم تغيير كلمة مرور معلّق (`PASSWORD_CHANGE_REQUIRED` 403).


## المنصة (Super Admin)
| Method | Path | الوصف |
|---|---|---|
| POST | `/api/platform/auth/login` | `{email, password, code?}` — `code` رمز تطبيق المصادقة (6 أرقام) أو رمز استرداد `xxxxx-xxxxx`، مطلوب فقط لمن فعّل التحقق بخطوتين (`TOTP_REQUIRED`) |
| GET | `/api/platform/me` | |
| GET | `/api/platform/verticals` | الفئات الثلاث: عدد العملاء بكل حالة + الخطط |
| GET | `/api/platform/tenants?vertical=&status=&q=` | كل العملاء عبر كل الـ Hubs مع حالة قواعدهم |
| POST | `/api/platform/tenants` | `{vertical, slug, name, planId, status?, trialDays?, owner:{username, displayName, password, email?}}` |
| GET | `/api/platform/tenants/:id` | تفاصيل + الموديولات الفعلية |
| POST | `/api/platform/tenants/:id/status` | `{status: active / suspended / cancelled, reason?}` |
| PUT | `/api/platform/tenants/:id/modules` | `{modules: {id: true / false / null}}` |
| PUT | `/api/platform/tenants/:id/plan` | `{planId, trialEndsAt?}` |
| POST | `/api/platform/tenants/:id/retry-provisioning` | |
| PATCH | `/api/platform/tenants/:id` | `{name?, phone?, ownerName?, ownerEmail?}` — الرمز (slug) لا يتغير؛ أي حقل آخر ⇒ 422 `UNKNOWN_FIELDS` |
| POST | `/api/platform/tenants/:id/owner-password` | `{password}` كلمة مرور مؤقتة لمالك المتجر: إلزام بالتغيير + إنهاء جلساته + سجل المتجر ⇒ `{username}` |
| POST | `/api/platform/tenants/:id/extend-trial` | `{days: 1..365}` للمتاجر في التجربة فقط ⇒ `{trialEndsAt}` |
| GET | `/api/platform/tenants/:id/usage` | مستخدمون نشطون، فروع، أعداد السجلات، حجم القاعدة، آخر نشاط (من قاعدة المتجر) |
| GET / POST | `/api/platform/tenants/:id/backups` | قائمة نسخ المتجر / نسخة الآن (تحتاج `BACKUP_DIR`؛ حد 6 في الساعة) |
| GET / POST | `/api/platform/admins` | مشرفو المنصة / إضافة `{email, name, password}` |
| PATCH | `/api/platform/admins/:id` | `{isActive}` — ليس نفسك ولا آخر مشرف نشط؛ الإيقاف ينهي جلساته |
| POST | `/api/platform/me/password` | `{oldPassword, newPassword}` — تبقى هذه الجلسة وتنتهي الأخرى (حد 10 / 15 دقيقة) |
| GET | `/api/platform/me/2fa` | `{enabled, recoveryCodesLeft}` |
| POST | `/api/platform/me/2fa/setup` | مفتاح جديد معلّق ⇒ `{secret, otpauthUrl}` (لرمز QR) |
| POST | `/api/platform/me/2fa/enable` | `{code}` أول رمز يفعّله ⇒ `{recoveryCodes}` (10، تُعرض مرة واحدة)؛ تنتهي الجلسات الأخرى |
| POST | `/api/platform/me/2fa/disable` | `{password, code}` |
| POST | `/api/platform/admins/:id/reset-2fa` | لمشرف آخر فقد هاتفه: يلغيه وينهي جلساته (ليس لنفسك) |
| GET | `/api/platform/audit` | آخر عمليات المنصة مع اسم وبريد المشرف |
| GET | `/api/health` | فحص حي للدليل |
