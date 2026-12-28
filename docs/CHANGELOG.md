# Changelog

## 2026-12-28 — إصلاح بنود المراجعة المستقلة لخادم MCP

- **الربط والأمان:** العميل اليدوي يعمل لمتجره فقط، وشاشة الموافقة تعرض عنوان الرجوع الحقيقي (`befa994`). تغيير كلمة المرور أو 2FA يُنهي الربط، والتجديد لا يعيده (`5cc1f8f`، هجرة `directory 0006`). التجديد المتزامن لا يفصل المتجر (`2e202a6`، هجرة `directory 0007`). حد الـ IP يحسب المحاولات الفاشلة فقط، لأن Claude وChatGPT يخدمان متاجر كثيرة من عناوين مشتركة (`06929c0`).
- **صحة البيانات:**
  - حقول كل المصادر المخزنة بالمفاتيح طابقت ما تحفظه الشاشات فعلاً (`f05029f`). الوصفات تُقرأ من الصنف نفسه بدل المستند القديم `bom_recipes`، ورقم الفاتورة `invoiceNumber` أضيف للطلبات والبحث.
  - تفصيل المبيعات حسب الفرع كان يفشل. اختبار يشغّل كل أداة بكل اختياراتها كشف أيضاً فشل التصفية بالتاريخ على 8 مصادر، منها العملاء والموردون والتوصيل، وقد أُصلحت (`56547de`).
  - `aggregate_records` لا يجمع الملغى إلا بطلب صريح، وأضيف `netTotal` و`netAmount` بعد المرتجع. ضريبة ومشتريات المنصة أصبحت بعد المرتجع والإلغاء، وأعمار الموردين مطابقة لشاشة التقارير (`b5649be`).
  - المقارنة بالفترة السابقة في المنصة تطبق نفس الفلاتر، و`unavailableVerticals` يوضح أي نشاط لم يُقرأ (`35af5a7`).
- **السرعة:** التقارير والإحصائيات تقرأ الفترة المطلوبة عبر الفهارس (`4922405`، هجرة `tenant 0024`: فهرس الورديات كان على حقل غير موجود). على 20,000 فاتورة (PGlite، وسيط 5 مرات) قراءة الفواتير: قبل 233ms؛ بعد 1.5ms لأسبوع، و4.4ms لشهر، و48ms لسنة.
- **التشغيل:** أخطاء الأدوات وفشل التدقيق في سجل السيرفر بدون بيانات المتجر (`eef8a5e`)، تحديث يدوي مرة كل 10 دقائق وحذف صفوف OAuth المنتهية (`9bd0376`)، وCron يومي على Vercel.
- **التحقق الفعلي:** `npx tsc --noEmit` (0 أخطاء)، `npm run build` و`api:build` و`server:build` (نجحت)، `npx vitest run` على نصفين (129 ملفاً: 1170 ناجح، 2 متخطى)، `npx playwright test e2e/mcp-connect.spec.ts` (3/3)، وتشغيل اختبارات الأدوات والمصادر والسرعة على PostgreSQL 18.3 حقيقي مؤقت (126/126)، و`npm audit --omit=dev` (0 ثغرات).
- **لم يُختبر:** الاتصال الفعلي من Claude وChatGPT وGemini (M7)، وباقي ملفات Playwright لأنها تحتاج بيئة `dev:local`.

## 2026-12-28 — الموجة 3 من MCP: المراجعة المتبادلة، إثبات الاختبارات الأمنية، الأداء، ودليل التشغيل

- **إصلاحات المراجعة المتبادلة (A↔B↔C):**
  - **OAuth والأمان (`C→A`):** التحقق من `client_id` و`resource` قبل تدوير `refresh_token` في [`token.ts`](../server/mcp/oauth/token.ts)، وإبطال الطفل السابق أثناء نافذة السماح `30s` في [`grants.ts`](../server/mcp/oauth/grants.ts)، ورفض `https://` غير المدرجة في `cimdHosts` قبل قراءة الكاش في [`clients.ts`](../server/mcp/oauth/clients.ts)، وتطبيق `failClosedRateLimit` على `passwordLimiter` في [`index.ts`](../server/mcp/oauth/index.ts).
  - **الاستعلام والمنصة (`A→B`):** فحص `coveredResources` في `isSourceEnabled` وحماية حقول `datetime` عبر `safeTimestampSql` في [`read.ts`](../server/mcp/sources/read.ts)، وتقييد `audit_log.changes` بنطاق `erp:hr` في [`catalog.ts`](../server/mcp/sources/catalog.ts)، وإضافة `previousTotalsByCurrency` والترتيب المعزول حسب العملة في [`platform/tools.ts`](../server/mcp/platform/tools.ts).
  - **التقارير والواجهات (`B→C`):** تمرير `resourceId` الدقيق (`pos_reports`، `monthly_profits`، `stock_balances`، `customer_accounts`، `supplier_accounts`، `treasury`) في [`salesReports.ts`](../server/mcp/tools/salesReports.ts) و[`accountingReports.ts`](../server/mcp/tools/accountingReports.ts) و[`opsReports.ts`](../server/mcp/tools/opsReports.ts)، وعرض ملاحظات الدليل في [`PlatformAiConnect.tsx`](../pages/platform/PlatformAiConnect.tsx)، وتوحيد بوابة `perms.can('ai_connect', 'manage')` في [`AiConnect.tsx`](../pages/Settings/AiConnect.tsx).
- **إثبات الاختبارات الأمنية (6 طفرات فردية):** تعطيل `isOwner` و`revoked_at` و`tid` (بعد سد فجوة اختبار في [`grants.test.ts`](../server/mcp/grants.test.ts)) و`aud` و`READ ONLY` و`totp_enabled` أدى لفشل الاختبارات المخصصة وإعادة الكود نظيفاً.
- **الأداء والتشغيل:** قياس أداء 20,000 فاتورة على PGlite (`EXPLAIN ANALYZE`: `12.285ms` عبر `bridge_records_orders_created_idx`، `query_records`: `83ms`، `sales_summary`: `252ms`)، وإنشاء [`docs/runbooks/mcp.md`](runbooks/mcp.md) مع قائمة الـ 25 سؤالاً لـ M7.
- **التحقق الفعلي:** `npx tsc --noEmit` (0 أخطاء)، `npm run build` (2470 وحدة)، `npm run api:build` (`4.3mb`)، `npx vitest run --maxWorkers=2` (124 ملفاً: 1031 ناجح، 2 متخطى)، و`npx playwright test e2e/mcp-connect.spec.ts` (3/3 ناجح).

## 2026-12-28 — الموجة 2 من MCP: النقل والعزل، ملخصات وأدوات السوبر أدمن، وواجهات الربط (M3، M6، M9)

- **M3 (طبقة النقل والعزل):**
  - إضافة [`server/mcp/auth.ts`](../server/mcp/auth.ts) (`requireMcp` و`requirePlatformMcp`)، و[`server/mcp/audit.ts`](../server/mcp/audit.ts)، و[`server/mcp/server.ts`](../server/mcp/server.ts)، و[`server/mcp/http.ts`](../server/mcp/http.ts) بحدود fail-closed (`60/د` لكل ربط، `3000/يوم` لكل متجر، `60/15د` لغير المصادَق) وفحص `Origin`.
  - حذف `server/mcp/runtime.ts` وتصديره من [`server/vercelEntry.ts`](../server/vercelEntry.ts)، وتحديث [`vercel.json`](../vercel.json) لمسارات `/.well-known/oauth-*`.
  - اختبارات [`transport.test.ts`](../server/mcp/transport.test.ts) (البروتوكولان `2026-07-28` و2025) و[`isolation.test.ts`](../server/mcp/isolation.test.ts) (اختبار تلقائي لكل أداة من `tools/list` + 50 طلباً متزامناً).
- **M9 (السوبر أدمن):**
  - إضافة [`server/platform/metrics.ts`](../server/platform/metrics.ts) (اتصال معزول `{ max: 1 }` مع فحص `tenant_info` و`readTx`، قفل ذرّي، مسار `/api/internal/metrics-refresh` بـ `CRON_SECRET`، مجدول VPS في [`server/index.ts`](../server/index.ts)، وأمر CLI `refresh-metrics`)، و9 أدوات في [`server/mcp/platform/tools.ts`](../server/mcp/platform/tools.ts)، و[`ADR-0010`](adr/0010-platform-metrics.md).
- **M6 + واجهة M9:** إضافة [`services/web/mcpApi.ts`](../services/web/mcpApi.ts) و[`AiConnect.tsx`](../pages/Settings/AiConnect.tsx) و[`ConnectAuthorize.tsx`](../pages/ConnectAuthorize.tsx) و[`PlatformAiConnect.tsx`](../pages/platform/PlatformAiConnect.tsx) و[`PlatformConnectAuthorize.tsx`](../pages/platform/PlatformConnectAuthorize.tsx) وبطاقة اتصالات المتجر في [`PlatformApp.tsx`](../pages/platform/PlatformApp.tsx).
- **التحقق الفعلي:** `npx tsc --noEmit` (0 أخطاء)، `npm run build` (2470 وحدة)، `npm run api:build` (`4.3mb`)، `npm run server:build` (`4.3mb`)، `npx vitest run --maxWorkers=2` (124 ملفاً: 1025 ناجح، 2 متخطى)، و`npx playwright test e2e/mcp-connect.spec.ts` (3/3 ناجح).

## 2026-12-28 — الموجة 1 من MCP: الهوية، OAuth 2.1، الاستعلام العام، والتقارير (M1، M2، M4، M5)

- **الخطوة 0 (قبل الوكلاء):**
  - إصلاح [`server/mcp/config.ts`](../server/mcp/config.ts) لتجاهل أخطاء متغيرات MCP و`CRON_SECRET` مع تحذير بدون تسريب القيم عند تعطيل الخادمين، مع بقاء الرفض الصارم عند التفعيل.
  - تحديث `es-toolkit` إلى `1.54.0` (`npm audit --omit=dev` = `0 vulnerabilities`).
  - إضافة [`server/mcp/contracts.ts`](../server/mcp/contracts.ts)، و`readTx` في [`server/db/driver.ts`](../server/db/driver.ts) و[`server/mcp/readTx.ts`](../server/mcp/readTx.ts)، و[`server/mcp/time.ts`](../server/mcp/time.ts) بتوقيت المتجر، والهجرات المحجوزة (`directory 0004/0005`، `hub 0007`، `tenant 0023`)، وموديول `ai-connect` وخاصية `ownerOnly` و`isOwner`.
- **M1 وM2 (الأمان وOAuth 2.1):** فصل 4 مفاتيح توقيع و`audience` في [`server/auth/tokens.ts`](../server/auth/tokens.ts)، واستخراج `loadPrincipalByClaims` في [`server/auth/service.ts`](../server/auth/service.ts)، وتنفيذ [`server/mcp/oauth/`](../server/mcp/oauth/index.ts) (DCR، CIMD محمي ضد SSRF، عميل يدوي بـ hash، PKCE `S256`، تدوير refresh token وإلغاء فوري، ومسارات `/api/mcp-connect/*` و`/api/platform/mcp-connect/*` مع التحقق بخطوتين).
- **M4 (الاستعلام العام):** فهرس [`server/mcp/sources/catalog.ts`](../server/mcp/sources/catalog.ts) لكل المجالات الـ 11 مع قائمة استثناءات صريحة واختبار اكتمال، ومحرك [`server/mcp/sources/read.ts`](../server/mcp/sources/read.ts) و7 أدوات في [`server/mcp/tools/general.ts`](../server/mcp/tools/general.ts).
- **M5 (التقارير):** استخراج [`computeItemProfitability`](../services/inventory/itemProfitability.ts) من [`ItemProfits.tsx`](../pages/Inventory/ItemProfits.tsx)، وتنفيذ 23 أداة تقارير في [`server/mcp/tools/reports.ts`](../server/mcp/tools/reports.ts) مطابقة لدوال الشاشة بالهللة.
- **التحقق الفعلي:** `npx tsc --noEmit` (0 أخطاء)، `npm run build` (2464 وحدة)، `npm run api:build` (`dist-server/vercel.cjs` 4.1mb)، و`npx vitest run --maxWorkers=2` (121 ملفاً: 1012 ناجح و2 متخطى).

## 2026-12-28 — تجهيز خادم MCP (المرحلة M0)

- **الفرع والاعتماديات:** إنشاء فرع `feat/mcp` من `feat/verticals-integration` ودمج `feat/verticals-complete` فيه. تثبيت حزم MCP v2 الرسمية (`@modelcontextprotocol/server` 2.6.0 و`@modelcontextprotocol/node` 2.1.3 و`zod` 4.6.7).
- **الإعدادات والتحقق:** إضافة [`server/mcp/config.ts`](../server/mcp/config.ts) لإدارة `MCP_ENABLED` و`PLATFORM_MCP_ENABLED` (افتراضياً `false`) و`PUBLIC_URL` (إلزامي بـ `https://` في الإنتاج عند التفعيل، ولا يُستنتج من `Host`) وقوائم `MCP_REDIRECT_HOSTS` و`MCP_CIMD_HOSTS` و`MCP_ALLOWED_ORIGINS` و`CRON_SECRET` والحدود التشغيلية (`MCP_LIMITS`)، وربطه في [`server/config.ts`](../server/config.ts).
- **التحقق من التجميع:** إضافة [`server/mcp/runtime.ts`](../server/mcp/runtime.ts) وتصديره من [`server/vercelEntry.ts`](../server/vercelEntry.ts) لتضمين حزم MCP v2 في حزمة CommonJS والتحقق منها عبر `node`.
- **التوثيق المعماري:** إضافة [`docs/adr/0009-mcp-server.md`](adr/0009-mcp-server.md) وتحديث [`docs/adr/README.md`](adr/README.md).
- **التحقق الفعلي:** `npx tsc --noEmit` (0 أخطاء)، `npm run build` (2460 وحدة)، `npm run api:build` (`dist-server/vercel.cjs` 4.0mb)، `npm run server:build` (`dist-server/index.cjs` 3.1mb)، فحص `node` لـ `api/index.js` و`verifyMcpSdkRuntime()`، و`npx vitest run --maxWorkers=2` (110 ملفات: 964 ناجح و2 متخطى، منها 13 اختباراً جديداً في `server/mcp/config.test.ts`).

## 2026-12-25 — السيرفر يرفض السعر الأقل من المسجل والخصم غير المستحق

- **المشكلة:** السيرفر كان يراجع مجاميع الفاتورة ولا يقارن السعر بالكتالوج، فيمكن لكاشير يعدّل الطلب أن يبيع بأي سعر أو خصم.
- **الحل:** (`server/security/salePricing.ts`، `services/pos/saleRules.ts`) كل فاتورة جديدة تُقارن بسعر الصنف والحجم والإضافات وقائمة الأسعار وسعر العميل ورسوم منطقة التوصيل، وخصمها بالعروض وخصم العميل. الأقل من ذلك يحتاج صلاحية «تعديل السعر» أو «خصم» على شاشة الكاشير، وإلا تذهب الفاتورة إلى «فواتير تحتاج مراجعة» دون نقدية أو مخزون.
- **الأسعار السابقة:** migration `0020_price_versions` يحفظ كل سعر يتغير، ويُقبل حتى 72 ساعة بعد تغييره (جهاز بلا إنترنت أو طاولة مفتوحة).
- **حدود:** الأصناف تُطابق باسم الحجم والإضافة المسجلين على الفاتورة؛ السيرفر لا يعرف إن سُلّم للعميل صنف مختلف. نسخة سطح المكتب المستقلة لا تمر بهذا الفحص.
- **التحقق:** `sale-pricing.test.ts` واختبارا الهجوم اللذان كانا متخطَّيين، و`e2e/sale-pricing.spec.ts` بحساب كاشير (طاولة بعرض وحساب مقسّم).

## 2026-12-25 — استكمال السوبر ماركت والكافيه والمطعم، وسلامة البيانات، والأمان، والسرعة

