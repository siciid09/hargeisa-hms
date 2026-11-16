import { NextRequest } from 'next/server';

import {
  createDischargeHandler,
  getDischargeByAdmissionHandler,
} from '@/modules/discharges/discharge.controller';

type RouteContext = { params: Promise<{ admissionId: string }> };

export async function GET(
  req: NextRequest,
  { params }: RouteContext
) {
  const { admissionId } = await params;
  return getDischargeByAdmissionHandler(req, admissionId);
}

export async function POST(
  req: NextRequest,
  { params }: RouteContext
) {
  const { admissionId } = await params;
  return createDischargeHandler(req, admissionId);
}
