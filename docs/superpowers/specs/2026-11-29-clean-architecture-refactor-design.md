# Diseño Arquitectónico — Refactorización Completa `monolith-backend` v2 (Clean Architecture Modular)

> **Fecha:** 2026-11-29  
> **Estado:** Listo para aprobación final del usuario (revisado por builder independiente)  
> **Repositorio objetivo:** `monolith-backend` (Fastify 5 + TypeScript ESM `NodeNext` + Prisma 6 + PostgreSQL + Node 22)  
> **Diagnóstico base:** [backend-audit-report.md](file:///C:/Users/Windows%2011/.gemini/antigravity/brain/9da0b357-5f0d-47d4-ae21-4bf137da264c/backend-audit-report.md)

---

## 1. Intención y Por Qué

`monolith-backend` creció orgánicamente a lo largo de 28 fases hasta alcanzar 105 archivos fuente (`~17,268 LOC`) y 88 rutas HTTP. Aunque sus 518 pruebas heredadas pasan, una auditoría profunda reveló problemas estructurales que ya se manifiestan en producción:

1. **Errores reales de permisos y aislamiento roto:** usuarios (`MANAGER`) pueden ver subcarpetas y archivos dentro de espacios privados ajenos porque `isPrivate` no se hereda y la lógica de autorización está fragmentada en 5 capas contradictorias más comprobaciones *inline* en 8 servicios. Además, `shared` (`isSystem: true`) falla con `403` para `COLLABORATOR` en sus subcarpetas, mover un archivo individual no valida permisos en el origen (IDOR), `MANAGER` recibe `403` falsos al mover archivos a carpetas privadas compartidas o al gestionar subcarpetas en su propio árbol, y recursos con `folderId: null` evaden autorización.
2. **Vulnerabilidades críticas enmascaradas por tests acoplados:** la regla rígida de *Frozen Test Contracts* del antiguo `AGENTS.md` incentivó parches peligrosos en producción (puerta trasera `fake-png` en `file-guard.ts`, `passValidator` anulando la validación en 103 rutas, `X-API-Key` elevada a `ADMIN` global, API key de dev reactivada en cada arranque productivo, refresh tokens aceptados como access tokens y SSRF en `externalTargetUrl`).
3. **Acoplamiento fuerte e imposibilidad de probar localmente sin PostgreSQL:** el 50.5% de los archivos importa `@prisma/client`, 13 archivos fuera de repositorios usan el singleton global `prisma`, `npm test` carga el `.env` real (golpeando PostgreSQL en `auditLog` y acumulando 309 archivos huérfanos en `./storage/`), y `forms.reports.analytics.ts` creció hasta 1,463 líneas.

El objetivo de **v2** es **refactorizar por completo el backend** a una **Clean Architecture Modular (Hexagonal por Bounded Context)** construida bajo **TDD estricto**, con **una sola fuente de verdad de permisos** (aislamiento estricto por espacio de trabajo), **ejecución local efímera sin base de datos (`DB_DRIVER=memory`)**, documentación unificada y un nuevo `AGENTS.md` + reglas modernas que eviten repetir esta deriva.

---

## 2. Objetivos, No-Objetivos y Anti-Objetivos

### Objetivos (Goals)
1. **Aislamiento estricto por espacio de trabajo y motor único de permisos:** eliminar las 5 copias divergentes de autorización reemplazándolas por una política pura (`FolderAccessPolicy` + `Principal`) compartida por todos los módulos y adaptadores.
2. **Compatibilidad HTTP 100% con los 3 consumidores activos:** preservar rutas, códigos de estado, sobres JSON, errores RFC 7807 (`ProblemDetails`), SSE (`event: notification`), OpenAPI 3.1 y Capability URLs (`/i/`, `/t/`, `/p/`) que consumen `gestor-multimedia`, `ruralidad/plugin/ruralidad-solicitud` y `ruralidad/web-analista` (+ `ruralidad/scripts`).
3. **Clean Architecture Modular con 7 patrones pragmáticos:** Ports & Adapters + Repository, Policy/Specification, Composition Root + DI manual por constructor, Use Cases (Command/Query ligero), Strategy, Domain Events por contenedor y Unit of Work (`withTransaction`).
4. **Modo local efímero sin base de datos (`DB_DRIVER=memory`):** permitir arrancar el servidor completo en local (`npm run dev:memory`) con `InMemory*Repository` fieles (claves foráneas, unicidad, cascadas y transacciones atómicas en RAM), reiniciando limpio en cada arranque y **estrictamente prohibido en `NODE_ENV=production`**.
5. **Cierre integral de vulnerabilidades y bugs de concurrencia:** eliminar todos los hallazgos críticos y altos de seguridad (con S-07 —Capability URLs públicas— documentado formalmente como decisión aceptada por diseño con `Cache-Control: private` en recursos de carpetas privadas), concurrencia (Write-Once atómico, mutex en tabla abierta, prevención de ciclos en carpetas), rotación real de refresh tokens (`refresh_tokens`) e integridad disco/BD.
6. **Transición segura sobre producción viva (Dokploy / Apache2):** incluir script idempotente de corte/migración (`scripts/deploy-cutover.ts`) que evite `P3005`, aplique la migración aditiva de `refresh_tokens` y sanee los datos heredados de v1; preparar el servidor para operar correctamente detrás de **Apache2** o Dokploy (`TRUST_PROXY`, `COOKIE_SAME_SITE`, SSE sin buffering).
7. **Nueva suite de pruebas bajo TDD estricto:** cero monkey-patching de Prisma, cero acceso a `.env` ni a `./storage/`, tests rápidos por capa (Dominio/Políticas -> Contratos de Repositorios -> Casos de Uso -> Integración HTTP con `app.inject()`) más soporte opcional contra PostgreSQL real (`npm run test:db`).
8. **Reglas, documentación e infraestructura limpias:** límite `<= 300` LOC por archivo fuente manual, migraciones reales en `prisma/migrations/`, `Dockerfile` y `docker-compose.yml` funcionales, guía de despliegue con proxy inverso (Apache2 / Dokploy), un único catálogo `ENDPOINTS.md` sincronizado con `openapi.json`, y nuevo `AGENTS.md` + `.agents/rules/`.

### No-Objetivos (Non-Goals)
- **No modificar el frontend `gestor-multimedia` ni el ecosistema `ruralidad`:** el refactor es exclusivamente en `monolith-backend` preservando sus contratos.
- **No cambiar de stack ni de ORM:** se mantienen Fastify 5, TypeScript ESM (`NodeNext`), Prisma 6, PostgreSQL, Zod, Sharp, ExcelJS, fast-csv y unpdf.
- **No implementar adaptador S3/R2 ni colas `worker_threads` todavía:** se dejan listos los puertos (`FileStoragePort`), pero el adaptador productivo inicial sigue siendo disco local (YAGNI).
- **No agregar persistencia JSON en disco al modo `memory`:** el usuario confirmó explícitamente modo local **efímero en RAM**.
- **No introducir frameworks pesados de DI ni Event Sourcing:** cero `Inversify`, cero decoradores `reflect-metadata`, cero mappers ceremoniales sin valor.

### Anti-Objetivos (Qué cuenta como fracaso aunque compile y pase tests)
- Que un `MANAGER` vea carpetas, archivos, formularios, reportes o respuestas de chat de otro `MANAGER` sin compartición explícita.
- Que exista cualquier puerta trasera de tests en `src/` (como `fake-png`) o `passValidator` anulando la validación HTTP.
- Que `npm test` intente conectarse a una base de datos externa o escriba archivos en `./storage/`.
- Que cualquier archivo fuente manual en `src/` supere las **300 líneas** o importe `@prisma/client` dentro de `domain/` o `application/`.
- Que `DB_DRIVER=memory` o la API key de desarrollo pueda arrancar en `NODE_ENV=production`.

---

## 3. Restricciones del Entorno y Contratos Externos

### 3.1 Consumidores Activos (Contrato HTTP Vinculante)
1. **`gestor-multimedia` (SPA React + Vite):**
   - Consume ~86 endpoints OpenAPI 3.1 (`openapi.json` -> `api.generated.ts`).
   - Envía `Authorization: Bearer <token>` + `credentials: 'include'`, refresca vía `POST /api/v1/auth/refresh` (cookie `refreshToken` o header `x-refresh-token`).
   - Parsea estrictamente errores RFC 7807: `{ type, title, status, detail, code, instance, invalidParams }`.
   - Consume SSE `GET /api/v1/notifications/stream` vía `fetch` + `ReadableStream` con `Authorization: Bearer` esperando `event: notification`.
   - Depende de `myPermission` (`ADMIN | EDIT | READ`), `isSystem`, `isPrivate`, `parentId`, `itemCount`, árbol `/api/v1/folders/tree`, reportes `/api/v1/forms/reports/overview` y `/api/v1/forms/:id/report`, y `usedAi` en `/chat/ask`.
2. **`ruralidad/plugin/ruralidad-solicitud` (Plugin WordPress público):**
   - `POST /api/v1/public/forms/:slug/entries` (público, payloads maestro-detalle con `periodos[]`, respuesta `{ id, status, createdAt }`, errores RFC 7807 incluido `429`).
   - `GET /t/:shortCode?father=<id|null>&format=rows&limit=250` (público, devuelve **array JSON plano** de filas).
3. **`ruralidad/web-analista` y `ruralidad/scripts/`:**
   - Auth JWT + `GET /api/v1/forms/:slug` (búsqueda por **slug** o UUID), `/entries`, `/entries/:id` (`mergedPayload`), `/entries/:id/resolve` (`409` en Write-Once), `/export?format=xlsx`, `/subscribe`, `/subscription`, SSE.
   - Consulta la Tabla Abierta vinculada vía `GET /t/:shortCode?format=rows&search=...&status=...&select=...&limit=5000` y `?_ts=<timestamp>` **sin cabecera Bearer** (`skipAuth: true`), además de `GET /i/:shortCode` para assets de PDF.
   - `setup-form.mjs` y `setup-oficio-config.mjs` autentican con `X-API-Key` o login `ADMIN` contra `/api/v1/forms` y `/api/v1/tables`.

### 3.2 Restricciones Técnicas
- **ESM Nativo (`NodeNext`):** toda importación relativa en TypeScript lleva extensión `.js`.
- **Node 22 + `node:test` nativo (`tsx --test`):** sin migrar de test runner salvo necesidad; ejecución aislada sin `--env-file=.env`.
- **PostgreSQL / Prisma 6 (Decisión del usuario — Opción 1 + Opción A):**
  - Preservar intactas todas las tablas y columnas existentes de `prisma/schema.prisma` y agregar únicamente una tabla aditiva **`RefreshToken` (`refresh_tokens`)** para rotación real de un solo uso y sesiones multi-pestaña/multi-app.
  - Generar migración baseline inicial + migración aditiva de `refresh_tokens` en `prisma/migrations/`, acompañadas de un script idempotente de corte (`scripts/deploy-cutover.ts`) que detecte una BD existente sin `_prisma_migrations`, ejecute `prisma migrate resolve --applied <baseline>` (evitando `P3005`), corra `prisma migrate deploy` y ejecute el saneamiento idempotente de datos heredados.
- **Despliegue detrás de Proxy Inverso (Dokploy / Apache2):** configurar `TRUST_PROXY` en Fastify (`src/app.ts`) para obtener la IP real del cliente en rate-limiting y auditoría, `COOKIE_SAME_SITE` configurable según topología de dominios y guía operativa de Apache2 (`ProxyPreserveHost`, `flushpackets=on` en SSE, `LimitRequestBody 104857600`).

---

## 4. Enfoques Evaluados y Decisión

| Enfoque | Descripción | Trade-offs | Decisión |
|---|---|---|---|
| **Opción A — Clean Architecture Modular (Hexagonal por Bounded Context)** | `src/core/` transversal + `src/modules/<modulo>/{domain,application,infrastructure,presentation}/` + `src/infrastructure/` (Composition Root y adaptadores compartidos Prisma/InMemory/LocalStorage). | Mayor reestructuración inicial en los 11 módulos y nueva suite TDD, pero logra aislamiento real de dominio, motor único de permisos, modo local `DB_DRIVER=memory` nativo y almacenamiento intercambiable sin bloat enterprise. | **Elegida por el usuario** |
| **Opción B — Clean Architecture por Capas Globales (Onion Horizontal)** | Cuatro árboles raíz (`domain/`, `application/`, `infrastructure/`, `interfaces/`) agrupando los 11 módulos por capa técnica. | Misma testabilidad, pero navegar o modificar un solo dominio obliga a saltar entre 4 árboles distantes y diluye los límites de cada módulo. | Descartada |
| **Opción C — Monolito Modular Reforzado** | Mantener `*.routes|service|repository.ts` con un `AuthorizationService` compartido y DI ligera, sin puertos completos. | Menor diff inicial, pero mantiene el dominio acoplado a Prisma y al disco local, dificultando el modo sin BD y facilitando recaídas en futuras fases. | Descartada |

---

## 5. Arquitectura y Comportamiento Decidido

### 5.1 Patrones de Diseño (Confirmados)
1. **Ports & Adapters (Hexagonal) + Repository Pattern:** puertos puros en `core/ports/` y `modules/<modulo>/application/ports/`; implementaciones intercambiables `Prisma*` e `InMemory*`.
2. **Policy / Specification Pattern:** `FolderAccessPolicy` en `core/domain/authorization/` como única fuente de verdad de permisos y especificaciones de visibilidad.
3. **Composition Root + DI por Constructor (Factory):** `createContainer(config)` instancia todos los adaptadores y casos de uso; `buildApp(container)` monta Fastify sin singletons globales mutables.
4. **Use Case / Interactor Pattern (Command / Query ligero):** casos de uso cohesivos (`<= 150` LOC c/u) separando lecturas de mutaciones.
5. **Strategy Pattern:** parsers tabulares (`CSV`, `XLSX`, `JSON`), validadores de medios (`Image`, `Table`, `PDF`), exportadores (`CSV`, `XLSX`) y proveedor AI Chat (primario -> fallback -> determinista).
6. **Domain Events / Observer (por contenedor):** `EventBusPort` instanciado por contenedor para desacoplar invalidación de caché de Chat, notificaciones SSE y limpieza de suscripciones al revocar accesos.
7. **Unit of Work / Transaction Port (`withTransaction`):** atomicidad en Write-Once, movimiento de carpetas, borrado en cascada y rotación de `tokenVersion` (`prisma.$transaction` en Prisma; lock + snapshot/rollback en InMemory).

### 5.2 Estructura de Directorios (`monolith-backend`)

```plaintext
monolith-backend/
├── prisma/
│   ├── schema.prisma
│   ├── seed.ts
│   └── migrations/                   # Migración baseline inicial (para prisma migrate deploy)
├── scripts/                          # Utilidades operativas fuera de src/ (no entran en dist/)
│   ├── init-app-user.sh
│   ├── deploy-cutover.ts             # Auto-baseline Prisma (anti-P3005) + migrate deploy + saneamiento v1->v2
│   ├── export-openapi.ts
│   ├── migrate-legacy-roles.ts
│   └── smoke-test.ts
├── src/
│   ├── core/                         # 0 imports de Prisma ni Fastify
│   │   ├── config/                   # env.ts (validateEnv puro, sin process.exit en import), logger.ts
│   │   ├── domain/
│   │   │   ├── errors/               # AppError, ProblemDetails, códigos estándar
│   │   │   ├── authorization/        # Principal, FolderAccessPolicy, VisibilityScope, ResourceAction
│   │   │   └── validation/           # UUID, sanitización anti-fórmulas segura (preserva negativos), SSRF guard
│   │   └── ports/                    # FileStoragePort, AuditLoggerPort, EventBusPort, TransactionManagerPort,
│   │                                 # TokenServicePort, PasswordHasherPort, ClockPort, IdGeneratorPort, HealthCheckPort
│   ├── modules/                      # 11 módulos cohesivos (mismo molde interno)
│   │   ├── users/                    # Auth (login/refresh/logout/me/password) + CRUD jerárquico de usuarios
│   │   ├── api-keys/                 # Gestión de API Keys (exclusivo ADMIN humano)
│   │   ├── folders/                  # Carpetas 3 niveles, árbol, shares y movimiento de recursos
│   │   ├── images/                   # Ingesta, Sharp/miniaturas, hot-swap, metadatos, bulk, /i/:code
│   │   ├── tables/                   # CSV/XLSX/JSON, artefacto limpio, filtros dinámicos, bulk, /t/:code
│   │   ├── pdfs/                     # PDF + artefacto texto, hot-swap, metadatos, bulk, /p/:code
│   │   ├── forms/                    # Formularios maestro-detalle, tabla abierta, Write-Once, reportes analíticos
│   │   ├── chat/                     # RAG Tablas + PDFs, sugerencias, widget público (ai_manager), caché por evento
│   │   ├── notifications/            # Bandeja in-app, suscripciones, SSE y listener de eventos
│   │   ├── audit/                    # Registro de auditoría, consultas acotadas y exportación CSV/XLSX
│   │   └── stats/                    # Métricas de cuota, topFolders agregado y escaneo de disco cacheado
│   │   # Cada módulo sigue estrictamente:
│   │   #   ├── domain/               # Entidades, tipos y calculadores puros (0 Prisma/Fastify)
│   │   #   ├── application/          # ports/ + use-cases/ (<= 150 LOC c/u)
│   │   #   ├── infrastructure/       # prisma-*.repository.ts, in-memory-*.repository.ts, parsers/processors
│   │   #   └── presentation/         # *.routes.ts (delgado) + *.schemas.ts (validación real + OpenAPI)
│   ├── infrastructure/               # Adaptadores compartidos + Composition Root
│   │   ├── container/                # create-container.ts (arma driver prisma | memory)
│   │   ├── database/                 # prisma-client.ts, prisma-tx.ts, in-memory-store.ts, in-memory-tx.ts
│   │   ├── storage/                  # local-file-storage.adapter.ts (implementa FileStoragePort)
│   │   ├── security/                 # scrypt-hasher.ts, jwt-token.service.ts, file-guard.ts, ssrf-guard.ts
│   │   ├── events/                   # in-memory-event-bus.ts, chat-cache-invalidation.subscriber.ts
│   │   ├── bootstrap/                # system-bootstrap.ts (seed idempotente por puertos)
│   │   └── http/                     # auth.hooks.ts, cors.ts, rate-limit.plugin.ts, error-handler.ts,
│   │                                 # health.routes.ts, openapi.plugin.ts, register-routes.ts
│   ├── app.ts                        # buildApp(container) -> FastifyInstance (con onClose teardown)
│   └── main.ts                       # Carga env, conecta DB si prisma, ejecuta bootstrap, escucha + shutdown
├── tests/
│   ├── helpers/                      # test-env.ts (temp dir + container memory), multipart builders, fixtures reales
│   ├── core/                         # Tests unitarios de FolderAccessPolicy, env, file-guard, ssrf-guard, errors
│   ├── contracts/                    # Contratos compartidos de repositorios (InMemory y opcional Postgres)
│   ├── modules/<modulo>/             # Tests de dominio, casos de uso y rutas HTTP (app.inject) por módulo
│   └── e2e/                          # Flujos completos RBAC, aislamiento multi-manager, ruralidad y gestor-multimedia
├── docs/
│   ├── frontend-integration.md       # Actualizado a v2 y puerto 8080
│   ├── deployment-proxy.md           # Guía de despliegue en Dokploy y Apache2 (SSE, uploads, headers, cookies)
│   ├── security-architecture.md      # Reemplaza security-audit.md y chat-security-architecture.md obsoletos
│   └── superpowers/specs/            # Especificaciones de diseño
├── ENDPOINTS.md                      # Único catálogo maestro (se elimina el duplicado RUTAS.md)
├── openapi.json                      # Generado automáticamente desde Fastify Swagger
├── AGENTS.md                         # Nuevas reglas v2 (al finalizar la refactorización)
└── .agents/rules/                    # Reglas v2 actualizadas y sin contradicciones
```

### 5.3 Modelo de Permisos y Aislamiento Estricto (`FolderAccessPolicy`)

#### Identidades (`Principal`)
```ts
export type Principal =
  | { kind: 'USER'; id: string; username: string; role: 'ADMIN' | 'MANAGER' | 'COLLABORATOR' }
  | { kind: 'API_KEY'; clientId: string; name: string; rateLimit: number };
```
- **JWT (`authenticateJwt`):** rechaza cualquier token con `type === 'refresh'`, exige `tokenVersion` presente y coincidente con BD, verifica `user.isActive === true` y **sobrescribe siempre `role` y `username` desde BD** (nunca confía en claims obsoletos).
- **API Key (`authenticateApiKey`):** valida HMAC-SHA256 contra `ApiKeysRepositoryPort`, verifica `isActive === true`, actualiza `lastUsedAt` de forma asíncrona no bloqueante y adjunta `ApiKeyPrincipal`. *(Decisión propuesta: el hook de rate-limit se ejecuta en `preHandler` tras autenticación o resuelve `apiClient` por `keyHash` cacheado en LRU breve para que `ApiClient.rateLimit` se aplique realmente).*

#### Reglas de Visibilidad y Permisos de Carpetas (Jerarquía Máxima de 3 Niveles)
Para cualquier carpeta con cadena de ancestros `[self, parent, grandparent]`:

| Regla | `ADMIN` | `MANAGER` | `COLLABORATOR` | `API_KEY` |
|---|---|---|---|---|
| **Visibilidad (`listFolders`, `tree`, listados de activos, `forms`, `chat`)** | Todas las carpetas y recursos (incluidos `folderId: null`). | 1) **Su propio árbol** (`self`, `parent` o `grandparent` con `userId === manager.id`).<br>2) **Compartidas explícitamente** (`FolderMember` en `self`, `parent` o `grandparent`).<br>3) **Bóveda `shared`** (`isSystem: true` en `self`, `parent` o `grandparent`).<br>**NUNCA ve carpetas ajenas por `isPrivate: false`.** | 1) **Compartidas explícitamente** (`FolderMember` en `self`, `parent` o `grandparent`).<br>2) **Bóveda `shared`** (`isSystem: true` en `self`, `parent` o `grandparent`). | Operación de integración sobre carpetas/activos/formularios/chat/stats (sin acceso a `/users`, `/api-keys`, `/audit-logs` ni `/notifications`). |
| **Permiso efectivo (`myPermission`)** | `'ADMIN'` siempre. | 1) Si algún ancestro o `self` tiene `isSystem: true` -> `'READ'`.<br>2) Si es dueño de `self`, `parent` o `grandparent` -> `'EDIT'` (+ dueño de árbol).<br>3) Membresía más cercana (`self` > `parent` > `grandparent`) -> `'EDIT'` o `'READ'`.<br>4) Si no -> `null` (`403`). | 1) Si algún ancestro o `self` tiene `isSystem: true` -> `'READ'`.<br>2) Membresía más cercana (`self` > `parent` > `grandparent`) -> `'EDIT'` o `'READ'`.<br>3) Si no -> `null` (`403`). | `'ADMIN'` en rutas operativas permitidas. |
| **Operar activos** (subir, renombrar, hot-swap, metadatos, borrar, mover, bulk, crear/editar form, resolver entrada) | Permitido (salvo en `CONTAINER`). | Permitido si permiso efectivo es `'EDIT'` y la carpeta no es `CONTAINER` ni `isSystem`. | Permitido si permiso efectivo es `'EDIT'` y la carpeta no es `CONTAINER` ni `isSystem`. Subida sin `folderId` -> `403`. | Permitido en rutas operativas; sin `folderId` usa el `ADMIN` del sistema como dueño de `General` (cero FK 500). |
| **Crear subcarpeta** | Raíz o bajo cualquier padre `< nivel 3` (incluye `shared`). Nivel 3 nunca puede ser `CONTAINER`. | Raíz propia o bajo cualquier carpeta con `'EDIT'` `< nivel 3` (no `isSystem`). Si crea bajo árbol de otro Manager, el dueño asignado (`userId`) es el **dueño raíz del árbol**. | Solo bajo carpeta compartida con `'EDIT'` `< nivel 3` (no `isSystem`); `userId` asignado al **dueño raíz del árbol**. Raíz -> `403`. | Permitido (dueño asignado al `ADMIN` del sistema o dueño del padre). |
| **Administrar carpeta y borrados críticos** (`PATCH/DELETE /folders/:id`, `GET/POST/PATCH/DELETE /shares`, `DELETE /forms/:id`, `DELETE /forms/entries/:id`) | Permitido (protegiendo `shared` y `General` contra renombrado/borrado/reubicación). | Permitido **solo si es dueño del árbol** (`self`, `parent` o `grandparent` con `userId === manager.id`) y no es `isSystem`. | **Prohibido (`403`)** incluso con `EDIT` (alineado a `canManageFolderEntity` en `gestor-multimedia`). | Permitido en carpetas/formularios; prohibido en `/users`, `/api-keys`, `/audit-logs`, `/notifications`. |
| **Mover activo individual o en lote** (`PATCH /*/:id/folder`, `bulk-move`) | Permitido validando tipo destino. | Exige permiso `'EDIT'` **tanto en carpeta origen como en carpeta destino** (elimina IDOR P-03 y falso 403 P-04). | Exige permiso `'EDIT'` **tanto en carpeta origen como en carpeta destino**. | Permitido validando tipo destino. |
| **Recursos sin carpeta (`folderId: null`)** | Acceso completo. | **Cerrado (`403` / oculto).** | **Cerrado (`403` / oculto).** | Acceso operativo. |

