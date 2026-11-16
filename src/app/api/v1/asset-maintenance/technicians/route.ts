import { NextRequest } from 'next/server';
import { listMaintenanceTechniciansHandler } from '@/modules/equipment-maintenance/equipment-configuration.controller';

export async function GET(req:NextRequest){return listMaintenanceTechniciansHandler(req);}
