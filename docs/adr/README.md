# سجل القرارات المعمارية (ADR)

كل قرار معماري مؤثر يُكتب في ملف مرقّم بصيغة ثابتة: **السياق ← القرار ← البدائل ← التبعات**. القرار لا يُحذف؛ إن تغيّر يُكتب ADR جديد يحل محله (`Superseded by`).

| # | القرار | الحالة |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | توثيق القرارات بصيغة ADR | مقبول |
| [0002](0002-web-first-then-hybrid.md) | الويب أولاً ثم Hybrid (ويب + Electron) | مقبول |
| [0003](0003-vertical-hub-databases.md) | 3 طبقات قواعد: دليل ← قاعدة مركزية لكل فئة ← قاعدة لكل عميل | مقبول |
| [0004](0004-sql-and-migration-runner.md) | SQL صريح + migration runner خاص بدل ORM | مقبول |
| [0005](0005-auth-sessions.md) | الجلسات: JWT في cookie httpOnly + session version | مقبول |
| [0006](0006-hosting-neon-then-vps.md) | الاستضافة: Neon مؤقتاً ثم VPS | مقبول |
| [0007](0007-shared-permission-engine.md) | محرك صلاحيات واحد للواجهة والسيرفر | مقبول |
| [0009](0009-mcp-server.md) | خادما MCP منفصلان لربط المتاجر والسوبر أدمن | مقبول |
| [0010](0010-platform-metrics.md) | جداول الملخصات اليومية لإجماليات المنصة | مقبول |

القرارات الأقدم (D-01..D-10) في [`../DECISIONS.md`](../DECISIONS.md).
