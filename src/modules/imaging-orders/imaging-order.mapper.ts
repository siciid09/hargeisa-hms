import type {
  ImagingOrder,
  ImagingOrderRow,
} from './imaging-order.types';

function mapDateTime(
  value: Date | string | null
): string | null {
  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return value;
}

export function mapImagingOrderRowToDomain(
  row: ImagingOrderRow
): ImagingOrder {
  return {
    id: row.id,
    serviceRequestId:
      row.service_request_id,
    patientId: row.patient_id,
    encounterId:
      row.encounter_id,
    modality: row.modality,
    bodySite: row.body_site,
    status: row.status,
    scheduledAt: mapDateTime(
      row.scheduled_at
    ),
    performedAt: mapDateTime(
      row.performed_at
    ),
  };
}