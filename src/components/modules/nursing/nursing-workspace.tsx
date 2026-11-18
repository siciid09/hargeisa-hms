'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import {
  mapMedicationAdministrationApiError,
  medicationAdministrationReasonPayload,
  validateMedicationAdministrationForm,
  type MedicationAdministrationField,
  type MedicationAdministrationFieldErrors,
} from './medication-administration-form';
import { humanizeLabel } from '@/lib/labels';
import { RevealMarker } from '@/components/ui/use-reveal';
import { RecordLink } from '@/components/ui/record-link';
import { VITALS, vitalFieldName, vitalsToObservations } from '@/lib/vitals';
import { toneClassFor } from '@/lib/button-tone';

type Row = Record<string, unknown>;
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string; details?: unknown } };
type Census = { items: Row[]; total: number; limit: number; offset: number };
type Tab = 'Overview' | 'Assessment' | 'Vitals' | 'Care plan' | 'Tasks' | 'Medication administration' | 'Notes' | 'Handover' | 'Intake / Output' | 'Wounds' | 'History';

const tabs: Array<{ name: Tab; read: string[]; create?: string }> = [
  { name: 'Overview', read: ['nursing_workspace.read'] },
  { name: 'Assessment', read: ['nursing_assessments.read'], create: 'nursing_assessments.create' },
  { name: 'Vitals', read: ['observations.read'], create: 'observations.create' },
  { name: 'Care plan', read: ['care_plans.read'], create: 'care_plans.create' },
  { name: 'Tasks', read: ['nursing_tasks.read'], create: 'nursing_tasks.create' },
  { name: 'Medication administration', read: ['medication_administrations.read'], create: 'medication_administrations.create' },
  { name: 'Notes', read: ['nursing_notes.read'], create: 'nursing_notes.create' },
  { name: 'Handover', read: ['clinical_handovers.read'], create: 'clinical_handovers.create' },
  { name: 'Intake / Output', read: ['intake_output.read'], create: 'intake_output.create' },
  { name: 'Wounds', read: ['wounds.read'], create: 'wounds.create' },
  { name: 'History', read: ['nursing_assessments.read','observations.read','care_plans.read','nursing_tasks.read','medication_administrations.read','nursing_notes.read','clinical_handovers.read','intake_output.read','wounds.read'] },
];

function value(row: Row | null | undefined, ...keys: string[]): string {
  if (!row) return '';
  for (const key of keys) {
    const found = row[key];
    if (typeof found === 'string' || typeof found === 'number') return String(found);
  }
  return '';
}

function list(data: unknown, key?: string): Row[] {
  const target = key && typeof data === 'object' && data !== null ? (data as Row)[key] : data;
  if (Array.isArray(target)) return target.filter((item): item is Row => typeof item === 'object' && item !== null);
  if (typeof target === 'object' && target !== null && Array.isArray((target as Row).items)) return (target as Row).items as Row[];
  return [];
}

function dateTime(input: unknown) {
  if (typeof input !== 'string' && !(input instanceof Date)) return 'Time not recorded';
  const date = new Date(input);
  return Number.isNaN(date.valueOf()) ? 'Time not recorded' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function displayName(row: Row) {
  return [value(row,'preferredName','preferred_name') || value(row,'firstName','first_name'), value(row,'middleName','middle_name'), value(row,'lastName','last_name')].filter(Boolean).join(' ') || 'Patient';
}

function initials(row: Row) {
  return displayName(row).split(/\s+/).slice(0,2).map((part)=>part[0]).join('').toUpperCase() || 'PT';
}

class NursingApiError extends Error {
  constructor(message: string, readonly details?: unknown) {
    super(message);
    this.name = 'NursingApiError';
  }
}

async function api<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init?.body) headers.set('Content-Type','application/json');
  const response = await fetch(path,{...init,headers,cache:'no-store'});
  const payload = await response.json() as Envelope<T>;
  if (!response.ok || !payload.success || payload.data === undefined) throw new NursingApiError(payload.error?.message || (response.status === 403 ? 'Your current role cannot access this Nursing action.' : 'The Nursing request could not be completed.'), payload.error?.details);
  return payload.data;
}

function Panel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white"><header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-900">{title}</h2>{right}</header><div className="p-4">{children}</div></section>;
}

function Field({ label, name, required, type = 'text', placeholder, defaultValue, children }: { label: string; name: string; required?: boolean; type?: string; placeholder?: string; defaultValue?: string; children?: ReactNode }) {
  return <label className="grid gap-1 text-xs font-medium text-slate-700"><span>{label}{required && <span className="text-rose-700"> *</span>}</span>{children || <input className="min-h-10 rounded-md border border-slate-300 px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" name={name} type={type} required={required} placeholder={placeholder} defaultValue={defaultValue} />}</label>;
}

function TextArea({ label, name, required, rows = 3, placeholder, defaultValue }: { label: string; name: string; required?: boolean; rows?: number; placeholder?: string; defaultValue?: string }) {
  return <label className="grid gap-1 text-xs font-medium text-slate-700"><span>{label}{required && <span className="text-rose-700"> *</span>}</span><textarea className="rounded-md border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" name={name} required={required} rows={rows} placeholder={placeholder} defaultValue={defaultValue}/></label>;
}

function Submit({ busy, disabled = false, children = 'Save' }: { busy: boolean; disabled?: boolean; children?: ReactNode }) {
  return <button type="submit" disabled={busy||disabled} className={`min-h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60 ${toneClassFor(children)}`}>{busy ? 'Saving…' : children}</button>;
}

function InlineFieldError({ id, message }: { id: string; message?: string }) {
  return message ? <p id={id} className="mt-1 text-xs font-medium text-rose-800" role="alert">{message}</p> : null;
}

function toIso(value: FormDataEntryValue | null) {
  const raw = typeof value === 'string' ? value : '';
  return raw ? new Date(raw).toISOString() : new Date().toISOString();
}

