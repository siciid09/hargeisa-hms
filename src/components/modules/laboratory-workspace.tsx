'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { LaboratoryOverview } from './laboratory/laboratory-overview';
import type { LaboratoryTab } from './laboratory/laboratory-overview';
import { LaboratoryOrders } from './laboratory/laboratory-orders';
import { LaboratorySpecimens } from './laboratory/laboratory-specimens';
import { LaboratoryResults } from './laboratory/laboratory-results';
import { LaboratoryCatalog } from './laboratory/laboratory-catalog';
import { LabEmpty, LabLoading } from './laboratory/laboratory-shared';

const tabs: Array<{ id: LaboratoryTab; label: string; permission: string }> = [
  { id: 'overview', label: 'Overview', permission: '' },
  { id: 'orders', label: 'Orders', permission: 'lab_orders.read' },
  { id: 'specimens', label: 'Specimens', permission: 'specimens.read' },
  { id: 'results', label: 'Results', permission: 'lab_results.read' },
  { id: 'catalog', label: 'Test catalog', permission: 'lab_test_catalog.read' },
];

export function LaboratoryWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const permissions = useMemo(() => new Set(shell?.context.permissions ?? []), [shell?.context.permissions]);
  const available = useMemo(() => tabs.filter((tab) => !tab.permission || permissions.has(tab.permission)), [permissions]);
  const [tab, setTab] = useState<LaboratoryTab>('overview');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterCritical, setFilterCritical] = useState('');
  const [initialResultId, setInitialResultId] = useState('');
  const [initialOrderId, setInitialOrderId] = useState('');
  const [specimenCode, setSpecimenCode] = useState('');
  const routeInitialized = useRef(false);
  const consumeInitialResult = useCallback(() => setInitialResultId(''), []);

  useEffect(() => {
    if (!shell || routeInitialized.current) return;
    const timer = window.setTimeout(() => {
      routeInitialized.current = true;
      const params = new URLSearchParams(window.location.search);
      const resultId = params.get('resultId');
      const status = params.get('status') || '';
      const critical = params.get('critical') || '';
      const openOrder = params.get('open');
      if (openOrder && /^[0-9a-f-]{36}$/i.test(openOrder) && permissions.has('lab_orders.read')) {
        setInitialOrderId(openOrder);
        setTab('orders');
      } else if (resultId && permissions.has('lab_results.read')) {
        setInitialResultId(resultId);
        setTab('results');
      } else if (available.length && !available.some((item) => item.id === tab)) setTab(available[0].id);
      setFilterStatus(status);
      setFilterCritical(critical);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [available, permissions, shell, tab]);

  if (!shell) return <DsPage area="auto" aria-busy="true" className="lab-workspace module-view"><LabLoading label="Loading your Laboratory access"/></DsPage>;
  if (!available.length) return <DsPage area="auto" className="lab-workspace module-view"><LabEmpty title="Laboratory access unavailable" detail="Your account does not have permission to read any Laboratory workspace."/></DsPage>;

  function chooseTab(next: LaboratoryTab, status?: string) {
    setTab(next); setFilterStatus(status ?? ''); setFilterCritical(''); setInitialResultId(''); setSpecimenCode('');
  }

  return <DsPage area="clinical" className="lab-workspace module-view">
    <DsPageHeader title="Laboratory" description="Orders, specimens, results and the test list. Each order: collect the specimen, enter the results, then verify them." icon="flask" actions={<><div className="lab-organization-context">{shell.context.organizationName}</div></>} />
    <nav className="lab-tabs" aria-label="Laboratory sections">{available.map((item) => <button type="button" key={item.id} className={tab === item.id ? 'selected' : ''} aria-current={tab === item.id ? 'page' : undefined} onClick={() => chooseTab(item.id)}>{item.label}</button>)}</nav>
    {tab === 'overview' && <LaboratoryOverview token={token} permissions={permissions} onOpen={(next, filter) => {
      chooseTab(next, filter && ['draft', 'submitted', 'in_progress', 'pending', 'collected', 'processing', 'preliminary'].includes(filter) ? filter : '');
      if (next === 'results' && filter === 'critical') setFilterCritical('true');
    }}/>}
    {tab === 'orders' && <LaboratoryOrders key={filterStatus || 'all-orders'} token={token} permissions={permissions} initialStatus={filterStatus} initialOrderId={initialOrderId} onSpecimenCollected={(code) => { setTab('specimens'); setFilterStatus(''); setSpecimenCode(code); }}/>}
    {tab === 'specimens' && <LaboratorySpecimens key={`${filterStatus || 'all-specimens'}-${specimenCode}`} token={token} permissions={permissions} initialStatus={filterStatus} initialCode={specimenCode}/>}
    {tab === 'results' && <LaboratoryResults key={`${filterStatus}-${filterCritical}`} token={token} permissions={permissions} initialStatus={filterStatus} initialCritical={filterCritical} initialResultId={initialResultId} onInitialResultConsumed={consumeInitialResult}/>}
    {tab === 'catalog' && <LaboratoryCatalog token={token} permissions={permissions}/>}
  </DsPage>;
}
