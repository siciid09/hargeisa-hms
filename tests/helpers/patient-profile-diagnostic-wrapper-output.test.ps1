$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'patient-profile-diagnostic-wrapper-output.ps1')
$wrapperSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'patient-profile-isolated-worker-wrapper.ps1') -Raw
$classifierSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'patient-profile-diagnostic-wrapper-output.ps1') -Raw

function Assert-HmsEqual($Actual, $Expected, [string]$Name) {
    if ($Actual -cne $Expected) { throw "FAIL: $Name" }
}

function Get-HmsWrapperResult(
    [bool]$Started, $ExitCode, [string[]]$OutLines, [string[]]$ErrLines,
    [string]$ChildWaitStatus = 'confirmed', [string]$StdoutDrainStatus = 'confirmed', [string]$StderrDrainStatus = 'confirmed'
) {
    $out = New-HmsPatientProfileOutputCapture -Stream stdout
    $err = New-HmsPatientProfileOutputCapture -Stream stderr
    foreach ($line in $OutLines) { Add-HmsPatientProfileOutputLine -Capture $out -Line $line }
    foreach ($line in $ErrLines) { Add-HmsPatientProfileOutputLine -Capture $err -Line $line }
    $out.streamClosed = $Started -and $StdoutDrainStatus -ceq 'confirmed'
    $err.streamClosed = $Started -and $StderrDrainStatus -ceq 'confirmed'
    Resolve-HmsPatientProfileWrapperResult -InvocationStarted $Started -ProcessExitConfirmed ($Started -and $ChildWaitStatus -ceq 'confirmed') `
        -ExitCode $ExitCode -Stdout $out -Stderr $err -ChildWaitStatus $(if ($Started) { $ChildWaitStatus } else { 'not-started' }) `
        -StdoutDrainStatus $(if ($Started) { $StdoutDrainStatus } else { 'not-started' }) -StderrDrainStatus $(if ($Started) { $StderrDrainStatus } else { 'not-started' })
}

$beforeReceipt = Get-HmsWrapperResult $true 1 @('progress token=synthetic-private') @('synthetic stderr path C:\private\x')
Assert-HmsEqual $beforeReceipt.status 'script-failure-without-receipt' 'script failure without receipt classification'
Assert-HmsEqual $beforeReceipt.stdout.lineCount 1 'stdout line count'
Assert-HmsEqual $beforeReceipt.stderr.lineCount 1 'stderr line count'
if ($beforeReceipt.stdout.bytes -eq $beforeReceipt.stderr.bytes) { throw 'FAIL: stdout/stderr accounting was conflated' }
Assert-HmsEqual ($beforeReceipt.diagnosticReceipt -eq $null) $true 'missing receipt is null'
if ((ConvertTo-Json $beforeReceipt -Depth 12 -Compress) -match 'synthetic-private|C:\\private|synthetic stderr') { throw 'FAIL: raw output leaked' }

$initializationReceipt = [ordered]@{
    outcome = 'failed'; stage = 'initialization'; failureCategory = 'initialization-failed'; launcher = $null
    fixtureCleanup = 'not-started'; fixtureOwnership = $null
} | ConvertTo-Json -Compress
$initResult = Get-HmsWrapperResult $true 1 @($initializationReceipt) @()
Assert-HmsEqual $initResult.status 'valid-receipt' 'initialization failure receipt accepted'
Assert-HmsEqual $initResult.diagnosticReceipt.stage 'initialization' 'initialization stage retained'
Assert-HmsEqual $initResult.diagnosticReceipt.failureCategory 'initialization-failed' 'safe initialization category retained'
Assert-HmsEqual $initResult.diagnosticReceipt.diagnosticSucceeded $false 'failure outcome remains failed despite valid receipt'

