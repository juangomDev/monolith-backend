---
trigger: always_on
---

# Regla de Arquitectura Limpia y Límites de Capa (`monolith-backend` v2)

1. **Estructura Hexagonal por Módulo:** todo módulo bajo `src/modules/<nombre>/` se divide estrictamente en `domain/`, `application/`, `infrastructure/` y `presentation/`.
2. **Inversión de Dependencias:**
   - `domain/` y `application/` NO importan `@prisma/client`, `fastify`, `node:fs` ni adaptadores de `infrastructure/`.
   - `presentation/` solo parsea entrada HTTP (`parseOrThrow`) y llama casos de uso de `application/`.
   - Todo repositorio nuevo debe implementar su puerto en versión `Prisma*Repository` y `InMemory*Repository` y registrarse en `src/infrastructure/container/create-repositories.ts`.
3. **Límite de 300 Líneas (`<= 300` LOC):** ningún archivo manual en `src/` puede superar 300 líneas. Descomponer en helpers o calculadores puros antes de exceder 280 líneas.
4. **Cero Singletons Mutables:** toda caché, bus de eventos o gestor SSE se instancia dentro de `createContainer()` y se limpia en `dispose()`.
5. **Imports ESM:** toda importación relativa en TypeScript debe incluir la extensión `.js`.
