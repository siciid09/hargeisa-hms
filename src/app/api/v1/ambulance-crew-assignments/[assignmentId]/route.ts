import type { NextRequest } from 'next/server';
import { ambulanceCrewAssignmentHandler } from '@/modules/ambulance/ambulance.controller';
export async function PATCH(req: NextRequest, context: RouteContext<'/api/v1/ambulance-crew-assignments/[assignmentId]'>) { return ambulanceCrewAssignmentHandler(req, (await context.params).assignmentId); }
