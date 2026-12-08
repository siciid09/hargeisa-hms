// One colour per status for the whole system (design spec A9).
export type StatusTone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';

const TONES: Record<Exclude<StatusTone, 'neutral'>, string[]> = {
  good: ['done', 'paid', 'active', 'completed', 'admitted', 'approved', 'allocated', 'fulfilled'],
  warn: ['requested', 'draft', 'waiting', 'not paid', 'unpaid', 'pending', 'on hold', 'held', 'partial', 'partially paid', 'unbilled', 'submitted'],
  bad: ['emergency', 'overdue', 'cancelled', 'rejected', 'refused', 'not given', 'void', 'voided', 'reversed', 'refunded', 'suspended'],
  info: ['in progress', 'issued', 'in transit', 'departed', 'accepted', 'open', 'invoiced', 'partially fulfilled'],
};

const words = (status: unknown) => String(status ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');

export function statusTone(status: unknown): StatusTone {
  const text = words(status);
  return (Object.keys(TONES) as Array<keyof typeof TONES>).find((tone) => TONES[tone].includes(text)) ?? 'neutral';
}

export function statusLabel(status: unknown): string {
  const text = words(status);
  return text ? text[0].toUpperCase() + text.slice(1) : '—';
}
