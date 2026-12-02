# Diseño Técnico — Permiso Granular `RESOLVE` y Perfil Write-Once de Usuario (Plataforma Multi-Proyecto)

**Fecha:** 2026-12-02  
**Alcance:** `monolith-backend` v2 + `gestor-multimedia` v3 + `ruralidad/web-analista`  
**Enfoque elegido:** **Enfoque 1** (permiso nativo `RESOLVE` en carpetas + columna `profile Json?` en `users` con política Write-Once para colaboradores).

---

## 1. Intención y Porqué

1. **Separar "dictaminar formularios" de "editar archivos/tablas":** hoy un `MANAGER` debe dar `EDIT` sobre una carpeta para que un `COLLABORATOR` pueda responder solicitudes (`PATCH /forms/entries/:id/resolve`), lo que le permite subir, reemplazar o borrar tablas/archivos en `/boveda`. Con el permiso **`RESOLVE`** el colaborador solo puede leer la carpeta, suscribirse a alertas SSE y dictaminar entradas pendientes (Write-Once) con su propia identidad (`resolvedBy` intacto en reportes y auditoría).
2. **Eliminar el riesgo sobre tablas de configuración (`analistas-oficio.json`) y hacerlo reutilizable en cualquier proyecto:** al tener `profile Json?` en `users`, cualquier aplicación futura construida sobre `monolith-backend` (Ruralidad, encuestas, trámites, inspecciones) puede registrar datos del colaborador una única vez (`Write-Once`) sin darle permiso `EDIT` sobre tablas.

---

## 2. Enfoques Evaluados

| Enfoque | Descripción | Trade-offs | Decisión |
| :--- | :--- | :--- | :--- |
| **1 — Permiso nativo `RESOLVE` + `User.profile` Write-Once** | Extiende `FolderPermission` (`READ \| RESOLVE \| EDIT`) y añade `profile Json?` en `User` con endpoints `PATCH /auth/profile` (Write-Once para `COLLABORATOR`) y `PATCH /users/:id/profile` (`ADMIN`/`MANAGER`). | Requiere 1 migración Prisma no destructiva (`ALTER TYPE` + `ADD COLUMN`); 100 % genérico, seguro y reutilizable en cualquier proyecto. | **Elegido** |
| **2 — Regla por formulario sobre `READ` sin migración** | Permite dictaminar con `READ` mediante flag en el formulario. | No distingue lector puro (`READ`) de dictaminador (`RESOLVE`) y deja abierta la escritura de `analistas-oficio.json`. | Descartado |

---

## 3. Diseño Detallado

### 3.1 `monolith-backend` v2

#### A. Base de datos (Migración Prisma no destructiva)
- En `prisma/schema.prisma`:
  - `enum FolderPermission { READ, RESOLVE, EDIT }`
  - En `model User`: `profile Json? @map("profile") @db.JsonB`
- Migración SQL idempotente en `prisma/migrations/`:
  ```sql
  ALTER TYPE "FolderPermission" ADD VALUE IF NOT EXISTS 'RESOLVE';
  ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "profile" JSONB;
  ```
  *(100 % compatible hacia atrás; ningún registro existente se altera ni pierde.)*

#### B. Política de Autorización (`FolderAccessPolicy`)
En `src/core/domain/authorization/folder-access.policy.ts` y `principal.ts`:
- `FolderPermission = 'READ' | 'RESOLVE' | 'EDIT'`
- `EffectivePermission = 'READ' | 'RESOLVE' | 'EDIT' | 'ADMIN'`
- Matriz de capacidades:
  - `canRead(principal, folder)` → `READ | RESOLVE | EDIT | ADMIN`
  - `canResolveFormEntries(principal, folder)` → **`RESOLVE | EDIT | ADMIN`** *(NUEVO — usado en `PATCH /forms/entries/:id/resolve`)*
  - `canWriteAssets(principal, folder)` → **`EDIT | ADMIN`** *(SIN CAMBIOS — `RESOLVE` NO puede subir, editar, hacer Hot-Swap ni borrar imágenes, tablas, PDFs ni crear subcarpetas)*
  - `canDeleteFormOrEntry(principal, folder)` → solo `ADMIN` o `MANAGER` dueño del árbol *(SIN CAMBIOS)*
- En `forms-entries.use-cases.ts`:
  - `resolveEntry` valida `FolderAccessPolicy.canResolveFormEntries(principal, folder)`.
  - `listEntries` y `getEntry` incluyen `resolvedBy: { id, username, profile }` para que cualquier frontend pueda leer el perfil del analista que dictaminó cada solicitud sin consultas extra.

