'use client';

// Fix notes 2026-11-24 G10: one banner across the HMS when the connection is down or slow, removed
// as soon as requests answer normally again. It watches the app's own /api/ requests.
import { useEffect, useState } from 'react';

type State = 'ok' | 'offline' | 'unreachable' | 'slow';
const SLOW_MS = 8_000;

type Tracker = { pending: Map<number, number>; listeners: Set<() => void>; failed: boolean; lastOk: number; next: number };
declare global { interface Window { __hmsConnection?: Tracker } }

/** Wrap fetch once so every API call reports start, success and network failure. */
function tracker(): Tracker {
  if (window.__hmsConnection) return window.__hmsConnection;
  const t: Tracker = { pending: new Map(), listeners: new Set(), failed: false, lastOk: Date.now(), next: 1 };
  const original = window.fetch.bind(window);
  const notify = () => t.listeners.forEach((listener) => listener());
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('/api/')) return original(input, init);
    const id = t.next++;
    t.pending.set(id, Date.now());
    try {
      const response = await original(input, init);
      t.failed = false; t.lastOk = Date.now();
      return response;
    } catch (error) {
      // Aborted requests (page changed, timeout we set) are not a connection problem.
      if (!(error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError'))) t.failed = true;
      throw error;
    } finally { t.pending.delete(id); notify(); }
  };
  window.__hmsConnection = t;
  return t;
}

export function ConnectionBanner() {
  const [state, setState] = useState<State>('ok');
  useEffect(() => {
    const t = tracker();
    let lastPing = 0;
    const check = () => {
      const now = Date.now();
      // While the server cannot be reached, ask every 10 s whether it is back (any answer counts).
      if ((t.failed || !navigator.onLine) && now - lastPing > 10_000) { lastPing = now; void window.fetch('/api/v1/health', { cache: 'no-store' }).catch(() => undefined); }
      const slow = [...t.pending.values()].some((started) => now - started > SLOW_MS);
      setState(!navigator.onLine ? 'offline' : t.failed ? 'unreachable' : slow ? 'slow' : 'ok');
    };
    t.listeners.add(check);
    const timer = window.setInterval(check, 1_000);
    window.addEventListener('online', check); window.addEventListener('offline', check);
    check();
    return () => { t.listeners.delete(check); window.clearInterval(timer); window.removeEventListener('online', check); window.removeEventListener('offline', check); };
  }, []);
  if (state === 'ok') return null;
  const text = state === 'offline' ? 'No internet connection. Your work is not saved until the connection is back.'
    : state === 'unreachable' ? 'Cannot reach the hospital server. Check the connection; the page will update when it is back.'
      : 'Connection is slow — retrying…';
  return <div role="status" aria-live="polite" className={`connection-banner connection-banner-${state}`}>{text}</div>;
}