- **سلامة البيانات (R6):** البيعة دفعة واحدة محفوظة على الجهاز، والسيرفر يحسب المخزون والأرصدة وإجمالي الوردية من الحركات الجديدة. الفاتورة المرفوضة لا تترك نقدية ولا مخزوناً ولا قيداً، وتظهر في «فواتير تحتاج مراجعة».
- **سوبر ماركت:** خصم دفعات الصلاحية تلقائياً، ومنع بيع الصنف الذي انتهت كل كميته، ودرج الوردية المتوقع.
- **كافيه:** شاشة عرض الطلبات (G1)، ومجموعات الإضافات بخصم مخزونها (G2). **إصلاح:** وصفة 18 جم على خامة بالكيلو كانت تخصم 18 كجم.
- **مطعم:** الحجوزات (G5) والتوصيل بالسائقين وتسوية نقديتهم (G3)، والمطبخ يغيّر حالة التحضير فقط.
- **الأمان:** منع الكاشير من تعديل الخزينة أو فاتورة محفوظة، وعزل الفروع في الفواتير والمشتريات والخزينة والورديات، ومنع الاستيلاء على حساب أعلى صلاحية، وحد الائتمان على السيرفر.
- **السرعة:** قراءات متوازية وضغط gzip. قياس `scripts/bench-bridge.mts` على 20,000 فاتورة: تحميل بيانات المتجر 1570 ← 1167 مللي ثانية و19.8 ← نحو 1.2 ميجابايت، وحفظ البيعة 20 ← 12 مللي ثانية (تشغيل واحد لكل نسخة).
- **الواجهة:** الشريط العلوي والجداول الفارغة على الموبايل، وقوائم الاختيار تعرض كل الأصناف بدل أول 200.
- **التحقق:** `tsc` بلا أخطاء، والبناء ناجح، و`vitest` 108 ملفات: 938 ناجح و4 متخطى. في متصفح Edge وPostgres: كل الصفحات للفئات الثلاث (`e2e/pages.spec.ts`)، وجهازان مع انقطاع النت، ودورة التوصيل والإضافات والصلاحية، وصفحات 6 أدوار (`e2e/roles.spec.ts`).
- **متبقٍ:** [VERTICALS_COMPLETION_PLAN](VERTICALS_COMPLETION_PLAN.md) القسم 5.

## 2026-12-18 — الطباعة تطبع الفاتورة فقط + فلاتر لوحة التحكم على الشمال

- **الطباعة:** زر "طباعة / حفظ PDF" كان بيطبع الـ iframe اللي جوه صفحة التطبيق، فكان بيطلع معاه جزء من هيكل الصفحة. دلوقتي `printHtmlInSeparateWindow` (`utils/documentViewer.ts`) بتكتب المستند في نافذة فاضية وتطبعها هي بس. الـ iframe بقى للمعاينة فقط. اختبارات في `tests/documentViewer.test.ts`.
- **لوحة التحكم:** فلاتر (الفترة) في بطاقات توزيع الأقسام، والأصناف الأكثر طلباً، والمبيعات، والمؤشرات، وطرق الدفع اتحطت على الشمال بدل اليمين (`pages/Dashboard.tsx`).

## 2026-12-18 — موبايل: شريط البحث والفلاتر في صف واحد، وإصلاح تداخل نافذة الصنف

- **المشكلة:** في الموبايل تتوزع أدوات الصفحات (البحث، الفلاتر، زر "جديد") على أكثر من سطر، وفي نافذة "صنف جديد" يخرج مربعا **الأحجام/الأنواع** و**الإضافات** عن حدود النافذة ويتداخلان مع اللي فوقهم.
- **الحل:**
  - صفوف الأدوات (`toolbar-row`) في ~30 صفحة قائمة تبقى في سطر واحد على الموبايل (`index.css`)، والبحث يتمدد ليملأ المساحة، والنص يصغر قليلاً؛ لا يُخفى أي عنصر ولا نص.
  - أزرار الأيقونات في الأدوات لها `aria-label` عشان تفضل واضحة لقارئ الشاشة.
  - صفحة الأصناف: الأقسام تبقى مرة واحدة في الصف، وزر عرض الشبكة/القائمة يظهر على الديسكتوب فقط (الموبايل دايماً شبكة).
  - النوافذ المنبثقة على الموبايل: النافذة نفسها هي اللي تتمرر (مش صندوق داخلي)، فكل الأقسام زي الأحجام والإضافات تفضل داخل خلفية النافذة، وزر الحفظ يظهر تحتها.
  - صفوف الأحجام والإضافات تلف على سطرين لو الشاشة ضيقة بدل ما تدفع العناصر لبرا.
- **التحقق:** `npx tsc --noEmit` بدون أخطاء، `npm run build` نجح، `npx vitest run` — 763 نجح، وفشل اختبارين (`server/platform.test.ts`، `server/bridge/j2-journal-table.test.ts`) بـ ECONNRESET في التشغيل الكامل وينجحوا منفردين (نفس الحالة المعروفة).

## 2026-12-18 — الصفحات تنهار بعد كل نشر جديد (ملفات الصفحات القديمة 404)

- **المشكلة:** بعد كل نشر تتغير أسماء ملفات الصفحات (hash)، والتبويب المفتوح قبل النشر يطلب الأسماء القديمة فيحصل 404 ثم «Failed to fetch dynamically imported module» وتنهار الصفحة.
- **الحل:** `utils/chunkReload.ts`: عند فشل تحميل ملف صفحة (حدث `vite:preloadError` أو من `ErrorBoundary`) يُعاد تحميل الصفحة **مرة واحدة** لجلب النسخة الجديدة، مع حارس 30 ثانية يمنع حلقة إعادة التحميل. اختبار `utils/chunkReload.test.ts`.
- **أيقونات `manifest.json`:** حُذفت أيقونتا flaticon الخارجيتان لأن CSP تحجبهما (خطأ في الكونسول)؛ وأُضيف `mobile-web-app-capable`.
- **لم يُعالَج:** تحذيرات أبعاد الرسوم البيانية (`width(-1)`) وطلب `/api/data/batches` الذي يرجع 403 لمستخدم بلا صلاحية الدفعات.
- **ملاحظة الاختبارات:** `server/bridge/j2-journal-table.test.ts` و`server/platform.test.ts` يفشلان أحياناً في التشغيل الكامل بـ `ECONNRESET` (خادم HTTP محلي) وينجحان منفردين.


## 2026-12-18 — الصفر في حقول الأرقام placeholder وليس قيمة

- **المشكلة:** حقل الرقم الذي قيمته 0 كان يعرض «0» فعلياً، فكتابة 10 تتطلب مسح الصفر أولاً.
- **الحل:** مكوّن `NumberInput` (`components/ui/fields`) بدل `<input type="number">`: القيمة 0 أو الفارغة تظهر **حقلاً فارغاً** وplaceholder «0» (أو الـ placeholder الموجود في الحقل). ما يكتبه المستخدم يبقى كما هو («0» و«0.5» و«5.») ولا يُستبدل إلا لو غيّر الكود الرقم (حدّ أقصى/تصفير/تحميل).
- **التطبيق:** كل الحقول الرقمية (56 حقلاً في 37 ملفاً) و`Input` في `Atoms.tsx` عند `type="number"`. اختبار `numberInput.test.ts` يفشل لو ظهر `<input type="number">` أصلي مرة أخرى.
- **ملاحظة:** حقول لا تتعامل مع النص الفارغ في `onChange` (مثل `parseFloat` بلا بديل) كانت تتأثر عند مسح الحقل أصلاً؛ الفرق الآن أنها ترى الفراغ دون مسح يدوي.


## 2026-12-18 — الدولة والعملة قائمتا اختيار في الإعدادات

- **الإعدادات ⇒ العملة:** حقلا النص «العملة (عربي/إنجليزي)» صارا قائمتين قابلتين للبحث: **الدولة** و**العملة**. اختيار دولة يضبط عملتها تلقائياً، واختيار عملة يبقي الدولة إن كانت تستعملها وإلا يختار أول دولة تستعملها.
- **التطبيق على النظام كله:** القائمتان تكتبان `currencyEn` (رمز ISO) و`currencyAr` (الرمز العربي) اللذين تقرؤهما كل الشاشات والطباعة والتقارير أصلاً. أُصلح نص ثابت واحد (`ر.س`/`SAR`) كان في تأكيد الجرد.
- **حقل جديد `countryCode`:** في الإعدادات (ويب: JSON، سطح المكتب: migration 5 يضيف `settings.country_code`، ومن كان على SAR يصير `SA`).
- **البيانات:** `services/currencies.ts` (≈45 دولة و40 عملة). **حدود:** الأرقام تُخزَّن بكسرين عشريين لكل العملات، فالدينار الكويتي/البحريني/العماني (3 خانات) يُعرض بخانتين. فاتورة ZATCA/UBL ما زالت SAR فقط.
- **اختبارات:** `services/currencies.test.ts`، وحفظ `countryCode` في `tests/dataLayer.test.ts`.


## 2026-12-18 — الـ API على Vercel (مؤقتاً) مع Neon

- **المشكلة:** Vercel كان ينشر الواجهة فقط، فـ `/api/*` يرجع 404 وتظهر صفحة المنصة بخطأ عام.
- **الحل المؤقت بدون استضافة ثالثة:** `api/index.js` يحمّل حزمة esbuild واحدة (`server/vercelEntry.ts` ⇒ `dist-server/vercel.cjs`) تشغّل Express كدالة Vercel، و`vercel.json` يوجّه `/api/*` إليها ويضيف CSP مطابق لـ `WEB_CSP` (اختبار يضمن التطابق).
- **`PG_POOL_MAX`:** سقف لحجم كل pool اتصالات (الدالة تستعمل 2) حتى لا تستنزف النسخ الكثيرة حد اتصالات Neon. **`TRUST_PROXY_HOPS`** (افتراضي 1) لعدد الوسطاء أمام الـ API.
- **الحدود:** طلب حتى 4.5MB، بداية باردة، لا نسخ احتياطي مجدول. التفاصيل في [deployment-vercel-api.md](runbooks/deployment-vercel-api.md).
- **درس:** ترجمة TypeScript من Vercel فشلت مرتين (ESM ثم `require` لمكتبة `jose` ESM-only)، والتجربة المحلية على Node 24 أخفت الثاني لأنه يسمح بـ `require(esm)`. لذلك صار التجميع بـ esbuild.
- **اختبارات:** `server/vercelConfig.test.ts`، `server/config.test.ts`.

## 2026-12-17 — الوصفات في الأصناف، وأوامر التصنيع في جدول مستقل

- **الوصفة مصدر واحد:** وصفة الصنف (`menuItems.recipe`) هي التي يستعملها البيع والتصنيع معاً. صفحة «قوائم المواد (BOM)» أُلغيت، والمسار `/manufacturing/bom` يحوّل إلى الأصناف.
- **أوامر التصنيع:** صارت جدولاً `manufacturing_orders` في SQLite (migration 4) ومجموعة `manufacturingOrders` على الويب بصلاحيات `manufacturing_orders`. لم تعد في `localStorage` ولا في kv.
- **إتمام الأمر** (`setManufacturingOrderStatus`) ينفّذ الإنتاج وتغيير الحالة في نفس الإجراء؛ الإنتاج مرفوض لو الأمر اكتمل قبل.
- **الترحيل لمرة واحدة:** مفاتيح `bom_recipes` و`manufacturing_orders` تتحوّل إلى وصفات الأصناف وصفوف الأوامر، ثم تُحذف بعد نجاح الحفظ.
- **حركة التصنيع** تُقرأ من حركات المخزون من نوع `production`، فتعكس ما حدث فعلاً.
- **اختبارات:** `services/manufacturing.test.ts` (تحويل الوصفات، مدخلات الإنتاج، البيع من المخزون المصنّع).

## 2026-12-17 — فتح وإغلاق الوردية من الكاشير بصلاحية

- أزرار الوردية في شاشة الكاشير والسيرفر يشترطان `shifts:create`.
- **تغيّر سلوك:** الدفع يحتاج وردية مفتوحة، فالويتر والباريستا لا يحصّلان حتى يُمنحا صلاحية الورديات.

## 2026-12-17 — الفلتر الزمني في قوائم الخزينة والمشتريات والمرتجعات والموارد

- **الصفحات:** سندات القبض، دفعات الموردين، الشيكات (بتاريخ الاستحقاق، وإن لم يوجد فبتاريخ الإصدار)، حركات النقدية، فواتير المشتريات، مرتجعات المبيعات والمشتريات، السلف، التسويات (المندوبين)، أوامر التصنيع، سجل التدقيق.
- كل قائمة لها `RangeFilter` بجانب بحثها، ومنطقها في `inRangeValue` نفسه. تغيير الفترة في المشتريات يعيد الصفحة للأولى.
- **لم تُغيَّر عمداً:** الرواتب والعمولات (لها اختيار شهر أصلاً)، والحضور (يوم واحد)، ودفتر اليومية.
- **ما زال بلا فلتر:** أوامر المخزون (لا يوجد بحث فيها أصلاً)، والتحويلات.

## 2026-12-17 — الفلتر الزمني (تاريخ ووقت) في الصفحات

- **لماذا:** فلتر التاريخ كان يقارن بتاريخ UTC (`split('T')[0]`)، فبيع بعد منتصف الليل بتوقيت المتجر كان يظهر في اليوم السابق. كذلك لم يكن فيه وقت ولا فترات جاهزة.
- **الصفحات:** فواتير المبيعات، تقارير الفواتير، التقارير، قائمة الدخل، كشف حساب العميل، كشف حساب المورد. كلها تستخدم `RangeFilter` نفسه (فترات جاهزة + فترة مخصصة بتاريخ ووقت).
- **المنطق:** `inRangeValue` في `services/dashboard/range.ts` يقبل الطابع الزمني الكامل (بالدقيقة) أو تاريخاً بلا وقت (بيوم كامل). القيود المحاسبية بيوم كامل بطبيعتها.
- **الأزرار السريعة في التقارير** (اليوم/الأسبوع/الشهر/العام) صارت تضبط الفلتر نفسه؛ "الأسبوع" صار آخر 7 أيام (كان 8 أيام بسبب الحساب القديم)، وأضيفت فترة "هذه السنة".
- **لم تُغيَّر عمداً:** شاشات اليوم الواحد (دفتر اليومية، عمليات المندوبين)، لأن اختيار يوم واحد هو المطلوب فيها.
- **ما زال بلا فلتر فترة:** قوائم الإيصالات والدفعات والشيكات والمرتجعات والمخزون والموارد البشرية وسجل التدقيق.

## 2026-12-17 — لوحة التحكم: 8 مؤشرات قابلة للنقر وفلاتر زمنية لكل قسم

- **لماذا:** المؤشرات الخمسة لم تكن تعرض الصافي ولا المصروفات، ولم تكن تُفتح منها الصفحة المصدر، وكل الأقسام كانت تُحسب على فترة واحدة ثابتة (الكل/اليوم/الشهر) أو على آخر 7 أيام بلا تحكم.
- **المؤشرات (8):** إجمالي المبيعات، صافي الربح، مجمل الربح، المصروفات (من دفتر الأستاذ)، عدد الفواتير، متوسط الفاتورة، المرتجعات، النواقص. كل مؤشر رابط إلى صفحته المصدر، ويظهر فقط إن كانت الصلاحية تسمح بالصفحة.
- **فلتر لكل قسم:** المؤشرات، المبيعات، توزيع الأقسام، الأصناف الأكثر طلباً، طرق الدفع. كل فلتر له فترات جاهزة (اليوم، أمس، آخر 7/10/30 يوماً، هذا الشهر، الشهر الماضي، الكل) أو فترة مخصصة بتاريخ ووقت للبداية والنهاية.
- **المنطق في خدمات قابلة للاختبار** (لا في المكوّن): `services/dashboard/range.ts` لحساب الفترات والتحقق منها، و`services/dashboard/aggregates.ts` للمجاميع. المجاميع بالهللة بأرقام صحيحة، والمرتجعات تُخصم من المبيعات والأصناف والأقسام.
- **القيد على الفترة:** قائمة الدخل في دفتر الأستاذ مُحسوبة بالأيام الكاملة، فعند فترة بوقت جزئي يظهر تنبيه "محسوب بالأيام الكاملة".
- **الفترة غير الصحيحة** (تاريخ غير موجود مثل 31 فبراير، أو بداية بعد النهاية) تُظهر رسالة خطأ وتبقى على آخر فترة صحيحة بدل أن تقفز لفترة أخرى.
- **الرسم:** يبني نقاطه على الفترة كاملة (بالساعة لليوم الواحد، وبالأيام حتى 62 يوماً، وبالشهر لما بعد ذلك)، فالأيام بلا مبيعات تظهر صفراً.
- **اختبارات:** `services/dashboard/range.test.ts` و`aggregates.test.ts` (41 اختباراً): حدود الفترات، الشهور ذات 28-31 يوماً، التحقق من التواريخ، حدود الدقيقة، الإلغاء والمرتجعات، تقريب الهللة، ومجموع الرسم يساوي مجموع المؤشر.
- **لم يُنفَّذ بعد:** الفلاتر الزمنية في الصفحات الأخرى (المبيعات، الفواتير، المخزون…). المكوّن `components/dashboard/RangeFilter.tsx` جاهز لإعادة استخدامه فيها.
- **ملاحظة:** الانتقال من مؤشر إلى صفحته لا يحمل الفترة المختارة؛ الصفحة تفتح بفترتها الافتراضية.

## 2026-12-17 — الصلاحيات تقفل الأزرار فعلاً

