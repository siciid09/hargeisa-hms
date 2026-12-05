'use client';
import { DsPage, DsPageHeader } from '@/components/ui/ds';

import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useHospitalContext } from '@/components/shell/hospital-shell';
import { RevealMarker } from '@/components/ui/use-reveal';
import { BedBoard } from './bed-board';
import { TheatresPanel } from './theatres-panel';

type Session = { accessToken?: string | null; refreshToken?: string | null };
type Envelope<T> = { success: boolean; data?: T; error?: { message?: string } };
type Facility = { id: string; name: string; code: string; active: boolean };
type Ward = { id: string; facilityId: string; code: string; name: string; active: boolean };
type Room = { id: string; wardId: string; roomNumber: string; active: boolean };
type Bed = { id: string; wardId: string; roomId: string | null; bedNumber: string; bedType: string | null; operationalStatus: string; active: boolean };

async function readEnvelope<T>(response: Response, fallback: string): Promise<Envelope<T>> {
  let payload: Envelope<T>;
  try { payload = await response.json() as Envelope<T>; }
  catch { throw new Error(fallback); }
  if (!response.ok || !payload.success || payload.data === undefined) {
    const message = response.status === 401 ? 'Your session has expired. Please sign in again.'
      : response.status === 403 ? (payload.error?.message || 'Your account does not have permission to perform this action.')
        : response.status === 404 ? (payload.error?.message || 'The selected location is no longer available in your organization.')
          : response.status === 400 || response.status === 409 || response.status === 422 ? (payload.error?.message || 'Review the location details and try again.')
            : response.status >= 500 ? fallback : (payload.error?.message || fallback);
    throw new Error(message);
  }
  return payload;
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

const inputClass = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100';
const sectionClass = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';

export function HospitalLocationsManagement({ token }: { token: string }) {
  const shell = useHospitalContext();
  const context = shell?.context;
  const permissions = useMemo(() => new Set(context?.permissions ?? []), [context?.permissions]);
  const canReadFacilities = permissions.has('facilities.read');
  const canReadWards = permissions.has('wards.read');
  const canCreateWards = permissions.has('wards.create');
  const canReadRooms = permissions.has('rooms.read');
  const canCreateRooms = permissions.has('rooms.create');
  const canReadBeds = permissions.has('beds.read');
  const canCreateBeds = permissions.has('beds.create');
  const canManageRolePermissions = permissions.has('roles.permission.manage');

  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [selectedFacilityId, setSelectedFacilityId] = useState('');
  const [wards, setWards] = useState<Ward[]>([]);
  const [selectedWardId, setSelectedWardId] = useState('');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [beds, setBeds] = useState<Bed[]>([]);
  const [loadingFacilities, setLoadingFacilities] = useState(true);
  const [loadingWards, setLoadingWards] = useState(true);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [loadingBeds, setLoadingBeds] = useState(false);
  const [pageError, setPageError] = useState('');
  const [wardError, setWardError] = useState('');
  const [roomError, setRoomError] = useState('');
  const [bedError, setBedError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState<'ward' | 'room' | 'bed' | null>(null);
  const [wardFormOpen, setWardFormOpen] = useState(false);
  const [roomFormOpen, setRoomFormOpen] = useState(false);
  const [bedFormOpen, setBedFormOpen] = useState(false);
  const [wardCode, setWardCode] = useState('');
  const [wardName, setWardName] = useState('');
  const [roomNumber, setRoomNumber] = useState('');
  const [bedNumber, setBedNumber] = useState('');

  const apiFetch = useCallback(async (url: string, init: RequestInit = {}) => {
    let session: Session = { accessToken: token };
    try {
      const stored = JSON.parse(sessionStorage.getItem('hms-session') || 'null') as Session | null;
      if (stored?.accessToken) session = stored;
    } catch { /* Use the authenticated shell token when browser storage is unavailable. */ }
    const send = (accessToken: string) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${accessToken}`);
      return fetch(url, { ...init, headers, cache: 'no-store' });
    };
    let response = await send(session.accessToken || token);
    if (response.status === 401 && session.refreshToken) {
      const refreshResponse = await fetch('/api/v1/auth/refresh', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken }), cache: 'no-store',
      });
      const refreshed = await readEnvelope<Session>(refreshResponse, 'Your session has expired. Please sign in again.');
      if (!refreshed.data?.accessToken) throw new Error('Your session has expired. Please sign in again.');
      const nextSession = { ...session, ...refreshed.data, refreshToken: refreshed.data.refreshToken || session.refreshToken };
      sessionStorage.setItem('hms-session', JSON.stringify(nextSession));
      response = await send(refreshed.data.accessToken);
    }
    return response;
  }, [token]);

  useEffect(() => {
    if (!context || !canReadFacilities) return;
    let active = true;
    const controller = new AbortController();
    void apiFetch('/api/v1/facilities?active=true&page=1&limit=100', { signal: controller.signal })
      .then((response) => readEnvelope<Facility[]>(response, 'Facilities could not be loaded.'))
      .then((payload) => {
        if (!active) return;
        const rows = payload.data ?? [];
        setFacilities(rows);
        setSelectedFacilityId((current) => current && rows.some((facility) => facility.id === current) ? current : rows[0]?.id ?? '');
        setPageError('');
      })
      .catch((error: unknown) => { if (active && !(error instanceof DOMException && error.name === 'AbortError')) setPageError(errorText(error, 'Facilities could not be loaded.')); })
      .finally(() => { if (active) setLoadingFacilities(false); });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canReadFacilities, context]);

  useEffect(() => {
    if (!selectedFacilityId || !canReadWards) return;
    let active = true;
    const controller = new AbortController();
    
    void apiFetch(`/api/v1/wards?facilityId=${encodeURIComponent(selectedFacilityId)}&page=1&limit=100`, { signal: controller.signal })
      .then((response) => readEnvelope<Ward[]>(response, 'Wards could not be loaded.'))
      .then((payload) => { if (active) setWards(payload.data ?? []); })
      .catch((error: unknown) => { if (active && !(error instanceof DOMException && error.name === 'AbortError')) setWardError(errorText(error, 'Wards could not be loaded.')); })
      .finally(() => { if (active) setLoadingWards(false); });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canReadWards, selectedFacilityId]);

  useEffect(() => {
    if (!selectedWardId || !canReadRooms) return;
    let active = true;
    const controller = new AbortController();
    
    void apiFetch(`/api/v1/wards/${encodeURIComponent(selectedWardId)}/rooms?page=1&limit=100`, { signal: controller.signal })
      .then((response) => readEnvelope<Room[]>(response, 'Rooms could not be loaded.'))
      .then((payload) => { if (active) setRooms(payload.data ?? []); })
      .catch((error: unknown) => { if (active && !(error instanceof DOMException && error.name === 'AbortError')) setRoomError(errorText(error, 'Rooms could not be loaded.')); })
      .finally(() => { if (active) setLoadingRooms(false); });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canReadRooms, selectedWardId]);

  useEffect(() => {
    if (!selectedRoomId || !canReadBeds) return;
    let active = true;
    const controller = new AbortController();
    
    void apiFetch(`/api/v1/rooms/${encodeURIComponent(selectedRoomId)}/beds?page=1&limit=100`, { signal: controller.signal })
      .then((response) => readEnvelope<Bed[]>(response, 'Beds could not be loaded.'))
      .then((payload) => { if (active) setBeds(payload.data ?? []); })
      .catch((error: unknown) => { if (active && !(error instanceof DOMException && error.name === 'AbortError')) setBedError(errorText(error, 'Beds could not be loaded.')); })
      .finally(() => { if (active) setLoadingBeds(false); });
    return () => { active = false; controller.abort(); };
  }, [apiFetch, canReadBeds, selectedRoomId]);

  async function createWard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFacilityId || !wardCode.trim() || !wardName.trim()) return;
    setSaving('ward'); setWardError(''); setNotice('');
    try {
      const response = await apiFetch('/api/v1/wards', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facilityId: selectedFacilityId, code: wardCode.trim(), name: wardName.trim(), active: true }),
      });
      const payload = await readEnvelope<Ward>(response, 'Ward could not be created.');
      const ward = payload.data;
      if (!ward) throw new Error('The ward service returned no saved ward.');
      setWards((current) => [...current, ward]); setSelectedWardId(ward.id); setLoadingRooms(Boolean(canReadRooms));
      setWardCode(''); setWardName(''); setWardFormOpen(false); setNotice('Ward created.');
    } catch (error: unknown) { setWardError(errorText(error, 'Ward could not be created.')); }
    finally { setSaving(null); }
  }

  async function createRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedWardId || !roomNumber.trim()) return;
    setSaving('room'); setRoomError(''); setNotice('');
    try {
      const response = await apiFetch(`/api/v1/wards/${encodeURIComponent(selectedWardId)}/rooms`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wardId: selectedWardId, roomNumber: roomNumber.trim(), active: true }),
      });
      const payload = await readEnvelope<Room>(response, 'Room could not be created.');
      const room = payload.data;
      if (!room) throw new Error('The room service returned no saved room.');
      setRooms((current) => [...current, room]); setSelectedRoomId(room.id); setLoadingBeds(Boolean(canReadBeds));
      setRoomNumber(''); setRoomFormOpen(false); setNotice('Room created.');
    } catch (error: unknown) { setRoomError(errorText(error, 'Room could not be created.')); }
    finally { setSaving(null); }
  }

  async function createBed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedWardId || !selectedRoomId || !bedNumber.trim()) return;
    setSaving('bed'); setBedError(''); setNotice('');
    try {
      const response = await apiFetch(`/api/v1/rooms/${encodeURIComponent(selectedRoomId)}/beds`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wardId: selectedWardId, roomId: selectedRoomId, bedNumber: bedNumber.trim(), operationalStatus: 'available', active: true }),
      });
      const payload = await readEnvelope<Bed>(response, 'Bed could not be created.');
      const bed = payload.data;
      if (!bed) throw new Error('The bed service returned no saved bed.');
      setBeds((current) => [...current, bed]); setBedNumber(''); setBedFormOpen(false); setNotice('Bed created as active and available.');
    } catch (error: unknown) { setBedError(errorText(error, 'Bed could not be created.')); }
    finally { setSaving(null); }
  }

  const selectedFacility = facilities.find((facility) => facility.id === selectedFacilityId);
  const selectedWard = wards.find((ward) => ward.id === selectedWardId);
  const selectedRoom = rooms.find((room) => room.id === selectedRoomId);

  return <DsPage area="organization" className="mx-auto w-full max-w-6xl space-y-5 p-4 sm:p-6 lg:p-8">
    <DsPageHeader title="Wards, rooms & beds" description="Set up wards, then rooms, then beds. The bed board shows who is in each bed." icon="door" />

    {notice && <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{notice}</p>}
    {pageError && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{pageError}</p>}
    {!canReadFacilities && <section className={sectionClass}><p className="text-sm text-amber-900">Facility read access is required to manage this location hierarchy.</p></section>}

    {canReadBeds && <BedBoard token={token} facilityId={selectedFacilityId || undefined} />}

    {canReadFacilities && <>
      <section className={sectionClass}>
        <label htmlFor="location-facility" className="block text-sm font-semibold text-slate-800">Facility</label>
        {loadingFacilities ? <p className="mt-2 text-sm text-slate-500" role="status">Loading organization facilities…</p>
          : facilities.length ? <select id="location-facility" className={`${inputClass} mt-2 max-w-xl`} value={selectedFacilityId} onChange={(event) => { setSelectedFacilityId(event.target.value); setSelectedWardId(''); setWards([]); setSelectedRoomId(''); setRooms([]); setBeds([]); setLoadingWards(Boolean(event.target.value && canReadWards)); setWardError(''); setLoadingRooms(false); setRoomError(''); setLoadingBeds(false); setBedError(''); setNotice(''); }}>
            {facilities.map((facility) => <option key={facility.id} value={facility.id}>{facility.name} · {facility.code}</option>)}
          </select>
            : <p className="mt-2 text-sm text-slate-500">No active facility is available in your organization.</p>}
        <p className="mt-2 text-sm text-slate-700">Choose a ward, then a room, then add or check its beds.</p>
      </section>

      {selectedFacility && permissions.has('locations.read') && <TheatresPanel key={selectedFacility.id} facilityId={selectedFacility.id} facilityName={selectedFacility.name} fetcher={apiFetch} canCreate={permissions.has('locations.create')} canUpdate={permissions.has('locations.update')} />}

      {selectedFacility && <section className={sectionClass} aria-labelledby="ward-section-title"><RevealMarker openKey={selectedFacilityId}/>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 id="ward-section-title" className="text-lg font-semibold text-slate-950"><span className="mr-2 inline-grid h-8 w-8 place-items-center rounded-full bg-emerald-800 text-base text-white">1</span>Wards</h2><p className="mt-1 text-sm text-slate-500">{selectedFacility.name}</p></div>
          {canCreateWards && canReadWards && <button type="button" onClick={() => { setWardFormOpen((open) => !open); setWardError(''); }} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{wardFormOpen ? 'Cancel' : 'Add ward'}</button>}
        </div>
        {!canReadWards ? <p className="mt-4 text-sm text-amber-900">Ward read access is required to continue through the hierarchy.</p> : <>
          {wardError && <p className="mt-3 text-sm text-rose-700" role="alert">{wardError}</p>}
          {wardFormOpen && canCreateWards && <form onSubmit={createWard} className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-[1fr_2fr_auto]">
            <label className="text-xs font-semibold text-slate-700">Ward code<input required maxLength={100} className={`${inputClass} mt-1`} value={wardCode} onChange={(event) => setWardCode(event.target.value)} /></label>
            <label className="text-xs font-semibold text-slate-700">Ward name<input required maxLength={255} className={`${inputClass} mt-1`} value={wardName} onChange={(event) => setWardName(event.target.value)} /></label>
            <button disabled={saving !== null} className="mt-auto min-h-10 rounded-lg border border-blue-700 px-4 text-sm font-semibold text-blue-800 disabled:opacity-50 btn-tone btn-confirm">{saving === 'ward' ? 'Saving…' : 'Create active ward'}</button>
          </form>}
          {loadingWards ? <p className="mt-4 text-sm text-slate-500" role="status">Loading wards…</p> : wards.length ? <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{wards.map((ward) => <button key={ward.id} type="button" onClick={() => { if (selectedWardId === ward.id) return; setSelectedWardId(ward.id); setSelectedRoomId(''); setRooms([]); setBeds([]); setLoadingRooms(Boolean(canReadRooms)); setRoomError(''); setLoadingBeds(false); setBedError(''); setNotice(''); }} aria-pressed={selectedWardId === ward.id} className={`relative min-h-24 rounded-2xl border p-4 pl-6 text-left ${selectedWardId === ward.id ? 'border-emerald-700 bg-emerald-50 ring-2 ring-emerald-700' : 'border-slate-200 bg-white hover:border-slate-400'}`}><span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 rounded-l-2xl ${ward.active ? 'bg-emerald-700' : 'bg-slate-400'}`} /><span className="block text-xl font-bold leading-tight text-slate-950">{ward.name}</span><span className="mt-1 block text-sm text-slate-700">{ward.code}{ward.active ? '' : ' · not in use'}</span></button>)}</div> : <p className="mt-4 text-sm text-slate-500">No wards are recorded for this facility.</p>}
        </>}
      </section>}

      {selectedWard && <section className={sectionClass} aria-labelledby="room-section-title"><RevealMarker openKey={selectedWardId}/>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 id="room-section-title" className="text-lg font-semibold text-slate-950"><span className="mr-2 inline-grid h-8 w-8 place-items-center rounded-full bg-emerald-800 text-base text-white">2</span>Rooms</h2><p className="mt-1 text-sm text-slate-500">Ward: {selectedWard.name}</p></div>
          {canCreateRooms && canReadRooms && <button type="button" onClick={() => { setRoomFormOpen((open) => !open); setRoomError(''); }} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{roomFormOpen ? 'Cancel' : 'Add room'}</button>}
        </div>
        {!canReadRooms ? <p className="mt-4 text-sm text-amber-900">Room read access is required to continue through the hierarchy.</p> : <>
          {roomError && <p className="mt-3 text-sm text-rose-700" role="alert">{roomError}</p>}
          {!canCreateRooms && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Room creation requires <code>rooms.create</code>.{canManageRolePermissions ? <> Use <Link href="/roles" className="font-semibold underline">Roles &amp; Permissions</Link> to add this existing permission to the appropriate organization role.</> : ' Ask a user with roles.permission.manage to update the organization role.'}</p>}
          {roomFormOpen && canCreateRooms && <form onSubmit={createRoom} className="mt-4 flex flex-col gap-3 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-end">
            <label className="flex-1 text-xs font-semibold text-slate-700">Room number<input required maxLength={100} className={`${inputClass} mt-1`} value={roomNumber} onChange={(event) => setRoomNumber(event.target.value)} /></label>
            <button disabled={saving !== null} className="min-h-10 rounded-lg border border-blue-700 px-4 text-sm font-semibold text-blue-800 disabled:opacity-50 btn-tone btn-confirm">{saving === 'room' ? 'Saving…' : 'Create active room'}</button>
          </form>}
          {loadingRooms ? <p className="mt-4 text-sm text-slate-500" role="status">Loading rooms…</p> : rooms.length ? <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{rooms.map((room) => <button key={room.id} type="button" onClick={() => { if (selectedRoomId === room.id) return; setSelectedRoomId(room.id); setBeds([]); setLoadingBeds(Boolean(canReadBeds)); setBedError(''); setNotice(''); }} aria-pressed={selectedRoomId === room.id} className={`relative min-h-20 rounded-2xl border p-4 pl-6 text-left ${selectedRoomId === room.id ? 'border-emerald-700 bg-emerald-50 ring-2 ring-emerald-700' : 'border-slate-200 bg-white hover:border-slate-400'}`}><span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 rounded-l-2xl ${room.active ? 'bg-emerald-700' : 'bg-slate-400'}`} /><span className="block text-sm text-slate-600">Room</span><span className="block text-2xl font-bold leading-tight text-slate-950">{room.roomNumber}</span>{!room.active && <span className="text-sm text-slate-700">Not in use</span>}</button>)}</div> : <p className="mt-4 text-sm text-slate-500">No rooms are recorded for this ward.</p>}
        </>}
      </section>}

      {selectedRoom && selectedWard && <section className={sectionClass} aria-labelledby="bed-section-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 id="bed-section-title" className="text-lg font-semibold text-slate-950"><span className="mr-2 inline-grid h-8 w-8 place-items-center rounded-full bg-emerald-800 text-base text-white">3</span>Beds</h2><p className="mt-1 text-sm text-slate-500">{selectedWard.name} · Room {selectedRoom.roomNumber}</p></div>
          {canCreateBeds && canReadBeds && <button type="button" onClick={() => { setBedFormOpen((open) => !open); setBedError(''); }} className="min-h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 btn-tone btn-confirm">{bedFormOpen ? 'Cancel' : 'Add bed'}</button>}
        </div>
        {!canReadBeds ? <p className="mt-4 text-sm text-amber-900">Bed read access is required to view this room.</p> : <>
          {bedError && <p className="mt-3 text-sm text-rose-700" role="alert">{bedError}</p>}
          {bedFormOpen && canCreateBeds && <form onSubmit={createBed} className="mt-4 flex flex-col gap-3 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-end">
            <label className="flex-1 text-xs font-semibold text-slate-700">Bed number<input required maxLength={100} className={`${inputClass} mt-1`} value={bedNumber} onChange={(event) => setBedNumber(event.target.value)} /></label>
            <p className="text-xs text-slate-600">New beds are created active and available.</p>
            <button disabled={saving !== null} className="min-h-10 rounded-lg border border-blue-700 px-4 text-sm font-semibold text-blue-800 disabled:opacity-50 btn-tone btn-confirm">{saving === 'bed' ? 'Saving…' : 'Create available bed'}</button>
          </form>}
          {loadingBeds ? <p className="mt-4 text-sm text-slate-500" role="status">Loading beds…</p> : beds.length ? <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{beds.map((bed) => { const ready = bed.active && (!bed.operationalStatus || bed.operationalStatus === 'available'); return <li key={bed.id} className="relative rounded-2xl border border-slate-200 bg-white p-4 pl-6"><span aria-hidden="true" className={`absolute inset-y-0 left-0 w-2 rounded-l-2xl ${ready ? 'bg-emerald-700' : bed.operationalStatus === 'cleaning' ? 'bg-amber-500' : 'bg-slate-400'}`} /><span className="block text-sm text-slate-600">Bed</span><span className="block text-3xl font-bold leading-none text-slate-950">{bed.bedNumber}</span><span className="mt-2 block text-sm text-slate-700">{[bed.bedType, bed.active ? (bed.operationalStatus ?? 'available').replaceAll('_', ' ') : 'not in use'].filter(Boolean).join(' · ')}</span></li>; })}</ul> : <p className="mt-4 text-sm text-slate-500">No beds are recorded for this room.</p>}
        </>}
      </section>}
    </>}
  </DsPage>;
}
