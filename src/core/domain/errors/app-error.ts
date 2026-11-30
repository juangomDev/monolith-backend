export interface InvalidParam {
  name: string;
  reason: string;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  instance?: string;
  invalidParams?: InvalidParam[];
}

const STATUS_TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

export function getHttpStatusTitle(status: number): string {
  return STATUS_TITLES[status] ?? 'Error';
}

export class AppError extends Error {
  public readonly status: number;
  public readonly detail: string;
  public readonly code: string;
  public readonly invalidParams?: InvalidParam[];

  constructor(
    status: number,
    detail: string,
    code = 'INTERNAL_ERROR',
    invalidParams?: InvalidParam[]
  ) {
    super(detail);
    this.name = 'AppError';
    this.status = status;
    this.detail = detail;
    this.code = code;
    this.invalidParams = invalidParams;
    Object.setPrototypeOf(this, AppError.prototype);
  }

  public toProblemDetails(instance?: string): ProblemDetails {
    return {
      type: `https://httpstatuses.com/${this.status}`,
      title: getHttpStatusTitle(this.status),
      status: this.status,
      detail: this.detail,
      code: this.code,
      ...(instance !== undefined ? { instance } : {}),
      invalidParams: this.invalidParams,
    };
  }

  public static badRequest(
    detail: string,
    code = 'BAD_REQUEST',
    invalidParams?: InvalidParam[]
  ): AppError {
    return new AppError(400, detail, code, invalidParams);
  }

  public static unauthorized(detail: string, code = 'UNAUTHORIZED'): AppError {
    return new AppError(401, detail, code);
  }

  public static forbidden(detail: string, code = 'FORBIDDEN'): AppError {
    return new AppError(403, detail, code);
  }

  public static notFound(detail: string, code = 'NOT_FOUND'): AppError {
    return new AppError(404, detail, code);
  }

  public static conflict(detail: string, code = 'CONFLICT'): AppError {
    return new AppError(409, detail, code);
  }

  public static payloadTooLarge(detail: string, code = 'PAYLOAD_TOO_LARGE'): AppError {
    return new AppError(413, detail, code);
  }

  public static unprocessable(
    detail: string,
    code = 'UNPROCESSABLE_ENTITY',
    invalidParams?: InvalidParam[]
  ): AppError {
    return new AppError(422, detail, code, invalidParams);
  }

  public static tooManyRequests(detail: string, code = 'RATE_LIMIT_EXCEEDED'): AppError {
    return new AppError(429, detail, code);
  }

  public static badGateway(detail: string, code = 'BAD_GATEWAY'): AppError {
    return new AppError(502, detail, code);
  }

  public static internal(detail: string, code = 'INTERNAL_ERROR'): AppError {
    return new AppError(500, detail, code);
  }
}
