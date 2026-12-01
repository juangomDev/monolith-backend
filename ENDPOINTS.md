# Catálogo Oficial de Endpoints — `monolith-backend` v2

> **Especificación OpenAPI 3.1.0 sincronizada:** [openapi.json](file:///c:/Users/Windows%2011/Documents/pro-n/E/monolith-backend/openapi.json)  
> **Puerto por defecto:** `8080` (`http://localhost:8080`)  
> **Documentación interactiva (Scalar):** `GET /docs` · JSON crudo: `GET /docs/json`  
> **Modo local efímero sin BD:** `npm run dev:memory`  
> **Formato de error estándar:** RFC 7807 `application/problem+json` (`type`, `title`, `status`, `detail`, `code`, `instance`, `invalidParams?`).

---

## Autenticación y Gobernanza RBAC

| Credencial | Uso | Alcance |
|---|---|---|
| `Authorization: Bearer <accessToken>` | Usuarios humanos (`ADMIN`, `MANAGER`, `COLLABORATOR`) | Aislamiento estricto por espacio de trabajo vía `FolderAccessPolicy`. |
| `Cookie: refreshToken` (HttpOnly) / `X-Refresh-Token` | Rotación de sesión en `/api/v1/auth/refresh` | Uso único + gracia multi-pestaña 10s + revocación de familia por reuso. |
| `X-API-Key: mk_live_...` | Integraciones automatizadas (`ruralidad/scripts`) | Operativo (carpetas, activos, formularios, reportes, stats). **Bloqueado (`403`)** en `/api-keys`, `/users`, `/audit-logs`, `/notifications*` y `/auth/me`. |

---

## 1. Sistema (2)
- `GET /` — Estado raíz del servicio (`200`).
- `GET /health` — Health check de disponibilidad, latencia y driver de BD (`prisma` o `memory`).

## 2. Autenticación y Sesiones (5)
- `POST /api/v1/auth/login` — Inicia sesión, devuelve `{ token, user }` y establece cookie `refreshToken` HttpOnly.
- `POST /api/v1/auth/refresh` — Rota el refresh token (uso único + ventana multi-pestaña 10s) y emite nuevo access token.
- `POST /api/v1/auth/logout` — Valida token activo y revoca sesión/familia limpiando la cookie.
- `GET /api/v1/auth/me` — Perfil del usuario autenticado (JWT humano).
- `PATCH /api/v1/auth/password` — Cambia contraseña propia verificando `currentPassword` y revoca sesiones activas.

## 3. Usuarios (5)
- `POST /api/v1/users` — Crea `MANAGER` o `COLLABORATOR` (`ADMIN`), o `COLLABORATOR` (`MANAGER`). Crea carpeta raíz privada automática para `MANAGER`.
- `GET /api/v1/users` — Lista usuarios (`ADMIN`: todos; `MANAGER`: sus colaboradores). Soporta `search`, `role`, `isActive`, `page`, `limit <= 100`.
- `PATCH /api/v1/users/:id/status` — Activa o suspende usuario (protege `ADMIN` y `AI_MANAGER_USERNAME`).
- `PATCH /api/v1/users/:id/password` — Restablece contraseña de subordinados (bloquea auto-reset sin `currentPassword`).
- `DELETE /api/v1/users/:id` — Elimina usuario y limpia en cascada sus carpetas y archivos en disco.

## 4. API Keys (4 — Exclusivo `ADMIN` humano)
- `POST /api/v1/api-keys` — Emite nueva API Key (`mk_live_...` devuelta una sola vez).
- `GET /api/v1/api-keys` — Lista API Keys paginadas (sin `keyHash`).
- `PATCH /api/v1/api-keys/:id` — Actualiza `name`, `description`, `rateLimit`, `isActive`.
- `DELETE /api/v1/api-keys/:id` — Revoca permanentemente la API Key.

## 5. Carpetas y Shares (12)
- `GET /api/v1/folders` — Lista carpetas visibles (`type`, `search`, `parentId`, `page`, `limit <= 100`).
- `GET /api/v1/folders/tree` — Árbol jerárquico hasta 3 niveles (`myPermission`, `isShared`, `itemCount`, `children`).
- `POST /api/v1/folders` — Crea carpeta (hereda dueño raíz del árbol; bloquea `CONTAINER` en Nivel 3).
- `GET /api/v1/folders/:id` — Detalle de carpeta.
- `PATCH /api/v1/folders/:id` — Renombra, cambia color/privacidad o reubica transaccionalmente (prevención de ciclos y cascada de dueño).
- `DELETE /api/v1/folders/:id` — Elimina carpeta, subárbol descendiente y todos sus archivos físicos en disco.
- `PATCH /api/v1/images/:id/folder` — Reasigna imagen a carpeta `IMAGE` (valida `EDIT` en origen y destino).
- `PATCH /api/v1/tables/:id/folder` — Reasigna tabla a carpeta `TABLE` (valida `EDIT` en origen y destino).
- `POST /api/v1/folders/:id/shares` — Comparte carpeta (`READ` o `EDIT`; bloqueado en `shared`).
- `GET /api/v1/folders/:id/shares` — Lista miembros compartidos y `aiManagerTarget` (`{ id, username } | null`, solo dueño del árbol o `ADMIN`).
- `PATCH /api/v1/folders/:id/shares/:userId` — Actualiza permiso (`404` si no existe).
- `DELETE /api/v1/folders/:id/shares/:userId` — Revoca acceso y poda suscripciones obsoletas vía evento.

## 6. Imágenes (9)
- `GET /i/:short_code` — Entrega pública (`?variant=thumb`, `?download=true`, `?v=...`). `Cache-Control: private` en carpetas privadas; CSP estricta en SVG.
- `GET /api/v1/images` — Listado visible paginado (`folderId`, `search`, `page`, `limit <= 100`).
- `POST /api/v1/images` — Subida multipart con validación real de magic bytes, SVG XSS completo y miniatura WebP.
- `PATCH /api/v1/images/:id` — Renombrar `originalName`.
- `PATCH /api/v1/images/:id/metadata` — Actualizar `metadataCard`.
- `PUT /api/v1/images/:id` — Reemplazo en caliente (Hot-Swap) preservando `shortCode`.
- `DELETE /api/v1/images/:id` — Elimina imagen y miniatura (`204`).
- `POST /api/v1/images/bulk-delete` — Eliminación masiva (`<= 50`).
- `POST /api/v1/images/bulk-move` — Movimiento masivo (`<= 50`, valida `EDIT` en origen y destino).

## 7. Tablas Dinámicas (9)
- `GET /t/:short_code` — Consulta pública paginada/filtrada (`format=rows`, `select`, `search`, `q`, filtros por columna/alias como `father`, ignora `_ts`, `limit <= 5000`, `raw=true`, `download=true`).
- `GET /api/v1/tables` — Listado visible paginado.
- `POST /api/v1/tables` — Subida `.csv`, `.xlsx`, `.json` (anti-prototype pollution, sanitización que preserva números negativos, artefacto precalculado limpio `.data.json.gz`).
- `PATCH /api/v1/tables/:id` — Renombrar `tableName`.
- `PATCH /api/v1/tables/:id/metadata` — Actualizar `metadataCard`.
- `PUT /api/v1/tables/:id` — Reemplazo en caliente (preserva metadatos manuales).
- `DELETE /api/v1/tables/:id` — Elimina tabla y artefactos (`204`).
- `POST /api/v1/tables/bulk-delete` — Eliminación masiva (`<= 50`).
- `POST /api/v1/tables/bulk-move` — Movimiento masivo (`<= 50`).

## 8. Documentos PDF (10)
- `GET /p/:short_code` — Entrega inline, descarga (`?download=true`) o texto extraído (`?format=text&page=N`).
- `GET /api/v1/pdfs` — Listado visible paginado.
- `POST /api/v1/pdfs` — Subida PDF multipart (<= 50 MB, valida permisos antes de parsear `unpdf`, doble artefacto `.pdf` + `.text.json.gz`).
- `PATCH /api/v1/pdfs/:id` — Renombrar `originalName`.
- `PUT /api/v1/pdfs/:id` — Hot-Swap preservando metadatos manuales.
- `PATCH /api/v1/pdfs/:id/metadata` — Actualizar `metadataCard`.
- `DELETE /api/v1/pdfs/:id` — Elimina ambos artefactos en disco.
- `PATCH /api/v1/pdfs/:id/folder` — Reasigna PDF a carpeta `PDF` (valida `EDIT` en origen y destino).
- `POST /api/v1/pdfs/bulk-delete` — Eliminación masiva (`<= 50`).
- `POST /api/v1/pdfs/bulk-move` — Movimiento masivo (`<= 50`).

## 9. Formularios y Reportes Analíticos (14)
- `POST /api/v1/public/forms/:slug/entries` — Envío público validado estrictamente (elimina llaves extra, valida `options`, sincroniza tabla abierta `.csv` + `.data.json.gz`).
- `POST /api/v1/forms` — Crea formulario y tabla viva vinculada (valida `externalTargetUrl` contra SSRF).
- `GET /api/v1/forms` — Lista formularios visibles.
- `GET /api/v1/forms/reports/overview` — Consolidado analítico mensual/anual (`ADMIN` / `MANAGER`).
- `GET /api/v1/forms/:id/report` — Reporte analítico completo (`schemaVersion: 1`, `ADMIN` / `MANAGER`).
- `GET /api/v1/forms/:id` — Detalle por UUID o slug (`404` ante slugs inexistentes).
- `PATCH /api/v1/forms/:id` — Actualiza configuración y resincroniza tabla viva.
- `DELETE /api/v1/forms/:id` — Elimina formulario y tabla vinculada (solo dueño del árbol o `ADMIN`).
- `GET /api/v1/forms/entries/:id` — Detalle de entrada con `mergedPayload`.
- `DELETE /api/v1/forms/entries/:id` — Elimina entrada y reconstruye tabla viva (solo dueño del árbol o `ADMIN`).
- `PATCH /api/v1/forms/entries/:id/resolve` — Resolución única atómica Write-Once (`409 ENTRY_ALREADY_RESOLVED` ante carreras).
- `POST /api/v1/forms/entries/:id/dispatch` — Despacha webhook externo (exige `EDIT` + SSRF guard).
- `GET /api/v1/forms/:id/entries` — Lista entradas filtradas por `month`, `status`, `page`, `limit <= 200`.
- `GET /api/v1/forms/:id/export` — Exporta CSV o XLSX sanitizado.

## 10. Chat IA RAG (4)
- `POST /api/v1/chat/ask` — Consulta interna RAG con aislamiento RBAC (`question <= 250`, `folderId?`, `shortCode?`; devuelve `usedAi`).
- `POST /api/v1/public/chat/ask` — Consulta pública RAG sobre `AI_MANAGER_USERNAME` (`folderId?`, `shortCode?`, `usedAi`; rate-limit 30/min).
- `GET /api/v1/chat/suggestions` — Sugerencias internas según recursos visibles.
- `GET /api/v1/public/chat/suggestions` — Sugerencias públicas del widget.

## 11. Notificaciones y SSE (10 — Solo Usuarios Humanos)
- `GET /api/v1/notifications` — Listado paginado (`unreadOnly`).
- `GET /api/v1/notifications/unread-count` — Conteo de no leídas.
- `PATCH /api/v1/notifications/read-all` — Marca todas como leídas.
- `PATCH /api/v1/notifications/:id/read` — Marca una notificación como leída.
- `DELETE /api/v1/notifications/read` — Limpia leídas.
- `DELETE /api/v1/notifications/:id` — Elimina notificación.
- `GET /api/v1/notifications/stream` — Stream SSE (`event: connected`, `event: notification`, keepalive 25s, máx. 5 sockets/usuario).
- `POST /api/v1/forms/:id/subscribe` — Suscripción a eventos del formulario.
- `DELETE /api/v1/forms/:id/subscribe` — Desuscripción (funciona incluso tras revocación de acceso).
- `GET /api/v1/forms/:id/subscription` — Consulta estado de suscripción.

## 12. Auditoría y Estadísticas (3)
- `GET /api/v1/audit-logs` — Bitácora con aislamiento estricto por espacio (`ADMIN` / `MANAGER` humano).
- `GET /api/v1/audit-logs/export` — Exportación CSV/XLSX sanitizada (`ADMIN` / `MANAGER` humano).
- `GET /api/v1/stats/storage` — Métricas agregadas de BD y escaneo de disco cacheado 30s (`ADMIN` / `MANAGER`).
