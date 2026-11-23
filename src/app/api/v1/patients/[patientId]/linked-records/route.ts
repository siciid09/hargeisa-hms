import { NextRequest } from 'next/server';
import { patientController } from '@/modules/patients/patient.controller';

/** M1: temporary (unidentified emergency) records that were linked to this patient. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ patientId: string }> }) {
  return patientController.getLinkedRecords(req, { params });
}
