# Diseño Técnico — Eliminación del prefijo `/api/v1` en `monolith-backend` y alineación 1:1 de clientes (Enfoque A)

**Fecha:** 2026-12-02  
**Contexto:** [000-default.conf](file:///c:/Users/Windows%2011/Documents/pro-n/E/000-default.conf#L49-L50) ya monta el backend en producción con:
```apache
ProxyPass        /api/v1/ http://127.0.0.1:8080/
ProxyPassReverse /api/v1/ http://127.0.0.1:8080/
```
Al eliminar `/api/v1` de las rutas internas del backend y de los clientes, Apache2 provee el prefijo `/api/v1` una sola vez y las URLs externas quedan limpias (`/api/v1/auth/login`, `/api/v1/forms`, `/api/v1/t/{code}`, `/api/v1/health`) sin doble `/api/v1/api/v1`.

---

## 1. Enfoques Evaluados
- **Enfoque A (Elegido):** eliminar `/api/v1` de las 60 rutas de `monolith-backend` y actualizar los 3 clientes (`gestor-multimedia`, `ruralidad/web-analista`, `ruralidad/plugin` + nuevo ZIP de WordPress + `scripts/`), sin tocar `000-default.conf`.
- **Enfoque B (Descartado):** mantener `/api/v1` en el backend y reescribir `000-default.conf`.

---

## 2. Cambios Planificados

### 2.1 `monolith-backend`
- **Rutas (13 archivos `*.routes.ts`):** quitar el prefijo `/api/v1` de las 60 rutas (`/auth/*`, `/users/*`, `/api-keys/*`, `/folders/*`, `/images/*`, `/tables/*`, `/pdfs/*`, `/forms/*`, `/public/*`, `/notifications/*`, `/chat/*`, `/audit-logs/*`, `/stats/*`).
- **Cookie `refresh_token` (`users.routes.ts`):** usar `path: '/'` para que funcione tanto en local (`http://localhost:8080/auth/refresh`) como detrás de Apache2 (`http://divulgacion.ine.gob.ve/api/v1/auth/refresh`).
- **Referencias internas:** actualizar `ai-llm.provider.ts` y `users.use-cases.ts` si mencionan `/api/v1`.
- **Tests, OpenAPI y docs:** actualizar `tests/**/*.test.ts`, regenerar `openapi.json` (`npm run openapi:export`), y actualizar `ENDPOINTS.md` y `docs/frontend-integration.md`.

### 2.2 `gestor-multimedia`
- Actualizar todos los servicios (`src/services/*.ts`), `src/core/contracts/*`, `src/features/*` y tests (`src/**/*.test.*` y `tests/contracts/backend-v2-contract.test.ts`) para llamar a `/auth/*`, `/folders/*`, `/images/*`, `/tables/*`, `/pdfs/*`, `/forms/*`, `/public/*`, `/notifications/*`, `/chat/*`, `/audit-logs/*`, `/stats/*`, `/users/*`, `/api-keys/*`.
- `VITE_API_BASE_URL` en producción se mantiene en `http://divulgacion.ine.gob.ve/api/v1` (y `http://localhost:8080` en local) sin recortar `/api/v1`.

### 2.3 `ruralidad` (`web-analista`, `plugin` y `scripts`)
- **`web-analista`:** actualizar `apiClient.ts`, `authService.ts`, `notificationsStream.ts`, `ruralidadApi.ts`, `gerenciasService.ts`, `analistasService.ts` y todas sus pruebas (incluyendo `tests/contracts/ruralidad-backend-v2.contract.test.ts`).
- **`plugin/frontend`:** actualizar `submitRequest.ts` (`POST /public/forms/:slug/entries`) y sus pruebas, y re-empaquetar `dist/ruralidad-solicitud.zip` (`npm run package:plugin`).
- **`scripts/`:** actualizar `setup-form.mjs` y `setup-oficio-config.mjs`.

---

## 3. Verificación Obligatoria
1. `monolith-backend`: `npm run build`, `npm test` (**59/59 PASS**), `npm run openapi:export` (0 rutas con `/api/v1`).
2. `gestor-multimedia`: `npm run lint` (0/0), `npm test` (**269/269 PASS**), `npm run test:contract` (**6/6 PASS**), `npm run build`.
3. `ruralidad`: `npm test` (**94/94 PASS**), `npm run test:contract` (**2/2 PASS**), `npm run build` y `npm run package:plugin`.
