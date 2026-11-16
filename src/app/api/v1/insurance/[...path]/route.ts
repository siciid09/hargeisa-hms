import type { NextRequest } from 'next/server';
import { handleInsuranceRequest } from '@/modules/insurance/insurance.controller';

export const dynamic='force-dynamic';
type Context={params:Promise<{path:string[]}>};
export const GET=(request:NextRequest,context:Context)=>handleInsuranceRequest(request,context);
export const POST=(request:NextRequest,context:Context)=>handleInsuranceRequest(request,context);
export const PATCH=(request:NextRequest,context:Context)=>handleInsuranceRequest(request,context);
