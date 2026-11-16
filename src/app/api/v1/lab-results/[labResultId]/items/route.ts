import { NextRequest } from 'next/server';

import {
  createLabResultItemHandler,
  searchLabResultItemsHandler,
} from '@/modules/lab-result-items/lab-result-item.controller';

interface RouteContext {
  params: Promise<{
    labResultId: string;
  }>;
}

export async function POST(
  req: NextRequest,
  context: RouteContext
) {
  const {
    labResultId,
  } = await context.params;

  const body =
    await req.json();

  const requestWithParent =
    new NextRequest(
      req.url,
      {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify({
          ...body,
          labResultId,
        }),
      }
    );

  return createLabResultItemHandler(
    requestWithParent
  );
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    labResultId,
  } = await context.params;

  const url =
    new URL(req.url);

  url.searchParams.set(
    'labResultId',
    labResultId
  );

  const requestWithParent =
    new NextRequest(
      url,
      {
        method: 'GET',
        headers: req.headers,
      }
    );

  return searchLabResultItemsHandler(
    requestWithParent
  );
}