# Arquitectura de Seguridad — `monolith-backend` v2

Este documento consolida los controles de seguridad implementados tras la refactorización a Clean Architecture Modular (reemplaza los antiguos `security-audit.md` y `chat-security-architecture.md`).

## 1. Autorización y Aislamiento Multi-Espacio (`FolderAccessPolicy`)
- **Zero-Trust entre `MANAGER`s:** cada gestor opera en su propio árbol jerárquico de 3 niveles. El flag `isPrivate: false` no expone carpetas a otros gestores.
- **Bóveda `shared` (`isSystem: true`):** solo lectura global en los 3 niveles para `MANAGER` y `COLLABORATOR`; únicamente `ADMIN` gestiona su contenido y nadie puede renombrar/eliminar/mover la raíz `shared`.
- **Control Supremo y Herencia de Dueño:** toda subcarpeta creada por un colaborador hereda el `userId` del dueño raíz del árbol. Un colaborador con `EDIT` puede gestionar archivos y subcarpetas nuevas pero no administrar ni eliminar carpetas, formularios o entradas.
- **Precedencia de Shares:** el permiso explícito más cercano en la jerarquía (`carpeta -> padre -> abuelo`) prevalece.
- **Fail-Closed en `folderId: null`:** inaccesible para `MANAGER` y `COLLABORATOR`.
- **Prevención de IDOR en Movimientos:** `PATCH /*/:id/folder` y `bulk-move` validan `EDIT` tanto en origen como en destino.
- **Separación Humano vs Máquina (`API_KEY`):** los tokens `X-API-Key` quedan bloqueados (`403`) en gobernanza (`/api-keys`, `/users`, `/audit-logs`) y funciones personales (`/notifications*`, `/auth/me`).

## 2. Autenticación y Sesiones
- **Separación de Claims:** los tokens JWT llevan `type: 'access'` o `type: 'refresh'`. Un refresh token jamás es aceptado en `Authorization: Bearer`.
- **Rotación Single-Use (`refresh_tokens`):** cada refresco emite un nuevo token en la misma `familyId` y marca el anterior como rotado. Existe una ventana de gracia de 10 segundos para peticiones concurrentes multi-pestaña; cualquier reuso fuera de esa ventana revoca toda la familia (`401 SESSION_REVOKED`) y se audita (`AUTH_REFRESH_REUSE_DETECTED`).
- **Sincronización en Vivo:** cada petición Bearer verifica `isActive` y `tokenVersion` contra base de datos y sincroniza `role` y `username` vigentes.
- **Secretos en Producción:** `validateEnv` aborta el arranque si en `NODE_ENV=production` se detecta `DB_DRIVER=memory` o cualquiera de los secretos por defecto (`JWT_SECRET`, `ADMIN_PASSWORD`, `AI_MANAGER_PASSWORD`, `API_KEY_PEPPER`). La API key de desarrollo jamás se siembra en producción.

## 3. Validación de Ingesta, Red y Exportaciones
- **Validación Zod Real:** 0 usos de `passValidator`; errores normalizados en RFC 7807 `application/problem+json`.
- **File Guard (`src/infrastructure/security/file-guard.ts`):** magic bytes reales con `file-type`, sin backdoor `fake-png`, escaneo completo del SVG contra XSS (`<script`, `on*=`, `javascript:`, `<foreignObject`, `<iframe>`, `<object>`, `<embed`), detección de PDF malicioso (`/JavaScript`, `/JS`, `/Launch`, `/SubmitForm`, `/ImportData`) y extensión real detectada.
- **SSRF Guard (`src/infrastructure/security/ssrf-guard.ts`):** bloquea protocolos distintos de HTTP(S), credenciales embebidas, `localhost`, sufijos internos e IPs privadas/loopback/link-local/metadata (`169.254.169.254`, RFC1918, ULA IPv6) tanto sintácticamente como tras resolución DNS, usando `redirect: 'error'`.
- **Anti-Formula Injection:** `sanitizeFormulaCell` neutraliza `=`, `+`, `@`, `\t`, `\r` y `-` peligrosos en tablas y exportaciones CSV/XLSX preservando números negativos válidos (`/^-?\d+(\.\d+)?$/`).
- **Anti-Prototype Pollution:** parsers de tablas y validadores de formularios descartan `__proto__`, `constructor` y `prototype`, y eliminan llaves no declaradas en `entryFieldsSchema`/`resolutionFieldsSchema`.

## 4. Seguridad del Motor Chat IA (RAG)
- **Aislamiento de Contexto:** `/api/v1/chat/ask` filtra tablas y PDFs estrictamente con `FolderAccessPolicy.buildVisibilityScope(principal)`. `/api/v1/public/chat/ask` queda confinado al espacio de `AI_MANAGER_USERNAME`.
- **Delimitación Anti-Prompt Injection:** el contenido extraído de tablas y PDFs escapa cualquier etiqueta `</verified_data_context>` antes de inyectarse al proveedor LLM.
- **Resiliencia:** los errores transitorios de Gemini/OpenRouter jamás se cachean y activan un fallback extractivo real con citas verificables. La caché LRU vive por instancia de contenedor y se invalida automáticamente vía eventos (`table.mutated`, `pdf.mutated`, `folder.deleted`, `folder.share.revoked`).

## 5. Proxy Inverso y Capacidad Pública (`/i/`, `/t/`, `/p/`)
- Las capability URLs usan `Cache-Control: private, max-age=60, must-revalidate` cuando la carpeta o cualquier ancestro tiene `isPrivate: true`.
- Consultar [deployment-proxy.md](file:///c:/Users/Windows%2011/Documents/pro-n/E/monolith-backend/docs/deployment-proxy.md) para despliegue endurecido detrás de Apache2 o Dokploy.
