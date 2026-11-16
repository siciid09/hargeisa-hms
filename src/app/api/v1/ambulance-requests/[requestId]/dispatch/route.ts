import type { NextRequest } from 'next/server';
import { ambulanceDispatchHandler } from '@/modules/ambulance/ambulance.controller';
export async function POST(req: NextRequest, context: RouteContext<'/api/v1/ambulance-requests/[requestId]/dispatch'>) { return ambulanceDispatchHandler(req, (await context.params).requestId); }
