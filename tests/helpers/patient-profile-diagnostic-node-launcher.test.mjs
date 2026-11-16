import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const helperPath = path.join(repositoryRoot, 'tests/helpers/patient-profile-diagnostic-node-launch.ps1');
const harnessPath = path.join(repositoryRoot, 'tests/helpers/patient-profile-isolated-worker-diagnostic.ps1');
const workerHelperPath = path.join(repositoryRoot, 'tests/helpers/emergency-triage-next-process.cjs');
const helperSource = fs.readFileSync(helperPath, 'utf8');
const harnessSource = fs.readFileSync(harnessPath, 'utf8');
const workerHelperSource = fs.readFileSync(workerHelperPath, 'utf8');
const isWindows = process.platform === 'win32';

function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function validWorkerReceipt(overrides = {}) {
  return {
    schemaVersion: 1,
    outcome: 'ready-and-stopped',
    stage: 'complete',
    startupAttempted: true,
    readyAcknowledged: true,
    startupFailureObserved: false,
    readinessFailureObserved: false,
    shutdownFailureObserved: false,
    shutdownOperationRejected: false,
    workerExitFailureObserved: false,
    shutdownRequested: true,
    shutdownAcknowledged: true,
    workerChildExitConfirmed: true,
    workerChildExitCode: 0,
    workerChildExitSignal: null,
    workerStdioCloseWaitStatus: 'confirmed',
    shutdownTimeoutExpired: false,
    terminationFallbackInvoked: false,
    startupErrorMessageReceived: false,
    startupFailureSummaryStatus: 'unavailable',
    startupFailureDiagnostics: null,
    workerOutputDiagnostics: null,
    patientProfileRequest: overrides.readyAcknowledged === false
      ? { attempted: false, statusCode: null, responseCompleted: false, failureCategory: null }
      : { attempted: true, statusCode: 200, responseCompleted: true, failureCategory: null },
    ...overrides,
  };
}

function runPowerShell(script) {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');
  const safeEnv = {};
  for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
    if (process.env[name]) safeEnv[name] = process.env[name];
  }
  safeEnv.HMS_DIAGNOSTIC_TEST_UNRELATED = 'synthetic-not-forwarded';
  let stdout;
  try {
    stdout = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand], {
      cwd: repositoryRoot,
      env: safeEnv,
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
  } catch (error) {
    const stderr = String(error.stderr || '');
    const line = stderr.match(/\.ps1:(\d+)\s+char:\d+/)?.[1] || 'unknown';
    const category = stderr.includes('ConvertFrom-Json') ? 'json-parse'
      : stderr.includes('ParserError') || stderr.includes('Missing closing') ? 'powershell-parse'
        : 'powershell-runtime';
    const exitCode = Number.isInteger(error.status) ? error.status : 'unknown';
    const errorCode = typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : 'unknown';
    assert.fail(`The PowerShell 5.1 launcher fixture did not complete (${category}, exit=${exitCode}, code=${errorCode}, line=${line}).`);
  }
  try {
    return JSON.parse(stdout.trim());
  } catch {
    assert.fail('The PowerShell launcher fixture did not return structured JSON.');
  }
}