#### Reglas Adicionales de Dominio en Permisos, Reubicación de Carpetas y Compartición *(Decisiones del diseñador)*
- **`isPrivate` en creación:** cualquier carpeta nueva (raíz o subcarpeta) se guarda por defecto con `isPrivate: true` si el cliente no lo especifica o si algún ancestro es `isPrivate: true`; el campo se mantiene en respuestas JSON por compatibilidad, pero **nunca abre visibilidad a terceros sin `FolderMember`**.
- **Reubicación de carpetas (`PATCH /api/v1/folders/:id` -> `parentId`):** *(Decisión del diseñador)*
  - Un `MANAGER` solo puede mover carpetas **dentro de su propio árbol** (el dueño raíz del árbol origen y el dueño raíz del padre destino deben ser ambos `manager.id`, o `parentId: null` hacia su propia raíz). Intentar mover una carpeta al árbol de otro `MANAGER` o dentro de `shared` (`isSystem`) devuelve `403 FORBIDDEN`.
  - Un `ADMIN` puede reubicar cualquier carpeta no protegida (nunca `shared` ni `General`) bajo cualquier destino respetando profundidad máxima de 3 niveles, ausencia de ciclos y compatibilidad de tipos; si cruza de propietario, `withTransaction` actualiza en cascada `userId` de todo el subárbol al dueño raíz del destino, y si entra a `shared` limpia los `FolderMember` del subárbol y las `FormSubscription` redundantes.
