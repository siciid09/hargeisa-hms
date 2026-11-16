/**
 * 17E — Blood Crossmatches
 * Database table: hms.blood_crossmatches
 */

export interface BloodCrossmatchRow {
  id: string;
  blood_request_id: string;
  blood_unit_id: string;
  tested_by_staff_id: string | null;
  tested_at: Date | string | null;
  result: string | null;
  compatible: boolean | null;
  notes: string | null;
}

export interface BloodCrossmatch {
  id: string;
  bloodRequestId: string;
  bloodUnitId: string;
  testedByStaffId: string | null;
  testedAt: string | null;
  result: string | null;
  compatible: boolean | null;
  notes: string | null;
}

export interface CreateBloodCrossmatchDto {
  bloodRequestId: string;
  bloodUnitId: string;
  testedByStaffId?: string | null;
  testedAt?: string | null;
  result?: string | null;
  compatible?: boolean | null;
  notes?: string | null;
}

export interface UpdateBloodCrossmatchDto {
  bloodRequestId?: string;
  bloodUnitId?: string;
  testedByStaffId?: string | null;
  testedAt?: string | null;
  result?: string | null;
  compatible?: boolean | null;
  notes?: string | null;
}

export interface SearchBloodCrossmatchesDto {
  bloodRequestId?: string;
  bloodUnitId?: string;
  testedByStaffId?: string;
  compatible?: boolean;
  result?: string;
  limit?: number;
  offset?: number;
}

export interface BloodCrossmatchListResult {
  items: BloodCrossmatch[];
  total: number;
  limit: number;
  offset: number;
}