import type { NextRequest } from 'next/server';
import { deleteInventoryBatchHandler, updateInventoryBatchHandler } from '@/modules/inventory/inventory.controller';

type Context = { params: Promise<{ inventoryBatchId: string }> };
export async function PATCH(req: NextRequest, context: Context) { return updateInventoryBatchHandler(req, (await context.params).inventoryBatchId); }
export async function DELETE(req: NextRequest, context: Context) { return deleteInventoryBatchHandler(req, (await context.params).inventoryBatchId); }
