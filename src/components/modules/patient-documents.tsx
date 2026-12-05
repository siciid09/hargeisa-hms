'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LengthHint } from '@/components/ui/length-hint';
import { DOCUMENT_TYPES } from '@/modules/documents/document-options';
import { humanizeLabel } from '@/lib/labels';

type Doc = { id: string; documentType: string; title: string; mimeType: string | null; fileSize: number | null; status: string; uploadedAt: string | null;
  uploaderName: string | null; originalFileName: string | null; retractionReason: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPT = 'application/pdf,image/jpeg,image/png';
const inputClass = 'min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-950 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100';
const buttonClass = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';
const human = (v: string | null | undefined) => (v ? humanizeLabel(v, '') : '—');
const size = (bytes: number | null) => (bytes == null ? '' : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const when = (v: string | null) => (v ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)) : '—');

/** Patient documents; with imagingStudyId it shows and attaches the files of one radiology study (M8). */
export function PatientDocuments({ patientId, token, permissions, imagingStudyId = null, studyLabel = '' }: { patientId: string; token: string | null | undefined; permissions: Set<string>; imagingStudyId?: string | null; studyLabel?: string }) {
  const canRead = permissions.has('documents.read');
  const canUpload = permissions.has('documents.upload');
  const canRetract = permissions.has('documents.update');
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [showRetracted, setShowRetracted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [form, setForm] = useState({ documentType: imagingStudyId ? 'imaging_report' : 'referral_letter', title: '' });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [retracting, setRetracting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const call = useCallback(async <T,>(path: string, init?: RequestInit, fallback = 'Documents could not be loaded.') => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token || ''}`);
    const response = await fetch(path, { ...init, headers, cache: 'no-store' });
    let body: Envelope<T>;
    try { body = await response.json() as Envelope<T>; } catch { throw new Error(fallback); }
    if (!response.ok || !body.success || body.data === undefined) throw new Error(body.error?.message || fallback);
    return body.data;
  }, [token]);

  useEffect(() => {
    if (!token || !canRead) return;
    const c = new AbortController();
    call<Doc[]>(`/api/v1/patients/${encodeURIComponent(patientId)}/documents?${new URLSearchParams({ ...(showRetracted ? { includeRetracted: 'true' } : {}), ...(imagingStudyId ? { imagingStudyId } : {}) })}`, { signal: AbortSignal.any([c.signal, AbortSignal.timeout(20_000)]) })
      .then((d) => { setDocs(d); setError(''); }).catch((e) => { if (!c.signal.aborted) setError(e instanceof DOMException && e.name === 'TimeoutError' ? 'This is taking too long to load. Check the connection and press Retry.' : e instanceof Error ? e.message : 'Documents could not be loaded.'); });
    return () => c.abort();
  }, [call, token, canRead, patientId, reload, showRetracted, imagingStudyId]);

  async function upload(e: React.FormEvent) {
    e.preventDefault(); setError(''); setNotice('');
    if (!file) { setError('Choose a file.'); return; }
    if (!ACCEPT.split(',').includes(file.type)) { setError('Only PDF, JPEG and PNG files can be attached.'); return; }
    if (file.size > MAX_BYTES) { setError('The file is larger than 20 MB.'); return; }
    if (form.title.trim().length < 2) { setError('Enter a title.'); return; }
    const data = new FormData();
    data.set('file', file); data.set('documentType', form.documentType); data.set('title', form.title.trim());
    if (imagingStudyId) data.set('imagingStudyId', imagingStudyId);
    setBusy(true);
    try {
      await call(`/api/v1/patients/${encodeURIComponent(patientId)}/documents`, { method: 'POST', body: data }, 'The document could not be attached.');
      setNotice('Document attached.'); setFile(null); setForm((f) => ({ ...f, title: '' })); if (fileInput.current) fileInput.current.value = ''; setReload((v) => v + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The document could not be attached.'); }
    finally { setBusy(false); }
  }
  async function open(doc: Doc) {
    try { const r = await call<{ url: string }>(`/api/v1/documents/${encodeURIComponent(doc.id)}/download`, undefined, 'The document could not be opened.'); window.open(r.url, '_blank', 'noopener,noreferrer'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The document could not be opened.'); }
  }
  async function retract(id: string) {
    setBusy(true); setError('');
    try {
      await call(`/api/v1/documents/${encodeURIComponent(id)}/actions/retract`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reason.trim() }) }, 'The document could not be retracted.');
      setNotice('Document marked as entered in error.'); setRetracting(null); setReason(''); setReload((v) => v + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The document could not be retracted.'); }
    finally { setBusy(false); }
  }

  if (!canRead) return null;
  return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby={imagingStudyId ? `study-files-${imagingStudyId}` : 'patient-documents-title'}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id={imagingStudyId ? `study-files-${imagingStudyId}` : 'patient-documents-title'} className="text-lg font-bold text-slate-950">{imagingStudyId ? `Study files${studyLabel ? ` · ${studyLabel}` : ''}` : 'Documents'}</h2><p className="text-sm text-slate-600">PDF, JPEG or PNG up to 20 MB. Files are private; every view is logged.</p></div>
      <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showRetracted} onChange={(e) => setShowRetracted(e.target.checked)} />Show entered-in-error</label>
    </div>
    {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">{notice}</p>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {canUpload && <form onSubmit={upload} aria-label="Attach a document" className="mt-4 grid grid-cols-1 gap-4 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-4 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end sm:p-5">
      <label className="block min-w-0 text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">Type</span><select className={inputClass} value={form.documentType} onChange={(e) => setForm({ ...form, documentType: e.target.value })}>{DOCUMENT_TYPES.map((t) => <option key={t} value={t}>{human(t)}</option>)}</select></label>
      <label className="block min-w-0 text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">Title</span><input className={inputClass} maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
      <label className="block min-w-0 text-sm"><span className="mb-1.5 block text-sm font-semibold text-slate-800">File</span><input ref={fileInput} type="file" accept={ACCEPT} className="w-full max-w-full rounded-xl border border-slate-300 bg-white p-2 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-800 file:px-3 file:py-2 file:font-semibold file:text-white" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      <button type="submit" disabled={busy || !file} className="min-h-12 rounded-xl bg-emerald-800 px-6 text-base font-bold text-white hover:bg-emerald-900 disabled:opacity-50">{busy ? 'Uploading…' : 'Attach'}</button>
    </form>}
    {docs === null ? <p className="mt-4 text-sm text-slate-500">{error ? <button type="button" onClick={() => { setError(''); setReload((value) => value + 1); }} className="font-semibold text-slate-800 underline">Retry</button> : 'Loading documents…'}</p> : docs.length === 0 ? <p className="mt-4 text-sm text-slate-500">No documents attached.</p>
      : <ul className="mt-4 grid gap-3">{docs.map((d) => <li key={d.id} className="relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 pl-6 sm:flex-row sm:items-center sm:justify-between"><span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 ${d.status === 'active' ? (d.mimeType === 'application/pdf' ? 'bg-rose-700' : 'bg-sky-700') : 'bg-slate-300'}`} />
          <div className={d.status !== 'active' ? 'opacity-60' : ''}><p className="text-base font-bold text-slate-950">{d.title} <span className="text-sm font-normal text-slate-600">{human(d.documentType)} · {d.mimeType === 'application/pdf' ? 'PDF' : 'Image'} · {size(d.fileSize)}</span></p>
            <p className="text-sm text-slate-700">Added {when(d.uploadedAt)}{d.uploaderName ? ` by ${d.uploaderName}` : ''}{d.status !== 'active' ? ` · entered in error: ${d.retractionReason ?? ''}` : ''}</p></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void open(d)} className={`${buttonClass} border border-slate-300 bg-white text-slate-800 btn-tone btn-view`}>Open</button>
            {canRetract && d.status === 'active' && (retracting === d.id ? <>
              <input className={`${inputClass} w-56`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" aria-label="Reason" /><LengthHint value={reason} min={3} />
              <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void retract(d.id)} className={`${buttonClass} bg-rose-700 text-white btn-tone btn-confirm`}>Confirm</button>
              <button type="button" onClick={() => setRetracting(null)} className={`${buttonClass} border border-slate-300 bg-white btn-tone btn-secondary`}>Back</button>
            </> : <button type="button" onClick={() => { setRetracting(d.id); setReason(''); }} className={`${buttonClass} border border-rose-300 bg-white text-rose-800`}>Entered in error</button>)}
          </div>
        </li>)}</ul>}
  </section>;
}
