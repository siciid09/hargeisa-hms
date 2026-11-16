import { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import { errorResponse, successResponse } from '@/lib/response';
import { addLabOrderItems, getLabOrderItems } from './lab-order-item.service';

export async function getLabOrderItemsHandler(req: NextRequest, labOrderId: string) {
  try { const auth=await requirePermission(req,PERMISSIONS.LAB_ORDERS.READ); return successResponse(await getLabOrderItems(auth.organizationId,labOrderId)); }
  catch (error) { return errorResponse(error); }
}
export async function addLabOrderItemsHandler(req: NextRequest, labOrderId: string) {
  try { const auth=await requirePermission(req,PERMISSIONS.LAB_ORDERS.UPDATE); const body=await req.json(); return successResponse(await addLabOrderItems(auth.organizationId,auth.userId,labOrderId,body),201); }
  catch (error) { return errorResponse(error); }
}