function invokeLauncher({ fixture, nodeExecutable = process.execPath, source, sourceExpression, pipeCaptureFactorySource = '$null', pipeCaptureAfterSource = '', cleanupFailure = false, cleanupBlocked = false, retainFixture = false, timeoutMilliseconds = 20000, processTreeFailureMode = '' }) {
  fs.mkdirSync(fixture, { recursive: true });
  const sourceAssignment = sourceExpression ? `$source = ${sourceExpression}` : `$source = ${psQuote(source ?? '')}`;
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
. ${psQuote(helperPath)}
[HmsDiagnosticProcessTree]::TestFailureMode = ${psQuote(processTreeFailureMode)}
$script:cleanupWasCalled = $false
$script:blockingCapture = $null
$script:blockingStream = $null
$fixture = ${psQuote(fixture)}
${sourceAssignment}
$pipeCaptureFactory = ${pipeCaptureFactorySource}
$cleanup = {
    $script:cleanupWasCalled = $true
    if (${cleanupBlocked ? '$true' : '$false'}) { throw [HmsDiagnosticCleanupBlockedException]::new() }
    if (${cleanupFailure ? '$true' : '$false'}) { throw [System.Exception]::new('synthetic secret path token=not-for-output') }
    if (${retainFixture ? '$true' : '$false'}) { return [pscustomobject]@{ cleanupStatus = 'retained-pending-manual-cleanup'; retentionReceipt = [ordered]@{ cleanupSucceeded = $false; runId = 'synthetic-run' } } }
    if (Test-Path -LiteralPath $fixture) { Remove-Item -LiteralPath $fixture -Recurse -Force }
}
$result = Invoke-HmsDiagnosticNode -NodeExecutable ${psQuote(nodeExecutable)} -FixturePath $fixture -ScriptSource $source -TimeoutMilliseconds ${timeoutMilliseconds} -Cleanup $cleanup -PipeCaptureFactory $pipeCaptureFactory
${pipeCaptureAfterSource}
function New-EligibilityFixture([bool]$ParentExited = $true, [bool]$TreeExited = $true, [bool]$WorkerExited = $true, [string]$WorkerStdio = 'confirmed') {
    [pscustomobject]@{ processStartConfirmed = $true; processTreeContainmentConfirmed = $true; processExitConfirmed = $ParentExited; processTreeExitConfirmed = $TreeExited; processTreeKillOnJobCloseConfigured = $true; processTreeZeroActiveProcessesBeforeClose = $true; processTreeHandleCloseConfirmed = $true; stdioCloseConfirmed = $true; stdoutReaderTaskCompleted = $true; stderrReaderTaskCompleted = $true; stdoutReaderLoopExited = $true; stderrReaderLoopExited = $true; stdoutReaderWaitConfirmed = $true; stderrReaderWaitConfirmed = $true; receiptStatus = 'valid'; report = [pscustomobject]@{ workerChildExitConfirmed = $WorkerExited; workerChildExitCode = if ($WorkerExited) { 0 } else { $null }; workerChildExitSignal = $null; shutdownAcknowledged = $true; shutdownTimeoutExpired = $false; terminationFallbackInvoked = $false; workerStdioCloseWaitStatus = $WorkerStdio } }
}
$directUnconfirmed = New-EligibilityFixture -ParentExited $false
$treeUnconfirmed = New-EligibilityFixture -TreeExited $false
$missingWorkerExit = New-EligibilityFixture -WorkerExited $false
$validNestedExit = New-EligibilityFixture
$missingWorkerStdio = New-EligibilityFixture -WorkerStdio $null
$timedOutWorkerStdio = New-EligibilityFixture -WorkerStdio 'timed-out'
$missingContainment = $validNestedExit.PSObject.Copy(); $missingContainment.processTreeContainmentConfirmed = $false
$missingReaderLoop = $validNestedExit.PSObject.Copy(); $missingReaderLoop.stdoutReaderLoopExited = $false
$missingReaderWait = $validNestedExit.PSObject.Copy(); $missingReaderWait.stderrReaderWaitConfirmed = $false
[ordered]@{
    powershellMajor = $PSVersionTable.PSVersion.Major
    outcome = $result.outcome
    parentProcessSucceeded = $result.parentProcessSucceeded
    failure = $result.failure
    cleanupFailure = $result.cleanupFailure
    processStartConfirmed = $result.processStartConfirmed
    processExitConfirmed = $result.processExitConfirmed
    processTreeContainmentConfirmed = $result.processTreeContainmentConfirmed
    processTreeTerminationRequested = $result.processTreeTerminationRequested
    processTreeTerminationRequestAccepted = $result.processTreeTerminationRequestAccepted
    processTreeExitConfirmed = $result.processTreeExitConfirmed
    processTreeActiveProcessCount = $result.processTreeActiveProcessCount
    processTreeKillOnJobCloseConfigured = $result.processTreeKillOnJobCloseConfigured
    processTreeZeroActiveProcessesBeforeClose = $result.processTreeZeroActiveProcessesBeforeClose
    processTreeHandleCloseRequested = $result.processTreeHandleCloseRequested
    processTreeHandleCloseAccepted = $result.processTreeHandleCloseAccepted
    processTreeHandleCloseConfirmed = $result.processTreeHandleCloseConfirmed
    processTreeApiFailure = $result.processTreeApiFailure
    terminationRequested = $result.terminationRequested
    terminationRequestAccepted = $result.terminationRequestAccepted
    exitCode = $result.exitCode
    stdoutBytesRead = $result.stdoutBytesRead
    stderrBytesRead = $result.stderrBytesRead
    stdoutCaptured = $result.stdoutCaptured
    stderrCaptured = $result.stderrCaptured
    stdoutHasContent = $result.stdoutHasContent
    stderrHasContent = $result.stderrHasContent
    stdoutLimitExceeded = $result.stdoutLimitExceeded
    stderrLimitExceeded = $result.stderrLimitExceeded
    stdioCloseConfirmed = $result.stdioCloseConfirmed
    stdioReadersCompleted = $result.stdioReadersCompleted
    stdoutReaderStarted = $result.stdoutReaderStarted
    stderrReaderStarted = $result.stderrReaderStarted
    stdoutReaderCompleted = $result.stdoutReaderCompleted
    stderrReaderCompleted = $result.stderrReaderCompleted
    stdoutReaderLoopExited = $result.stdoutReaderLoopExited
    stderrReaderLoopExited = $result.stderrReaderLoopExited
    stdoutReaderTaskCompleted = $result.stdoutReaderTaskCompleted
    stderrReaderTaskCompleted = $result.stderrReaderTaskCompleted
    stdoutReaderWaitConfirmed = $result.stdoutReaderWaitConfirmed
    stderrReaderWaitConfirmed = $result.stderrReaderWaitConfirmed
    readerCancelWaitConfirmed = $result.readerCancelWaitConfirmed
    readerPostDisposeWaitConfirmed = $result.readerPostDisposeWaitConfirmed
    stdoutReaderCancellationRequested = $result.stdoutReaderCancellationRequested
    stderrReaderCancellationRequested = $result.stderrReaderCancellationRequested
    stdoutReaderDisposed = $result.stdoutReaderDisposed
    stderrReaderDisposed = $result.stderrReaderDisposed
    receiptStatus = $result.receiptStatus
    report = $result.report
    cleanupAttempted = $result.cleanupAttempted
    cleanupStatus = $result.cleanupStatus
    retentionReceipt = $result.retentionReceipt
    cleanupWasCalled = $script:cleanupWasCalled
    directUnconfirmedCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $directUnconfirmed
    treeUnconfirmedCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $treeUnconfirmed
    missingWorkerExitCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $missingWorkerExit
    validNestedExitCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $validNestedExit
    missingWorkerStdioCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $missingWorkerStdio
    timedOutWorkerStdioCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $timedOutWorkerStdio
    directUnconfirmedCleanupStatus = Get-HmsDiagnosticCleanupBlockStatus -Result $directUnconfirmed
    treeUnconfirmedCleanupStatus = Get-HmsDiagnosticCleanupBlockStatus -Result $treeUnconfirmed
    missingWorkerExitCleanupStatus = Get-HmsDiagnosticCleanupBlockStatus -Result $missingWorkerExit
    validNestedExitCleanupStatus = Get-HmsDiagnosticCleanupBlockStatus -Result $validNestedExit
    missingWorkerStdioCleanupStatus = Get-HmsDiagnosticCleanupBlockStatus -Result $missingWorkerStdio
    timedOutWorkerStdioCleanupStatus = Get-HmsDiagnosticCleanupBlockStatus -Result $timedOutWorkerStdio
    missingContainmentCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $missingContainment
    missingReaderLoopCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $missingReaderLoop
    missingReaderWaitCleanupEligible = Test-HmsDiagnosticCleanupEligibility -Result $missingReaderWait
    fixtureExistsAfterCleanup = Test-Path -LiteralPath $fixture
    postReleaseReaderTaskCompleted = if ($script:blockingCapture) { $script:blockingCapture.ReaderTask.IsCompleted } else { $null }
} | ConvertTo-Json -Depth 12 -Compress
`;
  return runPowerShell(script);
}

function nodeReceiptSource(receipt, { exitCode = 0, stderr = '' } = {}) {
  return `const receipt=${JSON.stringify(receipt)}; process.stderr.write(${JSON.stringify(stderr)},()=>process.stdout.write(JSON.stringify(receipt),()=>process.exit(${exitCode})));`;
}

function withFixture(callback) {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hms-diagnostic-node-launch-'));
  try {
    return callback(fixture);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}

function validateReceiptMatrix(cases) {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hms-diagnostic-receipt-matrix-'));
  const casesPath = path.join(fixture, 'cases.json');
  fs.writeFileSync(casesPath, JSON.stringify(cases.map(({ name, receipt }) => ({ name, json: JSON.stringify(receipt) }))), 'utf8');
  const script = `
$ErrorActionPreference = 'Stop'
. ${psQuote(helperPath)}
$cases = ConvertFrom-Json -InputObject ([System.IO.File]::ReadAllText(${psQuote(casesPath)}))
$results = @(
    foreach ($case in $cases) {
        $receipt = ConvertFrom-Json -InputObject $case.json
        $result = Convert-HmsDiagnosticReceipt -Value $receipt
        [pscustomobject]@{ name = $case.name; valid = $result.valid; category = $result.category }
    }
)
ConvertTo-Json -InputObject $results -Depth 5 -Compress
`;
  try {
    const output = runPowerShell(script);
    return Array.isArray(output) ? output : [output];
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}

function ownedFixtureSafetyCases(tempRoot) {
  const script = `
$ErrorActionPreference = 'Stop'
. ${psQuote(helperPath)}
$root = ${psQuote(tempRoot)}
$null = New-Item -ItemType Directory -Path $root -Force
$correctTarget = Join-Path $root 'correct-target'
$wrongTarget = Join-Path $root 'wrong-target'
$null = New-Item -ItemType Directory -Path $correctTarget
$null = New-Item -ItemType Directory -Path $wrongTarget
$result = [ordered]@{}
$testOwnedPaths = @()
$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId
$testOwnedPaths += $owned.path
$null = New-Item -ItemType Junction -Path (Join-Path $owned.path 'node_modules') -Target $correctTarget
$validatedOwnership = Test-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity -RequireNodeModulesJunction
$result.retainedOwnershipVerified = $validatedOwnership.valid -and $validatedOwnership.markerValidated -and $validatedOwnership.rootIdentityRevalidated -and $validatedOwnership.nodeModulesJunctionValidated -and $validatedOwnership.nodeModulesJunctionTarget -ceq [HmsDiagnosticPipeCapture]::ResolveDirectoryPath($correctTarget)
$result.mismatchedRunIdRejectedForRetention = $false
try { Test-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId ([Guid]::NewGuid().ToString('N')) -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity -RequireNodeModulesJunction }
catch { $result.mismatchedRunIdRejectedForRetention = $true }
$result.changedRootIdentityRejectedForRetention = $false
try { Test-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity 'changed-root-identity' -RequireNodeModulesJunction }
catch { $result.changedRootIdentityRejectedForRetention = $true }
$correctCleanup = Remove-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity
$result.correctTargetBlocked = -not $correctCleanup.removed -and $correctCleanup.cleanupStatus -ceq 'blocked-race-safe-delete-unavailable' -and -not $correctCleanup.traversalStarted -and -not $correctCleanup.recursiveDeletionStarted -and (Test-Path -LiteralPath $owned.path) -and (Test-Path -LiteralPath $correctTarget)

$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId
$testOwnedPaths += $owned.path
$null = New-Item -ItemType Junction -Path (Join-Path $owned.path 'node_modules') -Target $wrongTarget
$result.wrongTargetRejected = $false
try { Test-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity -RequireNodeModulesJunction }
catch { $result.wrongTargetRejected = $true }
Remove-Item -LiteralPath (Join-Path $owned.path 'node_modules') -Force
$null = Remove-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity
$result.wrongTargetPreserved = Test-Path -LiteralPath $wrongTarget

$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId
$testOwnedPaths += $owned.path
Remove-Item -LiteralPath (Join-Path $owned.path '.hms-diagnostic-owner.json') -Force
$result.missingMarkerRejected = $false
try { Test-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity -RequireNodeModulesJunction }
catch { $result.missingMarkerRejected = $true }
$result.missingMarkerPreserved = Test-Path -LiteralPath $owned.path
Remove-Item -LiteralPath $owned.path -Recurse -Force

$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId
$testOwnedPaths += $owned.path
[System.IO.File]::WriteAllText((Join-Path $owned.path '.hms-diagnostic-owner.json'), '{}')
$result.malformedMarkerRejected = $false
try { Remove-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity }
catch { $result.malformedMarkerRejected = $true }
$result.malformedMarkerPreserved = Test-Path -LiteralPath $owned.path
Remove-Item -LiteralPath $owned.path -Recurse -Force

$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId
$testOwnedPaths += $owned.path
[System.IO.File]::WriteAllText((Join-Path $owned.path '.hms-diagnostic-owner.json'), (ConvertTo-Json -InputObject ([ordered]@{ schemaVersion = 1; runId = ([Guid]::NewGuid().ToString('N')) }) -Compress))
$null = New-Item -ItemType Junction -Path (Join-Path $owned.path 'node_modules') -Target $correctTarget
$result.markerMismatchRejected = $false
try { Test-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity -RequireNodeModulesJunction }
catch { $result.markerMismatchRejected = $true }
$result.markerMismatchPreserved = Test-Path -LiteralPath $owned.path
Remove-Item -LiteralPath $owned.path -Recurse -Force

$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId
$testOwnedPaths += $owned.path
$reparseTarget = Join-Path $root 'fixture-root-target'
$null = New-Item -ItemType Directory -Path $reparseTarget
[System.IO.File]::WriteAllText((Join-Path $reparseTarget '.hms-diagnostic-owner.json'), (ConvertTo-Json -InputObject ([ordered]@{ schemaVersion = 1; runId = $runId }) -Compress))
Remove-Item -LiteralPath $owned.path -Recurse -Force
$null = New-Item -ItemType Junction -Path $owned.path -Target $reparseTarget
$result.fixtureRootReparseRejected = $false
try { Remove-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity }
catch { $result.fixtureRootReparseRejected = $true }
$result.fixtureRootReparseTargetPreserved = Test-Path -LiteralPath $reparseTarget
[System.IO.Directory]::Delete($owned.path, $false)
Remove-Item -LiteralPath $reparseTarget -Recurse -Force

$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId
$testOwnedPaths += $owned.path
$nestedTarget = Join-Path $root 'nested-target'
$null = New-Item -ItemType Directory -Path $nestedTarget
$sentinel = Join-Path $nestedTarget 'outside-sentinel.txt'
[System.IO.File]::WriteAllText($sentinel, 'untouched')
$null = New-Item -ItemType Directory -Path (Join-Path $owned.path 'nested')
$null = New-Item -ItemType Junction -Path (Join-Path $owned.path 'nested\external') -Target $nestedTarget
$nestedCleanup = Remove-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity
$result.nestedReparseCleanupBlockedWithoutTraversal = -not $nestedCleanup.removed -and -not $nestedCleanup.traversalStarted -and -not $nestedCleanup.recursiveDeletionStarted -and [System.IO.File]::ReadAllText($sentinel) -ceq 'untouched'

$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId
$result.rootChangedBeforeDeleteRejected = $false
try {
    Remove-HmsOwnedDiagnosticFixture -FixturePath $owned.path -RunId $runId -ProjectNodeModules $correctTarget -ExpectedRootIdentity $owned.rootIdentity -ValidationHook {
        param($phase, $fixturePath)
        if ($phase -ceq 'after-validation') {
            Remove-Item -LiteralPath $fixturePath -Recurse -Force
            $null = New-Item -ItemType Directory -Path $fixturePath
            $markerText = ConvertTo-Json -InputObject ([ordered]@{ schemaVersion = 1; runId = $runId }) -Compress
            [System.IO.File]::WriteAllText((Join-Path $fixturePath '.hms-diagnostic-owner.json'), $markerText)
        }
    }
} catch { $result.rootChangedBeforeDeleteRejected = $true }
$result.rootChangedOutsideTargetPreserved = Test-Path -LiteralPath $nestedTarget

$runId = [Guid]::NewGuid().ToString('N')
$owned = New-HmsOwnedDiagnosticFixture -RunId $runId -MarkerWriter { param($markerPath, $id) throw [System.IO.IOException]::new() }
$testOwnedPaths += $owned.path
$result.markerWriteFailed = $owned.created -and -not $owned.markerEstablished -and $owned.status -ceq 'orphaned-owner-marker-unconfirmed'
$result.markerFailurePreserved = Test-Path -LiteralPath $owned.path
Remove-Item -LiteralPath $owned.path -Recurse -Force
foreach ($ownedPath in $testOwnedPaths) {
    if (-not (Test-Path -LiteralPath $ownedPath)) { continue }
    $rootEntry = Get-Item -LiteralPath $ownedPath -Force
    if (($rootEntry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        [System.IO.Directory]::Delete($ownedPath, $false)
        continue
    }
    foreach ($linkPath in @((Join-Path $ownedPath 'node_modules'), (Join-Path $ownedPath 'nested\external'))) {
        $linkEntry = Get-Item -LiteralPath $linkPath -Force -ErrorAction SilentlyContinue
        if ($linkEntry -and ($linkEntry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { [System.IO.Directory]::Delete($linkPath, $false) }
    }
    $nestedPath = Join-Path $ownedPath 'nested'
    if (Test-Path -LiteralPath $nestedPath -PathType Container) { [System.IO.Directory]::Delete($nestedPath, $false) }
    $markerPath = Join-Path $ownedPath '.hms-diagnostic-owner.json'
    if (Test-Path -LiteralPath $markerPath) { Remove-Item -LiteralPath $markerPath -Force }
    [System.IO.Directory]::Delete($ownedPath, $false)
}
Remove-Item -LiteralPath $root -Recurse -Force
[pscustomobject]$result | ConvertTo-Json -Compress
`;
  return runPowerShell(script);
}

function lifecycleReceiptCases() {
  const createFailure = validWorkerReceipt({
    outcome: 'worker-create-failed', stage: 'worker-create', startupAttempted: false,
    readyAcknowledged: false, startupFailureObserved: false, readinessFailureObserved: false,
    shutdownFailureObserved: false, shutdownOperationRejected: false, workerExitFailureObserved: false,
    shutdownRequested: false, shutdownAcknowledged: false, workerChildExitConfirmed: false,
    workerChildExitCode: null, workerChildExitSignal: null, workerStdioCloseWaitStatus: null,
    shutdownTimeoutExpired: false, terminationFallbackInvoked: false,
  });
  const startupFailure = validWorkerReceipt({
    outcome: 'startup-failed', stage: 'worker-start', readyAcknowledged: false,
    startupFailureObserved: true, shutdownRequested: false, shutdownAcknowledged: false,
    workerChildExitCode: 0,
  });
  const readinessFailure = validWorkerReceipt({
    outcome: 'readiness-failed', stage: 'worker-start', readyAcknowledged: false,
    readinessFailureObserved: true, shutdownRequested: true, shutdownAcknowledged: true,
  });
  const shutdownFailure = validWorkerReceipt({
    outcome: 'shutdown-failed', stage: 'worker-stop', shutdownFailureObserved: true,
    shutdownAcknowledged: false,
  });
  const exitUnconfirmed = validWorkerReceipt({
    outcome: 'worker-exit-unconfirmed', stage: 'worker-stop', readyAcknowledged: false,
    shutdownFailureObserved: true, shutdownOperationRejected: true,
    shutdownAcknowledged: false, workerChildExitConfirmed: false,
    workerChildExitCode: null, workerChildExitSignal: null,
    workerStdioCloseWaitStatus: 'timed-out', shutdownTimeoutExpired: true,
    terminationFallbackInvoked: true,
  });
  const exitFailure = validWorkerReceipt({
    outcome: 'worker-exit-failed', stage: 'worker-start', readyAcknowledged: false,
    startupFailureObserved: true, workerExitFailureObserved: true,
    shutdownRequested: false, shutdownAcknowledged: false, workerChildExitCode: 1,
  });
  const cases = [
    ['worker-create-failed', createFailure],
    ['startup-failed', startupFailure],
    ['readiness-failed', readinessFailure],
    ['shutdown-failed', shutdownFailure],
    ['worker-exit-unconfirmed', exitUnconfirmed],
    ['worker-exit-failed', exitFailure],
    ['ready-and-stopped', validWorkerReceipt()],
    ['worker-create-failed-with-start-attempt', validWorkerReceipt({ outcome: 'worker-create-failed', stage: 'worker-create' })],
    ['startup-failed-without-startup-evidence', validWorkerReceipt({ outcome: 'startup-failed', stage: 'worker-start', readyAcknowledged: false, workerChildExitCode: 0 })],
    ['readiness-failed-without-readiness-evidence', validWorkerReceipt({ outcome: 'readiness-failed', stage: 'worker-start', readyAcknowledged: false, readinessFailureObserved: false })],
    ['shutdown-failed-without-shutdown-failure', validWorkerReceipt({ outcome: 'shutdown-failed', stage: 'worker-stop' })],
    ['worker-exit-unconfirmed-with-confirmed-exit', validWorkerReceipt({ outcome: 'worker-exit-unconfirmed', stage: 'worker-stop' })],
    ['worker-exit-failed-with-successful-exit', validWorkerReceipt({ outcome: 'worker-exit-failed', stage: 'worker-start', readyAcknowledged: false })],
    ['success-without-readiness', validWorkerReceipt({ readyAcknowledged: false })],
    ['success-without-shutdown-ack', validWorkerReceipt({ shutdownAcknowledged: false })],
    ['success-with-nonzero-exit', validWorkerReceipt({ workerChildExitCode: 1 })],
    ['success-with-fallback', validWorkerReceipt({ shutdownTimeoutExpired: true, terminationFallbackInvoked: true })],
    ['success-without-worker-stdio-close', validWorkerReceipt({ workerStdioCloseWaitStatus: null })],
    ['readiness-failure-with-complete-stage', readinessFailure && { ...readinessFailure, stage: 'complete' }],
    ['shutdown-failure-with-success-outcome', validWorkerReceipt({ shutdownFailureObserved: true })],
    ['exit-code-and-signal', validWorkerReceipt({ workerChildExitSignal: 'SIGTERM' })],
    ['startup-details-without-startup-failure', validWorkerReceipt({ startupFailureDiagnostics: {
      errorName: 'Error', errorCode: 'ENOENT', sourceCategory: 'filesystem',
      resourceCategory: 'unknown', phase: 'startup', childExitCode: null,
      childExitSignal: null, readyAcknowledged: false,
    } })],
  ];
  const expectedValid = new Set(cases.slice(0, 7).map(([name]) => name));
  return { cases: cases.map(([name, receipt]) => ({ name, receipt })), expectedValid };
}

test('PowerShell 5.1 launcher and dedicated harness preserve the one-shot isolated worker contract', { skip: !isWindows }, () => {
  assert.match(helperSource, /\$startInfo\.Arguments\s*=\s*'"' \+ \$scriptFilePath \+ '"'/);
  assert.doesNotMatch(helperSource, /\.ArgumentList\b|ReadToEndAsync\(\)/);
  assert.match(helperSource, /\$scriptFilePath = Join-Path[^\r\n]+FixturePath/);
  assert.match(helperSource, /RedirectStandardInput\s*=\s*\$false/);
  assert.match(helperSource, /EnvironmentVariables\.Clear\(\)/);
  assert.match(helperSource, /HMS_ISOLATED_DIAGNOSTIC_FIXTURE/);
  assert.match(helperSource, /HmsDiagnosticPipeCapture/);
  assert.match(helperSource, /256KB/);
  assert.match(helperSource, /64KB/);
  assert.match(helperSource, /16KB/);
  assert.match(helperSource, /readerCancelMilliseconds = 500/);
  assert.match(helperSource, /CreateOwned\(\)/);
  assert.match(helperSource, /Assign\(\$process\)/);
  assert.match(helperSource, /HMS_DIAGNOSTIC_START_GATE/);
  assert.match(helperSource, /processTreeExitConfirmed/);
  assert.match(helperSource, /GetOwnedDirectoryIdentity/);
  assert.match(helperSource, /Test-HmsDiagnosticCleanupEligibility/);
  assert.match(helperSource, /workerStdioCloseWaitStatus -ceq 'confirmed'/);
  assert.match(helperSource, /Test-HmsDiagnosticFixtureHasEnvironmentFiles/);
  assert.match(harnessSource, /patient-profile-diagnostic-node-launch\.ps1/);
  assert.equal((harnessSource.match(/createEmergencyNextProcess\s*\(/g) || []).length, 1);
  assert.equal((harnessSource.match(/await worker\.start\(\)/g) || []).length, 1);
  assert.equal((harnessSource.match(/await worker\.stop\(\)/g) || []).length, 1);
  assert.match(harnessSource, /finally\s*\{[\s\S]*?await worker\.stop\(\)/);
  assert.equal((harnessSource.match(/fetch\s*\(/g) || []).length, 1);
  assert.match(harnessSource, /RetainFixture/);
  assert.match(harnessSource, /retained-pending-manual-cleanup/);
  assert.match(harnessSource, /cleanupSucceeded = \$false/);
  assert.match(harnessSource, /00000000-0000-4000-8000-000000000000/);
  assert.match(harnessSource, /responseCompleted/);
  assert.match(harnessSource, /redirect:\s*'manual'/);
  assert.doesNotMatch(harnessSource, /Page\.navigate/i);
  assert.match(harnessSource, /workerChildExitConfirmed/);
  assert.match(harnessSource, /classifyEmergencyDiagnosticLifecycle/);
  assert.match(harnessSource, /snapshot\?\.startupErrorMessageReceived === true/);
  assert.match(harnessSource, /normalizeEmergencyNextOutputDiagnostics\(snapshot && snapshot\.nextServerOutputDiagnostics\)/);
  assert.match(harnessSource, /startupErrorMessageReceived,/);
  assert.match(harnessSource, /startupFailureSummaryStatus,/);
  assert.match(harnessSource, /workerOutputDiagnostics,/);
  assert.match(workerHelperSource, /gracefulShutdownRequestedAt/);
  assert.match(workerHelperSource, /childExitConfirmed/);
  const ownerFixture = path.join(os.tmpdir(), `hms-diagnostic-owner-test-${crypto.randomUUID()}`);
  const ownerCases = ownedFixtureSafetyCases(ownerFixture);
  assert.equal(ownerCases.retainedOwnershipVerified, true);
  assert.equal(ownerCases.mismatchedRunIdRejectedForRetention, true);
  assert.equal(ownerCases.changedRootIdentityRejectedForRetention, true);
  assert.equal(ownerCases.correctTargetBlocked, true);
  assert.equal(ownerCases.wrongTargetRejected, true);
  assert.equal(ownerCases.wrongTargetPreserved, true);
  assert.equal(ownerCases.missingMarkerRejected, true);
  assert.equal(ownerCases.missingMarkerPreserved, true);
  assert.equal(ownerCases.malformedMarkerRejected, true);
  assert.equal(ownerCases.malformedMarkerPreserved, true);
  assert.equal(ownerCases.markerMismatchRejected, true);
  assert.equal(ownerCases.markerMismatchPreserved, true);
  assert.equal(ownerCases.fixtureRootReparseRejected, true);
  assert.equal(ownerCases.fixtureRootReparseTargetPreserved, true);
  assert.equal(ownerCases.markerWriteFailed, true);
  assert.equal(ownerCases.markerFailurePreserved, true);
  assert.equal(ownerCases.nestedReparseCleanupBlockedWithoutTraversal, true);
  assert.equal(ownerCases.rootChangedBeforeDeleteRejected, true);
  assert.equal(ownerCases.rootChangedOutsideTargetPreserved, true);

  withFixture((fixture) => {
    fs.writeFileSync(path.join(fixture, '.env.local'), 'SYNTHETIC_DATABASE_URL=must-not-load', 'utf8');
    fs.mkdirSync(path.join(fixture, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(fixture, 'nested', '.env.test'), 'SYNTHETIC_NESTED_SECRET=must-not-load', 'utf8');
    const unsafeFixture = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt()) });
    assert.equal(unsafeFixture.failure.stage, 'input-validation');
    assert.equal(unsafeFixture.failure.category, 'unsafe-fixture-environment');
    assert.equal(unsafeFixture.processStartConfirmed, false);
    assert.equal(unsafeFixture.cleanupWasCalled, true);
    assert.equal(unsafeFixture.fixtureExistsAfterCleanup, false);
    assert.doesNotMatch(JSON.stringify(unsafeFixture), /SYNTHETIC_DATABASE_URL|must-not-load|\.env\.local/i);
  });
  withFixture((fixture) => {
    fs.mkdirSync(path.join(fixture, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(fixture, 'nested', '.env.test'), 'SYNTHETIC_NESTED_SECRET=must-not-load', 'utf8');
    const unsafeNestedFixture = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt()) });
    assert.equal(unsafeNestedFixture.failure.category, 'unsafe-fixture-environment');
    assert.equal(unsafeNestedFixture.processStartConfirmed, false);
    assert.equal(unsafeNestedFixture.cleanupWasCalled, true);
    assert.doesNotMatch(JSON.stringify(unsafeNestedFixture), /SYNTHETIC_NESTED_SECRET|must-not-load|\.env\.test/i);
  });
});

test('valid worker receipt succeeds only with exit code zero; nonzero exit preserves receipt but fails', { skip: !isWindows }, () => {
  withFixture((fixture) => {
    const success = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt(), { stderr: 'synthetic-stderr-marker' }) });
    assert.equal(success.powershellMajor, 5);
    assert.equal(success.outcome, 'succeeded');
    assert.equal(success.parentProcessSucceeded, true);
    assert.equal(success.processStartConfirmed, true);
    assert.equal(success.processExitConfirmed, true);
    assert.equal(success.processTreeContainmentConfirmed, true);
    assert.equal(success.processTreeExitConfirmed, true);
    assert.equal(success.processTreeActiveProcessCount, 0);
    assert.equal(success.processTreeKillOnJobCloseConfigured, true);
    assert.equal(success.processTreeZeroActiveProcessesBeforeClose, true);
    assert.equal(success.processTreeHandleCloseRequested, true);
    assert.equal(success.processTreeHandleCloseAccepted, true);
    assert.equal(success.processTreeHandleCloseConfirmed, true);
    assert.equal(success.exitCode, 0);
    assert.equal(success.stdoutCaptured, true);
    assert.equal(success.stderrCaptured, true);
    assert.equal(success.stderrHasContent, true);
    assert.doesNotMatch(JSON.stringify(success), /synthetic-stderr-marker/);
    assert.equal(success.stdioCloseConfirmed, true);
    assert.equal(success.stdioReadersCompleted, true);
    assert.equal(success.receiptStatus, 'valid');
    assert.equal(success.report.workerChildExitConfirmed, true);
    assert.deepEqual(success.report.patientProfileRequest, { attempted: true, statusCode: 200, responseCompleted: true, failureCategory: null });
    assert.equal(success.cleanupWasCalled, true);
    assert.equal(success.cleanupStatus, 'callback-completed');
    assert.equal(success.fixtureExistsAfterCleanup, false);

    const retained = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt()), retainFixture: true });
    assert.equal(retained.outcome, 'succeeded');
    assert.equal(retained.cleanupStatus, 'retained-pending-manual-cleanup');
    assert.equal(retained.retentionReceipt.cleanupSucceeded, false);
    assert.equal(retained.retentionReceipt.runId, 'synthetic-run');
    assert.equal(retained.fixtureExistsAfterCleanup, true);

    const completedHttpFailure = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({ patientProfileRequest: { attempted: true, statusCode: 500, responseCompleted: true, failureCategory: null } })),
    });
    assert.equal(completedHttpFailure.receiptStatus, 'valid');
    assert.deepEqual(completedHttpFailure.report.patientProfileRequest, { attempted: true, statusCode: 500, responseCompleted: true, failureCategory: null });

    const nonzero = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt(), { exitCode: 7 }) });
    assert.equal(nonzero.outcome, 'failed');
    assert.equal(nonzero.parentProcessSucceeded, false);
    assert.equal(nonzero.failure.stage, 'process-wait');
    assert.equal(nonzero.failure.category, 'child-exit-nonzero');
    assert.equal(nonzero.exitCode, 7);
    assert.equal(nonzero.processTreeContainmentConfirmed, true);
    assert.equal(nonzero.processTreeExitConfirmed, true);
    assert.equal(nonzero.processTreeZeroActiveProcessesBeforeClose, true);
    assert.equal(nonzero.processTreeHandleCloseConfirmed, true);
    assert.equal(nonzero.receiptStatus, 'valid');
    assert.equal(nonzero.report.workerChildExitConfirmed, true);
    assert.equal(nonzero.cleanupWasCalled, true);
    assert.doesNotMatch(JSON.stringify(nonzero), /process\.exit\(7\)|synthetic-stderr-marker/);
    assert.equal(nonzero.fixtureExistsAfterCleanup, false);

    const jobCreateFailed = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt()), processTreeFailureMode: 'create' });
    assert.equal(jobCreateFailed.failure.category, 'process-tree-create-failed');
    assert.equal(jobCreateFailed.processStartConfirmed, false);
    assert.equal(jobCreateFailed.cleanupWasCalled, true);

    const jobAssignFailed = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt()), processTreeFailureMode: 'assign' });
    assert.equal(jobAssignFailed.failure.category, 'process-tree-containment-failed');
    assert.equal(jobAssignFailed.processStartConfirmed, true);
    assert.equal(jobAssignFailed.processExitConfirmed, true);
    assert.equal(jobAssignFailed.processTreeApiFailure, 'assignment-failed');
    assert.equal(jobAssignFailed.cleanupWasCalled, false);

    const jobAccountingFailed = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt()), processTreeFailureMode: 'accounting' });
    assert.equal(jobAccountingFailed.processTreeExitConfirmed, false);
    assert.equal(jobAccountingFailed.processTreeApiFailure, 'accounting-query-failed');
    assert.equal(jobAccountingFailed.processTreeHandleCloseRequested, false);
    assert.equal(jobAccountingFailed.cleanupWasCalled, false);

    const jobTerminationFailed = invokeLauncher({
      fixture,
      source: `const {spawn}=require('node:child_process'); spawn(process.execPath,['-e',${JSON.stringify('setTimeout(()=>{},650)')}],{stdio:'ignore'}); setTimeout(()=>{},650);`,
      timeoutMilliseconds: 100,
      processTreeFailureMode: 'terminate',
    });
    assert.equal(jobTerminationFailed.failure.category, 'process-timeout');
    assert.equal(jobTerminationFailed.processTreeApiFailure, 'termination-failed');
    assert.equal(jobTerminationFailed.processTreeExitConfirmed, true);
    assert.equal(jobTerminationFailed.cleanupWasCalled, false);

    const jobHandleCloseFailed = invokeLauncher({ fixture, source: nodeReceiptSource(validWorkerReceipt()), processTreeFailureMode: 'close' });
    assert.equal(jobHandleCloseFailed.processTreeZeroActiveProcessesBeforeClose, true);
    assert.equal(jobHandleCloseFailed.processTreeHandleCloseRequested, true);
    assert.equal(jobHandleCloseFailed.processTreeHandleCloseAccepted, false);
    assert.equal(jobHandleCloseFailed.processTreeHandleCloseConfirmed, false);
    assert.equal(jobHandleCloseFailed.processTreeApiFailure, 'handle-close-failed');
    assert.equal(jobHandleCloseFailed.failure.category, 'process-tree-handle-close-failed');
    assert.equal(jobHandleCloseFailed.cleanupWasCalled, false);
    assert.equal(jobHandleCloseFailed.fixtureExistsAfterCleanup, true);
  });
});

test('simulated process-start failure is classified safely and still cleans its owned fixture', { skip: !isWindows }, () => {
  withFixture((fixture) => {
    const missingNode = path.join(fixture, 'node-that-does-not-exist.exe');
    const result = invokeLauncher({ fixture, nodeExecutable: missingNode, source: nodeReceiptSource(validWorkerReceipt()) });
    assert.equal(result.outcome, 'failed');
    assert.equal(result.failure.stage, 'process-start');
    assert.equal(result.failure.category, 'process-start-failed');
    assert.ok(result.failure.errorName === null || ['Win32Exception', 'InvalidOperationException'].includes(result.failure.errorName));
    assert.ok(result.failure.errorCode === null || result.failure.errorCode === 'WIN32_FILE_NOT_FOUND');
    assert.equal(result.processStartConfirmed, false);
    assert.equal(result.exitCode, null);
    assert.equal(result.processTreeExitConfirmed, false);
    assert.equal(result.cleanupWasCalled, true);
    assert.equal(result.fixtureExistsAfterCleanup, false);
    assert.doesNotMatch(JSON.stringify(result), /node-that-does-not-exist|synthetic secret|token=/i);
  });
});

test('missing, invalid, oversized stdout, oversized stderr, source, and receipt are rejected with bounded outcomes', { skip: !isWindows }, () => {
  withFixture((fixture) => {
    const emptyResult = invokeLauncher({ fixture, source: 'process.exit(0);' });
    assert.equal(emptyResult.failure.stage, 'report-parse');
    assert.equal(emptyResult.failure.category, 'report-empty');
    assert.equal(emptyResult.receiptStatus, 'empty');
    assert.equal(emptyResult.processExitConfirmed, true);
    assert.equal(emptyResult.cleanupWasCalled, false);
    assert.equal(emptyResult.cleanupStatus, 'blocked-worker-exit-unverified');

    const invalidResult = invokeLauncher({ fixture, source: "process.stdout.write('not-json synthetic-private-path');" });
    assert.equal(invalidResult.failure.stage, 'report-parse');
    assert.equal(invalidResult.failure.category, 'report-invalid-json');
    assert.equal(invalidResult.processExitConfirmed, true);
    assert.equal(invalidResult.cleanupWasCalled, false);
    assert.doesNotMatch(JSON.stringify(invalidResult), /not-json|synthetic-private-path/i);

    const oversizedStdout = invokeLauncher({ fixture, source: "process.stdout.write('x'.repeat(70000));" });
    assert.equal(oversizedStdout.stdoutLimitExceeded, true);
    assert.equal(oversizedStdout.processExitConfirmed, true);
    assert.equal(oversizedStdout.receiptStatus, 'oversized');
    assert.equal(oversizedStdout.failure.category, 'stdout-limit-exceeded');
    assert.equal(oversizedStdout.stdoutBytesRead <= 999999999, true);
    assert.equal(oversizedStdout.cleanupWasCalled, false);

    const oversizedStderr = invokeLauncher({
      fixture,
      source: `process.stderr.write('x'.repeat(18000),()=>process.stdout.write(JSON.stringify(${JSON.stringify(validWorkerReceipt())})));`,
    });
    assert.equal(oversizedStderr.stderrLimitExceeded, true);
    assert.equal(oversizedStderr.processExitConfirmed, true);
    assert.equal(oversizedStderr.failure.category, 'stderr-limit-exceeded');
    assert.equal(oversizedStderr.cleanupWasCalled, false);

    const oversizedScript = invokeLauncher({ fixture, sourceExpression: "('x' * 262145)" });
    assert.equal(oversizedScript.failure.stage, 'input-validation');
    assert.equal(oversizedScript.failure.category, 'script-source-too-large');
    assert.equal(oversizedScript.processStartConfirmed, false);
    assert.equal(oversizedScript.cleanupWasCalled, true);

    const oversizedReceipt = invokeLauncher({
      fixture,
      source: `const receipt=${JSON.stringify(validWorkerReceipt())}; receipt.unexpected='x'.repeat(70000); process.stdout.write(JSON.stringify(receipt));`,
    });
    assert.equal(oversizedReceipt.stdoutLimitExceeded, true);
    assert.equal(oversizedReceipt.processExitConfirmed, true);
    assert.equal(oversizedReceipt.receiptStatus, 'oversized');
    assert.equal(oversizedReceipt.cleanupWasCalled, false);

    const parentTimeout = invokeLauncher({
      fixture,
      source: `const {spawn}=require('node:child_process'); spawn(process.execPath,['-e',${JSON.stringify('setTimeout(()=>{},30000)')}],{stdio:'ignore'}); setTimeout(() => {}, 30000);`,
      timeoutMilliseconds: 250,
    });
    assert.equal(parentTimeout.failure.category, 'process-timeout');
    assert.equal(parentTimeout.terminationRequested, true);
    assert.equal(parentTimeout.terminationRequestAccepted, true);
    assert.equal(parentTimeout.processExitConfirmed, true);
    assert.equal(parentTimeout.processTreeContainmentConfirmed, true);
    assert.equal(parentTimeout.processTreeTerminationRequested, true);
    assert.equal(parentTimeout.processTreeTerminationRequestAccepted, true);
    assert.equal(parentTimeout.processTreeExitConfirmed, true);
    assert.equal(parentTimeout.processTreeActiveProcessCount, 0);
    assert.equal(parentTimeout.cleanupWasCalled, false);

    const partialReaderStart = invokeLauncher({
      fixture,
      source: 'setTimeout(() => {}, 30000);',
      pipeCaptureFactorySource: `{ param($name, $stream, $limit, $retain) if ($name -ceq 'stderr') { throw [System.InvalidOperationException]::new() }; [HmsDiagnosticPipeCapture]::Start($stream, $limit, $retain) }`,
    });
    assert.equal(partialReaderStart.failure.stage, 'stderr-capture');
    assert.equal(partialReaderStart.failure.category, 'stream-read-failed');
    assert.equal(partialReaderStart.processExitConfirmed, true);
    assert.equal(partialReaderStart.processTreeExitConfirmed, true);
    assert.equal(partialReaderStart.stdoutReaderStarted, true);
    assert.equal(partialReaderStart.stderrReaderStarted, false);
    assert.equal(partialReaderStart.stdoutReaderCancellationRequested, true);
    assert.equal(partialReaderStart.stdoutReaderCompleted, true);
    assert.equal(partialReaderStart.stdoutReaderDisposed, true);
    assert.equal(partialReaderStart.stdioCloseConfirmed, false);
    assert.equal(partialReaderStart.stdioReadersCompleted, false);
    assert.equal(partialReaderStart.cleanupWasCalled, false);
    assert.equal(partialReaderStart.cleanupStatus, 'blocked-stderr-reader-unresolved');

    const latePipeCloseStartedAt = Date.now();
    const latePipeClose = invokeLauncher({
      fixture,
      source: `const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e',${JSON.stringify('setTimeout(()=>{},2400)')}],{stdio:['ignore',1,2],windowsHide:true,detached:true}); child.unref(); process.stdout.write(JSON.stringify(${JSON.stringify(validWorkerReceipt())}));`,
    });
    assert.ok(Date.now() - latePipeCloseStartedAt >= 1800, 'the inherited output pipe should remain open until the synthetic descendant exits');
    assert.equal(latePipeClose.processExitConfirmed, true);
    assert.equal(latePipeClose.processTreeTerminationRequested, false);
    assert.equal(latePipeClose.processTreeTerminationRequestAccepted, false);
    assert.equal(latePipeClose.processTreeExitConfirmed, true);
    assert.equal(latePipeClose.stdioCloseConfirmed, true);
    assert.equal(latePipeClose.stdioReadersCompleted, true);
    assert.equal(latePipeClose.stdoutReaderTaskCompleted, true);
    assert.equal(latePipeClose.stderrReaderTaskCompleted, true);
    assert.equal(latePipeClose.stdoutReaderLoopExited, true);
    assert.equal(latePipeClose.stderrReaderLoopExited, true);
    assert.equal(latePipeClose.cleanupWasCalled, true);
    assert.equal(latePipeClose.cleanupStatus, 'callback-completed');

    const unconfirmedReader = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt()),
      pipeCaptureFactorySource: `{
        param($name, $stream, $limit, $retain)
        if ($name -ceq 'stdout') {
          $script:blockingStream = [HmsDiagnosticTestBlockingStream]::new($false)
          $script:blockingCapture = [HmsDiagnosticPipeCapture]::Start($script:blockingStream, $limit, $retain)
          return $script:blockingCapture
        }
        return [HmsDiagnosticPipeCapture]::Start($stream, $limit, $retain)
      }`,
      pipeCaptureAfterSource: '$script:blockingStream.Release(); $null = $script:blockingCapture.ReaderTask.Wait(1000)',
    });
    assert.equal(unconfirmedReader.processExitConfirmed, true);
    assert.equal(unconfirmedReader.processTreeExitConfirmed, true);
    assert.equal(unconfirmedReader.stdoutReaderStarted, true);
    assert.equal(unconfirmedReader.stdoutReaderCancellationRequested, true);
    assert.equal(unconfirmedReader.stdoutReaderCompleted, false);
    assert.equal(unconfirmedReader.stdoutReaderTaskCompleted, false);
    assert.equal(unconfirmedReader.stdoutReaderLoopExited, false);
    assert.equal(unconfirmedReader.stdoutReaderWaitConfirmed, false);
    assert.equal(unconfirmedReader.postReleaseReaderTaskCompleted, true);
    assert.equal(unconfirmedReader.stdioCloseConfirmed, false);
    assert.equal(unconfirmedReader.stdioReadersCompleted, false);
    assert.equal(unconfirmedReader.cleanupWasCalled, false);
    assert.equal(unconfirmedReader.cleanupStatus, 'blocked-stdout-reader-unresolved');
  });
});

