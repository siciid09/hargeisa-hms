import { z } from 'zod';
import {
  INVENTORY_ITEM_TYPES,
  INVENTORY_LOCATION_TYPES,
  STOCK_REQUISITION_PRIORITIES,
} from './inventory.rules';

const uuid = z.uuid();
const text = (max: number) => z.string().trim().max(max);
const requiredText = (max: number) => text(max).min(1);
const optionalText = (max: number) => text(max).nullable().optional();
const nonnegative = z.number().finite().min(0);
const positive = z.number().finite().positive();
const isoDate = z.string().date();

export const itemSearchSchema = z.object({
  q: text(255).optional(),
  itemType: z.enum(INVENTORY_ITEM_TYPES).optional(),
  category: text(255).optional(),
  active: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  medicationLinked: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const itemFieldsSchema = z.object({
  code: requiredText(100),
  name: requiredText(255),
  itemType: z.enum(INVENTORY_ITEM_TYPES),
  category: optionalText(255),
  unitOfMeasure: requiredText(100),
  medicationId: uuid.nullable().optional(),
  reorderLevel: nonnegative.nullable().optional(),
  minimumLevel: nonnegative.nullable().optional(),
  maximumLevel: nonnegative.nullable().optional(),
  trackBatch: z.boolean(),
  trackExpiry: z.boolean(),
  active: z.boolean(),
});

export const createItemSchema = itemFieldsSchema.extend({
  trackBatch: z.boolean().default(false),
  trackExpiry: z.boolean().default(false),
  active: z.boolean().default(true),
}).refine((data) => data.minimumLevel == null || data.maximumLevel == null || data.minimumLevel <= data.maximumLevel, {
  message: 'Minimum level cannot exceed maximum level.',
  path: ['minimumLevel'],
});

export const updateItemSchema = itemFieldsSchema.partial().refine((data) => Object.keys(data).length > 0, {
  message: 'At least one field must be provided.',
});

export const locationSearchSchema = z.object({
  q: text(255).optional(),
  facilityId: uuid.optional(),
  departmentId: uuid.optional(),
  active: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const locationFieldsSchema = z.object({
  facilityId: uuid,
  locationId: uuid.nullable().optional(),
  departmentId: uuid.nullable().optional(),
  code: optionalText(100),
  name: requiredText(255),
  inventoryLocationType: z.enum(INVENTORY_LOCATION_TYPES).nullable().optional(),
  active: z.boolean(),
});

export const createLocationSchema = locationFieldsSchema.extend({ active: z.boolean().default(true) });

export const updateLocationSchema = locationFieldsSchema.partial().refine((data) => Object.keys(data).length > 0, {
  message: 'At least one field must be provided.',
});

export const batchSearchSchema = z.object({
  itemId: uuid.optional(),
  q: text(255).optional(),
  expiringBefore: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const batchBaseSchema = z.object({
  itemId: uuid,
  supplierId: uuid.nullable().optional(),
  batchNumber: optionalText(255),
  lotNumber: optionalText(255),
  manufacturedDate: isoDate.nullable().optional(),
  expiryDate: isoDate.nullable().optional(),
  unitCost: nonnegative.nullable().optional(),
});

export const createBatchSchema = batchBaseSchema.refine((data) => !data.manufacturedDate || !data.expiryDate || data.manufacturedDate <= data.expiryDate, {
  message: 'Manufactured date cannot be after expiry date.',
  path: ['expiryDate'],
});

export const updateBatchSchema = batchBaseSchema.omit({ itemId: true }).partial().refine((data) => Object.keys(data).length > 0, {
  message: 'At least one field must be provided.',
});

export const stockSearchSchema = z.object({
  itemId: uuid.optional(),
  locationId: uuid.optional(),
  batchId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const transactionSearchSchema = z.object({
  itemId: uuid.optional(),
  locationId: uuid.optional(),
  batchId: uuid.optional(),
  transactionType: z.enum(['RECEIVE', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER', 'REQUISITION_ISSUE', 'DISPENSE']).optional(),
  reference: text(255).optional(),
  dateFrom: z.string().datetime({ offset: true }).optional(),
  dateTo: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).refine((data) => !data.dateFrom || !data.dateTo || data.dateFrom <= data.dateTo, {
  message: 'Start date must be on or before end date.',
  path: ['dateFrom'],
});

export const receiveStockSchema = z.object({
  itemId: uuid,
  locationId: uuid,
  batchId: uuid.nullable().optional(),
  quantity: positive,
  unitCost: nonnegative.nullable().optional(),
  referenceType: optionalText(100),
  referenceId: uuid.nullable().optional(),
  reason: optionalText(2000),
});

export const adjustmentSchema = z.object({
  itemId: uuid,
  locationId: uuid,
  batchId: uuid.nullable().optional(),
  direction: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT']),
  quantity: positive,
  reason: requiredText(2000),
  fefoOverrideReason: optionalText(2000),
});

export const transferSchema = z.object({
  itemId: uuid,
  fromLocationId: uuid,
  toLocationId: uuid,
  batchId: uuid.nullable().optional(),
  quantity: positive,
  reason: optionalText(2000),
  fefoOverrideReason: optionalText(2000),
}).refine((data) => data.fromLocationId !== data.toLocationId, {
  message: 'Source and destination must be different locations.',
  path: ['toLocationId'],
});

const requisitionItemInput = z.object({ itemId: uuid, quantityRequested: positive });

export const createRequisitionSchema = z.object({
  requestingDepartmentId: uuid,
  fromInventoryLocationId: uuid,
  priority: z.enum(STOCK_REQUISITION_PRIORITIES).default('NORMAL'),
  notes: optionalText(4000),
  items: z.array(requisitionItemInput).min(1).max(100),
});

export const updateRequisitionSchema = z.object({
  priority: z.enum(STOCK_REQUISITION_PRIORITIES).optional(),
  notes: optionalText(4000),
  items: z.array(requisitionItemInput).min(1).max(100).optional(),
}).refine((data) => Object.keys(data).length > 0, { message: 'At least one field must be provided.' });

export const requisitionSearchSchema = z.object({
  q: text(255).optional(),
  status: z.enum(['DRAFT', 'SUBMITTED', 'APPROVED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'REJECTED', 'CANCELLED']).optional(),
  priority: z.enum(STOCK_REQUISITION_PRIORITIES).optional(),
  departmentId: uuid.optional(),
  locationId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const requisitionActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('submit') }),
  z.object({ action: z.literal('approve'), items: z.array(z.object({ itemId: uuid, quantityApproved: nonnegative })).min(1) }),
  z.object({ action: z.literal('reject'), reason: optionalText(2000) }),
  z.object({ action: z.literal('cancel'), reason: optionalText(2000) }),
  z.object({
    action: z.literal('fulfill'),
    items: z.array(z.object({
      itemId: uuid,
      quantity: positive,
      batchId: uuid.nullable().optional(),
      fefoOverrideReason: optionalText(2000),
    })).max(100),
  }),
]);

export type CreateItemInput = z.infer<typeof createItemSchema>;
export type UpdateItemInput = z.infer<typeof updateItemSchema>;
export type CreateLocationInput = z.infer<typeof createLocationSchema>;
export type UpdateLocationInput = z.infer<typeof updateLocationSchema>;
export type CreateBatchInput = z.infer<typeof createBatchSchema>;
export type UpdateBatchInput = z.infer<typeof updateBatchSchema>;
export type CreateRequisitionInput = z.infer<typeof createRequisitionSchema>;
export type UpdateRequisitionInput = z.infer<typeof updateRequisitionSchema>;
export type RequisitionActionInput = z.infer<typeof requisitionActionSchema>;
