[CmdletBinding()]
param(
    [string]$ProjectRoot,
    [switch]$RetainFixture
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$wrapperHelperLoaded = $false
try {
    . (Join-Path $PSScriptRoot 'patient-profile-diagnostic-wrapper-output.ps1')
    $wrapperHelperLoaded = $true
} catch {}
if (-not $wrapperHelperLoaded) {
    [Console]::Out.WriteLine('{"schemaVersion":1,"status":"wrapper-initialization-failed","failureStage":"wrapper-initialization","invocationStarted":false,"processExitConfirmed":false,"scriptExitCode":null,"scriptExitStatus":"unknown","invocationErrorName":null,"invocationErrorCode":null,"stdout":{"lineCount":0,"bytes":0,"bytesCapped":false,"candidateCount":0,"invalidCandidateCount":0,"countersCapped":false,"limitExceeded":false,"captureFailed":false,"streamClosed":false},"stderr":{"lineCount":0,"bytes":0,"bytesCapped":false,"candidateCount":0,"invalidCandidateCount":0,"countersCapped":false,"limitExceeded":false,"captureFailed":false,"streamClosed":false},"diagnosticReceipt":null}')
    exit 1
}

function ConvertTo-HmsPowerShellLiteral {
    param([Parameter(Mandatory = $true)][string]$Value)
    "'" + $Value.Replace("'", "''") + "'"
}

$stdoutCapture = New-HmsPatientProfileOutputCapture -Stream stdout
$stderrCapture = New-HmsPatientProfileOutputCapture -Stream stderr
$process = $null
$processStarted = $false
$processExitConfirmed = $false
$exitCode = $null
$childStopwatch = $null
$childWaitStatus = 'not-started'
$stdoutDrainStatus = 'not-started'
$stderrDrainStatus = 'not-started'
$invocationErrorName = $null
$invocationErrorCode = $null
$stdoutHandler = $null
$stderrHandler = $null

try {
    $diagnosticPath = Join-Path $PSScriptRoot 'patient-profile-isolated-worker-diagnostic.ps1'
    $selectedProject = if ([string]::IsNullOrWhiteSpace($ProjectRoot)) { Join-Path $PSScriptRoot '..\..' } else { $ProjectRoot }
    $invokeSource = '& ' + (ConvertTo-HmsPowerShellLiteral $diagnosticPath) + ' -ProjectRoot ' + (ConvertTo-HmsPowerShellLiteral $selectedProject)
    if ($RetainFixture) { $invokeSource += ' -RetainFixture' }
    $encoded = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($invokeSource))
    $shellPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $process = [System.Diagnostics.Process]::new()
    $process.StartInfo = [System.Diagnostics.ProcessStartInfo]::new()
    $process.StartInfo.FileName = $shellPath
    $process.StartInfo.Arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + $encoded
    $process.StartInfo.UseShellExecute = $false
    $process.StartInfo.CreateNoWindow = $true
    $process.StartInfo.RedirectStandardOutput = $true
    $process.StartInfo.RedirectStandardError = $true

    $stdoutCaptureClosure = $stdoutCapture
    $stderrCaptureClosure = $stderrCapture
    $stdoutHandler = [System.Diagnostics.DataReceivedEventHandler]({
        param($sender, $eventArgs)
        if ($null -eq $eventArgs.Data) { $stdoutCaptureClosure.streamClosed = $true }
        else {
            try { Add-HmsPatientProfileOutputLine -Capture $stdoutCaptureClosure -Line $eventArgs.Data }
            catch { $stdoutCaptureClosure.captureFailed = $true }
        }
    }.GetNewClosure())
    $stderrHandler = [System.Diagnostics.DataReceivedEventHandler]({
        param($sender, $eventArgs)
        if ($null -eq $eventArgs.Data) { $stderrCaptureClosure.streamClosed = $true }
        else {
            try { Add-HmsPatientProfileOutputLine -Capture $stderrCaptureClosure -Line $eventArgs.Data }
            catch { $stderrCaptureClosure.captureFailed = $true }
        }
    }.GetNewClosure())
    $process.add_OutputDataReceived($stdoutHandler)
    $process.add_ErrorDataReceived($stderrHandler)
    $processStarted = $process.Start()
    if (-not $processStarted) { throw [System.InvalidOperationException]::new() }
    $childStopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $process.BeginOutputReadLine()
    $process.BeginErrorReadLine()
    $childWaitStatus = Wait-HmsPatientProfileChildExitBounded -Process $process -Stopwatch $childStopwatch `
        -TimeoutMilliseconds $script:HmsPatientProfileWrapperLimits.childExitMilliseconds
    $processExitConfirmed = $childWaitStatus -ceq 'confirmed'
    if ($processExitConfirmed) { $exitCode = $process.ExitCode }
    $stdoutDrainStatus = Wait-HmsPatientProfileStreamDrainBounded -Capture $stdoutCapture `
        -TimeoutMilliseconds $script:HmsPatientProfileWrapperLimits.streamDrainMilliseconds
    $stderrDrainStatus = Wait-HmsPatientProfileStreamDrainBounded -Capture $stderrCapture `
        -TimeoutMilliseconds $script:HmsPatientProfileWrapperLimits.streamDrainMilliseconds
} catch {
    if ($processStarted) {
        $stdoutCapture.captureFailed = $true
        $stderrCapture.captureFailed = $true
    } else {
        $exception = $_.Exception
        if ($exception -is [System.ComponentModel.Win32Exception]) {
            $invocationErrorName = 'Win32Exception'
            $invocationErrorCode = switch ($exception.NativeErrorCode) { 2 { 'WIN32_FILE_NOT_FOUND' } 3 { 'WIN32_PATH_NOT_FOUND' } 5 { 'WIN32_ACCESS_DENIED' } default { 'UNKNOWN' } }
        } elseif ($exception -is [System.ArgumentException]) {
            $invocationErrorName = 'ArgumentException'
            $invocationErrorCode = 'UNKNOWN'
        } elseif ($exception -is [System.ObjectDisposedException]) {
            $invocationErrorName = 'ObjectDisposedException'
            $invocationErrorCode = 'UNKNOWN'
        } elseif ($exception -is [System.IO.IOException]) {
            $invocationErrorName = 'IOException'
            $invocationErrorCode = 'UNKNOWN'
        } else {
            $invocationErrorName = 'InvalidOperationException'
            $invocationErrorCode = 'UNKNOWN'
        }
    }
} finally {
    if ($null -ne $process -and $processStarted) {
        try {
            $completion = Complete-HmsPatientProfileWrapperWaits -Process $process -ProcessStarted $processStarted `
                -Stopwatch $childStopwatch -StdoutCapture $stdoutCapture -StderrCapture $stderrCapture `
                -ChildWaitStatus $childWaitStatus -StdoutDrainStatus $stdoutDrainStatus -StderrDrainStatus $stderrDrainStatus
            $processExitConfirmed = $completion.processExitConfirmed
            $exitCode = $completion.exitCode
            $childWaitStatus = $completion.childWaitStatus
            $stdoutDrainStatus = $completion.stdoutDrainStatus
            $stderrDrainStatus = $completion.stderrDrainStatus
        } catch {
            $processExitConfirmed = $false
            $exitCode = $null
            $childWaitStatus = 'failed'
            if ($stdoutDrainStatus -ceq 'not-started') { $stdoutDrainStatus = 'failed' }
            if ($stderrDrainStatus -ceq 'not-started') { $stderrDrainStatus = 'failed' }
            $stdoutCapture.captureFailed = $true
            $stderrCapture.captureFailed = $true
        }
    }
    if ($null -ne $process -and (-not $processStarted -or
        ($processExitConfirmed -and $stdoutDrainStatus -ceq 'confirmed' -and $stderrDrainStatus -ceq 'confirmed'))) {
        if ($null -ne $stdoutHandler) { try { $process.remove_OutputDataReceived($stdoutHandler) } catch {} }
        if ($null -ne $stderrHandler) { try { $process.remove_ErrorDataReceived($stderrHandler) } catch {} }
        try { $process.Dispose() } catch {}
    }
}

$summary = Resolve-HmsPatientProfileWrapperResult -InvocationStarted $processStarted -ProcessExitConfirmed $processExitConfirmed -ExitCode $exitCode `
    -Stdout $stdoutCapture -Stderr $stderrCapture -InvocationErrorName $invocationErrorName -InvocationErrorCode $invocationErrorCode `
    -ChildWaitStatus $childWaitStatus -StdoutDrainStatus $stdoutDrainStatus -StderrDrainStatus $stderrDrainStatus
[Console]::Out.WriteLine((ConvertTo-Json -InputObject $summary -Depth 12 -Compress))
if ($summary.status -cne 'valid-receipt' -or $summary.scriptExitStatus -cne 'succeeded' -or
    $summary.diagnosticReceipt.diagnosticSucceeded -ne $true) {
    exit 1
}
