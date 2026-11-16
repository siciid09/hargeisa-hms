/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function hasExited(child) {
  return child.exitCode !== null && child.exitCode !== undefined
    || child.signalCode !== null && child.signalCode !== undefined;
}

function waitForExit(child, timeoutMs) {
  if (hasExited(child)) return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (exited) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener('exit', onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(hasExited(child)), timeoutMs);
    child.once('exit', onExit);
    if (hasExited(child)) finish(true);
  });
}

async function cleanupEmergencyBrowserProfile({
  browser,
  socket,
  closeBrowser,
  profile,
  gracefulTimeoutMs = 1500,
  terminationTimeoutMs = 1500,
  maxRemovalRetries = 3,
  retryDelayMs = 200,
  terminate = (child) => child.kill(),
  removeProfile = fs.rmSync,
  onExitConfirmation = () => {},
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  tempDirectory = os.tmpdir(),
} = {}) {
  const reportExitConfirmation = (confirmed) => {
    try { onExitConfirmation(confirmed); } catch { /* Optional diagnostics must not affect cleanup. */ }
  };
  let closeError;
  if (socket?.readyState === 1 && closeBrowser) {
    try { await closeBrowser(); } catch (error) { closeError = error; }
  }
  try { socket?.close(); } catch { /* Socket may already be closing. */ }

  if (!browser) {
    reportExitConfirmation(null);
  } else if (hasExited(browser)) {
    reportExitConfirmation(true);
  } else {
    if (await waitForExit(browser, gracefulTimeoutMs)) {
      reportExitConfirmation(true);
    } else {
      try { terminate(browser); } catch (error) {
        reportExitConfirmation(false);
        return {
          completed: false,
          removed: false,
          path: profile,
          removalAttempts: 0,
          error: { code: error.code || 'unknown', message: error.message },
          detail: `Browser termination failed; profile preserved at ${profile}: ${error.message}`,
        };
      }
      if (await waitForExit(browser, terminationTimeoutMs)) {
        reportExitConfirmation(true);
      } else {
        reportExitConfirmation(false);
        return {
          completed: false,
          removed: false,
          path: profile,
          removalAttempts: 0,
          detail: `Browser process exit was not confirmed; profile preserved at ${profile}.`,
        };
      }
    }
  }

  const resolvedProfile = path.resolve(profile);
  const resolvedTemp = path.resolve(tempDirectory);
  if (!resolvedProfile.startsWith(`${resolvedTemp}${path.sep}`)) {
    return {
      completed: false,
      removed: false,
      detail: `Browser profile cleanup target escaped the temporary directory: ${resolvedProfile}`,
      path: resolvedProfile,
      removalAttempts: 0,
    };
  }

  let removalError;
  let removalAttempts = 0;
  for (let attempt = 0; attempt <= maxRemovalRetries; attempt += 1) {
    removalAttempts += 1;
    try {
      removeProfile(resolvedProfile, { recursive: true, force: true });
      removalError = undefined;
      break;
    } catch (error) {
      removalError = error;
      if (!['EPERM', 'EBUSY'].includes(error.code) || attempt === maxRemovalRetries) break;
      await sleep(retryDelayMs);
    }
  }
  if (removalError) {
    return {
      completed: false,
      removed: false,
      path: resolvedProfile,
      removalAttempts,
      error: { code: removalError.code || 'unknown', message: removalError.message },
      detail: `Browser profile removal failed at ${resolvedProfile} (${removalError.code || 'unknown'}): ${removalError.message}; profile preserved.`,
    };
  }

  return {
    completed: true,
    removed: true,
    path: resolvedProfile,
    removalAttempts,
    detail: closeError
      ? `Browser process exited and profile was removed; graceful close reported: ${closeError.message}`
      : `Browser process exited and profile was removed at ${resolvedProfile}.`,
  };
}

module.exports = { cleanupEmergencyBrowserProfile };