- **`shareFolder` (`POST /folders/:id/shares`):** bloquea compartir carpetas `isSystem` (`400`), auto-compartirse (`400`) y compartir con usuarios inactivos (`400 USER_INACTIVE`). Un `MANAGER` solo puede compartir con sus propios colaboradores (`createdById === manager.id`), otros `MANAGER` activos o la cuenta de servicio IA (`env.AI_MANAGER_USERNAME`).
- **`PATCH /folders/:id/shares/:userId`:** exige membresía existente (`404 MEMBER_NOT_FOUND`), no hace upsert silencioso.
- **Revocación de share (`DELETE /folders/:id/shares/:userId`):** emite `folder.share.revoked`; `notifications` elimina suscripciones de formularios del subárbol para ese usuario si ya no conserva acceso heredado. Además, `DELETE /api/v1/forms/:id/subscribe` siempre permite a un usuario cancelar su propia suscripción sin exigir `READ` actual.
- **Auditoría acotada para `MANAGER`:** un `MANAGER` solo ve logs donde `(actorId === manager.id)`, `(folderId IN su_árbol)` o `(actorId IN sus_colaboradores AND (folderId IS NULL OR folderId IN su_árbol))`. Nunca ve acciones de sus colaboradores en carpetas privadas de otro `MANAGER` o `ADMIN`. Todos los logs guardan el `username` real (o `apikey:<name>`), `ipAddress` y `folderId`, y se auditan `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILED`, `AUTH_LOGOUT` y `AUTH_REFRESH`.
- **Protección de cuentas estructurales:** usa siempre `env.ADMIN_USERNAME` y `env.AI_MANAGER_USERNAME` (nunca strings hardcodeados).
- **Capability URLs (`/i/:short_code`, `/t/:short_code`, `/p/:short_code` — Hallazgo S-07):** *(Decisión aceptada por diseño)* Se mantienen accesibles sin cabecera Bearer mediante shortcodes opacos Base58 de 10 caracteres (`>430` billones de combinaciones) para no romper `gestor-multimedia` (`<img>`, visor PDF) ni `ruralidad` (`web-analista` y plugin WordPress). Sin embargo, todo recurso cuya carpeta (o ancestro) sea `isPrivate: true` responde con `Cache-Control: private, max-age=60, must-revalidate` (impidiendo caché compartida en proxies/CDNs), y esta decisión queda documentada formalmente en `docs/security-architecture.md`.

