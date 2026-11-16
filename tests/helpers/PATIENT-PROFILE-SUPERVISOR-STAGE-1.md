# Patient Profile supervisor protocol — Stage 1

This document records the standalone protocol contract implemented in
`patient-profile-supervisor-protocol.mjs`. Stage 1 is deliberately not wired
into `patient-profile-diagnostic-node-launch.ps1`, the isolated diagnostic, or
the wrapper. Passing the offline protocol tests would validate only this
state/receipt model. It would not validate Windows process lifetime, job
membership, handle behavior, ACLs, detachment, named-pipe security, or actual
stream capture.

## Run identity and state sequence

Run IDs are 128-bit cryptographically generated values encoded as exactly 32
lowercase hexadecimal characters. Receipt and recovery APIs require an exact
run-ID match; no path or caller-provided label substitutes for that check.

The state model requires this order:

`initialized → supervisor-started → job-created → worker-launched → worker-assigned → stdout-reader-active → readers-active → accepted → gate-released → observing`

Only after both reader starts and responsibility acceptance may the gate be
released. A bounded observer timeout transitions to `unresolved`; it never
sets diagnostic success. Recovery may resume observation, but an observation
alone cannot promote an old pending receipt to a successful terminal receipt.
Terminal success requires the complete success evidence validated by the
protocol. Terminal failure is distinct from an unresolved pending result.

## Trust boundary: protocol claims versus runtime evidence

Receipt validation checks schema, run-ID match, declared state ordering, and
logical consistency of evidence fields. It does not authenticate the source of
those fields and does not prove that a claimed Windows event occurred. In
particular, `supervisorDetachedConfirmed`, `jobCreated`, job name/ACL/limit
flags, `supervisorOwnedJobBeforeRelease`, reader states, `parentExitConfirmed`,
`processTreeExitConfirmed`, `activeJobMembers`, `jobHandleStatus`, and fixture
ownership flags are caller-supplied claims. Even a protocol-valid
`terminal-success` receipt is not independently verified Windows evidence.
The separate `supervisorExitConfirmed` argument is also a caller claim; this
module does not bind it to a process handle or authenticated process identity.

The Stage 1 recovery classifier checks observation shape and exact run-ID
match, but it is stateless: it cannot authenticate a named Job Object, prove
the observer's identity, enforce freshness, or detect replay of an otherwise
identical observation. Repeated observations remain pending candidates and
never become success or cleanup authorization. A future Windows integration
must obtain observations from authenticated OS handles/queries and a run-bound
channel, validate process and job identity, and enforce freshness or monotonic
sequence state outside this protocol model. Offline tests prove only the
deterministic behavior of this JavaScript contract.

## Receipt and output bounds

The protocol accepts only schema version 1, exact allowlisted property sets,
typed values, bounded counters, and a receipt no larger than 32 KiB. It rejects
unknown fields, cross-run IDs, malformed exit combinations, and gate-release
evidence that predates assignment or both readers. A pending receipt must have
`diagnosticSucceeded: false`; pending receipts can never make fixture cleanup
eligible.

Output limits model a 64 KiB stdout capture and a 16 KiB stderr capture. The
capture primitive stores at most its configured prefix, accounts for later
bytes as discarded, and has no receipt field for raw output. A future reader
must continue draining after the storage limit is reached and must mark the
reader complete only after actual stream EOF. The Stage 1 capture primitive
does not itself open streams or establish EOF.

## Intended Windows lifecycle for a later stage

1. The launcher creates a fresh run ID and starts a separate supervisor with a
   private, run-scoped local IPC endpoint. The supervisor must establish that
   it is outside any inherited Job Object before it can create the worker. If
   breakaway is unavailable or `IsProcessInJob` still reports membership, the
   supervisor refuses to launch.
2. The supervisor creates a uniquely named `Local\\HmsPatientProfile.<runId>`
   Job Object using an explicit DACL limited to the run owner and SYSTEM. It
   must request no `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` flag, detect
   `ERROR_ALREADY_EXISTS`, and fail closed on any collision rather than
   attaching to the existing object. The supervisor alone owns the control
   handle; a recovery tool receives query-only access.
3. The supervisor starts the Node parent behind the existing closed start
   gate, assigns it to the new job, starts independent stdout and stderr
   readers, and confirms it has accepted responsibility. Only then may it
   release the gate. The job must not enable breakaway. Every failure before
   confirmed assignment/readers/acceptance leaves the gate closed and the
   fixture retained.
4. The supervisor observes in bounded polling intervals. The launcher may
   stop waiting at its own deadline and emit a pending receipt, but the
   supervisor continues observing naturally. No timeout path terminates a
   process. The supervisor retains the job handle and drains both streams,
   storing only bounded prefixes while discarding excess bytes.
5. A terminal receipt may be written only after the worker parent has exited,
   the job reports zero active members, both readers observed EOF and
   completed, shutdown evidence is valid, and fixture ownership is rechecked.
   The supervisor then exits normally. Cleanup additionally requires the
   launcher/recovery process to confirm supervisor exit and to revalidate the
   run marker, root directory identity, and `node_modules` junction target.
6. If the supervisor crashes, the job has no kill-on-close behavior, so
   closing its handles must not be used to terminate members. The receipt and
   stream state become incomplete unless durable evidence proves otherwise.
   Recovery validates the run ID and fixture ownership, opens only the
   matching named job with query-only rights, and checks current membership.
   A missing/denied job, active member, unknown stream state, missing shutdown
   acknowledgement, or ownership mismatch leaves the result pending and the
   fixture untouched. Recovery observation does not itself claim success.
7. If a worker never exits naturally, the supervisor remains alive and the
   fixture remains retained. The automated recovery path does not kill it.
   The run requires human-supervised investigation; no automatic cleanup is
   safe while process or capture evidence is unresolved.

## Windows guarantees still unverified

- A child normally outlives its creator, but an inherited Job Object may not.
  `CREATE_BREAKAWAY_FROM_JOB` is constrained by the enclosing job's flags and
  nested-job rules. A later implementation must verify the supervisor's
  actual membership before launching a worker and abort if it cannot prove
  independence. This repository has not performed that check at runtime.
- Job Object names are not a per-process security boundary. A random run ID,
  collision rejection, non-inheritable handles, and a restrictive DACL
  prevent accidental cross-run attachment. Processes under the same user SID
  may still have access permitted to that SID; a hostile same-user process
  would require a separate restricted identity/service boundary.
- If the supervisor crashes, anonymous-pipe readers cannot be recreated by
  merely reopening a Job Object. The future implementation must report stream
  capture as unavailable/incomplete and keep the fixture. It cannot infer
  complete output from zero active job members.
- Windows shutdown, power loss, administrator action, security software, or
  an external process can end the supervisor or worker. The protocol cannot
  guarantee survival against those events. The safe response is pending,
  retained fixture, and human review.

No supervisor process, Job Object, pipe, worker, service, or recovery action
was created by Stage 1.
