import type { NextRequest } from 'next/server';

import { listDocumentsHandler, uploadDocumentHandler } from '@/modules/documents/documents';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, { params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  return listDocumentsHandler(req, { patientId });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  return uploadDocumentHandler(req, { patientId });
}
