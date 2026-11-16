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
