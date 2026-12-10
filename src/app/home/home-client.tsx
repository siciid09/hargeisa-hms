'use client';

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Check, Copy, Menu, MessageSquare, X } from 'lucide-react';
import { CONTACT, HOURS, SERVICE_GROUPS, SERVICES, type ServiceGroup } from './content';
import s from './home.module.css';

/* ---------------------------------------------------------------- header */

const NAV = [
  { href: '#services', label: 'Services' },
  { href: '#visit', label: 'Your visit' },
  { href: '#technology', label: 'Technology' },
  { href: '#patients', label: 'Patients & visitors' },
  { href: '#about', label: 'About' },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className={s.header}>
      <div className={s.headerInner}>
        <a href="#top" className={s.brand} aria-label="Hargeisa Group Hospital, back to top">
          <Image src="/logo.png" alt="" width={1263} height={1246} sizes="48px" className={s.brandLogo} />
          <span className={s.brandText}>
            <strong>Hargeisa Group Hospital</strong>
            <span>Isbitaalka Guud ee Hargeysa</span>
          </span>
        </a>

        <nav className={`${s.nav} ${open ? s.navOpen : ''}`} aria-label="Main">
          <ul>
            {NAV.map((item) => (
              <li key={item.href}>
                <a href={item.href} onClick={() => setOpen(false)}>{item.label}</a>
              </li>
            ))}
          </ul>
          <div className={s.navActions}>
            <Link href="/" className={s.staffLink}>Staff sign-in</Link>
            <a href="#book" className={s.btnPrimary} onClick={() => setOpen(false)}>Book a visit</a>
          </div>
        </nav>

        <button
          type="button"
          className={s.menuButton}
          aria-expanded={open}
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>
    </header>
  );
}

/* ----------------------------------------------------------- live status */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

function hargeisaNow() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Mogadishu', // same clock as Hargeisa (EAT, UTC+3)
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const hour = Number(get('hour'));
  const minute = Number(get('minute'));
  return { day: WEEKDAY_INDEX[get('weekday')] ?? 0, minutes: hour * 60 + minute, clock: `${get('hour')}:${get('minute')}` };
}

type Row = { label: string; state: 'open' | 'closed' | null; detail: string };

function computeRows(now: ReturnType<typeof hargeisaNow> | null): Row[] {
  const opd = HOURS.outpatient;
  const rows: Row[] = [{ label: 'Emergency department', state: now ? 'open' : null, detail: 'Open 24 hours' }];

  if (!now) {
    rows.push({ label: 'Outpatient clinics', state: null, detail: opd.label });
    rows.push({ label: 'Ward visiting', state: null, detail: HOURS.visitingLabel });
    return rows;
  }

  const opdOpen = opd.days.includes(now.day) && now.minutes >= toMinutes(opd.open) && now.minutes < toMinutes(opd.close);
  if (opdOpen) {
    rows.push({ label: 'Outpatient clinics', state: 'open', detail: `Until ${opd.close} today` });
  } else {
    let offset = opd.days.includes(now.day) && now.minutes < toMinutes(opd.open) ? 0 : 1;
    while (!opd.days.includes((now.day + offset) % 7)) offset += 1;
    const when = offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : DAY_NAMES[(now.day + offset) % 7];
    rows.push({ label: 'Outpatient clinics', state: 'closed', detail: `Opens ${when}, ${opd.open}` });
  }

  const slot = HOURS.visiting.find((v) => now.minutes >= toMinutes(v.open) && now.minutes < toMinutes(v.close));
  const next = HOURS.visiting.find((v) => now.minutes < toMinutes(v.open));
  rows.push(
    slot
      ? { label: 'Ward visiting', state: 'open', detail: `Until ${slot.close}` }
      : { label: 'Ward visiting', state: 'closed', detail: next ? `Next at ${next.open}` : `Tomorrow, ${HOURS.visiting[0].open}` },
  );
  return rows;
}

