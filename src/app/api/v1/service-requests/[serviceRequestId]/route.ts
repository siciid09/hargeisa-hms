import { NextRequest } from 'next/server';

import {
  getServiceRequestHandler,
  updateServiceRequestHandler,
  deleteServiceRequestHandler,
} from '@/modules/service-requests/service-request.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      serviceRequestId: string;
    }>;
  }
) {
  const {
    serviceRequestId,
  } = await params;

  return getServiceRequestHandler(
    req,
    {
      serviceRequestId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      serviceRequestId: string;
    }>;
  }
) {
  const {
    serviceRequestId,
  } = await params;

  return updateServiceRequestHandler(
    req,
    {
      serviceRequestId,
    }
  );
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      serviceRequestId: string;
    }>;
  }
) {
  const {
    serviceRequestId,
  } = await params;

  return deleteServiceRequestHandler(
    req,
    {
      serviceRequestId,
    }
  );
}