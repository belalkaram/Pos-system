# المسار J — سلامة القيود وأرقام الفواتير

> الحالة: **مقترح** (2026-12-15) · القرار D-17 · **مانع إطلاق**: لا يُسلَّم النظام لعميل بأكثر من جهاز قبل J1، ولا لأي عميل قبل J2.
> لا علاقة له بالسايد بار. المشكلة قديمة وظهرت أثناء مراجعة R3-4.

## 1) ما ثبت بالتجربة على السيرفر
| المشكلة | الدليل | الأثر |
|---|---|---|
| **رقم فاتورة مكرر** | جهازان باعا من نفس الحالة: `ORD-A` و`ORD-B` حُفظتا برقم `INV-000001` | فاتورتان ضريبيتان بنفس الرقم |
| **ضياع قيد** | القيدان أخذا `je-1`، والدمج بالمعرّف أبقى قيد `ORD-B` فقط | بيع محفوظ بلا قيد، ولا رسالة خطأ |
| **توقف حفظ القيود** | `journal_entries` قيمة واحدة حدها 2MB. 3000 قيد بحجم 680 حرفاً قُبلت، و3200 رُفضت بـ `413`، وبعدها تُرفض أي إضافة | بعد نحو 3000 فاتورة يتوقف حفظ كل القيود |

**متى يحدث التكرار:** عند بيع جهازين قبل أن يصل لأحدهما تحديث الآخر (المزامنة كل 4 ثوان)، أو مع جهاز أوفلاين.

**بالقراءة:** خطأ `413` يظهر في console فقط (`utils/kvBridge.ts:66`). و`services/store.ts` يتجاهل فشل `localStorage` بصمت. وكل بيع يرفع دفتر القيود كاملاً. و`MERGEABLE_ARRAY_KV` يحمي مفتاحين فقط؛ بقية القوائم في kv يكسب فيها آخر جهاز حفظ.

## 2) المراحل

### J1 — أرقام لا تتكرر ✅ (مقبولة في الجولة 6)
> الترقيم لكل جهاز يعمل، لكن التجربة بمتصفحين ضيّعت 4 فواتير وكررت رقماً. المطلوب R5-1 إلى R5-5 في [الجولة 5](reviews/FEATURE_VISIBILITY_REVIEW.md). تُسلَّم مع J2.
- **رمز الجهاز:** السيرفر يعطي كل متصفح رمزاً قصيراً ثابتاً لكل متجر (`01`, `02`…) في جدول `pos_devices`، ويُحفظ محلياً. متصفح بلا رمز لا يبيع أوفلاين قبل أول اتصال.
- **رقم المستند:** `INV-01-000001`: تسلسل مستقل لكل جهاز. نفس القاعدة لبقية المستندات والقيود. العدادات بمفتاح (الجهاز، النوع).
- **القيد:** المعرّف فريد عالمياً (`crypto.randomUUID`) وليس مشتقاً من الرقم. راجع كل كود يفترض شكل `je-<رقم>`.
- **السيرفر** يرفض فاتورة جديدة رقمها مستخدم لطلب آخر بسبب واضح `DUPLICATE_NUMBER`، والمتصفح يعيد الترقيم ويعيد الإرسال. لا يُعاد ترقيم فاتورة طُبعت: تبقى محفوظة محلياً مع تنبيه.
- الأرقام القديمة لا تتغير. الـ desktop يستخدم رمزاً ثابتاً.
- مسح بيانات المتصفح يعطي رمزاً جديداً، ولا يعيد تسلسلاً قديماً.
- **بوابة الخروج:** جهازان يبيعان من نفس الحالة، وجهاز أوفلاين 20 فاتورة ثم يتصل: كل الأرقام فريدة، وعدد القيود = عدد الفواتير.

