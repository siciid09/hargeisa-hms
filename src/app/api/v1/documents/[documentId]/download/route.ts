import type { NextRequest } from 'next/server';

import { downloadDocumentHandler } from '@/modules/documents/documents';

// Returns a short-lived signed URL; every access is audited.
export async function GET(req: NextRequest, { params }: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await params;
  return downloadDocumentHandler(req, { documentId });
}
