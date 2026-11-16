export type SupplierStatus = 'active' | 'inactive';
export type SupplierInput = {
  name: string;
  code: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  taxNumber: string | null;
  notes: string | null;
};
export type SupplierFilters = { limit: number; offset: number; search?: string; status?: SupplierStatus };
export const SUPPLIER_STATUSES: readonly SupplierStatus[];
export function normalizeSupplierId(value: unknown): string;
export function assertNoSupplierServerFields(input: unknown): void;
export function parseSupplierInput(input: unknown, options?: { partial?: boolean }): Partial<SupplierInput> | SupplierInput;
export function parseSupplierFilters(params: URLSearchParams): SupplierFilters;