### 5.3.1 Rotación Real de Refresh Tokens (`refresh_tokens` — Decisión del usuario: Opción A)
- **Modelo aditivo en `prisma/schema.prisma` (`@@map("refresh_tokens")`):**
  - `id` (UUID), `userId` (UUID FK -> `users`, `onDelete: Cascade`), `tokenHash` (String único HMAC-SHA256 con `API_KEY_PEPPER`/`JWT_SECRET`), `familyId` (UUID), `expiresAt` (DateTime), `revokedAt` (DateTime?), `replacedById` (UUID?), `createdAt` (DateTime). Índices en `userId`, `familyId`, `expiresAt`.
- **Puerto y Adaptadores:** `RefreshTokensRepositoryPort` dentro de `modules/users/application/ports/` con implementaciones `PrismaRefreshTokensRepository` e `InMemoryRefreshTokensRepository`.
- **Flujo multi-sesión y anti-reuso:**
  - `POST /api/v1/auth/login` crea una nueva `familyId` y persiste el hash del refresh token (permitiendo sesiones simultáneas independientes en `gestor-multimedia`, `ruralidad/web-analista` y múltiples dispositivos).
  - `POST /api/v1/auth/refresh` valida firma JWT (`type === 'refresh'`), `isActive`, `tokenVersion` y busca `tokenHash` en `refresh_tokens`:
    - Si está activo y vigente: dentro de `withTransaction` marca el token actual como revocado (`revokedAt = now`, `replacedById = newId`), inserta el nuevo refresh token de la misma `familyId`, actualiza la cookie `HttpOnly` (`Set-Cookie`) y devuelve `{ token, user }` (sin exponer el refresh token en el cuerpo JSON del navegador; si el cliente envió `x-refresh-token`, mantiene compatibilidad vía cookie).
    - **Ventana de gracia anti-carrera multi-pestaña (10s)** *(Decisión del diseñador)*: si un token recién reemplazado (`replacedById != null` y `now - revokedAt <= 10s`) llega desde una segunda pestaña simultánea y su reemplazo sigue activo, emite access token sin revocar la familia.
    - **Detección de reuso malicioso:** si un token revocado se presenta fuera de la ventana de gracia (o fue revocado sin reemplazo por logout), revoca **toda la `familyId`** inmediatamente y responde `401 SESSION_REVOKED`.
  - `POST /api/v1/auth/logout` exige token no revocado, revoca la `familyId` actual (y si se solicita cierre global / cambio de contraseña / suspensión, incrementa `User.tokenVersion` y revoca todos los `refresh_tokens` activos del usuario dentro de `withTransaction`).

