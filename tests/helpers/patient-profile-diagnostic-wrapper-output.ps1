$script:HmsPatientProfileWrapperLimits = [ordered]@{
    stdoutBytes = 64KB
    stderrBytes = 16KB
    receiptBytes = 64KB
    childExitMilliseconds = 120000
    streamDrainMilliseconds = 3000
}

function Wait-HmsPatientProfileChildExitBounded {
    param(
        [Parameter(Mandatory = $true)]$Process,
        [Parameter(Mandatory = $true)][System.Diagnostics.Stopwatch]$Stopwatch,
        [Parameter(Mandatory = $true)][ValidateRange(1, 3600000)][int]$TimeoutMilliseconds
    )

    try {
        $remaining = [Math]::Max(0, $TimeoutMilliseconds - [int]$Stopwatch.ElapsedMilliseconds)
        $waitReturned = $Process.WaitForExit([int]$remaining)
        if ($waitReturned -and $Process.HasExited) { return 'confirmed' }
        if (-not $waitReturned) { return 'timed-out' }
        if ($Stopwatch.ElapsedMilliseconds -ge $TimeoutMilliseconds) { return 'timed-out' }
        return 'unconfirmed'
    } catch {
        return 'failed'
    }
}

function Wait-HmsPatientProfileStreamDrainBounded {
    param(
        [Parameter(Mandatory = $true)]$Capture,
        [Parameter(Mandatory = $true)][ValidateRange(1, 60000)][int]$TimeoutMilliseconds
    )

    if ($Capture.streamClosed -eq $true) { return 'confirmed' }
    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        while (-not $Capture.streamClosed) {
            $remaining = $TimeoutMilliseconds - [int]$stopwatch.ElapsedMilliseconds
            if ($remaining -le 0) { return 'timed-out' }
            Start-Sleep -Milliseconds ([Math]::Min(10, $remaining))
        }
        return 'confirmed'
    } catch {
        return 'failed'
    }
}

