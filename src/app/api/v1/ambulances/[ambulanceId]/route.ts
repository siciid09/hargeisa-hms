import type { NextRequest } from 'next/server';
import { ambulanceItemHandler } from '@/modules/ambulance/ambulance.controller';
export async function GET(req: NextRequest, context: RouteContext<'/api/v1/ambulances/[ambulanceId]'>) { return ambulanceItemHandler(req, (await context.params).ambulanceId); }
export async function PATCH(req: NextRequest, context: RouteContext<'/api/v1/ambulances/[ambulanceId]'>) { return ambulanceItemHandler(req, (await context.params).ambulanceId); }
