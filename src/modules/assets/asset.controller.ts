import { NextRequest } from 'next/server';
import { getAuthorizationContext, requirePermission } from '@/lib/authorization';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import {
  equipmentAction, findEquipmentScope, getEquipment, listEquipment, registerEquipment, updateEquipment,
} from '@/modules/equipment-maintenance/equipment-maintenance.service';
import { equipmentActionSchema, listEquipmentSchema, registerEquipmentSchema } from '@/modules/equipment-maintenance/equipment-maintenance.validation';

function validation<T>(schema: {safeParse(value:unknown):{success:true;data:T}|{success:false;error:{flatten():unknown}}}, value:unknown, message:string):T { const parsed=schema.safeParse(value); if(!parsed.success) throw new ValidationError(message,parsed.error.flatten()); return parsed.data; }
function header(req:NextRequest){return req.headers.get('Idempotency-Key');}

export async function createAssetHandler(req:NextRequest){
  try{
    await getAuthorizationContext(req);
    const body=validation(registerEquipmentSchema,await req.json(),'Invalid equipment registration data.');
    const auth=await requirePermission(req,PERMISSIONS.ASSETS.CREATE,{facilityId:body.facilityId,departmentId:body.departmentId});
    return successResponse(await registerEquipment(auth,body,header(req)),201);
  }catch(error){return errorResponse(error);}
}

export async function searchAssetsHandler(req:NextRequest){
  try{
    await getAuthorizationContext(req);
    const url=new URL(req.url);const raw=Object.fromEntries(url.searchParams.entries());
    const input=validation(listEquipmentSchema,raw,'Invalid equipment filters.');
    const auth=await requirePermission(req,PERMISSIONS.ASSETS.READ,{facilityId:input.facilityId,departmentId:input.departmentId});
    return successResponse(await listEquipment(auth,input));
  }catch(error){return errorResponse(error);}
}

export async function getAssetHandler(req:NextRequest,assetId:string){
  try{
    const base=await getAuthorizationContext(req);
    const scope=await findEquipmentScope(base.organizationId,assetId);
    const auth=await requirePermission(req,PERMISSIONS.ASSETS.READ,{facilityId:scope.facility_id,departmentId:scope.department_id});
    return successResponse(await getEquipment(auth,assetId));
  }catch(error){return errorResponse(error);}
}

export async function updateAssetHandler(req:NextRequest,assetId:string){
  try{
    const base=await getAuthorizationContext(req);
    const scope=await findEquipmentScope(base.organizationId,assetId);
    const auth=await requirePermission(req,PERMISSIONS.ASSETS.UPDATE,{facilityId:scope.facility_id,departmentId:scope.department_id});
    return successResponse(await updateEquipment(auth,assetId,await req.json(),header(req)));
  }catch(error){return errorResponse(error);}
}

export async function equipmentActionHandler(req:NextRequest,assetId:string,action:string){
  try{
    const context=await getAuthorizationContext(req);
    const body=validation(equipmentActionSchema,await req.json(),'Invalid equipment action data.');
    const basePermission=action==='decommission'||action==='dispose'?PERMISSIONS.ASSETS.DECOMMISSION:action==='return_to_service'?PERMISSIONS.ASSET_MAINTENANCE.VERIFY:PERMISSIONS.ASSETS.UPDATE;
    const scope=await findEquipmentScope(context.organizationId,assetId);
    const auth=await requirePermission(req,basePermission,{facilityId:scope.facility_id,departmentId:scope.department_id});
    if((action==='relocate'||action==='reconcile')&&body.facilityId&&body.departmentId) await requirePermission(req,basePermission,{facilityId:body.facilityId,departmentId:body.departmentId});
    return successResponse(await equipmentAction(auth,assetId,action,body,header(req)));
  }catch(error){return errorResponse(error);}
}
