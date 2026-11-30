# Guía de Integración Frontend (`gestor-multimedia` y `ruralidad`)

## 1. Arranque Local Rápido sin Base de Datos
Para desarrollar o probar el frontend localmente sin instalar PostgreSQL:

```bash
cd monolith-backend
npm run dev:memory
```

- Servidor escuchando en `http://localhost:8080` (`GET /health` -> `database.driver: "memory"`).
- Credenciales iniciales efímeras: `admin` / `AdminPass123!`, `ai_manager` / `AiManagerPass123!`.
- API Key de desarrollo (solo activa fuera de producción): `mk_live_dev_test_api_key_12345`.
- Almacenamiento temporal local aislado en `./storage-local-dev/`.

## 2. Sesión y Rotación de Refresh Tokens
- `POST /api/v1/auth/login` retorna `{ token, user }` y fija la cookie HttpOnly `refreshToken` en `/api/v1/auth`.
- Enviar siempre `credentials: 'include'` en `/api/v1/auth/login`, `/api/v1/auth/refresh` y `/api/v1/auth/logout`.
- **Rotación segura:** `/api/v1/auth/refresh` rota el refresh token en cada llamada y tolera carreras multi-pestaña durante 10 segundos. Si se detecta reuso malicioso posterior, devuelve `401 SESSION_REVOKED` y el cliente debe redirigir al login.
- Detrás de Apache2 en subdominios hermanos, configurar `COOKIE_SAME_SITE=lax` (o `none` con HTTPS si son dominios distintos) y `TRUST_PROXY=1`.

## 3. Contratos Clave Preservados
- **Explorador de carpetas (`GET /api/v1/folders/tree`):** cada nodo expone `myPermission` (`ADMIN | EDIT | READ`), `isSystem`, `isPrivate`, `isShared`, `itemCount`, `owner` y `children`. Nivel 3 no admite tipo `CONTAINER`.
- **Bandeja de formularios:** `GET /api/v1/forms/:id/entries` admite hasta `limit=200`.
- **Tablas vivas y catálogos (`ruralidad`):** `GET /t/:short_code?format=rows&father=...&select=...&limit=5000&_ts=...` ignora `_ts` y devuelve el arreglo JSON filtrado directamente sin requerir JWT.
- **Reportes analíticos:** `GET /api/v1/forms/reports/overview` y `GET /api/v1/forms/:id/report` devuelven `schemaVersion: 1` (solo `ADMIN` y `MANAGER`).
- **SSE en tiempo real:** `GET /api/v1/notifications/stream` emite `event: connected` y `event: notification` (requiere JWT humano; bloquea `X-API-Key`).