### 5.3.2 Transición Idempotente en Producción (`scripts/deploy-cutover.ts` — Decisión del usuario: Opción 1)
Script ejecutable vía `npm run db:cutover` (y en el job `migrate` de `docker-compose.yml` o arranque en Dokploy/Apache2):
1. **Auto-baseline seguro (anti-`P3005`):** consulta si existen tablas del esquema sin `_prisma_migrations`; de ser así, marca la migración baseline con `prisma migrate resolve --applied <baseline_name>` y luego ejecuta `prisma migrate deploy` (creando `refresh_tokens`). En bases vacías ejecuta todas las migraciones normalmente.
2. **Saneamiento idempotente de datos heredados v1 -> v2 (dentro de transacción + reporte por log):**
   - **Subcarpetas con dueño cruzado:** recorre carpetas Nivel 2 y 3 y reasigna `folder.userId` al `userId` del dueño raíz del árbol (evitando que `gestor-multimedia` oculte botones de gestión al `MANAGER` dueño del árbol).
   - **Activos huérfanos (`folderId: null`):** reasigna imágenes, tablas y PDFs sin carpeta a la carpeta privada `General` del administrador del sistema (evitando que queden inaccesibles inesperadamente).
   - **API Key de desarrollo en producción:** si `NODE_ENV === 'production'`, desactiva (`isActive: false`) cualquier registro en `api_clients` cuyo `keyHash` corresponda a `mk_live_dev_test_api_key_12345`.
   - **Suscripciones huérfanas:** elimina `FormSubscription` de usuarios que ya no tienen permiso `READ` según `FolderAccessPolicy`.
   - **CSVs de tablas abiertas:** para formularios con `linkedTableId`, regenera `form_<shortCode>.csv` desde su `.data.json.gz` existente si el `.csv` solo contiene la cabecera.

