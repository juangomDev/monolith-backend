import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/core/domain/errors/app-error.js';

describe('Core Domain: AppError y ProblemDetails RFC 7807', () => {
  it('instancia AppError con status, detail, code e invalidParams', () => {
    const err = new AppError(400, 'Datos inválidos', 'VALIDATION_ERROR', [
      { name: 'name', reason: 'Mínimo 2 caracteres' },
    ]);

    assert.ok(err instanceof Error);
    assert.strictEqual(err.name, 'AppError');
    assert.strictEqual(err.status, 400);
    assert.strictEqual(err.detail, 'Datos inválidos');
    assert.strictEqual(err.code, 'VALIDATION_ERROR');
    assert.deepStrictEqual(err.invalidParams, [{ name: 'name', reason: 'Mínimo 2 caracteres' }]);
  });

  it('usa INTERNAL_ERROR como código por defecto y serializa RFC 7807', () => {
    const err = new AppError(500, 'Fallo interno');
    const problem = err.toProblemDetails('/api/v1/folders');

    assert.deepStrictEqual(problem, {
      type: 'https://httpstatuses.com/500',
      title: 'Internal Server Error',
      status: 500,
      detail: 'Fallo interno',
      code: 'INTERNAL_ERROR',
      instance: '/api/v1/folders',
      invalidParams: undefined,
    });
  });

  it('expone helpers semánticos con títulos HTTP estándar', () => {
    const err = AppError.forbidden('Sin permiso');
    assert.strictEqual(err.status, 403);
    assert.strictEqual(err.code, 'FORBIDDEN');
    assert.strictEqual(err.toProblemDetails('/x').title, 'Forbidden');

    const notFound = AppError.notFound('No existe', 'FOLDER_NOT_FOUND');
    assert.strictEqual(notFound.status, 404);
    assert.strictEqual(notFound.code, 'FOLDER_NOT_FOUND');
    assert.strictEqual(notFound.toProblemDetails().title, 'Not Found');
  });
});
