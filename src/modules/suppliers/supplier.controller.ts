import type { NextRequest } from 'next/server';
import { requirePermission } from '@/lib/authorization';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import { PERMISSIONS } from '@/lib/permission-codes';
import * as supplier from './supplier.service';

type SupplierContext = { params: Promise<{ supplierId: string; action?: string }> };

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await req.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new ValidationError('Request body must be a JSON object.');
    }
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('Request body must contain valid JSON.');
  }
}

function assertEmpty(input: Record<string, unknown>) {
  if (Object.keys(input).length) throw new ValidationError('This Supplier action does not accept request fields.');
}

export async function handleSupplierCollection(req: NextRequest) {
  try {
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.SUPPLIERS.READ);
      return successResponse(await supplier.listSuppliers(auth, req.nextUrl.searchParams));
    }
    if (req.method === 'POST') {
      const auth = await requirePermission(req, PERMISSIONS.SUPPLIERS.CREATE);
      return successResponse(await supplier.createSupplier(auth, await readBody(req)), 201);
    }
    throw new ValidationError('Unsupported Suppliers method.');
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleSupplierSummary(req: NextRequest) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.SUPPLIERS.READ);
    return successResponse(await supplier.getSupplierSummary(auth));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function handleSupplierItem(req: NextRequest, context: SupplierContext) {
  try {
    const { supplierId } = await context.params;
    if (req.method === 'GET') {
      const auth = await requirePermission(req, PERMISSIONS.SUPPLIERS.READ);
      return successResponse(await supplier.getSupplier(auth, supplierId));
    }
    if (req.method === 'PATCH') {
      const auth = await requirePermission(req, PERMISSIONS.SUPPLIERS.UPDATE);
      return successResponse(await supplier.updateSupplier(auth, supplierId, await readBody(req)));
    }
    throw new ValidationError('Unsupported Supplier method.');
  } catch (error) {
    return errorResponse(error);
  }
}

const actionPermissions = {
  activate: PERMISSIONS.SUPPLIERS.ACTIVATE,
  deactivate: PERMISSIONS.SUPPLIERS.DEACTIVATE,
} as const;

export async function handleSupplierAction(req: NextRequest, context: SupplierContext) {
  try {
    if (req.method !== 'POST') throw new ValidationError('Supplier status actions require POST.');
    const { supplierId, action } = await context.params;
    if (action !== 'activate' && action !== 'deactivate') throw new ValidationError('Unsupported Supplier action.');
    const auth = await requirePermission(req, actionPermissions[action]);
    assertEmpty(await readBody(req));
    return successResponse(await supplier.setSupplierStatus(auth, supplierId, action === 'activate' ? 'active' : 'inactive'));
  } catch (error) {
    return errorResponse(error);
  }
}