### 5.4 Modo Local Efímero Sin Base de Datos (`DB_DRIVER=memory`)
- **Configuración (`src/core/config/env.ts`):**
  - `DB_DRIVER`: `'prisma' | 'memory'` (default `'prisma'`).
  - `DATABASE_URL`: obligatoria cuando `DB_DRIVER === 'prisma'`; opcional cuando `DB_DRIVER === 'memory'`.
  - **Regla inviolable de producción:** si `NODE_ENV === 'production'`, `validateEnv()` **rechaza arrancar** con: `DB_DRIVER=memory`, `JWT_SECRET` por defecto, `ADMIN_PASSWORD === 'AdminPass123!'`, `AI_MANAGER_PASSWORD === 'AiManagerPass123!'` o `API_KEY_PEPPER` por defecto.
- **Arranque local (`npm run dev:memory`):**
  - Ejecuta `tsx --env-file=.env.memory watch src/main.ts` (o variables inline `DB_DRIVER=memory STORAGE_DIR=./storage-local-dev`).
  - Instancia un único `InMemoryDatabase` en RAM compartido por los 11 `InMemory*Repository` del contenedor.
  - Ejecuta `ensureInitialSystemSeed` sobre los puertos (creando `admin`, `ai_manager`, bóveda `shared` y API key de desarrollo `mk_live_dev_test_api_key_12345` **únicamente si `NODE_ENV !== 'production'`**).
  - `GET /health` comprueba el `HealthCheckPort` (`db: 'up'` en modo memoria, `storage: 'writable'`) devolviendo exactamente el contrato 200 esperado por `gestor-multimedia` y `ruralidad`.
  - Al reiniciar el proceso, todo el estado en RAM vuelve limpio al seed inicial (efímero). Los archivos subidos durante pruebas locales van a `./storage-local-dev` (ignorado en `.gitignore`), nunca a `./storage`.

