import type { QueryResultRow } from 'pg';

export type InventoryDbRow = QueryResultRow & Record<string, unknown>;
export type InventoryEntity = Record<string, unknown>;

export interface InventoryPage<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface InventoryActor {
  appUserId: string;
  staffId: string;
}

export interface InventorySearchPage {
  limit: number;
  offset: number;
  q?: string;
  active?: boolean;
  facilityId?: string;
  departmentId?: string;
  itemId?: string;
  locationId?: string;
  batchId?: string;
  transactionType?: string;
  category?: string;
  itemType?: string;
  medicationLinked?: boolean;
  expiringBefore?: string;
  reference?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: string;
  priority?: string;
}