test('receipt schema rejects unknown properties and cleanup requires direct plus nested exit evidence', { skip: !isWindows }, () => {
  withFixture((fixture) => {
    const unexpected = invokeLauncher({ fixture, source: nodeReceiptSource({ ...validWorkerReceipt(), patientId: 'synthetic-private-id' }) });
    assert.equal(unexpected.failure.category, 'receipt-invalid-schema');
    assert.equal(unexpected.receiptStatus, 'invalid');
    assert.equal(unexpected.report, null);
    assert.equal(unexpected.cleanupWasCalled, false);
    assert.doesNotMatch(JSON.stringify(unexpected), /synthetic-private-id/);

    const startupFailure = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({
        outcome: 'worker-exit-failed', stage: 'worker-start', readyAcknowledged: false,
        startupFailureObserved: true, workerExitFailureObserved: true,
        startupErrorMessageReceived: true,
        startupFailureSummaryStatus: 'valid',
        shutdownRequested: false, shutdownAcknowledged: false,
        workerChildExitCode: 1,
        startupFailureDiagnostics: {
          errorName: 'Error', errorCode: 'ENOENT', sourceCategory: 'filesystem',
          resourceCategory: 'unknown', phase: 'startup', childExitCode: 1,
          childExitSignal: null, readyAcknowledged: false,
        },
        workerOutputDiagnostics: {
          available: true, phase: 'shutdown', eventCount: 1, droppedEventCount: 0, truncated: false,
          events: [{
            phase: 'startup', phaseMeaning: 'worker-lifecycle', stream: 'stderr',
            observedAt: '2026-11-03T19:47:02.585Z', category: 'filesystem-output',
            classificationBasis: 'bounded-output-pattern', errorName: 'Error', errorCode: 'ENOENT',
            sourceCategory: 'filesystem', resourceCategory: 'unknown', requestCorrelation: 'unknown',
            sourceLabels: ['next-dev-server'],
          }],
        },
      }), { exitCode: 1 }),
    });
    assert.equal(startupFailure.failure.category, 'child-exit-nonzero');
    assert.deepEqual(startupFailure.report.startupFailureDiagnostics, {
      errorName: 'Error', errorCode: 'ENOENT', sourceCategory: 'filesystem',
      resourceCategory: 'unknown', phase: 'startup', childExitCode: 1,
      childExitSignal: null, readyAcknowledged: false,
    });
    assert.equal(startupFailure.report.startupErrorMessageReceived, true);
    assert.equal(startupFailure.report.startupFailureSummaryStatus, 'valid');
    assert.deepEqual(startupFailure.report.workerOutputDiagnostics.events[0], {
      phase: 'startup', phaseMeaning: 'worker-lifecycle', stream: 'stderr',
      observedAt: '2026-11-03T19:47:02.585Z', category: 'filesystem-output',
      classificationBasis: 'bounded-output-pattern', errorName: 'Error', errorCode: 'ENOENT',
      sourceCategory: 'filesystem', resourceCategory: 'unknown', requestCorrelation: 'unknown',
      sourceLabels: ['next-dev-server'],
    });
    assert.equal(startupFailure.cleanupWasCalled, false);
    assert.equal(startupFailure.cleanupStatus, 'blocked-worker-exit-unverified');

    const olderSuccessReceipt = validWorkerReceipt();
    delete olderSuccessReceipt.startupErrorMessageReceived;
    delete olderSuccessReceipt.startupFailureSummaryStatus;
    delete olderSuccessReceipt.workerOutputDiagnostics;
    const olderSuccess = invokeLauncher({ fixture, source: nodeReceiptSource(olderSuccessReceipt) });
    assert.equal(olderSuccess.receiptStatus, 'valid');
    assert.equal(olderSuccess.report.startupErrorMessageReceived, null, 'an absent field means unavailable, not no message');
    assert.equal(olderSuccess.report.startupFailureSummaryStatus, 'unavailable', 'legacy omission is normalized to unavailable');
    assert.equal(olderSuccess.report.workerOutputDiagnostics, null);

    const olderFailureReceipt = validWorkerReceipt({
      outcome: 'worker-exit-failed', stage: 'worker-start', readyAcknowledged: false,
      startupFailureObserved: true, workerExitFailureObserved: true,
      shutdownRequested: false, shutdownAcknowledged: false, workerChildExitCode: 1,
      startupFailureDiagnostics: {
        errorName: null, errorCode: null, sourceCategory: 'unknown', resourceCategory: 'unknown',
        phase: 'startup', childExitCode: 1, childExitSignal: null, readyAcknowledged: false,
      },
    });
    delete olderFailureReceipt.startupErrorMessageReceived;
    delete olderFailureReceipt.startupFailureSummaryStatus;
    delete olderFailureReceipt.workerOutputDiagnostics;
    const olderFailure = invokeLauncher({ fixture, source: nodeReceiptSource(olderFailureReceipt, { exitCode: 1 }) });
    assert.equal(olderFailure.failure.category, 'child-exit-nonzero');
    assert.equal(olderFailure.report.startupErrorMessageReceived, null);
    assert.equal(olderFailure.report.startupFailureSummaryStatus, 'unavailable');
    assert.equal(olderFailure.report.workerOutputDiagnostics, null);

    const inferredExit = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({
        outcome: 'worker-exit-failed', stage: 'worker-start', readyAcknowledged: false,
        startupFailureObserved: true, workerExitFailureObserved: true, startupErrorMessageReceived: false,
        startupFailureSummaryStatus: 'unavailable',
        shutdownRequested: false, shutdownAcknowledged: false, workerChildExitCode: 1,
        startupFailureDiagnostics: {
          errorName: null, errorCode: null, sourceCategory: 'unknown', resourceCategory: 'unknown',
          phase: 'startup', childExitCode: 1, childExitSignal: null, readyAcknowledged: false,
        },
      }), { exitCode: 1 }),
    });
    assert.equal(inferredExit.failure.category, 'child-exit-nonzero');
    assert.equal(inferredExit.report.startupFailureObserved, true);
    assert.equal(inferredExit.report.startupErrorMessageReceived, false);
    assert.equal(inferredExit.report.startupFailureSummaryStatus, 'unavailable');
    assert.equal(inferredExit.report.startupFailureDiagnostics.errorCode, null);

    const allUnknownSummary = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({
        outcome: 'worker-exit-failed', stage: 'worker-start', readyAcknowledged: false,
        startupFailureObserved: true, workerExitFailureObserved: true,
        startupErrorMessageReceived: true, startupFailureSummaryStatus: 'valid',
        shutdownRequested: false, shutdownAcknowledged: false, workerChildExitCode: 1,
        startupFailureDiagnostics: {
          errorName: null, errorCode: null, sourceCategory: 'unknown', resourceCategory: 'unknown',
          phase: 'startup', childExitCode: 1, childExitSignal: null, readyAcknowledged: false,
        },
      }), { exitCode: 1 }),
    });
    assert.equal(allUnknownSummary.receiptStatus, 'valid');
    assert.equal(allUnknownSummary.report.startupFailureSummaryStatus, 'valid');
    assert.equal(allUnknownSummary.report.startupFailureDiagnostics.errorName, null);
    assert.equal(allUnknownSummary.report.startupFailureDiagnostics.sourceCategory, 'unknown');

    const malformedStartupSummary = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({
        outcome: 'worker-exit-failed', stage: 'worker-start', readyAcknowledged: false,
        startupFailureObserved: true, workerExitFailureObserved: true,
        startupErrorMessageReceived: true, startupFailureSummaryStatus: 'missing-or-malformed',
        shutdownRequested: false, shutdownAcknowledged: false, workerChildExitCode: 1,
        startupFailureDiagnostics: {
          errorName: null, errorCode: null, sourceCategory: 'unknown', resourceCategory: 'unknown',
          phase: 'startup', childExitCode: 1, childExitSignal: null, readyAcknowledged: false,
        },
      }), { exitCode: 1 }),
    });
    assert.equal(malformedStartupSummary.receiptStatus, 'valid');
    assert.equal(malformedStartupSummary.report.startupFailureSummaryStatus, 'missing-or-malformed');

    const malformedSummaryStatus = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({ startupFailureSummaryStatus: 'maybe' })),
    });
    assert.equal(malformedSummaryStatus.failure.category, 'receipt-invalid-schema');
    assert.equal(malformedSummaryStatus.report, null);

    const malformedSummaryStatusType = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({ startupFailureSummaryStatus: true })),
    });
    assert.equal(malformedSummaryStatusType.failure.category, 'receipt-invalid-schema');
    assert.equal(malformedSummaryStatusType.report, null);

    const contradictoryValidStatus = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({ startupFailureSummaryStatus: 'valid' })),
    });
    assert.equal(contradictoryValidStatus.failure.category, 'receipt-invalid-semantics');
    assert.equal(contradictoryValidStatus.report, null);

    const unsafeOutput = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({
        workerOutputDiagnostics: {
          available: true, phase: 'startup', eventCount: 1, droppedEventCount: 0, truncated: false,
          events: [{
            phase: 'startup', phaseMeaning: 'worker-lifecycle', stream: 'stderr', observedAt: null,
            category: 'runtime-output', classificationBasis: 'bounded-output-pattern', errorName: null,
            errorCode: null, sourceCategory: 'unknown', resourceCategory: 'unknown',
            requestCorrelation: 'unknown', sourceLabels: [], rawLine: 'private path token=secret',
          }],
        },
      })),
    });
    assert.equal(unsafeOutput.failure.category, 'receipt-invalid-schema');
    assert.equal(unsafeOutput.report, null);
    assert.doesNotMatch(JSON.stringify(unsafeOutput), /private path|token=secret/);

    const malformedMessageFlag = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({ startupErrorMessageReceived: 'yes' })),
    });
    assert.equal(malformedMessageFlag.failure.category, 'receipt-invalid-schema');
    assert.equal(malformedMessageFlag.report, null);

    const unexpectedNested = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({
        outcome: 'startup-failed',
        stage: 'worker-start',
        readyAcknowledged: false,
        startupFailureDiagnostics: {
          errorName: 'Error', errorCode: 'ENOENT', sourceCategory: 'filesystem',
          resourceCategory: 'unknown', phase: 'startup', childExitCode: 1,
          childExitSignal: null, readyAcknowledged: false,
          rawMessage: 'synthetic path patient-id token=value',
        },
      })),
    });
    assert.equal(unexpectedNested.failure.category, 'receipt-invalid-schema');
    assert.equal(unexpectedNested.report, null);
    assert.equal(unexpectedNested.cleanupWasCalled, false);
    assert.doesNotMatch(JSON.stringify(unexpectedNested), /synthetic path|patient-id|token=value/);

    const noNestedExit = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt({
        outcome: 'worker-exit-unconfirmed', stage: 'worker-stop', readyAcknowledged: false,
        shutdownFailureObserved: true, shutdownOperationRejected: true,
        shutdownAcknowledged: false, workerChildExitConfirmed: false,
        workerChildExitCode: null, workerStdioCloseWaitStatus: 'timed-out',
      })),
    });
    assert.equal(noNestedExit.failure.category, 'worker-exit-unconfirmed');
    assert.equal(noNestedExit.cleanupWasCalled, false);
    assert.equal(noNestedExit.cleanupStatus, 'blocked-worker-exit-unverified');

    assert.equal(noNestedExit.directUnconfirmedCleanupEligible, false);
    assert.equal(noNestedExit.treeUnconfirmedCleanupEligible, false);
    assert.equal(noNestedExit.missingWorkerExitCleanupEligible, false);
    assert.equal(noNestedExit.validNestedExitCleanupEligible, true);
    assert.equal(noNestedExit.directUnconfirmedCleanupStatus, 'blocked-process-exit-unconfirmed');
    assert.equal(noNestedExit.treeUnconfirmedCleanupStatus, 'blocked-process-tree-exit-unconfirmed');
    assert.equal(noNestedExit.missingWorkerExitCleanupStatus, 'blocked-worker-exit-unverified');
    assert.equal(noNestedExit.validNestedExitCleanupStatus, null);
    assert.equal(noNestedExit.missingWorkerStdioCleanupEligible, false);
    assert.equal(noNestedExit.timedOutWorkerStdioCleanupEligible, false);
    assert.equal(noNestedExit.missingWorkerStdioCleanupStatus, 'blocked-worker-stdio-close-unconfirmed');
    assert.equal(noNestedExit.timedOutWorkerStdioCleanupStatus, 'blocked-worker-stdio-close-unconfirmed');
    assert.equal(noNestedExit.missingContainmentCleanupEligible, false);
    assert.equal(noNestedExit.missingReaderLoopCleanupEligible, false);
    assert.equal(noNestedExit.missingReaderWaitCleanupEligible, false);
    assert.equal(noNestedExit.fixtureExistsAfterCleanup, true);
  });
  const matrix = lifecycleReceiptCases();
  const matrixResults = validateReceiptMatrix(matrix.cases);
  assert.equal(matrixResults.length, matrix.cases.length);
  for (const result of matrixResults) {
    assert.equal(result.valid, matrix.expectedValid.has(result.name), `unexpected semantic validation result for ${result.name}`);
  }
});

