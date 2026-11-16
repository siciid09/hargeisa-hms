import { NextRequest } from 'next/server';
import { patientController } from '@/modules/patients/patient.controller';

export async function GET(
  req: NextRequest, 
  { params }: { params: Promise<{ patientId: string }> }
) {
  return patientController.getPatientDetails(req, { params });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ patientId: string }> },
) {
  return patientController.updatePatient(req, { params });
}
