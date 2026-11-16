[CmdletBinding()]
param(
    [string]$ProjectRoot,
    [switch]$RetainFixture
)

$runId = $null
$project = $null
$node = $null
$nodeModules = $null
$fixturePath = $null
$fixtureMarkerPath = $null
$nodeLaunchInvoked = $false
$fixtureCreated = $false
$fixtureMarkerEstablished = $false
$fixtureRootIdentity = $null
$fixtureRemoved = $false
$finalResult = [ordered]@{
    outcome = 'failed'
    stage = 'fixture-preparation'
    failureCategory = $null
    launcher = $null
    fixtureCleanup = 'not-started'
    fixtureOwnership = $null
}

function Write-HmsDiagnosticResult {
    [Console]::Out.WriteLine((ConvertTo-Json -InputObject $finalResult -Depth 12 -Compress))
}

try {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $finalResult.stage = 'initialization'
    . (Join-Path $PSScriptRoot 'patient-profile-diagnostic-node-launch.ps1')
    $finalResult.stage = 'fixture-preparation'
    if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
        $ProjectRoot = Join-Path $PSScriptRoot '..\..'
    }
    $project = (Resolve-Path -LiteralPath $ProjectRoot -ErrorAction Stop).Path
    $runId = [Guid]::NewGuid().ToString('N')
    $fixturePath = Join-Path ([System.IO.Path]::GetTempPath()) ('hms-patient-profile-diagnostic-' + $runId)
    $fixtureMarkerPath = Join-Path $fixturePath '.hms-diagnostic-owner.json'
    $node = Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1
    $workerHelper = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'emergency-triage-next-process.cjs') -ErrorAction Stop).Path
    $nodeModules = Join-Path $project 'node_modules'
    if (-not (Test-Path -LiteralPath $nodeModules -PathType Container)) {
        throw [System.IO.DirectoryNotFoundException]::new()
    }

    $fixtureOwnership = New-HmsOwnedDiagnosticFixture -RunId $runId
    $fixturePath = $fixtureOwnership.path
    $fixtureMarkerPath = if ($fixturePath) { Join-Path $fixturePath '.hms-diagnostic-owner.json' } else { $null }
    $fixtureCreated = $fixtureOwnership.created
    $fixtureMarkerEstablished = $fixtureOwnership.markerEstablished
    $fixtureRootIdentity = $fixtureOwnership.rootIdentity
    if ($fixtureCreated) {
        $finalResult.fixtureOwnership = [ordered]@{
            runId = $runId
            path = $fixturePath
            rootIdentity = $fixtureRootIdentity
            markerValidated = $fixtureMarkerEstablished
            rootIdentityRevalidated = $false
            nodeModulesJunctionValidated = $false
            nodeModulesJunctionTarget = $null
        }
    }
    if (-not $fixtureCreated) { throw [System.IO.IOException]::new() }
    if (-not $fixtureMarkerEstablished) {
        $finalResult.fixtureCleanup = 'orphaned-owner-marker-unconfirmed'
        $finalResult.failureCategory = 'fixture-owner-marker-unconfirmed'
        throw [System.IO.InvalidDataException]::new()
    }

    $robocopy = Join-Path $env:SystemRoot 'System32\robocopy.exe'
    $copyArguments = @(
        $project, $fixturePath, '/E', '/COPY:DAT', '/R:1', '/W:1', '/XJ',
        '/NFL', '/NDL', '/NJH', '/NJS', '/NC', '/NS', '/NP',
        '/XD', (Join-Path $project '.git'), $nodeModules, (Join-Path $project '.next'),
        (Join-Path $project '.next-emergency-local-verification'), (Join-Path $project 'coverage'),
        '/XF', '.env*', '.hms-diagnostic-owner.json'
    )
    & $robocopy @copyArguments *> $null
    $copyExit = $LASTEXITCODE
    if ($copyExit -ge 8) { throw [System.IO.IOException]::new() }
    $null = New-Item -ItemType Junction -Path (Join-Path $fixturePath 'node_modules') -Target $nodeModules -ErrorAction Stop
    $fixtureValidation = Test-HmsOwnedDiagnosticFixture -FixturePath $fixturePath -RunId $runId `
        -ProjectNodeModules $nodeModules -ExpectedRootIdentity $fixtureRootIdentity -RequireNodeModulesJunction
    if (-not $fixtureValidation.valid -or -not $fixtureValidation.markerValidated -or
        -not $fixtureValidation.nodeModulesJunctionValidated -or -not $fixtureValidation.rootIdentityRevalidated) {
        throw [System.IO.InvalidDataException]::new()
    }
    $finalResult.fixtureOwnership = [ordered]@{
        runId = $fixtureValidation.runId
        path = $fixtureValidation.path
        rootIdentity = $fixtureValidation.rootIdentity
        markerValidated = $fixtureValidation.markerValidated
        rootIdentityRevalidated = $fixtureValidation.rootIdentityRevalidated
        nodeModulesJunctionValidated = $fixtureValidation.nodeModulesJunctionValidated
        nodeModulesJunctionTarget = $fixtureValidation.nodeModulesJunctionTarget
    }

    $workerHelperLiteral = ConvertTo-Json -InputObject $workerHelper -Compress
    $nodeSource = @"
'use strict';
const { classifyEmergencyDiagnosticLifecycle, createEmergencyNextProcess, normalizeEmergencyNextOutputDiagnostics } = require($workerHelperLiteral);
const knownNames = new Set(['Error','TypeError','ReferenceError','SyntaxError','RangeError','URIError','AggregateError','InvariantError','ChunkLoadError','ModuleNotFoundError']);
const knownCodes = new Set(['ENOENT','EACCES','EPERM','EADDRINUSE','ECONNREFUSED','ECONNRESET','ETIMEDOUT','EPIPE','ENOTFOUND','ERR_MODULE_NOT_FOUND','ERR_REQUIRE_ESM','ERR_INVALID_MODULE_SPECIFIER','28P01','42501','42P01','3D000','08001','08006']);
const knownSources = new Set(['module-resolver','next-compiler','worker','filesystem','unknown']);
const knownResources = new Set(['missing-module','missing-generated-file','missing-directory','unknown']);
const knownStartupSummaryStatuses = new Set(['valid','missing-or-malformed','unavailable']);
const knownSignals = new Set(['SIGABRT','SIGALRM','SIGBREAK','SIGBUS','SIGCHLD','SIGCONT','SIGFPE','SIGHUP','SIGILL','SIGINT','SIGIO','SIGIOT','SIGKILL','SIGPIPE','SIGQUIT','SIGSEGV','SIGSTOP','SIGTERM','SIGTRAP','SIGTSTP','SIGTTIN','SIGTTOU','SIGUNUSED','SIGURG','SIGUSR1','SIGUSR2','SIGVTALRM','SIGWINCH','SIGXCPU','SIGXFSZ']);
const safeStartup = (value) => {
  if (!value || typeof value !== 'object') return null;
  return {
    errorName: knownNames.has(value.errorName) ? value.errorName : null,
    errorCode: knownCodes.has(value.errorCode) ? value.errorCode : null,
    sourceCategory: knownSources.has(value.sourceCategory) ? value.sourceCategory : 'unknown',
    resourceCategory: knownResources.has(value.resourceCategory) ? value.resourceCategory : 'unknown',
    phase: 'startup',
    childExitCode: Number.isInteger(value.childExitCode) && value.childExitCode >= 0 && value.childExitCode <= 255 ? value.childExitCode : null,
    childExitSignal: knownSignals.has(value.childExitSignal) ? value.childExitSignal : null,
    readyAcknowledged: value.readyAcknowledged === true,
  };
};
(async () => {
  let worker = null;
  let startupAttempted = false;
  let readyAcknowledged = false;
  let startupRejected = false;
  let rejectedAsReadinessTimeout = false;
  let stopRejected = false;
  let snapshot = null;
  let patientProfileRequest = { attempted: false, statusCode: null, responseCompleted: false, failureCategory: null };
  try {
    worker = createEmergencyNextProcess({ cwd: process.env.HMS_ISOLATED_DIAGNOSTIC_FIXTURE });
    startupAttempted = true;
    let ready = null;
    try { ready = await worker.start(); readyAcknowledged = true; }
    catch (error) {
      startupRejected = true;
      rejectedAsReadinessTimeout = typeof error?.message === 'string'
        && /^Emergency Next child did not become ready within \d+ms\./.test(error.message);
    }
    if (readyAcknowledged && ready && typeof ready.base === 'string') {
      patientProfileRequest.attempted = true;
      const requestController = new AbortController();
      try {
        const requestTimer = setTimeout(() => requestController.abort(), 15000);
        try {
          const response = await fetch(ready.base + '/patients/00000000-0000-4000-8000-000000000000', {
            method: 'GET', redirect: 'manual', signal: requestController.signal,
          });
          patientProfileRequest.statusCode = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 ? response.status : null;
          if (!response.body) {
            patientProfileRequest.responseCompleted = response.body === null;
          } else {
            const reader = response.body.getReader();
            let bytes = 0;
            while (true) {
              const item = await reader.read();
              if (item.done) { patientProfileRequest.responseCompleted = true; break; }
              bytes += item.value?.byteLength || 0;
              if (bytes > 4194304) {
                patientProfileRequest.failureCategory = 'response-too-large';
                try { reader.cancel().catch(() => {}); } catch {}
                break;
              }
            }
          }
        } finally { clearTimeout(requestTimer); }
        if (!patientProfileRequest.responseCompleted && !patientProfileRequest.failureCategory) patientProfileRequest.failureCategory = 'response-incomplete';
      } catch (error) {
        patientProfileRequest.failureCategory = requestController.signal.aborted || error?.name === 'AbortError' || error?.name === 'TimeoutError' ? 'request-timeout' : 'request-failed';
      }
    }
  } catch {
  } finally {
    if (worker) {
      try { snapshot = await worker.stop(); }
      catch (error) { stopRejected = true; snapshot = error && error.shutdownDiagnostics && typeof error.shutdownDiagnostics === 'object' ? error.shutdownDiagnostics : null; }
    }
  }
  const startupFailureDiagnostics = safeStartup(snapshot && snapshot.startupFailureDiagnostics);
  const startupErrorMessageReceived = snapshot?.startupErrorMessageReceived === true;
  const startupFailureSummaryStatus = knownStartupSummaryStatuses.has(snapshot?.startupFailureSummaryStatus)
    ? snapshot.startupFailureSummaryStatus
    : (startupErrorMessageReceived ? 'missing-or-malformed' : 'unavailable');
  const workerOutputDiagnostics = normalizeEmergencyNextOutputDiagnostics(snapshot && snapshot.nextServerOutputDiagnostics);
  const lifecycle = classifyEmergencyDiagnosticLifecycle({
    workerCreated: Boolean(worker),
    startupAttempted,
    startResolved: readyAcknowledged,
    startupRejected,
    readinessTimeoutObserved: rejectedAsReadinessTimeout,
    stopRejected,
    snapshot,
  });
  const receipt = {
    schemaVersion: 1,
    ...lifecycle,
    startupErrorMessageReceived,
    startupFailureSummaryStatus,
    startupFailureDiagnostics,
    workerOutputDiagnostics,
    patientProfileRequest,
  };
  process.stdout.write(JSON.stringify(receipt));
  process.exitCode = lifecycle.outcome === 'ready-and-stopped' && patientProfileRequest.attempted && patientProfileRequest.responseCompleted ? 0 : 1;
})().catch(() => {
  const receipt = { schemaVersion: 1, outcome: 'worker-create-failed', stage: 'worker-create', startupAttempted: false, readyAcknowledged: false, startupFailureObserved: false, readinessFailureObserved: false, shutdownFailureObserved: false, shutdownOperationRejected: false, workerExitFailureObserved: false, shutdownRequested: false, shutdownAcknowledged: false, workerChildExitConfirmed: false, workerChildExitCode: null, workerChildExitSignal: null, workerStdioCloseWaitStatus: null, shutdownTimeoutExpired: false, terminationFallbackInvoked: false, startupErrorMessageReceived: false, startupFailureSummaryStatus: 'unavailable', startupFailureDiagnostics: null, workerOutputDiagnostics: null, patientProfileRequest: { attempted: false, statusCode: null, responseCompleted: false, failureCategory: null } };
  process.stdout.write(JSON.stringify(receipt));
  process.exitCode = 1;
});
"@

    $cleanup = {
        param($launcherResult)
        if (-not $launcherResult.processStartConfirmed) {
            throw [System.InvalidOperationException]::new()
        }
        if (-not (Test-HmsDiagnosticCleanupEligibility -Result $launcherResult)) {
            throw [System.InvalidOperationException]::new()
        }
        if ($launcherResult.processStartConfirmed) {
            if (-not $launcherResult.processExitConfirmed -or -not $launcherResult.processTreeContainmentConfirmed -or
                -not $launcherResult.processTreeExitConfirmed -or -not $launcherResult.processTreeZeroActiveProcessesBeforeClose -or
                -not $launcherResult.processTreeKillOnJobCloseConfigured -or -not $launcherResult.processTreeHandleCloseConfirmed -or
                -not $launcherResult.stdoutReaderTaskCompleted -or -not $launcherResult.stderrReaderTaskCompleted -or
                -not $launcherResult.stdoutReaderLoopExited -or -not $launcherResult.stderrReaderLoopExited -or
                -not $launcherResult.stdoutReaderWaitConfirmed -or -not $launcherResult.stderrReaderWaitConfirmed -or
                -not $launcherResult.stdioCloseConfirmed) {
                throw [System.InvalidOperationException]::new()
            }
            if ($launcherResult.receiptStatus -ne 'valid' -or -not $launcherResult.report.workerChildExitConfirmed -or
                $launcherResult.report.workerChildExitCode -ne 0 -or $null -ne $launcherResult.report.workerChildExitSignal -or
                -not $launcherResult.report.shutdownAcknowledged -or $launcherResult.report.shutdownTimeoutExpired -or
                $launcherResult.report.terminationFallbackInvoked -or $launcherResult.report.workerStdioCloseWaitStatus -cne 'confirmed') {
                throw [System.InvalidOperationException]::new()
            }
        }
        if ($RetainFixture) {
            $retention = Test-HmsOwnedDiagnosticFixture -FixturePath $fixturePath -RunId $runId `
                -ProjectNodeModules $nodeModules -ExpectedRootIdentity $fixtureRootIdentity -RequireNodeModulesJunction
            if (-not $retention.valid -or -not $retention.markerValidated -or
                -not $retention.nodeModulesJunctionValidated -or -not $retention.rootIdentityRevalidated) {
                throw [System.IO.InvalidDataException]::new()
            }
            return [pscustomobject]@{
                cleanupStatus = 'retained-pending-manual-cleanup'
                retentionReceipt = [ordered]@{
                    runId = $retention.runId
                    path = $retention.path
                    rootIdentity = $retention.rootIdentity
                    markerValidated = $retention.markerValidated
                    rootIdentityRevalidated = $retention.rootIdentityRevalidated
                    nodeModulesJunctionValidated = $retention.nodeModulesJunctionValidated
                    nodeModulesJunctionTarget = $retention.nodeModulesJunctionTarget
                    cleanupSucceeded = $false
                }
            }
        }
        # Ownership and path checks are centralized in the shared fixture remover.
        $removal = Remove-HmsOwnedDiagnosticFixture -FixturePath $fixturePath -RunId $runId -ProjectNodeModules $nodeModules -ExpectedRootIdentity $fixtureRootIdentity
        if (-not $removal.removed) { throw [HmsDiagnosticCleanupBlockedException]::new() }
        $script:fixtureRemoved = $true
    }

    $nodeLaunchInvoked = $true
    $launchResult = Invoke-HmsDiagnosticNode -NodeExecutable $node.Source -FixturePath $fixturePath -ScriptSource $nodeSource -Cleanup $cleanup
    $finalResult.stage = 'node-parent'
    $finalResult.outcome = if ($launchResult.cleanupStatus -ceq 'retained-pending-manual-cleanup') {
        if ($launchResult.outcome -ceq 'succeeded') { 'diagnostic-completed-fixture-retained' } else { 'diagnostic-failed-fixture-retained' }
    } else { $launchResult.outcome }
    $finalResult.failureCategory = if ($launchResult.failure) { $launchResult.failure.category } else { $null }
    $finalResult.fixtureCleanup = if ($fixtureRemoved) { 'confirmed-removed' } else { $launchResult.cleanupStatus }
    if ($launchResult.retentionReceipt) { $finalResult.fixtureOwnership = $launchResult.retentionReceipt }
    $finalResult.launcher = [ordered]@{
        parentProcessSucceeded = $launchResult.parentProcessSucceeded
        processStartConfirmed = $launchResult.processStartConfirmed
        processExitConfirmed = $launchResult.processExitConfirmed
        processTreeContainmentConfirmed = $launchResult.processTreeContainmentConfirmed
        processTreeTerminationRequested = $launchResult.processTreeTerminationRequested
        processTreeTerminationRequestAccepted = $launchResult.processTreeTerminationRequestAccepted
        processTreeExitConfirmed = $launchResult.processTreeExitConfirmed
        processTreeActiveProcessCount = $launchResult.processTreeActiveProcessCount
        processTreeKillOnJobCloseConfigured = $launchResult.processTreeKillOnJobCloseConfigured
        processTreeZeroActiveProcessesBeforeClose = $launchResult.processTreeZeroActiveProcessesBeforeClose
        processTreeHandleCloseRequested = $launchResult.processTreeHandleCloseRequested
        processTreeHandleCloseAccepted = $launchResult.processTreeHandleCloseAccepted
        processTreeHandleCloseConfirmed = $launchResult.processTreeHandleCloseConfirmed
        processTreeApiFailure = $launchResult.processTreeApiFailure
        terminationRequested = $launchResult.terminationRequested
        terminationRequestAccepted = $launchResult.terminationRequestAccepted
        exitCode = $launchResult.exitCode
        stdoutBytesRead = $launchResult.stdoutBytesRead
        stderrBytesRead = $launchResult.stderrBytesRead
        stdoutLimitExceeded = $launchResult.stdoutLimitExceeded
        stderrLimitExceeded = $launchResult.stderrLimitExceeded
        stdioCloseConfirmed = $launchResult.stdioCloseConfirmed
        stdioReadersCompleted = $launchResult.stdioReadersCompleted
        stdoutReaderStarted = $launchResult.stdoutReaderStarted
        stderrReaderStarted = $launchResult.stderrReaderStarted
        stdoutReaderCompleted = $launchResult.stdoutReaderCompleted
        stderrReaderCompleted = $launchResult.stderrReaderCompleted
        stdoutReaderLoopExited = $launchResult.stdoutReaderLoopExited
        stderrReaderLoopExited = $launchResult.stderrReaderLoopExited
        stdoutReaderTaskCompleted = $launchResult.stdoutReaderTaskCompleted
        stderrReaderTaskCompleted = $launchResult.stderrReaderTaskCompleted
        stdoutReaderWaitConfirmed = $launchResult.stdoutReaderWaitConfirmed
        stderrReaderWaitConfirmed = $launchResult.stderrReaderWaitConfirmed
        readerCancelWaitConfirmed = $launchResult.readerCancelWaitConfirmed
        readerPostDisposeWaitConfirmed = $launchResult.readerPostDisposeWaitConfirmed
        stdoutReaderCancellationRequested = $launchResult.stdoutReaderCancellationRequested
        stderrReaderCancellationRequested = $launchResult.stderrReaderCancellationRequested
        stdoutReaderDisposed = $launchResult.stdoutReaderDisposed
        stderrReaderDisposed = $launchResult.stderrReaderDisposed
        receiptStatus = $launchResult.receiptStatus
        report = $launchResult.report
        failure = $launchResult.failure
        cleanupFailure = $launchResult.cleanupFailure
    }
} catch {
    $finalResult.outcome = 'failed'
    if (-not $finalResult.failureCategory) {
        $finalResult.failureCategory = if ($nodeLaunchInvoked) { 'launcher-unhandled-failure' }
            elseif ($finalResult.stage -ceq 'initialization') { 'initialization-failed' }
            else { 'fixture-preparation-failed' }
    }
} finally {
    if ($fixtureCreated -and -not $nodeLaunchInvoked -and $fixtureMarkerEstablished -and
        (Get-Command Remove-HmsOwnedDiagnosticFixture -CommandType Function -ErrorAction SilentlyContinue) -and
        (Test-Path -LiteralPath $fixtureMarkerPath)) {
        try {
            $removal = Remove-HmsOwnedDiagnosticFixture -FixturePath $fixturePath -RunId $runId -ProjectNodeModules $nodeModules -ExpectedRootIdentity $fixtureRootIdentity
            $finalResult.fixtureCleanup = if ($removal.removed) { 'confirmed-removed' } else { $removal.cleanupStatus }
        } catch {
            $finalResult.fixtureCleanup = 'failed'
        }
    }
    try { Write-HmsDiagnosticResult } catch { [Console]::Out.WriteLine('{"outcome":"failed","stage":"receipt-write","failureCategory":"receipt-write-failed","launcher":null,"fixtureCleanup":"not-started","fixtureOwnership":null}') }
}
