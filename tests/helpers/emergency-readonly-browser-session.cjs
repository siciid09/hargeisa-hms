'use strict';

async function switchEmergencyReadOnlyBrowserSession({ cdp, evaluate, bootstrapIdentifier, session, expectedToken }) {
  const diagnostics = {
    privilegedBootstrapRemovalConfirmed: false,
    storedSessionMatchesExpectedBeforeReload: false,
    reloadRequested: false,
    failureStage: null,
  };

  if (typeof cdp !== 'function' || typeof evaluate !== 'function' ||
      typeof bootstrapIdentifier !== 'string' || bootstrapIdentifier.length === 0 ||
      !session || typeof expectedToken !== 'string' || session.accessToken !== expectedToken) {
    return { ...diagnostics, failureStage: 'invalid-read-only-session-switch-input' };
  }

  try {
    await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: bootstrapIdentifier });
    diagnostics.privilegedBootstrapRemovalConfirmed = true;
  } catch {
    return { ...diagnostics, failureStage: 'privileged-bootstrap-removal' };
  }

  try {
    const storedSessionMatchesExpected = await evaluate(
      `(() => { const next = ${JSON.stringify(session)}; sessionStorage.setItem('hms-session', JSON.stringify(next)); const saved = JSON.parse(sessionStorage.getItem('hms-session') || 'null'); return saved?.accessToken === ${JSON.stringify(expectedToken)}; })()`,
    );
    diagnostics.storedSessionMatchesExpectedBeforeReload = storedSessionMatchesExpected === true;
  } catch {
    return { ...diagnostics, failureStage: 'read-only-session-storage' };
  }

  if (!diagnostics.storedSessionMatchesExpectedBeforeReload) {
    return { ...diagnostics, failureStage: 'read-only-session-storage-verification' };
  }

  try {
    await cdp('Page.reload');
    diagnostics.reloadRequested = true;
  } catch {
    return { ...diagnostics, failureStage: 'read-only-page-reload' };
  }

  return diagnostics;
}

function inspectEmergencyReadOnlyContextState(state = {}) {
  const checks = {
    privilegedBootstrapRemovalConfirmed: state.privilegedBootstrapRemovalConfirmed === true,
    storedSessionMatchesExpectedBeforeReload: state.storedSessionMatchesExpectedBeforeReload === true,
    reloadRequested: state.reloadRequested === true,
    storedSessionMatchesExpectedAfterReload: state.storedSessionMatchesExpectedAfterReload === true,
    shellIdentityMatchesExpected: state.shellIdentityMatchesExpected === true,
    authContextReady: state.authContextReady === true,
    authContextIdentityMatches: state.authContextIdentityMatches === true,
    authContextPermissionsMatch: state.authContextPermissionsMatch === true,
  };
  const failedChecks = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);

  return { checks, failedChecks };
}

module.exports = {
  inspectEmergencyReadOnlyContextState,
  switchEmergencyReadOnlyBrowserSession,
};
