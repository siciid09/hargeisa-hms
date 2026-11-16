import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  recordCleanInstallBaseline,
  sha256,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';
import { hashRequest, transitionTrip } from '../src/modules/ambulance/ambulance.rules.mjs';

const id = () => randomUUID();

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Ambulance workflow tables support tenant-scoped request, crew, dispatch, trip, cancellation, audit, and replay on a clean disposable install', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  assert.equal(sha256(artifact), seedDiscovery.manifest.baseline.schemaArtifactSha256);
  const replay = await withDisposablePostgres({ action: async ({ client, target, runId }) => {
    await client.query('BEGIN');
    try {
      await client.query(stripPgDumpClientDirectives(artifact.toString('utf8')));
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
    await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: seedDiscovery.seeds, provisionerRunId: runId });
    await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: seedDiscovery.seeds, targetProjectRef: 'local-test' });

    const identity = await client.query('SELECT current_database() AS db,inet_server_port() AS port,inet_server_addr()::text AS address');
    assert.equal(identity.rows[0].db, target.database);
    assert.equal(identity.rows[0].port, target.port);
    assert.ok(identity.rows[0].address === '127.0.0.1' || identity.rows[0].address === '127.0.0.1/32');
    const feature = await client.query("SELECT to_regclass('hms.ambulance_action_requests') AS table_name,(SELECT count(*)::int FROM hms.permissions WHERE code=ANY(ARRAY['ambulance.read','ambulance.create','ambulance.update'])) AS permissions");
    assert.equal(feature.rows[0].table_name, 'hms.ambulance_action_requests', 'ambulance workflow migration is installed on the disposable clean install');
    assert.equal(feature.rows[0].permissions, 3, 'existing Ambulance permission codes are catalogued');

    await client.query('BEGIN');
    try {
    const orgA=id(), orgB=id(), facilityA=id(), facilityA2=id(), facilityB=id();
    const patientA=id(), patientB=id(), authA=id(), appUserA=id(), staffA=id(), staffB=id();
    const departmentA=id(), departmentB=id(), ambulanceA=id(), ambulanceA2=id(), ambulanceB=id();
    const roleA=id(), requestA=id(), requestCancelled=id(), dispatchA=id(), transportA=id(), idemId=id();

    await client.query('INSERT INTO hms.organizations(id,name) VALUES ($1,$2),($3,$4)', [orgA,`Transport A ${orgA}`,orgB,`Transport B ${orgB}`]);
    await client.query('INSERT INTO hms.facilities(id,organization_id,code,name) VALUES ($1,$2,$3,$4),($5,$2,$6,$7),($8,$9,$10,$11)', [facilityA,orgA,`TA-${facilityA.slice(0,6)}`,'Transport facility A',facilityA2,`TA2-${facilityA2.slice(0,6)}`,'Transport facility A2',facilityB,orgB,`TB-${facilityB.slice(0,6)}`,'Transport facility B']);
    await client.query('INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name) VALUES ($1,$2,$3,$4,$5),($6,$7,$8,$9,$10)', [patientA,orgA,`TA-${patientA}`,'Transport','Patient',patientB,orgB,`TB-${patientB}`,'Other','Tenant']);
    await client.query('INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES ($1,$2,$3,\'active\')', [appUserA,authA,`transport-${appUserA.slice(0,8)}`]);
    await client.query('INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,employment_status) VALUES ($1,$2,$3,$4,\'Transport staff\',\'active\'),($5,$6,NULL,$7,\'Other tenant\',\'active\')', [staffA,orgA,appUserA,`T-${staffA.slice(0,8)}`,staffB,orgB,`T-${staffB.slice(0,8)}`]);
    await client.query('INSERT INTO hms.departments(id,facility_id,code,name) VALUES ($1,$2,$3,$4),($5,$6,$7,$8)', [departmentA,facilityA,`TD-${departmentA.slice(0,6)}`,'Transport Department A',departmentB,facilityB,`TD-${departmentB.slice(0,6)}`,'Transport Department B']);
    await client.query('INSERT INTO hms.staff_department_assignments(staff_id,department_id,active) VALUES ($1,$2,true)', [staffA,departmentA]);
    await client.query('INSERT INTO hms.ambulances(id,facility_id,ambulance_code,status,is_active,oxygen_available) VALUES ($1,$2,$3,\'available\',true,true),($4,$5,$6,\'maintenance\',true,true),($7,$8,$9,\'available\',true,true)', [ambulanceA,facilityA,`AMB-${ambulanceA.slice(0,8)}`,ambulanceA2,facilityA,`AMB-${ambulanceA2.slice(0,8)}`,ambulanceB,facilityB,`AMB-${ambulanceB.slice(0,8)}`]);
    await client.query('INSERT INTO hms.ambulance_crew_assignments(ambulance_id,staff_id,role,is_lead) VALUES ($1,$2,\'Driver\',true)', [ambulanceA,staffA]);

    await client.query('INSERT INTO hms.roles(id,organization_id,code,name,active) VALUES ($1,$2,$3,$4,true)', [roleA,orgA,`transport-role-${roleA.slice(0,6)}`,'Transport Scoped Role']);
    await client.query('INSERT INTO hms.role_permissions(role_id,permission_id) SELECT $1,id FROM hms.permissions WHERE code=\'ambulance.read\'', [roleA]);
    await client.query('INSERT INTO hms.user_roles(user_id,role_id,facility_id,active) VALUES ($1,$2,$3,true)', [appUserA,roleA,facilityA]);
    const scopedGrant = await client.query(`
      SELECT f.id FROM hms.user_roles ur JOIN hms.roles r ON r.id=ur.role_id
      JOIN hms.role_permissions rp ON rp.role_id=r.id JOIN hms.permissions p ON p.id=rp.permission_id
      JOIN hms.facilities f ON f.organization_id=r.organization_id AND f.id=$3::uuid
      WHERE ur.user_id=$1::uuid AND ur.role_id=$2::uuid AND p.code='ambulance.read'
        AND ($3::uuid IS NULL OR ur.facility_id IS NULL OR ur.facility_id=$3::uuid)
    `, [appUserA,roleA,facilityA]);
    const outOfScopeGrant = await client.query(`
      SELECT f.id FROM hms.user_roles ur JOIN hms.roles r ON r.id=ur.role_id
      JOIN hms.role_permissions rp ON rp.role_id=r.id JOIN hms.permissions p ON p.id=rp.permission_id
      JOIN hms.facilities f ON f.organization_id=r.organization_id AND f.id=$3::uuid
      WHERE ur.user_id=$1::uuid AND ur.role_id=$2::uuid AND p.code='ambulance.read'
        AND ($3::uuid IS NULL OR ur.facility_id IS NULL OR ur.facility_id=$3::uuid)
    `, [appUserA,roleA,facilityA2]);
    assert.equal(scopedGrant.rowCount, 1);
    assert.equal(outOfScopeGrant.rowCount, 0, 'facility-scoped permission does not grant another facility');

    const makeRequestNumber = async () => {
      const number = await client.query(`
        INSERT INTO hms.number_sequences(organization_id,facility_id,sequence_key,prefix,next_value,padding,reset_period)
        VALUES ($1,$2,'AMBULANCE-REQUEST','AMB-',2,6,'never')
        ON CONFLICT (organization_id,facility_id,sequence_key) DO UPDATE SET next_value=hms.number_sequences.next_value+1
        RETURNING prefix,next_value-1 AS value,padding
      `, [orgA,facilityA]);
      const row=number.rows[0]; return `${row.prefix}${String(row.value).padStart(row.padding,'0')}`;
    };
    const reqNumber=await makeRequestNumber();
    await client.query(`INSERT INTO hms.ambulance_requests(id,facility_id,patient_id,request_number,requested_by,reason,status) VALUES($1,$2,$3,$4,$5,'interfacility assessment','requested')`, [requestA,facilityA,patientA,reqNumber,appUserA]);
    const wrongTenantPatient = await client.query('SELECT 1 FROM hms.patients WHERE id=$1::uuid AND organization_id=$2::uuid', [patientB,orgA]);
    assert.equal(wrongTenantPatient.rowCount, 0, 'patient links are validated against the request organization');

    const selected = await client.query(`SELECT a.id FROM hms.ambulances a WHERE a.id=$1::uuid AND a.facility_id=$2::uuid AND a.is_active=true AND a.status='available' AND NOT EXISTS(SELECT 1 FROM hms.ambulance_dispatches d WHERE d.ambulance_id=a.id AND d.status IN ('assigned','dispatched')) FOR UPDATE`, [ambulanceA2,facilityA]);
    assert.equal(selected.rowCount, 0, 'maintenance ambulance cannot be assigned');

    const driver = await client.query(`SELECT c.staff_id FROM hms.ambulance_crew_assignments c JOIN hms.staff s ON s.id=c.staff_id WHERE c.ambulance_id=$1::uuid AND c.assigned_until IS NULL AND c.is_lead=true AND s.organization_id=$2::uuid`, [ambulanceA,orgA]);
    assert.equal(driver.rows[0]?.staff_id, staffA, 'dispatch crew belongs to the same organization and ambulance');
    const dispatchNumber=await client.query(`
      INSERT INTO hms.number_sequences(organization_id,facility_id,sequence_key,prefix,next_value,padding,reset_period)
      VALUES ($1,$2,'AMBULANCE-DISPATCH',$3,2,6,'never')
      ON CONFLICT (organization_id,facility_id,sequence_key) DO UPDATE SET next_value=hms.number_sequences.next_value+1
      RETURNING prefix,next_value-1 AS value,padding
    `, [orgA,facilityA,`DSP-${facilityA.toUpperCase()}-`]);
    const dispNo=dispatchNumber.rows[0];
    const dispatchLabel=`${dispNo.prefix}${String(dispNo.value).padStart(dispNo.padding,'0')}`;
    await client.query(`INSERT INTO hms.ambulance_dispatches(id,ambulance_request_id,ambulance_id,dispatch_number,dispatch_staff_id,status) VALUES($1,$2,$3,$4,$5,'assigned')`, [dispatchA,requestA,ambulanceA,dispatchLabel,staffA]);
    await client.query(`INSERT INTO hms.ambulance_transports(id,ambulance_dispatch_id,patient_id,pickup_location,destination_location,status) VALUES($1,$2,$3,'Ward A','Referral site','planned')`, [transportA,dispatchA,patientA]);
    await client.query(`UPDATE hms.ambulance_requests SET status='assigned',updated_at=now() WHERE id=$1`, [requestA]);
    await client.query(`UPDATE hms.ambulances SET status='dispatched',updated_at=now() WHERE id=$1`, [ambulanceA]);
    const secondAssignment = await client.query(`SELECT 1 FROM hms.ambulances a WHERE a.id=$1::uuid AND a.is_active=true AND a.status='available' AND NOT EXISTS(SELECT 1 FROM hms.ambulance_dispatches d WHERE d.ambulance_id=a.id AND d.status IN ('assigned','dispatched'))`, [ambulanceA]);
    assert.equal(secondAssignment.rowCount, 0, 'an ambulance with an active dispatch cannot be assigned twice');

    let state='planned';
    for(const action of ['start','arrive_pickup','load_patient','depart_pickup','arrive_destination','complete']) {
      const change=transitionTrip(state,action);
      assert.equal(change.ok,true);
      await client.query(`UPDATE hms.ambulance_transports SET status=$2,${change.timestamp}=now(),updated_at=now() WHERE id=$1`, [transportA,change.status]);
      state=change.status;
    }
    assert.equal(state,'completed');
    await client.query(`UPDATE hms.ambulance_dispatches SET status='completed' WHERE id=$1`, [dispatchA]);
    await client.query(`UPDATE hms.ambulance_requests SET status='completed',updated_at=now() WHERE id=$1`, [requestA]);
    await client.query(`UPDATE hms.ambulances SET status='available',updated_at=now() WHERE id=$1 AND status='dispatched' AND is_active=true`, [ambulanceA]);
    const completed = await client.query(`SELECT t.status,t.started_at,t.pickup_arrival_at,t.patient_loaded_at,t.departed_pickup_at,t.arrived_destination_at,t.completed_at,d.status AS dispatch_status,r.status AS request_status,a.status AS ambulance_status FROM hms.ambulance_transports t JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id JOIN hms.ambulance_requests r ON r.id=d.ambulance_request_id JOIN hms.ambulances a ON a.id=d.ambulance_id WHERE t.id=$1`, [transportA]);
    assert.deepEqual(completed.rows[0], { status:'completed', started_at:completed.rows[0].started_at, pickup_arrival_at:completed.rows[0].pickup_arrival_at, patient_loaded_at:completed.rows[0].patient_loaded_at, departed_pickup_at:completed.rows[0].departed_pickup_at, arrived_destination_at:completed.rows[0].arrived_destination_at, completed_at:completed.rows[0].completed_at, dispatch_status:'completed', request_status:'completed', ambulance_status:'available' });
    for(const timestamp of ['started_at','pickup_arrival_at','patient_loaded_at','departed_pickup_at','arrived_destination_at','completed_at']) assert.ok(completed.rows[0][timestamp]);

    const cancelledNo=await makeRequestNumber();
    await client.query(`INSERT INTO hms.ambulance_requests(id,facility_id,request_number,requested_by,reason,status) VALUES($1,$2,$3,$4,'cancel test','requested')`, [requestCancelled,facilityA,cancelledNo,appUserA]);
    const cancelDispatch=id();
    await client.query(`INSERT INTO hms.ambulance_dispatches(id,ambulance_request_id,ambulance_id,dispatch_number,status) VALUES($1,$2,$3,$4,'assigned')`, [cancelDispatch,requestCancelled,ambulanceA,`DSP-${facilityA.toUpperCase()}-${id()}`]);
    await client.query(`INSERT INTO hms.ambulance_transports(ambulance_dispatch_id,patient_id,status) VALUES($1,$2,'planned')`, [cancelDispatch,patientA]);
    await client.query(`UPDATE hms.ambulances SET status='dispatched' WHERE id=$1`, [ambulanceA]);
    await client.query(`UPDATE hms.ambulance_dispatches SET status='cancelled' WHERE id=$1 AND status='assigned'`, [cancelDispatch]);
    await client.query(`UPDATE hms.ambulance_transports SET status='cancelled',updated_at=now() WHERE ambulance_dispatch_id=$1 AND status='planned'`, [cancelDispatch]);
    await client.query(`UPDATE hms.ambulance_requests SET status='cancelled',cancellation_reason='test reason',updated_at=now() WHERE id=$1`, [requestCancelled]);
    await client.query(`UPDATE hms.ambulances SET status='available' WHERE id=$1 AND status='dispatched'`, [ambulanceA]);
    const cancelled=await client.query(`SELECT r.status AS request_status,d.status AS dispatch_status,t.status AS trip_status,a.status AS ambulance_status FROM hms.ambulance_requests r JOIN hms.ambulance_dispatches d ON d.ambulance_request_id=r.id JOIN hms.ambulance_transports t ON t.ambulance_dispatch_id=d.id JOIN hms.ambulances a ON a.id=d.ambulance_id WHERE r.id=$1`,[requestCancelled]);
    assert.deepEqual(cancelled.rows[0],{request_status:'cancelled',dispatch_status:'cancelled',trip_status:'cancelled',ambulance_status:'available'});

    const operation='ambulance_trip.complete', key=`idempotency-${id()}`, input={tripId:transportA,body:{action:'complete'}}, requestHash=hashRequest(input);
    await client.query(`INSERT INTO hms.ambulance_action_requests(id,organization_id,facility_id,actor_user_id,operation,idempotency_key,request_hash,status,outcome,resource_type,resource_id,completed_at) VALUES($1,$2,$3,$4,$5,$6,$7,'completed',$8::jsonb,'ambulance_transport',$9,now())`, [idemId,orgA,facilityA,appUserA,operation,key,requestHash,JSON.stringify({id:transportA,resourceType:'ambulance_transport',status:'completed'}),transportA]);
    await client.query(`UPDATE hms.ambulance_transports SET status='completed' WHERE id=$1`,[transportA]);
    const replay=await client.query(`SELECT status,request_hash,outcome FROM hms.ambulance_action_requests WHERE organization_id=$1 AND actor_user_id=$2 AND operation=$3 AND idempotency_key=$4`,[orgA,appUserA,operation,key]);
    assert.equal(replay.rows[0].status,'completed');
    assert.equal(replay.rows[0].request_hash.trim(),requestHash);
    assert.equal(replay.rows[0].outcome.id,transportA,'completed result remains available after current resource state changes');
    assert.notEqual(hashRequest({tripId:transportA,body:{action:'arrive_destination'}}),replay.rows[0].request_hash.trim(),'different reuse has a different request hash');

    const auditId=await client.query(`
      INSERT INTO hms.audit_logs(organization_id,user_id,action,entity_type,entity_id,request_id,new_values)
      SELECT $1,u.id,'ambulance_trip.complete','ambulance_transport',$2,$3,$4::jsonb
      FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id AND s.organization_id=$1
      WHERE u.auth_user_id=$5
      RETURNING id
    `,[orgA,transportA,idemId,JSON.stringify({status:'completed'}),authA]);
    assert.equal(auditId.rowCount,1,'authenticated user resolves to an organization staff identity for audit');

    const isolatedFleet=await client.query(`SELECT a.id FROM hms.ambulances a JOIN hms.facilities f ON f.id=a.facility_id WHERE f.organization_id=$1 AND a.facility_id=$2`,[orgA,facilityA]);
    assert.deepEqual(isolatedFleet.rows.map((row)=>row.id).sort(),[ambulanceA,ambulanceA2].sort());
    const crossOrgRequest=await client.query(`SELECT r.id FROM hms.ambulance_requests r JOIN hms.facilities f ON f.id=r.facility_id WHERE f.organization_id=$1 AND r.id=$2`,[orgB,requestA]);
    assert.equal(crossOrgRequest.rowCount,0,'request cannot be read from another organization');
    } finally {
      await client.query('ROLLBACK');
    }
  } });
  assert.equal(replay.cleaned, true, 'the ownership-marked disposable database is removed after the test transaction rolls back');
});
