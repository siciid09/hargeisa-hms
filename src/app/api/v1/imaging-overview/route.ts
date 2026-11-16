import { NextRequest } from 'next/server';
import { imagingOverviewHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

export function GET(req: NextRequest) {
  return imagingOverviewHandler(req);
}
