import { createHash } from 'node:crypto';

export type IcuStayStatus =
  | 'planned'
  | 'awaiting_admission'
  | 'admitted'
  | 'active'
  | 'discharge_pending'
  | 'transferred'
  | 'discharged'
  | 'deceased'
  | 'cancelled';

const transitions: Record<IcuStayStatus, readonly IcuStayStatus[]> = {
  planned: ['awaiting_admission', 'cancelled'],
  awaiting_admission: ['admitted', 'cancelled'],
  admitted: ['active', 'cancelled'],
  active: ['discharge_pending', 'transferred', 'deceased'],
  discharge_pending: ['active', 'transferred', 'discharged', 'deceased'],
  transferred: [],
  discharged: [],
  deceased: [],
  cancelled: [],
};

export function canTransitionIcuStay(from: IcuStayStatus, to: IcuStayStatus): boolean {
  return transitions[from]?.includes(to) ?? false;
}

export function assertIcuStayTransition(from: IcuStayStatus, to: IcuStayStatus): void {
  if (!canTransitionIcuStay(from, to)) {
    throw new Error(`Invalid ICU stay lifecycle transition: ${from} -> ${to}`);
  }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stable(object[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function hashIcuRequest(value: unknown): string {
  return createHash('sha256').update(stable(value)).digest('hex');
}

export function isTerminalIcuStay(status: IcuStayStatus): boolean {
  return transitions[status].length === 0;
}

export function matchesIcuTransferDestination(
  destination: string,
  transfer: {
    toFacilityId: string | null;
    toDepartmentId: string | null;
    toLocationId: string | null;
    toBedId: string | null;
    externalDestinationName: string | null;
  },
): boolean {
  const requested = destination.trim();
  return requested.length > 0 && [
    transfer.toFacilityId,
    transfer.toDepartmentId,
    transfer.toLocationId,
    transfer.toBedId,
    transfer.externalDestinationName,
  ].some((candidate) => candidate?.trim() === requested);
}
