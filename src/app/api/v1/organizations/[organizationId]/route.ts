import { NextRequest } from 'next/server';

import {
  getCurrentOrganizationHandler,
  getOrganizationHandler,
  updateCurrentOrganizationHandler,
  updateOrganizationHandler,
} from '@/modules/organizations/organization.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      organizationId: string;
    }>;
  }
) {
  const {
    organizationId,
  } = await params;

  if (organizationId === 'current') {
    return getCurrentOrganizationHandler(req);
  }

  return getOrganizationHandler(
    req,
    {
      organizationId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      organizationId: string;
    }>;
  }
) {
  const {
    organizationId,
  } = await params;

  if (organizationId === 'current') {
    return updateCurrentOrganizationHandler(req);
  }

  return updateOrganizationHandler(
    req,
    {
      organizationId,
    }
  );
}