### 5.5 Endurecimiento de Seguridad y Correcciones Funcionales Obligatorias
1. **Validación HTTP real (adiós `passValidator`):** activar validación real en todas las rutas con Zod (o Fastify + Zod) generando respuestas RFC 7807 `400 VALIDATION_ERROR` con `invalidParams`. Enforce `maxItems: 50` en todos los `bulk-*`, `maxLength: 250` en chat, UUIDs estrictos en `:id` y `?folderId`, y tope seguro de paginación: `<= 100` en listados administrativos, **`<= 200` en `GET /api/v1/forms/:id/entries`** *(Decisión del diseñador: preserva `gestor-multimedia/src/features/forms/FormInboxPage.tsx:83` sin tocar el frontend)*, y `<= 5000` en `GET /t/:short_code` para `ruralidad/web-analista`.
2. **Ingesta segura (`file-guard.ts`):**
   - Eliminar completamente el bypass `'fake-png'`.
   - Usar la extensión real detectada por magic bytes (`detectedType.ext`), nunca la extensión arbitraria de `part.filename`.
   - Validar el SVG **completo** (no solo 1,024 bytes) contra bytes nulos, `<script`, `on[a-z]+\s*=`, `javascript:`, `<foreignObject`, `<iframe`, `<embed`, `<object`, `<animate` con `href`, manteniendo `CSP: default-src 'none'`.
   - En PDFs: comprobar permisos y límites de carpeta **antes** de parsear `unpdf`; mantener límite 50 MB sin cargar 100 MB en heap.
3. **Auth, Proxy Inverso (Apache2 / Dokploy) y Red:**
   - Rechazar `type === 'refresh'` en `authenticateJwt`; rotación real de un solo uso con `refresh_tokens` (Sección 5.3.1); exigir token no revocado en `/auth/logout`; rate-limit en `/auth/refresh` y `/auth/password`.
   - `ADMIN` no puede resetear su propia contraseña por `PATCH /users/:id/password` sin `currentPassword` (debe usar `/auth/password`).
   - `TRUST_PROXY` configurable en `env.ts` (`false` por defecto en dev sin proxy; `true` o número de saltos detrás de Apache2/Dokploy) y `COOKIE_SAME_SITE` (`strict` por defecto, `lax` o `none` para despliegues cross-site HTTPS con Apache2).
   - CORS: permitir `localhost:*` / `127.0.0.1:*` / `*.sslip.io` solo cuando `NODE_ENV !== 'production'` (en producción, únicamente `CORS_ALLOWED_ORIGINS` o bandera explícita `CORS_ALLOW_SSLIP=true` si despliega en Dokploy temporal).
   - SSRF Guard en `externalTargetUrl`: solo `http:`/`https:`, validación DNS anti-loopback/RFC1918/link-local/metadata (`169.254.169.254`), `redirect: 'error'`, y `POST /entries/:id/dispatch` exige permiso `EDIT`.
4. **Concurrencia e Integridad Disco/BD:**
   - **Write-Once atómico:** `resolveEntry` usa actualización condicional atómica (`status === 'NEW' && resolvedAt === null`) dentro de `withTransaction`, retornando `409 ENTRY_ALREADY_RESOLVED` ante carreras.
   - **Tabla abierta de formularios:** respetar `env.STORAGE_DIR`, serializar escrituras por `formId` con mutex en memoria, actualizar **tanto** `.data.json.gz` **como** `.csv` (para que `?download=true` incluya filas reales), eliminar `preserveExtraKeys: true` en arrays/objetos (bloqueando inyección de columnas), validar `field.options` y limitar profundidad JSON.
   - **Sanitización anti-fórmulas:** sanitizar en exportaciones CSV/XLSX y descargas sin corromper números negativos válidos (`/^-\d+(\.\d+)?$/` se preserva como número).
   - **Carpetas:** `validateParentMove` dentro de `withTransaction` + conjunto `visited` en recorridos de ancestros; `deleteFolder` recolecta archivos de **todo el subárbol descendiente** (hijos y nietos) antes de limpiar disco y emite `folder.deleted`.
   - **Tablas y Caché HTTP:** guardar artefacto limpio precalculado para que `GET /t/:short_code` transmita sin recomprimir por petición; añadir `_ts` a `RESERVED_QUERY_KEYS` en `tables.filter.ts`; usar `Cache-Control: private, max-age=60, must-revalidate` en recursos cuya carpeta (o ancestro) sea `isPrivate: true`, `public, max-age=31536000, immutable` en recursos no privados con `?v=...`, y `public, max-age=60, must-revalidate` + `ETag` en URLs no privadas sin versión o tablas vivas de formularios.
   - **Chat RAG:** corregir fallback de PDFs (resumen extractivo de las páginas coincidentes en vez de `"no existe"` con `foundInSystem: true`), no cachear errores transitorios de LLM, escapar `</verified_data_context>`, reemplazar `Math.min(...values)` por bucle iterativo, ignorar strings vacíos en columnas numéricas e invalidar caché mediante eventos.
   - **Notificaciones SSE:** usar `reply.hijack()`, `request.raw.setTimeout(0)`, límite de conexiones concurrentes por usuario (ej. 5), poda automática de sockets rotos, registro de listeners por instancia de contenedor y `sse.teardown()` en `app.close()`.
   - **Stats y Reportes:** `topFolders` por agregación en repositorio (sin cargar todos los registros a RAM), escaneo de disco con caché TTL 30s y tolerancia a borrados concurrentes (`ENOENT` por archivo); dividir `forms.reports.analytics.ts` (1,463 LOC) en calculadores puros `<= 300` LOC cada uno.
   - **`GET /api/v1/forms/:id`:** validar si es UUID antes de `findById` para retornar `404` (y no `500`) ante slugs inexistentes.

