# توثيق المشروع — Smart ERP Platform

منصة ERP/POS متعددة المستأجرين تُباع لثلاث فئات (سوبرماركت · مطعم · كافيه). هذه الصفحة هي نقطة البداية لأي شخص يعمل على المشروع.

## أين نحن الآن؟
➡️ **[STATUS.md](STATUS.md)** — لوحة الحالة: ما تم، ما يجري، ما التالي، والمخاطر المفتوحة.

## الخريطة
| القسم | الملف | المحتوى |
|---|---|---|
| الخطة | [RESTRUCTURE_PLAN.md](RESTRUCTURE_PLAN.md) | الرؤية، المراحل R0–R11، المخاطر |
| | [MCP_PLAN.md](MCP_PLAN.md) | ربط المتجر بـ Claude / ChatGPT / Gemini عبر MCP (مقترحة) |
| المعمارية | [architecture/overview.md](architecture/overview.md) | المكوّنات وتدفق الطلب |
| | [architecture/database-topology.md](architecture/database-topology.md) | دليل ← قاعدة مركزية لكل فئة ← قاعدة لكل عميل |
| | [architecture/permissions.md](architecture/permissions.md) | نموذج الصلاحيات (مورد/عملية/نطاق/حقل) |
| القرارات | [adr/](adr/README.md) | سجل القرارات المعمارية (ADR) |
| الـ API | [api/README.md](api/README.md) | كل المسارات، الأخطاء، أمثلة |
| التشغيل | [runbooks/local-development.md](runbooks/local-development.md) | تشغيل محلي |
| | [runbooks/deployment.md](runbooks/deployment.md) | Neon مؤقتاً ثم VPS |
| | [runbooks/operations.md](runbooks/operations.md) | migrations، عميل جديد، إيقاف، نسخ احتياطي، فصل فئة |
| الجودة | [engineering/pipeline.md](engineering/pipeline.md) | الفروع، الـ commits، CI، الإصدار |
| | [engineering/security.md](engineering/security.md) | ضوابط الأمان ونموذج التهديد |
| السجل | [CHANGELOG.md](CHANGELOG.md) | ما تغيّر ولماذا |
| تاريخي | [ROADMAP.md](ROADMAP.md) · [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) · [DECISIONS.md](DECISIONS.md) · [ZATCA_STATUS.md](ZATCA_STATUS.md) | مراحل النسخة المكتبية السابقة |

## قواعد كتابة التوثيق
1. كل مرحلة تنتهي بتحديث `STATUS.md` و`CHANGELOG.md`.
2. أي قرار معماري = ADR جديد.
3. لا نكتب "يعمل" بدون ذكر الأمر الذي شغّلناه ونتيجته.
4. المخططات بـ Mermaid داخل الـ Markdown (تُعرض في GitHub مباشرة).