- **لماذا:** إلغاء صلاحية التعديل أو الحذف من دور لم يكن يخفي الزر في أغلب الصفحات ولا يمنعه في السيرفر.
- الواجهة: كل زر مربوط بصلاحيته، وأزرار الحالة تتعطل بدل أن تختفي. اختبار `actionButtonsGated` يمنع إضافة زر بلا فحص.
- السيرفر: رفض `FORBIDDEN` للتعديل/الحذف/الإلغاء غير المسموح في المجموعات وقوائم KV. الآثار الجانبية للبيع (رصيد العميل، المخزون) ما زالت مسموحة.
- **تغيّر سلوك:** أدوار لا تملك `delete` (مثل مدير الفرع على البيانات الأساسية) لم تعد ترى زر الحذف.

## 2026-12-17 — البنوك والشيكات المعلقة ومراكز التكلفة

- **لماذا:** رصيد البنك والشيك المعلق لم يظهرا في القيود، ومراكز التكلفة لم تستقبل أي عملية تلقائية.
- رصيد البنك الافتتاحي قيد `opening_bank`. الشيك قيد `check_pending` ثم `check` عند التحصيل؛ رصيد العميل/المورد يتغير عند تسجيل الشيك (وليس عند التحصيل كما كان) ويعود عند الارتداد.
- حسابان جديدان 1135 و2115 يُضافان تلقائياً للشجرة المحفوظة.
- مركز التكلفة: ربط بمخزن + مركز افتراضي، ويُطبَّق على سطور الإيرادات والمصروفات فقط.

## 2026-12-17 — بيانات تجريبية للمتاجر المحلية + صفحة حسابات التجربة (`#/login/demo`)
**لماذا:** تشغيل `npm run dev:local` يترك المتاجر التجريبية (مطعم، كافيه، سوبر ماركت) فارغة وبلا عرض لبيانات الدخول، فيصعب تجربة كل مديول.
- **`server/demo/demoData.ts`:** بيانات تجريبية بالريال لكل مديول: فئات، أصناف/وجبات بوصفات تخصم من المخزن، مواد خام ومخازن، طاولات (مطعم/كافيه)، باركودات (سوبر ماركت)، عملاء، موردون.
- **`scripts/seed-demo-data.ts`:** يملأ المتاجر عبر نفس الـ API الذي تستخدمه الشاشات (`/api/data/*` و`/api/bridge/sync`)، ومُعاد التشغيل آمن (لا يكرر بالاسم/الباركود، ومعرّفات الجسر ثابتة). يُشغَّل تلقائياً من `npm run dev:local` بعد جاهزية الـ API.
- **`pages/DemoLogin.tsx` على `#/login/demo`:** حسابات المالك لكل مديول وحساب Super Admin، مع إظهار/نسخ وزر دخول يملأ رمز المتجر واسم المستخدم. مسار للتطوير فقط (`import.meta.env.DEV`)، لا يدخل الإنتاج.
- **`vite.config.mts`:** نقطة `/__dev/demo-accounts.json` تقرأ `.data/dev.env` في خادم التطوير فقط، ولا تقبل إلا الطلبات من `127.0.0.1`/`::1` (الخادم يستمع على `0.0.0.0`). لا تدخل الحزمة.
- **`server/cli.ts` (`ensure-tenant`):** حساب مالك المتجر التجريبي لا يُجبر على تغيير كلمة المرور، لأن صفحة الحسابات تعرض كلمة المرور ولا يصح أن تتوقف بعد أول دخول.
- **اختبارات:** `server/demo/demoData.test.ts` (مراجع الوصفات والفئات والمخازن، تفرد المعرّفات والباركودات، الأسعار غير السالبة)، وإضافة `/login/demo` إلى الاستثناءات في `tests/platform-tenancy-nav.test.ts` لأنها صفحة دخول عامة وليست مساراً للمستأجر.

## 2026-12-15 — مراجعة الجولة 6 (توثيق فقط)
**لماذا:** مراجعة إصلاحات الجولة 5 وJ2. J1 مقبولة. J2 غير مقبولة: المخزون يكتبه آخر جهاز، والقيد يُرسل منفصلاً عن الفاتورة، والمبيعات المعلّقة تضيع عند دخول موظف آخر، والمتجر لا يفتح مع دفتر كبير. المطلوب R6-1 إلى R6-6.

## 2026-12-15 — إصلاحات الجولة 5 (R5-1..R5-6) والمرحلة J2 + بوابة E2E على Postgres
**لماذا:** معالجة ملاحظات مراجعة الجولة 5 (ضياع الفواتير المتزامنة، تكرار الأرقام، عداد الجهاز، المطبوع ≠ المحفوظ، إعادة ترقيم فواتير صادرة، وبقايا H3) وتنفيذ J2 لنقل القيود إلى جدول `journal_entries` مع طابور محلي دائم.
- **Playwright Edge E2E (`1212738`, `c7c335c`):** إضافة `@playwright/test` مع `e2e/j1-j2-integrity.spec.ts` على Edge + Postgres؛ فشل قبل الإصلاح (`Expected 21, Received 16`) ونجح بعده (`1 passed`, 10 متزامنة + 20 أوفلاين + بيع جديد بدون تكرار).
- **R5-1 (`f2eab75`):** معرّف UUID للطلب (`newOrderId`) + `orderNumber` قصير للعرض + رفض `IMMUTABLE_NUMBER` عند تغيير `invoiceNumber` على السيرفر.
- **R5-3 (`824bf8a`):** عدّادات جهاز رتيبة في `pos_device_counters` خارج مسح الجلسة وإعادة تسجيل الجهاز في كل `me()` أونلاين.
- **R5-4 (`7c3f7e8`):** إرجاع الطلب المحفوظ من `addOrder`/`addVehicleSale` وطباعة وعرض `invoiceNumber` المحفوظ في POS والإيصال وA4 و`Sales.tsx`.
- **R5-5 (`230c0d2`):** ضبط `issuedAt` ومنع إعادة ترقيم أي فاتورة صادرة مع شاشة «فواتير تحتاج مراجعة» وقفل `pg_advisory_xact_lock` على السيرفر.
- **J2 + R5-2 (`9aa9b6b`):** migration `0009_journal_entries_table`، مزامنة ذرية مع المستند في `POST /api/bridge/sync`، طابور `pos_pending_outbox` دائم مع شارة وتحذير خروج، وحالة «قيود تحتاج مراجعة» عند البيع في فترة مقفلة.
- **R5-6 (`f79d5e1`):** توحيد نواقص `Dashboard.tsx` عبر `computeStockShortage` وإظهار تبويب «المخازن» على `/warehouses` عبر `resolveHubTabsForPath`.

## 2026-12-15 — مراجعة الجولة 5 (توثيق فقط)
**لماذا:** مراجعة الجولة 4 وJ1 وH3. H3 مقبولة. J1 غير مقبولة: تجربة بمتصفحين أضاعت 4 فواتير وكررت رقم فاتورة. المطلوب R5-1 إلى R5-6.

## 2026-12-15 — المرحلة H3: إزالة التكرار الحقيقي (دمج النواقص، المقارنة الشهرية، أسعار وخصومات، وتحويل المسارات القديمة)
**لماذا:** تقليل التكرار الفعلي في الواجهة مع الإبقاء على المعرّفات والصلاحيات والأقفال القديمة دون ترحيل أدوار.
- **H3-أ (`aa33d5c`):** دمج `inventory.shortage` كفلتر/عرض داخل `pages/Inventory.tsx` بقاعدة حد تنبيه موحّدة (`10` عند غياب `minLevel`) في `services/inventoryShortage.ts`، مع وضع قراءة فقط بدون تكلفة أو أزرار تعديل لمن يملك `stock_shortage` فقط، ودعم `mergedWith` في `core/modules/hubs.ts` و`HubTabs.tsx` و`Layout.tsx`.
- **H3-ب (`89be288`):** دمج `treasury.monthly-profits` كعرض «مقارنة شهرية» داخل `pages/Accounting/IncomeStatement.tsx` مع `services/accounting/monthlyProfits.ts` وحفظ استقلال صلاحية وقفل كل عرض.
- **H3-ج (`11ca475`):** دمج `customers.pricing` و`customers.discounts` في تبويب «أسعار وخصومات» عبر `pages/CustomerManagement/PricingAndDiscounts.tsx` مع خضوع كل قسم لصلاحيته وقفله.
- **H3-د (`2bc22fc`):** نقل قيد منع حذف المخزن الافتراضي `w.id !== '1'` إلى `BranchesWarehouses.tsx`، وتحويل `/warehouses` إلى `BranchesWarehouses` و`/treasury` إلى `CashManagement` (أو `/pos/shifts` للكاشير) و`/settings` إلى `SystemSettings` (دون نقل زر `localStorage.clear()`)، وحذف `Warehouses.tsx` و`Treasury.tsx` و`Settings.tsx`.

## 2026-12-15 — الجولة 4 (R4-1..R4-5) والمرحلة J1 (ترقيم الأجهزة ومنع التكرار)
**لماذا:** معالجة ملاحظات مراجعة الجولة 4 على الدمج والطباعة الثنائية والتواريخ، وتنفيذ المرحلة J1 لمنع تصادم أرقام الفواتير ومعرّفات القيود بين الأجهزة مع رفض السيرفر للأرقام المكررة.
- **R4-1 (`5a757f4`):** تخصيص تسمية بديلة لـ `soloFallback` في تبويب الوكلاء (`core/modules/hubs.ts`) ومنع تكرار أسماء التبويبات في اختبار `tests/feature-hubs.test.ts`.
- **R4-2 (`1f3d548`):** إزالة شريط التبويبات المكرر من `pages/Employees.tsx`.
- **R4-3 (`a028499`):** تمييز التبويب النشط في `components/HubTabs.tsx` على المسارات البديلة عبر `findPage`/`aliasOf` و`aria-current="page"` مع اختبار `tests/hubTabs.test.ts`.
- **R4-4 (`abd1ec7`):** إخفاء شريط التمرير وإظهار تلاشي الحواف في `components/HubTabs.tsx` و`index.css`.
- **R4-5 (`c021eb6`):** ثنائية اللغة لنوع الطلب وطريقة الدفع في `components/ReceiptTemplate.tsx`، وتوحيد التواريخ على `AR_GREGORIAN_LOCALE` في `utils/dateFormat.ts` و21 صفحة مع `tests/invoice-print-bilingual.test.ts` و`tests/dateFormat.test.ts`.
- **J1 (`e8aaa7d`, `2da1adf`):**
  - إضافة migration `0008_pos_devices` (`server/db/migrations/index.ts`) ونقطة `POST /api/bridge/device` (`server/bridge/service.ts`, `server/http/app.ts`) لتخصيص رمز جهاز فريد (`01`, `02`, ...).
  - عدّادات مستقلة لكل جهاز (`INV-01-000001` وغيرها) ومعرّفات قيود `je-<uuid>` في `services/numbering.ts` و`services/device.ts` و`services/accounting/ledger.ts` و`services/business.ts` و`pages/Accounting/JournalEntries.tsx` و`context/DataContext.tsx` و`services/web/webBridge.ts` و`utils/kvBridge.ts`.
  - رفض الأرقام المكررة (`DUPLICATE_NUMBER`) في `screenOrders` مع حفظ الفواتير المطبوعة محلياً في `duplicate_printed_orders` دون إعادة ترقيمها.
  - اختبارات `server/bridge/j1-numbering.test.ts` وتجربة حية لمتصفح واحد (`owner`, جهاز `01`, `INV-01-000001`, قيد `je-...`)؛ تعذّر اختبار متصفح ثانٍ وقطع الشبكة في `webview_browser` (الحالة 🟦).

## 2026-12-15 — ترتيب التنفيذ: H3 قبل J وZ (توثيق فقط)
**لماذا:** قرار المالك إكمال دمج الصفحات أولاً. أضيفت إلى H3 الفروق بين الشاشات المكررة.

## 2026-12-15 — خطة الربط مع ZATCA المرحلة الثانية (توثيق فقط)
**لماذا:** الموجة 25 تشمل من تجاوز 187,500 ريال وموعدها 1 فبراير 2027. وثبت أن السيرفر يقبل تعديل فاتورة صادرة وحذفها.
- `docs/ZATCA_PHASE2_PLAN.md` (جديد): جاهزية 20 بنداً، والمراحل Z1–Z5. القرار D-18 (مقترح).

## 2026-12-15 — مراجعة الجولة 4 وخطة المسار J (توثيق فقط)
**لماذا:** مراجعة H2، وأثناءها ثبت تكرار أرقام الفواتير وضياع قيود عند العمل بجهازين.
- `docs/reviews/FEATURE_VISIBILITY_REVIEW.md`: H2 مقبولة، وخمسة بنود صغيرة.
- `docs/LEDGER_INTEGRITY_PLAN.md` (جديد): المراحل J1–J4. القرار D-17 (مقترح).

## 2026-12-15 — الجولة 3 والمرحلة H2 (السايد بار الموحد والتبويبات)
**لماذا:** معالجة ملاحظات الجولة 3 (`R3-1` إلى `R3-5`) وتنفيذ واجهة المداخل والتبويبات `H2` والتحقق منها حياً.
**ما تغيّر:**
- **R3-1** (`ed76220`): إضافة `STOCK_ADJ_PREFIX.RETURN` (`ret-`) في `services/treasuryPrefixes.ts` و`services/inventory.ts` والسماح بحركات المرتجعات في `server/bridge/service.ts` حتى مع قفل شاشات المخزون الثلاث، مع اختبار فشل-قبل-الإصلاح في `server/platform/features.test.ts`.
- **R3-2 & R3-5** (`3df6fd6`): إنشاء `utils/dateFormat.ts` بـ `ar-SA-u-ca-gregory` واختباره في `tests/dateFormat.test.ts`؛ وإبقاء العربية أساسية في `buildTaxInvoiceA4Html` و`buildThermalReceiptHtml` و`ReceiptTemplate` (مع `restaurantNameAr` مطابقاً لـ QR) وإضافة الإنجليزية بجانبها عند اختيار الإنجليزية، مع اختبارات `tests/invoice-print-bilingual.test.ts`.
- **R3-3 & R3-5** (`1f426d3`): نقل `webOnly` إلى `core/modules/registry.ts`، وربط `/warehouses` و`/reports` للتمييز فقط في `core/modules/hubs.ts`، وإضافة اختبارات `disabledPages` في `tests/feature-hubs.test.ts`، وحذف `DEFAULT_CATEGORY` غير المستخدم من `pages/Accounting/FixedAssets.tsx`.
- **H2** (`30c1cd8`): كشف `accessContext` في `security/usePermissions.ts`، وإنشاء `components/HubTabs.tsx`، وتحديث `components/Layout.tsx` إلى المداخل بضغطة واحدة مع تبويبات أفقية وبحث `المدخل ← التبويب`، وتحديث معاينة السوبر أدمن وعبارة «يظهر داخل» في `pages/platform/TenantFeaturesPanel.tsx`، وتحديث اختبار التكافؤ في `tests/feature-registry.test.ts` و`tests/platform-tenancy-nav.test.ts`.
- **R3-4 (توثيق فقط)**: كتابة مقترح إرسال `journalEntries` داخل معاملة `POST /api/bridge/sync` في `docs/reviews/FEATURE_VISIBILITY_REVIEW.md` دون تنفيذ.
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2425 وحدة) · `npx vitest run --maxWorkers=2` (64 ملفاً، 620 ناجح، 1 متخطى) · تجربة حية على `http://localhost:3000` (مالك، كاشير، محاسب، قفل تبويب وقفل التبويب الأول من السوبر أدمن، عربي/إنجليزي، وموبايل `375px`).

## 2026-12-15 — مراجعة الجولة 3 (توثيق فقط)
**لماذا:** مراجعة H-6 وG0 وH1 وإصلاحات الجولة 2 قبل بدء H2.
- `docs/reviews/FEATURE_VISIBILITY_REVIEW.md`: H1 وG0 مقبولتان؛ ملاحظتان قبل H2 (مرتجع البيع مع قفل شاشات المخزون، والعربية على الفاتورة الضريبية).
- `docs/UPCOMING_MODULES_PLAN.md`: تصحيح أعداد خطة Basic إلى 13 / 15.

