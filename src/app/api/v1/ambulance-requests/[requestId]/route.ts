import type { NextRequest } from 'next/server';
import { ambulanceRequestItemHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest, context: RouteContext<'/api/v1/ambulance-requests/[requestId]'>) { return ambulanceRequestItemHandler(req, (await context.params).requestId); }
export async function PATCH(req: NextRequest, context: RouteContext<'/api/v1/ambulance-requests/[requestId]'>) { return ambulanceRequestItemHandler(req, (await context.params).requestId); }
