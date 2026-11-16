import { NextRequest } from 'next/server';
import { createEpisodeTriageHandler, listEpisodeTriageHandler } from '@/modules/triage-assessments/triage-assessment.controller';

export async function GET(req: NextRequest, { params }: { params: Promise<{ emergencyEventId: string }> }) {
  return listEpisodeTriageHandler(req, (await params).emergencyEventId);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ emergencyEventId: string }> }) {
  return createEpisodeTriageHandler(req, (await params).emergencyEventId);
}