$validReceipt = [ordered]@{
    outcome = 'failed'; stage = 'node-parent'; failureCategory = $null; fixtureCleanup = 'not-started'
    fixtureOwnership = [ordered]@{ runId = '91ccde3957f44dfca21611cfc71b4dd0'; path = 'C:\Synthetic\private-fixture'; rootIdentity = 'C:\Synthetic\private-fixture'; markerValidated = $true; rootIdentityRevalidated = $true; nodeModulesJunctionValidated = $true; nodeModulesJunctionTarget = 'C:\Synthetic\node_modules' }
    launcher = [ordered]@{ parentProcessSucceeded = $false; processStartConfirmed = $true; processExitConfirmed = $true; processTreeExitConfirmed = $true; exitCode = 1; receiptStatus = 'valid'; report = [ordered]@{ startupErrorMessageReceived = $true; startupFailureSummaryStatus = 'valid'; startupFailureDiagnostics = [ordered]@{ errorName = $null; errorCode = $null; sourceCategory = 'unknown'; resourceCategory = 'unknown' }; workerOutputDiagnostics = [ordered]@{ available = $true; phase = 'request'; eventCount = 1; droppedEventCount = 0; truncated = $false; events = @([ordered]@{ phase = 'request'; phaseMeaning = 'worker-lifecycle'; stream = 'stderr'; observedAt = '2026-11-04T08:00:00.000Z'; category = 'filesystem-output'; classificationBasis = 'bounded-output-pattern'; errorName = 'Error'; errorCode = 'ENOENT'; sourceCategory = 'filesystem'; resourceCategory = 'unknown'; requestCorrelation = 'temporal-overlap'; sourceLabels = @('patient-profile') }) } } }
} | ConvertTo-Json -Depth 8 -Compress
$validResult = Get-HmsWrapperResult $true 1 @('non-json progress', $validReceipt) @()
Assert-HmsEqual $validResult.status 'valid-receipt' 'valid receipt recognized'
Assert-HmsEqual $validResult.scriptExitStatus 'failed' 'valid receipt does not mask nonzero script exit'
Assert-HmsEqual $validResult.diagnosticReceipt.launcher.report.startupFailureSummaryStatus 'valid' 'summary status propagated'
Assert-HmsEqual $validResult.diagnosticReceipt.launcher.report.workerOutputDiagnostics.events[0].stream 'stderr' 'safe worker stream detail preserved'
Assert-HmsEqual $validResult.diagnosticReceipt.launcher.report.workerOutputDiagnostics.events[0].requestCorrelation 'temporal-overlap' 'correlation remains temporal only'
Assert-HmsEqual $validResult.diagnosticReceipt.fixtureOwnership.path '[redacted]' 'fixture path redacted'
Assert-HmsEqual $validResult.diagnosticReceipt.diagnosticSucceeded $false 'valid receipt does not imply diagnostic success'
if ((ConvertTo-Json $validResult -Depth 12 -Compress) -match 'C:\\Synthetic\\') { throw 'FAIL: fixture path or identity value leaked' }
$unclosedOut = New-HmsPatientProfileOutputCapture -Stream stdout
$unclosedErr = New-HmsPatientProfileOutputCapture -Stream stderr
Add-HmsPatientProfileOutputLine -Capture $unclosedOut -Line $validReceipt
$unclosedResult = Resolve-HmsPatientProfileWrapperResult -InvocationStarted $true -ProcessExitConfirmed $true -ExitCode 0 -Stdout $unclosedOut -Stderr $unclosedErr
Assert-HmsEqual $unclosedResult.status 'stdio-close-unconfirmed' 'receipt is not accepted before both streams close'

$legacy = $validReceipt | ConvertFrom-Json
$legacy.launcher.report.PSObject.Properties.Remove('startupFailureSummaryStatus')
$legacyText = ConvertTo-Json -InputObject $legacy -Depth 8 -Compress
$legacyResult = Get-HmsWrapperResult $true 1 @($legacyText) @()
Assert-HmsEqual $legacyResult.status 'valid-receipt' 'legacy receipt accepted'
Assert-HmsEqual $legacyResult.diagnosticReceipt.launcher.report.startupFailureSummaryStatus 'unavailable' 'legacy summary status normalized'

