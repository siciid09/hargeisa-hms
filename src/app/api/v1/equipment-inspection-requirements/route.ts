import { NextRequest } from 'next/server';
import { createInspectionRequirementHandler, listInspectionRequirementsHandler } from '@/modules/equipment-maintenance/equipment-configuration.controller';

export async function GET(req:NextRequest){return listInspectionRequirementsHandler(req);}
export async function POST(req:NextRequest){return createInspectionRequirementHandler(req);}
