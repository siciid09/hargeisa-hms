$script:HmsDiagnosticLimits = [ordered]@{
    scriptBytes = 256KB
    stdoutBytes = 64KB
    stderrBytes = 16KB
    receiptBytes = 64KB
    exitWaitMilliseconds = 3000
    processTreeWaitMilliseconds = 3000
    stdioDrainMilliseconds = 2000
    readerCancelMilliseconds = 500
}

if (-not ('HmsDiagnosticPipeCapture' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

public sealed class HmsDiagnosticPipeCapture
{
    private const uint OpenExisting = 3;
    private const uint FileFlagBackupSemantics = 0x02000000;
    private const uint FileFlagOpenReparsePoint = 0x00200000;
    private const uint FsctlGetReparsePoint = 0x000900A8;
    private const uint IoReadAttributes = 0x00000080;
    private const uint ShareAll = 0x00000007;
    private const uint MountPointTag = 0xA0000003;
    private const uint ThreadTerminateAccess = 0x0001;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint GetFinalPathNameByHandleW(SafeFileHandle handle, StringBuilder path, uint length, uint flags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DeviceIoControl(SafeFileHandle handle, uint control, IntPtr input, uint inputLength, byte[] output, uint outputLength, out uint returned, IntPtr overlapped);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenThread(uint access, bool inherit, uint threadId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CancelSynchronousIo(IntPtr thread);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    public static uint GetReparseTag(string path)
    {
        using (var handle = CreateFileW(path, IoReadAttributes, ShareAll, IntPtr.Zero, OpenExisting,
            FileFlagBackupSemantics | FileFlagOpenReparsePoint, IntPtr.Zero))
        {
            if (handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
            var buffer = new byte[16384];
            uint returned;
            if (!DeviceIoControl(handle, FsctlGetReparsePoint, IntPtr.Zero, 0, buffer, (uint)buffer.Length, out returned, IntPtr.Zero))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            if (returned < 4) throw new InvalidDataException();
            return BitConverter.ToUInt32(buffer, 0);
        }
    }

    public static string ResolveDirectoryPath(string path)
    {
        using (var handle = CreateFileW(path, IoReadAttributes, ShareAll, IntPtr.Zero, OpenExisting,
            FileFlagBackupSemantics, IntPtr.Zero))
        {
            if (handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
            var buffer = new StringBuilder(32768);
            uint length = GetFinalPathNameByHandleW(handle, buffer, (uint)buffer.Capacity, 0);
            if (length == 0 || length >= buffer.Capacity) throw new Win32Exception(Marshal.GetLastWin32Error());
            return buffer.ToString().TrimEnd('\\');
        }
    }

    private readonly Stream stream;
    private readonly long limit;
    private readonly bool retain;
    private readonly MemoryStream retained;
    private readonly object gate = new object();
    private volatile bool overflow;
    private volatile bool readFailed;
    private volatile bool completed;
    private volatile uint readerThreadId;
    private long bytesRead;

    private HmsDiagnosticPipeCapture(Stream input, int maximumBytes, bool retainBytes)
    {
        stream = input;
        limit = maximumBytes;
        retain = retainBytes;
        retained = retainBytes ? new MemoryStream(maximumBytes) : null;
    }

    public Task ReaderTask { get; private set; }
    public bool Overflow { get { return overflow; } }
    public bool ReadFailed { get { return readFailed; } }
    public bool ReaderLoopExited { get { return completed; } }
    public bool Completed { get { var task = ReaderTask; return task != null && task.IsCompleted; } }
    public bool HasContent { get { lock (gate) { return bytesRead > 0; } } }
    public long BytesRead { get { lock (gate) { return Math.Min(bytesRead, 999999999L); } } }

    public static HmsDiagnosticPipeCapture Start(Stream input, int maximumBytes, bool retainBytes)
    {
        var capture = new HmsDiagnosticPipeCapture(input, maximumBytes, retainBytes);
        capture.ReaderTask = Task.Factory.StartNew(
            capture.Drain,
            CancellationToken.None,
            TaskCreationOptions.LongRunning,
            TaskScheduler.Default);
        return capture;
    }

    private void Drain()
    {
        readerThreadId = GetCurrentThreadId();
        var chunk = new byte[4096];
        try
        {
            int count;
            while ((count = stream.Read(chunk, 0, chunk.Length)) > 0)
            {
                lock (gate)
                {
                    var prior = bytesRead;
                    bytesRead = Math.Min(1000000000L, bytesRead + count);
                    if (retain && prior < limit)
                    {
                        var keep = (int)Math.Min(count, limit - prior);
                        if (keep > 0) retained.Write(chunk, 0, keep);
                    }
                    if (bytesRead > limit) overflow = true;
                }
            }
        }
        catch
        {
            readFailed = true;
        }
        finally
        {
            completed = true;
        }
    }

    public byte[] GetRetainedBytes()
    {
        lock (gate) { return retain ? retained.ToArray() : new byte[0]; }
    }

    public void CancelPendingRead()
    {
        var threadId = readerThreadId;
        if (threadId != 0)
        {
            var thread = OpenThread(ThreadTerminateAccess, false, threadId);
            if (thread != IntPtr.Zero)
            {
                try { CancelSynchronousIo(thread); }
                finally { CloseHandle(thread); }
            }
        }
        try { stream.Dispose(); } catch { }
    }

    public void DisposeCapture()
    {
        try { stream.Dispose(); } catch { }
        var task = ReaderTask;
        if (retained != null)
        {
            if (task == null || task.IsCompleted) { lock (gate) { retained.Dispose(); } }
            else
            {
                task.ContinueWith(_ => { lock (gate) { retained.Dispose(); } }, CancellationToken.None,
                    TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            }
        }
    }
}

[StructLayout(LayoutKind.Sequential)]
public struct HmsJobBasicLimitInformation
{
    public long PerProcessUserTimeLimit;
    public long PerJobUserTimeLimit;
    public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize;
    public UIntPtr MaximumWorkingSetSize;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass;
    public uint SchedulingClass;
}

[StructLayout(LayoutKind.Sequential)]
public struct HmsIoCounters
{
    public ulong ReadOperationCount;
    public ulong WriteOperationCount;
    public ulong OtherOperationCount;
    public ulong ReadTransferCount;
    public ulong WriteTransferCount;
    public ulong OtherTransferCount;
}

[StructLayout(LayoutKind.Sequential)]
public struct HmsJobExtendedLimitInformation
{
    public HmsJobBasicLimitInformation BasicLimitInformation;
    public HmsIoCounters IoInfo;
    public UIntPtr ProcessMemoryLimit;
    public UIntPtr JobMemoryLimit;
    public UIntPtr PeakProcessMemoryUsed;
    public UIntPtr PeakJobMemoryUsed;
}

[StructLayout(LayoutKind.Sequential)]
public struct HmsJobBasicAccountingInformation
{
    public long TotalUserTime;
    public long TotalKernelTime;
    public long ThisPeriodTotalUserTime;
    public long ThisPeriodTotalKernelTime;
    public uint TotalPageFaults;
    public uint TotalProcesses;
    public uint ActiveProcesses;
    public uint TotalTerminatedProcesses;
}

public sealed class HmsDiagnosticProcessTree : IDisposable
{
    private const uint JobObjectLimitKillOnJobClose = 0x00002000;
    private const int JobObjectBasicAccountingInformation = 1;
    private const int JobObjectExtendedLimitInformation = 9;
    private IntPtr handle;
    private bool closeRequested;
    private bool closeSucceeded;
    private bool killOnJobCloseConfigured;
    private bool zeroActiveProcessesObserved;
    private string lastApiFailure;
    public static string TestFailureMode { get; set; }
    public bool KillOnJobCloseConfigured { get { return killOnJobCloseConfigured; } }
    public bool CloseRequested { get { return closeRequested; } }
    public bool CloseSucceeded { get { return closeSucceeded; } }
    public bool ZeroActiveProcessesObserved { get { return zeroActiveProcessesObserved; } }
    public string LastApiFailure { get { return lastApiFailure; } }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref HmsJobExtendedLimitInformation info, uint length);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out HmsJobBasicAccountingInformation info, uint length, IntPtr returned);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr value);

    private HmsDiagnosticProcessTree(IntPtr value) { handle = value; }

    public static HmsDiagnosticProcessTree CreateOwned()
    {
        if (TestFailureMode == "create") throw new Win32Exception(5);
        var job = CreateJobObjectW(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
        var limits = new HmsJobExtendedLimitInformation();
        limits.BasicLimitInformation.LimitFlags = JobObjectLimitKillOnJobClose;
        if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref limits,
            (uint)Marshal.SizeOf(typeof(HmsJobExtendedLimitInformation))))
        {
            var error = Marshal.GetLastWin32Error();
            CloseHandle(job);
            throw new Win32Exception(error);
        }
        var tree = new HmsDiagnosticProcessTree(job);
        tree.killOnJobCloseConfigured = true;
        return tree;
    }

    public void Assign(System.Diagnostics.Process process)
    {
        if (TestFailureMode == "assign") { lastApiFailure = "assignment-failed"; throw new Win32Exception(5); }
        if (handle == IntPtr.Zero || !AssignProcessToJobObject(handle, process.Handle))
        {
            lastApiFailure = "assignment-failed";
            throw new Win32Exception(Marshal.GetLastWin32Error());
        }
    }

    public bool Terminate(uint exitCode)
    {
        if (TestFailureMode == "terminate") { lastApiFailure = "termination-failed"; return false; }
        var result = handle != IntPtr.Zero && TerminateJobObject(handle, exitCode);
        if (!result) lastApiFailure = "termination-failed";
        return result;
    }

    public uint ActiveProcessCount()
    {
        if (TestFailureMode == "accounting") { lastApiFailure = "accounting-query-failed"; throw new Win32Exception(5); }
        HmsJobBasicAccountingInformation info;
        if (handle == IntPtr.Zero || !QueryInformationJobObject(handle, JobObjectBasicAccountingInformation,
            out info, (uint)Marshal.SizeOf(typeof(HmsJobBasicAccountingInformation)), IntPtr.Zero))
        {
            lastApiFailure = "accounting-query-failed";
            throw new Win32Exception(Marshal.GetLastWin32Error());
        }
        zeroActiveProcessesObserved = info.ActiveProcesses == 0;
        return info.ActiveProcesses;
    }

    public bool CloseOwned()
    {
        if (handle == IntPtr.Zero) return closeSucceeded;
        closeRequested = true;
        if (TestFailureMode == "close") { lastApiFailure = "handle-close-failed"; closeSucceeded = false; return false; }
        if (!CloseHandle(handle)) { lastApiFailure = "handle-close-failed"; closeSucceeded = false; return false; }
        Interlocked.Exchange(ref handle, IntPtr.Zero);
        closeSucceeded = true;
        return true;
    }

    public void Dispose() { CloseOwned(); }
}

public sealed class HmsDiagnosticCleanupBlockedException : InvalidOperationException
{
    public HmsDiagnosticCleanupBlockedException() : base("Owned fixture cleanup is blocked because race-safe recursive deletion is unavailable.") { }
}

public sealed class HmsDiagnosticTestBlockingStream : Stream
{
    private readonly ManualResetEvent release = new ManualResetEvent(false);
    private readonly bool releaseOnDispose;
    private volatile bool disposed;
    public HmsDiagnosticTestBlockingStream(bool releaseOnDispose) { this.releaseOnDispose = releaseOnDispose; }
    public override bool CanRead { get { return true; } }
    public override bool CanSeek { get { return false; } }
    public override bool CanWrite { get { return false; } }
    public override long Length { get { throw new NotSupportedException(); } }
    public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
    public override void Flush() { }
    public override int Read(byte[] buffer, int offset, int count) { release.WaitOne(); return 0; }
    public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
    public override void SetLength(long value) { throw new NotSupportedException(); }
    public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    public void Release() { release.Set(); }
    protected override void Dispose(bool disposing)
    {
        disposed = true;
        if (disposing && releaseOnDispose) release.Set();
        base.Dispose(disposing);
    }
    public bool WasDisposed { get { return disposed; } }
}

[StructLayout(LayoutKind.Sequential)]
public struct HmsByHandleFileInformation
{
    public uint FileAttributes;
    public uint CreationTimeLow;
    public uint CreationTimeHigh;
    public uint LastAccessTimeLow;
    public uint LastAccessTimeHigh;
    public uint LastWriteTimeLow;
    public uint LastWriteTimeHigh;
    public uint VolumeSerialNumber;
    public uint FileSizeHigh;
    public uint FileSizeLow;
    public uint NumberOfLinks;
    public uint FileIndexHigh;
    public uint FileIndexLow;
}

public static class HmsDiagnosticDirectoryIdentity
{
    private const uint FileFlagBackupSemantics = 0x02000000;
    private const uint FileFlagOpenReparsePoint = 0x00200000;
    private const uint IoReadAttributes = 0x00000080;
    private const uint ShareAll = 0x00000007;
    private const uint FileAttributeDirectory = 0x00000010;
    private const uint FileAttributeReparsePoint = 0x00000400;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out HmsByHandleFileInformation info);

    public static string GetOwnedDirectoryIdentity(string path)
    {
        using (var handle = CreateFileW(path, IoReadAttributes, ShareAll, IntPtr.Zero, 3,
            FileFlagBackupSemantics | FileFlagOpenReparsePoint, IntPtr.Zero))
        {
            if (handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
            HmsByHandleFileInformation info;
            if (!GetFileInformationByHandle(handle, out info)) throw new Win32Exception(Marshal.GetLastWin32Error());
            if ((info.FileAttributes & FileAttributeDirectory) == 0 || (info.FileAttributes & FileAttributeReparsePoint) != 0)
                throw new InvalidDataException();
            return String.Format("{0:X8}:{1:X8}:{2:X8}", info.VolumeSerialNumber, info.FileIndexHigh, info.FileIndexLow);
        }
    }
}
'@
}

function New-HmsDiagnosticFailure {
    param(
        [Parameter(Mandatory = $true)][ValidateSet('input-validation', 'script-write', 'process-start', 'process-tree-create', 'process-tree-containment', 'process-wait', 'process-tree-wait', 'stdout-capture', 'stderr-capture', 'stdio-drain', 'report-parse', 'report-validation', 'worker', 'cleanup')][string]$Stage,
        [Parameter(Mandatory = $true)][ValidateSet('script-source-too-large', 'unsafe-fixture-environment', 'invalid-input', 'script-file-write-failed', 'process-start-failed', 'process-tree-create-failed', 'process-tree-containment-failed', 'process-timeout', 'process-exit-unconfirmed', 'process-tree-termination-failed', 'process-tree-exit-unconfirmed', 'process-tree-handle-close-failed', 'stdout-limit-exceeded', 'stderr-limit-exceeded', 'stream-read-failed', 'reader-task-unresolved', 'stdio-drain-timeout', 'report-empty', 'report-invalid-json', 'report-invalid-shape', 'receipt-too-large', 'receipt-invalid-schema', 'receipt-invalid-semantics', 'child-exit-nonzero', 'worker-startup-failed', 'worker-readiness-failed', 'worker-shutdown-failed', 'worker-exit-unconfirmed', 'worker-exit-failed', 'fixture-cleanup-blocked', 'cleanup-race-safe-delete-unavailable', 'cleanup-failed')][string]$Category,
        [System.Exception]$Exception
    )

    $allowedNames = @(
        'ArgumentException', 'IOException', 'InvalidDataException', 'InvalidOperationException',
        'ObjectDisposedException', 'TimeoutException', 'UnauthorizedAccessException', 'Win32Exception'
    )
    $errorName = $null
    $errorCode = $null
    $current = $Exception
    for ($depth = 0; $null -ne $current -and $depth -lt 4; $depth++) {
        $candidateName = $current.GetType().Name
        if ($allowedNames -contains $candidateName) { $errorName = $candidateName }
        if ($current -is [System.ComponentModel.Win32Exception]) {
            switch ($current.NativeErrorCode) {
                2 { $errorCode = 'WIN32_FILE_NOT_FOUND' }
                5 { $errorCode = 'WIN32_ACCESS_DENIED' }
                193 { $errorCode = 'WIN32_BAD_EXE_FORMAT' }
                206 { $errorCode = 'WIN32_FILENAME_TOO_LONG' }
            }
        }
        if ($errorName -and ($errorCode -or $candidateName -ne 'Win32Exception')) { break }
        $current = $current.InnerException
    }

    [pscustomobject]@{ stage = $Stage; category = $Category; errorName = $errorName; errorCode = $errorCode }
}

function Test-HmsDiagnosticFixtureHasEnvironmentFiles {
    param([Parameter(Mandatory = $true)][string]$FixturePath)

    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push([System.IO.Path]::GetFullPath($FixturePath))
    while ($pending.Count -gt 0) {
        $directory = $pending.Pop()
        foreach ($entry in Get-ChildItem -LiteralPath $directory -Force -ErrorAction Stop) {
            if (-not $entry.PSIsContainer -and $entry.Name -like '.env*') { return $true }
            if ($entry.PSIsContainer -and ($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) {
                $pending.Push($entry.FullName)
            }
        }
    }
    return $false
}

function Test-HmsDiagnosticCleanupEligibility {
    param([Parameter(Mandatory = $true)]$Result)

    if (-not $Result.processStartConfirmed) { return $true }
    if (-not $Result.processExitConfirmed) { return $false }
    if (-not $Result.processTreeContainmentConfirmed) { return $false }
    if (-not $Result.processTreeExitConfirmed) { return $false }
    if (-not $Result.processTreeKillOnJobCloseConfigured -or -not $Result.processTreeZeroActiveProcessesBeforeClose -or -not $Result.processTreeHandleCloseConfirmed) { return $false }
    if (-not $Result.stdioCloseConfirmed) { return $false }
    if (-not $Result.stdoutReaderTaskCompleted -or -not $Result.stderrReaderTaskCompleted -or
        -not $Result.stdoutReaderLoopExited -or -not $Result.stderrReaderLoopExited -or
        -not $Result.stdoutReaderWaitConfirmed -or -not $Result.stderrReaderWaitConfirmed) { return $false }
    if ($Result.receiptStatus -ne 'valid' -or $null -eq $Result.report) { return $false }
    return $Result.report.workerChildExitConfirmed -eq $true -and
        $Result.report.workerChildExitCode -eq 0 -and
        $null -eq $Result.report.workerChildExitSignal -and
        $Result.report.shutdownAcknowledged -eq $true -and
        $Result.report.shutdownTimeoutExpired -eq $false -and
        $Result.report.terminationFallbackInvoked -eq $false -and
        $Result.report.workerStdioCloseWaitStatus -ceq 'confirmed'
}

function Get-HmsDiagnosticCleanupBlockStatus {
    param([Parameter(Mandatory = $true)]$Result)

    if ($Result.processStartConfirmed -and -not $Result.processExitConfirmed) { return 'blocked-process-exit-unconfirmed' }
    if ($Result.processStartConfirmed -and -not $Result.processTreeExitConfirmed) { return 'blocked-process-tree-exit-unconfirmed' }
    if ($Result.processStartConfirmed -and -not $Result.processTreeContainmentConfirmed) { return 'blocked-process-tree-containment-unconfirmed' }
    if ($Result.processStartConfirmed -and -not $Result.processTreeZeroActiveProcessesBeforeClose) { return 'blocked-process-tree-zero-active-unconfirmed' }
    if ($Result.processStartConfirmed -and -not $Result.processTreeHandleCloseConfirmed) { return 'blocked-process-tree-handle-close-unconfirmed' }
    if ($Result.processStartConfirmed -and -not $Result.stdoutReaderTaskCompleted) { return 'blocked-stdout-reader-unresolved' }
    if ($Result.processStartConfirmed -and -not $Result.stderrReaderTaskCompleted) { return 'blocked-stderr-reader-unresolved' }
    if ($Result.processStartConfirmed -and -not $Result.stdoutReaderLoopExited) { return 'blocked-stdout-reader-loop-unresolved' }
    if ($Result.processStartConfirmed -and -not $Result.stderrReaderLoopExited) { return 'blocked-stderr-reader-loop-unresolved' }
    if ($Result.processStartConfirmed -and -not $Result.stdoutReaderWaitConfirmed) { return 'blocked-stdout-reader-wait-unconfirmed' }
    if ($Result.processStartConfirmed -and -not $Result.stderrReaderWaitConfirmed) { return 'blocked-stderr-reader-wait-unconfirmed' }
    if ($Result.processStartConfirmed -and -not $Result.stdioCloseConfirmed) { return 'blocked-stdio-close-unconfirmed' }
    if ($Result.processStartConfirmed -and -not (Test-HmsDiagnosticCleanupEligibility -Result $Result)) {
        if ($Result.receiptStatus -eq 'valid' -and $Result.report.workerChildExitConfirmed -eq $true -and $Result.report.workerStdioCloseWaitStatus -cne 'confirmed') {
            return 'blocked-worker-stdio-close-unconfirmed'
        }
        return 'blocked-worker-exit-unverified'
    }
    return $null
}

function Wait-HmsDiagnosticProcessTreeExit {
    param(
        [HmsDiagnosticProcessTree]$ProcessTree,
        [bool]$Assigned,
        [bool]$GateReleased,
        [bool]$ParentExitConfirmed,
        [ValidateRange(0, 30000)][int]$TimeoutMilliseconds
    )
    if (-not $Assigned) { return (-not $GateReleased -and $ParentExitConfirmed) }
    if ($null -eq $ProcessTree) { return $false }
    $clock = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        do {
            try {
                $active = $ProcessTree.ActiveProcessCount()
                if ($active -eq 0) { return $true }
            } catch { return $false }
            if ($clock.ElapsedMilliseconds -ge $TimeoutMilliseconds) { return $false }
            Start-Sleep -Milliseconds 25
        } while ($true)
    } finally { $clock.Stop() }
}

function Get-HmsDiagnosticProcessTreeActiveCount {
    param([HmsDiagnosticProcessTree]$ProcessTree, [bool]$Assigned)
    if ($null -eq $ProcessTree) { return $null }
    try { return [int]$ProcessTree.ActiveProcessCount() } catch { return $null }
}

function New-HmsOwnedDiagnosticFixture {
    param(
        [Parameter(Mandatory = $true)][string]$RunId,
        [scriptblock]$MarkerWriter
    )
    $parsedRunId = [Guid]::Empty
    if (-not [Guid]::TryParseExact($RunId, 'N', [ref]$parsedRunId)) {
        return [pscustomobject]@{ path = $null; created = $false; markerEstablished = $false; status = 'invalid-run-id' }
    }
    $fixturePath = Join-Path ([System.IO.Path]::GetTempPath()) ('hms-patient-profile-diagnostic-' + $RunId)
    $markerPath = Join-Path $fixturePath '.hms-diagnostic-owner.json'
    try {
        $null = New-Item -ItemType Directory -Path $fixturePath -ErrorAction Stop
    } catch {
        return [pscustomobject]@{ path = $null; created = $false; markerEstablished = $false; status = 'fixture-create-failed' }
    }
    try {
        if ($MarkerWriter) {
            & $MarkerWriter $markerPath $RunId
        } else {
            $markerText = ConvertTo-Json -InputObject ([ordered]@{ schemaVersion = 1; runId = $RunId }) -Compress
            $encoding = [System.Text.UTF8Encoding]::new($false, $true)
            $markerBytes = $encoding.GetBytes($markerText)
            $stream = [System.IO.File]::Open($markerPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
            try { $stream.Write($markerBytes, 0, $markerBytes.Length); $stream.Flush() }
            finally { $stream.Dispose() }
        }
        $markerInfo = Get-Item -LiteralPath $markerPath -ErrorAction Stop
        if ($markerInfo.Length -gt 1024) { throw [System.IO.InvalidDataException]::new() }
        $marker = Get-Content -LiteralPath $markerPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
        $markerNames = @($marker.PSObject.Properties | ForEach-Object Name)
        if ($markerNames.Count -ne 2 -or @($markerNames | Where-Object { $_ -cnotin @('schemaVersion', 'runId') }).Count -gt 0 -or $marker.schemaVersion -isnot [int] -or $marker.schemaVersion -ne 1 -or $marker.runId -cne $RunId) {
            throw [System.IO.InvalidDataException]::new()
        }
        $rootIdentity = [HmsDiagnosticDirectoryIdentity]::GetOwnedDirectoryIdentity($fixturePath)
        return [pscustomobject]@{ path = $fixturePath; created = $true; markerEstablished = $true; rootIdentity = $rootIdentity; status = 'owned' }
    } catch {
        return [pscustomobject]@{ path = $fixturePath; created = $true; markerEstablished = $false; status = 'orphaned-owner-marker-unconfirmed' }
    }
}

function Test-HmsOwnedDiagnosticFixture {
    param(
        [Parameter(Mandatory = $true)][string]$FixturePath,
        [Parameter(Mandatory = $true)][string]$RunId,
        [Parameter(Mandatory = $true)][string]$ProjectNodeModules,
        [Parameter(Mandatory = $true)][string]$ExpectedRootIdentity,
        [scriptblock]$ValidationHook,
        [switch]$RequireNodeModulesJunction
    )
    $parsedRunId = [Guid]::Empty
    if (-not [Guid]::TryParseExact($RunId, 'N', [ref]$parsedRunId)) { throw [System.IO.InvalidDataException]::new() }
    $expectedPath = [System.IO.Path]::GetFullPath((Join-Path ([System.IO.Path]::GetTempPath()) ('hms-patient-profile-diagnostic-' + $RunId)))
    if ([System.IO.Path]::GetFullPath($FixturePath) -ine $expectedPath) { throw [System.IO.InvalidDataException]::new() }
    $rootInfo = Get-Item -LiteralPath $expectedPath -Force -ErrorAction Stop
    if (-not $rootInfo.PSIsContainer -or ($rootInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { throw [System.IO.InvalidDataException]::new() }
    $rootIdentity = [HmsDiagnosticDirectoryIdentity]::GetOwnedDirectoryIdentity($expectedPath)
    if ($rootIdentity -cne $ExpectedRootIdentity) { throw [System.IO.InvalidDataException]::new() }
    $markerPath = Join-Path $expectedPath '.hms-diagnostic-owner.json'
    if ((Get-Item -LiteralPath $markerPath -ErrorAction Stop).Length -gt 1024) { throw [System.IO.InvalidDataException]::new() }
    $marker = Get-Content -LiteralPath $markerPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    $markerNames = @($marker.PSObject.Properties | ForEach-Object Name)
    if ($markerNames.Count -ne 2 -or @($markerNames | Where-Object { $_ -cnotin @('schemaVersion', 'runId') }).Count -gt 0 -or $marker.schemaVersion -isnot [int] -or $marker.schemaVersion -ne 1 -or $marker.runId -cne $RunId) {
        throw [System.IO.InvalidDataException]::new()
    }

    $junctionPath = Join-Path $expectedPath 'node_modules'
    $junction = Get-Item -LiteralPath $junctionPath -Force -ErrorAction SilentlyContinue
    $actualTarget = $null
    $junctionValidated = $false
    if ($null -eq $junction -and $RequireNodeModulesJunction) { throw [System.IO.InvalidDataException]::new() }
    if ($null -ne $junction) {
        if (($junction.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) { throw [System.IO.InvalidDataException]::new() }
        if ([HmsDiagnosticPipeCapture]::GetReparseTag($junctionPath) -ne [uint32]2684354563) { throw [System.IO.InvalidDataException]::new() }
        $actualTarget = [HmsDiagnosticPipeCapture]::ResolveDirectoryPath($junctionPath)
        $expectedTarget = [HmsDiagnosticPipeCapture]::ResolveDirectoryPath($ProjectNodeModules)
        if (-not [string]::Equals($actualTarget, $expectedTarget, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw [System.IO.InvalidDataException]::new()
        }
        $junctionValidated = $true
    }

    if ($ValidationHook) { & $ValidationHook 'after-validation' $expectedPath }
    $rootInfo = Get-Item -LiteralPath $expectedPath -Force -ErrorAction Stop
    if (-not $rootInfo.PSIsContainer -or ($rootInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { throw [System.IO.InvalidDataException]::new() }
    if ([HmsDiagnosticDirectoryIdentity]::GetOwnedDirectoryIdentity($expectedPath) -cne $rootIdentity) { throw [System.IO.InvalidDataException]::new() }
    [pscustomobject]@{
        path = $expectedPath
        runId = $RunId
        rootIdentity = $rootIdentity
        markerValidated = $true
        nodeModulesJunctionTarget = $actualTarget
        nodeModulesJunctionValidated = $junctionValidated
        rootIdentityRevalidated = $true
        valid = (-not $RequireNodeModulesJunction -or $junctionValidated)
    }
}

function Remove-HmsOwnedDiagnosticFixture {
    param(
        [Parameter(Mandatory = $true)][string]$FixturePath,
        [Parameter(Mandatory = $true)][string]$RunId,
        [Parameter(Mandatory = $true)][string]$ProjectNodeModules,
        [Parameter(Mandatory = $true)][string]$ExpectedRootIdentity,
        [scriptblock]$ValidationHook
    )
    $validated = Test-HmsOwnedDiagnosticFixture -FixturePath $FixturePath -RunId $RunId `
        -ProjectNodeModules $ProjectNodeModules -ExpectedRootIdentity $ExpectedRootIdentity `
        -ValidationHook $ValidationHook
    [pscustomobject]@{
        removed = $false
        cleanupStatus = 'blocked-race-safe-delete-unavailable'
        traversalStarted = $false
        recursiveDeletionStarted = $false
        rootIdentityRevalidated = $validated.rootIdentityRevalidated
    }
}

function Convert-HmsDiagnosticReceipt {
    param([Parameter(Mandatory = $true)]$Value)

    $allowedTop = @(
        'schemaVersion', 'outcome', 'stage', 'startupAttempted', 'readyAcknowledged',
        'startupFailureObserved', 'readinessFailureObserved', 'shutdownFailureObserved',
        'shutdownOperationRejected', 'workerExitFailureObserved', 'shutdownRequested', 'shutdownAcknowledged',
        'workerChildExitConfirmed', 'workerChildExitCode', 'workerChildExitSignal',
        'workerStdioCloseWaitStatus', 'shutdownTimeoutExpired',
        'terminationFallbackInvoked', 'startupErrorMessageReceived', 'startupFailureSummaryStatus', 'startupFailureDiagnostics',
        'workerOutputDiagnostics', 'patientProfileRequest'
    )
    $optionalDiagnosticTop = @('startupErrorMessageReceived', 'startupFailureSummaryStatus', 'workerOutputDiagnostics')
    $allowedOutcomes = @('ready-and-stopped', 'startup-failed', 'readiness-failed', 'shutdown-failed', 'worker-exit-unconfirmed', 'worker-exit-failed', 'worker-create-failed')
    $allowedStages = @('worker-create', 'worker-start', 'worker-stop', 'complete')
    $allowedSignals = @(
        'SIGABRT', 'SIGALRM', 'SIGBREAK', 'SIGBUS', 'SIGCHLD', 'SIGCONT', 'SIGFPE', 'SIGHUP',
        'SIGILL', 'SIGINT', 'SIGIO', 'SIGIOT', 'SIGKILL', 'SIGPIPE', 'SIGQUIT', 'SIGSEGV',
        'SIGSTOP', 'SIGTERM', 'SIGTRAP', 'SIGTSTP', 'SIGTTIN', 'SIGTTOU', 'SIGUNUSED', 'SIGURG', 'SIGUSR1',
        'SIGUSR2', 'SIGVTALRM', 'SIGWINCH', 'SIGXCPU', 'SIGXFSZ'
    )

    if ($null -eq $Value -or $Value -is [array] -or $Value -is [string] -or $Value -is [valuetype]) {
        return [pscustomobject]@{ valid = $false; category = 'report-invalid-shape'; report = $null }
    }
    $names = @($Value.PSObject.Properties | ForEach-Object Name)
    $requiredTop = @($allowedTop | Where-Object { $_ -cnotin $optionalDiagnosticTop })
    if (@($names | Where-Object { $_ -cnotin $allowedTop }).Count -gt 0 -or
        @($requiredTop | Where-Object { $_ -notin $names }).Count -gt 0) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
    }
    foreach ($name in $requiredTop) {
        if ($null -eq $Value.PSObject.Properties[$name]) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
    }
    if (
        $Value.schemaVersion -isnot [int] -or $Value.schemaVersion -ne 1 -or $Value.outcome -isnot [string] -or
        $Value.outcome -cnotin $allowedOutcomes -or $Value.stage -isnot [string] -or $Value.stage -cnotin $allowedStages
    ) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
    }
    foreach ($name in @('startupAttempted', 'readyAcknowledged', 'startupFailureObserved', 'readinessFailureObserved', 'shutdownFailureObserved', 'shutdownOperationRejected', 'workerExitFailureObserved', 'shutdownRequested', 'shutdownAcknowledged', 'workerChildExitConfirmed', 'shutdownTimeoutExpired', 'terminationFallbackInvoked')) {
        if ($Value.PSObject.Properties[$name].Value -isnot [bool]) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
    }
    if ($null -ne $Value.startupErrorMessageReceived -and $Value.startupErrorMessageReceived -isnot [bool]) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
    }
    $hasStartupFailureSummaryStatus = $null -ne $Value.PSObject.Properties['startupFailureSummaryStatus']
    $startupFailureSummaryStatus = 'unavailable'
    if ($hasStartupFailureSummaryStatus) {
        if ($Value.startupFailureSummaryStatus -isnot [string] -or
            $Value.startupFailureSummaryStatus -cnotin @('valid', 'missing-or-malformed', 'unavailable')) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
        $startupFailureSummaryStatus = $Value.startupFailureSummaryStatus
    }
    $exitCode = $Value.workerChildExitCode
    if ($null -ne $exitCode -and ($exitCode -isnot [int] -or $exitCode -lt 0 -or $exitCode -gt 255)) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
    }
    $exitSignal = $Value.workerChildExitSignal
    if ($null -ne $exitSignal -and ($exitSignal -isnot [string] -or $exitSignal -cnotin $allowedSignals)) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
    }
    if ($Value.workerChildExitConfirmed) {
        if (($null -eq $exitCode) -eq ($null -eq $exitSignal)) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
        }
    } elseif ($null -ne $exitCode -or $null -ne $exitSignal) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($null -ne $Value.workerStdioCloseWaitStatus -and ($Value.workerStdioCloseWaitStatus -isnot [string] -or $Value.workerStdioCloseWaitStatus -cnotin @('confirmed', 'timed-out', 'not-awaited'))) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
    }
    if ($exitSignal -and $null -ne $exitCode) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }

    $startup = $null
    if ($null -ne $Value.startupFailureDiagnostics) {
        $source = $Value.startupFailureDiagnostics
        $allowedStartup = @('errorName', 'errorCode', 'sourceCategory', 'resourceCategory', 'phase', 'childExitCode', 'childExitSignal', 'readyAcknowledged')
        if ($source -is [array] -or $source -is [string] -or $source -is [valuetype]) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
        $startupNames = @($source.PSObject.Properties | ForEach-Object Name)
        if (
            $startupNames.Count -ne $allowedStartup.Count -or
            @($startupNames | Where-Object { $_ -cnotin $allowedStartup }).Count -gt 0
        ) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
        $allowedErrorNames = @('Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'AggregateError', 'InvariantError', 'ChunkLoadError', 'ModuleNotFoundError')
        $allowedCodes = @('ENOENT', 'EACCES', 'EPERM', 'EADDRINUSE', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_REQUIRE_ESM', 'ERR_INVALID_MODULE_SPECIFIER', '28P01', '42501', '42P01', '3D000', '08001', '08006')
        $allowedSources = @('module-resolver', 'next-compiler', 'worker', 'filesystem', 'unknown')
        $allowedResources = @('missing-module', 'missing-generated-file', 'missing-directory', 'unknown')
        $startupCode = $source.childExitCode
        if ($null -ne $source.errorName -and ($source.errorName -isnot [string] -or $source.errorName -cnotin $allowedErrorNames)) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
        if ($null -ne $source.errorCode -and ($source.errorCode -isnot [string] -or $source.errorCode -cnotin $allowedCodes)) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
        if (
            $source.sourceCategory -isnot [string] -or $source.sourceCategory -cnotin $allowedSources -or
            $source.resourceCategory -isnot [string] -or $source.resourceCategory -cnotin $allowedResources -or
            $source.phase -cne 'startup' -or $source.readyAcknowledged -isnot [bool] -or
            ($null -ne $startupCode -and ($startupCode -isnot [int] -or $startupCode -lt 0 -or $startupCode -gt 255)) -or
            ($null -ne $source.childExitSignal -and ($source.childExitSignal -isnot [string] -or $source.childExitSignal -cnotin $allowedSignals)) -or
            ($null -ne $source.childExitCode -and $null -ne $source.childExitSignal) -or
            $source.readyAcknowledged
        ) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
        $startup = [ordered]@{
            errorName = $source.errorName
            errorCode = $source.errorCode
            sourceCategory = $source.sourceCategory
            resourceCategory = $source.resourceCategory
            phase = 'startup'
            childExitCode = $startupCode
            childExitSignal = $source.childExitSignal
            readyAcknowledged = $source.readyAcknowledged
        }
    }

    $output = $null
    if ($null -ne $Value.workerOutputDiagnostics) {
        $sourceOutput = $Value.workerOutputDiagnostics
        $allowedOutput = @('available', 'phase', 'eventCount', 'events', 'droppedEventCount', 'truncated')
        if ($sourceOutput -is [array] -or $sourceOutput -is [string] -or $sourceOutput -is [valuetype]) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
        $outputNames = @($sourceOutput.PSObject.Properties | ForEach-Object Name)
        if ($outputNames.Count -ne $allowedOutput.Count -or @($outputNames | Where-Object { $_ -cnotin $allowedOutput }).Count -gt 0 -or
            $sourceOutput.available -isnot [bool] -or -not $sourceOutput.available -or
            $sourceOutput.phase -isnot [string] -or $sourceOutput.phase -cnotin @('startup', 'request', 'shutdown') -or
            $sourceOutput.eventCount -isnot [int] -or $sourceOutput.eventCount -lt 0 -or $sourceOutput.eventCount -gt 8 -or
            $sourceOutput.droppedEventCount -isnot [int] -or $sourceOutput.droppedEventCount -lt 0 -or $sourceOutput.droppedEventCount -gt 9999 -or
            $sourceOutput.truncated -isnot [bool] -or $sourceOutput.events -isnot [array] -or
            $sourceOutput.eventCount -ne $sourceOutput.events.Count -or ($sourceOutput.droppedEventCount -gt 0 -and -not $sourceOutput.truncated)) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
        }
        $allowedOutputCategories = @('compiler-output', 'module-resolution-output', 'filesystem-output', 'network-output', 'shutdown-output', 'request-render-output', 'runtime-output')
        $allowedOutputSources = @('patient-profile', 'patient-profile-page', 'hospital-shell', 'next-dev-server', 'next-base-server', 'next-app-render', 'next-route-module', 'next-turbopack')
        $allowedOutputCorrelations = @('temporal-overlap', 'no-overlap', 'unknown')
        $safeEvents = @()
        foreach ($event in $sourceOutput.events) {
            $allowedEvent = @('phase', 'phaseMeaning', 'stream', 'observedAt', 'category', 'classificationBasis', 'errorName', 'errorCode', 'sourceCategory', 'resourceCategory', 'requestCorrelation', 'sourceLabels')
            if ($null -eq $event -or $event -is [array] -or $event -is [string] -or $event -is [valuetype]) {
                return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
            }
            $eventNames = @($event.PSObject.Properties | ForEach-Object Name)
            if ($eventNames.Count -ne $allowedEvent.Count -or @($eventNames | Where-Object { $_ -cnotin $allowedEvent }).Count -gt 0 -or
                $event.phase -isnot [string] -or $event.phase -cnotin @('startup', 'request', 'shutdown') -or
                $event.phaseMeaning -cne 'worker-lifecycle' -or $event.stream -isnot [string] -or $event.stream -cnotin @('stdout', 'stderr') -or
                $event.category -isnot [string] -or $event.category -cnotin $allowedOutputCategories -or
                $event.classificationBasis -cne 'bounded-output-pattern' -or
                ($null -ne $event.errorName -and ($event.errorName -isnot [string] -or $event.errorName -cnotin @('Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'AggregateError', 'InvariantError', 'ChunkLoadError', 'ModuleNotFoundError'))) -or
                ($null -ne $event.errorCode -and ($event.errorCode -isnot [string] -or $event.errorCode -cnotin @('ENOENT', 'EACCES', 'EPERM', 'EADDRINUSE', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_REQUIRE_ESM', 'ERR_INVALID_MODULE_SPECIFIER', '28P01', '42501', '42P01', '3D000', '08001', '08006'))) -or
                $event.sourceCategory -isnot [string] -or $event.sourceCategory -cnotin @('module-resolver', 'next-compiler', 'worker', 'filesystem', 'unknown') -or
                $event.resourceCategory -isnot [string] -or $event.resourceCategory -cnotin @('missing-module', 'missing-generated-file', 'missing-directory', 'unknown') -or
                $event.requestCorrelation -isnot [string] -or $event.requestCorrelation -cnotin $allowedOutputCorrelations -or
                $event.sourceLabels -isnot [array] -or $event.sourceLabels.Count -gt 4 -or
                @($event.sourceLabels | Where-Object { $_ -isnot [string] -or $_ -cnotin $allowedOutputSources }).Count -gt 0) {
                return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
            }
            if ($null -ne $event.observedAt) {
                $parsedTimestamp = [datetime]::MinValue
                if ($event.observedAt -isnot [string] -or $event.observedAt -cnotmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' -or
                    -not [datetime]::TryParseExact($event.observedAt, 'yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AssumeUniversal, [ref]$parsedTimestamp)) {
                    return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
                }
            }
            $safeEvents += [ordered]@{
                phase = $event.phase; phaseMeaning = 'worker-lifecycle'; stream = $event.stream; observedAt = $event.observedAt
                category = $event.category; classificationBasis = 'bounded-output-pattern'; errorName = $event.errorName
                errorCode = $event.errorCode; sourceCategory = $event.sourceCategory; resourceCategory = $event.resourceCategory
                requestCorrelation = $event.requestCorrelation; sourceLabels = @($event.sourceLabels)
            }
        }
        $output = [ordered]@{
            available = $true; phase = $sourceOutput.phase; eventCount = $safeEvents.Count; events = @($safeEvents)
            droppedEventCount = $sourceOutput.droppedEventCount; truncated = $sourceOutput.truncated
        }
        if ((ConvertTo-Json -InputObject $output -Depth 8 -Compress).Length -gt 2400) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-size'; report = $null }
        }
    }
    if ($Value.startupErrorMessageReceived -and (-not $Value.startupAttempted -or $Value.readyAcknowledged -or -not $Value.startupFailureObserved)) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($hasStartupFailureSummaryStatus) {
        if ($startupFailureSummaryStatus -cin @('valid', 'missing-or-malformed')) {
            if ($Value.startupErrorMessageReceived -ne $true -or $null -eq $startup -or
                -not $Value.startupAttempted -or $Value.readyAcknowledged -or -not $Value.startupFailureObserved) {
                return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
            }
        } elseif ($Value.startupErrorMessageReceived -ne $false) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
        }
    }

    $request = $Value.patientProfileRequest
    $allowedRequestFailures = @('request-timeout', 'request-failed', 'response-too-large', 'response-incomplete')
    if ($null -eq $request -or $request -is [array] -or $request -is [string] -or $request -is [valuetype]) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
    }
    $requestNames = @($request.PSObject.Properties | ForEach-Object Name)
    if ($requestNames.Count -ne 4 -or @($requestNames | Where-Object { $_ -cnotin @('attempted', 'statusCode', 'responseCompleted', 'failureCategory') }).Count -gt 0 -or
        $request.attempted -isnot [bool] -or $request.responseCompleted -isnot [bool] -or
        ($null -ne $request.statusCode -and ($request.statusCode -isnot [int] -or $request.statusCode -lt 100 -or $request.statusCode -gt 599)) -or
        ($null -ne $request.failureCategory -and ($request.failureCategory -isnot [string] -or $request.failureCategory -cnotin $allowedRequestFailures))) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-schema'; report = $null }
    }
    if (($request.responseCompleted -and (-not $request.attempted -or $null -eq $request.statusCode)) -or
        ($request.attempted -and -not $Value.readyAcknowledged) -or
        ($request.failureCategory -and -not $request.attempted) -or
        (-not $request.attempted -and ($null -ne $request.statusCode -or $request.responseCompleted -or $null -ne $request.failureCategory))) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }

    $report = [ordered]@{
        schemaVersion = 1
        outcome = $Value.outcome
        stage = $Value.stage
        startupAttempted = $Value.startupAttempted
        readyAcknowledged = $Value.readyAcknowledged
        startupFailureObserved = $Value.startupFailureObserved
        readinessFailureObserved = $Value.readinessFailureObserved
        shutdownFailureObserved = $Value.shutdownFailureObserved
        shutdownOperationRejected = $Value.shutdownOperationRejected
        workerExitFailureObserved = $Value.workerExitFailureObserved
        shutdownRequested = $Value.shutdownRequested
        shutdownAcknowledged = $Value.shutdownAcknowledged
        workerChildExitConfirmed = $Value.workerChildExitConfirmed
        workerChildExitCode = $exitCode
        workerChildExitSignal = $exitSignal
        workerStdioCloseWaitStatus = $Value.workerStdioCloseWaitStatus
        shutdownTimeoutExpired = $Value.shutdownTimeoutExpired
        terminationFallbackInvoked = $Value.terminationFallbackInvoked
        startupErrorMessageReceived = if ($null -ne $Value.PSObject.Properties['startupErrorMessageReceived']) { $Value.startupErrorMessageReceived } else { $null }
        startupFailureSummaryStatus = $startupFailureSummaryStatus
        startupFailureDiagnostics = $startup
        workerOutputDiagnostics = $output
        patientProfileRequest = [ordered]@{
            attempted = $request.attempted
            statusCode = $request.statusCode
            responseCompleted = $request.responseCompleted
            failureCategory = $request.failureCategory
        }
    }
    $stageForOutcome = @{
        'worker-create-failed' = @('worker-create')
        'startup-failed' = @('worker-start')
        'readiness-failed' = @('worker-start')
        'shutdown-failed' = @('worker-stop')
        'worker-exit-unconfirmed' = @('worker-stop')
        'worker-exit-failed' = @('worker-start', 'worker-stop')
        'ready-and-stopped' = @('complete')
    }
    $workerExitFailure = $report.workerChildExitConfirmed -and ($report.workerChildExitCode -ne 0 -or $null -ne $report.workerChildExitSignal)
    $shutdownExpected = $report.readyAcknowledged -or $report.readinessFailureObserved -or $report.shutdownRequested
    $shutdownFailure = $report.shutdownOperationRejected -or ($shutdownExpected -and (
        -not $report.shutdownRequested -or -not $report.shutdownAcknowledged -or
        -not $report.workerChildExitConfirmed -or $report.shutdownTimeoutExpired -or
        $report.terminationFallbackInvoked -or $report.workerStdioCloseWaitStatus -cne 'confirmed'
    ))
    if ($report.workerExitFailureObserved -ne $workerExitFailure -or $report.shutdownFailureObserved -ne $shutdownFailure) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($report.startupFailureObserved -and $report.readyAcknowledged) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($null -ne $startup -and $report.readyAcknowledged) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($report.readinessFailureObserved -and (-not $report.startupAttempted -or $report.readyAcknowledged)) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($report.shutdownAcknowledged -and -not $report.shutdownRequested) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if (($report.shutdownTimeoutExpired -or $report.terminationFallbackInvoked) -and -not $report.shutdownRequested) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($report.terminationFallbackInvoked -and -not $report.shutdownTimeoutExpired) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if (-not $report.startupAttempted -and $report.outcome -cne 'worker-create-failed') {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if (($null -ne $startup) -and -not $report.startupFailureObserved) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($report.shutdownRequested -and -not $report.startupAttempted) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($report.workerStdioCloseWaitStatus -ceq 'confirmed' -and -not $report.workerChildExitConfirmed) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($report.outcome -cnotin @('worker-create-failed', 'worker-exit-unconfirmed') -and -not $report.workerChildExitConfirmed) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    if ($null -ne $startup -and $report.workerChildExitConfirmed) {
        if (($null -ne $startup.childExitCode -and $startup.childExitCode -ne $report.workerChildExitCode) -or ($null -ne $startup.childExitSignal -and $startup.childExitSignal -cne $report.workerChildExitSignal)) {
            return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
        }
    }
    $validOutcome = switch ($report.outcome) {
        'worker-create-failed' {
            -not $report.startupAttempted -and -not $report.readyAcknowledged -and
                -not $report.startupFailureObserved -and -not $report.readinessFailureObserved -and
                -not $report.shutdownRequested -and -not $report.shutdownAcknowledged -and
                -not $report.workerChildExitConfirmed -and $null -eq $report.workerStdioCloseWaitStatus -and
                -not $report.shutdownFailureObserved -and -not $report.shutdownOperationRejected -and
                -not $report.workerExitFailureObserved -and -not $report.shutdownTimeoutExpired -and
                -not $report.patientProfileRequest.attempted -and
                -not $report.terminationFallbackInvoked -and $null -eq $startup
        }
        'startup-failed' { $report.startupAttempted -and -not $report.readyAcknowledged -and $report.startupFailureObserved -and -not $report.shutdownFailureObserved -and -not $report.workerExitFailureObserved }
        'readiness-failed' { $report.startupAttempted -and -not $report.readyAcknowledged -and $report.readinessFailureObserved -and -not $report.startupFailureObserved -and -not $report.shutdownFailureObserved -and -not $report.workerExitFailureObserved }
        'shutdown-failed' { $report.startupAttempted -and $report.shutdownFailureObserved }
        'worker-exit-unconfirmed' { $report.startupAttempted -and -not $report.workerChildExitConfirmed -and -not $report.workerExitFailureObserved }
        'worker-exit-failed' { $report.startupAttempted -and $report.workerChildExitConfirmed -and $report.workerExitFailureObserved -and -not $report.shutdownFailureObserved }
        'ready-and-stopped' {
            $report.startupAttempted -and $report.readyAcknowledged -and -not $report.startupFailureObserved -and
                -not $report.readinessFailureObserved -and -not $report.shutdownFailureObserved -and
                -not $report.shutdownOperationRejected -and -not $report.workerExitFailureObserved -and
                $report.shutdownRequested -and $report.shutdownAcknowledged -and $report.workerChildExitConfirmed -and
                $report.workerChildExitCode -eq 0 -and $null -eq $report.workerChildExitSignal -and
                $report.workerStdioCloseWaitStatus -ceq 'confirmed' -and
                -not $report.shutdownTimeoutExpired -and -not $report.terminationFallbackInvoked -and $null -eq $startup -and
                $report.patientProfileRequest.attempted
        }
    }
    if ($report.stage -cnotin $stageForOutcome[$report.outcome] -or -not $validOutcome) {
        return [pscustomobject]@{ valid = $false; category = 'receipt-invalid-semantics'; report = $null }
    }
    [pscustomobject]@{ valid = $true; category = $null; report = [pscustomobject]$report }
}

function Invoke-HmsDiagnosticNode {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$NodeExecutable,
        [Parameter(Mandatory = $true)][string]$FixturePath,
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$ScriptSource,
        [ValidateRange(1, 300000)][int]$TimeoutMilliseconds = 120000,
        [scriptblock]$Cleanup,
        [scriptblock]$PipeCaptureFactory
    )

    $result = [ordered]@{
        outcome = 'failed'
        parentProcessSucceeded = $false
        failure = $null
        cleanupFailure = $null
        processStartConfirmed = $false
        processExitConfirmed = $false
        processTreeContainmentConfirmed = $false
        processTreeTerminationRequested = $false
        processTreeTerminationRequestAccepted = $false
        processTreeExitConfirmed = $false
        processTreeActiveProcessCount = $null
        processTreeKillOnJobCloseConfigured = $false
        processTreeZeroActiveProcessesBeforeClose = $false
        processTreeHandleCloseRequested = $false
        processTreeHandleCloseAccepted = $false
        processTreeHandleCloseConfirmed = $false
        processTreeApiFailure = $null
        terminationRequested = $false
        exitCode = $null
        stdoutBytesRead = 0
        stderrBytesRead = 0
        stdoutCaptured = $false
        stderrCaptured = $false
        stdoutHasContent = $false
        stderrHasContent = $false
        stdoutLimitExceeded = $false
        stderrLimitExceeded = $false
        stdioCloseConfirmed = $false
        stdioReadersCompleted = $false
        stdoutReaderStarted = $false
        stderrReaderStarted = $false
        stdoutReaderCompleted = $false
        stderrReaderCompleted = $false
        stdoutReaderLoopExited = $false
        stderrReaderLoopExited = $false
        stdoutReaderTaskCompleted = $false
        stderrReaderTaskCompleted = $false
        stdoutReaderWaitConfirmed = $false
        stderrReaderWaitConfirmed = $false
        readerCancelWaitConfirmed = $false
        readerPostDisposeWaitConfirmed = $false
        stdoutReaderCancellationRequested = $false
        stderrReaderCancellationRequested = $false
        stdoutReaderDisposed = $false
        stderrReaderDisposed = $false
        receiptStatus = 'not-read'
        report = $null
        cleanupAttempted = $false
        cleanupStatus = 'not-requested'
        retentionReceipt = $null
        terminationRequestAccepted = $false
    }
    $process = $null
    $processTree = $null
    $processTreeAssigned = $false
    $launchGateReleased = $false
    $stdoutCapture = $null
    $stderrCapture = $null
    $scriptFilePath = $null
    $scriptFileStream = $null
    $clock = $null
    $launchGatePath = $null
    $stage = 'process-start'
    $failure = $null
    $cleanupFailure = $null

    try {
        $fixturePathIsRooted = [System.IO.Path]::IsPathRooted($FixturePath)
        $fixturePathExists = Test-Path -LiteralPath $FixturePath -PathType Container
        if (-not $fixturePathIsRooted -or -not $fixturePathExists -or -not [System.IO.Path]::IsPathRooted($NodeExecutable)) {
            $failure = New-HmsDiagnosticFailure -Stage 'input-validation' -Category 'invalid-input' -Exception ([System.ArgumentException]::new())
        } else {
            $sourceBytes = [System.Text.Encoding]::UTF8.GetByteCount($ScriptSource)
            $gatePrefix = "'use strict';`nconst __hmsFs=require('node:fs');`nconst __hmsGate=process.env.HMS_DIAGNOSTIC_START_GATE;`nif(!__hmsGate)process.exit(78);`nconst __hmsDeadline=Date.now()+15000;`nwhile(!__hmsFs.existsSync(__hmsGate)){if(Date.now()>=__hmsDeadline)process.exit(79);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);}`ndelete process.env.HMS_DIAGNOSTIC_START_GATE;`n"
            $gateBytes = [System.Text.Encoding]::UTF8.GetByteCount($gatePrefix)
            if (($sourceBytes + $gateBytes) -gt $script:HmsDiagnosticLimits.scriptBytes) {
                $failure = New-HmsDiagnosticFailure -Stage 'input-validation' -Category 'script-source-too-large' -Exception ([System.IO.InvalidDataException]::new())
            }
        }
        if (-not $failure) {
            if (Test-HmsDiagnosticFixtureHasEnvironmentFiles -FixturePath $FixturePath) {
                $failure = New-HmsDiagnosticFailure -Stage 'input-validation' -Category 'unsafe-fixture-environment' -Exception ([System.IO.InvalidDataException]::new())
            }
        }
        if (-not $failure) {
            $stage = 'script-write'
            $scriptBytes = [System.Text.Encoding]::UTF8.GetBytes($gatePrefix + $ScriptSource)
            $scriptFilePath = Join-Path ([System.IO.Path]::GetFullPath($FixturePath)) ('.hms-diagnostic-' + [Guid]::NewGuid().ToString('N') + '.cjs')
            if ($scriptFilePath.Contains('"')) { throw [System.ArgumentException]::new() }
            $launchGatePath = Join-Path ([System.IO.Path]::GetFullPath($FixturePath)) ('.hms-diagnostic-start-' + [Guid]::NewGuid().ToString('N') + '.gate')
            if (Test-Path -LiteralPath $launchGatePath) { throw [System.IO.IOException]::new() }
            try {
                $scriptFileStream = [System.IO.File]::Open($scriptFilePath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
                $scriptFileStream.Write($scriptBytes, 0, $scriptBytes.Length)
                $scriptFileStream.Flush()
            } finally {
                if ($scriptFileStream) { $scriptFileStream.Dispose(); $scriptFileStream = $null }
            }

            $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
            $startInfo.FileName = $NodeExecutable
            $startInfo.Arguments = '"' + $scriptFilePath + '"'
            $startInfo.WorkingDirectory = [System.IO.Path]::GetFullPath($FixturePath)
            $startInfo.UseShellExecute = $false
            $startInfo.CreateNoWindow = $true
            $startInfo.RedirectStandardInput = $false
            $startInfo.RedirectStandardOutput = $true
            $startInfo.RedirectStandardError = $true
            $startInfo.EnvironmentVariables.Clear()
            foreach ($name in @('PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP')) {
                $value = [System.Environment]::GetEnvironmentVariable($name, 'Process')
                if (-not [string]::IsNullOrEmpty($value)) { $startInfo.EnvironmentVariables[$name] = $value }
            }
            $startInfo.EnvironmentVariables['NODE_ENV'] = 'development'
            $startInfo.EnvironmentVariables['NEXT_TELEMETRY_DISABLED'] = '1'
            $startInfo.EnvironmentVariables['HMS_ISOLATED_DIAGNOSTIC_FIXTURE'] = [System.IO.Path]::GetFullPath($FixturePath)
            $startInfo.EnvironmentVariables['HMS_DIAGNOSTIC_START_GATE'] = $launchGatePath

            $stage = 'process-tree-create'
            $processTree = [HmsDiagnosticProcessTree]::CreateOwned()
            $result.processTreeKillOnJobCloseConfigured = $processTree.KillOnJobCloseConfigured
            $process = [System.Diagnostics.Process]::new()
            $process.StartInfo = $startInfo
            $clock = [System.Diagnostics.Stopwatch]::StartNew()
            $stage = 'process-start'
            if (-not $process.Start()) { throw [System.InvalidOperationException]::new() }
            $result.processStartConfirmed = $true
            $stage = 'process-tree-containment'
            $processTree.Assign($process)
            $processTreeAssigned = $true
            $result.processTreeContainmentConfirmed = $true
            $stage = 'stdout-capture'
            if ($PipeCaptureFactory) { $stdoutCapture = & $PipeCaptureFactory 'stdout' $process.StandardOutput.BaseStream $script:HmsDiagnosticLimits.stdoutBytes $true }
            else { $stdoutCapture = [HmsDiagnosticPipeCapture]::Start($process.StandardOutput.BaseStream, $script:HmsDiagnosticLimits.stdoutBytes, $true) }
            $result.stdoutReaderStarted = $null -ne $stdoutCapture
            $stage = 'stderr-capture'
            if ($PipeCaptureFactory) { $stderrCapture = & $PipeCaptureFactory 'stderr' $process.StandardError.BaseStream $script:HmsDiagnosticLimits.stderrBytes $false }
            else { $stderrCapture = [HmsDiagnosticPipeCapture]::Start($process.StandardError.BaseStream, $script:HmsDiagnosticLimits.stderrBytes, $false) }
            $result.stderrReaderStarted = $null -ne $stderrCapture

            $gateStream = [System.IO.File]::Open($launchGatePath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)
            try { $gateStream.WriteByte(1); $gateStream.Flush() }
            finally { $gateStream.Dispose() }
            $launchGateReleased = $true

            $stage = 'process-wait'
            while (-not $process.HasExited) {
                if ($stdoutCapture.Overflow) {
                    $failure = New-HmsDiagnosticFailure -Stage 'stdout-capture' -Category 'stdout-limit-exceeded' -Exception ([System.IO.InvalidDataException]::new())
                    $result.stdoutLimitExceeded = $true
                    break
                }
                if ($stderrCapture.Overflow) {
                    $failure = New-HmsDiagnosticFailure -Stage 'stderr-capture' -Category 'stderr-limit-exceeded' -Exception ([System.IO.InvalidDataException]::new())
                    $result.stderrLimitExceeded = $true
                    break
                }
                $remaining = $TimeoutMilliseconds - [int]$clock.ElapsedMilliseconds
                if ($remaining -le 0) {
                    $failure = New-HmsDiagnosticFailure -Stage 'process-wait' -Category 'process-timeout' -Exception ([System.TimeoutException]::new())
                    break
                }
                $null = $process.WaitForExit([Math]::Min(50, $remaining))
            }
            if (-not $process.HasExited) {
                $result.terminationRequested = $true
                if ($processTreeAssigned) {
                    $result.processTreeTerminationRequested = $true
                    try { $result.processTreeTerminationRequestAccepted = $processTree.Terminate(1) } catch { }
                    $result.terminationRequestAccepted = $result.processTreeTerminationRequestAccepted
                } elseif (-not $launchGateReleased) {
                    try { $process.Kill(); $result.terminationRequestAccepted = $true } catch { }
                }
                if ($process.WaitForExit($script:HmsDiagnosticLimits.exitWaitMilliseconds)) {
                    $result.processExitConfirmed = $true
                    $result.exitCode = $process.ExitCode
                }
            } else {
                $result.processExitConfirmed = $true
                $result.exitCode = $process.ExitCode
            }
            $stage = 'process-tree-wait'
            $result.processTreeExitConfirmed = Wait-HmsDiagnosticProcessTreeExit -ProcessTree $processTree -Assigned $processTreeAssigned -GateReleased $launchGateReleased -ParentExitConfirmed $result.processExitConfirmed -TimeoutMilliseconds $script:HmsDiagnosticLimits.processTreeWaitMilliseconds
            $result.processTreeActiveProcessCount = Get-HmsDiagnosticProcessTreeActiveCount -ProcessTree $processTree -Assigned $processTreeAssigned
            if ($processTree.LastApiFailure) { $result.processTreeApiFailure = $processTree.LastApiFailure }
            if (-not $result.processTreeExitConfirmed) {
                $result.processTreeTerminationRequested = $processTreeAssigned
                if ($processTreeAssigned) {
                    try { $result.processTreeTerminationRequestAccepted = $processTree.Terminate(1) } catch { }
                    $result.terminationRequested = $true
                    $result.terminationRequestAccepted = $result.processTreeTerminationRequestAccepted
                    $result.processTreeExitConfirmed = Wait-HmsDiagnosticProcessTreeExit -ProcessTree $processTree -Assigned $true -GateReleased $launchGateReleased -ParentExitConfirmed $result.processExitConfirmed -TimeoutMilliseconds $script:HmsDiagnosticLimits.exitWaitMilliseconds
                    $result.processTreeActiveProcessCount = Get-HmsDiagnosticProcessTreeActiveCount -ProcessTree $processTree -Assigned $true
                    if ($processTree.LastApiFailure) { $result.processTreeApiFailure = $processTree.LastApiFailure }
                }
                if (-not $failure) {
                    $failure = New-HmsDiagnosticFailure -Stage 'process-tree-wait' -Category 'process-tree-exit-unconfirmed' -Exception ([System.TimeoutException]::new())
                }
            }
            $clock.Stop()

            if ($result.processExitConfirmed) {
                $drains = [System.Threading.Tasks.Task[]]@($stdoutCapture.ReaderTask, $stderrCapture.ReaderTask)
                try { $result.stdioCloseConfirmed = [System.Threading.Tasks.Task]::WaitAll($drains, $script:HmsDiagnosticLimits.stdioDrainMilliseconds) }
                catch { $result.stdioCloseConfirmed = $false }
                $result.stdoutReaderTaskCompleted = $stdoutCapture.ReaderTask.IsCompleted
                $result.stderrReaderTaskCompleted = $stderrCapture.ReaderTask.IsCompleted
                $result.stdoutReaderWaitConfirmed = $result.stdoutReaderTaskCompleted
                $result.stderrReaderWaitConfirmed = $result.stderrReaderTaskCompleted
                $result.stdioCloseConfirmed = $result.stdioCloseConfirmed -and $result.stdoutReaderTaskCompleted -and $result.stderrReaderTaskCompleted
                $result.stdoutReaderCompleted = $stdoutCapture.Completed
                $result.stderrReaderCompleted = $stderrCapture.Completed
                $result.stdoutReaderLoopExited = $stdoutCapture.ReaderLoopExited
                $result.stderrReaderLoopExited = $stderrCapture.ReaderLoopExited
                $result.stdioReadersCompleted = $result.stdoutReaderStarted -and $result.stderrReaderStarted -and $result.stdoutReaderCompleted -and $result.stderrReaderCompleted
                $result.stdoutBytesRead = $stdoutCapture.BytesRead
                $result.stderrBytesRead = $stderrCapture.BytesRead
                $result.stdoutHasContent = $stdoutCapture.HasContent
                $result.stderrHasContent = $stderrCapture.HasContent
                $result.stdoutCaptured = $stdoutCapture.Completed
                $result.stderrCaptured = $stderrCapture.Completed
                $result.stdoutLimitExceeded = $result.stdoutLimitExceeded -or $stdoutCapture.Overflow
                $result.stderrLimitExceeded = $result.stderrLimitExceeded -or $stderrCapture.Overflow
                if ($result.stdoutLimitExceeded) { $result.receiptStatus = 'oversized' }

                if (-not $result.stdioCloseConfirmed -and -not $failure) {
                    $failure = New-HmsDiagnosticFailure -Stage 'stdio-drain' -Category 'stdio-drain-timeout' -Exception ([System.TimeoutException]::new())
                } elseif (($stdoutCapture.ReadFailed -or $stderrCapture.ReadFailed) -and -not $failure) {
                    $failure = New-HmsDiagnosticFailure -Stage 'stdio-drain' -Category 'stream-read-failed' -Exception ([System.IO.IOException]::new())
                } elseif (($result.stdoutLimitExceeded -or $result.stderrLimitExceeded) -and -not $failure) {
                    $limitStage = if ($result.stdoutLimitExceeded) { 'stdout-capture' } else { 'stderr-capture' }
                    $limitCategory = if ($result.stdoutLimitExceeded) { 'stdout-limit-exceeded' } else { 'stderr-limit-exceeded' }
                    $failure = New-HmsDiagnosticFailure -Stage $limitStage -Category $limitCategory -Exception ([System.IO.InvalidDataException]::new())
                }
                if (-not $failure -and $result.stdioCloseConfirmed) {
                    $stage = 'report-parse'
                    $stdoutBytes = $stdoutCapture.GetRetainedBytes()
                    if ($stdoutBytes.Length -eq 0) {
                        $result.receiptStatus = 'empty'
                        $failure = New-HmsDiagnosticFailure -Stage 'report-parse' -Category 'report-empty' -Exception ([System.IO.InvalidDataException]::new())
                    } elseif ($stdoutBytes.Length -gt $script:HmsDiagnosticLimits.receiptBytes) {
                        $result.receiptStatus = 'oversized'
                        $failure = New-HmsDiagnosticFailure -Stage 'report-parse' -Category 'receipt-too-large' -Exception ([System.IO.InvalidDataException]::new())
                    } else {
                        try {
                            $stdoutText = [System.Text.UTF8Encoding]::new($false, $true).GetString($stdoutBytes)
                            $parsed = ConvertFrom-Json -InputObject $stdoutText -ErrorAction Stop
                            $validated = Convert-HmsDiagnosticReceipt -Value $parsed
                            if (-not $validated.valid) {
                                $result.receiptStatus = 'invalid'
                                $failure = New-HmsDiagnosticFailure -Stage 'report-validation' -Category $validated.category -Exception ([System.IO.InvalidDataException]::new())
                            } else {
                                $result.report = $validated.report
                                $result.receiptStatus = 'valid'
                            }
                        } catch {
                            $result.receiptStatus = 'invalid'
                            $failure = New-HmsDiagnosticFailure -Stage 'report-parse' -Category 'report-invalid-json' -Exception $_.Exception
                        }
                    }
                }
            } else {
                $failure = if ($failure) { $failure } else { New-HmsDiagnosticFailure -Stage 'process-wait' -Category 'process-exit-unconfirmed' -Exception ([System.TimeoutException]::new()) }
            }
        }
    } catch {
        if (-not $failure) {
            $category = switch ($stage) {
                'process-start' { 'process-start-failed' }
                'process-tree-create' { 'process-tree-create-failed' }
                'script-write' { 'script-file-write-failed' }
                'process-tree-containment' { 'process-tree-containment-failed' }
                'stdout-capture' { 'stream-read-failed' }
                'stderr-capture' { 'stream-read-failed' }
                'process-tree-wait' { 'process-tree-termination-failed' }
                default { 'invalid-input' }
            }
            if ($processTree -and $processTree.LastApiFailure) { $result.processTreeApiFailure = $processTree.LastApiFailure }
            $failure = New-HmsDiagnosticFailure -Stage $stage -Category $category -Exception $_.Exception
        }
    } finally {
        if ($clock) { $clock.Stop() }
        if ($scriptFileStream) { try { $scriptFileStream.Dispose() } catch { } }
        if ($process -and $result.processStartConfirmed) {
            try {
                if (-not $process.HasExited) {
                    $result.terminationRequested = $true
                    if ($processTreeAssigned) {
                        $result.processTreeTerminationRequested = $true
                        try { $result.processTreeTerminationRequestAccepted = $processTree.Terminate(1) } catch { }
                        $result.terminationRequestAccepted = $result.processTreeTerminationRequestAccepted
                    } elseif (-not $launchGateReleased) {
                        $process.Kill()
                        $result.terminationRequestAccepted = $true
                    }
                    if ($process.WaitForExit($script:HmsDiagnosticLimits.exitWaitMilliseconds)) {
                        $result.processExitConfirmed = $true
                        $result.exitCode = $process.ExitCode
                    }
                } elseif (-not $result.processExitConfirmed) {
                    $result.processExitConfirmed = $true
                    $result.exitCode = $process.ExitCode
                }
            } catch { }
            if ($processTreeAssigned -and -not $result.processTreeExitConfirmed) {
                $result.processTreeExitConfirmed = Wait-HmsDiagnosticProcessTreeExit -ProcessTree $processTree -Assigned $true -GateReleased $launchGateReleased -ParentExitConfirmed $result.processExitConfirmed -TimeoutMilliseconds $script:HmsDiagnosticLimits.exitWaitMilliseconds
                $result.processTreeActiveProcessCount = Get-HmsDiagnosticProcessTreeActiveCount -ProcessTree $processTree -Assigned $true
                if ($processTree.LastApiFailure) { $result.processTreeApiFailure = $processTree.LastApiFailure }
                if (-not $result.processTreeExitConfirmed -and -not $result.processTreeTerminationRequested) {
                    $result.processTreeTerminationRequested = $true
                    $result.terminationRequested = $true
                    try { $result.processTreeTerminationRequestAccepted = $processTree.Terminate(1) } catch { }
                    $result.terminationRequestAccepted = $result.processTreeTerminationRequestAccepted
                    $result.processTreeExitConfirmed = Wait-HmsDiagnosticProcessTreeExit -ProcessTree $processTree -Assigned $true -GateReleased $launchGateReleased -ParentExitConfirmed $result.processExitConfirmed -TimeoutMilliseconds $script:HmsDiagnosticLimits.exitWaitMilliseconds
                    $result.processTreeActiveProcessCount = Get-HmsDiagnosticProcessTreeActiveCount -ProcessTree $processTree -Assigned $true
                    if ($processTree.LastApiFailure) { $result.processTreeApiFailure = $processTree.LastApiFailure }
                }
            } elseif (-not $processTreeAssigned -and -not $launchGateReleased -and $result.processExitConfirmed) {
                $result.processTreeExitConfirmed = $true
            }
        }

        $startedCaptures = @(
            if ($result.stdoutReaderStarted -and $stdoutCapture) { $stdoutCapture }
            if ($result.stderrReaderStarted -and $stderrCapture) { $stderrCapture }
        )
        foreach ($capture in $startedCaptures) {
            if ($failure -or -not $capture.Completed) {
                if ($capture -eq $stdoutCapture) { $result.stdoutReaderCancellationRequested = $true }
                if ($capture -eq $stderrCapture) { $result.stderrReaderCancellationRequested = $true }
                try { $capture.CancelPendingRead() } catch { }
            }
        }
        if ($startedCaptures.Count -gt 0) {
            try {
                $readerTasks = [System.Threading.Tasks.Task[]]@($startedCaptures | ForEach-Object { $_.ReaderTask })
                $readerWaitConfirmed = [System.Threading.Tasks.Task]::WaitAll($readerTasks, $script:HmsDiagnosticLimits.readerCancelMilliseconds)
            } catch { $readerWaitConfirmed = $false }
            $result.readerCancelWaitConfirmed = $readerWaitConfirmed
            foreach ($capture in $startedCaptures) {
                if (-not $capture.Completed) {
                    try { $capture.DisposeCapture() } catch { }
                    if ($capture -eq $stdoutCapture) { $result.stdoutReaderDisposed = $true }
                    if ($capture -eq $stderrCapture) { $result.stderrReaderDisposed = $true }
                }
            }
            try {
                $readerWaitAfterDisposeConfirmed = [System.Threading.Tasks.Task]::WaitAll($readerTasks, $script:HmsDiagnosticLimits.readerCancelMilliseconds)
            } catch { $readerWaitAfterDisposeConfirmed = $false }
            $result.readerPostDisposeWaitConfirmed = $readerWaitAfterDisposeConfirmed
        }
        $result.stdoutReaderCompleted = $result.stdoutReaderStarted -and $null -ne $stdoutCapture -and $stdoutCapture.Completed
        $result.stderrReaderCompleted = $result.stderrReaderStarted -and $null -ne $stderrCapture -and $stderrCapture.Completed
        $result.stdoutReaderTaskCompleted = $result.stdoutReaderStarted -and $null -ne $stdoutCapture -and $null -ne $stdoutCapture.ReaderTask -and $stdoutCapture.ReaderTask.IsCompleted
        $result.stderrReaderTaskCompleted = $result.stderrReaderStarted -and $null -ne $stderrCapture -and $null -ne $stderrCapture.ReaderTask -and $stderrCapture.ReaderTask.IsCompleted
        $result.stdoutReaderWaitConfirmed = $result.stdoutReaderTaskCompleted
        $result.stderrReaderWaitConfirmed = $result.stderrReaderTaskCompleted
        $result.stdoutReaderLoopExited = $result.stdoutReaderStarted -and $null -ne $stdoutCapture -and $stdoutCapture.ReaderLoopExited
        $result.stderrReaderLoopExited = $result.stderrReaderStarted -and $null -ne $stderrCapture -and $stderrCapture.ReaderLoopExited
        $result.stdioReadersCompleted = $result.stdoutReaderCompleted -and $result.stderrReaderCompleted
        $result.stdioCloseConfirmed = $result.stdioCloseConfirmed -and $result.stdoutReaderTaskCompleted -and $result.stderrReaderTaskCompleted
        if ($result.processStartConfirmed -and -not $result.stdoutReaderTaskCompleted -and -not $failure) {
            $failure = New-HmsDiagnosticFailure -Stage 'stdout-capture' -Category 'reader-task-unresolved' -Exception ([System.TimeoutException]::new())
        } elseif ($result.processStartConfirmed -and -not $result.stderrReaderTaskCompleted -and -not $failure) {
            $failure = New-HmsDiagnosticFailure -Stage 'stderr-capture' -Category 'reader-task-unresolved' -Exception ([System.TimeoutException]::new())
        }
        foreach ($capture in $startedCaptures) {
            try { $capture.DisposeCapture() } catch { }
            if ($capture -eq $stdoutCapture) { $result.stdoutReaderDisposed = $true }
            if ($capture -eq $stderrCapture) { $result.stderrReaderDisposed = $true }
        }

        if ($processTree) {
            try {
                if ($null -eq $result.processTreeActiveProcessCount) {
                    $result.processTreeActiveProcessCount = Get-HmsDiagnosticProcessTreeActiveCount -ProcessTree $processTree -Assigned $processTreeAssigned
                }
                $result.processTreeZeroActiveProcessesBeforeClose = $processTree.ZeroActiveProcessesObserved -and $result.processTreeActiveProcessCount -eq 0
                if ($result.processTreeZeroActiveProcessesBeforeClose) {
                    $result.processTreeHandleCloseRequested = $true
                    $result.processTreeHandleCloseAccepted = $processTree.CloseOwned()
                    $result.processTreeHandleCloseConfirmed = $processTree.CloseSucceeded
                    if ($processTree.LastApiFailure) { $result.processTreeApiFailure = $processTree.LastApiFailure }
                    if (-not $result.processTreeHandleCloseConfirmed -and -not $failure) {
                        $failure = New-HmsDiagnosticFailure -Stage 'process-tree-wait' -Category 'process-tree-handle-close-failed' -Exception ([System.InvalidOperationException]::new())
                    }
                } else {
                    $result.processTreeApiFailure = if ($processTree.LastApiFailure) { $processTree.LastApiFailure } else { 'active-process-count-unconfirmed' }
                }
            } catch {
                $result.processTreeHandleCloseRequested = $true
                $result.processTreeApiFailure = 'handle-close-failed'
                if (-not $failure) { $failure = New-HmsDiagnosticFailure -Stage 'process-tree-wait' -Category 'process-tree-handle-close-failed' -Exception $_.Exception }
            }
        }
        if ($Cleanup) {
            $result.cleanupAttempted = $true
            $cleanupBlockStatus = Get-HmsDiagnosticCleanupBlockStatus -Result ([pscustomobject]$result)
            if ($cleanupBlockStatus) {
                $result.cleanupStatus = $cleanupBlockStatus
            } else {
                try {
                    $cleanupDisposition = & $Cleanup ([pscustomobject]$result)
                    if ($cleanupDisposition -and $cleanupDisposition.PSObject.Properties['cleanupStatus'] -and
                        $cleanupDisposition.cleanupStatus -ceq 'retained-pending-manual-cleanup') {
                        $result.cleanupStatus = 'retained-pending-manual-cleanup'
                        $result.retentionReceipt = $cleanupDisposition.retentionReceipt
                    } else {
                        $result.cleanupStatus = 'callback-completed'
                    }
                } catch {
                    if ($_.Exception -is [HmsDiagnosticCleanupBlockedException]) {
                        $result.cleanupStatus = 'blocked-race-safe-delete-unavailable'
                        if (-not $failure) { $failure = New-HmsDiagnosticFailure -Stage 'cleanup' -Category 'cleanup-race-safe-delete-unavailable' -Exception $_.Exception }
                    } else {
                        $result.cleanupStatus = 'callback-failed'
                        $cleanupFailure = New-HmsDiagnosticFailure -Stage 'cleanup' -Category 'cleanup-failed' -Exception $_.Exception
                    }
                }
            }
        }
        if ($process) {
            try { $process.Dispose() } catch {
                if (-not $cleanupFailure) { $cleanupFailure = New-HmsDiagnosticFailure -Stage 'cleanup' -Category 'cleanup-failed' -Exception $_.Exception }
            }
        }
    }

    if (-not $failure -and $result.processStartConfirmed -and -not $result.processExitConfirmed) {
        $failure = New-HmsDiagnosticFailure -Stage 'process-wait' -Category 'process-exit-unconfirmed' -Exception ([System.TimeoutException]::new())
    }
    if (-not $failure -and $result.exitCode -ne 0) {
        $failure = New-HmsDiagnosticFailure -Stage 'process-wait' -Category 'child-exit-nonzero' -Exception ([System.InvalidOperationException]::new())
    }
    if (-not $failure -and $result.receiptStatus -eq 'valid' -and $result.report.outcome -cne 'ready-and-stopped') {
        $workerCategory = switch ($result.report.outcome) {
            'startup-failed' { 'worker-startup-failed' }
            'readiness-failed' { 'worker-readiness-failed' }
            'worker-exit-unconfirmed' { 'worker-exit-unconfirmed' }
            'worker-exit-failed' { 'worker-exit-failed' }
            default { 'worker-shutdown-failed' }
        }
        $failure = New-HmsDiagnosticFailure -Stage 'worker' -Category $workerCategory -Exception ([System.InvalidOperationException]::new())
    }
    if (-not $failure -and $result.receiptStatus -ne 'valid') {
        $failure = New-HmsDiagnosticFailure -Stage 'report-validation' -Category 'receipt-invalid-schema' -Exception ([System.InvalidDataException]::new())
    }
    if (-not $failure -and -not $result.report.workerChildExitConfirmed) {
        $failure = New-HmsDiagnosticFailure -Stage 'worker' -Category 'worker-exit-unconfirmed' -Exception ([System.InvalidOperationException]::new())
    }
    $result.parentProcessSucceeded = $result.processExitConfirmed -and $result.exitCode -eq 0
    if ($failure) {
        $result.failure = $failure
        $result.outcome = 'failed'
    } elseif ($cleanupFailure) {
        $result.failure = $cleanupFailure
        $result.outcome = 'failed'
    } else {
        $result.outcome = 'succeeded'
    }
    $result.cleanupFailure = $cleanupFailure
    [pscustomobject]$result
}