$invalid = Get-HmsWrapperResult $true 1 @('{"outcome":"failed","secretPath":"C:\private\broken"}') @()
Assert-HmsEqual $invalid.status 'invalid-receipt' 'malformed receipt rejected'
if ((ConvertTo-Json $invalid -Depth 12 -Compress) -match 'private|secretPath') { throw 'FAIL: invalid receipt content leaked' }
$unknownProperty = [ordered]@{ outcome = 'failed'; stage = 'initialization'; failureCategory = 'initialization-failed'; launcher = $null; fixtureCleanup = 'not-started'; fixtureOwnership = $null; leaked = 'synthetic-token' } | ConvertTo-Json -Compress
$unknownPropertyResult = Get-HmsWrapperResult $true 1 @($unknownProperty) @()
Assert-HmsEqual $unknownPropertyResult.status 'invalid-receipt' 'unexpected receipt property rejected'
if ((ConvertTo-Json $unknownPropertyResult -Depth 12 -Compress) -match 'synthetic-token|leaked') { throw 'FAIL: unexpected property leaked' }
$badSummary = $validReceipt | ConvertFrom-Json
$badSummary.launcher.report.startupFailureSummaryStatus = 'guess'
$badSummaryResult = Get-HmsWrapperResult $true 1 @((ConvertTo-Json -InputObject $badSummary -Depth 8 -Compress)) @()
Assert-HmsEqual $badSummaryResult.status 'invalid-receipt' 'invalid startup summary status rejected'

$unrecognized = Get-HmsWrapperResult $true 0 @('ordinary progress') @()
Assert-HmsEqual $unrecognized.status 'receipt-not-recognized' 'unrecognized output distinguished'

$oversized = New-HmsPatientProfileOutputCapture -Stream stdout
Add-HmsPatientProfileOutputLine -Capture $oversized -Line ('{' + ('x' * 65536) + '}')
$emptyErrors = New-HmsPatientProfileOutputCapture -Stream stderr
$oversized.streamClosed = $true
$emptyErrors.streamClosed = $true
$oversizedResult = Resolve-HmsPatientProfileWrapperResult -InvocationStarted $true -ProcessExitConfirmed $true -ExitCode 0 -Stdout $oversized -Stderr $emptyErrors
Assert-HmsEqual $oversizedResult.status 'invalid-receipt' 'oversized output rejected'
Assert-HmsEqual $oversizedResult.stdout.limitExceeded $true 'stdout byte limit enforced'
if ((ConvertTo-Json $oversizedResult -Depth 12 -Compress) -match 'x{100}') { throw 'FAIL: oversized output retained' }
$receiptOversized = New-HmsPatientProfileOutputCapture -Stream stdout
$receiptOversized.byteLimit = 100000
Add-HmsPatientProfileOutputLine -Capture $receiptOversized -Line ('{' + ('r' * 65540) + '}')
Assert-HmsEqual $receiptOversized.limitExceeded $false 'synthetic receipt remains below stdout limit'
Assert-HmsEqual $receiptOversized.invalidCandidateCount 1 'receipt-specific size limit rejects oversized candidate'
if ($receiptOversized.validReceipts.Count -ne 0) { throw 'FAIL: oversized receipt was parsed' }
$stderrOverflow = Get-HmsWrapperResult $true 1 @($validReceipt) @(('z' * 16384))
Assert-HmsEqual $stderrOverflow.status 'valid-receipt' 'stderr truncation does not corrupt valid stdout receipt'
Assert-HmsEqual $stderrOverflow.stderr.limitExceeded $true 'stderr byte limit enforced independently'
if ((ConvertTo-Json $stderrOverflow -Depth 12 -Compress) -match 'z{100}') { throw 'FAIL: oversized stderr retained' }

$startFailure = Resolve-HmsPatientProfileWrapperResult -InvocationStarted $false -ProcessExitConfirmed $false -ExitCode $null -Stdout (New-HmsPatientProfileOutputCapture stdout) -Stderr (New-HmsPatientProfileOutputCapture stderr) -InvocationErrorName Win32Exception -InvocationErrorCode WIN32_FILE_NOT_FOUND
Assert-HmsEqual $startFailure.status 'powershell-invocation-failed' 'invocation failure distinguished'
Assert-HmsEqual $startFailure.invocationErrorCode 'WIN32_FILE_NOT_FOUND' 'safe invocation code retained'
$successfulReceipt = [ordered]@{
    outcome = 'succeeded'; stage = 'node-parent'; failureCategory = $null; launcher = $null
    fixtureCleanup = 'confirmed-removed'; fixtureOwnership = $null
} | ConvertTo-Json -Compress
$zeroExit = Get-HmsWrapperResult $true 0 @($successfulReceipt) @()
Assert-HmsEqual $zeroExit.status 'valid-receipt' 'valid receipt with zero exit recognized'
Assert-HmsEqual $zeroExit.scriptExitStatus 'succeeded' 'zero child exit recorded'
Assert-HmsEqual $zeroExit.diagnosticReceipt.diagnosticSucceeded $true 'zero exit allows only a successful receipt'
Assert-HmsEqual $zeroExit.stdoutDrainStatus 'confirmed' 'normal exit confirms stdout drain'
Assert-HmsEqual $zeroExit.stderrDrainStatus 'confirmed' 'normal exit confirms stderr drain'
$nonzeroExit = Get-HmsWrapperResult $true 7 @($successfulReceipt) @()
Assert-HmsEqual $nonzeroExit.status 'valid-receipt' 'valid receipt with nonzero exit retained as evidence'
Assert-HmsEqual $nonzeroExit.scriptExitStatus 'failed' 'nonzero child exit remains failure'
Assert-HmsEqual $nonzeroExit.diagnosticReceipt.diagnosticSucceeded $false 'nonzero child exit cannot be diagnostic success'

