import type {
  IcuBed,
  IcuBedRow,
} from './icu-bed.types';

export function mapIcuBedRowToDomain(
  row: IcuBedRow
): IcuBed {
  return {
    id: row.id,
    wardId: row.ward_id,
    roomId: row.room_id,
    locationId: row.location_id,
    bedNumber: row.bed_number,
    bedType: row.bed_type,
    operationalStatus:
      row.operational_status,
    active: row.active,
    metadata: row.metadata ?? {},
  };
}

/**
 * Read projection for the ICU bed search adapter. Keep the canonical ICU
 * overlay fields alongside the established physical-bed compatibility keys.
 */
export function mapIcuBedSearchRowToDomain(row: Record<string, unknown>) {
  return {
    id: row.id as string,
    icuUnitId: row.icu_unit_id as string,
    bedId: row.bed_id as string,
    bedNumber: row.bed_number as string,
    bedType: row.bed_type as string | null,
    monitoringLevel: row.monitoring_level as string | null,
    status: row.status as string,
    isActive: row.is_active as boolean,
    operationalStatus: row.operational_status as string,
    physicalActive: row.physical_active as boolean,
    wardId: row.ward_id as string,
    roomId: row.room_id as string | null,
    locationId: row.location_id as string | null,
    hasCardiacMonitor: row.has_cardiac_monitor as boolean,
    hasVentilator: row.has_ventilator as boolean,
    hasOxygen: row.has_oxygen as boolean,
    hasSuction: row.has_suction as boolean,
    // Existing /api/v1/icu-beds consumers use these compatibility fields.
    active: row.is_active as boolean,
    metadata: (row.physical_metadata ?? {}) as Record<string, unknown>,
  };
}