export function NursingWorkspace({ initialPatientId = '' }: { initialPatientId?: string }) {
  const shell = useHospitalContext();
  const token = shell?.token || '';
  const permissions = useMemo(()=>new Set(shell?.context.permissions || []),[shell?.context.permissions]);
  const [census,setCensus]=useState<Census>({items:[],total:0,limit:25,offset:0});
  const [censusState,setCensusState]=useState<'loading'|'ready'|'error'>('loading');
  const [censusError,setCensusError]=useState('');
  const [queues,setQueues]=useState<Row>({});
  const [staffChoices,setStaffChoices]=useState<Row[]>([]);
  const [queueError,setQueueError]=useState('');
  const [search,setSearch]=useState('');
  const [appliedSearch,setAppliedSearch]=useState('');
  const [wardId,setWardId]=useState('');
  const [offset,setOffset]=useState(0);
  const [selectedId,setSelectedId]=useState(initialPatientId);
  const [summaryResult,setSummaryResult]=useState<{patientId:string;refreshKey:number;data?:Row;error?:string}|null>(null);
  const [activeTab,setActiveTab]=useState<Tab>('Overview');
  const [notice,setNotice]=useState('');
  const [actionError,setActionError]=useState('');
  const [medicationFieldErrors,setMedicationFieldErrors]=useState<MedicationAdministrationFieldErrors>({});
  const [busy,setBusy]=useState(false);
  const [refreshKey,setRefreshKey]=useState(0);

  const applySearch = useCallback(() => {
    setOffset(0);
    setAppliedSearch(search.trim());
  },[search]);

  const allowedTabs=useMemo(()=>tabs.filter((tab)=>tab.read.some((permission)=>permissions.has(permission)) || Boolean(tab.create&&permissions.has(tab.create))),[permissions]);
  const currentTab=allowedTabs.some((tab)=>tab.name===activeTab)?activeTab:(allowedTabs[0]?.name||'Overview');
  const matchingSummary=summaryResult?.patientId===selectedId&&summaryResult.refreshKey===refreshKey?summaryResult:null;
  const summary=matchingSummary?.data||null;
  const summaryError=matchingSummary?.error||'';
  const summaryState: 'idle'|'loading'|'ready'|'error'=!token||!selectedId||!permissions.has('nursing_workspace.read')?'idle':!matchingSummary?'loading':matchingSummary.error?'error':'ready';
  const visibleCensus=census.items;
  const selectedCensus=visibleCensus.find((row)=>value(row,'patientId','patient_id')===selectedId) || null;
  const patient=(summary?.patient as Row|undefined) || selectedCensus;
  const currentAdmission=selectedCensus;

  const reload=useCallback(()=>setRefreshKey((n)=>n+1),[]);
  useEffect(()=>{
    const nextSearch=search.trim();
    if(nextSearch===appliedSearch)return;
    const timer=window.setTimeout(()=>setAppliedSearch(nextSearch),4000);
    return()=>window.clearTimeout(timer);
  },[search,appliedSearch]);
  useEffect(()=>{
    if(!token||!permissions.has('nursing_workspace.read'))return;
    let live=true;
    const load=async()=>{
      setCensusState('loading');setCensusError('');
      const query=new URLSearchParams({limit:String(census.limit),offset:String(offset)});
      if(appliedSearch)query.set('search',appliedSearch);
      if(wardId)query.set('wardId',wardId);
      try{
        const data=await api<Census>(token,`/api/v1/nursing/census?${query}`);
        if(live){setCensus(data);setCensusState('ready');}
      }catch(error){if(live){setCensusState('error');setCensusError(error instanceof Error?error.message:'The inpatient census could not be loaded.');}}
      try{const data=await api<Row>(token,'/api/v1/nursing/queues?limit=30');if(live)setQueues(data);}
      catch(error){if(live)setQueueError(error instanceof Error?error.message:'Nursing queues could not be loaded.');}
      if(permissions.has('nursing_tasks.assign')||permissions.has('clinical_handovers.create')){
        try{const data=await api<{items:Row[]}>(token,'/api/v1/nursing/staff');if(live)setStaffChoices(data.items||[]);}
        catch(error){if(live)setQueueError(error instanceof Error?error.message:'Organization staff choices could not be loaded.');}
      }
    };
    void load();return()=>{live=false;};
  },[token,permissions,census.limit,offset,appliedSearch,wardId,refreshKey]);

  useEffect(()=>{
    if(!token||!selectedId||!permissions.has('nursing_workspace.read'))return;
    let live=true;
    void api<Row>(token,`/api/v1/nursing/patients/${encodeURIComponent(selectedId)}?limit=50`)
      .then((data)=>{if(live)setSummaryResult({patientId:selectedId,refreshKey,data});})
      .catch((error)=>{if(live)setSummaryResult({patientId:selectedId,refreshKey,error:error instanceof Error?error.message:'Nursing history could not be loaded.'});});
    return()=>{live=false;};
  },[token,selectedId,permissions,refreshKey]);

  const submit=async(event:FormEvent<HTMLFormElement>,path:string,payload:(data:FormData)=>Row,method='POST')=>{
    event.preventDefault();const form=event.currentTarget;setBusy(true);setActionError('');setNotice('');
    if(!currentAdmission){setBusy(false);setActionError('Select this patient from the active inpatient census before recording Nursing care.');return;}
    try{await api(token,path,{method,body:JSON.stringify(payload(new FormData(form)))});setNotice('Saved to the patient record.');form.reset();reload();}
    catch(error){setActionError(error instanceof Error?error.message:'The Nursing action could not be saved.');}
    finally{setBusy(false);}
  };
  const recordVitals=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();const form=event.currentTarget;setActionError('');setNotice('');
    if(!currentAdmission){setActionError('Select this patient from the active inpatient census before recording Nursing care.');return;}
    const data=new FormData(form);const {observations,error}=vitalsToObservations(Object.fromEntries(data.entries()));
    if(error){setActionError(error);return;}
    const note=String(data.get('note')||'')||null;const observedAt=toIso(data.get('observedAt'));
    setBusy(true);let saved=0;
    try{for(const observation of observations){await api(token,'/api/v1/nursing/observations',{method:'POST',body:JSON.stringify({...observation,patientId:selectedId,encounterId:value(currentAdmission,'encounterId'),observedAt,note})});saved++;}
      setNotice(`${saved} vital sign${saved===1?'':'s'} saved to the patient record.`);form.reset();reload();}
    catch(cause){const message=cause instanceof Error?cause.message:'Vital signs could not be saved.';setActionError(saved?`${saved} of ${observations.length} saved; the rest failed: ${message}`:message);}
    finally{setBusy(false);}
  };
  const clearMedicationFieldError=(field:MedicationAdministrationField)=>{
    setMedicationFieldErrors((current)=>{
      if(!current[field])return current;
      const next={...current};delete next[field];return next;
    });
    setActionError('');
  };
  const recordMedicationAdministration=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    const form=event.currentTarget;
    setActionError('');setNotice('');
    if(!currentAdmission){setActionError('Select this patient from the active inpatient census before recording Nursing care.');return;}
    const data=new FormData(form);
    const values={
      medicationRequestId:String(data.get('medicationRequestId')||''),
      scheduledAt:String(data.get('scheduledAt')||''),
      administeredAt:String(data.get('administeredAt')||''),
      doseQuantity:String(data.get('doseQuantity')||''),
      doseUnit:String(data.get('doseUnit')||''),
      status:String(data.get('status')||'completed'),
      reason:String(data.get('reason')||''),
      note:String(data.get('note')||''),
    };
    const errors=validateMedicationAdministrationForm(values);
    if(values.medicationRequestId&&!selectedRequests.some((row)=>value(row,'id')===values.medicationRequestId)){
      errors.medicationRequestId='Choose an active medication order.';
    }
    setMedicationFieldErrors(errors);
    const firstInvalid=Object.keys(errors)[0] as MedicationAdministrationField|undefined;
    if(firstInvalid){form.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)?.focus();return;}
    const request=selectedRequests.find((row)=>value(row,'id')===values.medicationRequestId);
    setBusy(true);
    try{
      await api(token,'/api/v1/nursing/medication-administrations',{method:'POST',body:JSON.stringify({
        medicationRequestId:value(request,'id'),patientId:selectedId,encounterId:value(currentAdmission,'encounterId'),medicationId:value(request,'medication_id','medicationId'),
        scheduledAt:toIso(data.get('scheduledAt')),administeredAt:toIso(data.get('administeredAt')),
        doseQuantity:values.doseQuantity?Number(values.doseQuantity):null,doseUnit:values.doseUnit||null,route:value(request,'route')||null,
        status:values.status,...medicationAdministrationReasonPayload(data.get('reason')),note:values.note||null,
      })});
      setMedicationFieldErrors({});setNotice('Saved to the patient record.');form.reset();reload();
    }catch(error){
      if(error instanceof NursingApiError){
        const mapped=mapMedicationAdministrationApiError(error.details,error.message);
        setMedicationFieldErrors(mapped.fieldErrors);setActionError(mapped.generalError);
        const field=Object.keys(mapped.fieldErrors)[0] as MedicationAdministrationField|undefined;
        if(field)form.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
      }else setActionError(error instanceof Error?error.message:'The Nursing action could not be saved.');
    }finally{setBusy(false);}
  };
  const taskAction=async(taskId:string,action:'start'|'complete'|'cancel'|'follow_up')=>{
    setBusy(true);setActionError('');setNotice('');
    const reason=action==='follow_up'?window.prompt('Enter the follow-up disposition and receiving team details:')||'':action==='cancel'?'Cancelled from Nursing work queue':'';
    if(action==='follow_up'&&!reason){setBusy(false);return;}
    try{await api(token,`/api/v1/nursing/tasks/${encodeURIComponent(taskId)}/actions`,{method:'POST',body:JSON.stringify({action,...(reason?{reason}:{})})});setNotice(action==='follow_up'?'Task disposition recorded.':'Task updated.');reload();}
    catch(error){setActionError(error instanceof Error?error.message:'The task could not be updated.');}
    finally{setBusy(false);}
  };
  const acknowledge=async(handoverId:string)=>{
    setBusy(true);setActionError('');
    try{await api(token,`/api/v1/nursing/handovers/${encodeURIComponent(handoverId)}/acknowledgement`,{method:'POST'});setNotice('Handover acknowledged.');reload();}
    catch(error){setActionError(error instanceof Error?error.message:'The handover could not be acknowledged.');}
    finally{setBusy(false);}
  };
  const finalizeNote=async(noteId:string)=>{
    setBusy(true);setActionError('');setNotice('');
    try{await api(token,`/api/v1/nursing/notes/${encodeURIComponent(noteId)}/finalize`,{method:'POST'});setNotice('Nursing note finalized.');reload();}
    catch(error){setActionError(error instanceof Error?error.message:'The Nursing note could not be finalized.');}
    finally{setBusy(false);}
  };
  const assignTask=async(event:FormEvent<HTMLFormElement>,taskId:string)=>{
    event.preventDefault();const assignedToStaffId=String(new FormData(event.currentTarget).get('assignedToStaffId')||'');
    if(!assignedToStaffId)return;setBusy(true);setActionError('');
    try{await api(token,`/api/v1/nursing/tasks/${encodeURIComponent(taskId)}/actions`,{method:'POST',body:JSON.stringify({action:'assign',assignedToStaffId,reason:'Assigned from Nursing work queue'})});setNotice('Task assignment updated.');reload();}
    catch(error){setActionError(error instanceof Error?error.message:'Task assignment could not be updated.');}
    finally{setBusy(false);}
  };
  const selectedRequests=list(summary,'medicationRequests').filter((row)=>value(row,'status')==='active');
  const selectedPlans=list(summary,'carePlans');

  if(!shell)return <main className="mx-auto max-w-7xl p-6"><p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">Loading authenticated Nursing context…</p></main>;
  if(!permissions.has('nursing_workspace.read'))return <main className="mx-auto max-w-4xl p-4 sm:p-8"><Panel title="Nursing workspace unavailable"><p className="text-sm text-slate-600">Your active role does not have permission to view the Nursing workspace.</p><Link className="mt-3 inline-block text-sm font-semibold text-blue-700 hover:underline" href="/dashboard">Return to dashboard</Link></Panel></main>;

  const sectionRows=(key:string)=>list(summary,key);
  const hasRead=(permission:string)=>permissions.has(permission);
  const canCreate=(permission:string)=>permissions.has(permission);
  const nowLocal=new Date().toISOString().slice(0,16);
  const requiredIds=Boolean(patient&&currentAdmission);

  return <main className="mx-auto max-w-[1600px] space-y-4 p-3 pb-10 sm:p-5 lg:p-7">
    <header className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[.12em] text-slate-500">Inpatient operations · {shell.context.organizationName}</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">Nursing</h1><p className="mt-1 text-sm text-slate-600">Organization-scoped inpatient census and Nursing records.</p></div><div className="flex items-center gap-2"><span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">Authenticated · {shell.context.role.name}</span><button type="button" onClick={reload} className="min-h-9 rounded-md border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 btn-tone btn-secondary">Refresh</button></div></div>
    </header>

    {(notice||actionError)&&<div className={`rounded-lg border px-4 py-3 text-sm ${actionError?'border-rose-200 bg-rose-50 text-rose-900':'border-emerald-200 bg-emerald-50 text-emerald-900'}`} role={actionError?'alert':'status'}>{actionError||notice}</div>}
    <div className="grid gap-4 2xl:grid-cols-[minmax(0,1.35fr)_minmax(360px,.65fr)]">
      <Panel title="Active inpatient census" right={<span className="text-xs text-slate-500">{censusState==='ready'?`${census.total} admitted`:''}</span>}>
        <form className="mb-4 grid gap-2 sm:grid-cols-[minmax(200px,1fr)_200px]" onSubmit={(event)=>{event.preventDefault();applySearch();}}>
          <label className="sr-only" htmlFor="nursing-search">Search current inpatients</label><input id="nursing-search" value={search} onChange={(event)=>{setOffset(0);setSearch(event.target.value);}} placeholder="Search patient or MRN" className="min-h-10 rounded-md border border-slate-300 px-3 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/>
          <label className="sr-only" htmlFor="nursing-ward">Filter by ward</label><select id="nursing-ward" value={wardId} onChange={(event)=>{setOffset(0);setWardId(event.target.value);}} className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="">All wards</option>{Array.from(new Map(census.items.filter((row)=>value(row,'wardId')).map((row)=>[value(row,'wardId'),value(row,'wardName')||'Ward'])).entries()).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
        </form>
        {censusState==='loading'?<div className="space-y-2" role="status"><div className="h-12 animate-pulse rounded-md bg-slate-100"/><div className="h-12 animate-pulse rounded-md bg-slate-100"/><span className="sr-only">Loading active inpatient census</span></div>:censusState==='error'?<div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" role="alert">{censusError}</div>:census.items.length===0?<div className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center"><p className="text-sm font-semibold text-slate-800">No active admissions found</p><p className="mt-1 text-xs text-slate-500">The current organization has no matching admitted patients.</p></div>:<div className="overflow-x-auto"><table className="w-full min-w-[800px] border-separate border-spacing-0 text-left"><thead><tr className="text-[11px] uppercase tracking-wide text-slate-500"><th className="border-b border-slate-200 px-3 py-2 font-semibold">Patient</th><th className="border-b border-slate-200 px-3 py-2 font-semibold">Ward / bed</th><th className="border-b border-slate-200 px-3 py-2 font-semibold">Admission</th><th className="border-b border-slate-200 px-3 py-2 font-semibold">Clinical context</th><th className="border-b border-slate-200 px-3 py-2 font-semibold">Action</th></tr></thead><tbody>{census.items.map((row)=><tr key={value(row,'admissionId')} className={selectedId===value(row,'patientId')?'bg-blue-50/70':'hover:bg-slate-50'}><td className="border-b border-slate-100 px-3 py-3"><p className="text-sm font-semibold text-slate-900">{displayName(row)}</p><p className="mt-0.5 text-xs text-slate-500">MRN <RecordLink kind="patient" id={value(row,'patientId')}>{value(row,'medicalRecordNumber')||'not recorded'}</RecordLink></p></td><td className="border-b border-slate-100 px-3 py-3"><p className="text-sm text-slate-800">{value(row,'wardName')||'Ward not assigned'}</p><p className="mt-0.5 text-xs text-slate-500">{[value(row,'roomNumber')&&`Room ${value(row,'roomNumber')}`,value(row,'bedNumber')&&`Bed ${value(row,'bedNumber')}`].filter(Boolean).join(' · ')||'No active bed assignment'}</p></td><td className="border-b border-slate-100 px-3 py-3"><p className="text-xs font-semibold text-slate-800"><RecordLink kind="admission" id={value(row,'admissionId')}>{value(row,'admissionNumber')||'Admission'}</RecordLink></p><p className="mt-0.5 text-xs text-slate-500">{dateTime(row.admittedAt)}</p></td><td className="border-b border-slate-100 px-3 py-3"><div className="space-y-1 text-xs text-slate-700">{Boolean(row.latestVitalAt)&&<p>Latest vital: {value(row,'latestVitalName')} {value(row,'latestVitalValue')||value(row,'latestVitalText')} {value(row,'latestVitalUnit')} · {dateTime(row.latestVitalAt)}</p>}{Boolean(row.activeCarePlanTitle)&&<p>Active plan: {value(row,'activeCarePlanTitle')}</p>}{row.pendingTaskCount!==null&&row.pendingTaskCount!==undefined&&<p>{String(row.pendingTaskCount)} open task(s)</p>}{!row.latestVitalAt&&!row.activeCarePlanTitle&&row.pendingTaskCount==null&&<p className="text-slate-500">No additional Nursing context available.</p>}</div></td><td className="border-b border-slate-100 px-3 py-3"><button type="button" onClick={()=>{setSelectedId(value(row,'patientId'));setActiveTab('Overview');}} className="min-h-8 rounded-md border border-blue-200 bg-white px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-50 btn-tone btn-view">Open</button></td></tr>)}</tbody></table></div>}
        <footer className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500"><span>{census.total?`${offset+1}–${Math.min(offset+census.items.length,census.total)} of ${census.total}`:'Showing 0'}</span><div className="flex gap-2"><button disabled={offset===0||censusState!=='ready'} onClick={()=>setOffset(Math.max(0,offset-census.limit))} className="min-h-8 rounded border border-slate-300 px-2.5 disabled:opacity-40 btn-tone btn-secondary">Previous</button><button disabled={offset+census.limit>=census.total||censusState!=='ready'} onClick={()=>setOffset(offset+census.limit)} className="min-h-8 rounded border border-slate-300 px-2.5 disabled:opacity-40 btn-tone btn-secondary">Next</button></div></footer>
      </Panel>

      <div className="space-y-4">
        <Panel title="Nursing task queue" right={<span className="text-xs text-slate-500">{list(queues,'tasks').length} open</span>}>
          {queueError?<p className="text-sm text-rose-800" role="alert">{queueError}</p>:!hasRead('nursing_tasks.read')?<p className="text-sm text-slate-500">Task queue access is restricted for this role.</p>:list(queues,'tasks').length===0?<p className="text-sm text-slate-500">No open tasks in this organization.</p>:<ul className="divide-y divide-slate-100">{list(queues,'tasks').slice(0,8).map((task)=><li key={value(task,'id')} className="py-3 first:pt-0"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-sm font-semibold text-slate-900">{value(task,'description')}</p><p className="mt-1 text-xs text-slate-600">{value(task,'firstName')} {value(task,'lastName')} · {value(task,'medicalRecordNumber')} · {value(task,'taskType')}</p><p className="mt-1 text-xs text-slate-500">{value(task,'priority')} priority · {value(task,'assigneeName')||'Unassigned'} · Due {dateTime(task.dueAt)}</p></div><span className="rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold uppercase text-amber-800">{value(task,'status').replaceAll('_',' ')}</span></div><div className="mt-2 flex flex-wrap gap-2">{value(task,'status')==='pending'&&hasRead('nursing_tasks.update')&&<button disabled={busy} onClick={()=>void taskAction(value(task,'id'),'start')} className="min-h-8 rounded border border-slate-300 px-2.5 text-xs font-semibold text-slate-700 btn-tone btn-confirm">Start</button>}{value(task,'status')==='in_progress'&&hasRead('nursing_tasks.update')&&<button disabled={busy} onClick={()=>void taskAction(value(task,'id'),'complete')} className="min-h-8 rounded bg-emerald-700 px-2.5 text-xs font-semibold text-white btn-tone btn-confirm">Complete</button>}{!value(task,'status').match(/^(completed|cancelled)$/)&&hasRead('nursing_tasks.update')&&<><button disabled={busy} onClick={()=>void taskAction(value(task,'id'),'cancel')} className="min-h-8 rounded border border-amber-300 px-2.5 text-xs font-semibold text-amber-900 btn-tone btn-danger">Cancel</button><button disabled={busy} onClick={()=>void taskAction(value(task,'id'),'follow_up')} className="min-h-8 rounded border border-sky-300 px-2.5 text-xs font-semibold text-sky-900">Follow-up disposition</button></>}<button onClick={()=>{setSelectedId(value(task,'patientId'));setActiveTab('Tasks');}} className="min-h-8 rounded border border-blue-200 px-2.5 text-xs font-semibold text-blue-800">Patient</button>{permissions.has('nursing_tasks.assign')&&<form onSubmit={(event)=>void assignTask(event,value(task,'id'))} className="flex gap-1"><label className="sr-only" htmlFor={`assignee-${value(task,'id')}`}>Reassign task</label><select id={`assignee-${value(task,'id')}`} name="assignedToStaffId" defaultValue={value(task,'assignedToStaffId')} className="min-h-8 max-w-40 rounded border border-slate-300 bg-white px-2 text-xs"><option value="">Select assignee</option>{staffChoices.map((staff)=><option key={value(staff,'id')} value={value(staff,'id')}>{value(staff,'name')}</option>)}</select><button disabled={busy||!staffChoices.length} className="min-h-8 rounded border border-slate-300 px-2 text-xs font-semibold disabled:opacity-40 btn-tone btn-confirm">Assign</button></form>}</div></li>)}</ul>}
        </Panel>
        <Panel title="Handover queue" right={<span className="text-xs text-slate-500">{list(queues,'handovers').length} awaiting you</span>}>
          {queueError?<p className="text-sm text-rose-800" role="alert">{queueError}</p>:!hasRead('clinical_handovers.read')?<p className="text-sm text-slate-500">Handover queue access is restricted for this role.</p>:list(queues,'handovers').length===0?<p className="text-sm text-slate-500">No unacknowledged handovers are assigned to your staff account.</p>:<ul className="divide-y divide-slate-100">{list(queues,'handovers').slice(0,6).map((handover)=><li key={value(handover,'id')} className="py-3 first:pt-0"><p className="text-sm font-semibold text-slate-900">{value(handover,'firstName')} {value(handover,'lastName')} · {value(handover,'medicalRecordNumber')}</p><p className="mt-1 text-xs text-slate-600">{value(handover,'handoverType')} · from {value(handover,'senderName')||'clinical team'}</p><p className="mt-1 text-xs text-slate-500">{dateTime(handover.handedOverAt)}</p><button disabled={busy||!hasRead('clinical_handovers.acknowledge')} onClick={()=>void acknowledge(value(handover,'id'))} className="mt-2 min-h-8 rounded border border-blue-200 px-2.5 text-xs font-semibold text-blue-800 disabled:opacity-40 btn-tone btn-confirm">Acknowledge</button></li>)}</ul>}
        </Panel>
      </div>
    </div>

    {selectedId&&<section className="space-y-3" aria-label="Selected patient Nursing workspace"><RevealMarker openKey={selectedId}/>
      {patient&&<header className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4"><span className="grid h-11 w-11 place-items-center rounded-full bg-blue-50 text-sm font-semibold text-blue-900">{initials(patient)}</span><div className="min-w-[200px] flex-1"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Patient Nursing record</p><h2 className="text-lg font-semibold text-slate-950"><RecordLink kind="patient" id={selectedId}>{displayName(patient)}</RecordLink></h2><p className="text-xs text-slate-600">MRN {value(patient,'medicalRecordNumber','medical_record_number')||'not recorded'}{value(patient,'sexAtBirth','sex_at_birth')?` · ${value(patient,'sexAtBirth','sex_at_birth')}`:''}{value(patient,'dateOfBirth','date_of_birth')?` · DOB ${String(value(patient,'dateOfBirth','date_of_birth')).slice(0,10)}`:''}</p></div><div className="text-right text-xs text-slate-600">{currentAdmission?<><p className="font-semibold text-slate-800"><RecordLink kind="admission" id={value(currentAdmission,'admissionId')||value(currentAdmission,'id')}>{value(currentAdmission,'admissionNumber')}</RecordLink> · admitted</p><p>{[value(currentAdmission,'wardName'),value(currentAdmission,'roomNumber')&&`Room ${value(currentAdmission,'roomNumber')}`,value(currentAdmission,'bedNumber')&&`Bed ${value(currentAdmission,'bedNumber')}`].filter(Boolean).join(' · ')||'No active bed assignment'}</p></>:<p>This patient is not in the current inpatient census.</p>}</div><Link href={`/patients/${encodeURIComponent(selectedId)}`} className="min-h-9 rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Patient chart</Link></header>}
      {summaryState==='loading'?<p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600" role="status">Loading permitted Nursing history…</p>:summaryState==='error'?<div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900" role="alert">{summaryError}</div>:<>
        <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1" aria-label="Nursing patient sections">{allowedTabs.map((tab)=><button key={tab.name} type="button" onClick={()=>setActiveTab(tab.name)} aria-current={currentTab===tab.name?'page':undefined} className={`min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold ${currentTab===tab.name?'bg-slate-900 text-white':'text-slate-600 hover:bg-slate-100'}`}>{tab.name}</button>)}</nav>
        {currentTab==='Overview'&&<div className="grid gap-3 xl:grid-cols-3">
          <Panel title="Safety context">{hasRead('allergies.read')?sectionRows('allergies').length?<ul className="space-y-2">{sectionRows('allergies').slice(0,5).map((allergy)=><li key={value(allergy,'id')} className="rounded-md border border-amber-200 bg-amber-50 p-2.5"><p className="text-sm font-semibold text-amber-950">{value(allergy,'substance_name')}</p><p className="mt-1 text-xs text-amber-900">{[value(allergy,'criticality'),value(allergy,'reaction_summary')].filter(Boolean).join(' · ')||'Review allergy record'}</p></li>)}</ul>:<p className="text-sm text-slate-500">No allergy records returned.</p>:<p className="text-sm text-slate-500">Allergy information is restricted for this role.</p>}</Panel>
          <Panel title="Latest vital observations">{hasRead('observations.read')?sectionRows('observations').filter((row)=>String(row.category||'').includes('vital')).slice(0,5).length?<ul className="divide-y divide-slate-100">{sectionRows('observations').filter((row)=>String(row.category||'').includes('vital')).slice(0,5).map((observation)=><li key={value(observation,'id')} className="py-2"><p className="text-sm font-semibold text-slate-900">{value(observation,'name')}</p><p className="text-sm text-slate-700">{value(observation,'value_numeric','valueNumeric')||value(observation,'value_text','valueText')||value(observation,'value_boolean','valueBoolean')} {value(observation,'unit')}</p><p className="text-xs text-slate-500">{dateTime(observation.observed_at||observation.observedAt)}</p></li>)}</ul>:<p className="text-sm text-slate-500">No vital-sign observations in this history.</p>:<p className="text-sm text-slate-500">Observation access is restricted.</p>}</Panel>
          <Panel title="Active care plan and work">{hasRead('care_plans.read')&&sectionRows('carePlans').filter((plan)=>value(plan,'status')==='active').slice(0,1).map((plan)=><div key={value(plan,'id')}><p className="text-sm font-semibold text-slate-900">{value(plan,'title')}</p><p className="mt-1 text-xs text-slate-600">Review due {dateTime(plan.review_due_at||plan.reviewDueAt)}</p></div>)}{hasRead('nursing_tasks.read')&&<p className="mt-3 text-xs text-slate-600">{sectionRows('tasks').filter((task)=>['pending','in_progress'].includes(value(task,'status'))).length} open patient task(s)</p>}{(!hasRead('care_plans.read')&&!hasRead('nursing_tasks.read'))&&<p className="text-sm text-slate-500">Care-plan and task context is restricted.</p>}</Panel>
        </div>}

        {currentTab==='Assessment'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Assessment history">{hasRead('nursing_assessments.read')?sectionRows('assessments').length?<ul className="divide-y divide-slate-100">{sectionRows('assessments').map((row)=><li key={value(row,'id')} className="py-3"><div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-semibold text-slate-900">{value(row,'assessment_type')||'Nursing assessment'}</p><span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold uppercase">{value(row,'workflow_status')||'legacy final'}</span></div><p className="mt-1 text-xs text-slate-500">{dateTime(row.assessed_at)} · {value(row,'fall_risk')&&`Fall risk: ${value(row,'fall_risk')}`}</p><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{value(row,'summary')||value(row,'care_needs')||'No narrative summary recorded.'}</p>{value(row,'workflow_status')==='draft'&&permissions.has('nursing_assessments.update')&&<button onClick={()=>void api(token,`/api/v1/nursing/assessments/${encodeURIComponent(value(row,'id'))}/finalize`,{method:'POST'}).then(()=>{setNotice('Assessment finalized.');reload();}).catch((error)=>setActionError(error.message))} className="mt-2 min-h-8 rounded border border-blue-200 px-2.5 text-xs font-semibold text-blue-800 btn-tone btn-confirm">Finalize assessment</button>}</li>)}</ul>:<p className="text-sm text-slate-500">No Nursing assessments recorded.</p>:<p className="text-sm text-slate-500">Assessment history is restricted.</p>}</Panel>
          {canCreate('nursing_assessments.create')&&<Panel title="Record assessment"><form className="grid gap-3 sm:grid-cols-2" onSubmit={(event)=>void submit(event,'/api/v1/nursing/assessments',(data)=>({patientId:selectedId,encounterId:value(currentAdmission,'encounterId'),admissionId:value(currentAdmission,'admissionId')||null,assessmentType:String(data.get('assessmentType')||''),assessedAt:new Date().toISOString(),summary:String(data.get('summary')||''),fallRisk:String(data.get('fallRisk')||'')||null,pressureInjuryRisk:String(data.get('pressureInjuryRisk')||'')||null,nutritionRisk:String(data.get('nutritionRisk')||'')||null,mobilityStatus:String(data.get('mobilityStatus')||'')||null,careNeeds:String(data.get('careNeeds')||'')||null}))}><Field label="Assessment type" name="assessmentType" required/><Field label="Mobility" name="mobilityStatus"/><Field label="Fall risk notes" name="fallRisk"/><Field label="Pressure injury risk notes" name="pressureInjuryRisk"/><Field label="Nutrition risk notes" name="nutritionRisk"/><TextArea label="Summary" name="summary" rows={2}/><div className="sm:col-span-2"><TextArea label="Care needs" name="careNeeds" rows={2}/></div><div className="sm:col-span-2"><Submit busy={busy}>Save draft assessment</Submit></div></form>{!requiredIds&&<p className="mt-2 text-xs text-amber-800">Select an active inpatient before recording an assessment.</p>}</Panel>}</div>}

        {currentTab==='Vitals'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Vital-sign history">{hasRead('observations.read')?sectionRows('observations').filter((row)=>String(row.category||'').includes('vital')).length?<ul className="divide-y divide-slate-100">{sectionRows('observations').filter((row)=>String(row.category||'').includes('vital')).map((row)=><li key={value(row,'id')} className="py-3"><p className="text-sm font-semibold text-slate-900">{value(row,'name')} · {value(row,'value_numeric')||value(row,'value_text')||value(row,'value_boolean')} {value(row,'unit')}</p><p className="mt-1 text-xs text-slate-500">{value(row,'code')} · {dateTime(row.observed_at)} · {value(row,'status')}</p></li>)}</ul>:<p className="text-sm text-slate-500">No vital-sign observations recorded.</p>:<p className="text-sm text-slate-500">Observation history is restricted.</p>}</Panel>
          {canCreate('observations.create')&&<Panel title="Record vital signs"><p className="mb-3 text-xs text-slate-600">Fill in the measurements taken; leave the rest empty. Units are fixed.</p><form className="grid gap-3 sm:grid-cols-2" onSubmit={(event)=>void recordVitals(event)}>{VITALS.map((v)=><label key={v.key} className="grid gap-1 text-sm font-medium text-slate-700">{v.name}<span className="flex items-stretch overflow-hidden rounded-md border border-slate-300 focus-within:ring-2 focus-within:ring-blue-200"><input className="min-h-10 w-full px-3 text-sm outline-none" name={vitalFieldName(v.key)} type="number" inputMode="decimal" min={v.min} max={v.max} step={v.step}/><span className="grid place-items-center bg-slate-100 px-3 text-xs font-semibold text-slate-600">{v.unit}</span></span></label>)}<Field label="Measured at" name="observedAt" type="datetime-local"><input defaultValue={nowLocal} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" name="observedAt" type="datetime-local" required/></Field><TextArea label="Note" name="note" rows={2}/><div className="sm:col-span-2"><Submit busy={busy}>Save vital signs</Submit></div></form>{!requiredIds&&<p className="mt-2 text-xs text-amber-800">Select an active inpatient before recording vital signs.</p>}</Panel>}</div>}

        {currentTab==='Care plan'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Care plans and goals">{hasRead('care_plans.read')?sectionRows('carePlans').length?<ul className="space-y-3">{sectionRows('carePlans').map((plan)=><li key={value(plan,'id')} className="rounded-lg border border-slate-200 p-3"><div className="flex justify-between gap-2"><p className="text-sm font-semibold text-slate-900">{value(plan,'title')}</p><span className="text-xs font-semibold uppercase text-slate-600">{value(plan,'status')}</span></div><p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{value(plan,'description')}</p><p className="mt-1 text-xs text-slate-500">Review due {dateTime(plan.review_due_at||plan.reviewDueAt)}</p>{list(summary,'carePlanGoals').filter((goal)=>value(goal,'care_plan_id')===value(plan,'id')).map((goal)=><p key={value(goal,'id')} className="mt-2 border-l-2 border-blue-300 pl-2 text-xs text-slate-700">Goal · {value(goal,'description')} · {value(goal,'status')}</p>)}{value(plan,'status')==='draft'&&permissions.has('care_plans.update')&&<button onClick={()=>void api(token,`/api/v1/nursing/care-plans/${encodeURIComponent(value(plan,'id'))}/actions`,{method:'POST',body:JSON.stringify({action:'activate'})}).then(()=>{setNotice('Care plan activated.');reload();}).catch((error)=>setActionError(error.message))} className="mt-2 min-h-8 rounded border border-blue-200 px-2.5 text-xs font-semibold text-blue-800 btn-tone btn-confirm">Activate plan</button>}</li>)}</ul>:<p className="text-sm text-slate-500">No care plans recorded.</p>:<p className="text-sm text-slate-500">Care-plan access is restricted.</p>}</Panel>
          {canCreate('care_plans.create')&&<Panel title="Create Nursing care plan"><form className="grid gap-3" onSubmit={(event)=>void submit(event,'/api/v1/nursing/care-plans',(data)=>({patientId:selectedId,encounterId:value(currentAdmission,'encounterId'),title:String(data.get('title')||''),description:String(data.get('description')||'')||null,status:String(data.get('status')||'draft'),startsAt:new Date().toISOString()}))}><Field label="Plan title" name="title" required/><TextArea label="Description" name="description" rows={3}/><Field label="Initial state" name="status"><select name="status" defaultValue="draft" className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="draft">Draft</option><option value="active">Active</option></select></Field><Submit busy={busy}>Create plan</Submit></form><hr className="my-4"/><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">Add a goal</h3><form className="grid gap-3" onSubmit={(event)=>void submit(event,'/api/v1/nursing/care-plans/goals',(data)=>({carePlanId:String(data.get('carePlanId')||''),description:String(data.get('description')||''),targetValue:String(data.get('targetValue')||'')||null,targetDate:String(data.get('targetDate')||'')||null}))}><Field label="Care plan" name="carePlanId" required><select name="carePlanId" required className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="">Select plan</option>{selectedPlans.filter((plan)=>['active','draft'].includes(value(plan,'status'))).map((plan)=><option key={value(plan,'id')} value={value(plan,'id')}>{value(plan,'title')}</option>)}</select></Field><TextArea label="Goal" name="description" required rows={2}/><Field label="Target" name="targetValue"/><Field label="Target date" name="targetDate" type="date"/><Submit busy={busy}>Add goal</Submit></form></Panel>}</div>}

        {currentTab==='Tasks'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Patient tasks">{hasRead('nursing_tasks.read')?sectionRows('tasks').length?<ul className="divide-y divide-slate-100">{sectionRows('tasks').map((task)=><li key={value(task,'id')} className="py-3"><p className="text-sm font-semibold text-slate-900">{value(task,'description')}</p><p className="mt-1 text-xs text-slate-600">{value(task,'task_type')} · {value(task,'priority')} · {value(task,'status')}</p><p className="mt-1 text-xs text-slate-500">Due {dateTime(task.due_at)} · {dateTime(task.created_at)}</p></li>)}</ul>:<p className="text-sm text-slate-500">No Nursing tasks found for this patient.</p>:<p className="text-sm text-slate-500">Task history is restricted.</p>}</Panel>
          {canCreate('nursing_tasks.create')&&<Panel title="Create task"><form className="grid gap-3 sm:grid-cols-2" onSubmit={(event)=>void submit(event,'/api/v1/nursing/tasks',(data)=>({patientId:selectedId,encounterId:value(currentAdmission,'encounterId'),admissionId:value(currentAdmission,'admissionId'),taskType:String(data.get('taskType')||''),description:String(data.get('description')||''),priority:String(data.get('priority')||'normal'),dueAt:data.get('dueAt')?toIso(data.get('dueAt')):null}))}><Field label="Task type" name="taskType" required/><Field label="Priority" name="priority"><select name="priority" defaultValue="normal" className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></Field><div className="sm:col-span-2"><TextArea label="Task description" name="description" required rows={2}/></div><Field label="Due time" name="dueAt" type="datetime-local"/><div className="sm:col-span-2"><Submit busy={busy}>Create task</Submit></div></form><p className="mt-2 text-xs text-slate-500">Assignment is handled through the permission-checked task queue after creation.</p></Panel>}</div>}

        {currentTab==='Medication administration'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Medication administration history">{hasRead('medication_administrations.read')?sectionRows('medicationAdministrations').length?<ul className="divide-y divide-slate-100">{sectionRows('medicationAdministrations').map((row)=><li key={value(row,'id')} className="py-3"><p className="text-sm font-semibold text-slate-900">{value(row,'medication_id','medicationId')} · {value(row,'status')}</p><p className="mt-1 text-xs text-slate-600">{value(row,'dose_quantity')} {value(row,'dose_unit')} · {value(row,'route')} · Scheduled {dateTime(row.scheduled_at||row.scheduledAt)}</p><p className="mt-1 text-xs text-slate-500">Recorded {dateTime(row.administered_at||row.administeredAt)}</p>{value(row,'not_given_reason')&&<p className="mt-1 text-xs text-slate-700">Reason: {value(row,'not_given_reason')}</p>}</li>)}</ul>:<p className="text-sm text-slate-500">No medication administration entries found.</p>:<p className="text-sm text-slate-500">Medication administration history is restricted.</p>}</Panel>
          {canCreate('medication_administrations.create')&&<Panel title="Record against an active medication order"><p className="mb-3 text-xs text-slate-600">Select an existing active order and enter its scheduled dose time. This form does not create or change medication orders.</p>{selectedRequests.length===0?<p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No active medication requests are available for this patient or your permission does not include medication request read access.</p>:<form className="grid gap-3 sm:grid-cols-2" onSubmit={recordMedicationAdministration} noValidate>
              <div>
                <Field label="Medication request" name="medicationRequestId" required>
                  <select name="medicationRequestId" required aria-invalid={Boolean(medicationFieldErrors.medicationRequestId)} aria-describedby={medicationFieldErrors.medicationRequestId ? 'medication-request-error' : undefined} onChange={()=>clearMedicationFieldError('medicationRequestId')} className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="">Choose active order</option>{selectedRequests.map((request)=><option key={value(request,'id')} value={value(request,'id')}>{value(request,'medication_name','medicationName')} {value(request,'strength')} · {value(request,'dose_text','doseText')||value(request,'frequency_text','frequencyText')}</option>)}</select>
                </Field>
                <InlineFieldError id="medication-request-error" message={medicationFieldErrors.medicationRequestId}/>
              </div>
              <div>
                <Field label="Status" name="status"><select name="status" defaultValue="completed" aria-invalid={Boolean(medicationFieldErrors.status)} aria-describedby={medicationFieldErrors.status ? 'administration-status-error' : undefined} onChange={()=>{clearMedicationFieldError('status');clearMedicationFieldError('doseQuantity');clearMedicationFieldError('reason');}} className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="completed">Administered</option><option value="partial">Partial</option><option value="held">Held</option><option value="refused">Refused</option><option value="not_given">Not given</option><option value="cancelled">Cancelled dose</option></select></Field>
                <InlineFieldError id="administration-status-error" message={medicationFieldErrors.status}/>
              </div>
              <div>
                <Field label="Scheduled dose time" name="scheduledAt" type="datetime-local" required><input name="scheduledAt" type="datetime-local" defaultValue={nowLocal} required aria-invalid={Boolean(medicationFieldErrors.scheduledAt)} aria-describedby={medicationFieldErrors.scheduledAt ? 'scheduled-dose-error' : undefined} onChange={()=>clearMedicationFieldError('scheduledAt')} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm"/></Field>
                <InlineFieldError id="scheduled-dose-error" message={medicationFieldErrors.scheduledAt}/>
              </div>
              <div>
                <Field label="Administration time" name="administeredAt" type="datetime-local"><input name="administeredAt" type="datetime-local" defaultValue={nowLocal} aria-invalid={Boolean(medicationFieldErrors.administeredAt)} aria-describedby={medicationFieldErrors.administeredAt ? 'administration-time-error' : undefined} onChange={()=>clearMedicationFieldError('administeredAt')} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm"/></Field>
                <InlineFieldError id="administration-time-error" message={medicationFieldErrors.administeredAt}/>
              </div>
              <div>
                <Field label="Actual dose" name="doseQuantity" type="number"><input name="doseQuantity" type="number" step="any" aria-invalid={Boolean(medicationFieldErrors.doseQuantity)} aria-describedby={medicationFieldErrors.doseQuantity ? 'actual-dose-error' : undefined} onChange={()=>clearMedicationFieldError('doseQuantity')} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm"/></Field>
                <InlineFieldError id="actual-dose-error" message={medicationFieldErrors.doseQuantity}/>
              </div>
              <div>
                <Field label="Dose unit" name="doseUnit" placeholder="e.g. tablet, mL"><input name="doseUnit" maxLength={100} aria-invalid={Boolean(medicationFieldErrors.doseUnit)} aria-describedby={medicationFieldErrors.doseUnit ? 'dose-unit-error' : undefined} onChange={()=>clearMedicationFieldError('doseUnit')} placeholder="e.g. tablet, mL" className="min-h-10 rounded-md border border-slate-300 px-3 text-sm"/></Field>
                <InlineFieldError id="dose-unit-error" message={medicationFieldErrors.doseUnit}/>
              </div>
              <div>
                <Field label="Reason if not administered" name="reason"><input name="reason" maxLength={2000} aria-invalid={Boolean(medicationFieldErrors.reason)} aria-describedby={medicationFieldErrors.reason ? 'administration-reason-error' : undefined} onChange={()=>clearMedicationFieldError('reason')} className="min-h-10 rounded-md border border-slate-300 px-3 text-sm"/></Field>
                <InlineFieldError id="administration-reason-error" message={medicationFieldErrors.reason}/>
              </div>
              <div>
                <label className="grid gap-1 text-xs font-medium text-slate-700"><span>Note</span><textarea name="note" rows={2} maxLength={4000} aria-invalid={Boolean(medicationFieldErrors.note)} aria-describedby={medicationFieldErrors.note ? 'administration-note-error' : undefined} onChange={()=>clearMedicationFieldError('note')} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"/></label>
                <InlineFieldError id="administration-note-error" message={medicationFieldErrors.note}/>
              </div>
              <div className="sm:col-span-2"><Submit busy={busy}>Record medication event</Submit></div>
            </form>}</Panel>}</div>}

        {currentTab==='Notes'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Nursing notes">{hasRead('nursing_notes.read')?sectionRows('notes').length?<ul className="space-y-3">{sectionRows('notes').map((note)=><li key={value(note,'id')} className="rounded-lg border border-slate-200 p-3"><p className="text-sm font-semibold text-slate-900">{value(note,'title')||value(note,'note_type')}</p><p className="mt-1 text-xs text-slate-500">{value(note,'status')} · {dateTime(note.created_at)}</p><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{value(note,'body')}</p>{value(note,'status')==='draft'&&permissions.has('nursing_notes.update')&&<form className="mt-3 grid gap-2 border-t border-slate-100 pt-3" onSubmit={(event)=>void submit(event,`/api/v1/nursing/notes/${encodeURIComponent(value(note,'id'))}`,(data)=>({title:String(data.get('title')||'')||null,body:String(data.get('body')||'')}),'PATCH')}><Field label="Title" name="title" defaultValue={value(note,'title')}/><TextArea label="Edit draft" name="body" required rows={3} defaultValue={value(note,'body')}/><Submit busy={busy}>Save draft changes</Submit></form>}{value(note,'status')==='draft'&&permissions.has('nursing_notes.finalize')&&<button disabled={busy} onClick={()=>void finalizeNote(value(note,'id'))} className="mt-2 min-h-8 rounded border border-blue-200 px-2.5 text-xs font-semibold text-blue-800 disabled:opacity-40 btn-tone btn-confirm">Finalize draft</button>}{['final','amended'].includes(value(note,'status'))&&permissions.has('nursing_notes.correct')&&<details className="mt-3 border-t border-slate-100 pt-3"><summary className="cursor-pointer text-xs font-semibold text-blue-800">Create amendment</summary><form className="mt-2 grid gap-2" onSubmit={(event)=>void submit(event,'/api/v1/nursing/notes/amendments',(data)=>({noteId:value(note,'id'),title:String(data.get('title')||'')||null,body:String(data.get('body')||''),reason:String(data.get('reason')||'')}))}><Field label="Amendment title" name="title" defaultValue={value(note,'title')}/><TextArea label="Amendment text" name="body" required rows={3}/><TextArea label="Reason for amendment" name="reason" required rows={2}/><Submit busy={busy}>Append amendment</Submit></form></details>}</li>)}</ul>:<p className="text-sm text-slate-500">No Nursing notes recorded.</p>:<p className="text-sm text-slate-500">Nursing notes are restricted.</p>}</Panel>
          {canCreate('nursing_notes.create')&&<Panel title="Create draft Nursing note"><form className="grid gap-3" onSubmit={(event)=>void submit(event,'/api/v1/nursing/notes',(data)=>({patientId:selectedId,encounterId:value(currentAdmission,'encounterId')||null,noteType:String(data.get('noteType')||'nursing_progress'),title:String(data.get('title')||'')||null,body:String(data.get('body')||'')}))}><Field label="Note type" name="noteType"><select name="noteType" defaultValue="nursing_progress" className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="nursing_progress">Progress</option><option value="nursing_shift">Shift note</option><option value="nursing_assessment">Assessment note</option></select></Field><Field label="Title" name="title"/><TextArea label="Note" name="body" required rows={6}/><Submit busy={busy}>Save draft note</Submit></form></Panel>}</div>}

        {currentTab==='Handover'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Handover history">{hasRead('clinical_handovers.read')?sectionRows('handovers').length?<ul className="divide-y divide-slate-100">{sectionRows('handovers').map((handover)=><li key={value(handover,'id')} className="py-3"><p className="text-sm font-semibold text-slate-900">{value(handover,'handover_type')}</p><p className="mt-1 text-xs text-slate-500">{dateTime(handover.handed_over_at)} · {handover.acknowledged_at?'Acknowledged':'Awaiting acknowledgement'}</p><p className="mt-2 text-sm text-slate-700">{value(handover,'situation')}</p><p className="mt-1 text-xs text-slate-600">Pending work: {value(handover,'pending_items')||'None recorded'}</p></li>)}</ul>:<p className="text-sm text-slate-500">No clinical handovers recorded.</p>:<p className="text-sm text-slate-500">Handover history is restricted.</p>}</Panel>
          {canCreate('clinical_handovers.create')&&<Panel title="Send Nursing handover"><form className="grid gap-3" onSubmit={(event)=>void submit(event,'/api/v1/nursing/handovers',(data)=>({patientId:selectedId,encounterId:value(currentAdmission,'encounterId'),admissionId:value(currentAdmission,'admissionId'),toStaffId:String(data.get('toStaffId')||''),handoverType:'nursing_shift',handedOverAt:new Date().toISOString(),situation:String(data.get('situation')||'')||null,background:String(data.get('background')||'')||null,assessment:String(data.get('assessment')||'')||null,recommendation:String(data.get('recommendation')||'')||null,pendingItems:String(data.get('pendingItems')||'')||null}))}><Field label="Recipient" name="toStaffId" required><select name="toStaffId" required defaultValue="" className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="">Select organization staff</option>{staffChoices.map((staff)=><option key={value(staff,'id')} value={value(staff,'id')}>{value(staff,'name')}</option>)}</select></Field><TextArea label="Situation" name="situation" rows={2}/><TextArea label="Background" name="background" rows={2}/><TextArea label="Assessment" name="assessment" rows={2}/><TextArea label="Recommendation" name="recommendation" rows={2}/><TextArea label="Pending work" name="pendingItems" rows={2}/><Submit busy={busy}>Send handover</Submit></form><p className="mt-2 text-xs text-slate-500">Recipients are drawn from this organization only. Task history remains in the task queue.</p></Panel>}</div>}

        {currentTab==='Intake / Output'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Fluid ledger">{hasRead('intake_output.read')?sectionRows('intakeOutput').length?<ul className="divide-y divide-slate-100">{sectionRows('intakeOutput').map((entry)=><li key={value(entry,'id')} className="flex justify-between gap-3 py-2"><div><p className="text-sm font-semibold text-slate-900">{value(entry,'flow_type')} · {value(entry,'category')}</p><p className="text-xs text-slate-500">{dateTime(entry.recorded_at)} · {value(entry,'unit')}</p></div><strong className="text-sm text-slate-800">{value(entry,'amount')}</strong></li>)}</ul>:<p className="text-sm text-slate-500">No intake/output entries recorded.</p>:<p className="text-sm text-slate-500">Intake/output history is restricted.</p>}</Panel>
          {canCreate('intake_output.create')&&<Panel title="Record intake or output"><form className="grid gap-3 sm:grid-cols-2" onSubmit={(event)=>void submit(event,'/api/v1/nursing/intake-output',(data)=>({patientId:selectedId,encounterId:value(currentAdmission,'encounterId'),admissionId:value(currentAdmission,'admissionId'),flowType:String(data.get('flowType')||'intake'),category:String(data.get('category')||'oral'),amount:Number(data.get('amount')),unit:String(data.get('unit')||''),recordedAt:toIso(data.get('recordedAt')),note:String(data.get('note')||'')||null}))}><Field label="Flow" name="flowType"><select name="flowType" className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="intake">Intake</option><option value="output">Output</option></select></Field><Field label="Category" name="category"><select name="category" className="min-h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"><option value="oral">Oral</option><option value="iv">IV</option><option value="enteral">Enteral</option><option value="urine">Urine</option><option value="drain">Drain</option><option value="other">Other</option></select></Field><Field label="Amount" name="amount" type="number" required/><Field label="Unit" name="unit" required placeholder="mL"/><Field label="Recorded at" name="recordedAt" type="datetime-local"><input name="recordedAt" type="datetime-local" defaultValue={nowLocal} required className="min-h-10 rounded-md border border-slate-300 px-3 text-sm"/></Field><TextArea label="Note" name="note" rows={2}/><div className="sm:col-span-2"><Submit busy={busy}>Append ledger entry</Submit></div></form></Panel>}</div>}

        {currentTab==='Wounds'&&<div className="grid gap-3 xl:grid-cols-2"><Panel title="Wound and skin history">{hasRead('wounds.read')?sectionRows('wounds').length?<ul className="space-y-3">{sectionRows('wounds').map((wound)=><li key={value(wound,'id')} className="rounded-lg border border-slate-200 p-3"><div className="flex justify-between gap-2"><p className="text-sm font-semibold text-slate-900">{value(wound,'wound_identifier')} · {value(wound,'location')}</p><span className="text-xs font-semibold uppercase text-slate-600">{value(wound,'status')}</span></div><p className="mt-1 text-xs text-slate-500">Assessed {dateTime(wound.assessed_at)}</p><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{value(wound,'assessment')||value(wound,'appearance')}</p><p className="mt-1 text-xs text-slate-600">Dressing/intervention: {value(wound,'dressing_intervention')||'Not recorded'}</p></li>)}</ul>:<p className="text-sm text-slate-500">No wound or skin assessments recorded.</p>:<p className="text-sm text-slate-500">Wound history is restricted.</p>}</Panel>
          {canCreate('wounds.create')&&<Panel title="Record wound / skin assessment"><form className="grid gap-3" onSubmit={(event)=>void submit(event,'/api/v1/nursing/wounds',(data)=>({patientId:selectedId,encounterId:value(currentAdmission,'encounterId'),admissionId:value(currentAdmission,'admissionId')||null,woundIdentifier:String(data.get('woundIdentifier')||''),location:String(data.get('location')||''),assessment:String(data.get('assessment')||'')||null,appearance:String(data.get('appearance')||'')||null,dimensions:{length:data.get('length')?Number(data.get('length')):undefined,width:data.get('width')?Number(data.get('width')):undefined,depth:data.get('depth')?Number(data.get('depth')):undefined,unit:String(data.get('dimensionUnit')||'cm')},dressingIntervention:String(data.get('dressingIntervention')||'')||null,status:'active',assessedAt:new Date().toISOString()}))}><div className="grid gap-3 sm:grid-cols-2"><Field label="Wound identifier" name="woundIdentifier" required/><Field label="Location" name="location" required/></div><TextArea label="Assessment" name="assessment" rows={3}/><TextArea label="Appearance" name="appearance" rows={2}/><div className="grid gap-3 sm:grid-cols-4"><Field label="Length" name="length" type="number"/><Field label="Width" name="width" type="number"/><Field label="Depth" name="depth" type="number"/><Field label="Dimension unit" name="dimensionUnit" placeholder="cm"/></div><TextArea label="Dressing / intervention" name="dressingIntervention" rows={2}/><Submit busy={busy}>Record assessment</Submit></form></Panel>}</div>}

        {currentTab==='History'&&<Panel title="Nursing history">{summary?Object.entries(summary).filter(([key])=>key!=='patient').map(([key,items])=><section key={key} className="mb-4 last:mb-0"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">{humanizeLabel(key)}</h3>{Array.isArray(items)&&items.length?<ul className="grid gap-2 md:grid-cols-2">{items.slice(0,50).map((item,index)=>{const row=item as Row;return <li key={value(row,'id')||`${key}-${index}`} className="rounded-md border border-slate-200 p-3"><p className="text-sm font-semibold text-slate-900">{value(row,'title','name','description','wound_identifier','task_type','handover_type','note_type')||key}</p><p className="mt-1 text-xs text-slate-600">{value(row,'status','workflow_status','event_type','category')}</p><p className="mt-1 text-xs text-slate-500">{dateTime(row.assessed_at||row.observed_at||row.created_at||row.administered_at||row.handed_over_at||row.recorded_at||row.occurred_at)}</p></li>;})}</ul>:Array.isArray(items)?<p className="text-sm text-slate-500">No {humanizeLabel(key).toLowerCase()} records.</p>:null}</section>):<p className="text-sm text-slate-500">History is unavailable.</p>}</Panel>}
      </>}
    </section>}
  </main>;
}