$childTimeout = Get-HmsWrapperResult $true $null @($successfulReceipt) @() 'timed-out' 'timed-out' 'timed-out'
Assert-HmsEqual $childTimeout.status 'child-timeout' 'child timeout has explicit classification'
Assert-HmsEqual $childTimeout.failureStage 'child-wait' 'child timeout stage retained'
Assert-HmsEqual $childTimeout.diagnosticReceipt $null 'timeout cannot accept a valid receipt as success'
Assert-HmsEqual $childTimeout.fixtureDisposition 'unconfirmed' 'timed out child leaves fixture disposition unconfirmed'
Assert-HmsEqual $childTimeout.stdoutDrainStatus 'timed-out' 'stdout timeout retained separately'
Assert-HmsEqual $childTimeout.stderrDrainStatus 'timed-out' 'stderr timeout retained separately'

$stdoutDrainTimeout = Get-HmsWrapperResult $true 0 @($initializationReceipt) @() 'confirmed' 'timed-out' 'confirmed'
Assert-HmsEqual $stdoutDrainTimeout.status 'stream-drain-incomplete' 'stdout drain timeout blocks receipt acceptance'
Assert-HmsEqual $stdoutDrainTimeout.stdoutDrainStatus 'timed-out' 'stdout drain timeout explicit'
Assert-HmsEqual $stdoutDrainTimeout.stderrDrainStatus 'confirmed' 'stderr drain result independent'
Assert-HmsEqual $stdoutDrainTimeout.fixtureDisposition 'unconfirmed' 'incomplete stdout drain leaves fixture disposition unconfirmed'
$stderrDrainTimeout = Get-HmsWrapperResult $true 0 @($initializationReceipt) @() 'confirmed' 'confirmed' 'timed-out'
Assert-HmsEqual $stderrDrainTimeout.status 'stream-drain-incomplete' 'stderr drain timeout blocks receipt acceptance'
Assert-HmsEqual $stderrDrainTimeout.stderrDrainStatus 'timed-out' 'stderr drain timeout explicit'

$unclosedCapture = New-HmsPatientProfileOutputCapture -Stream stdout
Assert-HmsEqual (Wait-HmsPatientProfileStreamDrainBounded -Capture $unclosedCapture -TimeoutMilliseconds 20) 'timed-out' 'stream drain wait is bounded'
$closedCapture = New-HmsPatientProfileOutputCapture -Stream stderr
$closedCapture.streamClosed = $true
Assert-HmsEqual (Wait-HmsPatientProfileStreamDrainBounded -Capture $closedCapture -TimeoutMilliseconds 20) 'confirmed' 'closed stream is confirmed immediately'

