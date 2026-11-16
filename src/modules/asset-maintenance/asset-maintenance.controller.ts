import { NextRequest } from 'next/server';
import { getAuthorizationContext, requirePermission } from '@/lib/authorization';
import type { PermissionCode } from '@/lib/permission-codes';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import {
  createWorkOrder, findEquipmentScope, findWorkOrderScope, getWorkOrder, listWorkOrders,
  permissionForWorkOrderAction, updateWorkOrder, workOrderAction,
} from '@/modules/equipment-maintenance/equipment-maintenance.service';
import { createWorkOrderSchema, listWorkOrdersSchema } from '@/modules/equipment-maintenance/equipment-maintenance.validation';
import { ValidationError } from '@/lib/errors';

function validated<T>(schema:{safeParse(value:unknown):{success:true;data:T}|{success:false;error:{flatten():unknown}}},value:unknown,message:string):T{const parsed=schema.safeParse(value);if(!parsed.success)throw new ValidationError(message,parsed.error.flatten());return parsed.data;}
const key=(req:NextRequest)=>req.headers.get('Idempotency-Key');

export async function createAssetMaintenanceHandler(req:NextRequest){
  try{
    const context=await getAuthorizationContext(req);
    const body=validated(createWorkOrderSchema,await req.json(),'Invalid maintenance report.');
    const scope=await findEquipmentScope(context.organizationId,body.assetId);
    const auth=await requirePermission(req,PERMISSIONS.ASSET_MAINTENANCE.CREATE,{facilityId:scope.facility_id,departmentId:scope.department_id});
    return successResponse(await createWorkOrder(auth,body,key(req)),201);
  }catch(error){return errorResponse(error);}
}

export async function searchAssetMaintenanceHandler(req:NextRequest){
  try{
    await getAuthorizationContext(req);
    const input=validated(listWorkOrdersSchema,Object.fromEntries(new URL(req.url).searchParams.entries()),'Invalid maintenance filters.');
    const auth=await requirePermission(req,PERMISSIONS.ASSET_MAINTENANCE.READ,{facilityId:input.facilityId,departmentId:input.departmentId});
    return successResponse(await listWorkOrders(auth,input));
  }catch(error){return errorResponse(error);}
}

export async function getAssetMaintenanceHandler(req:NextRequest,maintenanceId:string){
  try{
    const base=await getAuthorizationContext(req);
    const scope=await findWorkOrderScope(base.organizationId,maintenanceId);
    const auth=await requirePermission(req,PERMISSIONS.ASSET_MAINTENANCE.READ,{facilityId:scope.facility_id,departmentId:scope.department_id});
    return successResponse(await getWorkOrder(auth,maintenanceId));
  }catch(error){return errorResponse(error);}
}

export async function updateAssetMaintenanceHandler(req:NextRequest,maintenanceId:string){
  try{
    const base=await getAuthorizationContext(req);
    const scope=await findWorkOrderScope(base.organizationId,maintenanceId);
    const auth=await requirePermission(req,PERMISSIONS.ASSET_MAINTENANCE.UPDATE,{facilityId:scope.facility_id,departmentId:scope.department_id});
    return successResponse(await updateWorkOrder(auth,maintenanceId,await req.json(),key(req)));
  }catch(error){return errorResponse(error);}
}

export async function assetMaintenanceActionHandler(req:NextRequest,maintenanceId:string,action:string){
  try{
    const context=await getAuthorizationContext(req);
    const permission=permissionForWorkOrderAction(action) as PermissionCode;
    const scope=await findWorkOrderScope(context.organizationId,maintenanceId);
    const auth=await requirePermission(req,permission,{facilityId:scope.facility_id,departmentId:scope.department_id});
    return successResponse(await workOrderAction(auth,maintenanceId,action,await req.json(),key(req)));
  }catch(error){return errorResponse(error);}
}
