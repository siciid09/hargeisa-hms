'use client';

import { useCallback, useEffect, useState } from 'react';

export const LAB_PAGE_SIZE = 20;

export type ApiEnvelope<T> = {
  success?: boolean;
  data?: T;
  meta?: { total?: number; page?: number; limit?: number; totalPages?: number };
  error?: { message?: string; code?: string };
};

export type LabPage<T> = { items: T[]; total: number };

export class LabApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'LabApiError';
  }
}

export async function labRequest<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, cache: 'no-store' });
  } catch {
    throw new LabApiError('The Laboratory service could not be reached. Check your connection and retry.', 0);
  }

  let envelope: ApiEnvelope<T>;
  try {
    envelope = await response.json() as ApiEnvelope<T>;
  } catch {
    throw new LabApiError('The Laboratory service returned an unreadable response.', response.status);
  }

  if (!response.ok || envelope.success !== true || envelope.data === undefined) {
    const message = response.status === 401
      ? 'Your session has expired. Sign in again to continue.'
      : response.status === 403
        ? 'Your account does not have permission for this Laboratory action.'
        : response.status === 404
          ? 'This Laboratory record is no longer available in your organization. Refresh and try again.'
          : response.status === 409
            ? envelope.error?.message || 'This record conflicts with its current workflow state. Refresh and try again.'
            : envelope.error?.message || 'The Laboratory request could not be completed.';
    throw new LabApiError(message, response.status, envelope.error?.code);
  }

  return envelope.data;
}

export async function labPage<T>(token: string, path: string, signal?: AbortSignal): Promise<LabPage<T>> {
  const headers = new Headers({ Accept: 'application/json' });
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(path, { headers, cache: 'no-store', signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new LabApiError('The Laboratory service could not be reached. Check your connection and retry.', 0);
  }

  let envelope: ApiEnvelope<unknown>;
  try {
    envelope = await response.json() as ApiEnvelope<unknown>;
  } catch {
    throw new LabApiError('The Laboratory service returned an unreadable response.', response.status);
  }

  if (!response.ok || envelope.success !== true || envelope.data === undefined) {
    const message = response.status === 401
      ? 'Your session has expired. Sign in again to continue.'
      : response.status === 403
        ? 'Your account does not have permission to read this Laboratory data.'
        : envelope.error?.message || 'Laboratory records could not be loaded.';
    throw new LabApiError(message, response.status, envelope.error?.code);
  }

  if (Array.isArray(envelope.data)) {
    return { items: envelope.data as T[], total: envelope.meta?.total ?? envelope.data.length };
  }
  if (envelope.data && typeof envelope.data === 'object') {
    const page = envelope.data as { items?: unknown; total?: unknown };
    if (Array.isArray(page.items)) {
      return { items: page.items as T[], total: Number(page.total ?? envelope.meta?.total ?? page.items.length) };
    }
  }
  return { items: [], total: Number(envelope.meta?.total ?? 0) };
}

export function useLabPage<T>(token: string, path: string) {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!path) {
      const timer = window.setTimeout(() => {
        setItems([]);
        setTotal(0);
        setLoading(false);
        setError('');
      }, 0);
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError('');
      void labPage<T>(token, path, controller.signal)
        .then((page) => { setItems(page.items); setTotal(page.total); })
        .catch((cause: unknown) => {
          if (cause instanceof DOMException && cause.name === 'AbortError') return;
          setError(cause instanceof Error ? cause.message : 'Laboratory records could not be loaded.');
        })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [path, revision, token]);

  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  return { items, total, loading, error, refresh };
}

export function useDebouncedValue<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [delay, value]);
  return debounced;
}

export function formatLabDate(value: unknown, withTime = true): string {
  if (typeof value !== 'string' && !(value instanceof Date)) return 'Not recorded';
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Not recorded';
  return new Intl.DateTimeFormat(undefined, withTime
    ? { dateStyle: 'medium', timeStyle: 'short' }
    : { dateStyle: 'medium' }).format(date);
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function field(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) if (row[key] !== undefined && row[key] !== null) return row[key];
  return undefined;
}

export function fieldText(row: Record<string, unknown>, ...keys: string[]): string {
  const value = field(row, ...keys);
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

export function displayPatientName(row: Record<string, unknown>): string {
  const explicit = fieldText(row, 'patientName', 'patient_name', 'displayName', 'display_name');
  if (explicit.trim()) return explicit.trim();
  const parts = ['firstName', 'first_name', 'middleName', 'middle_name', 'lastName', 'last_name']
    .map((key) => row[key]).filter((part): part is string => typeof part === 'string' && part.trim().length > 0);
  return parts.join(' ') || fieldText(row, 'patientId', 'patient_id') || 'Patient name unavailable';
}

export function queryPath(endpoint: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? `${endpoint}?${query}` : endpoint;
}
