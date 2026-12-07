'use client';

// Blood Bank lists in plain words (hand test notes 69-71): formatted dates, labels instead of codes,
// coloured status badges, short numbers, no record IDs, one Actions menu per row; and the menu in groups.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatDate, formatDateTime } from '@/lib/dates';
import { humanizeLabel } from '@/lib/labels';

type Row = Record<string, unknown>;

/** Older numbers carry the facility ID (BR-8A5BDA3B-…-000005); show them as BR-000005. */
export function shortBloodNumber(value: unknown): string {
  const text = String(value ?? '');
  const m = text.match(/^([A-Z]+)-[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}-(\d+)$/i);
  return m ? `${m[1]}-${m[2]}` : text;
}

const NUMBER_COLUMNS = new Set(['requestNumber', 'donationNumber', 'donorNumber', 'unitNumber', 'medicalRecordNumber']);
const CODE_COLUMNS = new Set(['sexAtBirth', 'donorType', 'donationType', 'componentType', 'priority', 'movementType', 'fromStatus', 'toStatus', 'decision', 'checkCode', 'observationType', 'classification', 'severity', 'condition', 'compatibilityInterpretation', 'verificationState', 'policyKey', 'screeningState', 'interpretation', 'receivingArea']);
const STATUS_COLUMNS = new Set(['status', 'eligibilityStatus', 'qualificationState', 'investigationState', 'validationStatus']);
const GOOD = /^(eligible|available|released|approved|fulfilled|completed|qualified|compatible|finalized|received|locally_approved|closed|issued)$/i;
const WAIT = /^(pending|requested|quarantined|processing|deferred|draft|reserved|in_progress|investigating|open|ready|partially_issued|active|research_baseline.*)$/i;
const BAD = /^(ineligible|rejected|discarded|expired|incompatible|aborted|cancelled|returned)$/i;

/** Columns a person can read: no record IDs, no version numbers. */
export const readableColumns = (columns: string[]) => columns.filter((c) => c !== 'version' && !/Id$/.test(c) && c !== 'supersedesId');

/** FIX-LIST 5: on a narrow screen the last columns scroll under the sticky Actions column, and the status was
 *  last ("Requ…"). Status columns now come right after the record number, so they are always in view. */
export function orderedColumns(columns: string[]) {
  const readable = readableColumns(columns);
  const status = readable.filter((c) => STATUS_COLUMNS.has(c));
  const rest = readable.filter((c) => !STATUS_COLUMNS.has(c));
  return rest.length ? [rest[0], ...status, ...rest.slice(1)] : status;
}

export function StatusBadge({ value }: { value: unknown }) {
  const text = String(value ?? '');
  if (!text) return <span className="text-slate-500">—</span>;
  const tone = GOOD.test(text) ? 'bg-emerald-700 text-white' : BAD.test(text) ? 'bg-rose-100 text-rose-950' : WAIT.test(text) ? 'bg-amber-200 text-amber-950' : 'bg-slate-200 text-slate-900';
  const label = /^locally_approved$/i.test(text) ? 'Approved' : /^research_baseline/i.test(text) ? 'Not approved yet' : humanizeLabel(text, '');
  return <span className={`inline-block whitespace-nowrap rounded-full px-3 py-1 text-sm font-bold ${tone}`}>{label}</span>;
}

export function BloodCell({ column, value }: { column: string; value: unknown }): ReactNode {
  if (value === null || value === undefined || value === '') return <span className="text-slate-500">—</span>;
  if (STATUS_COLUMNS.has(column)) return <StatusBadge value={value} />;
  if (NUMBER_COLUMNS.has(column)) { const short = shortBloodNumber(value); return <span className="whitespace-nowrap font-semibold text-slate-950" title={short !== String(value) ? String(value) : undefined}>{short}</span>; }
  // Day 3 walk: the Rh column read "Yes" because the Yes/No rule came first.
  if (column === 'rhD') return value === true ? 'Positive' : value === false ? 'Negative' : String(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (column === 'configuration') return <code className="block max-w-72 truncate text-xs" title={JSON.stringify(value)}>{JSON.stringify(value)}</code>;
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}(T00:00:00(\.000)?Z)?$/.test(text) && /date|Of|Birth/i.test(column) && !/At$/.test(column)) return <span className="whitespace-nowrap">{formatDate(text.slice(0, 10))}</span>;
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return <span className="whitespace-nowrap">{formatDateTime(text)}</span>;
  if (CODE_COLUMNS.has(column)) return humanizeLabel(text, '');
  return text;
}

