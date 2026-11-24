'use client';

// Settings > Import data (2026-11-24): download the Excel template, check a filled-in file (nothing
// is saved), then import it. Temporary passwords for new logins are shown once.
import { useState } from 'react';

type Result = { sheet: string; row: number; status: 'ok' | 'created' | 'skipped' | 'error'; message: string; temporaryPassword?: string };
type Report = { mode: 'check' | 'import'; summary: Record<string, Record<string, number>>; errors: number; results: Result[] };

const TONE: Record<Result['status'], string> = { ok: 'text-emerald-800', created: 'text-emerald-800', skipped: 'text-slate-600', error: 'text-rose-800 font-semibold' };
const LABEL: Record<Result['status'], string> = { ok: 'Ready', created: 'Created', skipped: 'Skipped', error: 'Error' };

export function DataImportPanel({ token }: { token: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [checkedName, setCheckedName] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function download() {
    setBusy('template'); setError('');
    try {
      const r = await fetch('/api/v1/data-import/template', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message || 'The template could not be downloaded.');
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: 'HMS-import-template.xlsx' }); a.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(e instanceof Error ? e.message : 'The template could not be downloaded.'); } finally { setBusy(''); }
  }
  async function run(mode: 'check' | 'import') {
    if (!file) return;
    setBusy(mode); setError('');
    try {
      const form = new FormData(); form.set('file', file);
      const r = await fetch(`/api/v1/data-import?mode=${mode}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      const b = await r.json() as { success?: boolean; data?: Report; error?: { message?: string } };
      if (!r.ok || !b.success || !b.data) throw new Error(b.error?.message || 'The file could not be read.');
      setReport(b.data); if (mode === 'check') setCheckedName(`${file.name}|${file.size}|${file.lastModified}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'The file could not be read.'); } finally { setBusy(''); }
  }
  const checkedThisFile = file && checkedName === `${file.name}|${file.size}|${file.lastModified}` && report?.mode === 'check';
  const passwords = report?.results.filter((r) => r.temporaryPassword) ?? [];

  return <section aria-label="Data import" className="space-y-4">
    <p className="text-sm text-slate-700">Load real data from Excel: departments, wards and beds, staff and roles, prices, medicines with stock, and lab tests. Download the template, fill it in, then check the file. Nothing is saved until you click <strong>Import</strong>; codes that already exist are skipped.</p>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={() => void download()} disabled={Boolean(busy)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">{busy === 'template' ? 'Preparing…' : 'Download template'}</button>
      <label className="text-sm font-medium text-slate-700">Filled-in file <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setReport(null); }} className="ml-2 text-sm" aria-label="Filled-in Excel file" /></label>
      <button type="button" onClick={() => void run('check')} disabled={!file || Boolean(busy)} className="min-h-10 rounded-lg bg-slate-800 px-4 text-sm font-bold text-white disabled:opacity-50">{busy === 'check' ? 'Checking…' : 'Check file'}</button>
      <button type="button" onClick={() => void run('import')} disabled={!checkedThisFile || (report?.errors ?? 1) > 0 || Boolean(busy)} title={!checkedThisFile ? 'Check this file first' : report && report.errors > 0 ? 'Fix the errors first' : undefined} className="min-h-10 rounded-lg bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-50">{busy === 'import' ? 'Importing…' : 'Import'}</button>
    </div>
    {error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {report && <div className="space-y-3">
      <p role="status" className={`rounded-md px-3 py-2 text-sm font-semibold ${report.errors ? 'bg-rose-50 text-rose-900' : 'bg-emerald-50 text-emerald-900'}`}>
        {report.mode === 'check' ? (report.errors ? `Check found ${report.errors} row(s) to fix. Nothing was saved.` : 'Check passed. Nothing was saved yet — click Import.') : `Import finished${report.errors ? ` with ${report.errors} row(s) not imported` : ''}.`}
      </p>
      <ul className="flex flex-wrap gap-2 text-sm">{Object.entries(report.summary).map(([sheet, counts]) => <li key={sheet} className="rounded-full border border-slate-200 px-3 py-1"><strong>{sheet}</strong>: {Object.entries(counts).map(([k, n]) => `${n} ${LABEL[k as Result['status']].toLowerCase()}`).join(', ')}</li>)}</ul>
      {passwords.length > 0 && <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
        <p className="font-bold text-amber-900">Temporary passwords — shown only now. Give each person their password; they must change it at first sign-in.</p>
        <table className="mt-2 text-sm"><tbody>{passwords.map((p) => <tr key={`${p.sheet}-${p.row}`}><td className="pr-4">{p.message.replace(/; they must.*$/, '')}</td><td className="font-mono font-bold">{p.temporaryPassword}</td></tr>)}</tbody></table>
      </div>}
      <div className="max-h-[28rem] overflow-auto rounded-lg border border-slate-200"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Sheet</th><th className="px-3 py-2">Row</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Details</th></tr></thead>
        <tbody>{[...report.results].sort((a, b) => Number(b.status === 'error') - Number(a.status === 'error')).map((r) => <tr key={`${r.sheet}-${r.row}`} className="border-t border-slate-100"><td className="px-3 py-1.5">{r.sheet}</td><td className="px-3 py-1.5">{r.row}</td><td className={`px-3 py-1.5 ${TONE[r.status]}`}>{LABEL[r.status]}</td><td className="px-3 py-1.5">{r.message}</td></tr>)}</tbody></table></div>
    </div>}
  </section>;
}
