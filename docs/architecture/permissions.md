# نموذج الصلاحيات

الكود: `core/permissions/engine.ts` · القوالب: `core/roles/templates.ts` · السجل: `core/modules/registry.ts`.

## المفاهيم
| المفهوم | القيم | مثال |
|---|---|---|
| **Resource** | أي مورد مسجّل في سجل الموديولات | `items`, `customers`, `pos`, `journal_entries` |
| **Action** | `view` `create` `update` `delete` `export` `print` `approve` `void` `refund` `discount` `price_override` `manage` | الكاشير `pos:create` بدون `pos:void` |
| **Scope** | `own` < `branch` < `all` | الكاشير يرى فواتيره فقط (`sales_invoices:view@own`) |
| **Field access** | `hidden` · `read` · `write` | `items.costPrice → hidden` للكاشير |
| **Role** | مجموعة grants + field rules | قوالب النظام تُنسخ لكل عميل عند إنشائه ويمكن تعديلها |
| **Superuser** | المالك داخل متجره فقط | لا علاقة له بالـ Super Admin للمنصة |

## القواعد
1. **الرفض هو الافتراضي.** لا صلاحية بدون grant صريح.
2. **دمج الأدوار = الأوسع يفوز** (نطاق أو حقل).
3. **قاعدة الحقل لا توسّع أبداً** ما تسمح به العمليات: `write` على حقل لمستخدم عنده `view` فقط ⇒ `read`.
4. **الحقول المحمية** (`id`, `version`, `balance`, `stock`, `createdBy`…) لا تُكتب من أي طلب حتى للمالك.
5. **السجل خارج النطاق = غير موجود** (404 لا 403) حتى لا يُعرف وجوده.
6. **الموديول المعطّل للعميل** يرفض كل موارده (403 `MODULE_DISABLED`) قبل فحص الدور.

## من يقرر ماذا؟
```mermaid
flowchart LR
    SA["Super Admin<br/>(مالك المنصة)"] -->|"الخطة + فتح/قفل موديولات"| MODS["موديولات العميل"]
    OWNER["مالك المتجر"] -->|"أدوار وصلاحيات<br/>(داخل الموديولات المفتوحة)"| ROLES["أدوار المتجر"]
    MODS --> ACCESS{"وصول المستخدم"}
    ROLES --> ACCESS
```