export function LiveStatus() {
  const [now, setNow] = useState<ReturnType<typeof hargeisaNow> | null>(null);

  useEffect(() => {
    const tick = () => setNow(hargeisaNow());
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const rows = computeRows(now);

  return (
    <aside className={s.status} aria-label="Opening times right now">
      <div className={s.statusHead}>
        <span>Right now at HGH</span>
        <span className={s.statusClock}>{now ? `${now.clock} Hargeisa time` : 'Hargeisa time'}</span>
      </div>
      <dl>
        {rows.map((r) => (
          <div key={r.label} className={s.statusRow}>
            <dt>{r.label}</dt>
            <dd>
              {r.state && <span className={r.state === 'open' ? s.dotOpen : s.dotClosed} aria-hidden="true" />}
              {r.state && <span className={s.srOnly}>{r.state === 'open' ? 'Open. ' : 'Closed. '}</span>}
              {r.detail}
            </dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

/* -------------------------------------------------------- services index */

export function ServicesIndex() {
  const [group, setGroup] = useState<ServiceGroup | 'all'>('all');
  const visible = useMemo(() => SERVICES.filter((x) => group === 'all' || x.group === group), [group]);
  const groupLabel = (id: ServiceGroup) => SERVICE_GROUPS.find((g) => g.id === id)?.label ?? '';

  return (
    <>
      <div className={s.filters} role="group" aria-label="Filter departments">
        {SERVICE_GROUPS.map((g) => {
          const count = g.id === 'all' ? SERVICES.length : SERVICES.filter((x) => x.group === g.id).length;
          return (
            <button
              key={g.id}
              type="button"
              aria-pressed={group === g.id}
              className={s.filter}
              onClick={() => setGroup(g.id)}
            >
              {g.label}
              <span>{count}</span>
            </button>
          );
        })}
      </div>

      <ol className={s.serviceList} aria-live="polite">
        {visible.map((item) => {
          const n = SERVICES.indexOf(item) + 1;
          return (
            <li key={item.name} className={s.serviceRow}>
              <span className={s.serviceNo}>{String(n).padStart(2, '0')}</span>
              <div className={s.serviceMain}>
                <h3>{item.name}</h3>
                <p>{item.note}</p>
              </div>
              <span className={s.serviceGroup}>{groupLabel(item.group)}</span>
              <span className={s.serviceWhen}>{item.when}</span>
              <a
                className={s.serviceGo}
                href={item.bookable ? '#book' : item.group === 'urgent' ? '#emergency' : '#patients'}
                aria-label={item.bookable ? `Book ${item.name}` : `More about ${item.name}`}
              >
                <ArrowUpRight size={18} />
              </a>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/* ----------------------------------------------------------- booking form */

const BOOKING_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];

export function BookingForm() {
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const clinics = SERVICES.filter((x) => x.bookable);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const lines = [
      'HGH booking request',
      `Name: ${String(f.get('name') ?? '').trim()}`,
      `Phone: ${String(f.get('phone') ?? '').trim()}`,
      `Clinic: ${f.get('clinic')}`,
      `Preferred day: ${f.get('day')}`,
    ];
    const note = String(f.get('note') ?? '').trim();
    if (note) lines.push(`Note: ${note}`);
    const text = lines.join('\n');
    setMessage(text);
    setCopied(false);
    window.location.href = `sms:${CONTACT.bookingSms}?&body=${encodeURIComponent(text)}`;
  }

  async function copy() {
    if (!message) return;
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <form className={s.form} onSubmit={onSubmit}>
      <div className={s.field}>
        <label htmlFor="bk-name">Full name</label>
        <input id="bk-name" name="name" autoComplete="name" required />
      </div>
      <div className={s.field}>
        <label htmlFor="bk-phone">Phone number</label>
        <input id="bk-phone" name="phone" type="tel" autoComplete="tel" inputMode="tel" placeholder="063 …" required />
      </div>
      <div className={s.field}>
        <label htmlFor="bk-clinic">Clinic</label>
        <select id="bk-clinic" name="clinic" required defaultValue="">
          <option value="" disabled>Choose a clinic</option>
          {clinics.map((c) => <option key={c.name}>{c.name}</option>)}
        </select>
      </div>
      <div className={s.field}>
        <label htmlFor="bk-day">Preferred day</label>
        <select id="bk-day" name="day" defaultValue={BOOKING_DAYS[0]}>
          {BOOKING_DAYS.map((d) => <option key={d}>{d}</option>)}
        </select>
      </div>
      <div className={`${s.field} ${s.fieldWide}`}>
        <label htmlFor="bk-note">Anything we should know? <em>Optional</em></label>
        <textarea id="bk-note" name="note" rows={3} placeholder="For example: follow-up after surgery, or first visit" />
      </div>

      <div className={s.formFoot}>
        <button type="submit" className={s.btnPrimary}>
          <MessageSquare size={17} /> Send request by text
        </button>
        <p>Opens your messaging app with the request filled in. Reception replies with a time.</p>
      </div>

      {message && (
        <div className={s.formResult} role="status">
          <p><strong>Your message is ready.</strong> If your messaging app did not open, copy it and text it to {CONTACT.phone}.</p>
          <pre>{message}</pre>
          <button type="button" className={s.btnGhost} onClick={copy}>
            {copied ? <><Check size={16} /> Copied</> : <><Copy size={16} /> Copy message</>}
          </button>
        </div>
      )}
    </form>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={s.textLink}>
      {children} <ArrowRight size={16} />
    </a>
  );
}
