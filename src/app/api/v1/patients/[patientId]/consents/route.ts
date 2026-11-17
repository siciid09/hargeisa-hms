import type { NextRequest } from 'next/server';

import { listConsentsHandler, recordConsentHandler } from '@/modules/consents/consents';

export async function GET(req: NextRequest, { params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  return listConsentsHandler(req, { patientId });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  return recordConsentHandler(req, { patientId });
}
