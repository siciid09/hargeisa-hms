import type { NextRequest } from 'next/server';
import { deleteInventoryLocationHandler, updateInventoryLocationHandler } from '@/modules/inventory/inventory.controller';

type Context = { params: Promise<{ inventoryLocationId: string }> };
export async function PATCH(req: NextRequest, context: Context) { return updateInventoryLocationHandler(req, (await context.params).inventoryLocationId); }
export async function DELETE(req: NextRequest, context: Context) { return deleteInventoryLocationHandler(req, (await context.params).inventoryLocationId); }