/** One menu instead of a row of buttons. */
type MenuItem = { key: string; label: string; onSelect: () => void; danger?: boolean };
/** The items are built when the menu opens. */
export function ActionsMenu({ label, getItems }: { label: string; getItems: () => MenuItem[] }) {
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const open = items !== null;
  // The menu floats above the page (fixed), so a scrolling table or the top bar never hides it.
  const [place, setPlace] = useState<{ top?: number; bottom?: number; right: number }>({ right: 0 });
  const setOpen = (next: boolean | ((v: boolean) => boolean)) => {
    const want = typeof next === 'function' ? next(open) : next;
    const rect = box.current?.getBoundingClientRect();
    if (want && rect) setPlace(window.innerHeight - rect.bottom > 260 ? { top: rect.bottom + 4, right: window.innerWidth - rect.right } : { bottom: window.innerHeight - rect.top + 4, right: window.innerWidth - rect.right });
    setItems(want ? getItems() : null);
  };
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !menu.current?.contains(t)) setItems(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setItems(null); };
    const moved = () => setItems(null); // a floating menu would stay behind when the page scrolls
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc); window.addEventListener('scroll', moved, true); window.addEventListener('resize', moved);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', moved, true); window.removeEventListener('resize', moved); };
  }, [open]);
  return <div ref={box} className="relative inline-block">
    <button type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={id} aria-label={`Actions for ${label}`} onClick={() => setOpen((v) => !v)} className="min-h-10 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50">Actions ▾</button>
    {/* Day 3 walk: inside the sticky Actions column the menu sat under the next rows' sticky cells and
        was cut off on the right. Rendered into the page body it is always on top and whole. */}
    {open && createPortal(<ul ref={menu} id={id} role="menu" aria-label={`Actions for ${label}`} style={place} className="fixed z-[200] min-w-52 rounded-xl border border-slate-200 bg-white py-1 shadow-lg">{items.length === 0 && <li role="none" className="px-4 py-2.5 text-sm text-slate-600">Nothing to do for this record now.</li>}{items.map((item) =>
      <li key={item.key} role="none"><button type="button" role="menuitem" onClick={() => { setOpen(false); item.onSelect(); }} className={`block w-full px-4 py-2.5 text-left text-sm font-semibold hover:bg-slate-50 ${item.danger ? 'text-rose-800' : 'text-slate-900'}`}>{item.label}</button></li>)}</ul>, document.body)}
  </div>;
}

/** Note 70: 23 tabs become 7 groups; history and evidence tabs sit inside their group. */
export const BLOOD_GROUPS: { id: string; label: string; sections: string[] }[] = [
  { id: 'overview', label: 'Overview', sections: ['overview'] },
  { id: 'donors', label: 'Donors', sections: ['donors', 'messages', 'donorHistory'] },
  { id: 'donations', label: 'Donations & testing', sections: ['donations', 'screening', 'qualificationHistory', 'groupings'] },
  { id: 'stock', label: 'Stock', sections: ['units', 'movements', 'unitReviewHistory', 'components'] },
  { id: 'requests', label: 'Requests & crossmatch', sections: ['requests', 'crossmatches', 'reservations', 'requestDecisions'] },
  { id: 'transfusion', label: 'Transfusion', sections: ['issues', 'transfusions', 'verifications', 'observations', 'reactions', 'receipts'] },
  { id: 'records', label: 'Records', sections: ['traceability', 'settings'] },
];

export type BloodRow = Row;

/** Note 91: a printable bag label: unit number with barcode, blood group, product and dates. Opens the
 *  print dialog in a small window; nothing is saved. */
export function printUnitLabel(row: Row, facilityName: string, barcodeSvg: (text: string) => string) {
  const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
  const number = String(row.unitNumber ?? '');
  const group = `${row.aboGroup ?? '?'}${row.rhD === true ? ' Rh+' : row.rhD === false ? ' Rh−' : ''}`;
  const day = (v: unknown) => (v ? formatDate(String(v)) : '—');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Label ${esc(number)}</title><style>
    @page { size: 100mm 62mm; margin: 3mm; } body { font-family: Arial, sans-serif; margin: 0; color: #000; }
    .label { width: 94mm; height: 56mm; border: 1.5px solid #000; border-radius: 3mm; padding: 2mm 3mm 2.5mm; box-sizing: border-box; display: grid; grid-template-rows: auto auto 1fr auto; gap: .6mm; overflow: hidden; } /* note 137: everything inside the frame */
    .top { display: flex; justify-content: space-between; font-size: 9pt; } .num { font-size: 15pt; font-weight: 700; letter-spacing: .5px; line-height: 1.1; }
    .bar svg { width: 100%; height: 10mm; display: block; } .grid { display: grid; grid-template-columns: 1fr 1fr; gap: .5mm 4mm; font-size: 9.5pt; }
    .group { font-size: 22pt; font-weight: 800; line-height: 1; } .k { color: #333; font-size: 7.5pt; display: block; } button { margin: 4mm; font-size: 12pt; }
    @media print { button { display: none; } }</style></head><body><div class="label">
    <div class="top"><span>${esc(facilityName)}</span><span>Blood bank</span></div>
    <div class="bar">${barcodeSvg(number)}<div class="num">${esc(number)}</div></div>
    <div class="grid"><div><span class="k">Blood group</span><span class="group">${esc(group)}</span></div><div><span class="k">Product</span>${esc(humanizeLabel(String(row.componentType ?? ''), '—'))}${row.volumeMl ? ` · ${esc(row.volumeMl)} mL` : ''}</div>
      <div><span class="k">Collected</span>${esc(day(row.collectedAt))}</div><div><span class="k">Expires</span><b>${esc(day(row.expiresAt))}</b></div></div>
    <div style="font-size:7pt;line-height:1.2">Check the patient, the unit number and the blood group at the bedside before transfusion.</div>
  </div><button onclick="window.print()">Print label</button></body></html>`;
  const win = window.open('', '_blank', 'width=520,height=420');
  if (!win) return false;
  win.document.write(html); win.document.close(); win.focus();
  return true;
}
