# نظرة عامة على المعمارية

```mermaid
flowchart LR
    subgraph Clients
        WEB["Web app<br/>(React 19 + Vite)"]
        DESK["Desktop<br/>(Electron — لاحقاً R9)"]
        SA["Super Admin console"]
    end
    subgraph API["API server (Node 22 · Express 5)"]
        MW["requestId · helmet · origin guard<br/>rate limit · JSON 256KB"]
        AUTH["auth: tenant / platform<br/>(JWT cookie, session version)"]
        PERM["core/permissions<br/>core/tenancy · core/forms"]
        CRUD["entities/crud<br/>(generic, audited)"]
        PLAT["platform/<br/>provisioning · tenants"]
        TOPO["db/topology<br/>(directory → hub → tenant pools)"]
    end
    PG[("Postgres<br/>Neon → VPS")]
    WEB & DESK -->|/api| MW
    SA -->|/api/platform| MW
    MW --> AUTH --> PERM --> CRUD --> TOPO
    AUTH --> PLAT --> TOPO
    TOPO --> PG
```

## الطبقات في الكود
| المجلد | الدور | يعتمد على |
|---|---|---|
| `core/` | منطق نقي مشترك (صلاحيات، موديولات، فئات وخطط، تعريف الكيانات والتحقق) | لا شيء |
| `server/db/` | drivers (pg / PGlite)، migrations، clusters، topology | `core` |
| `server/auth/` | كلمات المرور (scrypt)، التوكنات، الدخول، تحميل الـ principal | `db`, `core` |
| `server/platform/` | bootstrap، provisioning، عمليات السوبر أدمن | `db`, `auth`, `core` |
| `server/entities/` | CRUD عام مفروض الصلاحيات | `auth`, `core` |
| `server/http/` | تطبيق Express، middleware، أخطاء | الكل |
| `services/` | منطق مالي/مخزني مختبر (مجاميع، قيود، مخزون، ZATCA) — يُنقل للسيرفر تدريجياً (R4) | — |
| `pages/`, `components/`, `context/` | الواجهة الحالية | `core`, `services` |
| `database/`, `electron-main.js`, `security/*.js` | نسخة Electron/SQLite الحالية (تبقى إلى R9) | — |

## مسار طلب نموذجي: `PATCH /api/data/items/:id`
1. `requestId` + `helmet` + فحص `Origin` (للطلبات المعدِّلة).
2. `requireTenant`: التحقق من التوكن ← حالة العميل في الـ Hub (موقوف؟ تجربة منتهية؟) ← المستخدم في قاعدة العميل (نشط؟ `session_version`؟) ← تجميع أدواره إلى `PermissionSet`.
3. `updateRecord`: الموديول مفعّل للعميل؟ ← `can(update)` مع نطاق السجل ← `guardWrite` (حقول مسموح كتابتها، حقول محمية) ← `validateRecord` (نفس قواعد الواجهة) ← `UPDATE … WHERE version = $n` ← `audit_log`.
4. الرد يمر بـ `projectRecord` (إخفاء الحقول الممنوعة مثل سعر التكلفة).
