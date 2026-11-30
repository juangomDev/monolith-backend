const VALID_NEGATIVE_NUMBER_REGEX = /^-\d+(\.\d+)?$/;
const DANGEROUS_START_REGEX = /^[=+\-@\t\r]/;

export function sanitizeFormulaCell<T>(value: T): T | string {
  if (typeof value !== 'string') {
    return value;
  }

  if (value.length === 0) {
    return value;
  }

  if (VALID_NEGATIVE_NUMBER_REGEX.test(value)) {
    return value;
  }

  const trimmedStart = value.trimStart();
  if (
    DANGEROUS_START_REGEX.test(value) ||
    (trimmedStart.length > 0 && DANGEROUS_START_REGEX.test(trimmedStart))
  ) {
    return `'${value}`;
  }

  return value;
}

export function sanitizeRecordForExport(
  record: Record<string, unknown>
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(record)) {
    output[key] = sanitizeFormulaCell(val);
  }
  return output;
}