## 2026-12-15 — الخطوات 1–3 من المسارين G وH (H-6، G0، H1)
**لماذا:** معالجة ملاحظتي H-6 بعد إكمال الترجمة (`405e8c3`)، وتجهيز بنية الإطلاق الآمن للموديولات الجديدة (`G0`)، وبناء محرك المداخل الموحد (`H1`) دون أي تعديل على الواجهة أو الموارد.
**ما تغيّر:**
- **الخطوة 1 — H-6** (`e1e1f8e`, `6ccb3c0`): إصلاح أسبقية المعاملات في عنوان التقرير المطبوع داخل `pages/Reports.tsx` مع اختبار وفحص استاتيكي `tests/reports-title.test.ts`؛ وإضافة `kvPolicyKey` في `server/bridge/service.ts` لربط مفاتيح `bank_reconciliation_*` بسياسة `bank_reconciliation` مع اختبارات PGlite في `server/bridge/reconciliation-kv.test.ts`.
- **الخطوة 2 — G0** (`92cce73`): إخراج الموديولات `planned` من شجرة وعدادات `pages/platform/TenantFeaturesPanel.tsx` إلى قسم مطوي أسفل اللوحة بلا مفاتيح وإضافة شارة `rollout`، ومنع تفعيل `planned` في `PUT /api/platform/tenants/:id/modules` (`server/platform/tenants.ts`)، وإنشاء `server/db/migrations/rollout.ts` (`rolloutModuleMigrationSql`, `grantSystemRolesSql`) مع اختبار بوابة الخروج `server/platform/g0-rollout.test.ts`.
- **الخطوة 3 — H1** (`9425d0e`): إنشاء `core/modules/hubs.ts` (`HUBS` لـ 19 مدخلاً، `buildHubs`، `findHubForPath`، `soloFallback`) مع اختبارات التغطية والتكافؤ وحساب أعداد H-1 في `tests/feature-hubs.test.ts`.
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2422 وحدة) · `npx vitest run --maxWorkers=2` (62 ملفاً، 602 اختبار ناجح، 1 متخطى).

## 2026-12-15 — خطة المسار H: تبسيط السايد بار (توثيق فقط)
**لماذا:** السايد بار يعرض 64–68 صفحة لصاحب المتجر.
- `docs/UPCOMING_MODULES_PLAN.md`: إضافة خريطة الدمج (19 مدخلاً)، وما لا يُدمج، والمراحل H1–H3، وترتيب تنفيذ موحّد مع المسار G. القرار D-16 (مقترح). لا تغيير في الكود ولم تُشغَّل اختبارات.

## 2026-12-15 — خطة المسار G: أقسام «قريباً» (توثيق فقط)
**لماذا:** 6 موديولات `planned` تظهر للسوبر أدمن بلا فائدة عملية.
- إضافة `docs/UPCOMING_MODULES_PLAN.md` (التقييم، الترتيب، المراحل G0–G6) والقرار D-15 (مقترح). لا تغيير في الكود ولم تُشغَّل اختبارات.

## 2026-12-15 — معالجة ملاحظات المراجعة (الجولة 2: R2-2 إلى R2-9)
**لماذا:** إغلاق الفجوات الحرجة والمهمة في الجولة 2 من `docs/reviews/FEATURE_VISIBILITY_REVIEW.md` (مع إبقاء R2-1 بانتظار موافقة المالك، وR2-9 كمقترح تصميم فقط).
**ما تغيّر:**
- **R2-4** (`f0523bd`): تحديث `services/web/webBridge.ts` لإعادة تحميل المجموعات و`kv` وتحديث `writable` عند تغيّر `featuresVersion` مع الحفاظ على `pendingRetryData` و`pendingKvOps` وتحديث الجلسة، مع اختبارات `services/web/webBridge.features.test.ts`.
- **R2-2, R2-3, R2-5, R2-6, R2-7** (`cd3ad93`): إنشاء `services/treasuryPrefixes.ts` وتوحيد بادئات الخزينة وتسوية المخزون في المولّدات والشاشات و`server/bridge/service.ts`، وتطبيق التراجع الذري عند رفض مجموعة كاملة بسبب قفل القسم، وإضافة `payroll` إلى `KV_OWNER.employee_loans.owners`، وتطبيع تحديث رصيد العملاء/الموردين، وحماية `warehouses`/`stockMovements`/`inventory` عند القفل، مع اختبارات في `server/platform/features.test.ts`.
- **R2-8** (`00d1abd`): تمرير `features.reasons` (شاملة أسباب الموديولات) في `publicTenant` (`server/platform/tenants.ts`) و`services/web/platformApi.ts` و`pages/platform/TenantFeaturesPanel.tsx`، مع اختبار `server/platform/tenants.reasons.test.ts`.
- **R2-7 & R2-9 (توثيق)**: إضافة جدول `BRIDGE_COLLECTIONS` و`BRIDGE_VALUES` الكامل في `docs/FEATURE_VISIBILITY_PLAN.md` (§10.1)، وكتابة نص مقترح `R2-9` لمنع القيود اليتيمة في `docs/reviews/FEATURE_VISIBILITY_REVIEW.md` دون تنفيذ.

## 2026-12-15 — مراجعة الجولة 2 للمسار F (توثيق فقط)
**لماذا:** التحقق من إصلاحات الجولة 1 بإعادة التجارب على السيرفر.
- `docs/reviews/FEATURE_VISIBILITY_REVIEW.md`: إضافة الجولة 2 (4 حرجة، 5 مهمة، 1 توثيق). R2-1 ينتظر قرار المالك.
- إعادة F4–F6 في الخطة إلى 🟦 حتى إغلاق الملاحظات الحرجة والمهمة.
- **التحقق:** `npx tsc --noEmit` (0 أخطاء) · `npm run build` ناجح · `npm test` (55 ملفاً، 575 ناجح، 1 متخطى). لا تغيير في الكود.

## 2026-12-15 — معالجة ملاحظات المراجعة (الجولة 1: R1-1 إلى R1-17)
**لماذا:** إغلاق الفجوات الحرجة والمهمة وتحسينات الجولة 1 من `docs/reviews/FEATURE_VISIBILITY_REVIEW.md` قبل التشغيل الحي.
**ما تغيّر:**
- **R1-1, R1-2** (`3771495`): فرض الحماية على مستوى السجل في `server/bridge/service.ts` (`screenCollectionByFeature`)، وخريطة `KV_OWNER` الصريحة لكل مفاتيح `kv` مع كود `403 FEATURE_DISABLED`.
- **R1-3..R1-6** (`1f8966d`): حفظ `salesRepId`/`salesRepName`/`priceListId` للفواتير القديمة، السماح بإلغاء المشتريات والطلبات الآجلة القديمة واستكمال الطاولات المفتوحة، التراجع الذري (`FeatureRollbackError`) لمعاملة `sync` عند `FEATURE_DISABLED`، ومنع `DataContext` للقدرات المقفولة، وتمرير `PUT /tenants/:id/modules` على `acceptCascades`.
- **R1-7..R1-10, R1-13** (`994ee9f`): إضافة `reason` لجدول `tenant_modules` (`0003_tenant_modules_reason`) وتتبّع الاقتراحات العابرة، حفظ الصلاحيات المخفية في `updateRole`، قفل `posPromotions` وربط `pos.table_select` بـ `page:tables.hall`، إضافة تحذيرات §5 الخمسة، وحذف `evictTenant` من `setTenantFeatures`.
- **R1-11, R1-12, R1-14..R1-17** (`d93648c`): إخفاء حقل مركز التكلفة والبنوك عند قفل صفحاتها، تصفية أزرار `Employees.tsx`، إضافة `featuresVersion` لتحديث جلسة المتصفح لحظياً، تحسين مسودة وشارات وأيقونات `TenantFeaturesPanel.tsx`، وتحديث التوثيق.
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2421 وحدة) · `npm test` (55 ملفاً، 575 ناجح، 1 متخطى).

## 2026-12-15 — مراجعة الجولة 1 للمسار F (توثيق فقط)
**لماذا:** تدقيق F1–F6 مقابل الخطة وقرارات المالك قبل التشغيل الحي.
- إضافة `docs/reviews/FEATURE_VISIBILITY_REVIEW.md`: 17 ملاحظة (6 حرجة، 7 مهمة، 4 تحسينات) بالدليل والإصلاح المطلوب، وقسم لرد المنفّذ.
- تصحيح الخطة: لا يوجد كاش لحالة المتجر، فلا حاجة إلى `evictTenant` بعد تعديل الأقسام.
- **التحقق:** `npx tsc --noEmit` (0 أخطاء) · `npm run build` ناجح · `npm test` (55 ملفاً، 570 ناجح، 1 متخطى). لا تغيير في الكود.

## 2026-12-15 — F6: شاشة السوبر أدمن «الأقسام والصفحات والقدرات»
**لماذا:** تمكين السوبر أدمن من التحكم الكامل لكل متجر في الموديولات والصفحات والقدرات عبر شجرة ثلاثية المستوى مع تحليل لحظي للأثر قبل الحفظ.
**ما تغيّر:**
- `services/web/platformApi.ts`: إضافة `featureCatalog` و`previewFeatures` و`saveFeatures` وحقل `features` في `TenantDetail`.
- `pages/platform/TenantFeaturesPanel.tsx`: شجرة ثلاثية المستوى (مجموعة ← موديول ← صفحات ← قدرات) بمفاتيح ثلاثية الحالة، وشارات (`أساسي`، `مقفل`، `محمي`، `تأثير متسلسل`، `قريباً`)، وبحث وفلتر «المقفول فقط»، ووضع مسودة مع لوحة أثر لحظية من `analyzeFeatureChange` (ممنوع / تأثيرات متسلسلة مع تأكيد صريح / تحذيرات / اقتراحات إعادة التفعيل)، وملخص diff، ومعاينة فورية للسايد بار.
- `pages/platform/PlatformApp.tsx` و`pages/platform/PlatformExtras.tsx`: استبدال قسم «الموديولات» بـ `<TenantFeaturesPanel />`، وتسمية حدث التدقيق `tenant.features`.
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2421 وحدة) · `npm test` (55 ملفاً، 570 ناجح، 1 متخطى، شاملاً `noNativeFields.test.ts`). **غير متحقق منه:** التشغيل الحي من المتصفح (`npm run dev:local`).

## 2026-12-15 — F5: سلوك تطبيق المتجر ومعالجة المخاطر الصامتة والقدرات الأساسية
**لماذا:** إخفاء كل أثر للأقسام المقفولة في تطبيق المتجر، ومنع التسعير/البيع الآجل/الدفع المقسم/المندوب/قائمة الأسعار/الطاولات في الواجهة والسيرفر عند تعطيلها.
**ما تغيّر:**
- `services/web/webBridge.ts`: تمرير `disabledPages` و`capabilities` من `/api/me` إلى `AuthSession.access`.
- `App.tsx`: عرض صفحة عامة «القسم غير مفعّل لمتجرك» عند فتح مسار مقفول للمتجر (دون ذكر الباقة).
- `components/FeatureLink.tsx`: مكوّن رابط يختفي تماماً عند قفل المسار المستهدف (مستخدم في `pages/POS.tsx`).
- `services/pricing.ts` و`pages/POS.tsx` و`pages/MobileSales/Operations.tsx` و`pages/Purchases.tsx`: تصفير مصادر التسعير المعطّلة (`priceLists`, `customerPricing`, `customerDiscounts`)، وإخفاء أزرار/حقول القدرات المعطلة (`pos.credit_sale`, `pos.split_payment`, `pos.price_list_select`, `pos.agent_select`, `pos.table_select`, `purchases.credit`).
- `services/orderCheck.ts` و`server/bridge/service.ts`: رفض فواتير البيع الآجل/المقسّم/الطاولات والمشتريات الآجلة في السيرفر بـ `FEATURE_DISABLED` عند تعطيل القدرة، وتجاهل `priceListId`/`agentId` المعطّلة.
- اختبارات جديدة في `services/pricing.test.ts` و`services/orderCheck.test.ts` و`tests/feature-analyzer.test.ts`.
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2419 وحدة) · `npm test` (55 ملفاً، 570 ناجح، 1 متخطى).

## 2026-12-15 — F4: تخزين tenant_features ونقاط الـ API والحماية في السيرفر
**لماذا:** فرض قرارات قفل الصفحات والقدرات لكل متجر على مستوى قاعدة البيانات والـ API، مع إخلاء الكاش الفوري ومنع الكتابة على الموارد المعطّلة مع بقاء القراءة للأقسام المعتمدة.
**ما تغيّر:**
- `server/db/migrations/index.ts`: إضافة `0002_tenant_features` إلى `HUB_MIGRATIONS` لإنشاء جدول `tenant_features`.
- `server/platform/tenants.ts`: تحميل `tenant_features` في `loadTenantState`، وإضافة `previewTenantFeatures` و`setTenantFeatures` (تحقق 422 `FEATURE_BLOCKED` و409 `CASCADE_NOT_ACCEPTED`، حفظ ذري، تدقيق `tenant.features`، و`evictTenant`)، وتمرير `setTenantModules` عبر المحلّل مع إخلاء الكاش.
- `server/http/app.ts`: إضافة `GET /api/platform/catalog/features` و`POST /api/platform/tenants/:id/features/preview` و`PUT /api/platform/tenants/:id/features`، وتحديث `/api/me` ليرجع `disabledPages` و`capabilities`.
- الحماية في `server/entities/crud.ts` (منع الكتابة بـ `403 FEATURE_DISABLED`)، و`server/bridge/service.ts` (منع كتابة المجموعات و`kv` للموارد المقفولة مع بقاء القراءة)، و`server/tenant/admin.ts` (إخفاء الموارد المقفولة من `permissionCatalog`).
- `server/platform/features.test.ts`: اختبارات تكامل على PGlite للعزل بين المتاجر، المعاينة، الحفظ، التدقيق، ومنع الكتابة.
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2418 وحدة) · `npm test` (55 ملفاً، 567 ناجح، 1 متخطى).

## 2026-12-15 — F3: حساب التفعيلات ومحلّل التغيير في النواة (core/tenancy)
**لماذا:** توفير دوال نقية مشتركة بين الواجهة والسيرفر لحساب الصفحات والقدرات والموارد المعطلة، وتحليل أثر أي تغيير قبل تطبيقه.
**ما تغيّر:**
- `core/tenancy/features.ts` و`core/tenancy/tenancy.ts`: إضافة `effectiveFeatures` و`analyzeFeatureChange` (حساب الـ cascades، والتحذيرات، ومنع قفل الصفحات المحمية `locked` أو قفل المشتريات وأذونات المخزون معاً، واقتراحات إعادة التفعيل من `featureReasons`).
- `core/modules/navigation.ts`: دعم `disabledPages` و`capabilities` في `AccessContext` و`canAccessPath` و`hasCapability` (حتى الـ `superuser` لا يصل لصفحة مقفولة للمتجر).
- `security/usePermissions.ts` و`security/authClient.ts` و`security/legacyPermissions.ts`: إضافة `hasPage` و`hasCapability` و`isPageDisabledForTenant` مع إبقاء النسخة المكتبية على سلوكها الحالي.
- `tests/feature-analyzer.test.ts`: 11 اختبار وحدة تغطي كل سيناريوهات §10 F3 والتوافق.
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2418 وحدة) · `npm test` (54 ملفاً، 564 ناجح، 1 متخطى).

## 2026-12-15 — F2: تعريف التبعيات (dependsOn) في السجل
**لماذا:** تسجيل كل التبعيات الصلبة (`hard`) والناعمة (`soft`) بين الموديولات والصفحات والقدرات الأساسية وفق §5 و§10.1 لتمكين تحليل الأثر قبل الحفظ.
**ما تغيّر:**
- `core/modules/registry.ts`: إضافة `dependsOn` (54 تبعية موثّقة) للموديولات (`customers`, `suppliers`, `sales-team`, `tables`, `kitchen`, `retail-pos`) والصفحات والقدرات الـ 7.
- `tests/feature-dependencies.test.ts`: اختبارات التحقق من صحة كل `target`، وعدم وجود دوائر (`cycles`) في التبعيات الصلبة، وعدم اعتماد أي صفحة `locked` بشكل صلب على عنصر غير مقفل، وتثبيت عدد التبعيات (54).
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2417 وحدة) · `npm test` (53 ملفاً، 553 ناجح، 1 متخطى).

## 2026-12-15 — F1: السجل كمصدر وحيد للسايد بار والصفحات والقدرات وفصل القوائم المالية
**لماذا:** توحيد مصدر الحقيقة للسايد بار والصفحات والقدرات في `core/modules/registry.ts` (قرار D-14 / المسار F1)، وإعطاء كل صفحة غير alias resource مستقلاً تمهيداً للتحكم لكل متجر.
**ما تغيّر:**
- `core/modules/registry.ts`: إضافة `id` و`icon` و`aliasOf` و`lock` و`sidebarOrder` لكل صفحة، و`icon`/`sidebarParent`/`flatInSidebar` للموديولات، وتعريف `CAPABILITIES` (دفعة §10.1)، وتصدير `PAGE_BY_ID` و`CAPABILITY_BY_ID`.
- فصل `financial_statements` إلى 3 resources مستقلة (`trial_balance`, `balance_sheet`, `income_statement`) في `registry.ts` و`core/roles/templates.ts` و`server/bridge/service.ts`، مع migration `0007_split_financial_statements` في `server/db/migrations/index.ts` لترحيل `role_grants` دون فقدان أي صلاحية.
- `components/Layout.tsx`: حذف `MENU_GROUPS` اليدوية وتوليد السايد بار و`CommandMenu` وعناوين الصفحات من السجل عبر `buildSidebarGroups` و`SIDEBAR_ICONS`.
- اختبارات جديدة: `tests/feature-registry.test.ts` (تكافؤ السايد بار للأدوار الخمسة، تفرد الـ resources، مستويات القفل، القدرات) + اختبار ترحيل `0007_split_financial_statements` في `server/db/db.test.ts`.
**التحقق (فعلياً):** `npx tsc --noEmit` (0 أخطاء) · `npm run build` (2417 وحدة) · `npm test` (52 ملفاً، 550 ناجح، 1 متخطى).

