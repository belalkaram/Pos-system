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
| تزوير التوكن (`alg:none`) | `algorithms: ['HS256']` فقط | `tokens.ts` | ✅ |
| كشف تفاصيل الأخطاء | رسائل عامة + `requestId`؛ التفاصيل في السجل فقط | `server/http/errors.ts` | جزئياً |
| DoS بسيط | حد 256KB للجسم، حد 200 صف للقائمة، rate limit للدخول | `app.ts` | — |
| أسرار في الكود | كل الأسرار من البيئة؛ لا كلمات مرور افتراضية (حساب السوبر أدمن يُنشأ بأمر CLI وكلمة المرور من متغير بيئة) | `server/config.ts`, `cli.ts` | — |
| ReDoS من حقول مخصّصة | منع `pattern` في الحقول التي يعرّفها العميل | `withCustomFields` | ✅ |
| تدقيق | كل كتابة في `audit_log` (قاعدة العميل)، كل عملية منصة في `hub_audit` + `platform_audit` | | ✅ |

## متبقٍ (مخطط)
- 2FA لحسابات السوبر أدمن (R8).
- rate limit مشترك بين عدة نسخ API (Redis) عند التوسع.
- CSP صارم للواجهة عند تحويلها لويب (R6).
- تشفير النسخ الاحتياطية ومراقبة الدخول المشبوه.
- اختبار اختراق خارجي قبل الإطلاق.
