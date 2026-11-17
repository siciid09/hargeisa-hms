import type { NextRequest } from 'next/server';

import { retractDocumentHandler } from '@/modules/documents/documents';

// POST /api/v1/documents/{documentId}/actions/retract
export async function POST(req: NextRequest, { params }: { params: Promise<{ documentId: string; action: string }> }) {
  const { documentId, action } = await params;
  return retractDocumentHandler(req, { documentId, action });
}