## 2026-12-15 — اعتماد قرارات المالك لخطة التحكم في الأقسام (توثيق فقط)
**لماذا:** حسم أسئلة §13 في `FEATURE_VISIBILITY_PLAN.md` قبل بدء التنفيذ.
- تسجيل القرارات السبعة في §13 وفي D-14 (أصبح معتمداً)، وإغلاق F0 ✅ في `ROADMAP.md`.
- فواتير المبيعات صارت 🔒 لا تُقفل؛ صاحب المتجر لا يرى أي أثر للمقفول؛ حذف فكرتي «ترقية» والصفحات داخل الخطط.
- دفعة القدرات الأساسية (§10.1: البيع الآجل، الدفع المقسّم، قائمة الأسعار، أسعار العملاء، المندوب، الطاولة، الشراء الآجل) دخلت المرحلة الأولى؛ F7 صارت «قدرات إضافية».
- فصل `financial_statements` إلى `trial_balance`/`balance_sheet`/`income_statement` مع ترحيل `role_grants` أُضيف إلى F1، مع قاعدة «resource مستقل لكل صفحة».
- لا تغيير في الكود.

## 2026-12-15 — خطة التحكم في أقسام وصفحات كل متجر (توثيق فقط)
**لماذا:** المطلوب أن يتحكم السوبر أدمن لكل متجر في ظهور كل قسم وكل صفحة داخلية، مع التنبيه على الأقسام المعتمدة على بعضها وعرض البدائل.
- إضافة `docs/FEATURE_VISIBILITY_PLAN.md`: الوضع الحالي بالملفات، نموذج البيانات (`tenant_features`، `id`/`lock`/`dependsOn` للصفحات)، محلّل التغيير، **خريطة تبعيات كاملة لكل صفحة** من قراءة الكود، المخاطر الصامتة الحالية (مثل تطبيق أسعار العملاء وقوائم الأسعار في الكاشير حتى لو صفحاتها مقفولة)، تصميم شاشة السوبر أدمن، الـ API، الحماية في كل طبقة، والمراحل F0–F8 مع بوابات الخروج والاختبارات.
- إضافة القرار D-14 في `DECISIONS.md` (مقترح) ومسار F في `ROADMAP.md`.
- لا تغيير في الكود.

## 2026-12-15 — إصلاحات المعمارية والمنطق التجاري والجاهزية التجارية (جولتان)
**لماذا:** مراجعة شاملة لإغلاق فجوات المنطق المالي والمخزني، وتثبيت المزامنة وSQLite، وحذف الصفحات الوهمية/المكررة، ورفع جاهزية الإنتاج للطباعة وZATCA والمحاسبة وتجربة المستخدم (BPT & UAT).

### الجولة 1 — إصلاحات المعمارية والبيزنس لوجيك وترابط الصفحات
- **المحاسبة والمخزون والعمليات** (`types.ts`, `services/business.ts`, `services/inventory.ts`, `services/salesTeam.ts`, `services/store.ts`, `services/useLedger.ts`, `context/DataContext.tsx`):
  - تحديث متوسط التكلفة المرجح عند الشراء (`applyPurchaseCost`).
  - تتبّع `refundedVat` وتجميع الأسطر المكررة في مرتجع المشتريات.
  - تفعيل حد الائتمان (`creditLimit`) في المبيعات الآجلة.
  - تحويل الوحدات (`g`/`kg`، `ml`/`l`) وربط أصناف التصنيع (`FG-*`) في التصنيع ونقطة البيع.
  - حل خطأ تعديل حركات الخزينة (`updateTransaction`)، وتحديث الشاشات المحاسبية فورياً عبر `subscribeLedger`.
  - حماية تعديل أرصدة العملاء والموردين وحذف كيانات بأرصدة قائمة، وإضافة `revertHrCash` و`revertAssetPurchase`.
- **ثبات البيانات والمزامنة وZATCA** (`database/migrations.js` v2, `database/mappers.js`, `server/bridge/service.ts`, `services/web/webBridge.ts`, `services/zatca/ubl.ts`, `components/ReceiptTemplate.tsx`):
  - حفظ الحقول المالية والمرتجعات والطاولات والأصناف الموزونة في SQLite (migration v2).
  - مزامنة وصلاحيات `bridge_kv` ودمج القيود والعدادات، وعمل Rollback للطلبات المرفوضة.
  - إضافة `InstructionNote` وخصم/رسوم الخدمة (`AllowanceCharge`) في UBL، والتحقق من الرقم الضريبي في `ReceiptTemplate`.
- **تنظيف الصفحات المعزولة والوهمية وتوحيد الشاشات**:
  - حذف `pages/admin/*` و`AdminLayout` والصفحات المكررة (`Customers.tsx`، `Suppliers.tsx`، `SupplierAccounts.tsx`، `FinancialReports.tsx`).
  - تفعيل `ImportData` الفعلي (Excel/CSV)، وربط `UserManagement` بـ `employees` + `saveEmployeeCredentials`، وتفعيل `AuditLog` الفعلي وتوحيد `SystemSettings`.
  - ربط `POS.tsx` بـ `usePermissions()` و`posMode`، ومنع البيع النقدي الناقص، وإتاحة فتح/قفل الورديات لكل الأدوار المصرح لها.
  - توحيد تقارير `Reports.tsx` و`MonthlyProfits` و`InvoiceReports` و`ItemProfits` و`Dashboard` و`Sales` (استبعاد الملغى والمرتجع والقراءة من `useLedger`)، وربط HR (`Employees`, `Attendance`, `Loans`, `Payroll`).

### الجولة 2 — إصلاحات الجاهزية التجارية (BPT & UAT)
- **الطباعة وZATCA** (`utils/printService.ts`): رسم QR الفعلي (`QRCodeSVG`) داخل الإيصالات الحرارية 80mm وفواتير A4 مع دعم B2B/B2C، الرقم التسلسلي للفاتورة، تقرير إقفال الوردية `printShiftZReport`، وتصحيح التفقيط العربي (`numberToArabicWords`).
- **الكاشير والورديات والمبيعات والمشتريات**: الدفع المقسّم (`cash` + `card` مع `saleLines`/`saleReturnLines`)، الجرد الأعمى للوردية + قيد فروق الصندوق الآلي (`processShiftVariance`) + عزل مصروفات الوردية بـ `shiftId`، حماية سياق الطلبات المعلقة (`cartStore.ts`)، اختصارات `F2`/`F3`/`Enter`/`C`، مبدّل اللغة بالـ POS، فحص صلاحية `void` في `Sales.tsx`، تسجيل المنفّذ عند الإلغاء، تفعيل 15% VAT افتراضياً + تاريخ الفاتورة و`dueDate` في `Purchases.tsx`، وربط أصناف السوبرماركت بـ `ensureRetailInventoryItem`.
- **المحاسبة والتقارير والبنوك** (`services/accounting/reports.ts`, `pages/Reports.tsx`, `pages/Accounting/*`, `pages/TreasuryBanks/*`): إضافة تقارير **إقرار ضريبة القيمة المضافة (`vatReturnReport`)**، **قائمة التدفقات النقدية (`cashFlowStatement`)**، و**أعمار الديون (`partyAgingReport`)**؛ نافذة تفاصيل القيد وزر `reverseEntry` وقفل الفترة بـ `DateInput` في `JournalEntries`؛ فلاتر التاريخ وشارة التوازن في `BalanceSheet`/`TrialBalance`؛ تفصيل بنود الإيرادات في `IncomeStatement`؛ بحث الشجرة وأرصدة الحسابات في `ChartOfAccounts`؛ تصحيح مصروفات مراكز التكلفة؛ وحفظ التسوية البنكية لكل بنك مع مطابقة حركات `1120`.
- **مزامنة الويب وSQLite v3** (`server/bridge/*`, `database/migrations.js` v3): تمرير `creditLimit` في `typedCollections.ts`، إغلاق ثغرة `canWriteKv` باعتماد الرفض الافتراضي (default-deny)، الدمج الذري بـ `FOR UPDATE` في `kvSet`، عزل الفروع (`branchId`) في `bridge/service.ts`، تنبيه انقطاع الشبكة وإعادة الإرسال في `webBridge.ts`، ودعم حقول الدفع المقسّم و`branchId` والرقم الضريبي في SQLite v3.
- **المخازن والباركود وHR والمبيعات وتجربة المستخدم**: مشفّر **Code-128B** فعلي بـ SVG في `PrintBarcode` عبر `presentDocument`، أرباح الأصناف الصافية بدون ضريبة، الجرد الأعمى وتأكيدات الاعتماد، أوامر مخزنية متعددة الأصناف، رواتب الموظفين النشطين مع تأكيد الصرف وخيار البنك (`WPS`)، حماية حذف السلف المسددة جزئياً، توحيد لوحة فريق المبيعات عبر `agentMonthSales`، طباعة كشوف حسابات العملاء والموردين بـ `printAccountStatement` مع تصحيح أعمدة الموردين، إصلاح تباين الوضع النهاري، حفظ اللغة، `Select` قابل للبحث، `DatePicker` بالسنوات، `Modal` بـ `Escape`، دعم LTR و`no-print` و`Ctrl+K` في `Layout`، قائمة تأسيس 5 خطوات في `Dashboard`، تسعير أصناف مخصص في `PriceLists`، إعدادات الميزان في `SystemSettings`، وقائمة الموبايل في `PlatformApp`.

**التحقق (فعلياً بعد آخر تعديل):**
- `npx tsc --noEmit` ← 0 أخطاء (Exit 0).
- `npm run build` ← ناجح (2417 وحدة، Exit 0).
- `npm test` ← 51 ملف ناجح، 532 اختباراً ناجحاً، 1 متخطى (`pg_dump` في `server/ops/backup.test.ts`).

## 2026-12-12 — الرجوع للتصميم السابق (إلغاء ستايل Odoo)
**لماذا:** طلب المالك إرجاع تصميم البرنامج كما كان؛ المطلوب كان تعديل نقطة بيع Odoo وليس البرنامج.
**ما تغيّر:** `git revert` لـ commit `db51631` (رجع التصميم الزجاجي واللون البرتقالي). إصلاح أيقونة البحث باقٍ.

## 2026-12-12 — إصلاح تداخل أيقونة البحث مع نص الحقل
**لماذا:** قاعدة الـ padding الموحدة في `index.css` كانت تلغي `px-12` في حقول البحث فتركب الأيقونة على النص.
**ما تغيّر:** استثناء `px-9..12`, `px-14`, `pr-14`, `pl-14` من القاعدة.

## 2026-12-12 — ستايل Odoo لكل الواجهة
**لماذا:** طلب المالك نقل ستايل Odoo (النسخة 20 Community المثبتة) إلى البرنامج.

**ما تغيّر:**
- `styles/odoo.css` (جديد) بدل استيراد `styles/glass.css`: شريط علوي بنفسجي، أسطح مسطحة، جداول ونماذج بأسلوب Odoo.
- اللون الأساسي `#71639e` بدل البرتقالي، زوايا 4-6px، خط النظام بدل Cairo في الواجهة (الطباعة تبقى Cairo).
- الوضع الفاتح هو الافتراضي للتثبيت الجديد؛ من حفظ الوضع الداكن يبقى عليه ويغيّره من زر الشمس/القمر.
- شاشة الكاشير `features/pos/pos.css` وشاشات المنصة `styles/superAdmin.css` بنفس الألوان.
- أُخذت قيم التصميم فقط (ألوان/مقاسات)؛ لم يُنسخ كود من Odoo. الأيقونات بقيت lucide.
- لا تغيير في المنطق المالي أو المخزني.

**التحقق (فعلياً):** `npx tsc --noEmit` و`npm run build` و`npm test`، ومعاينة في المتصفح بوضع العرض المحلي (لوحة التحكم، الكاشير، الأصناف، دليل الحسابات، الوضع الداكن).

## 2026-12-12 — توحيد مسميات القوائم وإضافة نصوص إرشادية للحقول
**لماذا:** مسميات القوائم كانت غير موحّدة (منيو/أصناف، مخزن/مخزون)، وكثير من الحقول ظهرت فارغة بدون أي تلميح.

**ما تغيّر:**
- `components/Layout.tsx` و`core/modules/registry.ts` والشاشات: مسميات أوضح ومتّسقة للقوائم وعناوين الصفحات (مثل «دليل العملاء»، «أرصدة المخزون»، «شاشة الكاشير»).
- `components/dynamic/EntityForm.tsx`: نص إرشادي تلقائي حسب نوع الحقل (بريد، جوال، رقم، نص، تاريخ، قائمة).
- `components/ui/fields/Select.tsx`: النص الافتراضي «اختر...» / "Select..." بدل «—».
- لا تغيير في المنطق المالي أو المخزني.

**التحقق (فعلياً):**
- `npx tsc --noEmit` ← 0 أخطاء.
- `npm test` ← 51 ملف، 500 ناجح، 1 متخطى.
- `npm run build` ← ناجح.

## 2026-12-11 — حسابات الطاولات (تقسيم/دمج/نقل)، طاولات للكافيه، وإصلاحات من جولة الصفحات
**لماذا:** طلب المالك طاولات للكافيهات وتقسيم ودمج الفواتير، وجولة كاملة على الصفحات. قبل هذا التغيير، البيع في الصالة كان يُدفع فوراً، فلا يوجد حساب مفتوح للطاولة.

**ما أُضيف:**
- `services/pos/tableTabs.ts`: منطق صافٍ لحساب الطاولة المفتوح: إرسال جولة، حالة الجولة في المطبخ، نقل، دمج، اختيار أصناف للتقسيم، خصم المدفوع، إجماليات، قسمة بالتساوي بالهللة. معه 12 اختبار.
- `types.ts`: `Table.tab` (جولات مرسلة للمطبخ).
- شاشة البيع: أزرار «إرسال للمطبخ / تقسيم / دمج / نقل» للطاولة، وعرض ما على الطاولة. الدفع الكامل يغلق الحساب، ويحذّر لو بقيت أصناف لم تُجهَّز، وتبقى على شاشة المطبخ.
- شاشة المطبخ: جولات الطاولات تظهر كتذاكر باسم الطاولة. فلتر المحطات أصبح يفلتر فعلاً. أُضيف زر العرض المضغوط.
- صفحة الطاولات: الإجمالي، والمدة، والجولات في المطبخ، ومنع حذف طاولة مشغولة.
- الكافيه: موديول الطاولات مفعّل افتراضياً، وللباريستا صلاحية الطاولات.

**إصلاحات:**
- سعر الحجم أصبح واضحاً كزيادة على السعر الأساسي، مع خيار «عادي».
- أُضيف محرر الإضافات في نموذج الصنف.
- حقول الميزان مخفية للمطاعم والكافيهات.
- يتحقق النموذج من الحقول قبل الحفظ.
- عنوان صفحة المطبخ صحيح.
- شاشة تغيير كلمة المرور الإجبارية فيها رابط للخروج.

**التحقق (فعلياً):**
- `npx tsc --noEmit` ← 0 أخطاء.
- `npm test` ← 51 ملف، 500 ناجح، 1 متخطى.
- `npm run build` ← ناجح.
- تدفق كامل في المتصفح، موثّق في `docs/SYSTEM_STATE.md` §9.

## 2026-12-11 — مكتبة حقول موحّدة: قوائم منسدلة وتقويم بدل الـ select وحقل التاريخ الأصلي
**لماذا:** المتصفح يرسم `<select>` و`<input type="date">` بشكل مختلف على كل جهاز، والتقويم الأصلي لا يتوافق مع الواجهة العربية (لا أسبوع يبدأ بالسبت، لا أسماء شهور عربية). طلب المالك مكتبة واحدة في المشروع كله تحوّل كل القوائم والتواريخ لشكل موحّد، للشاشات القديمة والجديدة.

