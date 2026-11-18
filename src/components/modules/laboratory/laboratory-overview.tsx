'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatLabDate, labPage, queryPath } from './laboratory-api';
import { LabEmpty, LabLoading, LabNotice, SectionHeading, StatusPill } from './laboratory-shared';

export type LaboratoryTab = 'overview' | 'orders' | 'specimens' | 'results' | 'catalog';
type Metric = { id: string; label: string; detail: string; count: number; tab: LaboratoryTab; status?: string; critical?: boolean };
type LabOverviewProps = { token: string; permissions: Set<string>; onOpen: (tab: LaboratoryTab, filter?: string) => void };

function countPath(endpoint: string, key: string, value: string) {
  const params = new URLSearchParams({ limit: '1', offset: '0', [key]: value });
  return queryPath(endpoint, params);
}

export function LaboratoryOverview({ token, permissions, onOpen }: LabOverviewProps) {
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [recent, setRecent] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  const reload = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
    setLoading(true);
    setError('');
    const tasks: Array<Promise<Metric | null>> = [];
    const enqueue = (endpoint: string, key: string, value: string, id: string, label: string, detail: string, tab: LaboratoryTab, status?: string, critical?: boolean) => {
      tasks.push(labPage<Record<string, unknown>>(token, countPath(endpoint, key, value), controller.signal)
        .then((result) => ({ id, label, detail, count: result.total, tab, status, critical })));
    };

    if (permissions.has('lab_orders.read')) {
      enqueue('/api/v1/lab-orders', 'status', 'draft', 'draft-orders', 'Draft orders', 'Awaiting submission', 'orders', 'draft');
      enqueue('/api/v1/lab-orders', 'status', 'submitted', 'submitted-orders', 'Submitted orders', 'Ready for Laboratory work', 'orders', 'submitted');
      enqueue('/api/v1/lab-orders', 'status', 'in_progress', 'active-orders', 'In-progress orders', 'Currently being processed', 'orders', 'in_progress');
    }
    if (permissions.has('specimens.read')) {
      enqueue('/api/v1/specimens', 'status', 'pending', 'pending-specimens', 'Awaiting collection', 'Pending specimens', 'specimens', 'pending');
      enqueue('/api/v1/specimens', 'status', 'collected', 'collected-specimens', 'Awaiting receipt', 'Collected specimens', 'specimens', 'collected');
      enqueue('/api/v1/specimens', 'status', 'processing', 'processing-specimens', 'Specimens processing', 'Processing workflow', 'specimens', 'processing');
    }
    if (permissions.has('lab_results.read')) {
      enqueue('/api/v1/lab-results', 'resultStatus', 'preliminary', 'verification-results', 'Awaiting verification', 'Preliminary results', 'results', 'preliminary');
      enqueue('/api/v1/lab-results', 'criticalResult', 'true', 'critical-results', 'Critical results', 'Open to review notification state', 'results', '', true);
    }

    const recentRequest = permissions.has('lab_results.read')
      ? labPage<Record<string, unknown>>(token, '/api/v1/lab-results?limit=5&offset=0', controller.signal).then((result) => result.items)
      : Promise.resolve([] as Record<string, unknown>[]);

    void Promise.all([Promise.all(tasks), recentRequest])
      .then(([metricResults, recentResults]) => {
        setMetrics(metricResults.filter((value): value is Metric => value !== null));
        setRecent(recentResults);
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setError(cause instanceof Error ? cause.message : 'Laboratory overview could not be loaded.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });

    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [permissions, revision, token]);

  return <div className="lab-overview">
    <SectionHeading title="Operational overview" description="Live work queue totals from the Laboratory services." action={<button type="button" className="lab-button lab-button-secondary btn-tone btn-secondary" onClick={reload} disabled={loading}>Refresh</button>}/>
    {error && <LabNotice kind="error" onDismiss={() => setError('')}>{error}</LabNotice>}
    {loading && metrics.length === 0 ? <div className="lab-overview-loading"><LabLoading label="Loading Laboratory work queues"/></div>
      : metrics.length === 0 ? <LabEmpty title="No Laboratory queues available" detail="Your account does not have read access to a Laboratory work queue."/>
        : <div className="lab-metric-grid">{metrics.map((metric) => <button type="button" className="lab-metric-card" key={metric.id} onClick={() => onOpen(metric.tab, metric.critical ? 'critical' : metric.status)}>
          <span className="lab-metric-label">{metric.label}</span><strong aria-live="polite">{metric.count.toLocaleString()}</strong><small>{metric.detail}</small>
        </button>)}</div>}

    {permissions.has('lab_results.read') && <section className="lab-recent-section" aria-labelledby="lab-recent-title">
      <div className="lab-recent-heading"><div><h2 id="lab-recent-title">Recent results</h2><p>Latest results returned by the Laboratory service.</p></div><button type="button" className="lab-text-button btn-tone btn-view" onClick={() => onOpen('results')}>Open results</button></div>
      {loading && recent.length === 0 ? <LabLoading label="Loading recent results"/>
        : recent.length === 0 ? <p className="lab-muted">No results are available yet.</p>
          : <div className="lab-table-scroll"><table className="lab-table"><caption className="lab-visually-hidden">Recent laboratory results</caption><thead><tr><th>Patient</th><th>Test</th><th>Status</th><th>Reported</th><th>Critical</th></tr></thead><tbody>{recent.map((row) => <tr key={String(row.id)}>
            <td><strong>{String(row.patientName || row.patientId || 'Patient unavailable')}</strong>{Boolean(row.mrn) && <small>{String(row.mrn)}</small>}</td>
            <td><strong>{String(row.orderedTestName || 'Legacy test not recorded')}</strong>{Boolean(row.orderedTestCode) && <small>{String(row.orderedTestCode)}</small>}</td>
            <td><StatusPill status={String(row.resultStatus || 'unknown')}/></td>
            <td>{formatLabDate(row.resultedAt || row.createdAt)}</td>
            <td>{row.criticalResult ? <StatusPill status="critical" critical/> : '—'}</td>
          </tr>)}</tbody></table></div>}
    </section>}
  </div>;
}
