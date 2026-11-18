'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { toneClassFor } from '@/lib/button-tone';

type Row = Record<string, unknown>;
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type ListData = { items: Row[]; total: number; limit: number; offset: number };
type Lookups = { facilities: Row[]; departments: Row[]; suppliers: Row[] };

const statuses = ['draft','submitted','approved','rejected','cancelled','paid','voided'];
const categories = ['Utilities','Rent','Supplies','Maintenance','Transport','Equipment','Services','Other'];
const paymentMethods = [
  ['CASH','Cash'],['BANK_TRANSFER','Bank transfer'],['MOBILE_MONEY','Mobile money'],['CARD','Card'],['OTHER','Other'],
];

function text(row: Row | undefined, key: string, fallback = '—') {
  const value = row?.[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

function money(value: unknown, currency = 'USD') {
  if (typeof value !== 'string' && typeof value !== 'number') return '—';
  const [whole, fraction = '00'] = String(value).split('.');
  try {
    return `${currency} ${new Intl.NumberFormat().format(BigInt(whole))}.${fraction.padEnd(2,'0').slice(0,2)}`;
  } catch {
    return `${currency} ${whole}.${fraction.padEnd(2,'0').slice(0,2)}`;
  }
}

function date(value: unknown) {
  if (typeof value !== 'string') return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? value : new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(parsed);
}

async function api<T>(token: string, url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init?.body) headers.set('Content-Type','application/json');
  const response = await fetch(url,{...init,headers,cache:'no-store'});
  let result: Envelope<T>;
  try { result = await response.json() as Envelope<T>; }
  catch { throw new Error('Expenses returned an unreadable response.'); }
  if (!response.ok || !result.success || result.data === undefined) {
    throw new Error(result.error?.message || (response.status===403?'Your role cannot perform this Expenses action.':'The Expenses request could not be completed.'));
  }
  return result.data;
}

function Button({children,onClick,type='button',disabled=false,tone='primary'}:{children:ReactNode;onClick?:()=>void;type?:'button'|'submit';disabled?:boolean;tone?:'primary'|'quiet'|'danger'}) {
  const style=tone==='primary'?'bg-blue-700 text-white hover:bg-blue-800':tone==='danger'?'border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100':'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50';
  return <button type={type} disabled={disabled} onClick={onClick} className={`min-h-9 rounded-md px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${style} ${toneClassFor(children, tone)}`}>{children}</button>;
}

function Panel({title,action,children}:{title:string;action?:ReactNode;children:ReactNode}) {
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-900">{title}</h2>{action}</header><div className="p-4">{children}</div></section>;
}

function Field({label,name,type='text',required=false,defaultValue,placeholder,children}:{label:string;name:string;type?:string;required?:boolean;defaultValue?:string;placeholder?:string;children?:ReactNode}) {
  return <label className="grid gap-1 text-xs font-medium text-slate-700"><span>{label}</span>{children||<input className="min-h-10 rounded-md border border-slate-300 px-3 text-sm font-normal text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100" name={name} type={type} required={required} defaultValue={defaultValue} placeholder={placeholder}/>}</label>;
}

function Status({value}:{value:string}) {
  const color=value==='paid'?'bg-emerald-50 text-emerald-800':value==='rejected'||value==='voided'?'bg-rose-50 text-rose-800':value==='approved'?'bg-blue-50 text-blue-800':'bg-slate-100 text-slate-700';
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${color}`}>{value.replaceAll('_',' ')}</span>;
}

function Rows({rows,onSelect}:{rows:Row[];onSelect?:(row:Row)=>void}) {
  if(!rows.length)return <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">No Expense records match these filters.</div>;
  const columns:[string,string][]=[['expense_number','Expense #'],['expense_date','Date'],['category','Category'],['supplier_name','Supplier'],['department_name','Department'],['amount','Amount'],['currency','Currency'],['status','Status'],['created_by_name','Created by'],['approved_by_name','Approved by']];
  return <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm"><thead><tr className="border-b text-xs uppercase tracking-wide text-slate-500">{columns.map(([,label])=><th key={label} className="px-3 py-2 font-semibold">{label}</th>)}</tr></thead><tbody>{rows.map((row)=> <tr key={text(row,'id')} onClick={()=>onSelect?.(row)} className={`border-b border-slate-100 ${onSelect?'cursor-pointer hover:bg-blue-50':''}`}>
    {columns.map(([key])=><td key={key} className="max-w-64 truncate px-3 py-3 text-slate-700">{key==='status'?<Status value={text(row,key,'unknown')}/>:key==='expense_date'?date(row[key]):key==='amount'?money(row.amount,text(row,'currency','USD')):text(row,key)}</td>)}
  </tr>)}</tbody></table></div>;
}

export function ExpensesWorkspace() {
  const shell=useHospitalContext();
  const token=shell?.token||'';
  const permissions=useMemo(()=>new Set(shell?.context.permissions||[]),[shell?.context.permissions]);
  const can=(permission:string)=>permissions.has(permission);
  const hasRead=permissions.has('expenses.read');
  const [list,setList]=useState<ListData>({items:[],total:0,limit:25,offset:0});
  const [summary,setSummary]=useState<Row|null>(null);
  const [lookups,setLookups]=useState<Lookups>({facilities:[],departments:[],suppliers:[]});
  const [selected,setSelected]=useState<Row|null>(null);
  const [history,setHistory]=useState<Row[]>([]);
  const [filters,setFilters]=useState({search:'',status:'',category:'',supplierId:'',departmentId:'',dateFrom:'',dateTo:''});
  const [applied,setApplied]=useState(filters);
  const [offset,setOffset]=useState(0);
  const [state,setState]=useState<'loading'|'ready'|'error'>('loading');
  const [error,setError]=useState('');
  const [actionError,setActionError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [editMode,setEditMode]=useState<'create'|'edit'|'correct'|null>(null);
  const [facilityForForm,setFacilityForForm]=useState('');
  const [departmentForForm,setDepartmentForForm]=useState('');
  const reload=useCallback(()=>setRefresh(v=>v+1),[]);

  useEffect(()=>{
    if(!token||!hasRead)return;
    let live=true;
    const load=async()=>{
      setState('loading');setError('');
      const query=new URLSearchParams({limit:'25',offset:String(offset)});
      for(const [key,value] of Object.entries(applied))if(value)query.set(key,value);
      const requests:Promise<unknown>[]=[api<ListData>(token,`/api/v1/expenses?${query}`),api<Lookups>(token,'/api/v1/expenses/lookups')];
      if(permissions.has('expenses.reports.read'))requests.push(api<Row>(token,'/api/v1/expenses/summary'));
      try{
        const [listResult,lookupsResult,summaryResult]=await Promise.all(requests);
        if(!live)return;
        setList(listResult as ListData);setLookups(lookupsResult as Lookups);
        setSummary((summaryResult as Row|undefined)||null);setState('ready');
      }catch(cause){if(live){setError(cause instanceof Error?cause.message:'Expenses could not be loaded.');setState('error');}}
    };
    void load();return()=>{live=false;};
  },[token,hasRead,permissions,applied,offset,refresh]);

  const openExpense=async(row:Row)=>{
    try{const detail=await api<{expense:Row;history:Row[]}>(token,`/api/v1/expenses/${encodeURIComponent(text(row,'id',''))}`);setSelected(detail.expense);setHistory(detail.history);setActionError('');}
    catch(cause){setActionError(cause instanceof Error?cause.message:'Expense detail could not be loaded.');}
  };

  const submitForm=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();const form=event.currentTarget;const fields=Object.fromEntries(new FormData(form).entries());
    const input={...fields,amount:String(fields.amount||''),facilityId:String(fields.facilityId||'')||null,departmentId:String(fields.departmentId||'')||null,supplierId:String(fields.supplierId||'')||null};
    setBusy(true);setActionError('');setNotice('');
    try{
      if(editMode==='create'){
        const created=await api<Row>(token,'/api/v1/expenses',{method:'POST',body:JSON.stringify(input)});
        const detail=await api<{expense:Row;history:Row[]}>(token,`/api/v1/expenses/${text(created,'id')}`);
        setSelected(detail.expense);setHistory(detail.history);setNotice('Draft Expense created.');
      }else if(editMode==='edit'&&selected){
        const updated=await api<Row>(token,`/api/v1/expenses/${text(selected,'id')}`,{method:'PATCH',body:JSON.stringify(input)});
        setSelected(updated);setNotice('Draft Expense updated.');
      }else if(editMode==='correct'&&selected){
        const reason=String(fields.reason||'');
        const replacement=await api<{original:Row;replacement:Row}>(token,`/api/v1/expenses/${text(selected,'id')}/actions/correct`,{method:'POST',body:JSON.stringify({...input,reason})});
        setSelected(replacement.replacement);setNotice('Original Expense voided and a linked correction draft created.');
      }
      setEditMode(null);form.reset();reload();
    }catch(cause){setActionError(cause instanceof Error?cause.message:'Expense could not be saved.');}
    finally{setBusy(false);}
  };

  const action=async(name:string,payload:Row={},confirmation:string)=>{
    if(!selected||!confirm(confirmation))return;
    setBusy(true);setActionError('');setNotice('');
    try{
      const updated=await api<Row>(token,`/api/v1/expenses/${text(selected,'id')}/actions/${name}`,{method:'POST',body:JSON.stringify(payload)});
      const detail=await api<{expense:Row;history:Row[]}>(token,`/api/v1/expenses/${text(selected,'id')}`);
      setSelected(detail.expense||updated);setHistory(detail.history);setNotice(`Expense ${name} action completed.`);reload();
    }catch(cause){setActionError(cause instanceof Error?cause.message:'Expense action failed.');}
    finally{setBusy(false);}
  };

  const requestReason=(name:string,label:string)=>{const reason=prompt(label);if(reason?.trim())void action(name,{reason:reason.trim()},`Confirm ${name} for ${text(selected||undefined,'expense_number')}?`);};
  const page=Math.floor(offset/25)+1;const totalPages=Math.max(1,Math.ceil(list.total/25));

  if(!can('expenses.read'))return <main className="mx-auto max-w-5xl p-6"><div className="rounded-xl border border-amber-200 bg-amber-50 p-6"><h1 className="text-xl font-semibold text-slate-900">Expenses access required</h1><p className="mt-2 text-sm text-amber-900">Your current role does not have permission to read operating Expenses.</p></div></main>;

  return <main className="mx-auto max-w-[1500px] space-y-5 p-4 sm:p-6 lg:p-8">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-blue-700">Finance · Operations</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Operating expenses</h1><p className="mt-1 text-sm text-slate-600">Draft, review, approve, disburse and retain an auditable history for organization expenses.</p></div>{can('expenses.create')&&<Button onClick={()=>{setFacilityForForm('');setDepartmentForForm('');setEditMode('create');}}>New expense draft</Button>}</header>

    {summary&&<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{(Array.isArray(summary.totals)?summary.totals as Row[]:[]).map(row=><article key={`total-${text(row,'currency')}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Recorded expenses · {text(row,'currency')}</p><p className="mt-2 text-2xl font-bold text-slate-900">{money(row.total,text(row,'currency'))}</p><p className="mt-1 text-xs text-slate-500">{text(row,'count','0')} non-cancelled records</p></article>)}{(Array.isArray(summary.counts)?summary.counts as Row[]:[]).map(row=><article key={text(row,'status')} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{text(row,'status','Unknown').replaceAll('_',' ')}</p><p className="mt-2 text-2xl font-bold text-slate-900">{text(row,'count','0')}</p><p className="mt-1 text-xs text-slate-500">Expense records</p></article>)}{(!Array.isArray(summary.totals)||(summary.totals as Row[]).length===0)&&(!Array.isArray(summary.counts)||(summary.counts as Row[]).length===0)?<article className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500 sm:col-span-2 xl:col-span-4">No expense activity has been recorded for this organization.</article>:null}</div>}

    {actionError&&<div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{actionError}</div>}{notice&&<div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

    {editMode&&<Panel title={editMode==='create'?'Create Expense draft':editMode==='edit'?'Edit draft Expense':'Create correction draft'} action={<Button tone="quiet" onClick={()=>setEditMode(null)}>Close</Button>}>
      <form onSubmit={submitForm} className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Field label="Category" name="category" required><select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" name="category" defaultValue={editMode==='create'?'':text(selected||undefined,'category','')} required><option value="" disabled>Select category</option>{categories.map(item=><option key={item}>{item}</option>)}</select></Field>
        <Field label="Amount" name="amount" required type="text" placeholder="0.00" defaultValue={editMode==='create'?'':text(selected||undefined,'amount','')}/>
        <Field label="Currency" name="currency" required defaultValue={editMode==='create'?'USD':text(selected||undefined,'currency','USD')}/>
        <Field label="Expense date" name="expenseDate" required type="date" defaultValue={editMode==='create'?new Date().toISOString().slice(0,10):text(selected||undefined,'expense_date','')}/>
        <Field label="Facility" name="facilityId"><select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" name="facilityId" value={facilityForForm} onChange={e=>{setFacilityForForm(e.target.value);setDepartmentForForm('');}}><option value="">No facility</option>{lookups.facilities.map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select></Field>
        <Field label="Department" name="departmentId"><select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" name="departmentId" value={departmentForForm} onChange={e=>setDepartmentForForm(e.target.value)}><option value="">No department</option>{lookups.departments.filter(item=>!facilityForForm||text(item,'facility_id')===facilityForForm).map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'facility_name')} · {text(item,'name')}</option>)}</select></Field>
        <Field label="Supplier" name="supplierId"><select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" name="supplierId" defaultValue={editMode==='create'?'':text(selected||undefined,'supplier_id','')}><option value="">No supplier</option>{lookups.suppliers.map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select></Field>
        <Field label="Payment method" name="paymentMethod"><select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" name="paymentMethod" defaultValue={editMode==='create'?'':text(selected||undefined,'payment_method','')}><option value="">Not specified</option>{paymentMethods.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="Reference number" name="referenceNumber" defaultValue={editMode==='create'?'':text(selected||undefined,'reference_number','')}/>
        <label className="grid gap-1 text-xs font-medium text-slate-700 md:col-span-2 xl:col-span-3"><span>Description</span><textarea name="description" required maxLength={2000} defaultValue={editMode==='create'?'':text(selected||undefined,'description','')} className="min-h-20 rounded-md border border-slate-300 px-3 py-2 text-sm font-normal"/></label>
        {editMode==='correct'&&<Field label="Correction reason" name="reason" required/>}
        <div className="flex items-end gap-2"><Button type="submit" disabled={busy}>{busy?'Saving…':editMode==='create'?'Save draft':editMode==='edit'?'Update draft':'Create correction draft'}</Button><span className="text-xs text-slate-500">Money is validated as a decimal string to two places.</span></div>
      </form>
    </Panel>}

    <div className="grid gap-5 xl:grid-cols-[1.35fr_.65fr]">
      <div className="space-y-4"><Panel title="Expense register" action={<span className="text-xs text-slate-500">{list.total} records</span>}>
        <form className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-8" onSubmit={event=>{event.preventDefault();setOffset(0);setApplied({...filters});}}>
          <input className="min-h-10 rounded-md border border-slate-300 px-3 text-sm xl:col-span-2" aria-label="Search expenses" placeholder="Expense number, description or reference" value={filters.search} onChange={e=>setFilters({...filters,search:e.target.value})}/>
          <select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" aria-label="Filter by status" value={filters.status} onChange={e=>setFilters({...filters,status:e.target.value})}><option value="">All statuses</option>{statuses.map(item=><option key={item} value={item}>{item.replaceAll('_',' ')}</option>)}</select>
          <select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" aria-label="Filter by category" value={filters.category} onChange={e=>setFilters({...filters,category:e.target.value})}><option value="">All categories</option>{categories.map(item=><option key={item}>{item}</option>)}</select>
          <select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" aria-label="Filter by supplier" value={filters.supplierId||''} onChange={e=>setFilters({...filters,supplierId:e.target.value})}><option value="">All suppliers</option>{lookups.suppliers.map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select>
          <select className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" aria-label="Filter by department" value={filters.departmentId||''} onChange={e=>setFilters({...filters,departmentId:e.target.value})}><option value="">All departments</option>{lookups.departments.map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select>
          <input className="min-h-10 rounded-md border border-slate-300 px-3 text-sm" aria-label="Start date" type="date" value={filters.dateFrom} onChange={e=>setFilters({...filters,dateFrom:e.target.value})}/>
          <div className="flex gap-2"><input className="min-h-10 min-w-0 flex-1 rounded-md border border-slate-300 px-2 text-sm" aria-label="End date" type="date" value={filters.dateTo} onChange={e=>setFilters({...filters,dateTo:e.target.value})}/><Button type="submit" tone="quiet">Filter</Button></div>
        </form>
        {state==='loading'?<div className="p-8 text-center text-sm text-slate-500">Loading Expenses…</div>:state==='error'?<div role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800">{error}<button className="ml-3 underline" onClick={reload}>Retry</button></div>:<Rows rows={list.items} onSelect={row=>void openExpense(row)}/>}
        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-sm"><span className="text-slate-500">Page {page} of {totalPages}</span><div className="flex gap-2"><Button tone="quiet" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-25))}>Previous</Button><Button tone="quiet" disabled={offset+25>=list.total} onClick={()=>setOffset(offset+25)}>Next</Button></div></div>
      </Panel></div>

      <Panel title={selected?`Expense ${text(selected,'expense_number')}`:'Expense detail'}>
        {!selected?<div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">Select an Expense row to view its details, workflow and audit history.</div>:<div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><Status value={text(selected,'status','unknown')}/><span className="text-xs text-slate-500">Created {date(selected.created_at)}</span></div>
          <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-sm"><div><dt className="text-xs text-slate-500">Amount</dt><dd className="mt-1 font-semibold">{money(selected.amount,text(selected,'currency','USD'))}</dd></div><div><dt className="text-xs text-slate-500">Category</dt><dd className="mt-1 font-medium">{text(selected,'category')}</dd></div><div><dt className="text-xs text-slate-500">Expense date</dt><dd className="mt-1">{date(selected.expense_date)}</dd></div><div><dt className="text-xs text-slate-500">Created by</dt><dd className="mt-1">{text(selected,'created_by_name')}</dd></div><div><dt className="text-xs text-slate-500">Facility</dt><dd className="mt-1">{text(selected,'facility_name')}</dd></div><div><dt className="text-xs text-slate-500">Department</dt><dd className="mt-1">{text(selected,'department_name')}</dd></div><div className="col-span-2"><dt className="text-xs text-slate-500">Description</dt><dd className="mt-1 whitespace-pre-wrap">{text(selected,'description')}</dd></div><div><dt className="text-xs text-slate-500">Supplier</dt><dd className="mt-1">{text(selected,'supplier_name')}</dd></div><div><dt className="text-xs text-slate-500">Reference</dt><dd className="mt-1">{text(selected,'reference_number')}</dd></div></dl>
          <div className="flex flex-wrap gap-2">
            {selected.status==='draft'&&can('expenses.update')&&<Button tone="quiet" disabled={busy} onClick={()=>{setFacilityForForm(text(selected,'facility_id',''));setDepartmentForForm(text(selected,'department_id',''));setEditMode('edit');}}>Edit draft</Button>}
            {selected.status==='draft'&&can('expenses.submit')&&<Button disabled={busy} onClick={()=>void action('submit',{},'Submit this draft for approval?')}>Submit</Button>}
            {selected.status==='submitted'&&can('expenses.approve')&&<Button disabled={busy} onClick={()=>void action('approve',{},'Approve this submitted Expense?')}>Approve</Button>}
            {selected.status==='submitted'&&can('expenses.reject')&&<Button tone="danger" disabled={busy} onClick={()=>requestReason('reject','Rejection reason')}>Reject</Button>}
            {['draft','submitted'].includes(text(selected,'status'))&&can('expenses.cancel')&&<Button tone="quiet" disabled={busy} onClick={()=>requestReason('cancel','Cancellation reason')}>Cancel</Button>}
            {selected.status==='approved'&&can('expenses.pay')&&<Button disabled={busy} onClick={()=>{const method=prompt('Disbursement method: CASH, BANK_TRANSFER, MOBILE_MONEY, CARD, or OTHER');if(!method)return;const ref=prompt('Payment reference (optional)')||'';void action('pay',{paymentMethod:method,referenceNumber:ref},'Record this Expense as paid? Confirm the external disbursement has occurred.');}}>Record disbursement</Button>}
            {['approved','paid'].includes(text(selected,'status'))&&can('expenses.void')&&<Button tone="danger" disabled={busy} onClick={()=>requestReason('void','Void reason')}>Void</Button>}
            {['approved','paid'].includes(text(selected,'status'))&&can('expenses.correct')&&<Button tone="quiet" disabled={busy} onClick={()=>{setFacilityForForm(text(selected,'facility_id',''));setDepartmentForForm(text(selected,'department_id',''));setEditMode('correct');}}>Correct</Button>}
          </div>
          {selected.status==='paid'&&<p className="text-xs leading-5 text-amber-800">Disbursement status is recorded for workflow/audit only. Cash and bank movement must be reconciled in the organization’s external finance process.</p>}
          <div className="border-t border-slate-100 pt-3"><h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Workflow history</h3>{history.length?<ol className="space-y-2">{history.map(item=><li key={text(item,'id')} className="rounded-md border border-slate-100 px-3 py-2"><div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold capitalize text-slate-800">{text(item,'event_type').replaceAll('_',' ')}</span><time className="text-xs text-slate-500">{date(item.occurred_at)}</time></div><p className="mt-1 text-xs text-slate-600">{text(item,'actor_name','Staff')}{item.reason?` · ${text(item,'reason')}`:''}</p></li>)}</ol>:<p className="text-sm text-slate-500">No workflow history is available.</p>}</div>
        </div>}
      </Panel>
    </div>
  </main>;
}