**ما أُضيف** (`components/ui/fields/`):
- `Select`: قائمة منسدلة مرسومة، بنفس واجهة `<select>` و`<option>` (فلا يتغير منطق الشاشات). تدعم الأسهم وHome/End وEnter/Space وEscape والبحث بالحرف الأول، والخيارات المعطّلة، وتُفتح لأعلى إذا لم يكفِ المكان.
- `DateInput`: حقل تاريخ بتقويم عربي (الأسبوع يبدأ بالسبت، أسماء الشهور عربية، أرقام لاتينية، صيغة dd/mm/yyyy). يدعم `min`/`max`، زر «اليوم»، زر «مسح»، والتنقل بالكيبورد. القيمة تبقى `YYYY-MM-DD` كما في الحقل الأصلي.
- `MonthInput`: اختيار شهر وسنة (بدل `type="month"`)، القيمة `YYYY-MM`.
- اللوحات تُرسم عبر portal بموضع `fixed`، فلا تُقصّ داخل النوافذ أو البطاقات ذات `overflow:hidden`.
- المنطق الصافي (التواريخ، الشبكة، الخيارات، التنقل بالكيبورد، فئات التنسيق) في `logic.ts` مع اختبارات (`logic.test.ts`، 18 اختبار).
- `context/LanguageContext.tsx`: `useLanguageCode()` لا ترمي خطأ بدون Provider، فتتبع المكتبة لغة الواجهة.

**ما تغيّر:** 122 عنصر في 59 ملف (`pages/**`، `components/dynamic/EntityForm.tsx`، `EntityPage.tsx`) حُوّلت إلى المكتبة. التحويل آلي للوسوم فقط؛ منطق الـ `onChange` و`value` لم يتغير. في `EntityForm` أُضيف فرع `DateInput` لحقول التاريخ الديناميكية.

**حماية من التراجع:** `components/ui/fields/noNativeFields.test.ts` يفشل إذا عاد `<select>` أو `<input type="date|month">` إلى أي ملف خارج المكتبة. وأُضيفت القاعدة إلى `CLAUDE.md`.

**التحقق (فعلياً):**
- `npx tsc --noEmit` ← 0 أخطاء.
- `npx vitest run components/ui/fields` ← **18 ناجح**.
- `npm test` ← **50 ملف ناجح** (488 اختبار، 1 متخطّى من قبل).
- `npm run build` ✅.
- في المتصفح (صفحة معاينة مؤقتة حُذفت بعد الفحص): القائمة تُفتح بالاختيار المحدد، والمعطّل باهت، والتقويم يبدأ بالسبت ويعرض الشهر العربي، واللوحة تظهر كاملة داخل حاوية مقصوصة.
- لم يُفحص كل شاشة من الـ 59 ملفاً بصرياً، ولا تشغيل كامل بتسجيل دخول (لا توجد بيانات دخول تجريبية في المشروع).

## 2026-12-10 — الأصناف والموردون على الـ API المكتوب، فحص الفواتير في السيرفر، العروض وتواريخ الصلاحية، التحقق بخطوتين للسوبر أدمن
**لماذا:** طلب المالك إكمال كل الناقص من صفحات وقواعد ومتاجر، وتقييماً صريحاً لجاهزية الكافيهات والمطاعم والسوبرماركت.

**البيانات المكتوبة** (migration `0005_catalog_suppliers_typed`): الفئات والأصناف والموردون انتقلوا لجداول حقيقية (المعرّفات القديمة محفوظة، الأسعار بالهللة، باركود فريد — المكرر القديم يبقى في `bridge_data` بلا فقد، والفئة مرجع حقيقي). الجسر يقرأ ويكتب نفس الجداول. شاشات ويب للأصناف (السوبرماركت) والفئات والموردين بـ `EntityPage`، وحقول العلاقة في الفورمز الديناميكية (قائمة من الكيان المرتبط، وتُعرض بالاسم في الجدول).

**فحص الفواتير في السيرفر** (`services/orderCheck.ts`): كل فاتورة مبيعات جديدة أو معدّلة يعيد السيرفر حساب مجاميعها بنسب المتجر المحفوظة (الضريبة/الخدمة) قبل حفظها؛ الخصم لا يتجاوز الإجمالي. المرفوضة لا تُحفظ، تعود في `rejected` وتُسجَّل `order_rejected`، والواجهة تُظهر تنبيهاً. تغيير الحالة فقط (تحضير/تسليم) لا يُعاد فحصه (بصمة مالية).

**السوبرماركت والعروض (R7)** (migration `0006_promotions_batches`):
- **العروض** لكل الفئات: نسبة %، مبلغ لكل وحدة (لكل كيلو في أصناف الوزن)، اشترِ X واحصل على Y؛ على صنف أو فئة أو الكل؛ بتاريخ بداية ونهاية ومفتاح تفعيل. المحرك `services/pos/promotions.ts` بالهللة: كل سطر يأخذ أفضل عرض واحد. شاشة `/pos/promotions`؛ الـ POS يقرأ العروض السارية من `GET /api/pos/promotions` ويضيفها للخصم، والفاتورة تحفظ أي عروض طُبّقت، والإيصال والفاتورة A4 يطبعان سطر الخصم باسم العرض.
- **تواريخ الصلاحية**: دفعات لكل صنف (رقم الدفعة، تاريخ الانتهاء، الكمية) في `/inventory/expiry` مع ملخص «منتهية» و«تنتهي خلال 30 يوماً».
- السيرفر **يرحّل كل قواعد المتاجر عند التشغيل** (D-12) — كانت المتاجر القائمة تبقى على المخطط القديم بعد النشر. مرجع لسجل غير موجود ⇒ 422 `INVALID_REFERENCE` بدل 500.

**التحقق بخطوتين لمشرفي المنصة** (D-13، migration الدليل `0003_platform_2fa`): رمز QR لأي تطبيق مصادقة + 10 رموز استرداد. الدخول: كلمة المرور ثم الرمز؛ الرمز لا يُستخدم مرتين، والخاطئ يُحسب ضمن القفل. السر مختوم AES-256-GCM. الإلغاء يحتاج كلمة المرور ورمزاً، ومشرف آخر يلغيه لمن فقد هاتفه. عمود «التحقق بخطوتين» في قائمة المشرفين.

**الأدوات**: `vite.config.mts` و`vitest.config.mts` (كانا ESM يُحمَّلان كـ CommonJS ⇒ تحذير Vite 8).

**التحقق (فعلياً):**
- `npx tsc --noEmit` ← 0 · `npm test` ← **469 ناجح** (48 ملف) · `npm run build` ✅ · `npm run server:build` ✅.
- `TEST_PG_ADMIN_URL=… npx vitest run server/` على **Postgres 18 حقيقي + المدمج** ← **204 ناجح**.
- **في المتصفح** (`npm run dev:local`، متجر السوبرماركت التجريبي): عرض «خصم الخضار 10%» على فئة ⇒ مسح ملصق ميزان 0.84 كغ = 6.68 − 0.67 = **6.01** (ضريبة 0.78)، قبِلها فحص السيرفر (0 مرفوض) والإيصال يطبع سطر الخصم؛ دفعتان (منتهية وقريبة) ظهرتا في ملخص الصلاحية.
- **التحقق بخطوتين** على سيرفر مؤقت ببيانات اختبار في الذاكرة: إعداد بـ QR، رموز الاسترداد، الدخول يطلب الرمز، الرمز الخاطئ مرفوض، الصحيح يدخل.
- **المثبّت** `npm run build:exe` (electron-builder 26) ✅ ⇒ `release/SmartAccountantPOS-2.5.0-Setup.exe` (142MB، NSIS x64). النسخة المغلّفة شُغّلت ببيانات معزولة: النافذة تفتح، قراءة البيانات قبل الدخول مرفوضة، و`pos_system.db` أُنشئت (better-sqlite3 يعمل داخل الحزمة). غير موقّع رقمياً (لا شهادة) وبأيقونة Electron الافتراضية؛ التثبيت على جهاز نظيف لم يُختبر.

**لم يُنفَّذ بعد (بصراحة):** موديولات مخططة: الطلبات الإلكترونية، التوصيل، الحجوزات، الإضافات (modifiers) كموديول مستقل، شاشة عرض الطلبات، الولاء. الفواتير والمخزون والخزينة والمحاسبة ما زالت على الجسر (غير مكتوبة). `posMode` لكل فئة لا يغيّر شاشة البيع بعد. العروض والصلاحية على النسخة المكتبية صفحة «قريباً». السيرفر لا يتحقق من صحة قيمة العرض نفسه (فقط خصم ≤ الإجمالي). R9 الأوفلاين. الصلاحية لا تُخصم تلقائياً عند البيع (تُصفَّر الكمية يدوياً).

## 2026-12-09 (2) — فصل المنظمات، لوحة السوبر أدمن كاملة، النسخ الاحتياطي، rate limit مشترك، العملاء على الـ API المكتوب، الباركود والميزان، Electron 45
**لماذا:** طلب المالك إكمال كل الناقص والتأكد من فصل واضح بين المنظمات وحل مشاكل السوبر أدمن.

**فصل المنظمات (Tenancy)**
- **علامة الجلسة لكل تبويب** (`X-Expect-Session`): لو سجّل أحد في تبويب آخر بمتجر/مستخدم مختلف، يرفض الخادم طلبات التبويب القديم بـ `409 SESSION_CHANGED` بدل أن يكتب بيانات متجر داخل متجر آخر، والواجهة تعيد التحميل.
- **السلة والطلبات المعلّقة** كانت تبقى في الذاكرة بعد انتهاء الجلسة وتُكتب تحت المتجر التالي على نفس المتصفح ⇒ تُفرَّغ مع كل دخول/خروج.
- **مالك المتجر** المُنشأ من لوحة المنصة يُجبر الآن على تغيير كلمة المرور المؤقتة (كانت الواجهة تقول ذلك ولا يحدث).
- `server/isolation.test.ts` (10 اختبارات × Postgres مدمج وحقيقي): قواعد وحسابات منفصلة، دخول متجر بحساب متجر آخر يفشل، المستخدمون/الأدوار/الفروع/السجل لكل متجر، الجسر والـ kv بنفس المعرّفات لا يتقاطعان، `/api/data` يعيد 404 عبر المتاجر، توكن المنصة وتوكن المتجر منفصلان في الاتجاهين، إيقاف متجر/موديول يمس متجراً واحداً فقط.

**لوحة السوبر أدمن** (`server/platform/management.ts`)
- **مشرفو المنصة**: إضافة (بريد فريد + كلمة مرور قوية)، إيقاف/تفعيل — لا تُوقف نفسك ولا آخر مشرف نشط، والإيقاف ينهي جلساته فوراً.
- **تغيير كلمة مروري**: يتطلب الحالية، يبقي هذه الجلسة وينهي الأخرى.
- **صفحة المتجر**: تعديل البيانات (الاسم/الهاتف/بيانات المالك؛ الرمز لا يتغير)، **كلمة مرور مؤقتة للمالك** (نسيان كلمة المرور: إلزام بالتغيير + إنهاء جلساته + تسجيل في سجل المتجر)، **تمديد التجربة** (من تاريخ الانتهاء أو من اليوم لو انتهت)، **إلغاء الاشتراك**، **الاستخدام** (مستخدمون، فروع، فواتير، أصناف، عملاء، حجم القاعدة، آخر نشاط — يُقرأ من قاعدة المتجر ولا يُنسخ شيء للمنصة)، **النسخ الاحتياطي** (قائمة + «نسخة الآن»).
- سجل المنصة يعرض اسم المشرف ووصف العملية بالعربية؛ قائمة المتاجر تعرض اسم الخطة.

**النسخ الاحتياطي الآلي** (`server/ops/backup.ts`) — كل القواعد (الدليل + 3 قواعد فئات + كل متجر) بجدول (`BACKUP_DIR`, `BACKUP_INTERVAL_HOURS`, `BACKUP_KEEP_DAYS`)، `pg_dump` بكلمة المرور عبر البيئة، `manifest.json` بـ sha256، حذف القديم، أوامر `backup` / `verify-backup`، ودليل الاستعادة في [operations.md](runbooks/operations.md). **مُثبت باستعادة فعلية** لنسخة متجر في قاعدة جديدة على Postgres حقيقي.

**Rate limit مشترك** (القرار D-11): عدّادات في جدول `rate_limits` بقاعدة الدليل (upsert ذرّي) ⇒ كل نسخ الـ API تتشارك الحد. حدود جديدة على التحقق من كلمة المرور الحالية وعلى النسخ اليدوي. Postgres بدل Redis لأنه موجود أصلاً؛ Redis يُضاف بنفس الواجهة عند الحاجة.

**العملاء على الـ API المكتوب** (migration `0004_customers_typed`): عملاء الشاشات القديمة انتقلوا لجدول `customers` (المعرّفات القديمة محفوظة لأن الفواتير تشير لها، الأرصدة بالهللة، الحقول الإضافية محفوظة، عمود عنوان جديد). الجسر يقرأ ويكتب نفس الجدول، وأي تعديل من `/api/data` يصل لشاشات الأجهزة الأخرى. شاشة **تعريف العملاء** على الويب أصبحت `EntityPage` عامة (بحث، ترتيب، صفحات، إضافة/تعديل/حذف حسب الصلاحية، حقول مخفية/للعرض فقط، تعارض النسخ). الرصيد لا يُعدَّل يدوياً.

**السوبرماركت (R7 — جزء أول)** `services/pos/barcode.ts`: قراءة الباركود، **ملصقات الميزان** (GS1: 20–29 + كود الصنف + الوزن بالجرام أو السعر بالهللة) مع التحقق من رقم التحقق، تمييز قارئ الباركود عن الكتابة اليدوية. الأصناف: باركود + كود الميزان + «يُباع بالوزن». الـ POS: حقل باركود/بحث + قارئ في أي مكان. **إجمالي كل سطر يُقرَّب للهللة** كما يُطبع (7.95 × 0.84 = 6.68) في السلة والإيصال والفاتورة والمبيعات المتنقلة.

**الأدوات**: Electron 31 → **45.6.2**، electron-builder 26، better-sqlite3 13 (ملف Node-API جاهز ⇒ لا إعادة بناء ولا Visual Studio)، Vite 5 → **8.4**، Vitest 2 → **5.1**، esbuild صريح لبناء السيرفر. `npm run dev:local` يشغّل المنصة كاملة بأمر واحد.

**التحقق (فعلياً):**
- `npx tsc --noEmit` ← 0 أخطاء · `npm test` ← **433 ناجح** (41 ملف) · `npm run build` ✅ (1.8 ث) · `npm run server:build` ✅ والسيرفر المبني يرد `/api/health` 200.
- `TEST_PG_ADMIN_URL=… npm run test:server` على **Postgres 18 حقيقي + المدمج** ← **165 ناجح**.
- `npm audit --omit=dev` ← **0**. المتبقي 12 تنبيه داخل أداة بناء المثبّت (electron-builder 26.18.1، أحدث إصدار) فقط.
- **Electron 45.6.2** على البناء الإنتاجي ببيانات معزولة: لا `require`/`process` في الصفحة، قناة غير مسموحة مرفوضة، القراءة قبل الدخول مرفوضة، كلمة مرور ضعيفة مرفوضة، CSP موجود، إعداد + دخول + كتابة + قراءة من القاعدة ✅.
- **في المتصفح** (`npm run dev:local`): السوبر أدمن (المشرفون، الاستخدام، «نسخة الآن» ⇒ نسخة 34KB عبر pg_dump)، إضافة عميل من الشاشة الجديدة يظهر في حسابات العملاء وفي قائمة عملاء الـ POS، صنف بالوزن + مسح ملصق ميزان ⇒ 0.84 كغ بـ 6.68 ر.س.

**لم يُنفَّذ بعد (بصراحة):** بناء المثبّت `build:exe` بـ electron-builder 26 لم يُشغَّل؛ نقل بقية الشاشات (الأصناف، الفواتير، المخزون، الخزينة، المحاسبة) للـ API المكتوب؛ بقية R7 (المرتجعات الجزئية، الصلاحية/انتهاء المنتجات، العروض) وأوضاع المطعم/الكافيه؛ R9 الأوفلاين.


## 2026-12-09 — E1–E9: كل الشاشات تعمل كموقع على السيرفر + المستخدمين والصلاحيات + لوحة السوبر أدمن (فرع `restructure/r1-platform-core`)
**لماذا:** طلب المالك دمج النظام كله مع السيرفر متعدد العملاء، وحل الثغرات، وتنفيذ كل الخطوات دفعة واحدة. الخطة: [EXECUTION_PLAN.md](EXECUTION_PLAN.md) · القرار: [ADR-0008](adr/0008-web-bridge-for-legacy-pages.md).

**E1 الثغرات**: override لـ `glob ^15` داخل `archiver-utils` ⇒ `npm audit --omit=dev` = **0 ثغرات** (كانت 5 متوسطة). CSRF: الطلبات بكوكي جلسة بلا `Origin`/`Referer` مسموح تُرفض.

