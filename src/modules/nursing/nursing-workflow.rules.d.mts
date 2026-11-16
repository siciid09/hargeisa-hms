export type NursingTaskStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';
export type NursingFluidType = 'intake' | 'output';
export type NursingFluidCategory = 'oral' | 'iv' | 'enteral' | 'urine' | 'drain' | 'other';

export const nursingTaskTransitions: Readonly<Record<NursingTaskStatus, readonly NursingTaskStatus[]>>;
export function canTransitionNursingTask(from: string, to: string): boolean;
export function isValidFluidEntry(flowType: string, category: string, amount: number): boolean;
export function clampNursingPage(limit: unknown, offset: unknown): { limit: number; offset: number };
