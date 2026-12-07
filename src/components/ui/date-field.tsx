'use client';

// Date field for the whole app (design 4a fix 5): type dd/mm/yyyy or pick a day on a small calendar.
// The value is always yyyy-mm-dd (what the server expects); a hidden input carries it for forms
// that read FormData. Works controlled (value + onChange) or uncontrolled (defaultValue + name).
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { useFloating } from '@/components/ui/use-floating';
import { formatDate, formatDateNumeric, parseDayMonthYear } from '@/lib/dates';

type Props = {
  value?: string; defaultValue?: string; onChange?: (iso: string) => void; name?: string; required?: boolean;
  min?: string; max?: string; disabled?: boolean; id?: string; 'aria-label'?: string; 'aria-invalid'?: boolean | 'true' | 'false'; 'aria-describedby'?: string; className?: string;
  /** Clicking the box itself also opens the calendar (the button on the right always does). */
  openOnClick?: boolean;
};
const WEEK = ['Sa', 'Su', 'Mo', 'Tu', 'We', 'Th', 'Fr']; // the Somaliland working week starts on Saturday
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date());

export function DateField({ value, defaultValue = '', onChange, name, required, min, max, disabled, id, className = '', openOnClick, ...rest }: Props) {
  const controlled = value !== undefined;
  const [inner, setInner] = useState(defaultValue);
  const iso = controlled ? value : inner;
  const [text, setText] = useState(formatDateNumeric(iso));
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const base = (iso || todayIso()).slice(0, 7);
  const [month, setMonth] = useState(base);
  const wrap = useRef<HTMLDivElement>(null);
  const autoId = useId();
  const inputId = id ?? autoId;
  const closeCalendar = useCallback(() => setOpen(false), []);
  const floating = useFloating(wrap, open, closeCalendar, 360);

  // Keep the visible text in step when the value changes from outside.
  const [shown, setShown] = useState(iso);
  if (shown !== iso) { setShown(iso); setText(formatDateNumeric(iso)); }

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  function commit(next: string) {
    if (!controlled) setInner(next);
    onChange?.(next);
  }
  function typed(raw: string) {
    setText(raw);
    if (!raw.trim()) { setError(''); commit(''); return; }
    const parsed = parseDayMonthYear(raw);
    if (parsed) {
      if ((min && parsed < min) || (max && parsed > max)) { setError(`Choose a date ${min && parsed < min ? `from ${formatDateNumeric(min)}` : `up to ${formatDateNumeric(max)}`}.`); return; }
      setError(''); commit(parsed);
    } else if (raw.replace(/\D/g, '').length >= 8) setError('Use day/month/year, for example 25/12/2026.');
  }

  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 1) % 7;
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const shift = (delta: number) => { const d = new Date(Date.UTC(y, m - 1 + delta, 1)); setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`); };

  return <div ref={wrap} className={`ds-date ${className}`}>
    <input id={inputId} type="text" inputMode="numeric" autoComplete="off" placeholder="dd/mm/yyyy" value={text} disabled={disabled} required={required}
      aria-label={rest['aria-label']} aria-describedby={rest['aria-describedby']} aria-invalid={error || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true' ? true : undefined} onChange={(e) => typed(e.target.value)} onClick={openOnClick ? () => { if (!open) { setMonth((iso || todayIso()).slice(0, 7)); setOpen(true); } } : undefined} onBlur={() => { if (!error && iso) setText(formatDateNumeric(iso)); }}
      onKeyDown={(e) => { if (e.key === 'ArrowDown' && e.altKey === false && !open) { e.preventDefault(); setMonth((iso || todayIso()).slice(0, 7)); setOpen(true); } }} />
    <button type="button" className="ds-date-button" aria-hidden="true" tabIndex={-1} title="Choose a date" disabled={disabled} onClick={() => { setMonth((iso || todayIso()).slice(0, 7)); setOpen((v) => !v); }}><Icon name="calendar" size={17} /></button>
    {name && <input type="hidden" name={name} value={iso} />}
    {error && <span className="ds-date-error" role="alert">{error}</span>}
    {/* Note 104: the date in words under the box ("1 Mar 2026"), so day and month can never be mixed up. */}
    {!error && iso && <span className="ds-date-echo" aria-live="polite">{formatDate(iso)}</span>}
    {open && <div className="ds-date-pop" role="dialog" aria-label="Choose a date" data-floating-panel="" style={{ ...floating, top: floating.top ?? 'auto', right: 'auto', overflowY: 'auto' }}>
      <div className="ds-date-head">
        <button type="button" aria-label="Previous month" onClick={() => shift(-1)}><span className="inline-block rotate-180"><Icon name="chevron" size={15} /></span></button>
        <strong>{new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first)}</strong>
        <button type="button" aria-label="Next month" onClick={() => shift(1)}><Icon name="chevron" size={15} /></button>
      </div>
      <div className="ds-date-grid">{WEEK.map((w) => <span key={w} className="ds-date-wd">{w}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: daysIn }, (_, i) => { const day = isoOf(y, m - 1, i + 1); const off = (min && day < min) || (max && day > max);
          return <button key={day} type="button" disabled={Boolean(off)} aria-pressed={day === iso} aria-label={formatDateNumeric(day)} data-today={day === todayIso() ? '' : undefined}
            onClick={() => { commit(day); setText(formatDateNumeric(day)); setError(''); setOpen(false); }}>{i + 1}</button>; })}
      </div>
      <div className="ds-date-foot"><button type="button" onClick={() => { const t = todayIso(); commit(t); setText(formatDateNumeric(t)); setOpen(false); }}>Today</button>{!required && <button type="button" onClick={() => { commit(''); setText(''); setOpen(false); }}>Clear</button>}</div>
    </div>}
  </div>;
}

/** Date and time (value yyyy-mm-ddThh:mm, like datetime-local): dd/mm/yyyy field plus a 24-hour time box. */
export function DateTimeField({ value, defaultValue = '', onChange, name, required, min, max, disabled, id, className = '', ...rest }: Props) {
  const controlled = value !== undefined;
  const [inner, setInner] = useState(defaultValue);
  const current = (controlled ? value : inner) || '';
  const [day, setDay] = useState(current.slice(0, 10));
  const [time, setTime] = useState(current.slice(11, 16));
  const [shown, setShown] = useState(current);
  if (shown !== current) { setShown(current); setDay(current.slice(0, 10)); setTime(current.slice(11, 16)); }
  function commit(nextDay: string, nextTime: string) {
    setDay(nextDay); setTime(nextTime);
    const next = nextDay ? `${nextDay}T${nextTime || '00:00'}` : '';
    setShown(next);
    if (!controlled) setInner(next);
    onChange?.(next);
  }
  const label = rest['aria-label'];
  return <div className={`ds-datetime ${className}`}>
    <DateField id={id} value={day} onChange={(d) => commit(d, time)} required={required} disabled={disabled} min={min?.slice(0, 10)} max={max?.slice(0, 10)} aria-label={label ? `${label} date` : undefined} />
    <input type="time" className="ds-time" value={time} required={required} disabled={disabled} aria-label={label ? `${label} time` : 'Time'} onChange={(e) => commit(day || todayIso(), e.target.value)} />
    {name && <input type="hidden" name={name} value={current} />}
  </div>;
}
