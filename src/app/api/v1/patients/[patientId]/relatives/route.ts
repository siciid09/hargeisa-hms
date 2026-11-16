import { NextRequest } from 'next/server';
import { patientController } from '@/modules/patients/patient.controller';

export async function GET(
  req: NextRequest, 
  { params }: { params: Promise<{ patientId: string }> }
) {
  return patientController.getRelatedPeople(req, { params });
}

export async function POST(
  req: NextRequest, 
  { params }: { params: Promise<{ patientId: string }> }
) {
  return patientController.addRelatedPerson(req, { params });
}