### J2 — القيود في جدول، ومع المستند في نفس المعاملة 🔴 لم تجتز المراجعة
> الجدول والترحيل سليمان. لكن القيد يُرسل قبل الفاتورة في دفعة مستقلة، والمبيعات تضيع عند تبديل الموظف وامتلاء التخزين، والمخزون يكتبه آخر جهاز. المطلوب R6-1 إلى R6-6 في [الجولة 6](reviews/FEATURE_VISIBILITY_REVIEW.md).
يعتمد مقترح R3-4 مع التعديلات الآتية:
- جدول `journal_entries` في قاعدة المتجر: أعمدة المعرّف والرقم والتاريخ والحالة والمصدر والطرف، والسطور JSONB، و`rev`. فهرس على التاريخ وعلى المصدر. الهدف ليس تكبير حد الـ 2MB.
- migration ينقل الموجود من `bridge_kv`، ويتحقق من العدد ومجموع المدين والدائن قبل حذف أي شيء. القيمة القديمة تبقى نسخة للقراءة فقط.
- `POST /sync` يحمل `journalEntries` **الجديدة أو المتغيرة فقط**. تُحفظ أو تُلغى مع المستند.
- السيرفر يرفض: قيداً غير متوازن (بالهللة)، أو تعديل مبالغ قيد مرحَّل، أو معرّفاً موجوداً بمحتوى مختلف. إعادة إرسال نفس القيد مقبولة.
- فترة الإقفال تُفحص على السيرفر. جهاز أوفلاين باع قبل الإقفال: لا تُرفض الدفعة؛ يُحفظ البيع ويظهر للمحاسب في قائمة «قيود تحتاج مراجعة».
- بعد رفض الدفعة، المتصفح **يستبدل** قيودها المحلية بحالة السيرفر ولا يدمجها، وإلا رجع القيد المرفوض مع أول حفظ.
- متصفح قديم يرسل `PUT kv/journal_entries`: السيرفر يأخذ منه القيود غير الموجودة فقط، بنفس الفحوص.
- أي فشل حفظ لقيد يظهر للمستخدم.
- **بوابة الخروج:** 50,000 قيد: البيع يرفع قيده فقط؛ ميزان المراجعة قبل النقل = بعده؛ رفض دفعة لا يترك قيداً.

### J3 — التقارير من السيرفر ⬜
الشاشات الست عشرة التي تقرأ الدفتر كاملاً من `localStorage` تأخذ مجاميع وفترة محددة من API، مع صفحات. الكاشير لا يحمّل الدفتر. بوابة الخروج: نفس أرقام التقارير على نفس البيانات، مع 50,000 قيد.

### J4 — حصر بقية قوائم kv ⬜
جدول بكل مفتاح: هل يكتبه أكثر من جهاز؟ هل يضيع شيء؟ وما يحمل مالاً (`employee_loans`, `installments`, `payroll_records`, `stock_orders`…) يُحفظ سجلاً سجلاً. الجدول أولاً للمراجعة.

## 2ب) تصميم J2 وR5-2 (مكتوب قبل الكود)

