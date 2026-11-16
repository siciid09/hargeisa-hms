import { NextRequest } from 'next/server';
import { patientController } from '@/modules/patients/patient.controller';

export async function GET(req: NextRequest) {
  return patientController.searchPatients(req);
}