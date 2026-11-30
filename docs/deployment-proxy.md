# Guía de Despliegue detrás de Proxy Inverso (Apache2 y Dokploy / Traefik)

Este backend v2 está diseñado para operar detrás de **Apache2**, **Dokploy / Traefik** o **Nginx** sin cambios de código, ajustando únicamente variables de entorno.

---

## 1. Variables de Entorno Clave en Producción

```env
NODE_ENV=production
DB_DRIVER=prisma
PORT=8080
HOST=0.0.0.0
PUBLIC_BASE_URL=https://api.tudominio.gob.ve

# Proxy inverso (1 salto para Apache2 directo o Traefik; 2 si hay Cloudflare + Apache2)
TRUST_PROXY=1

# Cookies HttpOnly de Refresh Token:
# - 'strict' si frontend y API comparten exactamente el mismo sitio/dominio
# - 'lax' si son subdominios hermanos (ej. app.dominio.com -> api.dominio.com)
# - 'none' si son dominios completamente distintos (OBLIGATORIO HTTPS)
COOKIE_SAME_SITE=strict

# CORS explícito (en producción localhost y *.sslip.io quedan bloqueados por defecto)
CORS_ALLOWED_ORIGINS=https://panel.tudominio.gob.ve,https://analista.tudominio.gob.ve
CORS_ALLOW_SSLIP=false

# Secretos fuertes obligatorios (valores por defecto bloquean el arranque en producción)
JWT_SECRET=<generar-64-chars-random>
API_KEY_PEPPER=<generar-64-chars-random>
ADMIN_PASSWORD=<clave-fuerte-admin>
AI_MANAGER_PASSWORD=<clave-fuerte-ai>
```

---

## 2. Configuración Recomendada para Apache2 (Reverse Proxy + SSE + Subidas 50 MB)

Habilitar módulos requeridos:

```bash
sudo a2enmod proxy proxy_http headers rewrite ssl
sudo systemctl reload apache2
```

VirtualHost HTTPS (`/etc/apache2/sites-available/monolith-api.conf`):

```apache
<VirtualHost *:443>
    ServerName api.tudominio.gob.ve

    SSLEngine on
    SSLCertificateFile /etc/letsencrypt/live/api.tudominio.gob.ve/fullchain.pem
    SSLCertificateKeyFile /etc/letsencrypt/live/api.tudominio.gob.ve/privkey.pem

    # Permitir subidas multipart de PDFs hasta 50 MB + overhead (~100 MB)
    LimitRequestBody 104857600
    ProxyTimeout 120

    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto "https"
    RequestHeader set X-Forwarded-Port "443"

    # Stream SSE en tiempo real SIN buffering (vital para /api/v1/notifications/stream)
    <Location "/api/v1/notifications/stream">
        ProxyPass http://127.0.0.1:8080/api/v1/notifications/stream flushpackets=on keepalive=on timeout=3600
        ProxyPassReverse http://127.0.0.1:8080/api/v1/notifications/stream
        SetEnv no-gzip 1
        SetEnv proxy-nokeepalive 0
    </Location>

    # Resto de endpoints REST y capability URLs (/i/, /t/, /p/)
    ProxyPass / http://127.0.0.1:8080/ flushpackets=on
    ProxyPassReverse / http://127.0.0.1:8080/
</VirtualHost>
```

> [!IMPORTANT]
> - `ProxyPreserveHost On` y `X-Forwarded-Proto "https"` aseguran que Fastify reconozca la IP real del cliente (rate-limiting y `audit_logs.ip_address`) y el esquema HTTPS.
> - `flushpackets=on` + `SetEnv no-gzip 1` en `/api/v1/notifications/stream` evita que Apache2 acumule los eventos SSE en buffer y rompa las notificaciones en vivo en `gestor-multimedia` y `ruralidad/web-analista`.

---

## 3. Cutover Seguro sobre Base de Datos Viva (Dokploy o Servidor Propio)

Si ya existe una base de datos PostgreSQL de v1 con datos en producción (sin tabla `_prisma_migrations`), **NO** ejecutes `prisma migrate dev` ni `db push --force-reset`. Sigue estos 3 pasos:

1. **Backup obligatorio antes del despliegue:**
   ```bash
   pg_dump "$DATABASE_URL" > backup_pre_v2_$(date +%F_%H%M).sql
   ```
2. **Ejecutar el cutover idempotente:**
   ```bash
   npm run db:cutover
   ```
   El script automáticamente:
   - Detecta si la BD ya tiene tablas de v1 sin `_prisma_migrations` y marca `20261129000001_v1_baseline` como aplicada (previniendo el error `P3005`).
   - Aplica la migración aditiva `20261129000002_add_refresh_tokens` (`prisma migrate deploy`).
   - Alinea dueños de subcarpetas al dueño raíz del árbol, adopta activos huérfanos (`folderId: null`), desactiva la clave dev si `NODE_ENV=production` y poda suscripciones obsoletas sin acceso.
3. **Levantar la aplicación v2:**
   ```bash
   npm start
   ```
   Verificar `GET /health` -> `200 { "status": "ok", "database": { "status": "connected", "driver": "prisma" } }`.
