# ADR-0005 — الجلسات: JWT في cookie httpOnly + session version
- **الحالة:** مقبول · 2026-12-08
- **السياق:** التطبيق صار موقعاً. Market-Flow يحفظ JWT في localStorage (معرّض للسرقة بأي XSS).
- **القرار:**
  - JWT (HS256 عبر `jose`، مدة 8 ساعات، `aud` = `tenant` أو `platform`، سرّان مختلفان مشتقان من `JWT_SECRET`) في cookie `httpOnly; SameSite=Strict; Secure (production)`. يُقبل أيضاً `Authorization: Bearer` لعميل Electron لاحقاً.
  - كل طلب: التوكن ← تحميل المستخدم من قاعدة العميل والتحقق من `session_version` و`is_active` + حالة العميل من الـ Hub ⇒ إيقاف مستخدم/عميل أو تغيير كلمة مرور يُلغي الجلسات **فوراً**.
  - الطلبات المعدِّلة (POST/PUT/PATCH/DELETE) تُرفض إن كان `Origin` غير مسموح (دفاع إضافي ضد CSRF).
  - القفل بعد 5 محاولات فاشلة (في قاعدة العميل، لا في الذاكرة) + rate limit لكل IP على مسارات الدخول.
  - Super Admin حساباته في `platform_directory` بـ `aud=platform` — توكن العميل لا يصلح للمنصة والعكس.
- **التبعات:** لا refresh token حالياً (إعادة دخول بعد 8 ساعات)؛ يُضاف مع Electron.
