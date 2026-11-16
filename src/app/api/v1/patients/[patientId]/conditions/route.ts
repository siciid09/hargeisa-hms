import { NextRequest } from 'next/server';

import {
  createConditionHandler,
  searchConditionsHandler,
} from '@/modules/conditions/condition.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      patientId: string;
    }>;
  }
) {
  const {
    patientId,
  } = await params;

  return searchConditionsHandler(
    req,
    patientId
  );
}

export async function POST(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      patientId: string;
    }>;
  }
) {
  const {
    patientId,
  } = await params;

  const body =
    await req.json();

  const requestBody =
    new Request(
      req.url,
      {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify({
          ...body,
          patientId,
        }),
      }
    );

  return createConditionHandler(
    requestBody as NextRequest
  );
}