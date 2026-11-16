import { NextRequest } from 'next/server';
import { createEquipmentInspectionHandler, listEquipmentInspectionsHandler } from '@/modules/equipment-maintenance/equipment-configuration.controller';

export async function GET(req:NextRequest){return listEquipmentInspectionsHandler(req);}
export async function POST(req:NextRequest){return createEquipmentInspectionHandler(req);}
