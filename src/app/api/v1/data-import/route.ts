import type { NextRequest } from 'next/server';
import { dataImportHandler } from '@/modules/data-import/data-import';

export const runtime = 'nodejs';
// POST /api/v1/data-import?mode=check|import  (multipart "file": the filled-in Excel template)
export async function POST(req: NextRequest) { return dataImportHandler(req); }
