# Reglas y Arquitectura del Proyecto — `monolith-backend` v2

Este documento establece las reglas operativas obligatorias para cualquier desarrollador o agente que modifique `monolith-backend`.

## 1. Arquitectura Obligatoria (Clean Architecture Modular / Hexagonal)

El backend se organiza por **Bounded Contexts** independientes con inversión de dependencias:

```text
src/
├── core/                         # Dominio transversal y contratos puros (0 Prisma, 0 Fastify)
│   ├── config/                   # env.ts (Zod puro), logger.ts (Pino redactado)
│   ├── domain/
│   │   ├── authorization/        # Principal, VisibilityScope, FolderAccessPolicy (único motor RBAC)
│   │   ├── errors/               # AppError, ProblemDetails RFC 7807
│   │   └── validation/           # uuid, formula-sanitizer, ssrf-policy, shortcode, pagination
│   └── ports/                    # FileStoragePort, AuditLoggerPort, EventBusPort, TransactionManagerPort, etc.
├── infrastructure/               # Adaptadores técnicos compartidos y Composition Root
│   ├── bootstrap/                # system-bootstrap.ts (seed idempotente; API key dev prohibida en prod)
│   ├── container/                # create-repositories.ts, create-use-cases.ts, create-container.ts
│   ├── database/                 # prisma-client, prisma-tx, in-memory-store, in-memory-tx
│   ├── events/                   # in-memory-event-bus.ts (instanciado por contenedor)
│   ├── http/                     # auth.hooks, cors, error-handler, health, openapi, rate-limit, register-routes, validation
│   ├── security/                 # scrypt-hasher, jwt-token.service, file-guard, ssrf-guard
│   ├── storage/                  # local-file-storage.adapter.ts
│   └── system/                   # system-adapters.ts
├── modules/<modulo>/             # users, api-keys, folders, images, tables, pdfs, forms, chat, notifications, audit, stats
│   ├── domain/                   # Entidades, puertos propios y reglas puras (0 Prisma, 0 Fastify, 0 fs)
│   ├── application/              # Casos de uso (solo importa domain/ y core/ports/)
│   ├── infrastructure/           # Adaptadores Prisma, InMemory, parsers, exportadores, SSE, LLM
│   └── presentation/             # Rutas Fastify y esquemas Zod (solo llama application/)
├── app.ts                        # Factory buildApp(container)
└── main.ts                       # Arranque y graceful shutdown (SIGINT/SIGTERM -> app.close())
```

### Barreras de Capa Innegociables
1. `src/core/domain/` y `src/modules/*/domain/`: **PROHIBIDO** importar `@prisma/client`, `fastify`, `node:fs` o cualquier archivo de `infrastructure/` o `presentation/`.
2. `src/modules/*/application/`: solo puede importar `domain/`, `core/` y puertos/helpers de aplicación; **PROHIBIDO** importar `@prisma/client`, `fastify` o adaptadores concretos de `infrastructure/`.
3. `src/modules/*/presentation/`: solo valida entrada con Zod (`parseOrThrow`) y delega en casos de uso de `application/`. **PROHIBIDO** acceder a repositorios o Prisma directamente desde rutas.
4. **Cero acoplamiento cruzado entre módulos internos:** la comunicación entre módulos ocurre únicamente mediante puertos públicos (`FoldersRepositoryPort`, `FolderAssetsPort`) o eventos en `EventBusPort`.
5. **Cero singletons globales mutables** en `src/modules/`: todo estado (`InMemoryDatabase`, `EventBus`, caché LRU de chat, conexiones SSE) vive dentro de `AppContainer` y se libera en `container.dispose()` / `app.close()`.

## 2. Regla de Tamaño y Modularidad
- **Límite estricto `<= 300` LOC** por cada archivo fuente manual en `src/`. Si un archivo supera 280 líneas, dividir en helpers o calculadores cohesivos.
- Todas las importaciones relativas TypeScript ESM (`NodeNext`) deben terminar en `.js`.

