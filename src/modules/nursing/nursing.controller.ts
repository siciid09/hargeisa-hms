import { NextRequest } from 'next/server';
import { requirePermission, requireAnyPermission, checkPermission } from '@/lib/authorization';
import { ValidationError } from '@/lib/errors';
import { errorResponse, successResponse } from '@/lib/response';
import { PERMISSIONS, type PermissionCode } from '@/lib/permission-codes';
import {
  actOnNursingTask, createNursingAssessment, createNursingTask, correctNursingAssessment,
  finalizeNursingAssessment, listNursingCensus, listNursingPatientSummary, listNursingStaffChoices, listNursingWorkspaceQueues,
} from './nursing-workflow.service';
import {
  createNursingCarePlan, createNursingCarePlanGoal, createNursingCarePlanIntervention,
  actOnNursingCarePlan, correctNursingCarePlanGoal, createNursingObservation, correctNursingObservation,
  recordNursingMedicationAdministration, correctNursingMedicationAdministration,
} from './nursing-records.service';
import {
  recordNursingFluidEntry, listNursingFluidEntries, correctNursingFluidEntry,
  recordNursingWound, listNursingWounds, correctNursingWound,
} from './nursing-ledger.service';
import {
  createNursingHandover, acknowledgeNursingHandover, createNursingNote, amendNursingNote,
  updateNursingDraftNote, finalizeNursingNote,
} from './nursing-documentation.service';

type Operation = (auth: Awaited<ReturnType<typeof requirePermission>>) => Promise<unknown>;

async function run(req: NextRequest, permission: PermissionCode, operation: Operation, status = 200) {
  try {
    const auth = await requirePermission(req, permission);
    const data = await operation(auth);
    const response = successResponse(data, status);
    response.headers.set('Cache-Control', 'no-store, max-age=0');
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

async function body(req: NextRequest) {
  try {
    return await req.json() as unknown;
  } catch {
    throw new ValidationError('Request body must be valid JSON.');
  }
}

function meta(req: NextRequest) {
  return { requestId: req.headers.get('x-request-id') ?? undefined };
}

export function getNursingCensus(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_WORKSPACE.READ, async (auth) => {
    const codes = ['observations.read','care_plans.read','nursing_tasks.read'] as const;
    const grants = await Promise.all(codes.map(async (code) => (await checkPermission(req, code)).allowed ? code : null));
    const allowed = new Set(grants.filter((code): code is typeof codes[number] => code !== null));
    return listNursingCensus(auth.organizationId, {
      search: req.nextUrl.searchParams.get('search'),
      wardId: req.nextUrl.searchParams.get('wardId'),
      limit: req.nextUrl.searchParams.get('limit'),
      offset: req.nextUrl.searchParams.get('offset'),
    }, allowed);
  });
}

export function getNursingQueues(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_WORKSPACE.READ, async (auth) => {
    const codes = ['nursing_tasks.read','clinical_handovers.read'] as const;
    const grants = await Promise.all(codes.map(async (code) => (await checkPermission(req, code)).allowed ? code : null));
    const allowed = new Set(grants.filter((code): code is typeof codes[number] => code !== null));
    return listNursingWorkspaceQueues(auth.organizationId, auth.userId, allowed, req.nextUrl.searchParams.get('limit'));
  });
}

