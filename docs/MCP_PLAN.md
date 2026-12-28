# خطة MCP — ربط المتجر بأدوات الذكاء الاصطناعي (Claude / ChatGPT / Gemini)

> **التاريخ:** 2026-12-28 · **الحالة:** جارية — M0 ✅ · M1 ✅ · M2 ✅ · M4 ✅ · M5 ✅ · M3, M6, M9 🟦 · M7, M8 ⬜ · **المسار:** M
> **المنفّذ:** وكيل برمجة (Antigravity). اقرأ الملف كاملاً قبل أول سطر كود، ومعه [CLAUDE.md](../CLAUDE.md).
> الرموز: ⬜ لم تبدأ · 🟦 جارية · ✅ مكتملة ومختبرة

## 1) الهدف

بدل وضع AI داخل النظام، يصبح النظام نفسه **خادم MCP**. مدير المتجر يضيف رابطاً واحداً في Claude أو ChatGPT أو Gemini، يسجّل الدخول، ثم يسأل عن أي شيء في متجره: مبيعات، أرباح، مخزون، عملاء، حسابات، موظفين.

ومعه **خادم ثانٍ منفصل للسوبر أدمن** يجيب عن إجماليات المنصة وكل المتاجر (القسم 14). الأقسام 4 إلى 9 تصف خادم المتاجر، والقسم 14 يذكر ما يختلف.

### القواعد غير القابلة للتفاوض

| # | القاعدة | كيف تُفرض |
|---|---|---|
| S1 | كل اتصال من `/api/mcp` مربوط بمتجر واحد فقط | `tenant_id` يأتي من التوكن الموقّع وحده. لا أداة تقبل متجراً كمدخل |
| S2 | المالك فقط يربط ويستعلم | فحص `users.is_owner` عند الموافقة **وفي كل طلب** |
| S3 | لا موظف يستطيع الربط مهما كانت صلاحياته | الفحص على `isOwner` وليس `permissions.superuser` ولا اسم الدور |
| S4 | لا بيانات مجمّعة لكل المتاجر عبر ربط المتاجر | لا توجد أداة لذلك في `/api/mcp`. الإجماليات في لوحة السوبر أدمن وخادمه المستقل فقط |
| S5 | لا توكن يعمل خارج مكانه: جلسة المتجر، جلسة المنصة، MCP المتجر، MCP المنصة | مفتاح توقيع و`audience` مستقل لكل نوع من الأربعة |
| S6 | قراءة فقط | كل أداة تعمل داخل transaction من نوع `READ ONLY` في Postgres |
| S7 | لا SQL حر | مصادر وحقول من قائمة بيضاء، والقيم دائماً parameters |
| S8 | الإلغاء فوري | حالة الربط تُفحص في كل طلب، وليس عند انتهاء التوكن فقط |
| S9 | ربط السوبر أدمن يشترط التحقق بخطوتين | `totp_enabled` عند الموافقة وفي كل طلب، مع رمز جديد عند الموافقة |
| S10 | خادم السوبر أدمن يعيد إجماليات فقط | يقرأ جداول ملخصة، ولا يفتح قاعدة أي متجر أثناء الطلب |

### القرارات المعتمدة في هذه الخطة

| القرار | السبب |
|---|---|
| **استعلام فقط** في هذا الإصدار، بلا إنشاء أو تعديل | المطلوب «كل الاستعلامات». الكتابة المالية من نموذج لغوي مخاطرة تحتاج خطة مستقلة |
| **OAuth 2.1** وليس مفتاح API | ChatGPT لا يقبل مفاتيح API. وOAuth لا يجعل المالك ينسخ سراً |
| رابط واحد لكل المتاجر: `https://<domain>/api/mcp` | المتجر يتحدد من دخول المالك. رابط لكل متجر يكشف أسماء المتاجر ولا يضيف أماناً |
| داخل نفس سيرفر Express | نفس العزل والصلاحيات والنشر. خدمة منفصلة تكرر كل ذلك |
| الويب فقط | النسخة المكتبية (SQLite) بلا سيرفر عام، ولا يستطيع Claude أو ChatGPT الوصول إليها |

## 2) ما هو موجود ويُعاد استخدامه

| الموجود | الملف | الاستخدام |
|---|---|---|
| قاعدة مستقلة لكل متجر + فحص هوية القاعدة عند الفتح | `server/db/topology.ts` | أساس العزل، لا يُعدَّل |
| تحميل المستخدم مع فحص الحالة و`session_version` واشتراك المتجر | `server/auth/service.ts` ← `loadTenantPrincipal` | يُستخرج منه جزء مشترك |
| توكنات بمفاتيح مشتقة لكل نوع | `server/auth/tokens.ts` | يُضاف نوع `mcp` |
| محرك الصلاحيات وسجل الموديولات | `core/permissions/engine.ts`، `core/modules/registry.ts` | إخفاء مصادر الموديولات المقفولة |
| قراءة البيانات وتنظيف الأسرار | `server/bridge/*`، `core/bridge/collections.ts` ← `stripSecrets` | طبقة القراءة |
| تقارير مالية مختبرة | `services/accounting/reports.ts`، `ledger.ts`، `monthlyProfits.ts` | **ممنوع إعادة كتابة حساباتها** |
| مؤشرات المبيعات | `services/dashboard/aggregates.ts` | نفس الأرقام التي تظهر في الشاشة |
| عدّاد الطلبات المشترك | `server/http/rateLimitStore.ts` | حدود MCP |
| اختبارات العزل والـ harness | `server/isolation.test.ts`، `server/testing/harness.ts` | نموذج لاختبارات MCP |

### أين توجد البيانات فعلياً (مهم)

- **`bridge_records`**: JSONB، مفتاحه `(collection, id)`. فيه `orders`، `inventory`، `purchases`، `treasury`، `employees`، `shiftHistory` وغيرها.
- **جداول مكتوبة**: `customers`، `suppliers`، `items`، `categories`، `promotions`، `batches`، `journal_entries`. (المجموعات المكتوبة تُقرأ عبر `readAll` في `server/bridge/typedCollections.ts`.)
- **`bridge_kv`**: نص JSON لكل مفتاح: `checks`، `banks_list`، `payroll_records`، `fixed_assets`، `chart_of_accounts`، `sales_returns` وغيرها. القائمة الكاملة في `KV_OWNER` داخل `server/bridge/service.ts`.
- **المبالغ غير موحّدة**: الجداول المكتوبة بالهللة (`BIGINT`)، وJSON بالريال. كل مخرجات MCP بالريال برقمين عشريين، والجمع دائماً بالهللة عبر `services/money.ts`.