**E2 إدارة المتجر (API)** `server/tenant/admin.ts` — `/api/admin/*`: المستخدمون (إنشاء بأدوار وفروع، تعديل، إيقاف يُنهي الجلسات، كلمة مرور مؤقتة)، الأدوار (منح action+scope + قواعد حقول)، الفروع، سجل التدقيق، كتالوج الصلاحيات من الموديولات المفعّلة. **منع تصعيد الصلاحيات**: لا تمنح ما لا تملكه، لا `*`، لا نطاق أوسع، لا وصول حقل أوسع، لا تعدّل دورك، لا تغيّر أدوارك/فروعك، المالك محمي. **حدود الخطة** (مستخدمون/فروع/أصناف) تُفرض في السيرفر. من عليه تغيير كلمة المرور لا يصل لـ `/data`, `/admin`, `/bridge`.

**E3 جسر البيانات** `server/bridge/` + migration `0003_bridge`: كل شاشات النظام الحالية تحفظ في قاعدة المتجر على السيرفر (سجلات مرتبة، tombstones، قيم، kv) مع صلاحية لكل مجموعة مربوطة بالموديول، إزالة الأسرار، عرض مختصر للموظفين لغير HR، تدقيق للحذف والإعدادات، و**وردية مفتوحة لكل كاشير** (لا يغلق كاشير وردية زميله).

**E4 عميل الويب**: `services/web/*` ينفّذ نفس قنوات `ipcRenderer` عبر HTTP (فروقات فقط، مزامنة تغييرات الأجهزة الأخرى كل 4 ثوانٍ)، دخول برمز المتجر، الصلاحيات والقائمة من `/api/me`، تنظيف بيانات المتجر السابق من المتصفح، سلة الـ POS محلية للجهاز.

**E5 الواجهة الديناميكية**: `components/dynamic/` — `DataTable` (تحميل/خطأ مع إعادة محاولة/فارغ)، `EntityForm` (من `FieldDef` بنفس تحقق السيرفر + صلاحيات الحقول + أخطاء السيرفر بجانب الحقل). شاشة **المستخدمون والصلاحيات** (`/settings/users` على الويب): مستخدمون، أدوار بمصفوفة (عرض/إضافة/تعديل/حذف/… لكل مورد + النطاق: سجلاته/فرعه/الكل + كل حقل: تعديل/عرض فقط/مخفي)، فروع. **سجل المراقبة الحقيقي** (`/settings/audit`).

**E6 لوحة السوبر أدمن** (`/#/platform`): دخول منفصل، إحصاءات لكل فئة وخططها، العملاء مع تصفية وبحث، **إنشاء متجر** (ينشئ قاعدته المستقلة)، صفحة المتجر: تفعيل/إيقاف بسبب، تغيير الخطة، تشغيل/إيقاف أي موديول أو إعادته لإعداد الخطة، إعادة التجهيز عند الفشل، سجل المنصة.

**E7 النشر كموقع**: `STATIC_DIR=dist` يجعل نفس عملية السيرفر تقدّم الموقع والـ API من نفس الأصل، مع CSP صارم (`script-src 'self'`, `frame-ancestors 'none'`)، و`assets` immutable، و404 للملفات الناقصة والـ dotfiles.

**إصلاحات أثناء التحقق**: (1) اختيار شاشة الويب كان يُقرأ قبل تثبيت بيئة الويب فيظهر الشاشة القديمة ⇒ يُقرأ وقت العرض. (2) لوحة السوبر أدمن كانت تقرأ تخصيص الموديولات بصيغة خاطئة ⇒ `{enable, disable}`. (3) الوردية كانت مشتركة بين الكاشيرية ⇒ لكل مستخدم. (4) الـ kv كان يُشغَّل مرتين في StrictMode، وتنظيف التخزين كان قد يحذف بيانات السيرفر ⇒ أُصلحا.

**التحقق (فعلياً، 2026-12-09):**
- `npx tsc --noEmit` ← 0 أخطاء.
- `npm test` ← **389 اختبار ناجح** (34 ملف).
- `TEST_PG_ADMIN_URL=postgres://erp_test@localhost:55432/postgres npx vitest run server/` على **Postgres 18 حقيقي** ← **109 ناجح** (5 ملفات).
- `npm run build` ✅ · `npm run server:build` ✅ (`dist-server/index.cjs` 2.8MB) · `npm audit --omit=dev` ← 0 ثغرات.
- **في المتصفح** (السيرفر المبني يقدّم `dist/` على :8090، بلا أخطاء CSP في الـ console): دخول السوبر أدمن ← لوحة الفئات ← إنشاء «كافيه النخبة» (قاعدة مستقلة) ← تشغيل موديول HR له. مالك «مطعم المشويات»: إنشاء الكاشير `cashier1` بدور كاشير من الواجهة، إنشاء دور «مراجع تقارير» من المصفوفة، سجل المراقبة يعرض العمليتين. دخول الكاشير ⇒ يذهب للـ POS مباشرة، `/settings/users` يعيده للـ POS، والسيرفر يرد 403 على `/api/admin/users`، ومجموعات المشتريات/الموردين/الحضور/السلف غير مرئية له. بيع نقدي 35.00 ر.س (ضريبة 4.57) ⇒ محفوظ في قاعدة المتجر مع وردية مستقلة للكاشير.

**متبقٍ (التالي)**: نقل الصفحات من الجسر إلى `/api/data` المكتوب (صلاحيات على مستوى السجل والحقل في كل الشاشات)، موديولات السوبرماركت من Market-Flow (R7)، النسخ الاحتياطي الآلي، rate limit مشترك (Redis) عند تعدد النسخ، تحديث Electron (R9).


## 2026-12-08 — R3/R5: سيرفر API متعدد العملاء بقاعدة مركزية لكل فئة (فرع `restructure/r1-platform-core`)
**لماذا:** قرار المالك: الموقع أولاً (Neon مؤقتاً ثم VPS)، تعدد عملاء وقواعد، و**قاعدة مركزية مستقلة لكل فئة** (سوبرماركت/مطعم/كافيه) يُنشأ منها عملاؤها، بحيث يمكن فصل كل فئة كمنتج مستقل لاحقاً. القرارات: [ADR-0002](adr/0002-web-first-then-hybrid.md) · [ADR-0003](adr/0003-vertical-hub-databases.md) · [ADR-0004](adr/0004-sql-and-migration-runner.md) · [ADR-0005](adr/0005-auth-sessions.md) · [ADR-0006](adr/0006-hosting-neon-then-vps.md) · [ADR-0007](adr/0007-shared-permission-engine.md).

**قواعد البيانات (`server/db/`)**
- 3 طبقات: `pos_platform_directory` (مشرفو المنصة، الـ hubs، دليل slug ← فئة، تدقيق المنصة) ← `pos_hub_<vertical>` (الخطط، العملاء، أماكن قواعدهم، تخصيص الموديولات، تدقيق) ← `pos_t_<sm|rs|cf>_<12hex>` لكل عميل.
- أسماء القواعد مشتقة من UUID ثابت وليست من مدخلات المستخدم (`identifiers.ts`)، وكل معرّف SQL يمر بقائمة بيضاء.
- `server_key` يحدد خادم Postgres لكل hub/عميل (`DATABASE_URL` / `DATABASE_URL_<KEY>`) — لا أسرار داخل القاعدة. يسمح بنقل فئة كاملة أو عميل كبير لخادم آخر.
- مُشغّل migrations خاص: checksum يمنع تعديل migration مطبّقة، transaction لكل migration، قفل advisory ضد التشغيل المتزامن.
- `Topology`: pool لكل قاعدة عميل مع LRU (افتراضي 50)، ويتحقق قبل الاستخدام أن القاعدة `ready` وأن `tenant_info` بداخلها يطابق العميل (يمنع خلط القواعد).
- المال `BIGINT` بالهللة، `version` للتزامن المتفائل، حذف ناعم.

**المنصة (`server/platform/`)**: `bootstrap` (الدليل + 3 hubs + الخطط)، إنشاء عميل كامل آلياً (حجز slug ← سجل في الـ hub ← `CREATE DATABASE` ← migrations ← أدوار الفئة + فرع رئيسي + إعدادات السعودية + المالك) مع إعادة محاولة آمنة عند الفشل؛ الحالة/الموديولات/الخطة يتحكم فيها السوبر أدمن فقط.

**الأمان والدخول (`server/auth/`, `server/http/`)**: Express 5 + helmet؛ JWT (HS256) بمفاتيح مشتقة منفصلة للعميل وللمنصة؛ كوكي httpOnly + SameSite=Strict؛ إبطال الجلسات بـ `session_version` (تغيير كلمة المرور يطرد كل الجلسات)؛ قفل بعد 5 محاولات؛ رسالة خطأ موحّدة + hash وهمي ضد كشف أسماء المستخدمين؛ فحص حالة العميل في كل طلب؛ حد معدل لتسجيل الدخول؛ JSON ≤ 256KB؛ أخطاء موحّدة بـ `requestId` بدون تفاصيل داخلية.
- **CSRF (إصلاح أثناء التحقق):** اختبار الدخان أظهر أن طلباً معدِّلاً يحمل كوكي الجلسة وبلا `Origin` كان يمر. الآن يُقبل `Origin` أو `Referer` مسموح فقط، والطلب بلا أيهما يُرفض إن حمل كوكي جلسة (العملاء غير المتصفحات يستخدمون `Bearer`). أضيف اختبار.

**CRUD ديناميكي (`server/entities/crud.ts`)**: `/api/data/:resource` للعملاء والأصناف والفئات، مبني من تعريفات `core/forms/entities.ts`: صلاحية الفعل + النطاق (own/branch/all، خارج النطاق = 404) + إخفاء الحقول (الكاشير لا يرى التكلفة) + منع كتابة الحقول المحظورة/غير المعروفة/`__proto__` + تحقق برسائل عربية + فرز/بحث بقائمة بيضاء + تدقيق بالتغييرات.

**التشغيل**: `npm run server:dev`، `server:build`، `server:start`، `platform -- bootstrap|migrate-all|create-admin|list-databases`، `test:server`. كلمة مرور السوبر أدمن من `PLATFORM_ADMIN_PASSWORD` فقط (لا افتراضيات). Vite يمرر `/api` للسيرفر في التطوير.

**الـ Pipeline** (`.github/workflows/ci.yml`): (1) tsc + كل الاختبارات + build الواجهة + bundle السيرفر، (2) اختبارات السيرفر على Postgres 16 حقيقي، (3) `npm audit --omit=dev --audit-level=high`.

**الاعتماديات**: express, helmet, jose, pg (+ dev: @electric-sql/pglite, tsx, @types/express, @types/pg). override `unzipper ^0.12.5` يحل ثغرة Zip-Slip العالية داخل `exceljs` (اختبارات xlsx تمر).

**التوثيق**: `docs/README.md` (فهرس)، `STATUS.md`، `architecture/` (نظرة عامة، طوبولوجيا القواعد، الصلاحيات)، `adr/0001…0007`، `api/README.md`، `runbooks/` (تطوير محلي، نشر Neon/VPS، تشغيل)، `engineering/` (pipeline، أمان)، `.env.example`.

**التحقق (فعلياً):**
- `npx tsc --noEmit` ← 0 أخطاء.
- `npm test` ← 29 ملف، **346 اختبار ناجح** (منها 35 للسيرفر على PGlite).
- `TEST_PG_ADMIN_URL=… npx vitest run server/` على **Postgres 18 حقيقي** ← 63 ناجح (نفس السيناريوهات على PGlite وPostgres)، ولا قواعد متبقية بعد الاختبار.
- `npm run build` ← ناجح (تحذير حجم chunk قديم). `npm run server:build` ← `dist-server/index.cjs` (2.7MB).
- اختبار دخان للـ bundle على Postgres حقيقي: bootstrap ← create-admin ← دخول السوبر أدمن ← إنشاء كافيه (أُنشئت قاعدة `t_cf_…`) ← دخول المالك ← إنشاء صنف وقراءته.
- `npm audit --omit=dev --audit-level=high` ← 0 عالية (5 متوسطة في `glob@7` داخل exceljs — انظر STATUS).

**لم يتغير بعد:** الواجهة ما زالت تعمل على Electron/SQLite؛ ربطها بالـ API هو الخطوة التالية.

## 2026-12-08 — R0/R1: خطة إعادة الهيكلة ونواة المنصة (فرع `restructure/r1-platform-core`)
**لماذا:** التحول من POS لمطعم واحد إلى منصة ERP تُباع لثلاث فئات، بصلاحيات ديناميكية حتى مستوى الحقل، وتعدد مستأجرين بقاعدة لكل عميل، ولوحة Super Admin.
- `docs/RESTRUCTURE_PLAN.md`: تحليل المشروعين (هذا + Market-Flow)، المعمارية المستهدفة، المراحل R0–R11، المخاطر، القرارات المطلوبة.
- `core/permissions/engine.ts`: محرك صلاحيات نقي `resource:action` + نطاق (own/branch/all) + صلاحية حقل (hidden/read/write)، دمج أدوار، wildcards، `projectRecord` (إخفاء الحقول) و`guardWrite` (منع mass-assignment و`__proto__` والحقول المحمية).
- `core/modules/registry.ts` + `navigation.ts`: سجل موحّد لـ 18 موديولاً فعّالاً (كل صفحات النظام الحالية) + 9 موديولات مخططة للفئات، توليد القائمة و`canAccessPath` (المسار غير المعروف = مرفوض).
- `core/tenancy/tenancy.ts`: الفئات الثلاث (وضع POS، موديولات افتراضية، قوالب أدوار)، الخطط وحدودها، `effectiveModules` (فئة ∩ خطة ± قرارات السوبر أدمن + الاعتماديات)، حالة المستأجر (تجربة/موقوف/منتهي).
- `core/roles/templates.ts`: 9 قوالب أدوار (مالك، مدير فرع، كاشير، ويتر، شيف، باريستا، محاسب، أمين مخزن، مشتريات) — الكاشير لا يلغي/يرد/يخصم ولا يرى التكلفة.
- `core/forms/schema.ts` + `entities.ts`: تعريف كيانات وتحقق موحّد للواجهة والخادم برسائل عربية: تعقيم النص (محارف تحكم/اتجاه)، أرقام عربية، مبالغ بخانتين، رقم ضريبي سعودي، سجل تجاري، جوال، تاريخ حقيقي، رفض الحقول غير المعروفة، حقول مخصّصة `cf_*` (بدون regex من العميل لتجنب ReDoS).
- `security/legacyPermissions.ts` + `usePermissions.ts`: جسر مؤقت يحوّل الأدوار الخمسة الحالية إلى المحرك الجديد — **مثبت باختبار أنه يعطي نفس قرار `routeGuard` على كل مسار**.
- `components/Layout.tsx`: القائمة الجانبية وبحث Ctrl+K يعرضان فقط ما يملك المستخدم صلاحيته (كانت تعرض كل الأقسام للكاشير).
- اختبارات: +43 (`tests/platform-*.test.ts`) ⇒ 312 ناجح.

## المرحلة 1 — الأمان (فرع claude/phase1-security-582ff0)
**Electron**
- `contextIsolation:true`, `nodeIntegration:false`, `sandbox:true`; الـ preload يكشف `window.ipcRenderer.invoke` فقط عبر `contextBridge` مع whitelist للقنوات (`db-*`, `backup-*`, `auth-*`, `get-app-path`, `open-data-folder`).
- DevTools للتطوير فقط (غير مُعبّأ)، حجب `will-navigate`/`window.open` (مسموح فقط نافذة الطباعة الفارغة)، رفض كل permission requests، CSP في `index.html`.
- إصلاح مسار الـ preload عند التشغيل غير المُعبّأ (`app.isPackaged`).

**المصادقة والصلاحيات (main process)**
- `security/`: `password.js` (scrypt بملح عشوائي)، `lockout.js` (5 محاولات ← قفل 5 دقائق)، `auth-service.js`، `roles.js` (سياسة القنوات)، `ipc-guard.js`، `sanitize.js`.
- IPC جديدة: `auth-status/setup/login/logout/session/change-password/set-user-password/rename-user/set-admin-credentials`. الجلسة في ذاكرة الـ main فقط.
- حُذف `admin/123456` الافتراضي: أول تشغيل يفرض إنشاء حساب مدير بكلمة مرور قوية (≥8، غير شائعة). كلمات مرور الموظفين النصية القديمة تُحوَّل لـ hash عند أول محاولة دخول (ضعيفة مثل 123456 ← إجبار تغيير).
- `ipc-guard` يغلّف **كل** `ipcMain.handle` (حتى المسجّلة من وحدات أخرى): يتحقق من الجلسة والدور والمُرسل، ويمسح `password`/`adminPassword` من `db-read` و`db-write`.
- `backup-*` و`open-data-folder` و`auth-set-*` للمدير فقط داخل الـ main.
- الواجهة: `AuthContext` يعتمد على الجلسة من الـ main (لا `localStorage`)، `Login` يدعم الإعداد الأول وتغيير كلمة المرور الإجباري ورسائل القفل، وضع تجريبي للمتصفح موسوم "غير آمن" لا يعمل أبداً على `file://`.
- `App.tsx`: كل المسارات القديمة و`/super-admin` داخل `ProtectedRoute` بمجموعات أدوار مشتركة (`security/routeGuard.ts`)، إصلاح حلقة إعادة توجيه الشيف، و`DataProvider` يُركَّب بعد تسجيل الدخول فقط.
- `Employees`/`Settings`: كلمات المرور تُرسل للـ main لتُهَشّ ولا تُخزَّن في سجل الموظف/الإعدادات.
- `utils/encryption.ts`: حُذف الاعتماد على `window.require` والمفتاح الثابت وSHA-256 غير المملّح.