export async function getNursingStaff(req: NextRequest) {
  try {
    const auth = await requireAnyPermission(req, [PERMISSIONS.NURSING_TASKS.ASSIGN, PERMISSIONS.CLINICAL_HANDOVERS.CREATE]);
    const response = successResponse(await listNursingStaffChoices(auth.organizationId));
    response.headers.set('Cache-Control','no-store, max-age=0');
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

export function getNursingPatientHistory(req: NextRequest, patientId: string) {
  return run(req, PERMISSIONS.NURSING_WORKSPACE.READ, async (auth) => {
    const readCodes = [
      'nursing_assessments.read','observations.read','care_plans.read','nursing_tasks.read',
      'medication_administrations.read','nursing_notes.read','clinical_handovers.read',
      'intake_output.read','wounds.read','allergies.read','medication_requests.read',
    ] as const;
    const grants = await Promise.all(readCodes.map(async (code) => {
      const result = await checkPermission(req, code);
      return result.allowed ? code : null;
    }));
    return listNursingPatientSummary(auth.organizationId, patientId, new Set(grants.filter((code): code is typeof readCodes[number] => code !== null)), req.nextUrl.searchParams.get('limit'));
  });
}

export function postNursingAssessment(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_ASSESSMENTS.CREATE, async (auth) =>
    createNursingAssessment(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function postNursingAssessmentFinalize(req: NextRequest, assessmentId: string) {
  return run(req, PERMISSIONS.NURSING_ASSESSMENTS.UPDATE, (auth) =>
    finalizeNursingAssessment(auth.organizationId,auth.userId,assessmentId,meta(req)));
}

export function postNursingAssessmentCorrection(req: NextRequest, assessmentId: string) {
  return run(req, PERMISSIONS.NURSING_ASSESSMENT_CORRECTION.CORRECT, async (auth) =>
    correctNursingAssessment(auth.organizationId,auth.userId,assessmentId,await body(req),meta(req)));
}

export function postNursingTask(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_TASKS.CREATE, async (auth) => {
    const input = await body(req) as { assignedToStaffId?: unknown };
    if (typeof input?.assignedToStaffId === 'string') await requirePermission(req, PERMISSIONS.NURSING_TASKS.ASSIGN);
    return createNursingTask(auth.organizationId,auth.userId,input,meta(req));
  }, 201);
}

export async function postNursingTaskAction(req: NextRequest, taskId: string) {
  try {
    const auth = await requirePermission(req, PERMISSIONS.NURSING_TASKS.UPDATE);
    const requestBody = await body(req) as { action?: unknown };
    if (requestBody && typeof requestBody === 'object' && requestBody.action === 'assign') {
      await requirePermission(req, PERMISSIONS.NURSING_TASKS.ASSIGN);
    }
    const data = await actOnNursingTask(auth.organizationId,auth.userId,taskId,requestBody,meta(req));
    const response = successResponse(data);
    response.headers.set('Cache-Control','no-store, max-age=0');
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

export function postNursingObservation(req: NextRequest) {
  return run(req, PERMISSIONS.OBSERVATIONS.CREATE, async (auth) =>
    createNursingObservation(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function postNursingObservationCorrection(req: NextRequest, observationId: string) {
  return run(req, PERMISSIONS.OBSERVATION_CORRECTION.CORRECT, async (auth) =>
    correctNursingObservation(auth.organizationId,auth.userId,observationId,await body(req),meta(req)));
}

export function postNursingCarePlan(req: NextRequest) {
  return run(req, PERMISSIONS.CARE_PLANS.CREATE, async (auth) =>
    createNursingCarePlan(auth.organizationId,auth.userId,await body(req),meta(req),true), 201);
}

export function postNursingCarePlanAction(req: NextRequest, carePlanId: string) {
  return run(req, PERMISSIONS.CARE_PLANS.UPDATE, async (auth) => {
    const input = await body(req) as { action?: unknown };
    if (input && typeof input === 'object' && input.action === 'revise') {
      await requirePermission(req,PERMISSIONS.CARE_PLAN_CORRECTION.CORRECT);
    }
    return actOnNursingCarePlan(auth.organizationId,auth.userId,carePlanId,input,meta(req));
  });
}

export function postNursingCarePlanGoalCorrection(req: NextRequest, goalId: string) {
  return run(req, PERMISSIONS.CARE_PLAN_CORRECTION.CORRECT, async (auth) =>
    correctNursingCarePlanGoal(auth.organizationId,auth.userId,goalId,await body(req),meta(req)));
}

export function postNursingCarePlanGoal(req: NextRequest) {
  return run(req, PERMISSIONS.CARE_PLAN_GOALS.CREATE, async (auth) =>
    createNursingCarePlanGoal(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function postNursingCarePlanIntervention(req: NextRequest) {
  return run(req, PERMISSIONS.CARE_PLANS.UPDATE, async (auth) =>
    createNursingCarePlanIntervention(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function postNursingMedicationAdministration(req: NextRequest) {
  return run(req, PERMISSIONS.MEDICATION_ADMINISTRATIONS.CREATE, async (auth) =>
    recordNursingMedicationAdministration(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function postNursingMedicationCorrection(req: NextRequest, administrationId: string) {
  return run(req, PERMISSIONS.MEDICATION_ADMINISTRATION_CORRECTION.CORRECT, async (auth) =>
    correctNursingMedicationAdministration(auth.organizationId,auth.userId,administrationId,await body(req),meta(req)));
}

export function getNursingFluidEntries(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_INTAKE_OUTPUT.READ, (auth) => {
    const patientId=req.nextUrl.searchParams.get('patientId');
    if(!patientId)throw new ValidationError('patientId is required.');
    return listNursingFluidEntries(auth.organizationId,patientId,{
      admissionId:req.nextUrl.searchParams.get('admissionId'),from:req.nextUrl.searchParams.get('from'),
      to:req.nextUrl.searchParams.get('to'),limit:req.nextUrl.searchParams.get('limit'),offset:req.nextUrl.searchParams.get('offset'),
    });
  });
}

export function postNursingFluidEntry(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_INTAKE_OUTPUT.CREATE, async (auth) =>
    recordNursingFluidEntry(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function postNursingFluidCorrection(req: NextRequest, entryId: string) {
  return run(req, PERMISSIONS.NURSING_INTAKE_OUTPUT.CORRECT, async (auth) =>
    correctNursingFluidEntry(auth.organizationId,auth.userId,entryId,await body(req),meta(req)));
}

export function getNursingWounds(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_WOUNDS.READ, (auth) => {
    const patientId=req.nextUrl.searchParams.get('patientId');
    if(!patientId)throw new ValidationError('patientId is required.');
    return listNursingWounds(auth.organizationId,patientId,req.nextUrl.searchParams.get('limit'));
  });
}

export function postNursingWound(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_WOUNDS.CREATE, async (auth) =>
    recordNursingWound(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function postNursingWoundCorrection(req: NextRequest, woundId: string) {
  return run(req, PERMISSIONS.NURSING_WOUNDS.CORRECT, async (auth) =>
    correctNursingWound(auth.organizationId,auth.userId,woundId,await body(req),meta(req)));
}

export function postNursingHandover(req: NextRequest) {
  return run(req, PERMISSIONS.CLINICAL_HANDOVERS.CREATE, async (auth) =>
    createNursingHandover(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function postNursingHandoverAcknowledgement(req: NextRequest, handoverId: string) {
  return run(req, PERMISSIONS.NURSING_HANDOVERS.ACKNOWLEDGE, (auth) =>
    acknowledgeNursingHandover(auth.organizationId,auth.userId,handoverId,meta(req)));
}

export function postNursingNote(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_NOTES.CREATE, async (auth) =>
    createNursingNote(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}

export function patchNursingDraftNote(req: NextRequest, noteId: string) {
  return run(req, PERMISSIONS.NURSING_NOTES.UPDATE, async (auth) =>
    updateNursingDraftNote(auth.organizationId,auth.userId,noteId,await body(req),meta(req)));
}

export function postNursingNoteFinalize(req: NextRequest, noteId: string) {
  return run(req, PERMISSIONS.NURSING_NOTES.FINALIZE, (auth) =>
    finalizeNursingNote(auth.organizationId,auth.userId,noteId,meta(req)));
}

export function postNursingNoteAmendment(req: NextRequest) {
  return run(req, PERMISSIONS.NURSING_NOTES.CORRECT, async (auth) =>
    amendNursingNote(auth.organizationId,auth.userId,await body(req),meta(req)), 201);
}
