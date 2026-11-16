import type { NextRequest } from 'next/server';
import { handleInsuranceRequest } from '@/modules/insurance/insurance.controller';

export const dynamic='force-dynamic';
export const GET=(request:NextRequest)=>handleInsuranceRequest(request);
