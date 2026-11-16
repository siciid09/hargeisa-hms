import { NextRequest } from 'next/server';

import {
  createOrganizationHandler,
  searchOrganizationsHandler,
} from '@/modules/organizations/organization.controller';

export async function GET(
  req: NextRequest
) {
  return searchOrganizationsHandler(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createOrganizationHandler(
    req
  );
}