**تهريب HTML**: `security/escapeHtml.ts` يُطبَّق على كل النصوص في `utils/printService.ts` و`PrintBarcode.tsx`.

**الاعتماديات**: استبدال `xlsx` بـ `exceljs` (`utils/spreadsheet.ts`، تحميل كسول)، `react-router-dom` ← 7.18.7، override لـ `uuid` ← ^11.1.1؛ `npm audit --omit=dev` = 0 ثغرات. حُذف `GEMINI_API_KEY` من `vite.config.ts`.

## 2026-12-04 — المرحلة 2: طبقة البيانات
- **إصلاح خطأ حرج:** `saveBulk` القديم كان يفشل دائماً (أعمدة INSERT لا تطابق الـ schema فيتراجع الـ transaction كله) فلم يُحفظ أي شيء في SQLite؛ وكان يتجاهل المصفوفات الفارغة (فلا يمكن حذف آخر سجل) ولا يحفظ tables/stock_movements/attendance/loans/purchases/notifications.
- `database/migrations.js`: نظام migrations بـ `PRAGMA user_version` (كل خطوة داخل transaction)؛ v1 يطابق `types.ts`، يحوّل جداول النسخة القديمة إلى `legacy_*` إن كانت تحوي بيانات، وافتراضيات السعودية (SAR / 15%). حُذف `schema.sql`.
- `database/mappers.js` + `database/store.js`: تحويل camelCase⇄snake_case لكل كيان، diff-sync بالـ id داخل transaction (مع حذف المصفوفة الفارغة، حفظ ترتيب القوائم `sort_order`)، جدول `counters` للترقيم المتسلسل، `kv_store`، تصدير/استيراد snapshot.
- `database/backup.js` + `database/ipc.js`: نسخ تلقائي حقيقي (`VACUUM INTO` + تدوير)، تصدير/استعادة كل الجداول مع تحقق ونسخة أمان وrollback؛ `electron-main.js` تغيّر بسطرين فقط (استدعاء `registerDataIpc` الذي يستبدل المعالجات القديمة؛ الكود القديم المكرر ما زال موجوداً ويُنظَّف لاحقاً).
- `context/DataContext.tsx` (قسم الحفظ/التحميل فقط): لا كتابة قبل نجاح القراءة الأولى، حفظ مؤجَّل + flush عند الإغلاق، ترحيل DB فارغة من localStorage/`pos_cache`، `restoreData` يستعيد كل المجموعات (كانت 4).
- `utils/kvBridge.ts` + `index.tsx`: كل موديولات localStorage (غير الأساسية) تُحمَّل من SQLite قبل رسم React وتُكتب فيه عند كل `setItem/removeItem`؛ ترحيل لمرة واحدة؛ مفاتيح الجلسة/الواجهة/مفتاح التشفير مستثناة.
- `utils/backup.ts` + `pages/Settings/Backup.tsx`: واجهة نسخ/استعادة حقيقية (كانت تنسخ 4 مفاتيح خام وتعتمد كتابة نص غير مشفّر).
- اختبارات: 88 اختبار على SQLite حقيقي (`tests/dataLayer.test.ts`, `tests/ipcAndBridge.test.ts`). `tsc`: 34 خطأ (نفس خط الأساس، لا أخطاء جديدة). `npm run build` ينجح.

## 2026-12-04
- إجراء فحص شامل للمشروع وإضافة `CLAUDE.md` و`docs/PRODUCTION_READINESS.md` و`docs/ROADMAP.md`.
- لم يتم تعديل أي كود تشغيلي بعد (المرحلة 0 لم تبدأ).

## 2026-12-04 — المراحل 3 و4 و5 (فرع claude/phase345-business-2300ec)
### المرحلة 3 — المنطق التجاري (`services/`)
- `services/money.ts`: حساب بالهللة (أعداد صحيحة)؛ `totals.ts`: مجاميع الفاتورة (خصم، خدمة، VAT شاملة/غير شاملة) — `useCartCalculation` صار غلافاً رفيعاً عليها. **تغيير سلوك:** رسوم الخدمة صارت خاضعة للضريبة وتُحسب على القيمة قبل الضريبة، والعميل يدفع سعر المنيو بالضبط عند غياب الخدمة.
- `inventory.ts`/`business.ts`: بيع ⇒ خصم المخزون حسب الوصفة من مخزن واحد (المفضّل ثم أول مخزن يكفي) + `stock_movements`؛ منع البيع بالسالب (إعداد `settings.allowNegativeStock`، الافتراضي ممنوع)؛ بيع آجل يرفع رصيد العميل ولا يدخل الخزينة؛ شراء نقدي/آجل؛ مرتجعات جزئية/كاملة للبيع والشراء تعكس المخزون والخزينة والذمم؛ تحويل مخزون يسجّل حركتين؛ ترقيم متسلسل بلا فجوات لكل نوع (`INV-000001`…).
- حذف الفاتورة = **إلغاء بسبب** (لا حذف فعلي): يعكس كل الآثار ويظهر في «الفواتير الملغاة» (`deleted_invoices` مع السبب والمستخدم). مبيعات: زر إلغاء؛ مشتريات: «إلغاء الفاتورة» بسبب.
- `DataContext`: `addOrder/updateOrderStatus/addPurchase/deletePurchase/transferStock` تفوّض للخدمات وتعيد `{ok,message}`؛ إضافة `returnSale/returnPurchase`؛ الخطأ يظهر للمستخدم (POS يعرض toast). حضور: تاريخ محلي بدل UTC ومنع تسجيل دخول مكرر. إغلاق الوردية: المتوقع = الافتتاح + المبيعات النقدية − المرتجعات النقدية (بطاقة/آجل لا تدخل الدرج).
- صفحات مرتجعات المبيعات/المشتريات صارت حقيقية (كانت تسجل في localStorage فقط دون أي أثر).
- إصلاح: سعر الصنف مع «حجم/نوع» كان يُستبدل بسعر المتغير (فيظهر 0) — صار `basePrice + سعر المتغير` (`store/cartStore.ts`).
### المرحلة 4 — المحاسبة
- دليل حسابات سعودي افتراضي (`accounting/chart.ts`) يتوافق مع شكل `ChartOfAccounts`؛ الدليل القديم/التجريبي يُؤرشف (`chart_of_accounts_legacy`).
- قيود تلقائية متوازنة: مبيعات (نقد/بطاقة/آجل + VAT + خدمة + تكلفة المبيعات)، مشتريات، مرتجعات، إلغاءات (عكس)، مصروفات/إيرادات الخزينة، سداد ذمم العملاء/الموردين، رواتب، إهلاك. القيد المزدوج مفروض في `journal.buildLines` (بالهللة) ويُرفض أي قيد غير متوازن أو بحساب غير صالح/غير قابل للترحيل أو بفترة مقفلة، مع منع التكرار.
- ميزان المراجعة والأستاذ وقائمة الدخل والميزانية تُحسب **من القيود المرحّلة فقط**؛ إقفال فترة (قيد إقفال + قفل التاريخ) من شاشة القيود.
- دفتر مساعد للعملاء/الموردين من القيود (`partyBalance`) مع `reconcileParties`.
### المرحلة 5 — السعودية وZATCA
- افتراضيات: SAR / `ر.س` / VAT 15% / خدمة 0 / رقم ضريبي تجريبي صالح؛ إزالة قيم مصر من `constants.ts`.
- `utils/zatca.ts` أُعيد بناؤه على `services/zatca/tlv.ts` (أطوال UTF-8 بالبايت، طابع ISO UTC، مبالغ بخانتين، وسوم 6–9 اختيارية، رفض >255 بايت). التحقق من الرقم الضريبي (15 رقم يبدأ وينتهي بـ 3) والسجل التجاري.
- قوالب: فاتورة مبسطة/ضريبية/إشعار دائن/مدين؛ سلسلة ICV/PIH؛ مولّد UBL 2.1 نقي. **التفاصيل وما لا يمكن إثباته بدون Sandbox في `docs/ZATCA_STATUS.md`.**

## 2026-12-04 — دمج المراحل + المرحلة 6 + إصلاحات من الاختبار اليدوي
- دُمجت المراحل 1-5؛ حُذفت معالجات db/backup القديمة من `electron-main.js`.
- الإنتاج يبدأ **بدون بيانات تجريبية** (`VITE_DEMO_DATA=true` لتفعيلها)؛ `/super-admin` (mock) مخفي خارج الوضع التجريبي؛ الرقم الضريبي الافتراضي فارغ.
- إصلاح: فقدان بيانات عند الطباعة (حفظ فوري `flushNow` قبل `window.print` + حفظ فوري عند تغيّر الطلبات/المشتريات/الخزينة/حركات المخزون).
- إصلاح: رصيد المخزون السالب في الميزانية — الرصيد الافتتاحي يُرحَّل الآن (مدين مخزون / دائن رأس المال) + 4 اختبارات.
- إصلاح: كشف حساب العميل/المورد يعرض رقم الفاتورة الحقيقي.
- المرحلة 6: Tailwind/PostCSS محلي، خط Cairo مدمج، lazy routes + manualChunks، CSP إنتاج، إصلاح preload في asar، asarUnpack، صوت المطبخ محلي، إزالة Google Fonts من نوافذ الطباعة.

## 2026-12-04 — جولة الواجهة والربط
- UI/UX: تمرير الصفحات والدخول، أحجام نص/أيقونات موحّدة، شاشة بيع موبايل بعرضين، مودالات متجاوبة، ErrorBoundary، شريط تمرير للقائمة الجانبية.
- ربط محاسبي: أرصدة العملاء/الموردين الافتتاحية، سندات القبض/الصرف، كشوف الحساب من القيود، الرواتب والسلف، الأصول الثابتة والإهلاك، التصنيع، الجرد وأذونات المخزن، التحويل بين الصندوق والبنك، تفاصيل الميزانية وقائمة الدخل.
- إصلاح انهيار `Manufacturing/Movement`؛ اتجاه حركة المخزن (وارد/صادر) حسب الإشارة.
- 38 اختباراً جديداً (إجمالي 242).

## وضع الويب + معاينة الفاتورة (2026-12-06)
- **معاينة المستندات بدل الطباعة المباشرة:** الفواتير (A4 والحرارية) والسندات والتقارير تُفتح في عارض داخل التطبيق (`components/DocumentViewer.tsx`، `utils/documentViewer.ts`). لا طباعة تلقائية؛ زر «طباعة / حفظ PDF» يفتح حوار الطباعة (ومنه «حفظ كـ PDF»). أُزيلت نوافذ الطباعة المنبثقة وسكربتاتها، وشُدّدت سياسة CSP (`script-src 'self'`).
- **وضع المتصفح:** الجلسة تبقى بعد تحديث الصفحة داخل نفس التبويب (sessionStorage)، ورسالة الدخول تشرح أن البيانات محفوظة على هذا المتصفح فقط. أوامر `npm run build:web` و`npm run preview:web`.
- **حدود معروفة:** لا خادم مركزي في وضع الويب (البيانات في localStorage لكل متصفح، والمصادقة محلية)؛ التعدد بين الأجهزة والحماية الكاملة يتطلبان خلفية (API + قاعدة بيانات) وهذا لم يُنفّذ. ملف PDF لا يُولَّد برمجياً؛ الحفظ يتم عبر حوار الطباعة في المتصفح.

## ربط الوحدات المعزولة (2026-12-06)
- **الكاشير:** اختيار عميل/قائمة أسعار، أسعار العميل الخاصة، خصم العميل، وبيع آجل (`services/pricing.ts`).
- **الخزينة:** الشيكات (`processCheckStatus`)، الأقساط، إدارة النقدية، كشف البنك والتسوية من الأستاذ.
- **المبيعات المتنقلة:** مخزن لكل سيارة (`VEH-<id>`)، عمليات بيع تُسجَّل كفاتورة من مخزن السيارة فقط، تسوية يومية تُرحَّل مصروفاتها وعجزها/زيادتها (`services/mobileSales.ts`).
- **فريق المبيعات:** العمولات والأهداف من الطلبات الفعلية بدل بيانات وهمية، وصرف العمولة يُسجَّل في الخزينة (`services/salesTeam.ts`).
- **الموردون:** الخصم المكتسب يخفض الرصيد ويُقيَّد (`processSupplierDiscount`).
- **اختبار متصفح (بيانات مُدخلة فعلياً):** تحميل سيارة (100→90/10)، بيع متنقل (مخزن السيارة 10→8، المخزن الرئيسي دون تغيير، ميزان المراجعة متوازن)، تسوية (مصروف 5 + عجز 5)، عمولة 5% من 200 = 10 وصرفها، قسط يخفض رصيد العميل، رفض خطة أكبر من المديونية، تحصيل شيك ثم ارتداده يعيد الأرصدة.
- **ملاحظة:** عارض المستند يبقى مفتوحاً عند التنقل بين الصفحات حتى يُغلق يدوياً.

## ضبط الواجهة والنوافذ (2026-12-08)
- **النوافذ المنبثقة تغطي الشاشة كاملة:** كانت ترث هامشاً علوياً من `space-y-*` فيبقى شريط غير معتّم أعلى الصفحة. وصارت كل نافذة لا تتجاوز ارتفاع الشاشة وتُمرَّر من الداخل، بتعتيم موحّد.
- **مقاسات أصغر وموحّدة:** تقليل الحشو والمسافات وأحجام العناوين وصناديق الأيقونات واستدارة الحواف وحقول الإدخال والأزرار عبر كل الصفحات.
- **التخطيط:** شريط جانبي أضيق، شريط علوي أقل ارتفاعاً وازدحاماً، وبطاقات الإحصاء عمودان تحت عرض 1280.
- **تحقق:** فتح كل المسارات، وفتح نوافذ «إضافة» (41 على سطح المكتب و36 على الموبايل) دون خروج أي نافذة عن الشاشة. النوافذ التي تُفتح بأزرار أيقونية (تعديل/تفاصيل) لم تُفحص آلياً.

## مراجعة النوافذ والصفحات (2026-12-08)
- مسافات `space-y-*` لم تُصغَّر في الجولة السابقة (خطأ في أداة التعديل)؛ أُصلح (230 موضعاً مع الحشو الكبير المتبقي).
- تصغير نافذة الموظف (أزرار الصلاحيات في صف واحد)، حقل المبلغ في السند، وعناوين الإيصال.
- عنوان الشريط العلوي الصحيح للصفحات غير الموجودة في القائمة، وبطاقات لوحة التحكم لا تكسر الأرقام.
- فُتحت 22 نافذة تعديل/تفاصيل على سطح المكتب دون خروج أي منها عن الشاشة.
- **خطأ حسابي في الإعدادات:** حقلا الضريبة ورسوم الخدمة كانا يعرضان الكسر المخزَّن (0.15) تحت عنوان «%»، فإدخال 15 كان يعني 1500%. صارا يقبلان النسبة المئوية.

## إعادة تصميم شاشة البيع والتصميم الزجاجي (معتمد 2026-12-08)
- `/pos` صار شاشة مستقلة خارج `Layout` (بدون قائمة جانبية)، مع زر "القائمة" (الطاولات، الورديات، المطبخ، الفواتير، التقارير، تسجيل الخروج) حسب صلاحية الدور.
- ريل أقسام دائري، لوحة أرقام ومبالغ جاهزة، وعرض الباقي/الناقص. المنطق في `services/cashTender.ts` (بالهللة) مع اختبارات.
- F1/F4 تقرأ أحدث حالة للطلب، ولا تعمل مع نافذة مفتوحة، ولا يمكن تسجيل نفس السلة مرتين.
- `styles/glass.css`: منع استدارة 50% من قص معاينة الإيصال/الفاتورة.
- تصميم زجاجي مستدير لكل النظام (`styles/glass.css`). للرجوع للتصميم القديم: `npm run design:classic` (راجع D-03).
