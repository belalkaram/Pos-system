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
| 403 | `FORBIDDEN`, `FIELD_FORBIDDEN`, `MODULE_DISABLED`, `BAD_ORIGIN`, `TENANT_SUSPENDED`, `TENANT_TRIAL_EXPIRED`, `TENANT_CANCELLED`, `TENANT_PAST_DUE` | |
| 404 | `NOT_FOUND` | غير موجود **أو خارج نطاقك** |
| 409 | `VERSION_CONFLICT`, `SLUG_TAKEN`, `DUPLICATE`, `INVALID_STATE` | |
| 413 | `PAYLOAD_TOO_LARGE` | أكبر من 256KB |
| 422 | `VALIDATION_FAILED`, `UNKNOWN_FIELDS`, `WEAK_PASSWORD` | `fields` فيها رسالة عربية لكل حقل |
| 423 | `ACCOUNT_LOCKED` | 5 محاولات فاشلة ⇒ 15 دقيقة |
| 429 | `RATE_LIMITED` | |
| 500/503 | `INTERNAL`, `PROVISIONING_FAILED`, `TENANT_NOT_READY` | التفاصيل في سجل السيرفر عبر `requestId` |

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

الموارد المتاحة حالياً: `customers`, `items`, `categories` (تُضاف البقية مع نقل الصفحات — R4).

## المنصة (Super Admin)
| Method | Path | الوصف |
|---|---|---|
| POST | `/api/platform/auth/login` | `{email, password}` |
| GET | `/api/platform/me` | |
| GET | `/api/platform/verticals` | الفئات الثلاث: عدد العملاء بكل حالة + الخطط |
| GET | `/api/platform/tenants?vertical=&status=&q=` | كل العملاء عبر كل الـ Hubs مع حالة قواعدهم |
| POST | `/api/platform/tenants` | `{vertical, slug, name, planId, status?, trialDays?, owner:{username, displayName, password, email?}}` |
| GET | `/api/platform/tenants/:id` | تفاصيل + الموديولات الفعلية |
| POST | `/api/platform/tenants/:id/status` | `{status: active / suspended / cancelled, reason?}` |
| PUT | `/api/platform/tenants/:id/modules` | `{modules: {id: true / false / null}}` |
| PUT | `/api/platform/tenants/:id/plan` | `{planId, trialEndsAt?}` |
| POST | `/api/platform/tenants/:id/retry-provisioning` | |
| GET | `/api/platform/audit` | آخر عمليات المنصة |
| GET | `/api/health` | فحص حي للدليل |
