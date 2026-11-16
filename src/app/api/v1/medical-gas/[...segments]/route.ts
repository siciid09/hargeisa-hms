import type { NextRequest } from 'next/server';
import { getMedicalGasHandler, patchMedicalGasHandler, postMedicalGasHandler } from '@/modules/medical-gas/medical-gas.controller';

export async function GET(req: NextRequest, context: RouteContext<'/api/v1/medical-gas/[...segments]'>) {
  return getMedicalGasHandler(req, (await context.params).segments);
}

export async function POST(req: NextRequest, context: RouteContext<'/api/v1/medical-gas/[...segments]'>) {
  return postMedicalGasHandler(req, (await context.params).segments);
}

export async function PATCH(req: NextRequest, context: RouteContext<'/api/v1/medical-gas/[...segments]'>) {
  return patchMedicalGasHandler(req, (await context.params).segments);
}