## 3) نقطة البداية في Git

1. فرع `feat/verticals-integration` يحتوي `feat/verticals-complete` وعليه إصلاحات أمان وموديولات جديدة (توصيل، حجوزات، إضافات)، **ولم يُدمج في `main` بعد**. ادمجه أولاً بموافقة المالك، ثم أنشئ `feat/mcp` منه. البدء من `main` القديم يسبب تعارضات في `service.ts` و`migrations/index.ts`.
2. أرقام الـ migrations المحجوزة لهذا المسار (بعد آخر المحجوز في `VERTICALS_COMPLETION_PLAN.md`):

| القاعدة | الرقم |
|---|---|
| directory | `0004_mcp_oauth` ثم `0005_platform_metrics` (M9) |
| hub | `0007_mcp_rollout` |
| tenant | `0023_mcp` |

ممنوع تعديل أي migration سابقة: لها checksum والسيرفر يرفض التشغيل إن تغيّرت.

## 4) التصميم

```mermaid
sequenceDiagram
    participant O as المالك
    participant AI as Claude / ChatGPT / Gemini
    participant S as السيرفر (Express)
    participant D as قاعدة الدليل
    participant T as قاعدة المتجر
    O->>AI: يضيف رابط /api/mcp
    AI->>S: طلب بلا توكن
    S-->>AI: 401 + مكان بيانات OAuth
    AI->>S: /api/oauth/authorize (PKCE)
    S-->>O: صفحة الموافقة داخل النظام
    O->>S: دخول المتجر + موافقة + كلمة المرور
    S->>T: هل المستخدم مالك ونشط؟
    S->>D: حفظ الربط (متجر + مالك + أداة)
    S-->>AI: code ثم access + refresh token
    AI->>S: tools/call + Bearer
    S->>D: هل الربط فعّال؟
    S->>T: قراءة فقط من قاعدة هذا المتجر
    S-->>AI: النتيجة
```

### 4.1 الملفات الجديدة

```
server/mcp/
  config.ts          عناوين الخدمة والحدود من البيئة
  http.ts            تركيب /api/mcp و/api/oauth/* و/.well-known/*
  auth.ts            requireMcp: توكن ← ربط ← مالك ← TenantPrincipal
  server.ts          buildMcpServer(ctx): تسجيل الأدوات
  readTx.ts          transaction للقراءة فقط + مهلة
  audit.ts           سجل الاستدعاءات
  time.ts            الفترات بتوقيت المتجر
  oauth/metadata.ts  oauth/clients.ts  oauth/authorize.ts  oauth/token.ts  oauth/grants.ts
  sources/catalog.ts  قائمة المصادر والحقول (القائمة البيضاء)
  sources/read.ts     قراءة وترشيح وتجميع
  tools/*.ts          أداة أو مجموعة متقاربة لكل ملف
pages/Settings/AiConnect.tsx    قسم الربط
pages/ConnectAuthorize.tsx      صفحة الموافقة
services/web/mcpApi.ts          عميل الواجهة
```

### 4.2 المكتبات

| الحزمة | الإصدار وقت الكتابة | ملاحظة |
|---|---|---|
| `@modelcontextprotocol/server` | 2.6.0 | الإصدار الحالي v2. لا تستخدم `@modelcontextprotocol/sdk` (v1) |
| `@modelcontextprotocol/node` | 2.1.3 | `toNodeHandler` |
| `zod` | 4.x | `import * as z from 'zod/v4'` |

الحزم تشحن نسخة CommonJS أيضاً، فتعمل مع تجميع esbuild الحالي (`server:build` و`api:build`). الـ SDK **لا** يوفر خادم OAuth؛ يُكتب هنا بـ `jose` و`node:crypto` فقط.

### 4.3 البروتوكول

المواصفة الحالية `2026-07-28` ألغت `initialize` والجلسات، بينما عملاء كثيرون ما زالوا على إصدارات 2025. `createMcpHandler` يخدم الاثنين من نفس الرابط:

```ts
// server/mcp/http.ts
const handler = createMcpHandler(
  (ctx) => buildMcpServer(ctx.authInfo!.extra as McpContext),
  { legacy: 'stateless', responseMode: 'json' },
);
const node = toNodeHandler(handler);
// requireMcp يعدّ المحاولات الفاشلة لكل IP؛ mcpGrantLimiter يعدّ لكل ربط بعد المصادقة
app.all('/api/mcp', mcpOriginCheck, requireMcp(deps), mcpGrantLimiter,
  (req, res) => node(req, res, req.body));
```

- كل طلب ينشئ خادماً جديداً. **ممنوع** أي متغير عام يحمل متجراً أو مستخدماً أو نتيجة.
- بلا جلسات في الذاكرة، لأن Vercel قد يوجّه كل طلب إلى نسخة مختلفة.
- تُركَّب المسارات **قبل** معالج 404 الخاص بـ `/api` في `server/http/app.ts`.
- `originGuard` الحالي يتجاوز أي طلب معه Bearer. المواصفة تشترط فحص `Origin` على MCP، لذلك `mcpOriginCheck`: إن وُجد `Origin` وليس في `ALLOWED_ORIGINS` أو `MCP_ALLOWED_ORIGINS` ⇒ 403.

## 5) المصادقة (OAuth 2.1)

### 5.1 المسارات

| المسار | الوظيفة |
|---|---|
| `GET /.well-known/oauth-protected-resource/api/mcp` (ونسخة بلا `/api/mcp`) | RFC 9728. الحقل `resource` = رابط MCP **حرفياً** |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 |
| `POST /api/oauth/register` | تسجيل العملاء تلقائياً (DCR) |
| `GET /api/oauth/authorize` | يتحقق ويحفظ الطلب ثم يحوّل لصفحة الموافقة |
| `GET /api/mcp-connect/requests/:id` · `POST .../approve` · `POST .../deny` | تستخدمها صفحة الموافقة (cookie المتجر + `isOwner`) |
| `POST /api/oauth/token` | `authorization_code` و`refresh_token`، بصيغة `application/x-www-form-urlencoded` |
| `POST /api/oauth/revoke` | إلغاء من طرف الأداة |

بيانات خادم التصريح يجب أن تحتوي: `issuer`، الـ endpoints، `code_challenge_methods_supported: ["S256"]`، `token_endpoint_auth_methods_supported: ["none","client_secret_post","client_secret_basic"]`، `client_id_metadata_document_supported: true`، `authorization_response_iss_parameter_supported: true`، `grant_types_supported`، `scopes_supported`.

