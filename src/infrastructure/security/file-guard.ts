import { fileTypeFromBuffer } from 'file-type';
import { AppError } from '../../core/domain/errors/app-error.js';

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);

const SVG_DANGEROUS_PATTERNS = [
  /<script\b/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
  /\bon[a-z]+\s*=/i,
  /<foreignobject\b/i,
  /<iframe\b/i,
  /<object\b/i,
  /<embed\b/i,
];

const PDF_MALICIOUS_PATTERNS = [
  /\/JavaScript\b/i,
  /\/JS\b/i,
  /\/Launch\b/i,
  /\/SubmitForm\b/i,
  /\/ImportData\b/i,
];

export interface DetectedFileType {
  mime: string;
  ext: string;
}

export async function validateImageBuffer(buffer: Buffer): Promise<DetectedFileType> {
  if (buffer.length === 0) {
    throw AppError.badRequest('El archivo de imagen está vacío.', 'EMPTY_FILE');
  }

  const headText = buffer.subarray(0, 2048).toString('utf8').trimStart();
  const looksLikeSvg =
    headText.includes('<svg') &&
    (headText.startsWith('<?xml') ||
      headText.startsWith('<svg') ||
      headText.includes('xmlns="http://www.w3.org/2000/svg"'));

  if (looksLikeSvg) {
    if (buffer.includes(0x00)) {
      throw new AppError(
        415,
        'El archivo SVG contiene bytes binarios nulos no permitidos.',
        'UNSUPPORTED_MEDIA_TYPE'
      );
    }

    const fullSvgText = buffer.toString('utf8');
    for (const pattern of SVG_DANGEROUS_PATTERNS) {
      if (pattern.test(fullSvgText)) {
        throw AppError.badRequest(
          'El archivo SVG contiene scripts o eventos ejecutables no permitidos.',
          'MALICIOUS_PAYLOAD'
        );
      }
    }

    return { mime: 'image/svg+xml', ext: 'svg' };
  }

  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !ALLOWED_IMAGE_MIMES.has(detected.mime)) {
    throw new AppError(
      415,
      `Tipo de imagen no permitido. Detectado: ${detected?.mime ?? 'desconocido'}.`,
      'UNSUPPORTED_MEDIA_TYPE'
    );
  }

  return { mime: detected.mime, ext: detected.ext === 'jpeg' ? 'jpg' : detected.ext };
}

export async function validatePdfBuffer(buffer: Buffer): Promise<DetectedFileType> {
  if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new AppError(
      415,
      'Cabecera o magic bytes de PDF inválidos (%PDF- esperado).',
      'UNSUPPORTED_MEDIA_TYPE'
    );
  }

  const latin1 = buffer.toString('latin1');
  for (const pattern of PDF_MALICIOUS_PATTERNS) {
    if (pattern.test(latin1)) {
      throw AppError.badRequest(
        'El archivo PDF contiene scripts ejecutables o acciones dinámicas no permitidas.',
        'MALICIOUS_PAYLOAD'
      );
    }
  }

  return { mime: 'application/pdf', ext: 'pdf' };
}

export async function validateTableBuffer(
  buffer: Buffer,
  declaredExt: '.csv' | '.xlsx' | '.json'
): Promise<DetectedFileType> {
  if (buffer.length === 0) {
    throw AppError.badRequest('El archivo de tabla está vacío.', 'EMPTY_FILE');
  }

  const detected = await fileTypeFromBuffer(buffer);

  if (declaredExt === '.xlsx') {
    const isOpenXmlZip =
      detected &&
      (detected.mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
        detected.mime === 'application/zip' ||
        detected.ext === 'xlsx' ||
        detected.ext === 'zip');

    if (!isOpenXmlZip) {
      throw new AppError(
        415,
        `Contenido no válido para archivo Excel (.xlsx). Detectado: ${detected?.mime ?? 'desconocido'}.`,
        'UNSUPPORTED_MEDIA_TYPE'
      );
    }

    return {
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: 'xlsx',
    };
  }

  if (detected) {
    throw new AppError(
      415,
      `El archivo ${declaredExt} contiene una firma binaria no permitida: ${detected.mime}.`,
      'UNSUPPORTED_MEDIA_TYPE'
    );
  }

  if (buffer.subarray(0, 4096).includes(0x00)) {
    throw new AppError(
      415,
      `El archivo ${declaredExt} contiene datos binarios no permitidos.`,
      'UNSUPPORTED_MEDIA_TYPE'
    );
  }

  const preview = buffer.subarray(0, 2048).toString('utf8').trimStart().toLowerCase();
  if (
    preview.startsWith('<?php') ||
    preview.startsWith('<script') ||
    preview.startsWith('#!/bin/')
  ) {
    throw new AppError(
      415,
      `El archivo ${declaredExt} contiene código o scripts ejecutables no permitidos.`,
      'UNSUPPORTED_MEDIA_TYPE'
    );
  }

  return declaredExt === '.json'
    ? { mime: 'application/json', ext: 'json' }
    : { mime: 'text/csv', ext: 'csv' };
}
