"use client";

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '@/components/ui/icon';

type LoginPayload = {
  success: boolean;
  data?: { accessToken?: string | null; refreshToken?: string | null; expiresAt?: number | null; mustChangePassword?: boolean };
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
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });
      const payload = await response.json() as LoginPayload;
      if (!response.ok || !payload.success || !payload.data?.accessToken) {
        throw new Error(payload.error?.message || 'Sign-in failed. Check your details and try again.');
      }
      sessionStorage.setItem('hms-session', JSON.stringify(payload.data));
      router.push(payload.data.mustChangePassword ? '/change-password' : '/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign-in failed. Please try again.');
      setBusy(false);
    }
  }

  return <main className="login-shell">
    <section className="login-panel" aria-labelledby="login-title">
      <header className="login-brand-area">
        <div className="login-brand" aria-label="Hargeisa Group Hospital">
          <Image src="/logo.png" alt="Hargeisa Group Hospital" width={58} height={58} priority />
          <span><strong>Hargeisa Group</strong><small>HOSPITAL MANAGEMENT</small></span>
        </div>
        <div className="login-institution">
          <span><strong>REPUBLIC OF SOMALILAND</strong><small>MINISTRY OF HEALTH DEVELOPMENT</small></span>
        </div>
      </header>

      <div className="login-content">
        <h1 id="login-title">Welcome back</h1>
        <p className="login-intro">Sign in to access your hospital workspace.</p>

        <form onSubmit={signIn} className="login-form">
          <label htmlFor="identifier">Email, phone, or username</label>
          <div className="login-field">
            <Icon name="user" size={17} />
            <input id="identifier" autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="Enter your email, phone, or username" required disabled={busy} />
          </div>

          <label htmlFor="password">Password</label>
          <div className="login-field">
            <Icon name="lock" size={17} />
            <input id="password" type={passwordVisible ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" required disabled={busy} />
            <button className="password-visibility" type="button" aria-label={passwordVisible ? 'Hide password' : 'Show password'} aria-pressed={passwordVisible} onClick={() => setPasswordVisible((visible) => !visible)} disabled={busy}><Icon name={passwordVisible ? 'eye-off' : 'eye'} size={18} /></button>
          </div>

          {error && <div className="login-error" role="alert"><span className="login-error-icon"><Icon name="shield" size={16} /></span><span><strong>Unable to sign in</strong><small>{error}</small></span></div>}
          <button className="login-submit" type="submit" disabled={busy}>{busy ? <><span className="login-spinner" aria-hidden="true" />Signing in securely…</> : 'Sign in'}</button>
        </form>

        <div className="login-security"><Icon name="shield" size={15} /><span>Secure hospital access</span></div>
      </div>
    </section>

    <aside className="login-visual" aria-label="Hargeisa Group Hospital">
      {/* Photo by Klaus Nielsen via Pexels; downloaded locally for reliable delivery. */}
      <Image
        className="login-visual-image"
        src="/login-healthcare.jpg"
        alt="A healthcare professional reviewing a patient’s chart with them"
        fill
        priority
        sizes="(max-width: 900px) 100vw, 58vw"
      />
      <div className="login-visual-brand">
        <span>HARGEISA GROUP</span>
        <h2>Care that<br />works together.</h2>
        <p>Hargeisa Group Hospital · Hospital Management</p>
      </div>
    </aside>
  </main>;
}
