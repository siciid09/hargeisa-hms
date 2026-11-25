'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';
import { LengthHint } from '@/components/ui/length-hint';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { BedsToClean } from './beds-to-clean';
import { DateTimeField } from '@/components/ui/date-field';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import styles from './housekeeping-workspace.module.css';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';

type Row = Record<string, unknown>;
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Options = { facilities: Row[]; departments: Row[]; locations: Row[]; createScopes: Row[]; permissions: string[]; configuration: Row };
type TaskData = { tasks: Row[]; metrics: Record<string, number>; configuration: Row };
type DetailData = { task: Row; history: Row[]; configuration: Row };
const taskLabels: Record<string, string> = { routine_cleaning: 'Routine cleaning', room_turnover: 'Room turnover', discharge_cleaning: 'Discharge cleaning', scheduled_area_cleaning: 'Scheduled area cleaning', urgent_cleaning_request: 'Urgent cleaning request', special_request: 'Special request' };
const statusLabels: Record<string, string> = { requested: 'Requested', scheduled: 'Scheduled', assigned: 'Assigned', in_progress: 'In progress', completed: 'Completed', verified: 'Verified', returned_for_rework: 'Rework requested', cancelled: 'Cancelled' };
const value = (row: Row | undefined, key: string, fallback = '') => { const result = row?.[key]; return typeof result === 'string' || typeof result === 'number' ? String(result) : fallback; };
const rows = (input: unknown): Row[] => Array.isArray(input) ? input as Row[] : [];
const titleCase = (input: string) => humanizeLabel(input, '');
const readableDate = (input: unknown) => { if (typeof input !== 'string' || !input) return '—'; const date = new Date(input); return Number.isNaN(date.valueOf()) ? '—' : date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }); };
const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}-housekeeping`;
const taskCaps = (task: Row | undefined) => {
  const input = task?.capabilities;
  return new Set(Array.isArray(input) ? input.filter((item): item is string => typeof item === 'string') : []);
};
function operationalReadiness(status: string) { if (status === 'verified') return 'Housekeeping verification recorded'; if (status === 'completed') return 'Cleaning recorded complete'; if (status === 'in_progress') return 'Cleaning in progress'; if (status === 'cancelled') return 'Request cancelled'; if (status === 'returned_for_rework') return 'Further work requested'; return 'Cleaning not yet recorded complete'; }

export function HousekeepingWorkspace() {
  const shell = useHospitalContext();
  const token = shell?.token ?? '';
  const [options, setOptions] = useState<Options | null>(null);
  const [facilityId, setFacilityId] = useState(''); const [departmentId, setDepartmentId] = useState('');
  const [statusFilter, setStatusFilter] = useState(''); const [priorityFilter, setPriorityFilter] = useState(''); const [searchInput, setSearch] = useState(''); const search = useDebouncedValue(searchInput);
  const [taskData, setTaskData] = useState<TaskData | null>(null); const [detail, setDetail] = useState<DetailData | null>(null); const [selectedId, setSelectedId] = useState('');
  const [assignees, setAssignees] = useState<Row[]>([]); const [assigneeScope, setAssigneeScope] = useState(''); const [assigneeId, setAssigneeId] = useState('');
  const [scheduleAt, setScheduleAt] = useState('');
  const [taskType, setTaskType] = useState('routine_cleaning'); const [priority, setPriority] = useState('standard'); const [createDepartmentId, setCreateDepartmentId] = useState(''); const [locationId, setLocationId] = useState('');
  const [title, setTitle] = useState(''); const [description, setDescription] = useState(''); const [completionNote, setCompletionNote] = useState(''); const [reason, setReason] = useState('');
  const [metrics, setMetrics] = useState<Record<string, number>>({}); const [loadingOptions, setLoadingOptions] = useState(true); const [loadingTasks, setLoadingTasks] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [reload, setReload] = useState(0);
  const pendingKeys = useRef(new Map<string, string>());
  const selectedTask = detail?.task && value(detail.task, 'id') === selectedId ? detail.task : undefined;
  const permissions = useMemo(() => new Set(options?.permissions ?? []), [options?.permissions]);
  const selectedCapabilities = useMemo(() => taskCaps(selectedTask), [selectedTask]);

  const api = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers); headers.set('Accept', 'application/json'); headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    let response = await fetch(path, { ...init, headers, cache: 'no-store' });
    if (response.status === 401 && typeof window !== 'undefined') {
      try {
        const session = JSON.parse(sessionStorage.getItem('hms-session') ?? 'null') as { refreshToken?: string; accessToken?: string } | null;
        if (session?.refreshToken) {
          const refresh = await fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }), cache: 'no-store' });
          const renewed = await refresh.json() as Envelope<{ accessToken?: string; refreshToken?: string }>;
          if (refresh.ok && renewed.success && renewed.data?.accessToken) {
            const next = { ...session, ...renewed.data, refreshToken: renewed.data.refreshToken || session.refreshToken };
            sessionStorage.setItem('hms-session', JSON.stringify(next)); headers.set('Authorization', `Bearer ${next.accessToken}`);
            response = await fetch(path, { ...init, headers, cache: 'no-store' });
          }
        }
      } catch { /* The standard API error below covers expired sessions. */ }
    }
    let envelope: Envelope<T>; try { envelope = await response.json() as Envelope<T>; } catch { throw new Error('Housekeeping returned an unreadable response.'); }
    if (!response.ok || !envelope.success || envelope.data === undefined) throw new Error(envelope.error?.message || (response.status === 403 ? 'Your role cannot perform this action in the selected scope.' : 'The Housekeeping request could not be completed.'));
    return envelope.data;
  }, [token]);

  const mutate = useCallback(async (signature: string, path: string, payload: Row) => {
    const key = pendingKeys.current.get(signature) ?? newKey(); pendingKeys.current.set(signature, key);
    setBusy(true); setError(''); setNotice('');
    try {
      await api(path, { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(payload) });
      pendingKeys.current.delete(signature); setNotice('Housekeeping record updated.'); setReason(''); setCompletionNote(''); setReload((current) => current + 1); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The action could not be completed.'); return false; }
    finally { setBusy(false); }
  }, [api]);

  useEffect(() => {
    if (!token) return; let alive = true;
    void api<Options>('/api/v1/housekeeping/options').then((data) => {
      if (!alive) return; setOptions(data);
      setFacilityId((current) => rows(data.facilities).some((item) => value(item, 'id') === current) ? current : value(rows(data.facilities)[0], 'id'));
    }).catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : 'Housekeeping options could not be loaded.'); })
      .finally(() => { if (alive) setLoadingOptions(false); });
    return () => { alive = false; };
  }, [api, token]);

  useEffect(() => {
    if (!token) return; let alive = true;
    const params = new URLSearchParams(); if (facilityId) params.set('facilityId', facilityId); if (departmentId) params.set('departmentId', departmentId);
    if (statusFilter) params.set('status', statusFilter); if (priorityFilter) params.set('priority', priorityFilter); if (search.trim()) params.set('search', search.trim());
    void api<TaskData>(`/api/v1/housekeeping?${params.toString()}`).then((data) => {
      if (!alive) return; setError(''); setTaskData(data); setMetrics(data.metrics ?? {});
      const found = rows(data.tasks); setSelectedId((current) => found.some((item) => value(item, 'id') === current) ? current : value(found[0], 'id'));
    }).catch((cause) => { if (alive) { setTaskData(null); setError(cause instanceof Error ? cause.message : 'Tasks could not be loaded.'); } })
      .finally(() => { if (alive) setLoadingTasks(false); });
    return () => { alive = false; };
  }, [api, departmentId, facilityId, priorityFilter, reload, search, statusFilter, token]);

  useEffect(() => {
    if (!token || !selectedId) return; let alive = true;
    void api<DetailData>(`/api/v1/housekeeping/${encodeURIComponent(selectedId)}`).then((data) => { if (alive) setDetail(data); })
      .catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : 'Task history could not be loaded.'); });
    return () => { alive = false; };
  }, [api, reload, selectedId, token]);

  useEffect(() => {
    if (!token || !selectedTask || !selectedCapabilities.has('housekeeping.assign')) return;
    let alive = true; const params = new URLSearchParams({ facilityId: value(selectedTask, 'facilityId') });
    if (value(selectedTask, 'departmentId')) params.set('departmentId', value(selectedTask, 'departmentId'));
    void api<Row[]>(`/api/v1/housekeeping/assignees?${params.toString()}`).then((data) => {
      if (!alive) return; const found = rows(data); setAssignees(found); setAssigneeScope(`${value(selectedTask, 'facilityId')}:${value(selectedTask, 'departmentId')}`); setAssigneeId((current) => found.some((item) => value(item, 'id') === current) ? current : value(found[0], 'id'));
    }).catch(() => {});
    return () => { alive = false; };
  }, [api, selectedCapabilities, selectedTask, token]);

  const tasks = rows(taskData?.tasks); const facilities = rows(options?.facilities); const allDepartments = rows(options?.departments); const allLocations = rows(options?.locations);
  const departmentOptions = allDepartments.filter((item) => (value(item, 'facilityId') || value(item, 'facility_id')) === facilityId);
  const locationOptions = allLocations.filter((item) => (value(item, 'facilityId') || value(item, 'facility_id')) === facilityId && (!createDepartmentId || !(value(item, 'departmentId') || value(item, 'department_id')) || (value(item, 'departmentId') || value(item, 'department_id')) === createDepartmentId));
  const currentAssigneeScope = selectedTask ? `${value(selectedTask, 'facilityId')}:${value(selectedTask, 'departmentId')}` : '';
  const assigneeOptions = assigneeScope === currentAssigneeScope ? assignees : [];
  const requestedLocation = locationOptions.find((item) => value(item, 'id') === locationId);
  const effectiveCreateDepartment = createDepartmentId || value(requestedLocation, 'departmentId') || value(requestedLocation, 'department_id');
  const canCreateInScope = rows(options?.createScopes).some((scope) => value(scope, 'facility_id') === facilityId && (!value(scope, 'department_id') || value(scope, 'department_id') === effectiveCreateDepartment));
  const canCreate = permissions.has('housekeeping.create') && canCreateInScope; const status = value(selectedTask, 'status');
  const assignAction = status === 'assigned' ? 'reassign' : 'assign';

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload: Row = { facilityId, departmentId: createDepartmentId || null, locationId: locationId || null, taskType, title: title.trim(), description: description.trim() || null, priority };
    if (await mutate(`create:${JSON.stringify(payload)}`, '/api/v1/housekeeping', payload)) { setTitle(''); setDescription(''); setLocationId(''); }
  }
  function act(action: string, payload: Row) { if (!selectedTask) return; return mutate(`${selectedId}:${action}`, `/api/v1/housekeeping/${encodeURIComponent(selectedId)}/${action}`, payload); }
  const scheduledEditable = ['requested', 'scheduled', 'assigned'].includes(status);

  return <DsPage area="operations" className={styles.page}>
    <DsPageHeader title="Housekeeping operations" description="Manage room and area cleaning requests, assignments, completion, and optional operational verification." icon="broom" actions={<><label className={styles.scopeLabel}>Facility<select value={facilityId} onChange={(event) => { setFacilityId(event.target.value); setDepartmentId(''); }} disabled={loadingOptions}><option value="">All authorized facilities</option>{facilities.map((item) => <option key={value(item, 'id')} value={value(item, 'id')}>{value(item, 'name')}</option>)}</select></label></>} />
    {token && <BedsToClean token={token} />}
    {(error || notice) && <div className={error ? styles.errorNotice : styles.successNotice} role={error ? 'alert' : 'status'}>{error || notice}</div>}

    <section className={styles.metricGrid} aria-label="Operational Housekeeping summary">
      <Metric label="Open work" value={metrics.open ?? 0} hint="Requests not yet finished" tone="blue" />
      <Metric label="Past scheduled time" value={metrics.overdueScheduled ?? 0} hint="Awaiting a start or completion" tone="amber" />
      <Metric label="In progress" value={metrics.inProgress ?? 0} hint="Work currently underway" tone="teal" />
      <Metric label="Completed today" value={metrics.completedToday ?? 0} hint="Completion recorded today" tone="green" />
      <Metric label="Optional review" value={metrics.optionalVerificationPending ?? 0} hint="Verification policy is not configured" tone="violet" />
      <Metric label="Rework requested" value={metrics.returnedForRework ?? 0} hint="Further work was requested" tone="rose" />
    </section>
    <section className={styles.policyNote}><span className={styles.policyMark} aria-hidden="true">i</span><div><strong>Operational cleaning status</strong><p>Verification policy and local task type configuration are <b>NOT_CONFIGURED</b>. Priority only orders this queue. Housekeeping does not change bed, admission, or clinical availability.</p></div><span className={styles.noteTag}>NO CLINICAL RULES</span></section>

    <div className={styles.contentGrid}>
      <section className={styles.queuePanel} aria-labelledby="queue-title">
        <div className={styles.panelHeader}><div><p className={styles.sectionKicker}>Work queue</p><h2 id="queue-title">Housekeeping tasks</h2><p>{loadingTasks ? 'Refreshing authorized work…' : `${tasks.length} tasks in this view`}</p></div><button type="button" className={`${styles.quietButton} btn-tone btn-secondary`} onClick={() => setReload((current) => current + 1)} disabled={loadingTasks}>Refresh</button></div>
        <div className={styles.filters}>
          <label>Department<select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}><option value="">All authorized departments</option>{departmentOptions.map((item) => <option key={value(item, 'id')} value={value(item, 'id')}>{value(item, 'name')}</option>)}</select></label>
          <label>Status<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All statuses</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>Priority<select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}><option value="">All priorities</option><option value="standard">Standard</option><option value="urgent">Urgent</option></select></label>
          <label className={styles.searchField}>Search<input value={searchInput} onChange={(event) => setSearch(event.target.value)} placeholder="Task or room" /></label>
        </div>
        {loadingTasks && !taskData ? <div className={styles.stateBlock}><span className={styles.spinner} />Loading authorized Housekeeping tasks…</div> : tasks.length === 0 ? <div className={styles.stateBlock}><span className={styles.emptyGlyph} aria-hidden="true">⌂</span><strong>No tasks in this view</strong><span>New requests and their history will appear here when recorded.</span></div> : <div className={styles.tableWrap}><table className={styles.taskTable}><thead><tr><th>Task</th><th>Location</th><th>Priority</th><th>Assigned to</th><th>Scheduled</th><th>Status</th></tr></thead><tbody>{tasks.map((task) => {
          const id = value(task, 'id'); const taskStatus = value(task, 'status'); const selected = selectedId === id;
          return <tr key={id} className={selected ? styles.selectedRow : ''}><td><button type="button" className={styles.taskSelect} onClick={() => setSelectedId(id)} aria-current={selected ? 'true' : undefined}><strong>{value(task, 'title')}</strong><span>{taskLabels[value(task, 'taskType')] ?? titleCase(value(task, 'taskType'))}</span></button></td><td><span className={styles.locationName}>{value(task, 'locationName', 'Area not specified')}</span><span className={styles.secondaryText}>{value(task, 'departmentName', value(task, 'facilityName'))}</span></td><td><span className={`${styles.priority} ${value(task, 'priority') === 'urgent' ? styles.priorityUrgent : ''}`}>{value(task, 'priority') === 'urgent' ? 'Urgent' : 'Standard'}</span></td><td>{value(task, 'assigneeName', 'Unassigned')}</td><td>{readableDate(task.scheduledAt)}</td><td><Status status={taskStatus} /></td></tr>;
        })}</tbody></table></div>}
      </section>

      <aside className={styles.detailPanel} aria-label="Selected task details"><RevealMarker openKey={selectedId}/>
        {!selectedTask ? <div className={styles.detailEmpty}><span className={styles.emptyGlyph} aria-hidden="true">▤</span><strong>Select a task</strong><span>Task details and the append-only activity history appear here.</span></div> : <>
          <div className={styles.detailHeader}><div><p className={styles.sectionKicker}>Task detail <span>v{value(selectedTask, 'version', '1')}</span></p><h2>{value(selectedTask, 'title')}</h2></div><Status status={status} /></div>
          <div className={styles.readiness}><span className={status === 'completed' || status === 'verified' ? styles.readinessDotReady : styles.readinessDot} /><div><span>Operational area status</span><strong>{operationalReadiness(status)}</strong></div></div>
          <dl className={styles.detailGrid}><Detail label="Task type" value={taskLabels[value(selectedTask, 'taskType')] ?? titleCase(value(selectedTask, 'taskType'))} /><Detail label="Priority" value={value(selectedTask, 'priority') === 'urgent' ? 'Urgent' : 'Standard'} /><Detail label="Facility" value={value(selectedTask, 'facilityName', '—')} /><Detail label="Department" value={value(selectedTask, 'departmentName', 'General area')} /><Detail label="Room / area" value={value(selectedTask, 'locationName', 'Not specified')} /><Detail label="Requested by" value={value(selectedTask, 'requesterName', '—')} /><Detail label="Scheduled" value={readableDate(selectedTask.scheduledAt)} /><Detail label="Assigned to" value={value(selectedTask, 'assigneeName', 'Unassigned')} /></dl>
          {value(selectedTask, 'description') && <div className={styles.description}><span>Request details</span><p>{value(selectedTask, 'description')}</p></div>}
          <div className={styles.actionArea}>
            {scheduledEditable && selectedCapabilities.has('housekeeping.schedule') && <form className={styles.inlineAction} onSubmit={(event) => { event.preventDefault(); void act('schedule', { expectedVersion: Number(selectedTask.version), scheduledAt: new Date(scheduleAt).toISOString() }); }}><label>Schedule time<DateTimeField value={scheduleAt} onChange={(nextDate) => setScheduleAt(nextDate)} required /></label><button className={`${styles.quietButton} btn-tone btn-confirm`} disabled={busy}>Schedule</button></form>}
            {['requested', 'scheduled', 'returned_for_rework', 'assigned'].includes(status) && selectedCapabilities.has('housekeeping.assign') && <div className={styles.inlineAction}><label>{assignAction === 'reassign' ? 'Reassign staff' : 'Assign staff'}<select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}><option value="">Choose eligible staff</option>{assigneeOptions.map((person) => <option key={value(person, 'id')} value={value(person, 'id')}>{value(person, 'name')} · {value(person, 'department_name')}</option>)}</select></label><button type="button" className={`${styles.primaryButton} btn-tone btn-confirm`} disabled={busy || !assigneeId || !assigneeOptions.length} onClick={() => void act(assignAction, { expectedVersion: Number(selectedTask.version), staffId: assigneeId })}>{assignAction === 'reassign' ? 'Reassign' : 'Assign'}</button></div>}
            {['assigned', 'returned_for_rework'].includes(status) && selectedCapabilities.has('housekeeping.execute') && <button type="button" className={`${styles.primaryButton} btn-tone btn-confirm`} disabled={busy} onClick={() => void act('start', { expectedVersion: Number(selectedTask.version) })}>Start cleaning</button>}
            {status === 'in_progress' && selectedCapabilities.has('housekeeping.execute') && <form className={styles.stackAction} onSubmit={(event) => { event.preventDefault(); void act('complete', { expectedVersion: Number(selectedTask.version), completionNote: completionNote.trim() || null }); }}><label>Completion note <span>Optional operational detail</span><textarea value={completionNote} onChange={(event) => setCompletionNote(event.target.value)} maxLength={500} rows={2} /></label><button className={`${styles.primaryButton} btn-tone btn-confirm`} disabled={busy}>Record completion</button></form>}
            {status === 'completed' && selectedCapabilities.has('housekeeping.verify') && <div className={styles.reviewAction}><p>Verification is optional while local policy remains not configured.</p><button type="button" className={`${styles.primaryButton} btn-tone btn-confirm`} disabled={busy} onClick={() => void act('verify', { expectedVersion: Number(selectedTask.version) })}>Record verification</button></div>}
            {status === 'completed' && selectedCapabilities.has('housekeeping.verify') && <form className={styles.stackAction} onSubmit={(event) => { event.preventDefault(); void act('rework', { expectedVersion: Number(selectedTask.version), reason: reason.trim() }); }}><label>Return for rework <span>Reason required</span><textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={2} maxLength={500} rows={2} required /><LengthHint value={reason} min={2} /></label><button type="submit" className={`${styles.dangerButton} btn-tone btn-confirm`} disabled={busy || reason.trim().length < 2}>Request further work</button></form>}
            {['requested', 'scheduled', 'assigned'].includes(status) && selectedCapabilities.has('housekeeping.cancel') && <form className={styles.cancelAction} onSubmit={(event) => { event.preventDefault(); void act('cancel', { expectedVersion: Number(selectedTask.version), reason: reason.trim() }); }}><label>Cancellation reason<input value={reason} onChange={(event) => setReason(event.target.value)} minLength={2} maxLength={500} required /><LengthHint value={reason} min={2} /></label><button className={`${styles.textDanger} btn-tone btn-danger`} disabled={busy || reason.trim().length < 2}>Cancel request</button></form>}
            {busy && <p className={styles.workingNote} role="status">Saving this action…</p>}
            {!selectedCapabilities.size && <p className={styles.readOnlyNote}>You can see this task but cannot change it.</p>}
          </div>
          <section className={styles.history} aria-labelledby="history-title"><div className={styles.historyHeading}><h3 id="history-title">Task history</h3><span>Append-only</span></div>{!detail?.history.length ? <p className={styles.historyEmpty}>No history is available.</p> : <ol>{detail.history.map((event) => <li key={value(event, 'id')}><span className={styles.timelineDot} /><div className={styles.eventTop}><strong>{titleCase(value(event, 'action'))}</strong><time>{readableDate(event.occurredAt)}</time></div><p>{value(event, 'actorName')}</p>{value(event, 'reason') && <blockquote>{value(event, 'reason')}</blockquote>}{value(event, 'assigneeName') && <p>Assigned to {value(event, 'assigneeName')}</p>}</li>)}</ol>}</section>
        </>}
      </aside>
    </div>

    {permissions.has('housekeeping.create') && !canCreate && <div className={styles.accessNotice} role="status"><strong>Choose a facility and department where you can create Housekeeping requests.</strong><span></span></div>}
    {canCreate && <section className={styles.requestPanel} aria-labelledby="request-title"><div className={styles.panelHeader}><div><p className={styles.sectionKicker}>New work</p><h2 id="request-title">Request housekeeping</h2><p>Use operational details only. Clinical cleaning protocols are not configured in this workspace.</p></div><span className={styles.requestBadge}>Authenticated requester</span></div>
      <form className={styles.requestForm} onSubmit={submitRequest}>
        <label>Task title<input value={title} onChange={(event) => setTitle(event.target.value)} minLength={2} maxLength={180} required placeholder="For example, prepare room for next use" /><LengthHint value={title} min={2} /></label>
        <label>Task type<select value={taskType} onChange={(event) => setTaskType(event.target.value)}>{Object.entries(taskLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Priority<select value={priority} onChange={(event) => setPriority(event.target.value)}><option value="standard">Standard</option><option value="urgent">Urgent</option></select></label>
        <label>Department<select value={createDepartmentId} onChange={(event) => { setCreateDepartmentId(event.target.value); setLocationId(''); }}><option value="">General area / choose if applicable</option>{departmentOptions.map((item) => <option key={value(item, 'id')} value={value(item, 'id')}>{value(item, 'name')}</option>)}</select></label>
        <label>Room or area<select value={locationId} onChange={(event) => setLocationId(event.target.value)}><option value="">No specific location</option>{locationOptions.map((item) => <option key={value(item, 'id')} value={value(item, 'id')}>{value(item, 'name')}{value(item, 'floor') ? ` · ${value(item, 'floor')}` : ''}</option>)}</select></label>
        <label className={styles.descriptionField}>Request details<textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} rows={3} placeholder="Add operational context for the assigned team" /></label>
        <div className={styles.formFooter}><p>Actor, facility, location, and timestamps are recorded and validated by the server.</p><button className={`${styles.primaryButton} btn-tone btn-confirm`} disabled={busy || !facilityId || title.trim().length < 2}>Create request</button></div>
      </form>
    </section>}
    {!loadingOptions && !facilities.length && <div className={styles.accessNotice} role="status"><strong>No Housekeeping scope is configured for this account.</strong><span>Ask an administrator for Housekeeping access.</span></div>}
    <footer className={styles.footer}><span>Housekeeping V1 · Operational workflow</span><span>Task versioning and server-attributed history enabled</span></footer>
  </DsPage>;
}

function Metric({ label, value: count, hint, tone }: { label: string; value: number; hint: string; tone: string }) { return <article className={styles.metricCard}><div className={`${styles.metricTop} ${styles[`metric_${tone}`]}`}><span className={styles.metricIcon} aria-hidden="true">{label.slice(0, 1)}</span><span className={styles.metricTotal}>{count}</span></div><h2>{label}</h2><p>{hint}</p></article>; }
function Status({ status }: { status: string }) { const tone = status === 'completed' || status === 'verified' ? styles.statusDone : status === 'cancelled' ? styles.statusMuted : status === 'returned_for_rework' ? styles.statusRework : status === 'in_progress' ? styles.statusActive : styles.statusOpen; return <span className={`${styles.statusPill} ${tone}`}>{statusLabels[status] ?? titleCase(status)}</span>; }
function Detail({ label, value: detailValue }: { label: string; value: string }) { return <div><dt>{label}</dt><dd>{detailValue}</dd></div>; }