### 5.6 Estrategia de Pruebas (TDD Estricto)
- **Aislamiento total:** `npm test` corre con `NODE_ENV=test`, `DB_DRIVER=memory` y `STORAGE_DIR` en carpeta temporal por proceso (`os.tmpdir()`) eliminada al terminar — **nunca carga `.env` ni escribe en `./storage/`**.
- **Pirámide TDD (Red -> Green -> Refactor por cada módulo):**
  1. **Tests de Dominio y Políticas (`tests/core/`):** matriz exhaustiva de permisos (`ADMIN`, `MANAGER A`, `MANAGER B`, `COLLABORATOR READ/EDIT`, `API_KEY` × 3 niveles × `shared` × `General` × `folderId: null` × revocación), `file-guard` con binarios PNG/JPEG/WebP/SVG/PDF reales, `ssrf-guard`, `env`, calculadores de reportes y parser tabular.
  2. **Tests de Contrato de Repositorios (`tests/contracts/`):** misma batería de contratos ejecutada contra los `InMemory*Repository` (verificando FKs, cascadas, visibilidad exacta y atomicidad Write-Once) y ejecutable contra PostgreSQL real mediante `npm run test:db` cuando exista `TEST_DATABASE_URL`.
  3. **Tests de Casos de Uso (`tests/modules/<modulo>/*.use-case.test.ts`):** prueban comportamiento real sobre puertos en memoria sin monkey-patching de `prisma`.
  4. **Tests de Rutas HTTP y E2E (`tests/modules/<modulo>/*.routes.test.ts` y `tests/e2e/`):** `app.inject()` contra `buildApp(createContainer(...))` cerrando siempre `await app.close()`, cubriendo las 88 rutas, RFC 7807, OpenAPI 3.1 y los flujos críticos de `gestor-multimedia` y `ruralidad`.

### 5.7 Reglas v2, Documentación e Infraestructura
- **Nuevo `AGENTS.md` y `.agents/rules/` (al cerrar el refactor):**
  - Reemplaza *Frozen Test Contracts* por disciplina **TDD pragmática** (similar a `gestor-multimedia` v2): todo cambio empieza por test que falla; prohibido debilitar cobertura real o meter backdoors en `src/`; los tests solo cambian ante cambios explícitos de contrato o limpieza de código muerto.
  - **Límite estricto `<= 300` LOC** por archivo fuente manual en `src/`.
  - **Barreras de capa verificables:** `domain/` (0 imports de Prisma, Fastify o `fs`); `application/` (solo `domain/` y puertos); `presentation/` (solo `application/` y esquemas); comunicación entre módulos exclusivamente vía puertos públicos o `EventBusPort`.
  - **Prohibiciones explícitas:** cero `passValidator`, cero `prisma` en rutas/servicios/esquemas, cero singletons mutables en `src/modules/`, cero secretos por defecto en producción, cero pruebas cargando `.env`.
- **Documentación e higiene:**
  - Eliminar `RUTAS.md` (duplicado exacto) dejando `ENDPOINTS.md` + `openapi.json` como único contrato sincronizado (con puerto por defecto `8080` y las 88 rutas completas).
  - Consolidar `docs/security-audit.md` y `docs/chat-security-architecture.md` en `docs/security-architecture.md` veraz y actualizado; corregir `docs/frontend-integration.md` y `docs/guia-libreria-digital-flujo-compuesto.md`.
  - Limpiar código muerto (`auth.plugin.ts`, `metrics.ts`, `prom-client`, `yauzl`, `tests/e2e/e2e.helper.js*`, archivos huérfanos en `./storage/`) y mover scripts de soporte a `scripts/` fuera de `src/`.
  - Crear migración inicial en `prisma/migrations/`, corregir `Dockerfile` (`node:22-bookworm-slim` + `/app/storage/pdfs`) y corregir variables de entorno en `docker-compose.yml`.

---

## 6. Qué Queda a Criterio del Implementador (Builder)

- **Validación Zod + OpenAPI:** elegir entre mantener esquemas JSON Schema de Fastify (sin `passValidator`) + Zod para reglas ricas, o incorporar `fastify-type-provider-zod` si simplifica una única definición sin alterar el `openapi.json` generado para `gestor-multimedia`. *(Decisión del implementador: priorizar compatibilidad exacta de `openapi.json` y mínima fricción con Fastify 5 + Zod 4).*
- **Orden de migración por cortes verticales:** implementar primero `core/` + `infrastructure/` (puertos, `FolderAccessPolicy`, `InMemoryDatabase`, `createContainer`) y migrar luego módulo por módulo bajo TDD (`users` -> `api-keys` -> `folders` -> `images` -> `tables` -> `pdfs` -> `forms` -> `chat` -> `notifications` -> `audit` -> `stats`), manteniendo `npm run build` y la suite verde en cada corte.
- **Ubicación de archivos prototipo HTML raíz (`formulario_libro.html`, `formulario_periodos_ubicacion.html`, `widget_chat.html`):** mover a `examples/` o eliminar si ya no tienen uso frente a `ruralidad` y `gestor-multimedia`.
- **Nombres internos de archivos y helpers** dentro de cada capa (`domain/`, `application/`, `infrastructure/`, `presentation/`) siempre que respeten el límite `<= 300` LOC, las barreras de dependencia y el contrato HTTP externo.
