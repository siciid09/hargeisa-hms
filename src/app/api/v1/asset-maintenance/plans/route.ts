import { NextRequest } from 'next/server';
import { createMaintenancePlanHandler, listMaintenancePlansHandler } from '@/modules/equipment-maintenance/equipment-configuration.controller';

export async function GET(req:NextRequest){return listMaintenancePlansHandler(req);}
export async function POST(req:NextRequest){return createMaintenancePlanHandler(req);}