رد 401 من MCP: `WWW-Authenticate: Bearer resource_metadata="https://<domain>/.well-known/oauth-protected-resource/api/mcp", scope="erp:read"`.

أخطاء `/api/oauth/*` بصيغة OAuth (`{"error":"invalid_grant"}`) وليس بصيغة `errorHandler` الحالية، ومعها `Cache-Control: no-store`.

### 5.2 متطلبات كل أداة

| | Claude | ChatGPT | Gemini |
|---|---|---|---|
| تعريف العميل | CIMD أو DCR | CIMD أو DCR | CLI: DCR · تطبيق Gemini: DCR أو بيانات يدوية · Enterprise: **client id + secret يدوياً** |
| عنوان الرجوع | `https://claude.ai/api/mcp/auth_callback` | `https://chatgpt.com/connector_platform_oauth_redirect` أو `https://chatgpt.com/connector/oauth/{id}` | Enterprise: `https://vertexaisearch.cloud.google.com/oauth-redirect` · CLI: `http://localhost:<منفذ>/oauth/callback` |
| ملاحظات | يدوّر الـ refresh token؛ مهلة 10 ثوانٍ للتوكن | يرسل `resource` ويلزم وضعه في `aud`؛ لا يقبل مفتاح API | Enterprise يشترط refresh token |

- **CIMD**: `client_id` يكون رابط HTTPS نجلب منه بيانات العميل. لمنع SSRF: نطاقات مسموحة فقط (`claude.ai`، `chatgpt.com`، وتُوسَّع بـ `MCP_CIMD_HOSTS`)، بلا redirects، مهلة 5 ثوانٍ، حد 64KB، و`client_id` داخل الملف يطابق الرابط حرفياً.
- **DCR**: يُقبل فقط إن كانت كل عناوين الرجوع ضمن النطاقات المعروفة (`claude.ai`، `claude.com`، `chatgpt.com`، `oauth-redirect.googleusercontent.com`، `vertexaisearch.cloud.google.com`، وتُوسَّع بـ `MCP_REDIRECT_HOSTS`) أو loopback. يُحذف العميل غير المستخدم بعد 30 يوماً.
- **عميل يدوي**: من قسم الربط، للأدوات التي تطلب client id/secret. السر يظهر مرة واحدة ويُخزَّن hash، والعميل مربوط بمتجر منشئه.
- المطابقة حرفية لعنوان الرجوع. الاستثناء الوحيد: تجاهل المنفذ في `localhost` و`127.0.0.1`.

### 5.3 تسلسل الموافقة

1. `authorize` يتحقق من العميل و`redirect_uri` **أولاً**. أي خطأ فيهما يُعرض كصفحة ولا يُحوَّل أبداً (منع open redirect).
2. يشترط `response_type=code` و`code_challenge_method=S256` و`resource` = أحد رابطي MCP حرفياً (المتاجر أو المنصة). قيمته تحدد نوع الربط وصفحة الموافقة.
3. يحفظ الطلب 10 دقائق ثم يحوّل إلى `/#/connect/authorize?request=<id>`.
4. الصفحة تطلب الدخول إن لزم، ثم تعرض: **اسم المتجر**، اسم الأداة و**نطاقها الفعلي**، وما ستقرؤه.
5. الموافقة تشترط `isOwner` و`!mustChangePassword` والموديول مفعّل و**كلمة المرور من جديد** (مع `passwordLimiter`).
6. الرد يحتوي `redirectTo` فيه `code` و`state` و`iss`، والصفحة تنتقل بـ `window.location.assign`.

> **فخ معروف:** الـ cookie الحالية `SameSite=Strict`، فلا تصل مع أول انتقال قادم من موقع آخر. لذلك `authorize` لا يقرأ الـ cookie ولا يقرر منها أي شيء؛ الصفحة تستدعي الـ API بـ fetch من نفس الأصل وعندها تصل. **لا تغيّر الـ cookie إلى Lax.**

غير المالك يرى: «الربط متاح لمالك المتجر فقط» ولا يستطيع المتابعة، والسيرفر يرفض بـ 403.

### 5.4 التوكنات

| النوع | الشكل | المدة |
|---|---|---|
| Authorization code | عشوائي 32 بايت، يُخزَّن hash، استخدام واحد ذرّي | 60 ثانية |
| Access token | JWT بمفتاح `mcp-access-v1` و`aud` = رابط MCP. يحمل `gid, uid, tid, v, sv, scope` | 30 دقيقة |
| Refresh token | عشوائي، يُخزَّن hash، يتغيّر مع كل استخدام | 60 يوماً، وبحد أقصى 180 يوماً للربط |

- إعادة استخدام refresh token قديم ⇒ إلغاء الربط كاملاً، مع سماح 30 ثانية لتجديدين متزامنين.
- إعادة استخدام `code` ⇒ إلغاء ما صدر عنه.
- الأسرار لا تُكتب في أي log.

### 5.5 فحص كل طلب (`requireMcp`)

بالترتيب: توقيع و`aud` ← الربط موجود وغير ملغى ويطابق `tid/uid` ← المتجر فعّال (`tenantBlocked`) ← الموديول `ai-connect` مفعّل ← المستخدم نشط و`session_version` مطابق ← **`isOwner`** ← ليس `mustChangePassword`.

استخرج من `loadTenantPrincipal` دالة `loadPrincipalByClaims(topo, {uid, tid, v, sv})` تستخدمها الجلسة العادية وMCP، بدل نسخ المنطق. النتيجة: تغيير كلمة المرور أو إيقاف المتجر يقطع الربط فوراً.

### 5.6 الجداول

```sql
-- directory 0004_mcp_oauth: بيانات ربط فقط، بلا أي بيانات أعمال
mcp_clients(id, kind 'dcr'|'cimd'|'manual', client_id UNIQUE, name, redirect_uris JSONB, secret_hash,
            auth_method, realm 'tenant'|'platform' NULL, tenant_id NULL, created_at, last_used_at)
mcp_auth_requests(id, client_id, redirect_uri, state, scope, resource, code_challenge, expires_at, used_at)
mcp_grants(id, realm, tenant_id, vertical, user_id, admin_id, client_id, client_name, scope,
           created_at, last_used_at, expires_at, revoked_at, revoked_by, revoke_reason)
mcp_codes(code_hash PK, grant_id, client_id, redirect_uri, code_challenge, expires_at, used_at)
mcp_refresh_tokens(token_hash PK, grant_id, expires_at, rotated_at, replaced_by)
-- CHECK في mcp_grants: tenant ⇒ tenant_id و user_id موجودان و admin_id فارغ، و platform ⇒ العكس
-- فهارس: mcp_grants(tenant_id) WHERE revoked_at IS NULL ، mcp_refresh_tokens(grant_id)

-- tenant 0023_mcp
mcp_calls(id BIGSERIAL, at, grant_id, client_name, user_id, tool, args JSONB, row_count, duration_ms, status, error_code)
-- فهرس mcp_calls(at DESC)؛ وفهارس الأداء في القسم 8
```

