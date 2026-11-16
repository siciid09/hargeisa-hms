import type { NextRequest } from 'next/server';
import { ambulanceTripItemHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest, context: RouteContext<'/api/v1/ambulance-transports/[tripId]'>) { return ambulanceTripItemHandler(req, (await context.params).tripId); }
export async function PATCH(req: NextRequest, context: RouteContext<'/api/v1/ambulance-transports/[tripId]'>) { return ambulanceTripItemHandler(req, (await context.params).tripId); }
