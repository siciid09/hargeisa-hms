import { NextRequest } from 'next/server';
import { getAuthorizationContext, requirePermission } from '@/lib/authorization';
import { z } from 'zod';
import { PERMISSIONS } from '@/lib/permission-codes';
import { ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { findEquipmentScope, createInspectionRecord, createInspectionRequirement, createMaintenancePlan, listInspectionRecords, listInspectionRequirements, listMaintenancePlans, listMaintenanceTechnicians } from './equipment-maintenance.service';

function uuid(value:string|null,label:string){const parsed=z.uuid().safeParse(value);if(!parsed.success)throw new ValidationError(`${label} must be a valid UUID.`);return parsed.data;}
function facilityFrom(req:NextRequest){return uuid(new URL(req.url).searchParams.get('facilityId'),'facilityId');}
const key=(req:NextRequest)=>req.headers.get('Idempotency-Key');

export async function listMaintenancePlansHandler(req:NextRequest){try{const facilityId=facilityFrom(req);const auth=await requirePermission(req,PERMISSIONS.ASSET_MAINTENANCE.READ,{facilityId});return successResponse(await listMaintenancePlans(auth,facilityId));}catch(error){return errorResponse(error);}}
export async function createMaintenancePlanHandler(req:NextRequest){try{await getAuthorizationContext(req);const body=await req.json() as {facilityId?:string;departmentId?:string|null};const facilityId=uuid(body.facilityId??null,'facilityId');const departmentId=body.departmentId===undefined||body.departmentId===null?null:uuid(body.departmentId,'departmentId');const auth=await requirePermission(req,PERMISSIONS.ASSET_MAINTENANCE.CONFIGURE,{facilityId,departmentId});return successResponse(await createMaintenancePlan(auth,body,key(req)),201);}catch(error){return errorResponse(error);}}

export async function listInspectionRequirementsHandler(req:NextRequest){try{const facilityId=facilityFrom(req);const auth=await requirePermission(req,PERMISSIONS.ASSETS.READ,{facilityId});return successResponse(await listInspectionRequirements(auth,facilityId));}catch(error){return errorResponse(error);}}
export async function createInspectionRequirementHandler(req:NextRequest){try{await getAuthorizationContext(req);const body=await req.json() as {facilityId?:string};const facilityId=uuid(body.facilityId??null,'facilityId');const auth=await requirePermission(req,PERMISSIONS.ASSET_MAINTENANCE.CONFIGURE,{facilityId});return successResponse(await createInspectionRequirement(auth,body,key(req)),201);}catch(error){return errorResponse(error);}}

export async function listEquipmentInspectionsHandler(req:NextRequest){try{const context=await getAuthorizationContext(req);const assetId=uuid(new URL(req.url).searchParams.get('assetId'),'assetId');const scope=await findEquipmentScope(context.organizationId,assetId);const auth=await requirePermission(req,PERMISSIONS.ASSETS.READ,{facilityId:scope.facility_id,departmentId:scope.department_id});return successResponse(await listInspectionRecords(auth,assetId));}catch(error){return errorResponse(error);}}
export async function createEquipmentInspectionHandler(req:NextRequest){try{const context=await getAuthorizationContext(req);const body=await req.json() as {assetId?:string};const assetId=uuid(body.assetId??null,'assetId');const scope=await findEquipmentScope(context.organizationId,assetId);const auth=await requirePermission(req,PERMISSIONS.ASSETS.UPDATE,{facilityId:scope.facility_id,departmentId:scope.department_id});return successResponse(await createInspectionRecord(auth,body,key(req)),201);}catch(error){return errorResponse(error);}}

export async function listMaintenanceTechniciansHandler(req:NextRequest){try{await getAuthorizationContext(req);const url=new URL(req.url);const facilityId=uuid(url.searchParams.get('facilityId'),'facilityId');const departmentId=uuid(url.searchParams.get('departmentId'),'departmentId');const auth=await requirePermission(req,PERMISSIONS.ASSET_MAINTENANCE.UPDATE,{facilityId,departmentId});return successResponse(await listMaintenanceTechnicians(auth,facilityId,departmentId));}catch(error){return errorResponse(error);}}
