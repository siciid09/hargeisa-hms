import type { NextRequest } from 'next/server';
import { registerNewbornAsPatientHandler } from '@/modules/newborns/newborn-registration';

// POST /api/v1/newborns/{newbornId}/register-patient - the baby gets their own record, linked to the mother (M7).
export async function POST(req: NextRequest, { params }: { params: Promise<{ newbornId: string }> }) {
  const { newbornId } = await params;
  return registerNewbornAsPatientHandler(req, newbornId);
}
