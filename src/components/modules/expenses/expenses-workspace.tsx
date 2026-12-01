'use client';

import { hospitalToday } from '@/lib/dates';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { ClinicalFormDialog } from '@/components/modules/clinical-form-dialog';
import { DateField } from '@/components/ui/date-field';
import { formatDate } from '@/lib/dates';
import { DsAlert, DsBadge, DsButton, DsChips, DsDrawer, DsEmpty, DsField, DsPage, DsPageHeader, DsPanel, DsSearch, DsSkeletonRows, DsStats, DsSubHeader, type DsTone } from '@/components/ui/ds';

type Row = Record<string, unknown>;
type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } };
type ListData = { items: Row[]; total: number; limit: number; offset: number };
type Lookups = { facilities: Row[]; departments: Row[]; suppliers: Row[] };

const STATUS_LABEL: Record<string,string> = { draft:'Draft', submitted:'Waiting for approval', approved:'Approved', rejected:'Rejected', cancelled:'Cancelled', paid:'Paid', voided:'Voided' };
const STATUS_TONE: Record<string,DsTone> = { draft:'neutral', submitted:'warn', approved:'info', rejected:'bad', cancelled:'neutral', paid:'good', voided:'bad' };
const ACTION_DONE: Record<string,string> = { submit:'Sent for approval.', approve:'Expense approved.', reject:'Expense rejected.', cancel:'Expense cancelled.', pay:'Payment recorded.', void:'Expense voided.' };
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
  return typeof value === 'string' ? formatDate(value) : '—';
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
  const [dialog,setDialog]=useState<{name:string;title:string;submit:string;description?:string;reason?:string;pay?:boolean}|null>(null);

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

  const action=async(name:string,payload:Row={})=>{
    if(!selected)return;
    setBusy(true);setActionError('');setNotice('');
    try{
      const updated=await api<Row>(token,`/api/v1/expenses/${text(selected,'id')}/actions/${name}`,{method:'POST',body:JSON.stringify(payload)});
      const detail=await api<{expense:Row;history:Row[]}>(token,`/api/v1/expenses/${text(selected,'id')}`);
      setSelected(detail.expense||updated);setHistory(detail.history);setNotice(ACTION_DONE[name]??'Expense updated.');reload();
    }catch(cause){setActionError(cause instanceof Error?cause.message:'Expense action failed.');}
    finally{setBusy(false);}
  };

  const page=Math.floor(offset/25)+1;const totalPages=Math.max(1,Math.ceil(list.total/25));
  // Filters apply as you type (search waits a moment).
  useEffect(()=>{const timer=window.setTimeout(()=>{setOffset(0);setApplied(filters);},filters.search!==applied.search?300:0);return()=>window.clearTimeout(timer);},[filters]); // eslint-disable-line react-hooks/exhaustive-deps

  if(!can('expenses.read'))return <DsPage area="finance" label="Expenses"><DsPageHeader icon="building" title="Expenses" /><DsAlert tone="warning" title="Expenses are restricted.">Your role cannot read operating expenses. Ask the finance manager if you need access.</DsAlert></DsPage>;
  const totals=Array.isArray(summary?.totals)?summary!.totals as Row[]:[];
  const counts=Array.isArray(summary?.counts)?summary!.counts as Row[]:[];
  const countOf=(status:string)=>Number(text(counts.find(c=>text(c,'status')===status),'count','0'));
  const status=text(selected||undefined,'status','');

  return <DsPage area="finance" label="Expenses">
    <DsPageHeader icon="building" title="Expenses" description="Record what the hospital spends, send it for approval and keep the history."
      meta={totals.length?<>{totals.map(row=><span key={text(row,'currency')}>{money(row.total,text(row,'currency'))} recorded</span>)}</>:undefined}
      actions={can('expenses.create')?<DsButton variant="on-band" icon="plus" onClick={()=>{setFacilityForForm('');setDepartmentForForm('');setEditMode('create');}}>New expense</DsButton>:undefined}/>
    {summary&&<DsStats label="Expenses by status" items={[{label:'Waiting for approval',value:countOf('submitted')},{label:'Approved, not paid',value:countOf('approved')},{label:'Paid',value:countOf('paid')},{label:'Drafts',value:countOf('draft')}]}/>}
    {actionError&&<DsAlert tone="error">{actionError}</DsAlert>}{notice&&<DsAlert tone="success">{notice}</DsAlert>}

    {editMode&&<DsPanel title={editMode==='create'?'New expense':editMode==='edit'?'Edit draft expense':'Correct a recorded expense'} description={editMode==='correct'?'The original is voided and a new draft is created with your corrections.':'Saved as a draft until you submit it for approval.'} actions={<DsButton variant="ghost" onClick={()=>setEditMode(null)}>Close</DsButton>}>
      <form onSubmit={submitForm} className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <DsField label="Category"><select className="ds-select" name="category" defaultValue={editMode==='create'?'':text(selected||undefined,'category','')} required><option value="" disabled>Choose…</option>{categories.map(item=><option key={item}>{item}</option>)}</select></DsField>
        <DsField label="Amount"><input className="ds-input" name="amount" required inputMode="decimal" placeholder="0.00" defaultValue={editMode==='create'?'':text(selected||undefined,'amount','')}/></DsField>
        <DsField label="Currency"><input className="ds-input" name="currency" required defaultValue={editMode==='create'?'USD':text(selected||undefined,'currency','USD')}/></DsField>
        <DsField label="Date"><DateField name="expenseDate" required defaultValue={editMode==='create'?hospitalToday():text(selected||undefined,'expense_date','').slice(0,10)}/></DsField>
        <DsField label="Facility"><select className="ds-select" name="facilityId" value={facilityForForm} onChange={e=>{setFacilityForForm(e.target.value);setDepartmentForForm('');}}><option value="">No facility</option>{lookups.facilities.map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select></DsField>
        <DsField label="Department"><select className="ds-select" name="departmentId" value={departmentForForm} onChange={e=>setDepartmentForForm(e.target.value)}><option value="">No department</option>{lookups.departments.filter(item=>!facilityForForm||text(item,'facility_id')===facilityForForm).map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select></DsField>
        <DsField label="Supplier"><select className="ds-select" name="supplierId" defaultValue={editMode==='create'?'':text(selected||undefined,'supplier_id','')}><option value="">No supplier</option>{lookups.suppliers.map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select></DsField>
        <DsField label="Payment method"><select className="ds-select" name="paymentMethod" defaultValue={editMode==='create'?'':text(selected||undefined,'payment_method','')}><option value="">Not decided</option>{paymentMethods.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></DsField>
        <DsField label="Reference number"><input className="ds-input" name="referenceNumber" defaultValue={editMode==='create'?'':text(selected||undefined,'reference_number','')}/></DsField>
        <div className="md:col-span-2 xl:col-span-3"><DsField label="What was it for?"><textarea className="ds-input" name="description" required maxLength={2000} defaultValue={editMode==='create'?'':text(selected||undefined,'description','')}/></DsField></div>
        {editMode==='correct'&&<DsField label="Reason for the correction"><input className="ds-input" name="reason" required/></DsField>}
        <div className="flex items-end md:col-span-2 xl:col-span-4"><DsButton type="submit" disabled={busy}>{busy?'Saving…':editMode==='create'?'Save draft':editMode==='edit'?'Save changes':'Create correction'}</DsButton></div>
      </form>
    </DsPanel>}

    <DsSearch label="Search expenses" value={filters.search} onChange={value=>setFilters({...filters,search:value})} placeholder="Number or description"/>
    <DsSubHeader>
      <DsChips label="Status" value={(filters.status||'all') as string} onChange={value=>setFilters({...filters,status:value==='all'?'':value})} options={[{value:'all',label:'All'},{value:'draft',label:'Drafts'},{value:'submitted',label:'Waiting for approval'},{value:'approved',label:'Approved'},{value:'paid',label:'Paid'},{value:'rejected',label:'Rejected'}]}/>
      <div className="flex flex-wrap gap-2">
        <select className="ds-select" style={{width:'auto'}} aria-label="Filter by category" value={filters.category} onChange={e=>setFilters({...filters,category:e.target.value})}><option value="">All categories</option>{categories.map(item=><option key={item}>{item}</option>)}</select>
        <select className="ds-select" style={{width:'auto'}} aria-label="Filter by supplier" value={filters.supplierId||''} onChange={e=>setFilters({...filters,supplierId:e.target.value})}><option value="">All suppliers</option>{lookups.suppliers.map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select>
        <select className="ds-select" style={{width:'auto'}} aria-label="Filter by department" value={filters.departmentId||''} onChange={e=>setFilters({...filters,departmentId:e.target.value})}><option value="">All departments</option>{lookups.departments.map(item=><option key={text(item,'id')} value={text(item,'id')}>{text(item,'name')}</option>)}</select>
        <label className="flex items-center gap-2 text-sm font-semibold text-[var(--ds-ink-2)]">From<DateField aria-label="From date" value={filters.dateFrom} onChange={value=>setFilters({...filters,dateFrom:value})}/></label>
        <label className="flex items-center gap-2 text-sm font-semibold text-[var(--ds-ink-2)]">To<DateField aria-label="To date" value={filters.dateTo} onChange={value=>setFilters({...filters,dateTo:value})}/></label>
      </div>
    </DsSubHeader>

    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <DsPanel title="Expense register" description={state==='loading'?'Updating…':`${list.total.toLocaleString()} expense${list.total===1?'':'s'}`} flush label="Expense register">
        {state==='loading'&&!list.items.length?<DsSkeletonRows rows={6} label="Loading expenses"/>:state==='error'?<div className="p-4"><DsAlert tone="error" title="Expenses could not be loaded.">{error} <button type="button" className="font-semibold underline" onClick={reload}>Try again</button></DsAlert></div>
          :!list.items.length?<DsEmpty icon="building" title="No expenses match these filters" action={can('expenses.create')?<DsButton icon="plus" onClick={()=>{setFacilityForForm('');setDepartmentForForm('');setEditMode('create');}}>New expense</DsButton>:undefined}>Clear a filter, or record a new expense.</DsEmpty>
          :<><ul className="ds-cards" aria-label="Expenses">{list.items.map(row=><li key={text(row,'id')}><button type="button" className="ds-card" onClick={()=>void openExpense(row)}>
            <span className="ds-card-top"><b className="text-[var(--ds-area)]">{text(row,'expense_number')}</b><b className="tabular-nums">{money(row.amount,text(row,'currency','USD'))}</b></span>
            <span className="text-sm text-[var(--ds-ink-2)]">{text(row,'description','')}</span>
            <span className="flex flex-wrap items-center gap-2 text-sm text-[var(--ds-ink-3)]"><DsBadge tone={STATUS_TONE[text(row,'status')]??'neutral'} dot>{STATUS_LABEL[text(row,'status')]??text(row,'status')}</DsBadge>{date(row.expense_date)} · {text(row,'category')}</span>
          </button></li>)}</ul><div className="ds-table-wrap ds-table-desktop"><table className="ds-table"><thead><tr><th>Expense</th><th className="ds-num">Amount</th><th>Status</th><th>Date</th><th>Category</th><th>Supplier</th></tr></thead><tbody>{list.items.map(row=><tr key={text(row,'id')} data-clickable="" aria-selected={selected?text(selected,'id')===text(row,'id'):false} onClick={()=>void openExpense(row)}>
            <td><button type="button" className="font-bold text-[var(--ds-area)] hover:underline" onClick={e=>{e.stopPropagation();void openExpense(row);}}>{text(row,'expense_number')}</button><span className="block max-w-72 truncate text-[13px] text-[var(--ds-ink-3)]">{text(row,'description','')}</span></td>
            <td className="ds-num font-semibold whitespace-nowrap">{money(row.amount,text(row,'currency','USD'))}</td><td><DsBadge tone={STATUS_TONE[text(row,'status')]??'neutral'} dot>{STATUS_LABEL[text(row,'status')]??text(row,'status')}</DsBadge></td>
            <td className="whitespace-nowrap">{date(row.expense_date)}</td><td>{text(row,'category')}</td><td>{text(row,'supplier_name')}</td></tr>)}</tbody></table></div></>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ds-line)] px-4 py-3"><span className="text-sm text-[var(--ds-ink-3)]">Page {page} of {totalPages}</span><div className="flex gap-2"><DsButton variant="secondary" size="sm" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-25))}>Previous</DsButton><DsButton variant="secondary" size="sm" disabled={offset+25>=list.total} onClick={()=>setOffset(offset+25)}>Next</DsButton></div></div>
      </DsPanel>

    </div>

    {selected&&!editMode&&!dialog&&<DsDrawer label="Expense details" title={`Expense ${text(selected,'expense_number')}`} subtitle={text(selected,'description','')} onClose={()=>setSelected(null)}>
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><DsBadge tone={STATUS_TONE[status]??'neutral'} dot>{STATUS_LABEL[status]??status}</DsBadge><span className="text-sm text-[var(--ds-ink-3)]">Created {date(selected.created_at)} by {text(selected,'created_by_name')}</span></div>
          <p className="m-0 text-3xl font-bold">{money(selected.amount,text(selected,'currency','USD'))}</p>
          <dl className="grid grid-cols-2 gap-3 text-sm">{([['Category',text(selected,'category')],['Date',date(selected.expense_date)],['Supplier',text(selected,'supplier_name')],['Department',text(selected,'department_name')],['Facility',text(selected,'facility_name')],['Reference',text(selected,'reference_number')]] as [string,string][]).map(([label,value])=><div key={label}><dt className="text-[var(--ds-ink-3)]">{label}</dt><dd className="m-0 font-semibold">{value}</dd></div>)}
            <div className="col-span-2"><dt className="text-[var(--ds-ink-3)]">What it was for</dt><dd className="m-0 whitespace-pre-wrap">{text(selected,'description')}</dd></div></dl>
          <div className="flex flex-wrap gap-2">
            {status==='draft'&&can('expenses.submit')&&<DsButton disabled={busy} onClick={()=>setDialog({name:'submit',title:'Send for approval',submit:'Send for approval',description:'The finance manager will approve or reject it.'})}>Send for approval</DsButton>}
            {status==='submitted'&&can('expenses.approve')&&<DsButton disabled={busy} onClick={()=>setDialog({name:'approve',title:'Approve expense',submit:'Approve',description:'Approved expenses can then be paid out.'})}>Approve</DsButton>}
            {status==='approved'&&can('expenses.pay')&&<DsButton disabled={busy} onClick={()=>setDialog({name:'pay',title:'Record payment out',submit:'Record payment',description:'Confirm the money has been paid to the supplier.',pay:true})}>Record payment</DsButton>}
            {status==='draft'&&can('expenses.update')&&<DsButton variant="secondary" disabled={busy} onClick={()=>{setFacilityForForm(text(selected,'facility_id',''));setDepartmentForForm(text(selected,'department_id',''));setEditMode('edit');}}>Edit draft</DsButton>}
            {['approved','paid'].includes(status)&&can('expenses.correct')&&<DsButton variant="secondary" disabled={busy} onClick={()=>{setFacilityForForm(text(selected,'facility_id',''));setDepartmentForForm(text(selected,'department_id',''));setEditMode('correct');}}>Correct</DsButton>}
            {status==='submitted'&&can('expenses.reject')&&<DsButton variant="danger" disabled={busy} onClick={()=>setDialog({name:'reject',title:'Reject expense',submit:'Reject',reason:'Why is it rejected?'})}>Reject</DsButton>}
            {['draft','submitted'].includes(status)&&can('expenses.cancel')&&<DsButton variant="secondary" disabled={busy} onClick={()=>setDialog({name:'cancel',title:'Cancel expense',submit:'Cancel expense',reason:'Why is it cancelled?'})}>Cancel</DsButton>}
            {['approved','paid'].includes(status)&&can('expenses.void')&&<DsButton variant="danger" disabled={busy} onClick={()=>setDialog({name:'void',title:'Void expense',submit:'Void',reason:'Why is it voided?'})}>Void</DsButton>}
          </div>
          {status==='paid'&&<DsAlert tone="info">Recorded as paid for the approval history. Match it against the cash book or bank statement.</DsAlert>}
          <div><h3 className="m-0 mb-2 text-base font-bold">History</h3>{history.length?<ol className="m-0 grid list-none gap-2 p-0">{history.map(item=><li key={text(item,'id')} className="rounded-[10px] border border-[var(--ds-line)] px-3 py-2"><div className="flex items-center justify-between gap-2"><span className="font-semibold capitalize">{text(item,'event_type').replaceAll('_',' ')}</span><time className="text-[13px] text-[var(--ds-ink-3)]">{date(item.occurred_at)}</time></div><p className="m-0 text-[13px] text-[var(--ds-ink-3)]">{text(item,'actor_name','Staff')}{item.reason?`: ${text(item,'reason')}`:''}</p></li>)}</ol>:<p className="m-0 text-[var(--ds-ink-3)]">No history yet.</p>}</div>
        </div>
      </DsDrawer>}
    {dialog&&selected&&<ClinicalFormDialog title={dialog.title} description={dialog.description ?? `Expense ${text(selected,'expense_number')}, ${money(selected.amount,text(selected,'currency','USD'))}.`}
      fields={dialog.pay?[{name:'paymentMethod',label:'Paid by',type:'select',required:true,options:paymentMethods.map(([value,label])=>({value,label}))},{name:'referenceNumber',label:'Payment reference (optional)'}]:dialog.reason?[{name:'reason',label:dialog.reason,type:'textarea',required:true}]:[]}
      submitLabel={dialog.submit} onClose={()=>setDialog(null)}
      onSubmit={async values=>{const name=dialog.name;setDialog(null);await action(name,dialog.pay?{paymentMethod:String(values.paymentMethod),referenceNumber:String(values.referenceNumber??'')}:dialog.reason?{reason:String(values.reason).trim()}:{});}}/>}
  </DsPage>;
}
