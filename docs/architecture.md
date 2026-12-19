# Technical design

Use static assets and a small same-origin Worker API with D1. IndexedDB stores local work. A service worker caches the versioned shell for reload after a first online visit. No WebSockets or Durable Objects required for the initial polling model.

## Logical records

| Record | Essential fields and invariants |
|---|---|
| Owner, teacher session | Seed one owner. Derive owner from authenticated session. No signup. |
| Category, tag, question, question_tag | Owner, parent, stable IDs, type, option JSON, key, weight, revision, timestamps |
| Template, pool | Owner, settings, selection mode, filters, inclusions, exclusions, quotas |
| Class, student | Owner, class, display label, stable student ID |
| Run | Owner, class, token digest, immutable snapshot, state, start, deadline, revision |
| Attempt | Unique run/student/ordinal, ordered variant, writer generation, deadline adjustment, draft, final receipt, grading |
| Batch | Attempt, generation, sequence range, schema version, server arrival, answer changes and optional events |
| Observation, transfer, audit | Scoped alias link with expiry, pending handover, teacher actions |

These are logical boundaries. Combine records where practical. Use D1 migrations, scoped indexes, foreign keys and atomic conditional writes. Split teacher-only keys from student projections. Use a Worker secret for a strong teacher credential verifier, rate-limit login, issue expiring secure HttpOnly SameSite cookies and validate origins for writes. Keep attempt access distinct from teacher access. Avoid public roster indexing, shared API caches and tokens in logs.

## Suggested API surface

| Route family | Contract |
|---|---|
| /api/teacher/session | Sign in, expire and sign out |
| /api/teacher/classes, questions, templates | Owner-scoped CRUD, preview, bulk edit and import/export |
| /api/teacher/runs | Prepare, open lobby, start, extend, close and review |
| /api/teacher/runs/{id}/changes?after=… | One cursor for the class, changed summaries and server time |
| /api/teacher/attempts/{id} | Transfer decisions, replay pages, grading and recovery |
| /api/join | Exchange link for limited lobby access, claim or request recovery |
| /api/attempt | Restore authorized assignment and timing, sync batches and finalize idempotently |

Student responses never carry grading keys or other attempts. Protect every record lookup against a different owner or learner. Use server time for deadlines. Keep the dashboard cursor monotonic even when two writes have the same timestamp.

## Delivery protocol

1. Persist current answers and a local outbox immediately in one IndexedDB transaction where available. Keep diagnostics separable. On a storage error, retain in memory, attempt early answer sync and show an honest save status. Never block answer entry over missing telemetry.
2. Every 15 seconds while active send pending changes, or a lightweight heartbeat if idle. Flush on submit and best effort on hide. Retry with backoff on network errors. After long outages chunk the backlog and prioritize the latest answer snapshot. Coordinate tabs so one writer produces ordered batches.
3. Use immutable batch IDs, generation and sequence numbers. Acknowledge after durable commit. Repeated delivery returns the same acknowledgment. Track gaps and reject stale revisions. Clear only confirmed outbox entries. Skip malformed optional telemetry with a recorded gap. Do not advance answer revisions on invalid answers.
4. Teacher polls deltas every 10 seconds. A connected change may take approximately 25 seconds plus network delay. Use server receipt times for freshness and student event times for playback. Return time adjustments in sync responses.
5. Local timer uses a server time anchor and elapsed time, resyncing on wake. Freeze and queue at last known deadline. On reconnect, reconcile any teacher extension before finalizing a provisional timeout. If an extension still applies, allow remaining time. Tag late delivery for review. Offline timestamps cannot prove work was completed on time.
6. On finalization send a full answer snapshot with an idempotency key independent of replay delivery. Stop further edits after acceptance. Retain unsent history separately. A missing heartbeat alone cannot distinguish a lost connection from a suspended browser.

## Capacity budget

30 students × 6 classes × 45 minutes × 4 syncs/minute = 32,400 student calls/day plus 1,620 teacher polls at 10 seconds. At 2,000 events × 60 bytes × 180 learners, raw journals are about 21.6 MB/day before indexes and snapshots. At this rate 30 days exceed a single 500 MB free D1 database. Measure storage, compact or shorten retention, or partition archives before the limit. Do not promise a free month of detailed history without measurement.

Prefer one append per changed batch and compact checkpoints over per-event rows. Count index updates, summary writes, cleanup and retries. Three billed rows per interval already use 97,200 writes/day. Budget reads with indexed deltas. Test heartbeats separately and avoid writing redundant full drafts. Reserve capacity for final answers, reduce optional history first and report gaps. Verify current [Worker limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) and [database limits](https://developers.cloudflare.com/d1/platform/limits/) before deployment.
