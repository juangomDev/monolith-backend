export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

export function normalizePagination(
  page = 1,
  limit = 20,
  maxLimit = 100
): PaginationParams {
  const safePage = Math.max(1, Math.floor(Number.isFinite(page) ? page : 1));
  const safeLimit = Math.min(
    maxLimit,
    Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 20))
  );

  return {
    page: safePage,
    limit: safeLimit,
    skip: (safePage - 1) * safeLimit,
  };
}

export function buildPaginationMeta(
  total: number,
  page: number,
  limit: number
): PaginationMeta {
  return {
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / Math.max(1, limit))),
  };
}
