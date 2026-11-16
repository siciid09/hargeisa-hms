import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { applyMigrations, discoverCleanInstallSeeds, discoverMigrations, readBaseline, recordCleanInstallBaseline, sha256 } from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const id = () => randomUUID();
const dbAvailable = Boolean(process.env.HMS_MIGRATION_TEST_PROVISIONING_URL);

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Dietary service enforces tenant, eligibility, idempotency, allergy review, holds, versioning, and immutable history', {
  skip: !dbAvailable && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no disposable database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const discovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${discovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  assert.equal(sha256(artifact), discovery.manifest.baseline.schemaArtifactSha256);

  const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
    await client.query('BEGIN');
    try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
    catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: discovery.seeds, provisionerRunId: runId });
    await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: discovery.seeds, targetProjectRef: 'local-test' });

    const orgA=id(),orgB=id(),facilityA=id(),facilityA2=id(),facilityB=id();
    const appA=id(),authA=id(),staffA=id(),appB=id(),authB=id(),staffB=id();
    const generalWard=id(),icuWard=id(),generalBed=id(),icuBed=id(),otherFacilityWard=id(),otherFacilityBed=id();
    await client.query(`INSERT INTO hms.organizations(id,name) VALUES($1,'Dietary synthetic A'),($2,'Dietary synthetic B')`,[orgA,orgB]);
    await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES($1,$2,$3,'Dietary A'),($4,$2,$5,'Dietary A2'),($6,$7,$8,'Dietary B')`,[facilityA,orgA,`DA-${facilityA.slice(0,8)}`,facilityA2,`DA2-${facilityA2.slice(0,8)}`,facilityB,orgB,`DB-${facilityB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active'),($4,$5,$6,'active')`,[appA,authA,`dietary-${appA.slice(0,8)}`,appB,authB,`dietary-${appB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES($1,$2,$3,$4,'Dietary','Actor A','active'),($5,$6,$7,$8,'Dietary','Actor B','active')`,[staffA,orgA,appA,`DA-${staffA.slice(0,8)}`,staffB,orgB,appB,`DB-${staffB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.wards(id,facility_id,code,name,ward_type) VALUES($1,$2,$3,'General synthetic ward','general'),($4,$2,$5,'ICU synthetic ward','icu'),($6,$7,$8,'Other facility ward','general')`,[generalWard,facilityA,`GW-${generalWard.slice(0,8)}`,icuWard,`IW-${icuWard.slice(0,8)}`,otherFacilityWard,facilityA2,`OW-${otherFacilityWard.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.beds(id,ward_id,bed_number,bed_type,operational_status,active) VALUES($1,$2,$3,'general','occupied',true),($4,$5,$6,'icu','occupied',true),($7,$8,$9,'general','occupied',true)`,[generalBed,generalWard,`G-${generalBed.slice(0,6)}`,icuBed,icuWard,`I-${icuBed.slice(0,6)}`,otherFacilityBed,otherFacilityWard,`O-${otherFacilityBed.slice(0,6)}`]);

    const admissions = {};
    const patientNames = ['main','stale','hold','child','icu-ward','icu-stay'];
    for (const name of patientNames) {
      const patientId=id(),encounterId=id(),admissionId=id(),bedId=name==='icu-ward'?icuBed:generalBed;
      const dob=name==='child'?'2024-10-05':'1990-01-01';
      await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,date_of_birth) VALUES($1,$2,$3,'Synthetic',$4,$5::date)`,[patientId,orgA,`DIET-${patientId.slice(0,8)}`,name,dob]);
      await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status) VALUES($1,$2,$3,$4,'inpatient','in_progress')`,[encounterId,facilityA,patientId,`DIET-${encounterId.slice(0,8)}`]);
      await client.query(`INSERT INTO hms.admissions(id,encounter_id,patient_id,admission_number,admitted_by_staff_id,admitted_at,status,metadata) VALUES($1,$2,$3,$4,$5,now(),'admitted','{}'::jsonb)`,[admissionId,encounterId,patientId,`DIET-${admissionId.slice(0,8)}`,staffA]);
      await client.query(`INSERT INTO hms.bed_assignments(admission_id,patient_id,bed_id,assigned_by_staff_id,status) VALUES($1,$2,$3,$4,'active')`,[admissionId,patientId,bedId,staffA]);
      admissions[name]={patientId,encounterId,admissionId};
    }
    const icuUnit=id(),icuStay=id();
    await client.query(`INSERT INTO hms.icu_units(id,facility_id,code,name,capacity,is_active) VALUES($1,$2,$3,'Synthetic ICU unit',4,true)`,[icuUnit,facilityA,`ICU-${icuUnit.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.icu_stays(id,facility_id,patient_id,encounter_id,admission_id,icu_unit_id,stay_number,admission_datetime,status,version,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,now(),'planned',1,$8)`,[icuStay,facilityA,admissions['icu-stay'].patientId,admissions['icu-stay'].encounterId,admissions['icu-stay'].admissionId,icuUnit,`ICU-${icuStay.slice(0,8)}`,appA]);
    await client.query(`UPDATE hms.icu_stays SET status='awaiting_admission',version=version+1 WHERE id=$1`,[icuStay]);
    await client.query(`UPDATE hms.icu_stays SET status='admitted',version=version+1 WHERE id=$1`,[icuStay]);
    await client.query(`UPDATE hms.icu_stays SET status='active',version=version+1 WHERE id=$1`,[icuStay]);

    const oldDatabaseUrl=process.env.DATABASE_URL,oldCaFile=process.env.DATABASE_CA_FILE;
    process.env.DATABASE_URL=targetUrl;
    process.env.DATABASE_CA_FILE=path.resolve('.local-certs/prod-ca-2021.crt');
    let pool;
    try {
      const database=await import('../src/lib/database.ts');
      pool=database.pool;
      const dietary=await import('../src/modules/dietary/dietary.service.ts');
      let keyNumber=0;
      const key=(label)=>`dietary-db-${label}-${++keyNumber}-${randomUUID().slice(0,8)}`;
      const meta=(label)=>({idempotencyKey:key(label)});
      const savedConfig=await dietary.saveDietaryConfiguration(orgA,authA,{facilityId:facilityA,expectedVersion:null,adultMinimumYears:18,textureVocabulary:['site-texture-test'],deliveryAcknowledgmentDefault:true},meta('configuration'));
      assert.equal(savedConfig.version,1);
      const catalog=await dietary.createDietaryCatalogItem(orgA,authA,{facilityId:facilityA,code:'SYNTHETIC-TEST-DIET',label:'Synthetic test diet'},meta('catalog-a'));
      const otherCatalog=await dietary.createDietaryCatalogItem(orgA,authA,{facilityId:facilityA2,code:'SYNTHETIC-OTHER-DIET',label:'Other facility synthetic diet'},meta('catalog-a2'));
      const windowResult=await dietary.createDietaryMealWindow(orgA,authA,{facilityId:facilityA,code:'synthetic-test-window',label:'Synthetic test window',startsAtLocal:'08:00',endsAtLocal:'09:00',acknowledgmentRequired:true},meta('meal-window'));
      await dietary.addDietaryEligibleWard(orgA,authA,{facilityId:facilityA,wardId:generalWard},meta('eligible-general'));
      await assert.rejects(dietary.addDietaryEligibleWard(orgA,authA,{facilityId:facilityA,wardId:icuWard},meta('eligible-icu')),(error)=>error.statusCode===400);

      const candidates=await dietary.listDietaryAdmissionCandidates(orgA,facilityA,{limit:50});
      assert.deepEqual(new Set(candidates.items.map((row)=>row.admission_id)),new Set([admissions.main.admissionId,admissions.stale.admissionId,admissions.hold.admissionId]));
      for(const name of ['child','icu-ward','icu-stay']){
        const item=admissions[name];
        await assert.rejects(dietary.createDietaryOrder(orgA,authA,{facilityId:facilityA,patientId:item.patientId,encounterId:item.encounterId,admissionId:item.admissionId,dietCatalogId:catalog.catalogId,effectiveFrom:new Date(Date.now()-60000).toISOString()},meta(`ineligible-${name}`)),(error)=>error.statusCode===409);
      }

      const makeOrder=async(name,label)=>{
        const item=admissions[name];
        const input={facilityId:facilityA,patientId:item.patientId,encounterId:item.encounterId,admissionId:item.admissionId,dietCatalogId:catalog.catalogId,effectiveFrom:new Date(Date.now()-60000).toISOString(),effectiveTo:null,textureCode:'site-texture-test',restrictionsAndInstructions:'Synthetic service instruction'};
        const createKey=key(`${label}-order-create`),actionMeta={idempotencyKey:createKey};
        const created=await dietary.createDietaryOrder(orgA,authA,input,actionMeta);
        assert.deepEqual(await dietary.createDietaryOrder(orgA,authA,input,actionMeta),created,'same idempotency key replays the stored order result');
        await assert.rejects(dietary.createDietaryOrder(orgA,authA,{...input,clinicalInstructions:'different payload'},actionMeta),(error)=>error.statusCode===409);
        const actors=await client.query(`SELECT authorized_orderer_user_id,authorized_orderer_staff_id,source_actor_user_id,source_actor_staff_id FROM hms.dietary_order_versions WHERE id=$1`,[created.orderVersionId]);
        assert.deepEqual(actors.rows[0],{authorized_orderer_user_id:appA,authorized_orderer_staff_id:staffA,source_actor_user_id:appA,source_actor_staff_id:staffA});
        return created;
      };

      const mismatched=admissions.main;
      await assert.rejects(dietary.createDietaryOrder(orgA,authA,{facilityId:facilityA,patientId:admissions.child.patientId,encounterId:mismatched.encounterId,admissionId:mismatched.admissionId,dietCatalogId:catalog.catalogId,effectiveFrom:new Date(Date.now()-60000).toISOString()},meta('cross-patient')),(error)=>error.statusCode===400);
      await assert.rejects(dietary.createDietaryOrder(orgA,authA,{facilityId:facilityA,patientId:mismatched.patientId,encounterId:mismatched.encounterId,admissionId:mismatched.admissionId,dietCatalogId:otherCatalog.catalogId,effectiveFrom:new Date(Date.now()-60000).toISOString()},meta('cross-facility-catalog')),(error)=>error.statusCode===400);
      await assert.rejects(dietary.createDietaryOrder(orgB,authB,{facilityId:facilityB,patientId:mismatched.patientId,encounterId:mismatched.encounterId,admissionId:mismatched.admissionId,dietCatalogId:catalog.catalogId,effectiveFrom:new Date(Date.now()-60000).toISOString()},{idempotencyKey:key('cross-tenant')}),(error)=>error.statusCode===404);

      const orderMain=await makeOrder('main','main');
      const today=new Date().toISOString().slice(0,10);
      const windowId=windowResult.mealWindowId;
      const main=admissions.main;
      await client.query(`INSERT INTO hms.allergies(patient_id,encounter_id,substance_name,allergy_type,clinical_status,verification_status,reaction_summary) VALUES($1,$2,'Synthetic allergen A','food','active','unconfirmed','Synthetic reaction')`,[main.patientId,main.encounterId]);
      const reviewInput={facilityId:facilityA,admissionId:main.admissionId,orderVersion:1,mealWindowId:windowId,serviceDate:today,result:'clarified',reason:'Synthetic human chart review evidence'};
      await dietary.clarifyDietaryService(orgA,authA,reviewInput,meta('main-review-1'));
      const mealInput={facilityId:facilityA,admissionId:main.admissionId,orderVersion:1,mealWindowId:windowId,serviceDate:today};
      const preparedKey=key('main-prepare'),preparedMeta={idempotencyKey:preparedKey};
      const prepared=await dietary.prepareDietaryMeal(orgA,authA,mealInput,preparedMeta);
      assert.equal(prepared.state,'prepared');
      assert.deepEqual(await dietary.prepareDietaryMeal(orgA,authA,mealInput,preparedMeta),prepared,'replayed preparation does not create a second meal event');
      const initialService=await client.query(`SELECT service_state,version,order_version_id,created_by_user_id,created_by_staff_id FROM hms.dietary_meal_services WHERE id=$1`,[prepared.serviceId]);
      assert.deepEqual(initialService.rows[0],{service_state:'prepared',version:2,order_version_id:orderMain.orderVersionId,created_by_user_id:appA,created_by_staff_id:staffA});
      await assert.rejects(client.query(`UPDATE hms.dietary_meal_services SET service_state='delivered',version=version+1 WHERE id=$1`,[prepared.serviceId]),/Invalid Dietary meal-service state transition/);
      await assert.rejects(client.query(`UPDATE hms.dietary_order_versions SET clinical_instructions='overwrite' WHERE id=$1`,[orderMain.orderVersionId]),/append-only/);

      await client.query(`INSERT INTO hms.allergies(patient_id,encounter_id,substance_name,allergy_type,clinical_status,verification_status) VALUES($1,$2,'Synthetic allergen B','food','active','unconfirmed')`,[main.patientId,main.encounterId]);
      await assert.rejects(dietary.transitionDietaryMealService(orgA,authA,prepared.serviceId,'dispatch',{expectedVersion:2,orderVersion:1},meta('stale-allergy-review')),(error)=>error.statusCode===409);
      const currentReview=await dietary.clarifyDietaryService(orgA,authA,reviewInput,meta('main-review-2'));
      assert.equal(currentReview.result,'clarified');

      const dispatchBody={expectedVersion:2,orderVersion:1};
      const dispatchCalls=[key('dispatch-race-a'),key('dispatch-race-b')];
      const dispatchResults=await Promise.allSettled(dispatchCalls.map((idempotencyKey)=>dietary.transitionDietaryMealService(orgA,authA,prepared.serviceId,'dispatch',dispatchBody,{idempotencyKey})));
      assert.equal(dispatchResults.filter((result)=>result.status==='fulfilled').length,1,'exactly one stale-version competitor advances service state');
      assert.equal(dispatchResults.filter((result)=>result.status==='rejected').length,1);
      assert.equal(dispatchResults.find((result)=>result.status==='rejected').reason.statusCode,409,'the concurrent stale-version action receives a conflict');
      const winnerIndex=dispatchResults.findIndex((result)=>result.status==='fulfilled');
      const dispatched=dispatchResults[winnerIndex].value;
      assert.equal(dispatched.state,'dispatched');
      assert.equal(dispatched.version,3);
      assert.deepEqual(await dietary.transitionDietaryMealService(orgA,authA,prepared.serviceId,'dispatch',dispatchBody,{idempotencyKey:dispatchCalls[winnerIndex]}),dispatched,'completed action replay returns the stored result after state has advanced');
      await assert.rejects(dietary.transitionDietaryMealService(orgA,authA,prepared.serviceId,'dispatch',{...dispatchBody,destination:'different payload'},{idempotencyKey:dispatchCalls[winnerIndex]}),(error)=>error.statusCode===409);
      const delivered=await dietary.transitionDietaryMealService(orgA,authA,prepared.serviceId,'deliver',{expectedVersion:3,orderVersion:1,destination:'Synthetic ward handoff'},meta('main-deliver'));
      assert.equal(delivered.state,'delivered');
      const ack=await dietary.transitionDietaryMealService(orgA,authA,prepared.serviceId,'acknowledge',{expectedVersion:4,orderVersion:1,receiverName:'Synthetic receiving staff',acknowledgmentNote:'Synthetic handoff note'},meta('main-ack'));
      assert.equal(ack.acknowledged,true);
      assert.equal(ack.version,5);
      await assert.rejects(dietary.transitionDietaryMealService(orgA,authA,prepared.serviceId,'deliver',{expectedVersion:3,orderVersion:1,destination:'stale'},meta('stale-service-version')),(error)=>error.statusCode===409);
      const corrected=await dietary.transitionDietaryMealService(orgA,authA,prepared.serviceId,'correct',{expectedVersion:5,orderVersion:1,reason:'Synthetic record correction'},meta('main-correct'));
      assert.equal(corrected.state,'corrected');
      const eventMutation=await client.query(`UPDATE hms.dietary_meal_service_events SET reason='overwrite' WHERE service_id=$1`,[prepared.serviceId]).catch((error)=>error);
      assert.ok(eventMutation instanceof Error,'service history events reject update');
      assert.match(eventMutation.message,/append-only/);

      const staleOrder=await makeOrder('stale','stale');
      const stalePatient=admissions.stale;
      const staleDate=new Date(Date.now()+24*60*60*1000).toISOString().slice(0,10);
      const staleReview={facilityId:facilityA,admissionId:stalePatient.admissionId,orderVersion:1,mealWindowId:windowId,serviceDate:staleDate,result:'clarified',reason:'Synthetic review for stale-order case'};
      await dietary.clarifyDietaryService(orgA,authA,staleReview,meta('stale-order-review'));
      const staleMeal=await dietary.prepareDietaryMeal(orgA,authA,{facilityId:facilityA,admissionId:stalePatient.admissionId,orderVersion:1,mealWindowId:windowId,serviceDate:staleDate},meta('stale-order-prepare'));
      const orderChange=await dietary.changeDietaryOrderVersion(orgA,authA,staleOrder.seriesId,{expectedVersion:1,reason:'Synthetic order change',dietCatalogId:catalog.catalogId,effectiveFrom:new Date(Date.now()-1000).toISOString(),effectiveTo:null,textureCode:'site-texture-test',restrictionsAndInstructions:'Synthetic updated instruction'},meta('stale-order-change'));
      assert.equal(orderChange.version,2);
      await assert.rejects(dietary.transitionDietaryMealService(orgA,authA,staleMeal.serviceId,'dispatch',{expectedVersion:2,orderVersion:1},meta('stale-order-dispatch')),(error)=>error.statusCode===409);
      const invalidated=await dietary.transitionDietaryMealService(orgA,authA,staleMeal.serviceId,'correct',{expectedVersion:2,orderVersion:1,reason:'Synthetic stale service correction'},meta('stale-order-correct'));
      assert.equal(invalidated.state,'corrected','a meal tied to a superseded order cannot be fulfilled and can be invalidated with a reason');
      await assert.rejects(dietary.changeDietaryOrderVersion(orgA,authA,staleOrder.seriesId,{expectedVersion:1,reason:'stale write',dietCatalogId:catalog.catalogId,effectiveFrom:new Date(Date.now()-1000).toISOString(),effectiveTo:null,textureCode:'site-texture-test'},meta('stale-order-write')),(error)=>error.statusCode===409);

      const holdPatient=admissions.hold;
      await makeOrder('hold','hold');
      const holdDate=new Date(Date.now()+2*24*60*60*1000).toISOString().slice(0,10);
      const holdReview={facilityId:facilityA,admissionId:holdPatient.admissionId,orderVersion:1,mealWindowId:windowId,serviceDate:holdDate,result:'clarified',reason:'Synthetic review before a hold'};
      await dietary.clarifyDietaryService(orgA,authA,holdReview,meta('hold-review-start'));
      const holdMeal=await dietary.prepareDietaryMeal(orgA,authA,{facilityId:facilityA,admissionId:holdPatient.admissionId,orderVersion:1,mealWindowId:windowId,serviceDate:holdDate},meta('hold-prepare'));
      const serviceHeld=await dietary.transitionDietaryMealService(orgA,authA,holdMeal.serviceId,'hold',{expectedVersion:2,orderVersion:1,reason:'Synthetic operational hold'},meta('service-hold'));
      assert.equal(serviceHeld.state,'held');
      const holdInput={facilityId:facilityA,patientId:holdPatient.patientId,encounterId:holdPatient.encounterId,admissionId:holdPatient.admissionId,scope:'all_meals',reason:'Synthetic explicit clinical hold'};
      const clinicalHold=await dietary.createDietaryClinicalHold(orgA,authA,holdInput,meta('clinical-hold'));
      await dietary.clarifyDietaryService(orgA,authA,{...holdReview,result:'hold',reason:'Synthetic review requests continued hold'},meta('review-hold'));
      await dietary.clarifyDietaryService(orgA,authA,holdReview,meta('review-clarified'));
      const stillHeld=await client.query(`SELECT service_state,version FROM hms.dietary_meal_services WHERE id=$1`,[holdMeal.serviceId]);
      assert.deepEqual(stillHeld.rows[0],{service_state:'held',version:3},'clarification does not automatically release a held meal');
      await assert.rejects(dietary.transitionDietaryMealService(orgA,authA,holdMeal.serviceId,'resume',{expectedVersion:3,orderVersion:1,reason:'Synthetic explicit resume attempt'},meta('resume-under-hold')),(error)=>error.statusCode===409);
      const released=await dietary.releaseDietaryClinicalHold(orgA,authA,clinicalHold.holdId,{expectedVersion:1,reason:'Synthetic explicit clinical release'},meta('clinical-release'));
      assert.equal(released.version,2);
      const stillHeldAfterClinicalRelease=await client.query(`SELECT service_state,version FROM hms.dietary_meal_services WHERE id=$1`,[holdMeal.serviceId]);
      assert.deepEqual(stillHeldAfterClinicalRelease.rows[0],{service_state:'held',version:3},'releasing the clinical hold does not automatically resume service');
      const resumed=await dietary.transitionDietaryMealService(orgA,authA,holdMeal.serviceId,'resume',{expectedVersion:3,orderVersion:1,reason:'Synthetic explicit resume after review and hold release'},meta('resume-after-release'));
      assert.equal(resumed.state,'prepared');
      assert.equal(resumed.version,4);

      const scopeCheck=await client.query(`SELECT count(*)::int AS count FROM hms.dietary_action_requests WHERE organization_id=$1 AND actor_user_id=$2 AND facility_id=$3`,[orgA,appA,facilityA]);
      assert.ok(scopeCheck.rows[0].count>=15,'service idempotency records retain authenticated actor, organization and facility');
      const audit=await client.query(`SELECT action,user_id FROM hms.audit_logs WHERE organization_id=$1 AND entity_type LIKE 'dietary_%' ORDER BY id`,[orgA]);
      assert.ok(audit.rowCount>=10);
      assert.ok(audit.rows.every((row)=>row.user_id===appA),'audit actions resolve to the authenticated HMS account');
      const candidateFinal=await dietary.listDietaryAdmissionCandidates(orgA,facilityA,{limit:50});
      assert.ok(candidateFinal.items.some((row)=>row.admission_id===holdPatient.admissionId));
      const queue=await dietary.listDietaryQueue(orgA,{facilityId:facilityA,mealWindowId:windowId,serviceDate:today,limit:50});
      assert.ok(queue.items.some((row)=>row.admission_id===main.admissionId));

      return {auditCount:audit.rowCount,actionCount:scopeCheck.rows[0].count,candidateCount:candidateFinal.total,serviceEvents:(await client.query(`SELECT count(*)::int AS count FROM hms.dietary_meal_service_events`)).rows[0].count};
    } finally {
      if(pool)await pool.end();
      if(oldDatabaseUrl===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=oldDatabaseUrl;
      if(oldCaFile===undefined)delete process.env.DATABASE_CA_FILE;else process.env.DATABASE_CA_FILE=oldCaFile;
    }
  }});

  assert.equal(replay.cleaned,true);
  assert.match(replay.database,/^hms_migration_runner_test_/);
  assert.ok(replay.result.auditCount>=10);
  assert.equal(replay.result.candidateCount,3);
  assert.ok(replay.result.serviceEvents>=10);
});
