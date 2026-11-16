import type { NextRequest } from 'next/server';
import { postNursingMedicationAdministration } from '@/modules/nursing/nursing.controller';

export const POST = (request: NextRequest) => postNursingMedicationAdministration(request);