### 1. جدول `journal_entries` (Migration `0009_journal_entries_table`)
- **الأعمدة:** `id TEXT PRIMARY KEY`, `entry_number TEXT NOT NULL`, `entry_date TEXT NOT NULL`, `description TEXT NOT NULL`, `status TEXT NOT NULL`, `source_type TEXT`, `source_id TEXT`, `party_type TEXT`, `party_id TEXT`, `lines JSONB NOT NULL`, `needs_review BOOLEAN NOT NULL DEFAULT false`, `review_reason TEXT`, `created_at TEXT NOT NULL`, `rev BIGINT NOT NULL DEFAULT nextval('bridge_rev')`, `client_id TEXT`, `updated_by UUID`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`.
- **الفهارس:** `journal_entries_date_idx ON (entry_date)`, `journal_entries_source_idx ON (source_type, source_id)`, `journal_entries_rev_idx ON (rev)`.
- **ترحيل البيانات القديمة:** ينقل `0009` الموجود في `bridge_kv WHERE key = 'journal_entries'`، ويتحقق داخل نفس الـ migration (`DO $$ ... $$`) من تطابق العدد ومجموع المدين ومجموع الدائن (بالهللة) قبل الحفظ، وتبقى قيمة `bridge_kv` كنسخة قراءة فقط دون حذفها.
- **قواعد السيرفر في `POST /api/bridge/sync`:**
  - يقبل `journalEntries?: JournalEntry[]` في نفس معاملة `p.db.tx(...)` مع المستندات (`orders`/`purchases`/...).
  - يفحص التوازن بالهللة (`sum(debit) === sum(credit) && sum(debit) > 0`).
  - يمنع تعديل مبالغ/سطور قيد مرحَّل أو معرّف موجود بمحتوى مختلف (وإعادة إرسال نفس القيد مقبولة idempotent).
  - إذا رُفض مستند (مثل طلب)، تُستبعد قيوده المرتبطة (`sourceId === rejected.id`) في نفس المعاملة.
  - إذا كان تاريخ القيد <= `closedThrough` في `accounting_lock`: لا يُرفض البيع، بل يُحفظ القيد بـ `needs_review = true` و`review_reason = 'period_closed'` ليظهر للمحاسب في «قيود تحتاج مراجعة».
  - `GET /api/bridge/kv` و`GET /api/bridge/changes` يقرآن القيود من جدول `journal_entries`، و`PUT /api/bridge/kv/journal_entries` يدرج غير الموجود فقط بنفس الفحوص.

### 2. شكل الطابور المحلي الدائم (`pos_pending_outbox`)
- يُحفظ في `localStorage` تحت المفتاح `pos_pending_outbox` (ضمن `LOCAL_ONLY_KEYS` و`DEVICE_KEYS`، فلا يُمسح عند تسجيل الخروج ولا يُزامن كـ KV):
  ```ts
  Record<tenantId, OutboxBatch[]>
  // OutboxBatch:
  { id: string; tenantId: string; createdAt: string; collections: Record<string, CollectionChange>; values: Record<string, unknown>; journalEntries: JournalEntry[] }
  ```
- **الكتابة والحذف:** تُكتب الدفعة في الطابور **فوراً قبل** إرجاع نجاح البيع/إظهار الإيصال، ولا تُحذف إلا بعد تأكيد السيرفر (`200 OK`). عند استعادة الصفحة (`init`) أو عودة الشبكة (`online`) تُرسل الدفعات المعلّقة بالترتيب.
- **رفض الدفعة:** تُحذف الدفعة المرفوضة من الطابور بعد تسجيل المرفوضات، ويُستبدل `journal_entries` المحلي بحالة السيرفر (بلا دمج) حتى لا يعود القيد المرفوض، مع إظهار تنبيه للمستخدم.
- **انتهاء الجلسة (`401`/`403`):** يتوقف تصريف الطابور مؤقتاً دون حذف أي دفعة، ويُستأنف تلقائياً بعد إعادة تسجيل الدخول لنفس المتجر.
- **تبديل المتجر:** كل دفعة موسومة بـ `tenantId`؛ المتجر الآخر لا يرى ولا يرسل طابور متجر غيره، ويظهر تحذير قبل `logout()` إذا وُجدت دفعات معلّقة للمتجر الحالي.

## 3) رد المنفّذ
| المرحلة | الحالة | commits | الاختبار | التجربة الحية | ملاحظات |
|---|---|---|---|---|---|
| J1 | ✅ | `e8aaa7d`, `2da1adf`, `1212738`, `f2eab75`, `824bf8a`, `7c3f7e8`, `230c0d2`, `c7c335c` | `server/bridge/j1-numbering.test.ts` (3/3)، `server/bridge/r5-integrity.test.ts` (2/2)، `tests/r5-device-counters.test.ts` (3/3)، `tests/invoice-print-bilingual.test.ts`، و`npx playwright test` (Edge + Postgres) | **فشل ما قبل الإصلاح (`1212738`):** `Expected 21, Received 16` + طبع الإيصال `#9`. **بعد الإصلاح (`c7c335c`):** 10 مبيعات متزامنة = 10 فواتير فريدة و10 قيود؛ 20 فاتورة أوفلاين نجت من التحديث وإغلاق السياق = 20 فاتورة و20 قيداً؛ البيع التالي `INV-xx-xxxxxx` جديد؛ المطبوع = المحفوظ لكل فاتورة. **ملحوظة الأمانة في المزامنة:** `activeShift.totalSales` زاد `50` بدلاً من `100` لأن `activeShift` KV آخر كاتب يفوز، والمخزون في `demo-restaurant` بقي `0 -> 0`. |
| J2 | 🔴 R6 | `9aa9b6b`, `c7c335c` | `server/bridge/j2-journal-table.test.ts` (2/2 على PGlite مع `0009_journal_entries_table` ومقارنة ميزان المراجعة قبل/بعد)، `services/web/outbox.test.ts` (2/2)، و`npx playwright test` (`c7c335c`) | جدول `journal_entries` مفعّل في Postgres (`33` قيداً)، ترحيل `0009` يتحقق من العدد والمدين والدائن بالهللة مع إبقاء `bridge_kv` للقراءة فقط، وطابور `pos_pending_outbox` مع شارة وتنبيه خروج. | **حصر ما قبل الكود (`je-<seq>` / `invoiceNumber`):** لا يوجد أي كود يحلّل `je-<رقم>` رقمياً. مواضع التوليد التي حُدّثت: `services/accounting/ledger.ts:36,53`، `pages/Accounting/JournalEntries.tsx:148,227`، `services/business.ts:79,116,221,335,377`، `services/numbering.ts:16,20`. مواضع القراءة والعرض (`entryNumber`/`invoiceNumber`/`docNumber`): `pages/Accounting/GeneralLedger.tsx`، `pages/Accounting/JournalEntries.tsx`، `pages/Invoices/SalesReturns.tsx`، `pages/Invoices/PurchaseReturns.tsx`، `pages/Sales.tsx`، `pages/Purchases.tsx`، `pages/Reports.tsx`، `pages/Settings/AuditLog.tsx`، `pages/TreasuryBanks/BankStatements.tsx`، `pages/TreasuryBanks/DailyJournal.tsx`، `pages/TreasuryBanks/Reconciliation.tsx`، `services/accounting/reports.ts`، `utils/printService.ts`. |
