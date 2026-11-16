'use client';

import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';

export function SupportWorkspace() {
  const shell = useHospitalContext();
  const canManageAccess = shell?.context.permissions.includes('users.read') ?? false;

  return <main className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
    <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <p className="text-xs font-semibold uppercase tracking-[.13em] text-blue-700">System</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Support</h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Help for your {shell?.context.organizationName || 'hospital'} workspace and account.</p>
    </header>

    <section className="grid gap-4 md:grid-cols-2" aria-label="Support resources">
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Account and sign-in</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">Review your account details, security settings, and effective permissions.</p>
        <Link href="/settings" className="mt-4 inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">Open account settings</Link>
      </article>
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Access to a module</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">Module access is managed by your hospital administrator. Tell them the module name and the action you need access to.</p>
        {canManageAccess && <Link href="/users-access" className="mt-4 inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">Open Users &amp; Access</Link>}
      </article>
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:col-span-2">
        <h2 className="text-base font-semibold text-slate-900">Reporting a problem</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">Use your hospital’s approved support channel and include the page, approximate time, and a short description of what happened. Avoid sending patient details through unapproved channels.</p>
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">An in-app support request inbox is not connected in this workspace.</p>
      </article>
    </section>
  </main>;
}
