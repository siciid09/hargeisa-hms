import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1).max(max);
const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
const metadata = z.record(z.string(), z.unknown());
const version = z.number().int().positive();

export const registerEquipmentSchema = z.object({
  facilityId: z.uuid(), departmentId: z.uuid(), locationId: z.uuid().nullable().optional(),
  assetNumber: text(100), assetType: text(100), name: text(300), manufacturer: nullableText(200),
  model: nullableText(200), serialNumber: nullableText(200), purchaseDate: z.iso.date().nullable().optional(),
  purchaseCost: z.number().nonnegative().nullable().optional(), warrantyExpiryDate: z.iso.date().nullable().optional(),
  expectedLifeYears: z.number().positive().nullable().optional(), criticality: nullableText(50), metadata: metadata.optional(),
}).strict().superRefine((data, ctx) => {
  if (data.purchaseDate && data.warrantyExpiryDate && data.warrantyExpiryDate < data.purchaseDate) {
    ctx.addIssue({ code: 'custom', path: ['warrantyExpiryDate'], message: 'Warranty expiry cannot precede purchase date.' });
  }
});

export const updateEquipmentSchema = z.object({
  expectedVersion: version, assetNumber: text(100).optional(), assetType: text(100).optional(), name: text(300).optional(),
  manufacturer: nullableText(200), model: nullableText(200), serialNumber: nullableText(200), purchaseDate: z.iso.date().nullable().optional(),
  purchaseCost: z.number().nonnegative().nullable().optional(), warrantyExpiryDate: z.iso.date().nullable().optional(),
  expectedLifeYears: z.number().positive().nullable().optional(), criticality: nullableText(50), metadata: metadata.optional(),
}).strict().refine((data) => Object.keys(data).some((key) => key !== 'expectedVersion'), { message: 'At least one editable field is required.' });

export const equipmentActionSchema = z.object({
  expectedVersion: version, reason: nullableText(2000), evidence: nullableText(5000),
  verificationId: z.uuid().optional(),
  targetStatus: z.enum(['registered', 'commissioning', 'out_of_service']).optional(),
  facilityId: z.uuid().optional(), departmentId: z.uuid().optional(), locationId: z.uuid().nullable().optional(),
}).strict();

export const createWorkOrderSchema = z.object({
  assetId: z.uuid(), maintenanceType: text(100), findings: nullableText(5000), vendorName: nullableText(250),
  supplierId: z.uuid().nullable().optional(), cost: z.number().nonnegative().nullable().optional(),
  reworkOfId: z.uuid().nullable().optional(), maintenanceOccurrenceId: z.uuid().nullable().optional(),
}).strict();

export const updateWorkOrderSchema = z.object({
  expectedVersion: version, maintenanceType: text(100).optional(), findings: nullableText(5000), vendorName: nullableText(250),
  supplierId: z.uuid().nullable().optional(), cost: z.number().nonnegative().nullable().optional(),
  workPerformed: nullableText(5000),
}).strict().refine((data) => Object.keys(data).some((key) => key !== 'expectedVersion'), { message: 'At least one editable field is required.' });

export const workOrderActionSchema = z.object({
  expectedVersion: version, reason: nullableText(2000), evidence: nullableText(5000),
  decision: z.enum(['verified','returned_for_rework']).optional(),
  assignedTechnicianStaffId: z.uuid().nullable().optional(),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(), workPerformed: nullableText(5000),
  findings: nullableText(5000), cost: z.number().nonnegative().nullable().optional(),
}).strict();

export const listEquipmentSchema = z.object({
  facilityId: z.uuid().optional(), departmentId: z.uuid().optional(), assetNumber: z.string().trim().max(100).optional(),
  assetType: z.string().trim().max(100).optional(), criticality: z.string().trim().max(50).optional(), locationId: z.uuid().optional(),
  q: z.string().trim().max(200).optional(), lifecycleStatus: z.string().trim().max(50).optional(), status: z.string().trim().max(50).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0),
});

export const listWorkOrdersSchema = z.object({
  facilityId: z.uuid().optional(), departmentId: z.uuid().optional(), assetId: z.uuid().optional(),
  status: z.string().trim().max(50).optional(), maintenanceType: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0),
});

export const configurationSchema = z.object({
  facilityId: z.uuid(), departmentId: z.uuid().nullable().optional(), assetId: z.uuid().nullable().optional(),
  assetType: text(100).nullable().optional(), maintenanceType: text(100).optional(), intervalValue: z.number().int().positive().nullable().optional(),
  intervalUnit: z.enum(['day','week','month','year']).nullable().optional(), requirementName: text(200).optional(),
  recordType: z.enum(['inspection','calibration']).optional(), configuration: metadata.optional(), active: z.boolean().optional(),
}).passthrough();

export const inspectionRecordSchema = z.object({
  assetId: z.uuid(), requirementId: z.uuid().nullable().optional(), recordType: z.enum(['inspection','calibration']),
  evidence: metadata.optional(), notes: nullableText(5000),
}).strict();

export const maintenancePlanSchema = z.object({
  facilityId: z.uuid(), departmentId: z.uuid().nullable().optional(), assetId: z.uuid().nullable().optional(),
  assetType: text(100).nullable().optional(), maintenanceType: text(100), intervalValue: z.number().int().positive().nullable().optional(),
  intervalUnit: z.enum(['day','week','month','year']).nullable().optional(), firstDueAt: z.iso.datetime({ offset: true }).nullable().optional(),
  active: z.boolean().optional(),
}).strict().superRefine((value,ctx)=>{
  if(Boolean(value.assetId)===Boolean(value.assetType)) ctx.addIssue({code:'custom',path:['assetId'],message:'Specify either assetId or assetType.'});
  if(Boolean(value.intervalValue)!==Boolean(value.intervalUnit)) ctx.addIssue({code:'custom',path:['intervalValue'],message:'Configure both interval value and unit or leave both unconfigured.'});
  if(value.intervalValue&&!value.firstDueAt) ctx.addIssue({code:'custom',path:['firstDueAt'],message:'A first due date is required when a maintenance interval is configured.'});
  if(!value.intervalValue&&value.firstDueAt) ctx.addIssue({code:'custom',path:['firstDueAt'],message:'A first due date cannot be set without an interval.'});
});

export const inspectionRequirementSchema = z.object({
  facilityId: z.uuid(), assetId: z.uuid().nullable().optional(), assetType: text(100).nullable().optional(),
  recordType: z.enum(['inspection','calibration']), requirementName: text(200), configuration: metadata.optional(), active: z.boolean().optional(),
}).strict().superRefine((value,ctx)=>{
  if(Boolean(value.assetId)===Boolean(value.assetType)) ctx.addIssue({code:'custom',path:['assetId'],message:'Specify either assetId or assetType.'});
});
