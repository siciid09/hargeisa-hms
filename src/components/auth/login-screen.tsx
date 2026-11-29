"use client";

// Sign-in (fix notes 2026-11-24 F1). The hospital's own identity, not a stock-photo template: the
// green field carries the same cross pattern as the header bands inside the app, so signing in
// feels like the same place staff work in all day. Labels sit above fields; errors say what to do.
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '@/components/ui/icon';

type LoginPayload = {
  success: boolean;
  data?: { accessToken?: string | null; refreshToken?: string | null; expiresAt?: number | null; mustChangePassword?: boolean; mfaStep?: 'verify' | 'setup' | null };
  error?: { message?: string };
};

export function LoginScreen() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (sessionStorage.getItem('hms-session')) router.replace('/dashboard');
  }, [router]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!identifier.trim() || !password) { setError(!identifier.trim() ? 'Type your email, phone number or username.' : 'Type your password.'); return; }
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/v1/auth/login', {
        method: 'POST',
        // X-Client: the session tokens stay in httpOnly cookies (lib/session-cookies.ts).
        headers: { 'Content-Type': 'application/json', 'X-Client': 'hms-web' },
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });
      const payload = await response.json() as LoginPayload;
      if (!response.ok || !payload.success || !payload.data?.accessToken) {
        throw new Error(payload.error?.message || 'Sign-in failed. Check your details and try again.');
      }
      sessionStorage.setItem('hms-session', JSON.stringify(payload.data));
      router.push(payload.data.mustChangePassword ? '/change-password' : payload.data.mfaStep ? '/mfa' : '/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign-in failed. Please try again.');
      setBusy(false);
    }
  }

  return <main className="signin">
    <aside className="signin-identity" aria-label="Hargeisa Group Hospital">
      <div className="signin-seal"><Image src="/logo.png" alt="" width={84} height={84} priority /></div>
      <h2 className="signin-hospital">Hargeisa Group Hospital</h2>
      <p className="signin-ministry">Republic of Somaliland<br />Ministry of Health Development</p>
      <p className="signin-system"><span aria-hidden="true" className="signin-rule" />Hospital Management System</p>
    </aside>

    <section className="signin-panel" aria-labelledby="login-title">
      <div className="signin-mobile-brand"><Image src="/logo.png" alt="" width={44} height={44} /><span>Hargeisa Group Hospital</span></div>
      <div className="signin-form-wrap">
        <p className="signin-greeting" lang="so">Ku soo dhawoow</p>
        <h1 id="login-title">Sign in to start your shift</h1>
        <form onSubmit={signIn} className="signin-form" noValidate>
          <label htmlFor="identifier">Email, phone or username</label>
          <div className="signin-field">
            <Icon name="user" size={18} />
            <input id="identifier" autoComplete="username" value={identifier} onChange={(event) => { setIdentifier(event.target.value); setError(''); }} placeholder="e.g. 063 412 3456" required disabled={busy} autoFocus />
          </div>

          <label htmlFor="password">Password</label>
          <div className="signin-field">
            <Icon name="lock" size={18} />
            <input id="password" type={passwordVisible ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} required disabled={busy} />
            <button className="signin-eye" type="button" aria-label={passwordVisible ? 'Hide password' : 'Show password'} aria-pressed={passwordVisible} onClick={() => setPasswordVisible((visible) => !visible)} disabled={busy}><Icon name={passwordVisible ? 'eye-off' : 'eye'} size={18} /></button>
          </div>

          {error && <p className="signin-error" role="alert"><strong>Unable to sign in.</strong> {error}</p>}
          <button className="signin-submit" type="submit" disabled={busy}>{busy ? <><span className="signin-spinner" aria-hidden="true" />Signing in…</> : 'Sign in'}</button>
        </form>
        <p className="signin-help">Forgot your password or locked out? Ask the hospital IT administrator to reset it.</p>
      </div>
    </section>
  </main>;
}
