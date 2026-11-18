// One button style across the app, coloured by purpose (owner feedback 2026-11-18, C10):
//   confirm / save -> green, view / open -> blue, warning -> amber, delete / cancel -> red,
//   secondary -> grey. The class names are styled in globals.css (.btn-*).

export type ButtonTone = 'confirm' | 'view' | 'warn' | 'danger' | 'secondary';

const RULES: Array<[ButtonTone, RegExp]> = [
  ['secondary', /^(close|back|clear|reset|refresh|reload|previous|prev|next|more|less|show more|show less|dismiss|not now|later|skip|try again|retry|print|export|download|copy|filter|apply filters|clear filters|today|this week)\b/i],
  ['danger', /^(delete|remove|cancel|reject|decline|discontinue|deactivate|disable|revoke|void|stop|withdraw|terminate|archive|block|lock|refuse|deny|mark (as )?deceased|abandon)\b/i],
  ['warn', /^(hold|put on hold|suspend|pause|reschedule|defer|escalate|reopen|re-open|correct|amend|override|mark no.?show|no.?show|flag|quarantine|return|reverse|unassign|transfer|change|reset password)\b/i],
  ['view', /^(view|open|details|show|see|go to|edit|manage|review|preview|inspect|track|history|audit|look up|find|search)\b/i],
  ['confirm', /^(save|create|record|register|confirm|submit|add|new|approve|accept|admit|book|issue|dispense|sign|complete|finish|close incident|acknowledge|start|begin|check.?in|assign|collect|receive|verify|release|pay|post|finali[sz]e|send|upload|mark|enable|activate|allocate|reserve|schedule|request|report|discharge|clock|apply|invite|onboard|grant|set|update|link|attach|generate|prepare|deliver|administer|resolve|close)\b/i],
];

/** The purpose of a button from its visible label, or null when it is not an action button. */
export function buttonTone(label: string | null | undefined): ButtonTone | null {
  const text = String(label ?? '').replace(/\s+/g, ' ').replace(/^[^A-Za-z]+/, '').trim();
  if (!text) return null;
  for (const [tone, re] of RULES) if (re.test(text)) return tone;
  return null;
}

/** Class for a button label ('' when it has no recognised purpose). */
export function buttonToneClass(label: string | null | undefined): string {
  const tone = buttonTone(label);
  return tone ? `btn-tone btn-${tone}` : '';
}

/** Flattens simple React children (strings, numbers, arrays) to text for classification. */
export function labelText(children: unknown): string {
  if (children == null || typeof children === 'boolean') return '';
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(labelText).join(' ');
  if (typeof children === 'object' && 'props' in (children as object)) return labelText((children as { props?: { children?: unknown } }).props?.children);
  return '';
}

/** For local Button components: the label decides; an explicit tone/variant is the fallback. */
export function toneClassFor(children: unknown, fallback?: string): string {
  const fromLabel = buttonTone(labelText(children));
  const tone: ButtonTone = fromLabel ?? (fallback === 'danger' ? 'danger' : fallback === 'quiet' || fallback === 'secondary' ? 'secondary' : fallback === 'warn' ? 'warn' : 'confirm');
  return `btn-tone btn-${tone}`;
}
