'use client';

// Note 98: a baby's own patient record shows the birth alerts (low weight, low Apgar, resuscitation) at the top.
// The newborn record is linked through the patient's metadata (set by Register as patient).
import { useEffect, useState } from 'react';

type Newborn = { newbornNumber?: string; birthWeightG?: number | null; apgar1Minute?: number | null; apgar5Minute?: number | null; metadata?: { alerts?: string[] } };

export function NewbornAlertBanner({ token, newbornRecordId }: { token: string; newbornRecordId: string }) {
  const [baby, setBaby] = useState<Newborn | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/v1/newborns/${encodeURIComponent(newbornRecordId)}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal })
      .then((r) => r.json()).then((body: { success?: boolean; data?: Newborn }) => { if (body.success && body.data) setBaby(body.data); }).catch(() => undefined);
    return () => controller.abort();
  }, [newbornRecordId, token]);
  const alerts = baby?.metadata?.alerts ?? [];
  if (!baby) return null;
  return <section aria-label="Birth alerts" className={`relative overflow-hidden rounded-2xl border p-4 pl-6 ${alerts.length ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
    <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${alerts.length ? 'bg-rose-700' : 'bg-emerald-700'}`} />
    <p className="text-base font-bold text-slate-950">Born here · {baby.newbornNumber} · {baby.birthWeightG != null ? `${baby.birthWeightG} g` : 'weight not recorded'} · Apgar {baby.apgar1Minute ?? '—'} at 1 min, {baby.apgar5Minute ?? '—'} at 5 min</p>
    {alerts.length > 0 && <ul className="mt-2 flex flex-wrap gap-1.5">{alerts.map((a) => <li key={a} className={`rounded-full px-3 py-1 text-sm font-bold ${/^Low birth weight/.test(a) ? 'bg-amber-200 text-amber-950' : 'bg-rose-700 text-white'}`}>{a}</li>)}</ul>}
  </section>;
}
