import type {
  LabResult,
} from './lab-result.types';

export interface LabResultRow {
  patient_name?: string;
  medical_record_number?: string;
  test_names?: string | null;
  values_summary?: string | null;
  ordered_test_name?: string | null;
  ordered_test_code?: string | null;
  test_catalog_id?: string | null;
  id: string;
  lab_order_id: string;
  lab_order_item_id: string;
  specimen_id: string | null;
  patient_id: string;
  encounter_id: string | null;
  result_status: string;
  version_number: number;
  result_text: string | null;
  conclusion: string | null;
  performed_by_staff_id: string | null;
  verified_by_staff_id: string | null;
  resulted_at: string | Date | null;
  verified_at: string | Date | null;
  critical_result: boolean;
  critical_notified_at:
    | string
    | Date
    | null;
  critical_notified_to_staff_id:
    string | null;
  metadata:
    | Record<string, unknown>
    | null;
  created_at: string | Date;
  updated_at: string | Date;
}

function toISOStringOrNull(
  value: string | Date | null
): string | null {
  if (value === null) {
    return null;
  }

  return value instanceof Date
    ? value.toISOString()
    : value;
}

function toISOString(
  value: string | Date
): string {
  return value instanceof Date
    ? value.toISOString()
    : value;
}

export function mapLabResultRowToDomain(
  row: LabResultRow
): LabResult {
  return {
    patientName: row.patient_name,
    mrn: row.medical_record_number,
    testNames: row.test_names,
    orderedTestName: row.ordered_test_name,
    orderedTestCode: row.ordered_test_code,
    testCatalogId: row.test_catalog_id,
    id: row.id,

    labOrderId:
      row.lab_order_id,

    labOrderItemId:
      row.lab_order_item_id,

    specimenId:
      row.specimen_id,

    patientId:
      row.patient_id,

    encounterId:
      row.encounter_id,

    resultStatus:
      row.result_status,

    versionNumber:
      row.version_number,

    resultText:
      row.result_text,

    conclusion:
      row.conclusion,

    performedByStaffId:
      row.performed_by_staff_id,

    verifiedByStaffId:
      row.verified_by_staff_id,

    resultedAt:
      toISOStringOrNull(
        row.resulted_at
      ),

    verifiedAt:
      toISOStringOrNull(
        row.verified_at
      ),

    criticalResult:
      row.critical_result,

    criticalNotifiedAt:
      toISOStringOrNull(
        row.critical_notified_at
      ),

    criticalNotifiedToStaffId:
      row.critical_notified_to_staff_id,

    metadata:
      row.metadata ?? {},

    createdAt:
      toISOString(
        row.created_at
      ),

    updatedAt:
      toISOString(
        row.updated_at
      ),
  };
}
