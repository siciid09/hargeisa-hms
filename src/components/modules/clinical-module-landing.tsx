'use client';

import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';

type WorkflowLink = { label: string; href: string; requiredPermissions: string[] };

export function ClinicalModuleLanding({
  title,
  description,
  requiredAnyPermissions,
  workflows,
  status,
}: {
  title: string;
  description: string;
  requiredAnyPermissions: string[];
  workflows: WorkflowLink[];
  status: string;
}) {
  const shell = useHospitalContext();
  const permissions = new Set(shell?.context.permissions ?? []);
  const allowed = requiredAnyPermissions.some((permission) => permissions.has(permission));

  return <main className="mx-auto w-full max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
    <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <p className="text-xs font-semibold uppercase tracking-[.13em] text-blue-700">Clinical module · {shell?.context.organizationName}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">{title}</h1>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">{description}</p>
    </header>

    {!allowed ? <section role="alert" className="rounded-xl border border-amber-200 bg-white p-5 text-sm text-amber-900">
      <h2 className="font-semibold">Access restricted</h2>
      <p className="mt-1">Your account does not have a permission required to open this module. API authorization remains enforced independently.</p>
    </section> : <>
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Workflow availability">
        <h2 className="text-sm font-semibold text-slate-900">Current workflow status</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">{status}</p>
      </section>
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">Available existing workflows</h2>
        {workflows.length ? <ul className="mt-3 divide-y divide-slate-100">{workflows.map((workflow) => {
          const canOpen = workflow.requiredPermissions.every((permission) => permissions.has(permission));
          return <li key={workflow.href} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-slate-700">{workflow.label}</span>
            {canOpen ? <Link className="text-sm font-semibold text-blue-700 hover:underline" href={workflow.href}>Open workflow</Link>
              : <span className="text-xs text-slate-500">Requires {workflow.requiredPermissions.join(' and ')}</span>}
          </li>;
        })}</ul> : <p className="mt-2 text-sm text-slate-600">A dedicated user interface is not available yet. This page does not create or modify clinical records.</p>}
      </section>
    </>}
  </main>;
}
