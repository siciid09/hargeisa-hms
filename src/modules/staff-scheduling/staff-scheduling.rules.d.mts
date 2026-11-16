export const SHIFT_STATES: readonly string[];
export const LEAVE_STATES: readonly string[];
export function resolveShiftTransition(state: string, action: string): { from: string; to: string; action: string } | null;
export function resolveLeaveTransition(state: string, action: string): { from: string; to: string; action: string } | null;
export function resolveCorrectionTransition(state: string, action: string): { from: string; to: string; action: string } | null;
export function validateLocalShiftWindow(input: { shiftDate: string; startTime: string; endDate: string; endTime: string; timezone: string }): boolean;
export function intervalsOverlap(leftStart: string | Date, leftEnd: string | Date, rightStart: string | Date, rightEnd: string | Date): boolean;
export function compareOperationalTiming(actualAt: string | Date, scheduledAt: string | Date): number | null;
export function canonicalJson(value: unknown): string;
