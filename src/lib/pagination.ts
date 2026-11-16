import { NextRequest } from 'next/server';

export interface PaginationParams {
  limit: number;
  offset: number;
  page: number;
}

/**
 * Extracts pagination parameters from a Next.js request URL.
 * Defaults to page 1 and limit 20.
 */
export function getPaginationParams(req: NextRequest): PaginationParams {
  const { searchParams } = new URL(req.url);
  
  const pageParam = searchParams.get('page');
  const limitParam = searchParams.get('limit');

  const page = pageParam ? Math.max(1, parseInt(pageParam, 10)) : 1;
  // Default to 20 items, max out at 100 per request for performance
  const limit = limitParam ? Math.min(100, Math.max(1, parseInt(limitParam, 10))) : 20;
  
  const offset = (page - 1) * limit;

  return { limit, offset, page };
}

/**
 * Helper to build the paginated meta response object
 */
export function buildPaginatedMeta(
  totalRecords: number,
  page: number,
  limit: number
) {
  return {
    total: totalRecords,
    page,
    limit,
    totalPages: Math.ceil(totalRecords / limit),
  };
}