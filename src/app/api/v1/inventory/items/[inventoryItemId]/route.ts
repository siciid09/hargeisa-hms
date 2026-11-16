import type { NextRequest } from 'next/server';
import { deleteInventoryItemHandler, getInventoryItemHandler, updateInventoryItemHandler } from '@/modules/inventory/inventory.controller';

type Context = { params: Promise<{ inventoryItemId: string }> };
export async function GET(req: NextRequest, context: Context) { return getInventoryItemHandler(req, (await context.params).inventoryItemId); }
export async function PATCH(req: NextRequest, context: Context) { return updateInventoryItemHandler(req, (await context.params).inventoryItemId); }
export async function DELETE(req: NextRequest, context: Context) { return deleteInventoryItemHandler(req, (await context.params).inventoryItemId); }