$fakeExitedProcess = [pscustomobject]@{ HasExited = $true; ExitCode = 0; lastWaitMilliseconds = $null }
$fakeExitedProcess | Add-Member ScriptMethod WaitForExit { param($milliseconds) $this.lastWaitMilliseconds = $milliseconds; return $this.HasExited }
$exitWatch = [System.Diagnostics.Stopwatch]::StartNew()
Assert-HmsEqual (Wait-HmsPatientProfileChildExitBounded -Process $fakeExitedProcess -Stopwatch $exitWatch -TimeoutMilliseconds 1000) 'confirmed' 'bounded child wait confirms exit'
if ($null -eq $fakeExitedProcess.lastWaitMilliseconds -or $fakeExitedProcess.lastWaitMilliseconds -gt 1000) { throw 'FAIL: process wait was not bounded by its deadline' }
$fakeRunningProcess = [pscustomobject]@{ HasExited = $false; ExitCode = $null; lastWaitMilliseconds = $null }
$fakeRunningProcess | Add-Member ScriptMethod WaitForExit { param($milliseconds) $this.lastWaitMilliseconds = $milliseconds; Start-Sleep -Milliseconds $milliseconds; return $false }
$timeoutWatch = [System.Diagnostics.Stopwatch]::StartNew()
Assert-HmsEqual (Wait-HmsPatientProfileChildExitBounded -Process $fakeRunningProcess -Stopwatch $timeoutWatch -TimeoutMilliseconds 20) 'timed-out' 'bounded child wait classifies timeout'
if ($fakeRunningProcess.lastWaitMilliseconds -gt 20) { throw 'FAIL: child wait exceeded its supplied bound' }

$script:HmsPatientProfileWrapperLimits.childExitMilliseconds = 20
$script:HmsPatientProfileWrapperLimits.streamDrainMilliseconds = 20
$finallyStdout = New-HmsPatientProfileOutputCapture -Stream stdout
$finallyStderr = New-HmsPatientProfileOutputCapture -Stream stderr
$finallyProcess = [pscustomobject]@{ HasExited = $false; ExitCode = $null; lastWaitMilliseconds = $null }
$finallyProcess | Add-Member ScriptMethod WaitForExit { param($milliseconds) $this.lastWaitMilliseconds = $milliseconds; Start-Sleep -Milliseconds $milliseconds; return $false }
$finallyCompletion = Complete-HmsPatientProfileWrapperWaits -Process $finallyProcess -ProcessStarted $true `
    -Stopwatch ([System.Diagnostics.Stopwatch]::StartNew()) -StdoutCapture $finallyStdout -StderrCapture $finallyStderr
Assert-HmsEqual $finallyCompletion.childWaitStatus 'timed-out' 'finally child timeout remains explicit'
Assert-HmsEqual $finallyCompletion.processExitConfirmed $false 'finally timeout does not claim child exit'
Assert-HmsEqual $finallyCompletion.stdoutDrainStatus 'timed-out' 'finally stdout drain is bounded'
Assert-HmsEqual $finallyCompletion.stderrDrainStatus 'timed-out' 'finally stderr drain is bounded independently'
$finallyResult = Resolve-HmsPatientProfileWrapperResult -InvocationStarted $true `
    -ProcessExitConfirmed $finallyCompletion.processExitConfirmed -ExitCode $finallyCompletion.exitCode `
    -Stdout $finallyStdout -Stderr $finallyStderr -ChildWaitStatus $finallyCompletion.childWaitStatus `
    -StdoutDrainStatus $finallyCompletion.stdoutDrainStatus -StderrDrainStatus $finallyCompletion.stderrDrainStatus
Assert-HmsEqual $finallyResult.status 'child-timeout' 'finally timeout is not reclassified as success or missing receipt'
Assert-HmsEqual $finallyResult.fixtureDisposition 'unconfirmed' 'finally timeout keeps fixture disposition unconfirmed'

