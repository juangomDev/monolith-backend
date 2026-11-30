import type { FastifySchema } from 'fastify';
import { standardErrorResponses, securityDualAuth } from '../../shared/schemas.js';

const reportPeriodQuerySchema = {
  type: 'object',
  properties: {
    periodType: {
      type: 'string',
      enum: ['month', 'year'],
      default: 'month',
      description: 'Tipo de corte temporal: mensual (month) o anual (year)',
    },
    period: {
      type: 'string',
      description: 'Período en formato YYYY-MM (mensual) o YYYY (anual). Por defecto mes/año UTC actual.',
    },
  },
};

export const getFormsReportsOverviewRouteSchema: FastifySchema = {
  tags: ['Forms'],
  summary: 'Consolidado analítico mensual o anual de todos los formularios visibles',
  description:
    'Exclusivo para ADMIN y MANAGER. Devuelve totales globales, comparativa por formulario y ranking consolidado de colaboradores con foto exacta al cierre para períodos cerrados o tiempo real en el período en curso.',
  security: securityDualAuth,
  querystring: reportPeriodQuerySchema,
  response: {
    200: {
      description: 'Resumen consolidado de reportes de formularios',
      type: 'object',
      additionalProperties: true,
    },
    400: standardErrorResponses[400],
    401: standardErrorResponses[401],
    403: standardErrorResponses[403],
  },
};

export const getFormReportRouteSchema: FastifySchema = {
  tags: ['Forms'],
  summary: 'Reporte analítico verboso mensual o anual de un formulario individual',
  description:
    'Exclusivo para ADMIN y MANAGER con acceso READ a la carpeta del formulario. Incluye narrativa ejecutiva, KPIs con deltas, evolución temporal, productividad por colaborador, SLA, rezagos y perfilado automático de procedencia y campos del formulario.',
  security: securityDualAuth,
  params: {
    type: 'object',
    required: ['id'],
    properties: {
      id: { type: 'string', description: 'UUID o slug del formulario' },
    },
  },
  querystring: reportPeriodQuerySchema,
  response: {
    200: {
      description: 'Reporte analítico completo del formulario',
      type: 'object',
      additionalProperties: true,
    },
    400: standardErrorResponses[400],
    401: standardErrorResponses[401],
    403: standardErrorResponses[403],
    404: standardErrorResponses[404],
  },
};
