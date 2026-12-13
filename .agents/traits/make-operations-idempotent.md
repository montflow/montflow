---
name: make-operations-idempotent
subject: State-changing operations that can be rerun after success or interruption.
requirement: For the same requested outcome, reconcile the state you find so a rerun converges to the same intended durable state without duplicating effects already applied.
purpose: Let callers recover from interrupted operations and retry safely without undoing work by hand.
applicability: Applies to repair and sync commands, lifecycle steps, and processing loops that retry the same logical operation. A deliberately new request may produce a new effect. Count externally visible effects as part of the state.
---
Review a successful rerun and a rerun after each durable write. Check how the operation recognizes completed work and determines whether a leftover lock, temporary file, or claimed job belongs to an interrupted run. For a file replacement, staging the new bytes and renaming them into place is one way to make the write recoverable.

For example, skills sync reports an already-current skill as unchanged and leaves its contents byte-identical. The reviewer still identifies which writes matter for convergence, including metadata and external side effects.