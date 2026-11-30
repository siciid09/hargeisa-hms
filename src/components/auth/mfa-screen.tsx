'use client';

// Authenticator sign-in step (owner decision 2026-11-29). After the password:
//   - confirm: type the 6-digit code from the authenticator app;
//   - setup (always for administrators, optional for others from Settings → Security): scan the QR
//     code or type the key, confirm one code, then save the one-time backup codes (shown once);
//   - lost phone: a backup code removes the old authenticator; administrators then set up a new one.
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string; code?: string } };
type Status = { enrolled: boolean; required: boolean; step: 'verify' | 'setup' | null; confirmed: boolean; backupCodesLeft: number };
type Setup = { factorId: string; qrCode: string; secret: string };
type View = 'loading' | 'verify' | 'backup' | 'intro' | 'scan' | 'codes' | 'error';

const inputClass = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const primary = 'min-h-11 w-full rounded-lg bg-blue-700 text-sm font-semibold text-white disabled:opacity-50';
const linkButton = 'text-sm font-semibold text-blue-700 underline underline-offset-2';

function readSession(): Session | null {
  try { return JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null; } catch { return null; }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const session = readSession();
  const response = await fetch(`/api/v1/auth/mfa${path}`, {
    method, cache: 'no-store',
    headers: { Authorization: `Bearer ${session?.accessToken ?? ''}`, 'X-Client': 'hms-web', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json().catch(() => ({})) as Envelope<T>;
  if (response.status === 401) throw new Error('Your session has expired. Please sign in again.');
  if (!response.ok || !envelope.success || envelope.data === undefined) throw new Error(envelope.error?.message || 'The authenticator step could not be completed.');
  return envelope.data;
}

/** "JBSWY3DPEHPK3PXP" → "JBSW Y3DP EHPK 3PXP" so it is easier to type. */
const groupKey = (key: string) => key.replace(/(.{4})/g, '$1 ').trim();

export function MfaScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const wantsSetup = params.get('setup') === '1';
  const [view, setView] = useState<View>('loading');
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!readSession()?.accessToken) { router.replace('/'); return; }
    try {
      const s = await call<Status>('GET', '');
      setStatus(s);
      if (s.step === 'verify') setView('verify');
      else if (s.step === 'setup' || (wantsSetup && !s.enrolled)) setView('intro');
      else router.replace(wantsSetup ? '/settings' : '/dashboard');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      if (/session has expired/i.test(message)) { sessionStorage.removeItem('hms-session'); router.replace('/'); return; }
      setError(message); setView('error');
    }
  }, [router, wantsSetup]);

  useEffect(() => { const t = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(t); }, [load]);

  function keepSession(next?: Session) {
    if (!next) return;
    const current = readSession() ?? {};
    sessionStorage.setItem('hms-session', JSON.stringify({ ...current, ...next }));
  }

  async function confirmCode(e: React.FormEvent) {
    e.preventDefault();
    const digits = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(digits)) { setError('Type the 6 digits shown in your authenticator app.'); return; }
    setBusy(true); setError('');
    try {
      const result = await call<{ session: Session; backupCodes?: string[] }>('POST', '/confirm', { code: digits, factorId: setup?.factorId });
      keepSession(result.session);
      if (result.backupCodes?.length) { setCodes(result.backupCodes); setView('codes'); setBusy(false); return; }
      router.replace('/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That code is not right.');
      setCode(''); setBusy(false);
    }
  }

  async function startSetup() {
    setBusy(true); setError('');
    try { setSetup(await call<Setup>('POST', '/setup', {})); setView('scan'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The set-up could not start.'); }
    finally { setBusy(false); }
  }

  async function useBackup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await call<{ next: 'setup' | null }>('POST', '/backup-code', { code: backupCode });
      setBackupCode('');
      if (result.next === 'setup') { await load(); setBusy(false); return; }
      router.replace('/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That backup code is not right.');
      setBusy(false);
    }
  }

  async function signOut() {
    const session = readSession();
    try { if (session?.accessToken) await fetch('/api/v1/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${session.accessToken}` }, cache: 'no-store' }); } catch { /* still leave */ }
    sessionStorage.removeItem('hms-session');
    router.replace('/');
  }

  function downloadCodes() {
    const text = `Hargeisa Group Hospital - authenticator backup codes\nEach code works once. Keep them somewhere safe, away from your phone.\n\n${codes.join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'hms-backup-codes.txt' });
    a.click(); URL.revokeObjectURL(url);
  }

  const codeField = <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">6-digit code</span>
    <input className={`${inputClass} text-center text-lg tracking-[0.4em]`} value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7))}
      inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus aria-describedby="code-hint" />
    <span id="code-hint" className="mt-1 block text-xs text-slate-600">Open your authenticator app (for example Google Authenticator or Microsoft Authenticator) and type the code shown for Hargeisa HMS.</span></label>;
  const errorBox = error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>;

  return <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
    <section aria-labelledby="mfa-title" className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      {view === 'loading' && <p className="text-sm text-slate-600" role="status">Checking your sign-in…</p>}

      {view === 'error' && <>
        <h1 id="mfa-title" className="text-xl font-semibold text-slate-950">Sign-in check</h1>
        {errorBox}
        <button type="button" className={primary} onClick={() => { setView('loading'); setError(''); void load(); }}>Try again</button>
      </>}

      {view === 'verify' && <form onSubmit={confirmCode} className="space-y-4">
        <div><h1 id="mfa-title" className="text-xl font-semibold text-slate-950">Enter your code</h1>
          <p className="mt-1 text-sm text-slate-600">Your account is protected with an authenticator app.</p></div>
        {codeField}
        {errorBox}
        <button type="submit" disabled={busy} className={primary}>{busy ? 'Checking…' : 'Continue'}</button>
        <p className="text-sm text-slate-600">Lost your phone? <button type="button" className={linkButton} onClick={() => { setError(''); setView('backup'); }}>Use a backup code</button></p>
      </form>}

      {view === 'backup' && <form onSubmit={useBackup} className="space-y-4">
        <div><h1 id="mfa-title" className="text-xl font-semibold text-slate-950">Use a backup code</h1>
          <p className="mt-1 text-sm text-slate-600">Type one of the backup codes you saved when you set up the authenticator. The old authenticator is then removed{status?.required ? ' and you set up a new one on your new phone' : ''}.</p></div>
        <label className="block text-sm"><span className="mb-1 block font-medium text-slate-700">Backup code</span>
          <input className={inputClass} value={backupCode} onChange={(e) => setBackupCode(e.target.value)} placeholder="abcde-12345" autoComplete="off" autoFocus /></label>
        {errorBox}
        <button type="submit" disabled={busy || !backupCode.trim()} className={primary}>{busy ? 'Checking…' : 'Use backup code'}</button>
        <p className="text-sm text-slate-600">No backup code? Ask another administrator to reset your authenticator in Users &amp; Access. <button type="button" className={linkButton} onClick={() => { setError(''); setView('verify'); }}>Back</button></p>
      </form>}

      {view === 'intro' && <div className="space-y-4">
        <div><h1 id="mfa-title" className="text-xl font-semibold text-slate-950">Set up an authenticator</h1>
          <p className="mt-1 text-sm text-slate-600">{status?.required ? 'Administrator accounts must use a second step at every sign-in: a 6-digit code from an app on your phone.' : 'Add a second step to your sign-in: a 6-digit code from an app on your phone.'}</p></div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>Install an authenticator app on your phone (Google Authenticator or Microsoft Authenticator, free).</li>
          <li>Scan the QR code on the next screen with the app.</li>
          <li>Type the 6-digit code the app shows.</li>
          <li>Save the backup codes in a safe place.</li>
        </ol>
        {errorBox}
        <button type="button" disabled={busy} className={primary} onClick={() => void startSetup()}>{busy ? 'Starting…' : 'Start set-up'}</button>
      </div>}

      {view === 'scan' && setup && <form onSubmit={confirmCode} className="space-y-4">
        <div><h1 id="mfa-title" className="text-xl font-semibold text-slate-950">Scan this QR code</h1>
          <p className="mt-1 text-sm text-slate-600">In the authenticator app, tap + (Add account), then scan.</p></div>
        {/* eslint-disable-next-line @next/next/no-img-element -- a data: URI from the sign-in service */}
        <img src={setup.qrCode} alt="QR code to add Hargeisa HMS to your authenticator app" width={192} height={192} className="mx-auto h-48 w-48 rounded-lg border border-slate-200 bg-white p-2" />
        <details className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <summary className="cursor-pointer font-medium">Can&rsquo;t scan? Type this key instead</summary>
          <p className="mt-2 break-all font-mono text-base tracking-wide text-slate-900" aria-label="Set-up key">{groupKey(setup.secret)}</p>
          <p className="mt-1 text-xs text-slate-600">Choose &quot;time based&quot; if the app asks.</p>
        </details>
        {codeField}
        {errorBox}
        <button type="submit" disabled={busy} className={primary}>{busy ? 'Checking…' : 'Confirm code'}</button>
      </form>}

      {view === 'codes' && <div className="space-y-4">
        <div><h1 id="mfa-title" className="text-xl font-semibold text-slate-950">Save your backup codes</h1>
          <p className="mt-1 text-sm text-slate-600">If you lose your phone, each code lets you sign in once. They are shown only now. Print them or save the file, and keep them away from your phone.</p></div>
        <ol aria-label="Backup codes" className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-base text-slate-900">
          {codes.map((c) => <li key={c} className="list-none text-center">{c}</li>)}
        </ol>
        <div className="flex gap-2">
          <button type="button" onClick={() => window.print()} className="min-h-11 flex-1 rounded-lg border border-slate-300 text-sm font-semibold text-slate-800">Print</button>
          <button type="button" onClick={downloadCodes} className="min-h-11 flex-1 rounded-lg border border-slate-300 text-sm font-semibold text-slate-800">Save as file</button>
        </div>
        <label className="flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-0.5 h-4 w-4" />I printed or saved my backup codes</label>
        <button type="button" disabled={!saved} className={primary} onClick={() => router.replace(wantsSetup ? '/settings' : '/dashboard')}>Continue</button>
      </div>}

      {view !== 'codes' && view !== 'loading' && <p className="border-t border-slate-100 pt-3 text-center"><button type="button" className={linkButton} onClick={() => void signOut()}>Sign out</button></p>}
    </section>
  </main>;
}
