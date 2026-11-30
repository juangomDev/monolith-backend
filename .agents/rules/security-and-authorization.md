---
trigger: always_on
---

# Regla de Seguridad y Motor Único de Permisos (`monolith-backend` v2)

1. **Fuente Única de Verdad RBAC:** toda verificación de acceso a carpetas, recursos, shares o formularios debe ejecutarse mediante `FolderAccessPolicy` (`src/core/domain/authorization/folder-access.policy.ts`) y `buildPrismaFolderScopeWhere` (`src/modules/folders/infrastructure/prisma-folder-scope.ts`).
2. **Aislamiento Estricto entre Gestores:** un `MANAGER` nunca ve carpetas de otro `MANAGER` por el flag `isPrivate: false`. Solo accede a su propio árbol, carpetas compartidas explícitamente y la bóveda `shared` (`READ`).
3. **Separación Humano vs Máquina (`API_KEY`):** los endpoints de gobernanza (`/api/v1/api-keys`, `/api/v1/users`, `/api/v1/audit-logs`) y personales (`/api/v1/notifications*`, `/api/v1/auth/me`) deben rechazar `API_KEY` con `403`.
4. **Cero `passValidator` y Cero `fake-png`:** está prohibido desactivar la validación de esquemas o agregar backdoors de validación de archivos en código de producción.
5. **Integridad de Recursos:**
   - Todo movimiento de activos valida `EDIT` en origen y destino.
   - `resolveEntry` se ejecuta de forma atómica Write-Once dentro de `withTransaction`.
   - Toda URL externa se valida con `SsrfGuardPort` y usa `redirect: 'error'`.
   - Todas las respuestas de error siguen RFC 7807 (`AppError` -> `application/problem+json`).
6. **Protección de Producción:** `DB_DRIVER=memory`, clave dev automática y secretos por defecto están prohibidos en `NODE_ENV=production`.
