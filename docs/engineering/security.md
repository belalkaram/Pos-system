# الأمان — الضوابط المنفّذة ونموذج التهديد

| التهديد | الضابط | أين | مُختبر؟ |
|---|---|---|---|
| تسرب بيانات بين العملاء | قاعدة منفصلة لكل عميل + فحص هوية القاعدة (`tenant_info`) عند فتح كل pool | `server/db/topology.ts` | ✅ `platform.test.ts` (isolation, identity mismatch) |
| IDOR / تخمين المعرّفات | UUID فقط، السجل خارج النطاق = 404، الاستعلام داخل قاعدة العميل نفسه | `server/entities/crud.ts` | ✅ |
| تجاوز الصلاحيات | محرك صلاحيات في السيرفر: عملية + نطاق + حقل، الموديول المعطّل مرفوض | `core/permissions`, `crud.ts` | ✅ cashier tests |
| Mass assignment | whitelist من تعريف الكيان، حقول محمية، رفض الحقول غير المعروفة و`__proto__` | `core/forms`, `crud.ts` | ✅ |
| SQL injection | parameters دائماً؛ المعرّفات من whitelist ومن `assertSafeIdentifier` فقط | `server/db/identifiers.ts` | ✅ (search/sort/id) |
| إدخال خبيث/مزوّر | تعقيم النص (محارف تحكم، bidi override)، حدود أطوال، أنواع صارمة، تحقق سعودي (ضريبي/سجل/جوال) | `core/forms/schema.ts` | ✅ |
| سرقة الجلسة عبر XSS | JWT في cookie `HttpOnly; SameSite=Strict; Secure` — لا localStorage | `server/http/middleware.ts` | ✅ |
| CSRF | SameSite=Strict + الطلب المعدِّل يجب أن يحمل `Origin` (أو `Referer`) مسموحاً؛ وأي طلب معدِّل يحمل كوكي جلسة بلا `Origin`/`Referer` يُرفض. العملاء غير المتصفحات يستخدمون `Bearer` | `originGuard` | ✅ |
| تخمين كلمات المرور | scrypt مملّح، قفل 5 محاولات/15 دقيقة في القاعدة، rate limit لكل IP، رسالة فشل موحّدة + hash وهمي (لا timing oracle) | `server/auth/service.ts` | ✅ lockout |
| جلسات بعد الإيقاف/تغيير كلمة المرور | `session_version` + حالة العميل تُفحص في **كل** طلب | `loadTenantPrincipal` | ✅ |
| خلط جلسة العميل بالمنصة | مفاتيح توقيع و`aud` مختلفة | `server/auth/tokens.ts` | ✅ |
| كتابة بيانات متجر في متجر آخر (تبويبان على نفس المتصفح) | كل تبويب يرسل `X-Expect-Session`؛ لو تغيّرت الجلسة ⇒ `409 SESSION_CHANGED` بلا تنفيذ | `requireTenant`, `apiClient.ts` | ✅ |
| بقايا متجر سابق على متصفح مشترك | مسح التخزين المحلي + السلة والطلبات المعلّقة في الذاكرة مع كل دخول/خروج؛ الويب لا يستورد بيانات محلية أبداً | `webBridge.ts` | ✅ |
| عزل المنظمات (اختبار) | `server/isolation.test.ts`: 10 حالات على Postgres مدمج وحقيقي | | ✅ |
| تزوير التوكن (`alg:none`) | `algorithms: ['HS256']` فقط | `tokens.ts` | ✅ |
| كشف تفاصيل الأخطاء | رسائل عامة + `requestId`؛ التفاصيل في السجل فقط | `server/http/errors.ts` | جزئياً |
| DoS بسيط | حد 256KB للجسم، حد 200 صف للقائمة، rate limit **مشترك بين كل نسخ الـ API** (جدول `rate_limits`، D-11) للدخول وتغيير كلمة المرور والنسخ اليدوي | `app.ts`, `rateLimitStore.ts` | ✅ |
| فقدان البيانات | نسخ احتياطي آلي لكل قاعدة + sha256 + حذف القديم؛ كلمة مرور القاعدة لـ pg_dump عبر البيئة لا سطر الأوامر؛ استعادة مختبرة | `server/ops/backup.ts` | ✅ |
| أسرار في الكود | كل الأسرار من البيئة؛ لا كلمات مرور افتراضية (حساب السوبر أدمن يُنشأ بأمر CLI وكلمة المرور من متغير بيئة) | `server/config.ts`, `cli.ts` | — |
| ReDoS من حقول مخصّصة | منع `pattern` في الحقول التي يعرّفها العميل | `withCustomFields` | ✅ |
| تدقيق | كل كتابة في `audit_log` (قاعدة العميل)، كل عملية منصة في `hub_audit` + `platform_audit` | | ✅ |

## متبقٍ (مخطط)
- 2FA لحسابات السوبر أدمن (R8).
- CSP صارم للواجهة عند تحويلها لويب (R6).
- تشفير النسخ الاحتياطية عند نقلها خارج السيرفر (restic/rclone — [operations](../runbooks/operations.md#النسخ-الاحتياطي)) ومراقبة الدخول المشبوه.
- اختبار اختراق خارجي قبل الإطلاق.