function Complete-HmsPatientProfileWrapperWaits {
    param(
        [Parameter(Mandatory = $true)]$Process,
        [Parameter(Mandatory = $true)][bool]$ProcessStarted,
        [AllowNull()][System.Diagnostics.Stopwatch]$Stopwatch,
        [Parameter(Mandatory = $true)]$StdoutCapture,
        [Parameter(Mandatory = $true)]$StderrCapture,
        [ValidateSet('not-started', 'confirmed', 'timed-out', 'failed', 'unconfirmed')][string]$ChildWaitStatus = 'not-started',
        [ValidateSet('not-started', 'confirmed', 'timed-out', 'failed')][string]$StdoutDrainStatus = 'not-started',
        [ValidateSet('not-started', 'confirmed', 'timed-out', 'failed')][string]$StderrDrainStatus = 'not-started'
    )

    $exitConfirmed = $false
    $exitCode = $null
    if ($ProcessStarted) {
        if ($null -eq $Stopwatch) {
            $ChildWaitStatus = 'unconfirmed'
        } else {
            if ($ChildWaitStatus -ceq 'not-started') {
                $ChildWaitStatus = Wait-HmsPatientProfileChildExitBounded -Process $Process -Stopwatch $Stopwatch `
                    -TimeoutMilliseconds $script:HmsPatientProfileWrapperLimits.childExitMilliseconds
            }
            if ($ChildWaitStatus -ceq 'confirmed') {
                try {
                    $exitConfirmed = $Process.HasExited -eq $true
                    if ($exitConfirmed) { $exitCode = $Process.ExitCode }
                    else { $ChildWaitStatus = 'unconfirmed' }
                } catch {
                    $ChildWaitStatus = 'failed'
                }
            }
        }
        if ($StdoutDrainStatus -ceq 'not-started') {
            $StdoutDrainStatus = Wait-HmsPatientProfileStreamDrainBounded -Capture $StdoutCapture `
                -TimeoutMilliseconds $script:HmsPatientProfileWrapperLimits.streamDrainMilliseconds
        }
        if ($StderrDrainStatus -ceq 'not-started') {
            $StderrDrainStatus = Wait-HmsPatientProfileStreamDrainBounded -Capture $StderrCapture `
                -TimeoutMilliseconds $script:HmsPatientProfileWrapperLimits.streamDrainMilliseconds
        }
    }
    [pscustomobject]@{
        processExitConfirmed = $exitConfirmed
        exitCode = $exitCode
        childWaitStatus = $ChildWaitStatus
        stdoutDrainStatus = $StdoutDrainStatus
        stderrDrainStatus = $StderrDrainStatus
    }
}

function New-HmsPatientProfileOutputCapture {
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet('stdout', 'stderr')]
        [string]$Stream
    )

    [pscustomobject]@{
        stream = $Stream
        byteLimit = if ($Stream -ceq 'stdout') { $script:HmsPatientProfileWrapperLimits.stdoutBytes } else { $script:HmsPatientProfileWrapperLimits.stderrBytes }
        bytes = 0
        bytesCapped = $false
        lineCount = 0
        candidateCount = 0
        invalidCandidateCount = 0
        countersCapped = $false
        limitExceeded = $false
        captureFailed = $false
        streamClosed = $false
        validReceipts = [System.Collections.ArrayList]::new()
    }
}

function ConvertTo-HmsSafePatientProfileDiagnosticReceipt {
    param([Parameter(Mandatory = $true)]$Value)

    if ($null -eq $Value -or $Value -is [System.Array] -or $Value -isnot [System.Management.Automation.PSCustomObject]) {
        return [pscustomobject]@{ valid = $false; receipt = $null }
    }
    $expected = @('outcome', 'stage', 'failureCategory', 'launcher', 'fixtureCleanup', 'fixtureOwnership')
    $actual = @($Value.PSObject.Properties | ForEach-Object { $_.Name })
    if ($actual.Count -ne $expected.Count -or @($actual | Where-Object { $_ -cnotin $expected }).Count -gt 0 -or
        @($expected | Where-Object { $_ -cnotin $actual }).Count -gt 0) {
        return [pscustomobject]@{ valid = $false; receipt = $null }
    }

    $safeOutcomes = @('failed', 'succeeded', 'diagnostic-completed-fixture-retained', 'diagnostic-failed-fixture-retained')
    $safeStages = @('initialization', 'fixture-preparation', 'node-parent', 'receipt-write')
    $safeFailureCategories = @(
        'initialization-failed', 'receipt-write-failed', 'fixture-preparation-failed', 'fixture-owner-marker-unconfirmed', 'launcher-unhandled-failure',
        'script-source-too-large', 'unsafe-fixture-environment', 'invalid-input', 'script-file-write-failed', 'process-start-failed',
        'process-tree-create-failed', 'process-tree-containment-failed', 'process-timeout', 'process-exit-unconfirmed',
        'process-tree-termination-failed', 'process-tree-exit-unconfirmed', 'process-tree-handle-close-failed', 'stdout-limit-exceeded',
        'stderr-limit-exceeded', 'stream-read-failed', 'reader-task-unresolved', 'stdio-drain-timeout', 'report-empty',
        'report-invalid-json', 'report-invalid-shape', 'receipt-too-large', 'receipt-invalid-schema', 'receipt-invalid-semantics',
        'child-exit-nonzero', 'worker-startup-failed', 'worker-readiness-failed', 'worker-shutdown-failed', 'worker-exit-unconfirmed',
        'worker-exit-failed', 'fixture-cleanup-blocked', 'cleanup-race-safe-delete-unavailable', 'cleanup-failed'
    )
    $safeCleanupStatuses = @(
        'not-started', 'not-requested', 'confirmed-removed', 'retained-pending-manual-cleanup', 'orphaned-owner-marker-unconfirmed',
        'failed', 'callback-completed', 'callback-failed', 'blocked-race-safe-delete-unavailable', 'blocked-process-exit-unconfirmed',
        'blocked-process-tree-exit-unconfirmed', 'blocked-process-tree-containment-unconfirmed', 'blocked-process-tree-zero-active-unconfirmed',
        'blocked-process-tree-handle-close-unconfirmed', 'blocked-stdout-reader-unresolved', 'blocked-stderr-reader-unresolved',
        'blocked-stdout-reader-loop-unresolved', 'blocked-stderr-reader-loop-unresolved', 'blocked-stdout-reader-wait-unconfirmed',
        'blocked-stderr-reader-wait-unconfirmed', 'blocked-stdio-close-unconfirmed', 'blocked-worker-stdio-close-unconfirmed',
        'blocked-worker-exit-unverified'
    )
    if ($Value.outcome -isnot [string] -or $Value.outcome -cnotin $safeOutcomes -or
        $Value.stage -isnot [string] -or $Value.stage -cnotin $safeStages -or
        ($null -ne $Value.failureCategory -and ($Value.failureCategory -isnot [string] -or $Value.failureCategory -cnotin $safeFailureCategories)) -or
        $Value.fixtureCleanup -isnot [string] -or $Value.fixtureCleanup -cnotin $safeCleanupStatuses) {
        return [pscustomobject]@{ valid = $false; receipt = $null }
    }

    $safeFixture = $null
    if ($null -ne $Value.fixtureOwnership) {
        if ($Value.fixtureOwnership -isnot [System.Management.Automation.PSCustomObject]) {
            return [pscustomobject]@{ valid = $false; receipt = $null }
        }
        $runId = $Value.fixtureOwnership.runId
        if ($runId -isnot [string] -or $runId -notmatch '^[0-9a-fA-F]{32}$') {
            return [pscustomobject]@{ valid = $false; receipt = $null }
        }
        foreach ($name in @('path', 'rootIdentity', 'markerValidated', 'rootIdentityRevalidated', 'nodeModulesJunctionValidated', 'nodeModulesJunctionTarget')) {
            if (-not $Value.fixtureOwnership.PSObject.Properties[$name]) { return [pscustomobject]@{ valid = $false; receipt = $null } }
        }
        foreach ($name in @('markerValidated', 'rootIdentityRevalidated', 'nodeModulesJunctionValidated')) {
            if ($Value.fixtureOwnership.$name -isnot [bool]) {
                return [pscustomobject]@{ valid = $false; receipt = $null }
            }
        }
        if ($Value.fixtureOwnership.PSObject.Properties['cleanupSucceeded'] -and $Value.fixtureOwnership.cleanupSucceeded -isnot [bool]) {
            return [pscustomobject]@{ valid = $false; receipt = $null }
        }
        $safeFixture = [ordered]@{
            runId = $runId
            path = '[redacted]'
            rootIdentity = '[redacted]'
            markerValidated = $Value.fixtureOwnership.markerValidated -eq $true
            rootIdentityRevalidated = $Value.fixtureOwnership.rootIdentityRevalidated -eq $true
            nodeModulesJunctionValidated = $Value.fixtureOwnership.nodeModulesJunctionValidated -eq $true
            nodeModulesJunctionTarget = '[redacted]'
        }
        if ($Value.fixtureOwnership.PSObject.Properties['cleanupSucceeded']) { $safeFixture.cleanupSucceeded = $Value.fixtureOwnership.cleanupSucceeded }
    }

    $safeLauncher = $null
    if ($null -ne $Value.launcher) {
        if ($Value.launcher -isnot [System.Management.Automation.PSCustomObject]) {
            return [pscustomobject]@{ valid = $false; receipt = $null }
        }
        foreach ($name in @('parentProcessSucceeded', 'processStartConfirmed', 'processExitConfirmed', 'processTreeExitConfirmed')) {
            if (-not $Value.launcher.PSObject.Properties[$name] -or $Value.launcher.$name -isnot [bool]) {
                return [pscustomobject]@{ valid = $false; receipt = $null }
            }
        }
        foreach ($name in @('exitCode', 'receiptStatus', 'report')) {
            if (-not $Value.launcher.PSObject.Properties[$name]) { return [pscustomobject]@{ valid = $false; receipt = $null } }
        }
        if ($Value.launcher.PSObject.Properties['exitCode'] -and $null -ne $Value.launcher.exitCode -and
            ($Value.launcher.exitCode -isnot [int] -and $Value.launcher.exitCode -isnot [long] -or $Value.launcher.exitCode -lt 0 -or $Value.launcher.exitCode -gt 255)) {
            return [pscustomobject]@{ valid = $false; receipt = $null }
        }
        $safeReceiptStatuses = @('not-read', 'valid', 'invalid', 'empty', 'oversized')
        if ($Value.launcher.PSObject.Properties['receiptStatus'] -and
            ($Value.launcher.receiptStatus -isnot [string] -or $Value.launcher.receiptStatus -cnotin $safeReceiptStatuses)) {
            return [pscustomobject]@{ valid = $false; receipt = $null }
        }
        $safeLauncher = [ordered]@{
            parentProcessSucceeded = if ($Value.launcher.PSObject.Properties['parentProcessSucceeded']) { $Value.launcher.parentProcessSucceeded } else { $null }
            processStartConfirmed = if ($Value.launcher.PSObject.Properties['processStartConfirmed']) { $Value.launcher.processStartConfirmed } else { $null }
            processExitConfirmed = if ($Value.launcher.PSObject.Properties['processExitConfirmed']) { $Value.launcher.processExitConfirmed } else { $null }
            processTreeExitConfirmed = if ($Value.launcher.PSObject.Properties['processTreeExitConfirmed']) { $Value.launcher.processTreeExitConfirmed } else { $null }
            exitCode = if ($Value.launcher.PSObject.Properties['exitCode'] -and $null -ne $Value.launcher.exitCode -and $Value.launcher.exitCode -ge 0 -and $Value.launcher.exitCode -le 255) { [int]$Value.launcher.exitCode } else { $null }
            receiptStatus = if ($Value.launcher.PSObject.Properties['receiptStatus']) { $Value.launcher.receiptStatus } else { $null }
            report = $null
        }
        if ($Value.launcher.PSObject.Properties['report'] -and $null -ne $Value.launcher.report) {
            $report = $Value.launcher.report
            if ($report -isnot [System.Management.Automation.PSCustomObject]) {
                return [pscustomobject]@{ valid = $false; receipt = $null }
            }
            $safeReport = [ordered]@{ startupFailureSummaryStatus = 'unavailable' }
            if ($report.PSObject.Properties['startupErrorMessageReceived']) {
                if ($report.startupErrorMessageReceived -isnot [bool]) { return [pscustomobject]@{ valid = $false; receipt = $null } }
                $safeReport.startupErrorMessageReceived = $report.startupErrorMessageReceived
            }
            if ($report.PSObject.Properties['startupFailureSummaryStatus']) {
                if ($report.startupFailureSummaryStatus -isnot [string] -or
                    $report.startupFailureSummaryStatus -cnotin @('valid', 'missing-or-malformed', 'unavailable')) {
                    return [pscustomobject]@{ valid = $false; receipt = $null }
                }
                $safeReport.startupFailureSummaryStatus = $report.startupFailureSummaryStatus
            }
            if ($report.PSObject.Properties['startupFailureDiagnostics'] -and $null -ne $report.startupFailureDiagnostics) {
                $diagnostics = $report.startupFailureDiagnostics
                if ($diagnostics -isnot [System.Management.Automation.PSCustomObject]) { return [pscustomobject]@{ valid = $false; receipt = $null } }
                $names = @('Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'AggregateError', 'InvariantError', 'ChunkLoadError', 'ModuleNotFoundError')
                $codes = @('ENOENT', 'EACCES', 'EPERM', 'EADDRINUSE', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_REQUIRE_ESM', 'ERR_INVALID_MODULE_SPECIFIER', '28P01', '42501', '42P01', '3D000', '08001', '08006')
                $sources = @('module-resolver', 'next-compiler', 'worker', 'filesystem', 'unknown')
                $resources = @('missing-module', 'missing-generated-file', 'missing-directory', 'unknown')
                $signals = @('SIGABRT', 'SIGALRM', 'SIGBREAK', 'SIGBUS', 'SIGCHLD', 'SIGCONT', 'SIGFPE', 'SIGHUP', 'SIGILL', 'SIGINT', 'SIGIO', 'SIGIOT', 'SIGKILL', 'SIGPIPE', 'SIGQUIT', 'SIGSEGV', 'SIGSTOP', 'SIGTERM', 'SIGTRAP', 'SIGTSTP', 'SIGTTIN', 'SIGTTOU', 'SIGURG', 'SIGUSR1', 'SIGUSR2', 'SIGVTALRM', 'SIGWINCH', 'SIGXCPU', 'SIGXFSZ')
                if (($null -ne $diagnostics.errorName -and ($diagnostics.errorName -isnot [string] -or $diagnostics.errorName -cnotin $names)) -or
                    ($null -ne $diagnostics.errorCode -and ($diagnostics.errorCode -isnot [string] -or $diagnostics.errorCode -cnotin $codes)) -or
                    $diagnostics.sourceCategory -isnot [string] -or $diagnostics.sourceCategory -cnotin $sources -or
                    $diagnostics.resourceCategory -isnot [string] -or $diagnostics.resourceCategory -cnotin $resources -or
                    ($diagnostics.PSObject.Properties['phase'] -and $diagnostics.phase -cne 'startup') -or
                    ($diagnostics.PSObject.Properties['childExitCode'] -and $null -ne $diagnostics.childExitCode -and
                        (($diagnostics.childExitCode -isnot [int] -and $diagnostics.childExitCode -isnot [long]) -or $diagnostics.childExitCode -lt 0 -or $diagnostics.childExitCode -gt 255)) -or
                    ($diagnostics.PSObject.Properties['childExitSignal'] -and $null -ne $diagnostics.childExitSignal -and
                        ($diagnostics.childExitSignal -isnot [string] -or $diagnostics.childExitSignal -cnotin $signals)) -or
                    ($diagnostics.PSObject.Properties['readyAcknowledged'] -and $diagnostics.readyAcknowledged -isnot [bool])) {
                    return [pscustomobject]@{ valid = $false; receipt = $null }
                }
                $safeReport.startupFailureDiagnostics = [ordered]@{
                    errorName = $diagnostics.errorName
                    errorCode = $diagnostics.errorCode
                    sourceCategory = $diagnostics.sourceCategory
                    resourceCategory = $diagnostics.resourceCategory
                    phase = 'startup'
                    childExitCode = if ($null -ne $diagnostics.childExitCode) { [int]$diagnostics.childExitCode } else { $null }
                    childExitSignal = $diagnostics.childExitSignal
                    readyAcknowledged = if ($diagnostics.PSObject.Properties['readyAcknowledged']) { $diagnostics.readyAcknowledged } else { $false }
                }
            }
            if ($report.PSObject.Properties['workerOutputDiagnostics'] -and $null -ne $report.workerOutputDiagnostics) {
                $output = $report.workerOutputDiagnostics
                $phases = @('startup', 'request', 'shutdown')
                $categories = @('compiler-output', 'module-resolution-output', 'filesystem-output', 'network-output', 'shutdown-output', 'request-render-output', 'runtime-output')
                $correlations = @('temporal-overlap', 'no-overlap', 'unknown')
                $labels = @('patient-profile', 'patient-profile-page', 'hospital-shell', 'next-dev-server', 'next-base-server', 'next-app-render', 'next-route-module', 'next-turbopack')
                if ($output -isnot [System.Management.Automation.PSCustomObject] -or $output.available -ne $true -or
                    $output.phase -isnot [string] -or $output.phase -cnotin $phases -or $output.events -isnot [array] -or
                    $output.events.Count -gt 8 -or $output.eventCount -isnot [int] -or $output.eventCount -ne $output.events.Count -or
                    $output.droppedEventCount -isnot [int] -or $output.droppedEventCount -lt 0 -or $output.droppedEventCount -gt 9999 -or
                    $output.truncated -isnot [bool]) {
                    return [pscustomobject]@{ valid = $false; receipt = $null }
                }
                $safeEvents = [System.Collections.ArrayList]::new()
                foreach ($event in $output.events) {
                    $observedAtValid = $null -eq $event.observedAt
                    if ($null -ne $event.observedAt -and $event.observedAt -is [string] -and
                        $event.observedAt -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$') {
                        $parsedObservedAt = [DateTimeOffset]::MinValue
                        $observedAtValid = [DateTimeOffset]::TryParse($event.observedAt, [ref]$parsedObservedAt)
                    }
                    if ($event -isnot [System.Management.Automation.PSCustomObject] -or $event.phase -isnot [string] -or $event.phase -cnotin $phases -or
                        $event.stream -isnot [string] -or $event.stream -cnotin @('stdout', 'stderr') -or
                        $event.category -isnot [string] -or $event.category -cnotin $categories -or
                        $event.classificationBasis -cne 'bounded-output-pattern' -or $event.phaseMeaning -cne 'worker-lifecycle' -or
                        ($null -ne $event.errorName -and ($event.errorName -isnot [string] -or $event.errorName -cnotin $names)) -or
                        ($null -ne $event.errorCode -and ($event.errorCode -isnot [string] -or $event.errorCode -cnotin $codes)) -or
                        $event.sourceCategory -isnot [string] -or $event.sourceCategory -cnotin $sources -or
                        $event.resourceCategory -isnot [string] -or $event.resourceCategory -cnotin $resources -or
                        $event.requestCorrelation -isnot [string] -or $event.requestCorrelation -cnotin $correlations -or -not $observedAtValid) {
                        return [pscustomobject]@{ valid = $false; receipt = $null }
                    }
                    if ($event.sourceLabels -isnot [array] -or $event.sourceLabels.Count -gt 4 -or @($event.sourceLabels | Where-Object { $_ -isnot [string] -or $_ -cnotin $labels }).Count -gt 0) {
                        return [pscustomobject]@{ valid = $false; receipt = $null }
                    }
                    [void]$safeEvents.Add([ordered]@{
                        phase = $event.phase; phaseMeaning = 'worker-lifecycle'; stream = $event.stream; observedAt = $event.observedAt
                        category = $event.category; classificationBasis = 'bounded-output-pattern'; errorName = $event.errorName
                        errorCode = $event.errorCode; sourceCategory = $event.sourceCategory; resourceCategory = $event.resourceCategory
                        requestCorrelation = $event.requestCorrelation; sourceLabels = @($event.sourceLabels)
                    })
                }
                $safeOutput = [ordered]@{
                    available = $true; phase = $output.phase; eventCount = $safeEvents.Count; events = @($safeEvents.ToArray())
                    droppedEventCount = $output.droppedEventCount; truncated = $output.truncated
                }
                if ((ConvertTo-Json -InputObject $safeOutput -Depth 8 -Compress).Length -gt 2400) { return [pscustomobject]@{ valid = $false; receipt = $null } }
                $safeReport.workerOutputDiagnostics = $safeOutput
            }
            $safeLauncher.report = $safeReport
        }
    }

    [pscustomobject]@{
        valid = $true
        receipt = [ordered]@{
            outcome = $Value.outcome
            diagnosticSucceeded = $Value.outcome -cin @('succeeded', 'diagnostic-completed-fixture-retained')
            stage = $Value.stage
            failureCategory = $Value.failureCategory
            fixtureCleanup = $Value.fixtureCleanup
            fixtureOwnership = $safeFixture
            launcher = $safeLauncher
        }
    }
}

function Add-HmsPatientProfileOutputLine {
    param(
        [Parameter(Mandatory = $true)]$Capture,
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Line
    )

    if ($Capture.lineCount -lt 10000) { $Capture.lineCount++ } else { $Capture.countersCapped = $true }
    $lineBytes = [System.Text.Encoding]::UTF8.GetByteCount($Line) + 1
    $nextByteCount = [long]$Capture.bytes + $lineBytes
    if ($nextByteCount -gt [long]$Capture.byteLimit + 1) { $Capture.bytesCapped = $true }
    $Capture.bytes = [Math]::Min([long]$Capture.byteLimit + 1, $nextByteCount)
    if ($Capture.bytes -gt $Capture.byteLimit) {
        $Capture.limitExceeded = $true
        return
    }
    if ($Capture.stream -cne 'stdout') { return }
    $trimmed = $Line.Trim()
    if (-not ($trimmed.StartsWith('{') -and $trimmed.EndsWith('}'))) { return }
    if ($Capture.candidateCount -lt 10000) { $Capture.candidateCount++ } else { $Capture.countersCapped = $true }
    if ($lineBytes -gt $script:HmsPatientProfileWrapperLimits.receiptBytes) {
        if ($Capture.invalidCandidateCount -lt 10000) { $Capture.invalidCandidateCount++ } else { $Capture.countersCapped = $true }
        return
    }
    try {
        $parsed = ConvertFrom-Json -InputObject $trimmed -ErrorAction Stop
        $validated = ConvertTo-HmsSafePatientProfileDiagnosticReceipt -Value $parsed
        if ($validated.valid) { [void]$Capture.validReceipts.Add($validated.receipt) }
        else { if ($Capture.invalidCandidateCount -lt 10000) { $Capture.invalidCandidateCount++ } else { $Capture.countersCapped = $true } }
    } catch {
        if ($Capture.invalidCandidateCount -lt 10000) { $Capture.invalidCandidateCount++ } else { $Capture.countersCapped = $true }
    }
}

function Resolve-HmsPatientProfileWrapperResult {
    param(
        [Parameter(Mandatory = $true)][bool]$InvocationStarted,
        [Parameter(Mandatory = $true)][bool]$ProcessExitConfirmed,
        [AllowNull()][Nullable[int]]$ExitCode,
        [Parameter(Mandatory = $true)]$Stdout,
        [Parameter(Mandatory = $true)]$Stderr,
        [AllowNull()][string]$InvocationErrorName = $null,
        [AllowNull()][string]$InvocationErrorCode = $null,
        [ValidateSet('not-started', 'confirmed', 'timed-out', 'failed', 'unconfirmed')][string]$ChildWaitStatus = 'confirmed',
        [ValidateSet('not-started', 'confirmed', 'timed-out', 'failed')][string]$StdoutDrainStatus = 'not-started',
        [ValidateSet('not-started', 'confirmed', 'timed-out', 'failed')][string]$StderrDrainStatus = 'not-started'
    )

    $status = 'receipt-not-recognized'
    $failureStage = 'unknown'
    $receipt = $null
    if ($StdoutDrainStatus -ceq 'not-started' -and $Stdout.streamClosed -eq $true) { $StdoutDrainStatus = 'confirmed' }
    if ($StderrDrainStatus -ceq 'not-started' -and $Stderr.streamClosed -eq $true) { $StderrDrainStatus = 'confirmed' }
    if (-not $InvocationStarted) {
        $status = 'powershell-invocation-failed'
        $failureStage = 'powershell-invocation'
    } elseif ($ChildWaitStatus -ceq 'timed-out') {
        $status = 'child-timeout'
        $failureStage = 'child-wait'
    } elseif (-not $ProcessExitConfirmed -or $ChildWaitStatus -cne 'confirmed') {
        $status = 'powershell-exit-unconfirmed'
        $failureStage = 'powershell-shutdown'
    } elseif ($StdoutDrainStatus -cin @('timed-out', 'failed') -or $StderrDrainStatus -cin @('timed-out', 'failed')) {
        $status = 'stream-drain-incomplete'
        $failureStage = 'stdio-drain'
    } elseif (-not $Stdout.streamClosed -or -not $Stderr.streamClosed) {
        $status = 'stdio-close-unconfirmed'
        $failureStage = 'powershell-shutdown'
    } elseif ($Stdout.captureFailed -or $Stderr.captureFailed -or $Stdout.limitExceeded -or $Stdout.invalidCandidateCount -gt 0 -or $Stdout.validReceipts.Count -gt 1) {
        $status = 'invalid-receipt'
        $failureStage = 'receipt-parse'
    } elseif ($Stdout.validReceipts.Count -eq 1 -and $Stdout.candidateCount -eq 1) {
        $status = 'valid-receipt'
        $receipt = $Stdout.validReceipts[0]
        if ($null -eq $ExitCode -or $ExitCode -ne 0 -or -not $ProcessExitConfirmed -or
            $ChildWaitStatus -cne 'confirmed' -or $StdoutDrainStatus -cne 'confirmed' -or $StderrDrainStatus -cne 'confirmed') {
            $receipt.diagnosticSucceeded = $false
        }
        $failureStage = $receipt.stage
    } elseif ($null -ne $ExitCode -and $ExitCode -ne 0) {
        $status = 'script-failure-without-receipt'
        $failureStage = 'unknown'
    }

    $safeErrorNames = @('Win32Exception', 'InvalidOperationException', 'ArgumentException', 'ObjectDisposedException', 'IOException')
    $safeErrorCodes = @('WIN32_FILE_NOT_FOUND', 'WIN32_ACCESS_DENIED', 'WIN32_PATH_NOT_FOUND', 'UNKNOWN')
    $fixtureDisposition = if (-not $InvocationStarted) { 'not-created' }
        elseif ($ChildWaitStatus -ceq 'timed-out' -or -not $ProcessExitConfirmed -or
            $StdoutDrainStatus -cne 'confirmed' -or $StderrDrainStatus -cne 'confirmed') { 'unconfirmed' }
        elseif ($null -ne $receipt) { 'child-reported' }
        else { 'unconfirmed' }

    [ordered]@{
        schemaVersion = 1
        status = $status
        failureStage = $failureStage
        invocationStarted = $InvocationStarted
        processExitConfirmed = $ProcessExitConfirmed
        childWaitStatus = $ChildWaitStatus
        stdoutDrainStatus = $StdoutDrainStatus
        stderrDrainStatus = $StderrDrainStatus
        fixtureDisposition = $fixtureDisposition
        scriptExitCode = if ($ProcessExitConfirmed) { $ExitCode } else { $null }
        scriptExitStatus = if (-not $ProcessExitConfirmed -or $null -eq $ExitCode) { 'unknown' } elseif ($ExitCode -eq 0) { 'succeeded' } else { 'failed' }
        invocationErrorName = if ($InvocationErrorName -cin $safeErrorNames) { $InvocationErrorName } else { $null }
        invocationErrorCode = if ($InvocationErrorCode -cin $safeErrorCodes) { $InvocationErrorCode } else { $null }
        stdout = [ordered]@{ lineCount = $Stdout.lineCount; bytes = $Stdout.bytes; bytesCapped = $Stdout.bytesCapped; candidateCount = $Stdout.candidateCount; invalidCandidateCount = $Stdout.invalidCandidateCount; countersCapped = $Stdout.countersCapped; limitExceeded = $Stdout.limitExceeded; captureFailed = $Stdout.captureFailed; streamClosed = $Stdout.streamClosed }
        stderr = [ordered]@{ lineCount = $Stderr.lineCount; bytes = $Stderr.bytes; bytesCapped = $Stderr.bytesCapped; candidateCount = $Stderr.candidateCount; invalidCandidateCount = $Stderr.invalidCandidateCount; countersCapped = $Stderr.countersCapped; limitExceeded = $Stderr.limitExceeded; captureFailed = $Stderr.captureFailed; streamClosed = $Stderr.streamClosed }
        diagnosticReceipt = $receipt
    }
}
