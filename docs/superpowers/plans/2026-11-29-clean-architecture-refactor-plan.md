# Plan de Implementación — Refactorización `monolith-backend` v2 (Clean Architecture Modular + TDD)

> **Especificación aprobada:** [2026-11-29-clean-architecture-refactor-design.md](file:///c:/Users/Windows%2011/Documents/pro-n/E/monolith-backend/docs/superpowers/specs/2026-11-29-clean-architecture-refactor-design.md)  
> **Fecha:** 2026-11-29  
> **Disciplina:** TDD estricto (Red -> Verify Red -> Minimal Green -> Verify Green -> Refactor), límite `<= 300` LOC por archivo fuente manual en `src/`, 0 imports de Prisma/Fastify en `domain/` y `application/`, 100% compatibilidad HTTP con `gestor-multimedia` y `ruralidad`.

---

## Estrategia de Corte Limpio

Para evitar estados rotos intermedios al migrar 11 módulos:
1. Construimos las nuevas capas `src/core/`, `src/infrastructure/` y `src/modules/<m>/{domain,application,infrastructure,presentation}/` por cortes verticales bajo **TDD estricto** (escribiendo y viendo fallar cada test en `tests/v2/` antes de escribir el código de producción).
2. En la **Fase 9** conectamos `src/app.ts` y `src/main.ts` al nuevo Composition Root (`createContainer`), eliminamos todos los archivos legacy planos (`src/gateway/`, `src/config/`, `src/shared/`, `src/scripts/`, archivos planos en `src/modules/*`) y las 68 suites legacy, promovemos `tests/v2/*` a `tests/`, y validamos `npm test` + `npm run build` + `npm run openapi:export` + arranque real en `dev:memory`.

---

## Fases de Ejecución

### Fase 1: Preparación del Repositorio y Esquema Aditivo (`RefreshToken`)
- Agregar modelo aditivo `RefreshToken` (`@@map("refresh_tokens")`) en `prisma/schema.prisma` y ejecutar `npx prisma generate`.
- Actualizar `.gitignore` (`storage/pdfs/*`, `storage-local-dev/`, `.superpowers/`), crear `storage/pdfs/.gitkeep` y actualizar `.env.example`.

### Fase 2: Núcleo Transversal y Motor Único de Permisos (`src/core/`) — TDD
- `core/domain/errors/app-error.ts`: `AppError` y `ProblemDetails` RFC 7807.
- `core/domain/authorization/principal.ts` y `folder-access.policy.ts`: `Principal` (`USER | API_KEY`), aislamiento estricto por espacio de trabajo, herencia de 3 niveles (`shared` + dueño de árbol + membresía más cercana), `canRead`, `canWriteAssets`, `canCreateSubfolder`, `canManageFolderEntity`, `canShareFolder`, `canMoveFolder`, `buildVisibilityScope`.
- `core/domain/validation/`: `uuid.ts`, `formula-sanitizer.ts` (preserva números negativos), `ssrf-policy.ts`, `pagination.ts`, `shortcode.ts`.
- `core/config/env.ts` (puro, `DB_DRIVER=prisma|memory`, `TRUST_PROXY`, `COOKIE_SAME_SITE`, `CORS_ALLOW_SSLIP`, bloqueo total de `memory` y secretos por defecto en producción) y `logger.ts`.
- `core/ports/`: interfaces puras `FileStoragePort`, `AuditLoggerPort`, `EventBusPort`, `TransactionManagerPort`, `TokenServicePort`, `PasswordHasherPort`, `ClockPort`, `IdGeneratorPort`, `HealthCheckPort`.

### Fase 3: Infraestructura Compartida y Almacén Efímero en Memoria (`src/infrastructure/`) — TDD
- `infrastructure/database/`: `prisma-client.ts`, `prisma-tx.ts`, `in-memory-store.ts` (con FKs, unicidad, cascadas reales `ON DELETE CASCADE` / `SET NULL`), `in-memory-tx.ts` (lock + snapshot/rollback).
- `infrastructure/storage/local-file-storage.adapter.ts` (`FileStoragePort` en disco local usando `env.STORAGE_DIR`).
- `infrastructure/security/`: `scrypt-hasher.ts`, `jwt-token.service.ts`, `file-guard.ts` (0 backdoor `fake-png`, SVG completo, extensión real por magic bytes, PDF/CSV/XLSX/JSON), `ssrf-guard.ts` (DNS + bloqueo IP privada/loopback/metadata).
- `infrastructure/events/in-memory-event-bus.ts` (instanciado por contenedor, idempotente).
- `infrastructure/http/`: `auth.hooks.ts` (rechaza `refresh` como access token, sincroniza `role`/`username` desde BD, exige `tokenVersion`, actualiza `lastUsedAt` de `ApiClient`), `cors.ts`, `rate-limit.plugin.ts` (aplica `ApiClient.rateLimit` real), `error-handler.ts`, `health.routes.ts`, `openapi.plugin.ts`, `validation.ts` (validación Zod real -> RFC 7807 `invalidParams`, 0 `passValidator`).
- `infrastructure/bootstrap/system-bootstrap.ts` (`admin`, `ai_manager`, `shared`, API key dev **solo** cuando `NODE_ENV !== 'production'`).

### Fase 4: Módulos `users` y `api-keys` — TDD
- **`users`:** `UsersRepositoryPort` + `RefreshTokensRepositoryPort` (Prisma & InMemory), casos de uso (`login`, `refresh` con rotación de un solo uso + ventana de gracia 10s + revocación de familia por reuso, `logout` validado, `getProfile`, `changePassword`, `createUser`, `listUsers`, `updateUserStatus`, `resetUserPassword`, `deleteUser` con limpieza en cascada de disco), rutas `/api/v1/auth/*` y `/api/v1/users/*`.
- **`api-keys`:** `ApiKeysRepositoryPort` (Prisma & InMemory), casos de uso exclusivos de `ADMIN` humano (`API_KEY` bloqueada con `403`), rutas `/api/v1/api-keys*`.

### Fase 5: Módulo `folders` (Jerarquía 3 Niveles, Shares y Movimiento Seguro) — TDD
- `FoldersRepositoryPort` + `FolderSharesRepositoryPort` + `FolderAssetsPort` (Prisma & InMemory con traducción fiel de `VisibilityScope` y borrado en cascada recolectando rutas de **todo el subárbol**).
- Casos de uso: `listFolders`, `getFolderTree`, `getFolderById`, `createFolder` (hereda dueño raíz del árbol, bloquea Nivel 3 `CONTAINER`), `updateFolder` (bloquea reubicación entre dueños para `MANAGER`, cascada transaccional `userId` para `ADMIN`, prevención de ciclos dentro de `withTransaction`), `deleteFolder`, `shareFolder`, `listShares` (solo dueño/ADMIN), `updateSharePermission` (404 si no existe), `revokeShare` (emite `folder.share.revoked`), `moveResource` (valida `EDIT` en **origen y destino**).
- Rutas `/api/v1/folders*`, `/api/v1/folders/:id/shares*`, `/api/v1/{images,tables}/:id/folder`.

### Fase 6: Módulos `images`, `tables` y `pdfs` — TDD
- **`images`:** Sharp/miniaturas WebP, hot-swap transaccional/limpio, metadatos, bulk (`maxItems: 50`), `/i/:short_code` (`Cache-Control: private` en carpetas privadas, `immutable` en `?v=` públicas).
- **`tables`:** parsers Strategy (`CSV`, `XLSX`, `JSON` anti-prototype pollution), cleaner sin recomprimir en lecturas, filtro universal (incluye `_ts` reservado), sanitización anti-fórmulas que preserva números negativos, hot-swap, metadatos, bulk, `/t/:short_code` (`limit <= 5000`, `format=rows`, `select`, `download=true`).
- **`pdfs`:** validación de permisos antes de `unpdf`, doble artefacto `.pdf` + `.text.json.gz`, hot-swap conservando metadatos manuales, bulk, movimiento `/api/v1/pdfs/:id/folder`, `/p/:short_code` (`inline`, `download=true`, `format=text&page=`).

### Fase 7: Módulo `forms` y Reportes Analíticos Descompuestos — TDD
- `forms/domain/`: descomposición de `forms.reports.analytics.ts` (1,463 LOC) en calculadores puros `<= 300` LOC (`period.calculator.ts`, `sla-analyst.calculator.ts`, `field-breakdown.calculator.ts`, `narrative.builder.ts`, `overview.aggregator.ts`), `form-payload.validator.ts` (elimina `preserveExtraKeys`, valida `options` y profundidad JSON).
- `forms/infrastructure/`: `PrismaFormsRepository`, `InMemoryFormsRepository`, `FormTableSyncAdapter` (usa `env.STORAGE_DIR`, mutex por `formId`, mantiene `.csv` y `.data.json.gz` sincronizados), `FormEntriesExporter` (CSV + Excel multi-hoja sanitizado), `WebhookDispatcher` (con SSRF guard).
- `forms/application/`: `createForm`, `listForms`, `getForm` (UUID vs slug sin 500), `updateForm`, `deleteForm`, `submitPublicEntry`, `resolveEntry` (Write-Once atómico en `withTransaction`), `dispatchEntry` (exige `EDIT`), `listEntries` (`limit <= 200`), `getEntry`, `deleteEntry`, `exportEntries`, `getOverviewReport`, `getFormReport`.

### Fase 8: Módulos `chat`, `notifications`, `audit` y `stats` — TDD
- **`chat`:** motor tabular seguro (sin stack overflow en `min`/`max`, sin sesgo de `""`), motor PDF con fallback extractivo real, `AiChatProvider` (sin cachear fallos transitorios, anti-prompt breakout), caché por contenedor invalidada vía eventos, `env.AI_MANAGER_USERNAME`.
- **`notifications`:** `SseConnectionManager` (con `reply.hijack()`, `setTimeout(0)`, límite de conexiones, poda y `teardown()`), `NotificationsEventSubscriber` (idempotente por contenedor, limpia suscripciones al revocar share, re-verifica acceso antes de notificar), rutas `/api/v1/notifications*` y `/api/v1/forms/:id/subscri*`.
- **`audit`:** `AuditRepositoryPort` (Prisma & InMemory), alcance seguro de `MANAGER` sin fugas cross-tenant, `username` real + eventos de auth, exportación CSV/XLSX sanitizada.
- **`stats`:** agregación de `topFolders` en repositorio + escaneo de disco cacheado 30s tolerante a `ENOENT`.

### Fase 9: Composition Root, Corte de Legacy y Pruebas E2E HTTP
- `src/infrastructure/container/create-container.ts`, `src/app.ts` (`buildApp(container)`), `src/main.ts` (`DB_DRIVER=prisma|memory` + graceful shutdown completo).
- Eliminar archivos legacy (`src/gateway/`, `src/config/`, `src/shared/`, `src/scripts/`, archivos planos en `src/modules/*`, 68 suites legacy, `tests/e2e/e2e.helper.js*`, `RUTAS.md`, `storage/` huérfanos, dependencias muertas `prom-client`/`yauzl`).
- Promover toda la nueva suite TDD a `tests/` y añadir suites E2E completas (RBAC multi-manager, `shared`, `gestor-multimedia` + `ruralidad`, OpenAPI 3.1, `dev:memory`).
- Actualizar scripts en `package.json` (`test`, `test:db`, `dev:memory`, `db:cutover`, `openapi:export`).

### Fase 10: Cutover de Producción, Migraciones Prisma y Docker/Apache2
- Generar migración baseline + migración aditiva `refresh_tokens` en `prisma/migrations/`.
- Crear `scripts/deploy-cutover.ts` (auto-baseline anti-`P3005`, `migrate deploy`, saneamiento idempotente v1 -> v2) y testear su lógica en TDD.
- Corregir `Dockerfile` (`node:22-bookworm-slim`, `/app/storage/pdfs`) y `docker-compose.yml` (variables completas, `deploy-cutover`).
- Escribir `docs/deployment-proxy.md` con guía lista para producción en Apache2 y Dokploy.

### Fase 11: Nuevas Reglas (`AGENTS.md`), Documentación Unificada y OpenAPI
- Exportar `openapi.json` desde Fastify (`npm run openapi:export`).
- Reescribir `ENDPOINTS.md` (88 rutas completas, puerto 8080, sin `RUTAS.md`), `docs/security-architecture.md`, `docs/frontend-integration.md`, `docs/guia-libreria-digital-flujo-compuesto.md`, y mover HTML prototipos a `examples/`.
- Reescribir `AGENTS.md` y `.agents/rules/` con reglas v2 claras y exigibles.

### Fase 12: Auditoría Final de Restricciones y Verificación Total
- Verificar `npm test` (100% verde, 0 errores Prisma en stderr, 0 archivos creados en `./storage/`).
- Verificar `npm run build` (`tsc` código 0).
- Verificar arranque real de `DB_DRIVER=memory` + smoke tests HTTP (`/health`, login, carpetas, aislamiento multi-manager, `shared`, formularios, `/t/:code?format=rows`).
- Auditar con scripts: 0 archivos manuales en `src/` > 300 LOC, 0 imports de `@prisma/client` en `domain/` o `application/`, 0 `passValidator`, 0 `fake-png`, 0 secretos default en producción.