$missingDeadlineStdout = New-HmsPatientProfileOutputCapture -Stream stdout
$missingDeadlineStderr = New-HmsPatientProfileOutputCapture -Stream stderr
Add-HmsPatientProfileOutputLine -Capture $missingDeadlineStdout -Line $successfulReceipt
$missingDeadlineStdout.streamClosed = $true
$missingDeadlineStderr.streamClosed = $true
$missingDeadlineProcess = [pscustomobject]@{ HasExited = $true; ExitCode = 0; waitCalls = 0 }
$missingDeadlineProcess | Add-Member ScriptMethod WaitForExit { param($milliseconds) $this.waitCalls++; return $this.HasExited }
$missingDeadlineCompletion = Complete-HmsPatientProfileWrapperWaits -Process $missingDeadlineProcess -ProcessStarted $true `
    -Stopwatch $null -StdoutCapture $missingDeadlineStdout -StderrCapture $missingDeadlineStderr
Assert-HmsEqual $missingDeadlineCompletion.childWaitStatus 'unconfirmed' 'missing child deadline is explicit and unconfirmed'
Assert-HmsEqual $missingDeadlineCompletion.processExitConfirmed $false 'missing child deadline cannot confirm exit'
Assert-HmsEqual $missingDeadlineCompletion.exitCode $null 'missing child deadline cannot report an exit code'
Assert-HmsEqual $missingDeadlineProcess.waitCalls 0 'missing child deadline does not start a new process wait'
$missingDeadlineResult = Resolve-HmsPatientProfileWrapperResult -InvocationStarted $true `
    -ProcessExitConfirmed $missingDeadlineCompletion.processExitConfirmed -ExitCode $missingDeadlineCompletion.exitCode `
    -Stdout $missingDeadlineStdout -Stderr $missingDeadlineStderr -ChildWaitStatus $missingDeadlineCompletion.childWaitStatus `
    -StdoutDrainStatus $missingDeadlineCompletion.stdoutDrainStatus -StderrDrainStatus $missingDeadlineCompletion.stderrDrainStatus
Assert-HmsEqual $missingDeadlineResult.status 'powershell-exit-unconfirmed' 'missing child deadline cannot report success'
Assert-HmsEqual $missingDeadlineResult.fixtureDisposition 'unconfirmed' 'missing child deadline retains fixture disposition'
Assert-HmsEqual $missingDeadlineResult.diagnosticReceipt $null 'missing child deadline cannot accept a success receipt'
$script:HmsPatientProfileWrapperLimits.childExitMilliseconds = 120000
$script:HmsPatientProfileWrapperLimits.streamDrainMilliseconds = 3000

$retainedReceipt = $initializationReceipt | ConvertFrom-Json
$retainedReceipt.outcome = 'diagnostic-failed-fixture-retained'
$retainedReceipt.fixtureCleanup = 'retained-pending-manual-cleanup'
$retainedResult = Get-HmsWrapperResult $true 1 @((ConvertTo-Json -InputObject $retainedReceipt -Compress)) @()
Assert-HmsEqual $retainedResult.fixtureDisposition 'child-reported' 'valid child retention receipt is surfaced as child-reported'
Assert-HmsEqual $retainedResult.diagnosticReceipt.fixtureCleanup 'retained-pending-manual-cleanup' 'retained fixture status preserved'

$finallyBlock = [regex]::Match($wrapperSource, '(?s)\} finally \{(.*?)\n\}')
if (-not $finallyBlock.Success -or $finallyBlock.Groups[1].Value -notmatch 'Complete-HmsPatientProfileWrapperWaits' -or
    $classifierSource -notmatch 'Wait-HmsPatientProfileChildExitBounded' -or
    $classifierSource -notmatch 'Wait-HmsPatientProfileStreamDrainBounded' -or $wrapperSource -match '\.WaitForExit\s*\(\s*\)') {
    throw 'FAIL: wrapper finally path contains an unbounded wait or omits bounded completion checks'
}
if ($wrapperSource -match '\$process\.Kill\s*\(' -or $wrapperSource -notmatch '\$processExitConfirmed -and \$stdoutDrainStatus -ceq ''confirmed'' -and \$stderrDrainStatus -ceq ''confirmed''') {
    throw 'FAIL: wrapper terminates an unowned child or disposes before confirmed exit and both stream drains'
}
if ($classifierSource -notmatch 'childExitMilliseconds = 120000' -or $classifierSource -notmatch 'streamDrainMilliseconds = 3000') {
    throw 'FAIL: wrapper wait bounds are missing or changed'
}
if ($wrapperSource -notmatch "if \(\`$RetainFixture\) \{ \`$invokeSource \+= ' -RetainFixture' \}") {
    throw 'FAIL: wrapper no longer forwards retained-fixture mode'
}
if ($wrapperSource -notmatch '\$summary\.status -cne ''valid-receipt''' -or $wrapperSource -notmatch '\$summary\.scriptExitStatus -cne ''succeeded''' -or $wrapperSource -notmatch 'diagnosticReceipt\.diagnosticSucceeded') {
    throw 'FAIL: wrapper can report success for a failed receipt or nonzero child exit'
}

'PASS: Patient Profile wrapper output classifier (bounded waits and receipt scenarios)'
