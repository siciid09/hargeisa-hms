import type { Instrumentation } from 'next';

const REQUEST_ERROR_RECORDER_SYMBOL = Symbol.for('hms.patient-visit.request-error-recorder');
const REQUEST_ERROR_LIFECYCLE_SYMBOL = Symbol.for('hms.patient-visit.request-error-lifecycle');

if (process.env.HMS_PATIENT_VISIT_CAPTURE_REQUEST_ERRORS === '1') {
  try {
    const lifecycle = Reflect.get(globalThis, REQUEST_ERROR_LIFECYCLE_SYMBOL);
    if (typeof lifecycle?.markInstrumentationModuleLoaded === 'function') {
      lifecycle.markInstrumentationModuleLoaded();
    }
  } catch { /* Opt-in diagnostic capture must not affect Next.js module loading. */ }
}

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  if (process.env.HMS_PATIENT_VISIT_CAPTURE_REQUEST_ERRORS !== '1') return;
  let lifecycle;
  try {
    lifecycle = Reflect.get(globalThis, REQUEST_ERROR_LIFECYCLE_SYMBOL);
    if (typeof lifecycle?.markCallbackInvoked === 'function') lifecycle.markCallbackInvoked();
  } catch { /* Diagnostic capture must not change Next.js request handling. */ }

  let outcome = 'recording-failed';
  try {
    const recorder = Reflect.get(globalThis, REQUEST_ERROR_RECORDER_SYMBOL);
    if (typeof recorder === 'function') outcome = recorder(error, request, context);
  } catch { /* Diagnostic capture must not change Next.js request handling. */ }
  try {
    if (typeof lifecycle?.recordOutcome === 'function') lifecycle.recordOutcome(outcome);
  } catch { /* Diagnostic capture must not change Next.js request handling. */ }
};

/** Background checks (hand test note 94): every minute, alert when an emergency blood request has waited
 *  15 minutes. Node.js server only; HMS_BACKGROUND_JOBS=0 switches it off (for example on a test server). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.HMS_BACKGROUND_JOBS === '0') return;
  const { escalateWaitingEmergencyRequests } = await import('./modules/blood-workflow/blood-escalation');
  const { sweepAppRequests } = await import('./modules/appointments/app-requests');
  const run = () => {
    escalateWaitingEmergencyRequests().catch((error) => console.error('[blood-escalation]', error instanceof Error ? error.message : error));
    // FIX-LIST 1: reminders, escalation and the 2-hour automatic cancel for patient-app appointment requests.
    sweepAppRequests().catch((error) => console.error('[app-requests]', error instanceof Error ? error.message : error));
  };
  setInterval(run, 60_000).unref?.();
}