## 3. Modelo de Autorización (Aislamiento Estricto por Espacio de Trabajo)
Toda decisión de acceso DEBE pasar por `FolderAccessPolicy` (`src/core/domain/authorization/folder-access.policy.ts`):
- **`ADMIN`:** control global sobre todos los espacios y gobernanza (`/users`, `/api-keys`, `/audit-logs`). No puede borrar/renombrar/mover la raíz `shared` (`isSystem: true`).
- **`MANAGER`:** aislamiento Zero-Trust respecto a otros `MANAGER`. Solo ve su propio árbol de hasta 3 niveles (Control Supremo), carpetas explícitamente compartidas (`FolderMember`, precedencia más cercana) y la bóveda `shared` (`READ`). El flag `isPrivate: false` **NO** otorga acceso a otros gestores.
- **`COLLABORATOR`:** solo ve carpetas explícitamente compartidas (herencia 3 niveles) y la bóveda `shared` (`READ`). Con `EDIT` puede operar activos y crear subcarpetas (cuyo `userId` hereda al dueño raíz del árbol), pero **NO** puede renombrar/borrar/compartir carpetas ni borrar formularios/entradas.
- **`API_KEY`:** acceso operativo (`Principal.kind === 'API_KEY'`), **BLOQUEADA (`403`)** en gobernanza (`/api/v1/api-keys`, `/api/v1/users`, `/api/v1/audit-logs`) y funciones personales (`/api/v1/notifications*`, `/api/v1/auth/me`).
- **Fail-Closed:** todo recurso con `folderId: null` es accesible únicamente para `ADMIN` / `API_KEY`.
- **Movimiento de recursos (`PATCH /*/:id/folder` y `bulk-move`):** obligatorio validar `EDIT` en carpeta **origen Y destino**.

## 4. Seguridad Obligatoria
- **Prohibido `passValidator`:** toda ruta HTTP valida parámetros, query y body con Zod (`parseOrThrow`) respondiendo RFC 7807 (`application/problem+json`) con `invalidParams`.
- **Prohibido backdoors de archivos (`fake-png`):** usar siempre magic bytes reales (`file-guard.ts`), escaneo completo de SVG contra XSS y extensión real detectada.
- **Auth:** separar `type: 'access'` vs `type: 'refresh'`, rotación de un solo uso con ventana multi-pestaña de 10s y revocación de familia por reuso en `refresh_tokens`, sincronización viva de `role`/`username`/`tokenVersion` desde BD.
- **SSRF & CSV/XLSX:** validar toda URL externa con `SsrfGuardPort` (`redirect: 'error'`); sanitizar fórmulas en exportaciones preservando números negativos válidos (`/^-?\d+(\.\d+)?$/`).
- **Producción:** `DB_DRIVER=memory` y secretos por defecto (`JWT_SECRET`, `ADMIN_PASSWORD`, `AI_MANAGER_PASSWORD`, `API_KEY_PEPPER`) están estrictamente prohibidos cuando `NODE_ENV=production`.

## 5. Modo Local Efímero sin Base de Datos
- Ejecutar `npm run dev:memory` levanta el servidor en memoria (`DB_DRIVER=memory`, `./storage-local-dev`) con seed automático (`admin`, `ai_manager`, `shared`, API key dev).
- El estado es efímero (se reinicia limpio al reiniciar el proceso) y nunca toca `./storage/` ni requiere PostgreSQL.

## 6. Disciplina TDD y Verificación Obligatoria
- **TDD Pragmático:** todo nuevo comportamiento o corrección de bug comienza con una prueba que falla (RED -> GREEN -> REFACTOR).
- **Aislamiento de pruebas:** `npm test` corre contra `DB_DRIVER=memory` y `os.tmpdir()` sin cargar `.env` y sin crear archivos en `./storage/`.
- Prohibido debilitar aserciones de seguridad o introducir atajos en `src/` para hacer pasar pruebas.
- Antes de cerrar cualquier cambio deben pasar en verde:
  1. `npm test`
  2. `npm run build`
  3. `npm run openapi:export` (si hubo cambios en rutas/esquemas)
