export function isDietaryServiceTransitionAllowed(from: string, to: string): boolean;
export function isDietaryReviewCurrent(review: Record<string, unknown> | null | undefined, allergyFingerprint: string, orderVersionId: string): boolean;
export function isAdultAtDate(dateOfBirth: string | null, minimumYears: number | null, onDate?: Date): boolean;
export function canonicalRequestJson(value: unknown): string;