test('cleanup failure remains separate and does not overwrite the original nonzero-exit failure', { skip: !isWindows }, () => {
  withFixture((fixture) => {
    const result = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt(), { exitCode: 7 }),
      cleanupFailure: true,
    });
    assert.equal(result.failure.stage, 'process-wait');
    assert.equal(result.failure.category, 'child-exit-nonzero');
    assert.equal(result.cleanupFailure.stage, 'cleanup');
    assert.equal(result.cleanupFailure.category, 'cleanup-failed');
    assert.equal(result.cleanupStatus, 'callback-failed');
    assert.equal(result.cleanupWasCalled, true);
    assert.equal(result.fixtureExistsAfterCleanup, true);
    assert.doesNotMatch(JSON.stringify(result), /synthetic secret path|not-for-output|token=/i);

    const blockedCleanup = invokeLauncher({
      fixture,
      source: nodeReceiptSource(validWorkerReceipt()),
      cleanupBlocked: true,
    });
    assert.equal(blockedCleanup.failure.stage, 'cleanup');
    assert.equal(blockedCleanup.failure.category, 'cleanup-race-safe-delete-unavailable');
    assert.equal(blockedCleanup.cleanupStatus, 'blocked-race-safe-delete-unavailable');
    assert.equal(blockedCleanup.cleanupWasCalled, true);
    assert.equal(blockedCleanup.fixtureExistsAfterCleanup, true);
  });
});