#### C. Perfil Write-Once de Usuario (`users` module)
- **Esquema genérico de `profile`:** objeto JSON plano sanitizado (sin llaves prohibidas `__proto__`/`constructor`/`prototype`, profundidad máxima 2, tamaño máximo 4 KB). En Ruralidad guarda `{ fullName, initials, entityCode, registeredAt }`.
- **`GET /auth/me`:** incluye `user.profile` (`Record<string, unknown> | null`).
- **`PATCH /auth/profile`** (autenticado con JWT):
  - Si el usuario es `COLLABORATOR` y `user.profile` **ya existe (no es null)** → devuelve `409 Conflict` (`PROFILE_ALREADY_SET`, política **Write-Once**).
  - Si `user.profile` es `null` (primer ingreso) → guarda `profile` y registra evento `USER_PROFILE_SET` en auditoría.
  - Si el usuario es `ADMIN` o `MANAGER` → puede actualizar su propio `profile` libremente.
- **`PATCH /users/:id/profile`** (`ADMIN` o `MANAGER` sobre sus colaboradores creados):
  - Permite corregir el `profile` de un colaborador si cometió un error en su primer ingreso. Registra `USER_PROFILE_UPDATE` en auditoría.
- **`GET /users`:** incluye `profile` en cada usuario devuelto (para que `ADMIN`/`MANAGER` puedan ver y editar perfiles de colaboradores).

### 3.2 `gestor-multimedia` v3
- **`src/core/policies/folderAccessPolicy.ts` y `formAccessPolicy.ts`:**
  - Soportar `'RESOLVE'` en `FolderPermission` / `myPermission`.
  - `canResolveFormEntries(folder, role, userId, allFolders)` devuelve `true` para `ADMIN`, `MANAGER` dueño, o membresía `RESOLVE` / `EDIT`.
  - `canWriteFolder` sigue exigiendo `EDIT` (los usuarios `RESOLVE` ven la carpeta y los formularios en modo lectura de archivos, pero sí ven el botón **Dictaminar** en la bandeja de formularios!).
- **`ShareFolderDialog.tsx`:**
  - Selector de permiso por colaborador actualizado con 3 opciones claras:
    - `READ` — **Lectura**
    - `RESOLVE` — **Dictaminar formularios**
    - `EDIT` — **Editor**
- **`FormInboxPage.tsx`:**
  - `canResolve` usa `canResolveFormEntries` (en lugar de `useFolderWriteAccess`), permitiendo a un colaborador con `RESOLVE` dictaminar desde `/boveda` también.

### 3.3 `ruralidad/web-analista`
- **Onboarding (`AnalystOnboardingModal.tsx` + `AppShell.tsx`):**
  - Lee `user.profile` directamente desde `GET /auth/me` (ya en `AuthContext`).
  - Si `user.role === 'COLLABORATOR'` y `!user.profile?.initials || !user.profile?.entityCode`, abre el modal bloqueante y guarda vía **`PATCH /auth/profile`** (Write-Once en backend, sin tocar `analistas-oficio.json` ni requerir permiso `EDIT`!).
  - Tras guardar, actualiza `user` en `AuthContext` y `sessionStore`.
- **Administración de perfiles (`AnalistasAdminTab.tsx` dentro de `GerenciasConfigModal.tsx`):**
  - Lista los colaboradores desde `GET /users` (`ADMIN`/`MANAGER`) y guarda correcciones vía **`PATCH /users/:id/profile`**.
- **Visor PDF (`OficioPdfModal.tsx` y `EntryDetailPage.tsx`):**
  - Lee el perfil directamente desde `entry.resolvedBy?.profile` (o `user.profile` si es el colaborador actual), con respaldo automático a `extractStateCodeFromOficio` + `gerencias-oficio.json` (y Sede Central `01`).
  - Se elimina la dependencia de escritura en `analistas-oficio.json` (eliminando `analistasService.ts`).

---

## 4. Criterios de Verificación
1. **`monolith-backend`:** `npm run build`, `npm test` (incluyendo nuevos tests E2E para permiso `RESOLVE`: puede dictaminar, NO puede subir/editar/borrar tablas/imágenes/PDFs, `PATCH /auth/profile` Write-Once devuelve 409 en segundo intento para `COLLABORATOR`, `PATCH /users/:id/profile` permite corrección por `MANAGER`/`ADMIN`), y `npm run openapi:export`.
2. **`gestor-multimedia`:** `npm run lint` (0/0), `npm test` (incluyendo política `RESOLVE` y `ShareFolderDialog`), `npm run test:contract`, `npm run build`.
3. **`ruralidad`:** `npm test` (onboarding contra `PATCH /auth/profile`, PDF leyendo `resolvedBy.profile`), `npm run test:contract` (flujo real con colaborador con permiso `RESOLVE` únicamente!), `npm run build`.