الربط في قاعدة الدليل لأن السيرفر يحتاجه **قبل** أن يعرف المتجر. سجل الاستدعاءات في قاعدة المتجر لأن مدخلاته بيانات تخص المتجر.

## 6) الأدوات

### 6.1 قواعد مشتركة

- `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
- مدخلات zod بصيغة `.strict()`، ومخرجات `structuredContent` مع نسخة نصية JSON.
- الأسماء بالإنجليزية، والوصف بالإنجليزية مع مرادفات عربية (النموذج يختار الأداة من الوصف).
- كل نتيجة فيها `meta`: اسم المتجر، العملة، الفترة، المنطقة الزمنية، `truncated`، `nextCursor`.
- 50 سجلاً افتراضياً و200 كحد أقصى، وحجم الرد حتى 60 ألف حرف (حد Claude نحو 150 ألف، وClaude Code نحو 25 ألف token).
- الأخطاء المفهومة تعود `isError: true` برسالة توضح التصحيح. الأخطاء الداخلية رسالة عامة + `requestId`.
- لا مدخل اسمه أو معناه متجر أو tenant، ويوجد اختبار يفحص كل الـ schemas.

### 6.2 أدوات الاستعلام العام (هي التي تغطي «كل شيء»)

| الأداة | الوظيفة |
|---|---|
| `get_store_profile` | المتجر، الفئة، الفروع، العملة، الضريبة، الموديولات المفعّلة |
| `list_data_sources` | كل المصادر المتاحة لهذا المتجر مع وصفها |
| `describe_data_source` | حقول المصدر وأنواعها وما يقبل الترشيح والتجميع |
| `query_records` | `source`، `filters[]`، `dateRange`، `fields`، `sort`، `limit`، `cursor` |
| `aggregate_records` | `count/sum/avg/min/max` مع `groupBy` (حقل، يوم، شهر) وترشيح |
| `get_record` | سجل كامل بمعرّفه |
| `search_store` | بحث نصي في العملاء والموردين والأصناف وأرقام الفواتير |

الترشيح: `eq, neq, in, gt, gte, lt, lte, contains, is_null`، بحد 10 شروط. أسماء الحقول تُحوَّل إلى SQL من `catalog.ts` فقط، والقيم parameters دائماً. حقول JSON الرقمية تُحوَّل بعد التأكد من `jsonb_typeof(...) = 'number'` حتى لا يُسقط سجل تالف الاستعلام.

### 6.3 أدوات التقارير (أرقام مطابقة للشاشات)

| الأداة | المصدر المُعاد استخدامه |
|---|---|
| `sales_summary` (مع مقارنة بفترة سابقة) | `kpiSummary`، `paymentSplit` |
| `sales_trend` | تجميع SQL بتوقيت المتجر، بنفس قاعدة `orderNetMinor` |
| `top_products` · `sales_by_category` | `topProducts`، `categoryDistribution` |
| `sales_breakdown` (كاشير، فرع، نوع الطلب، ساعة) | `orderNetMinor` |
| `item_profitability` | نفس حساب `pages/Inventory/ItemProfits.tsx` بعد نقله إلى `services/` |
| `income_statement` · `monthly_profits` | `incomeStatement`، `computeMonthlyProfits` |
| `balance_sheet` · `trial_balance` · `general_ledger` | `services/accounting/reports.ts` |
| `vat_return` · `cash_flow` | `vatReturnReport`، `cashFlowStatement` |
| `receivables_aging` · `payables_aging` | `partyAgingReport` |
| `party_statement` | `partyStatement` |
| `inventory_status` · `stock_shortages` | `computeStockShortage` + قيمة المخزون |
| `expiring_batches` | جدول `batches` |
| `treasury_summary` · `shifts_report` | `treasury`، `shiftHistory` |
| `hr_summary` | موظفون، حضور، سلف، رواتب |
| `activity_log` | `audit_log` |

أي حساب موجود حالياً داخل مكوّن React يُنقل أولاً إلى دالة في `services/` مع اختبار، ثم يستخدمه الاثنان.

### 6.4 تغطية النظام كاملاً

`catalog.ts` يعرّف لكل مصدر: المعرّف، الموديول والـ resource، مكان التخزين، الحقول، حقل التاريخ، والحقول الحساسة.

| المجال | المصادر |
|---|---|
| المبيعات | orders، sales_returns، deleted_invoices، shifts، promotions، sales_review |
| المشتريات | purchases، purchase_returns، suppliers، supplier_discounts |
| المخزون | items، categories، inventory، stock_movements، stock_orders، warehouses، batches |
| التصنيع | manufacturing_orders، recipes |
| العملاء | customers، customer_prices، customer_discounts، price_lists، installments |
| الخزينة | treasury، checks، banks، transfers، reconciliation |
| المحاسبة | journal_entries، chart_of_accounts، cost_centers، fixed_assets |
| الموارد البشرية | employees، attendance، loans، payroll |
| المبيعات المتنقلة | vehicles، operations، settlements، routes، agents، targets، commissions |
| المطاعم | tables، reservations، deliveries، drivers، delivery_zones، modifiers |
| النظام | users (بلا أسرار)، roles، branches، settings، audit_log |

**اختبار الاكتمال (إلزامي):** يمر على كل resource في `MODULES` غير `platform` وغير `planned`، ويفشل إن لم يكن له مصدر في `catalog.ts` أو سبب مكتوب في `EXCLUDED_RESOURCES`. وبالمثل لكل مجموعة في `BRIDGE_COLLECTIONS` ولكل مفتاح في `KV_OWNER`. هكذا أي قسم جديد لا يُنسى.

**لا يُعرض أبداً:** `password_hash`، كل `SECRET_FIELDS`، رموز الأجهزة، جداول `mcp_*`، السلال المعلّقة و`smart-pos-cart-storage-v2`. قائمة الحقول في `catalog.ts` هي المسموح، وأي حقل غير مذكور فيها لا يخرج.

### 6.5 نطاقات الربط

| Scope | المحتوى |
|---|---|
| `erp:read` | كل البيانات التشغيلية والمالية (إلزامي) |
| `erp:hr` | الرواتب والحضور والسلف وبيانات الموظفين |
| `erp:contacts` | هواتف وعناوين وبريد العملاء والموردين |

الثلاثة مختارة افتراضياً لأن المطلوب استعلام كامل، ويستطيع المالك إلغاء الأخيرين. بدونهما تُحذف البيانات من النتائج على السيرفر.

## 7) قسم الربط داخل النظام

**المكان:** الإعدادات ⇐ «الربط بالذكاء الاصطناعي» — `/settings/ai-connect`.

1. موديول `ai-connect` في `registry.ts`: كل الفئات، غير `core`، فيه resource `ai_connect` وصفحة `settings.ai-connect` بـ `webOnly: true`. يُضاف لـ `defaultModules` وللخطط `pro` (و`trial`/`enterprise` تشملانه لأنها `all`). الخطط مخزّنة في قاعدة الـ hub، فتأكد أن الـ migration تحدّث صف `pro` القائم.
2. حقل جديد `ownerOnly?: boolean` في `PageDef`، و`isOwner` في `AccessContext`. `canAccessPath` يرفض الصفحة لغير المالك، والقيمة الغائبة = رفض. الإخفاء للواجهة فقط؛ السيرفر يفرض `requireOwner` على كل `/api/mcp-connect/*`.
3. `permissionCatalog` يستبعد `ai_connect` حتى لا يظهر في شاشة الأدوار كأنه قابل للمنح.
4. تبويب جديد في hub الإعدادات (`core/modules/hubs.ts`).
5. المتاجر القائمة: `rolloutModuleMigrationSql('ai-connect')` ⇒ مقفول حتى يفعّله السوبر أدمن.

**محتوى الصفحة:**

- رابط MCP مع زر نسخ.
- ثلاث بطاقات (Claude / ChatGPT / Gemini) بخطوات قصيرة. النصوص في ملف واحد لأن شاشات هذه الأدوات تتغير.
- **الاتصالات الحالية:** الأداة، تاريخ الربط، آخر استخدام، الصلاحيات، زر «فصل»، وزر «فصل الكل».
- **سجل الاستخدام:** الوقت، الأداة، ما استُعلم عنه، عدد النتائج.
- **متقدم:** إنشاء client id/secret يدوي.
- تنبيه واضح: «ما تسأل عنه يُرسل إلى مزوّد أداة الذكاء الاصطناعي التي ربطتها ويخضع لسياسته».

الالتزام بقواعد الواجهة: عربي RTL مع ترجمة إنجليزية، ومكونات `components/ui/fields` فقط (بلا `<select>` أو `<input type="date">`).

**السوبر أدمن:** يفعّل أو يقفل الموديول من لوحة الميزات الحالية، ويرى في صفحة المتجر عدد الاتصالات وآخر استخدام مع زر «فصل كل اتصالات المتجر». لا يرى محتوى الاستعلامات. إجماليات المتاجر لها خادم مستقل (القسم 14).

## 8) الدقة والأداء والحدود

**التوقيت (فخ معروف):** دوال `services/dashboard/range.ts` تحسب «اليوم» بتوقيت الجهاز، وسيرفر Vercel على UTC. استدعاء `resolvePreset('today')` هناك يعطي يوماً خاطئاً لثلاث ساعات يومياً. لذلك:

- `server/mcp/time.ts` يحسب الحدود بـ `Intl` حسب دولة المتجر في الإعدادات (`SA` ⇒ `Asia/Riyadh`، وهو الافتراضي) ويمرر `ResolvedRange` جاهزاً.
- لا تستخدم على السيرفر: `resolvePreset`، `ledgerBounds`، `localDateKey`، `salesSeries`.
- التجميع اليومي في SQL بـ `AT TIME ZONE`.
- الأدوات تقبل `today, yesterday, last_7_days, last_30_days, this_month, last_month, this_year` أو `from/to`.

**القراءة الآمنة:** أضف `readTx` في `server/db/driver.ts` (يعمل مع Postgres وPGlite): `SET TRANSACTION READ ONLY` ثم `SET LOCAL statement_timeout = '10s'`. كل أداة تأخذ الـ `Queryable` منه ولا ترى `p.db`. كتابة `mcp_calls` تتم خارجه.

**الأداء:** ممنوع استدعاء `getState` أو `kvAll` (يقرآن المتجر كاملاً). أضف في `0023_mcp` فهارس تاريخ على `bridge_records` مثل `((data->>'createdAt')) WHERE collection = 'orders'`، ومثلها `date` لـ `purchases` و`treasury`. قِس بـ `EXPLAIN` على متجر فيه 20 ألف فاتورة؛ الهدف أقل من ثانيتين.

**الحدود:**

| الحد | القيمة |
|---|---|
| استدعاءات لكل ربط | 60 في الدقيقة |
| استدعاءات لكل متجر | 3000 في اليوم |
| طلبات `/api/mcp` غير المصادَقة و`/api/oauth/*` لكل IP | 60 كل 15 دقيقة للفاشل والتسجيل |
| ربط فعّال لكل متجر | 10 |
| مدى الفترة في التقارير | 366 يوماً |

`rateLimit` الحالي يسمح بالمرور إن تعطّل المخزن؛ لحدود MCP اجعله يرفض. ولا تضع حداً بالـ IP على الطلبات المصادَقة، لأن كل مستخدمي Claude يصلون من عناوين Anthropic نفسها.

**حقن الأوامر عبر البيانات:** اسم عميل أو ملاحظة قد يحتوي نصاً موجهاً للنموذج. الحماية: قراءة فقط، متجر واحد، لا أداة ترسل بيانات للخارج، و`instructions` في الخادم تذكر أن محتوى السجلات بيانات وليس تعليمات.

## 9) النشر

`vercel.json`: أضف قبل قاعدة `/api`:

```json
{ "source": "/.well-known/oauth-protected-resource", "destination": "/api" },
{ "source": "/.well-known/oauth-protected-resource/(.*)", "destination": "/api" },
{ "source": "/.well-known/oauth-authorization-server", "destination": "/api" }
```

وحدّث `server/vercelConfig.test.ts`. على VPS: مرّر `/.well-known/oauth-*` في nginx إلى الـ API. ويجب ألا يلتقطها `serveWebApp`.

| المتغير | الوصف |
|---|---|
| `PUBLIC_URL` | أصل الموقع مثل `https://app.example.com`. إلزامي لتفعيل MCP في الإنتاج. **لا يُستنتج من `Host`** |
| `MCP_ENABLED` | مفتاح إيقاف عام، افتراضي `false` |
| `PLATFORM_MCP_ENABLED` | مفتاح إيقاف خادم السوبر أدمن، افتراضي `false` |
| `CRON_SECRET` | حماية مسار التجميع على Vercel (M9) |
| `MCP_REDIRECT_HOSTS` · `MCP_CIMD_HOSTS` · `MCP_ALLOWED_ORIGINS` | توسعة القوائم المسموحة |

Claude وChatGPT وGemini يتصلون من الإنترنت، فالاختبار معها يحتاج نشراً عاماً بـ HTTPS (Vercel preview بلا حماية دخول، أو نفق). محلياً يُستخدم MCP Inspector أو Claude Code. إن وُجد جدار ناري فاسمح بعناوين [Anthropic](https://platform.claude.com/docs/en/api/ip-addresses) و[OpenAI](https://developers.openai.com/api/docs/guides/ip-addresses).

ثبّت الدومين النهائي قبل أن يربط العملاء: تغييره يغيّر `aud` ويُلزم الجميع بإعادة الربط.

## 10) المراحل

لا تنتقل لمرحلة قبل نجاح بوابتها. بعد كل مرحلة: `npx tsc --noEmit`، ثم `npm run build`، ثم `npx vitest run --maxWorkers=2` (بالتتابع)، وتحديث `ROADMAP.md` و`CHANGELOG.md`، وcommit مستقل.

### M0 — التجهيز ✅
- الفرع (القسم 3)، تثبيت الحزم، وADR جديد `docs/adr/0009-mcp-server.md`.
- `server/mcp/config.ts` مع التحقق من المتغيرات.
- **البوابة:** `npm run api:build` ينجح مع حزم MCP، والملف الناتج يعمل بـ `node`.

### M1 — الهوية والربط ✅
- الـ migrations الثلاث، `loadPrincipalByClaims`، توكن `mcp` في `TokenService`، و`grants.ts`.
- **البوابة:** اختبارات: توكن المتجر والمنصة مرفوضان على MCP والعكس، وإلغاء الربط يسري في الطلب التالي.

### M2 — خادم OAuth ✅
- كل مسارات 5.1، وDCR وCIMD والعميل اليدوي.
- **البوابة:** اختبارات القسم 11-ب كلها.

### M3 — خادم MCP وأول أداتين ⬜
- `/api/mcp`، `requireMcp`، `readTx`، `audit.ts`، الحدود، `get_store_profile` و`list_data_sources`.
- **البوابة:** عميل الـ SDK يعمل بالبروتوكولين (`2026-07-28` و2025)، واختبارات العزل 11-أ.

### M4 — الاستعلام العام ✅
- `catalog.ts` كاملاً وأدوات 6.2.
- **البوابة:** اختبار الاكتمال، واختبارات الحقن والحقول السرية.

### M5 — التقارير ✅
- أدوات 6.3 و`time.ts`.
- **البوابة:** لكل تقرير اختبار يقارن ناتج الأداة بناتج دالة الشاشة على نفس البيانات **بالهللة**، واختبار حدود اليوم مع `TZ=UTC`.

### M6 — واجهة الربط ⬜
- صفحة الربط، صفحة الموافقة، `ownerOnly`، وعناصر السوبر أدمن.
- **البوابة:** Playwright: المالك يربط ويفصل؛ مدير فرع وكاشير لا يريان الصفحة ويُرفضان بالرابط المباشر ومن الـ API.

### M7 — التجربة الحقيقية ⬜
- نشر على بيئة تجريبية ببيانات تجريبية، وربط Claude وChatGPT وGemini فعلياً.
- 25 سؤالاً بالعربية («كام مبيعات امبارح؟»، «مين أكتر عميل عليه فلوس؟»، «إيه اللي قرب يخلص؟») وتُسجَّل الأداة المختارة وصحة الرقم مقابل الشاشة.
- **البوابة:** 23 من 25 صحيحة على الأقل، و**صفر** أرقام مالية خاطئة. أداة لم تُجرَّب فعلياً تُكتب «غير مختبرة».

### M8 — الإطلاق ⬜
- مراجعة أمنية للفرق كاملاً، `npm audit --omit=dev`، دليل للمالك `docs/runbooks/mcp.md` (ربط، فصل، أعطال شائعة، إيقاف طارئ).
- تفعيل لمتجر تجريبي واحد أسبوعاً، ثم الباقي.
- **البوابة:** موافقة المالك.

### M9 — ربط السوبر أدمن ⬜
- القسم 14 كاملاً: `0005_platform_metrics`، مهمة التجميع، `/api/platform-mcp`، صفحة الربط في لوحة المنصة.
- يعتمد على M1–M5. يمكن تقديمه على M6–M8 إن أراد المالك.
- **البوابة:** اختبارات 11-د، ومطابقة إجمالي كل متجر في الملخص مع `sales_summary` لنفس المتجر والفترة **بالهللة**، وتجربة فعلية من أداة واحدة على الأقل.

## 11) الاختبارات الإلزامية

**أ) العزل** (على نمط `isolation.test.ts`: متجران بنفس الفئة وثالث بفئة أخرى، وبنفس اسم مستخدم المالك)
- كل أداة بتوكن المتجر A لا تُرجع أي سجل من B. ضع قيمة مميزة في كل متجر وابحث عنها في كل المخرجات.
- معرّف سجل من B بتوكن A ⇒ «غير موجود».
- توكن بـ `tid` معدّل ⇒ 401. ربط يخص متجراً مع توكن بمتجر آخر ⇒ 401.
- 50 طلباً متزامناً من متجرين بلا اختلاط، مع `maxTenantPools: 3`.
- لا `tenant` أو `store_id` في مدخلات أي أداة.

**ب) الصلاحيات وOAuth**
- كل أدوار القوالب ومعها دور `superuser` بلا `is_owner` ⇒ 403 عند الموافقة وعلى `/api/mcp-connect/*`.
- مالك فقد صفة المالك، أو أُوقف، أو غيّر كلمة المرور، أو أُوقف متجره، أو أُقفل الموديول ⇒ الطلب التالي مرفوض.
- PKCE خاطئ أو غائب أو `plain`؛ `redirect_uri` مختلف؛ `resource` مختلف؛ `code` منتهٍ أو مستخدم؛ `code` لعميل آخر.
- تدوير refresh token، وإعادة استخدامه ⇒ إلغاء الربط.
- DCR بعنوان رجوع غير مسموح، وCIMD بعنوان داخلي أو redirect.

**ج) البيانات**
- محاولة كتابة داخل `readTx` تفشل من Postgres نفسه (على Postgres حقيقي بـ `TEST_PG_ADMIN_URL` أيضاً).
- اسم حقل أو مصدر أو ترتيب فيه SQL ⇒ مرفوض.
- لا `password` ولا `hash` ولا `pin` في أي ناتج.
- بدون `erp:hr` أو `erp:contacts` لا تظهر حقولهما، ولا يمكن الترشيح أو الترتيب بها.
- موديول مقفول لا تظهر مصادره.

**د) خادم السوبر أدمن**
- توكن MCP لمالك متجر على `/api/platform-mcp` ⇒ 401، والعكس. وكذلك جلسات المتجر والمنصة العادية.
- طلب تصريح برابط المنصة لا يُوافَق عليه بجلسة متجر، وطلب برابط المتجر لا يُوافَق عليه بجلسة منصة.
- refresh token لربط متجر لا يصدر توكن منصة حتى لو أُرسل `resource` المنصة.
- مشرف بلا تحقق بخطوتين، أو رمز خاطئ أو مستخدم ⇒ مرفوض. إيقاف المشرف أو تعطيل التحقق بخطوتين ⇒ الطلب التالي مرفوض.
- ضع اسم عميل ورقم فاتورة وراتباً مميزاً في متجر، وتأكد أنها لا تظهر في أي ناتج ولا في الجداول الملخصة.
- متجران بعملتين مختلفتين لا يُجمعان في رقم واحد.
- متجر قاعدته معطلة لا يوقف الباقي، ويظهر في `missingStores`.
- مهمة التجميع مع `maxTenantPools: 3` لا تقطع طلبات متاجر تعمل في نفس الوقت.

## 12) خارج هذا الإصدار

| البند | السبب |
|---|---|
| الكتابة (إنشاء فاتورة، تعديل سعر) | تحتاج تأكيداً لكل عملية وتصميماً مستقلاً |
| ربط الموظفين بصلاحياتهم | المالك قرر المالك فقط. التصميم يسمح به لاحقاً لأن كل طلب يحمل `TenantPrincipal` كاملاً |
| دخول السوبر أدمن على تفاصيل متجر (فواتير، عملاء، رواتب) عبر MCP | بيانات تخص صاحب المتجر؛ تحتاج موافقته وتصميم «دخول للدعم» مستقلاً |
| النسخة المكتبية | بلا سيرفر عام |
| النشر في متجر تطبيقات Claude/ChatGPT | بعد استقرار الإطلاق؛ لكل متجر مراجعة وشروط |

**قيود من طرف الأدوات (لا نتحكم فيها):** Claude المجاني يسمح بموصّل واحد. وإضافة موصّل مخصص في ChatGPT وGemini تعتمد على الخطة والدولة ونوع الحساب وتتغير، فراجعها وقت M7 ولا تَعِد بها العميل قبل تجربتها.

## 13) المراجع

- [مواصفة MCP 2026-07-28: التغييرات](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx) · [النقل عبر HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) · [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [Claude: المصادقة](https://claude.com/docs/connectors/building/authentication) · [Claude: إضافة موصّل](https://claude.com/docs/connectors/custom/add-unlisted)
- [ChatGPT: المصادقة](https://developers.openai.com/apps-sdk/build/auth)
- [Gemini Enterprise](https://docs.cloud.google.com/gemini-enterprise/client/team/admin/custom-mcp-server) · [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md)

## 14) ربط السوبر أدمن

مشرف المنصة يربط أداته برابط مختلف ويسأل: «كام إجمالي مبيعات كل المتاجر الشهر ده؟»، «مين أعلى 5 متاجر؟»، «مين تجربته هتخلص الأسبوع ده؟»، «مين وقف استخدام؟».

### 14.1 الفرق عن ربط المتاجر

| | المتاجر | السوبر أدمن |
|---|---|---|
| الرابط | `/api/mcp` | `/api/platform-mcp` |
| من يربط | مالك المتجر | مشرف منصة نشط ومعه التحقق بخطوتين |
| مفتاح التوكن | `mcp-access-v1` | `mcp-platform-access-v1` |
| محتوى التوكن | `gid, uid, tid, v, sv, scope` | `gid, aid, sv, scope`، بلا `tid` |
| Scopes | `erp:*` | `platform:read`، و`platform:contacts` (بيانات تواصل أصحاب المتاجر، غير مختار افتراضياً) |
| مدة الربط | حتى 180 يوماً | حتى 30 يوماً ثم موافقة جديدة |
| البيانات | تفاصيل متجر واحد | إجماليات كل المتاجر |
| السجل | `mcp_calls` في قاعدة المتجر | `platform_audit` بـ `action = 'mcp.call'` |

المشترك: خادم OAuth نفسه (`issuer` واحد)، قواعد العملاء والتوكنات والحدود في القسم 5، ومكوّنات النقل. **غير مشترك:** ملف الأدوات، دالة التحقق، والسياق. خادم المتاجر لا يستورد أي شيء من `server/mcp/platform/`، ويوجد اختبار يفحص ذلك.

- بيانات المورد: `/.well-known/oauth-protected-resource/api/platform-mcp`، وقاعدة `vercel.json` في القسم 9 تغطيها. النسخة بلا مسار تبقى لخادم المتاجر.
- مفتاح إيقاف مستقل `PLATFORM_MCP_ENABLED`، افتراضي `false`.

### 14.2 الموافقة وفحص كل طلب

1. `authorize` بـ `resource` المنصة يحوّل إلى `/#/platform/connect?request=<id>`.
2. المسارات `/api/platform/mcp-connect/*` خلف `requirePlatform` (الـ cookie `erp_platform`).
3. الموافقة تشترط `totp_enabled` + كلمة المرور + **رمز تحقق جديد** عبر `checkSecondFactor` الموجودة، التي تمنع إعادة استخدام الرمز. الفشل يُحسب بـ `recordFailure`.
4. مشرف بلا تحقق بخطوتين يرى رابط تفعيله ولا يستطيع المتابعة.
5. `requirePlatformMcp` في كل طلب: التوقيع و`aud` ← الربط فعّال ونوعه `platform` ← المشرف `active` و`session_version` مطابق ← `totp_enabled`.

كل إنشاء أو إلغاء ربط يُكتب في `platform_audit`. كل المشرفين يرون كل الاتصالات ويستطيعون فصلها.

### 14.3 مصدر الإجماليات: جداول ملخصة

لكل متجر قاعدة مستقلة، ففتح كل القواعد مع كل سؤال بطيء ويتجاوز مهلة Vercel (30 ثانية). لذلك تُحسب ملخصات يومية مسبقاً:

```sql
-- directory 0005_platform_metrics: مجاميع فقط، بلا أسماء أو سجلات
platform_daily_metrics(tenant_id, vertical, day DATE, currency, orders INT, net_sales BIGINT, refunds BIGINT,
                       discounts BIGINT, vat BIGINT, cash BIGINT, card BIGINT, credit BIGINT,
                       purchases BIGINT, computed_at, PRIMARY KEY (tenant_id, day))
platform_store_stats(tenant_id PRIMARY KEY, users, branches, items, customers, last_order_at,
                     last_activity_at, database_bytes, last_success_at, last_error, last_full_at)
```

المبالغ بالهللة، واليوم بتوقيت كل متجر (`server/mcp/time.ts`)، والحساب بنفس دوال `sales_summary` وليس بصيغة جديدة.

> هذا يغيّر المبدأ المكتوب في `server/platform/management.ts`: «the platform never copies store data». وثّقه في `docs/adr/0010-platform-metrics.md`: يُنسخ **مجموع يومي فقط**، ولا يُنسخ أي سجل أو اسم. حدّث التعليق نفسه.

**مهمة التجميع** `server/platform/metrics.ts`:

- كل مرة: آخر 35 يوماً لكل متجر. وكل أسبوع: كامل التاريخ، لالتقاط إلغاء فاتورة قديمة.
- كل متجر داخل `readTx`، ثم يُستبدل ما يخصه في الملخص داخل transaction واحدة.
- متجران كحد أقصى في نفس الوقت. فشل متجر يُسجَّل في `last_error` ولا يوقف الباقي.
- **فخ:** لا تستخدم `topo.tenant()` هنا. عدد اتصالاته محدود (5 على Vercel) ويغلق الأقدم، فيقطع طلبات متاجر تعمل. افتح اتصالاً خاصاً بـ `topo.cluster(server_key).connect(db_name, { max: 1 })`، وطبّق نفس فحص `tenant_info`، ثم أغلقه.
- قفل (`pg_try_advisory_lock` على اتصال واحد، أو صف قفل بمهلة) حتى لا تعمل نسختان معاً.
- التشغيل: على VPS مجدول كل ساعة بنمط `startBackupSchedule`. على Vercel لا توجد مهام دائمة: Vercel Cron يستدعي `GET /api/internal/metrics-refresh` بـ `Authorization: Bearer <CRON_SECRET>`، ويعالج دفعة ضمن المهلة بدءاً بالأقدم تحديثاً. راجع عدد مرات التشغيل المسموحة في خطة Vercel. ويدوياً: `npm run platform -- refresh-metrics`.

### 14.4 الأدوات

كلها قراءة فقط، من قواعد الدليل والـ hubs، ولا تفتح قاعدة أي متجر.

| الأداة | الوظيفة |
|---|---|
| `platform_overview` | عدد المتاجر بالحالة والفئة والخطة، وإجمالي مبيعات الفترة، وعدد الطلبات |
| `platform_sales_totals` | المبيعات والضريبة والمرتجعات والمشتريات، مجمّعة حسب متجر أو فئة أو خطة أو يوم أو شهر، مع مقارنة بفترة سابقة |
| `rank_stores` | ترتيب المتاجر بالمبيعات أو الطلبات أو النمو، تصاعدياً أو تنازلياً |
| `list_stores` · `get_store` | بيانات المتجر: الاسم، الفئة، الخطة، الحالة، تاريخ الإنشاء، الاستخدام، الموديولات |
| `subscriptions_report` | تجارب تنتهي قريباً، متأخرون في السداد، موقوفون، ملغون |
| `store_activity` | متاجر بلا مبيعات أو بلا نشاط منذ عدد أيام |
| `platform_health` | أحجام القواعد، إصدار المخطط، متاجر فشل تجهيزها أو تجميعها |
| `platform_audit_log` | سجل عمليات المشرفين |

- كل إجمالي معه `asOf` (وقت آخر تجميع) و`missingStores` (متاجر لم تُحسب)، حتى لا يُعرض رقم ناقص كأنه كامل.
- عملات مختلفة ⇒ مجموع منفصل لكل عملة. ممنوع جمعها.
- المتاجر التجريبية (`DEMO_STORES`) مستبعدة إلا مع `include_demo: true`.
- لا توجد أداة لإيراد الاشتراكات الفعلي، لأن النظام لا يسجّل مدفوعات اشتراك المتاجر. `plans.price_monthly` سعر معلن فقط؛ إن عُرض فباسم «القيمة الشهرية المتوقعة» وليس «إيراد».
- `get_store` يقبل معرّف متجر، وهذا مسموح هنا فقط. لا يخالف S1 لأن الخادم مختلف.

### 14.5 الواجهة

قسم «الربط بالذكاء الاصطناعي» في لوحة المنصة، `/platform/ai-connect`، بجانب «سجل المنصة» في `pages/platform/PlatformApp.tsx`:

- الرابط وخطوات الربط (نفس مكوّنات صفحة المتجر)، والاتصالات الحالية وزر الفصل، وإنشاء عميل يدوي.
- وقت آخر تجميع، والمتاجر التي فشل تجميعها، وزر «حدّث الآن» بحد مرة كل 10 دقائق.

## 15) رسالة البدء لـ Antigravity

```text
اقرأ CLAUDE.md ثم docs/MCP_PLAN.md كاملاً قبل أي كود.
نفّذ مرحلة واحدة فقط في كل مرة، بالترتيب من M0. لا تبدأ مرحلة قبل نجاح بوابة السابقة.
قواعد القسم 1 (S1 إلى S10) لا تُخفَّف لأي سبب، ولا لتنجيح اختبار.
لا تعدّل migration موجودة. لا تعِد كتابة حساب مالي موجود في services/.
الملفات والأسماء المذكورة تم التحقق منها يوم 2026-12-28؛ إن وجدت اختلافاً فاتبع الكود واذكر الفرق.
لا تدمج في main ولا تنشر ولا تعمل push بدون موافقة صريحة مني.
في نهاية كل مرحلة أعطني: ما تغيّر، الأوامر التي شغّلتها ونتائجها الفعلية، وما لم يُختبر. ثم انتظر موافقتي.
ابدأ الآن بـ M0.
```
