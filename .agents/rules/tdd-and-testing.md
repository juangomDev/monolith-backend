---
trigger: always_on
---

# Regla de TDD y Aislamiento de Pruebas (`monolith-backend` v2)

1. **Ciclo TDD Estricto:** antes de agregar una funcionalidad o corregir un bug, escribir la prueba que falla (RED), comprobar que falla por la razón correcta, escribir el código mínimo para pasarla (GREEN) y refactorizar manteniendo todo en verde.
2. **Aislamiento Total:**
   - `npm test` nunca carga `.env` ni requiere PostgreSQL activo.
   - Toda prueba que escriba archivos en disco debe usar `fs.mkdtemp(path.join(os.tmpdir(), ...))` y limpiar en `after()`. Prohibido escribir en `./storage/`.
   - Toda prueba que levante Fastify (`buildApp`) debe llamar `await app.close()` al finalizar.
3. **Pruebas Reales sin Tautologías:** ejercitar rutas reales con `app.inject()`, `InMemoryDatabase` y `LocalFileStorageAdapter`; evitar mocks que solo validen sus propios retornos.
4. **Comprobación Obligatoria:** antes de dar por cerrada una tarea deben pasar sin errores `npm test` y `npm run build`.
