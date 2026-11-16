import type { NextRequest } from 'next/server';
import { checkAllPermissions, requireAllPermissions, requirePermission } from '@/lib/authorization';
import { PERMISSIONS } from '@/lib/permission-codes';
import type { PermissionCode } from '@/lib/authorization.types';
import { errorResponse, successResponse } from '@/lib/response';
import { ValidationError } from '@/lib/errors';
import {
  createInventoryBatchService, createInventoryItemService, createInventoryLocationService,
  deleteInventoryBatchService, deleteInventoryItemService, deleteInventoryLocationService,
  getInventoryItemService, getInventoryLookupsService, searchInventoryBatchesService,
  searchInventoryItemsService, searchInventoryLocationsService, searchStockBalancesService,
  searchStockTransactionsService, updateInventoryBatchService, updateInventoryItemService,
  updateInventoryLocationService,
} from './inventory.service';
import { adjustStockService, linkedDispenseInventoryOptions, linkedDispenseInventoryStatus, receiveStockService, transferStockService } from './inventory.stock.service';
import {
  actOnRequisitionService, createRequisitionService, getRequisitionService,
  searchRequisitionsService, updateRequisitionService,
} from './inventory.requisition.service';

async function respond<T>(operation: () => Promise<T>, status = 200) {
  try {
    return successResponse(await operation(), status);
  } catch (error) {
    return errorResponse(error);
  }
}

function searchParams(req: NextRequest) {
  return Object.fromEntries(new URL(req.url).searchParams.entries());
}

export function listInventoryItemsHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_ITEMS.READ);
    return searchInventoryItemsService(auth.organizationId, searchParams(req));
  });
}

export function createInventoryItemHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_ITEMS.CREATE);
    return createInventoryItemService(auth.organizationId, auth.userId, await req.json());
  }, 201);
}

export function getInventoryItemHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_ITEMS.READ);
    return getInventoryItemService(auth.organizationId, id);
  });
}

export function updateInventoryItemHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_ITEMS.UPDATE);
    return updateInventoryItemService(auth.organizationId, auth.userId, id, await req.json());
  });
}

export function deleteInventoryItemHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_ITEMS.DELETE);
    return deleteInventoryItemService(auth.organizationId, auth.userId, id);
  });
}

export function listInventoryLocationsHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_LOCATIONS.READ);
    return searchInventoryLocationsService(auth.organizationId, searchParams(req));
  });
}

export function createInventoryLocationHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_LOCATIONS.CREATE);
    return createInventoryLocationService(auth.organizationId, auth.userId, await req.json());
  }, 201);
}

export function updateInventoryLocationHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_LOCATIONS.UPDATE);
    return updateInventoryLocationService(auth.organizationId, auth.userId, id, await req.json());
  });
}

export function deleteInventoryLocationHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_LOCATIONS.DELETE);
    return deleteInventoryLocationService(auth.organizationId, auth.userId, id);
  });
}

export function listInventoryBatchesHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_BATCHES.READ);
    return searchInventoryBatchesService(auth.organizationId, searchParams(req));
  });
}

export function createInventoryBatchHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_BATCHES.CREATE);
    return createInventoryBatchService(auth.organizationId, auth.userId, await req.json());
  }, 201);
}

export function updateInventoryBatchHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_BATCHES.UPDATE);
    return updateInventoryBatchService(auth.organizationId, auth.userId, id, await req.json());
  });
}

export function deleteInventoryBatchHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_BATCHES.DELETE);
    return deleteInventoryBatchService(auth.organizationId, auth.userId, id);
  });
}

export function listStockBalancesHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.STOCK_BALANCES.READ);
    return searchStockBalancesService(auth.organizationId, searchParams(req));
  });
}

export function listStockTransactionsHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.STOCK_TRANSACTIONS.READ);
    return searchStockTransactionsService(auth.organizationId, searchParams(req));
  });
}

export function receiveStockHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.STOCK_TRANSACTIONS.CREATE);
    return receiveStockService(auth.organizationId, auth.userId, await req.json());
  }, 201);
}

export function adjustStockHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.STOCK_TRANSACTIONS.ADJUST);
    return adjustStockService(auth.organizationId, auth.userId, await req.json());
  }, 201);
}

export function transferStockHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.STOCK_TRANSACTIONS.TRANSFER);
    return transferStockService(auth.organizationId, auth.userId, await req.json());
  }, 201);
}

export function listRequisitionsHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.STOCK_REQUISITIONS.READ);
    return searchRequisitionsService(auth.organizationId, searchParams(req));
  });
}

export function createRequisitionHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requireAllPermissions(req, [PERMISSIONS.STOCK_REQUISITIONS.CREATE, PERMISSIONS.STOCK_REQUISITION_ITEMS.CREATE]);
    return createRequisitionService(auth.organizationId, auth.userId, await req.json());
  }, 201);
}

export function getRequisitionHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.STOCK_REQUISITIONS.READ);
    return getRequisitionService(auth.organizationId, id);
  });
}

export function updateRequisitionHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const body = await req.json() as { items?: unknown };
    const required: PermissionCode[] = [PERMISSIONS.STOCK_REQUISITIONS.UPDATE];
    if (body.items !== undefined) required.push(PERMISSIONS.STOCK_REQUISITION_ITEMS.UPDATE);
    const auth = await requireAllPermissions(req, required);
    return updateRequisitionService(auth.organizationId, auth.userId, id, body);
  });
}

export function actOnRequisitionHandler(req: NextRequest, id: string) {
  return respond(async () => {
    const body = await req.json() as { action?: string };
    const required: PermissionCode[] = body.action === 'approve' || body.action === 'reject'
      ? [PERMISSIONS.STOCK_REQUISITIONS.APPROVE, PERMISSIONS.STOCK_REQUISITION_ITEMS.UPDATE]
      : body.action === 'fulfill'
        ? [PERMISSIONS.STOCK_REQUISITIONS.FULFILL, PERMISSIONS.STOCK_REQUISITION_ITEMS.UPDATE]
        : [PERMISSIONS.STOCK_REQUISITIONS.UPDATE];
    const auth = await requireAllPermissions(req, required);
    return actOnRequisitionService(auth.organizationId, auth.userId, id, body);
  });
}

export function inventoryLookupsHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.INVENTORY_ITEMS.READ);
    return getInventoryLookupsService(auth.organizationId);
  });
}

export function dispensingInventoryOptionsHandler(req: NextRequest) {
  return respond(async () => {
    const auth = await requirePermission(req, PERMISSIONS.MEDICATION_DISPENSES.CREATE);
    const medicationId = new URL(req.url).searchParams.get('medicationId');
    if (!medicationId) throw new ValidationError('medicationId is required.');
    const inventoryReadable = await checkAllPermissions(req, [PERMISSIONS.INVENTORY_ITEMS.READ, PERMISSIONS.STOCK_BALANCES.READ]);
    if (!inventoryReadable) return { ...await linkedDispenseInventoryStatus(auth.organizationId, medicationId), inventoryReadable: false };
    return { ...await linkedDispenseInventoryOptions(auth.organizationId, medicationId), inventoryReadable: true };
  });
}
