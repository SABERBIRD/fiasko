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

## Target: one persistent connection per class (agreed 20 December 2026)

Agreed with the owner as the target. On 20 December 2026 he asked to build the network logic now, without redrawing screens; it is in the working branch, not released.

What is built (`room.js`, `public/student.js`, `public/runs.js`):
- `ClassRoom` Durable Object, one per run (`idFromName(run id)`), binding `ROOMS`, SQLite-backed. It is only a transport: a student message `{t:"request", id, body}` carries exactly the body of `POST /api/attempt` and is handled by the same `student()` function; the reply is `{t:"reply", id, status, data}`.
- Student socket: `GET /api/attempt/socket`, token sent as the second WebSocket subprotocol (`["fiasko", token]`), Origin must match, self-announced AI agents refused (docs/agents.md). Teacher socket: `GET /api/teacher/runs/:id/socket` with the session cookie.
- Pages send the text `ping` every 45 s; the runtime answers `pong` without waking the object, and the time of the last ping is the student's presence. The teacher gets `{t:"presence", now, seen}` on connect, on every change in who is connected and on request every 50 s.
- After a student message, a join, a student request over HTTP or any teacher action on the run, the teacher's sockets get `{t:"changed"}` and fetch the delta with `/changes` as before. Teacher actions also send `{t:"poke"}` to students, who then sync at once (start, extensions, closing).
- Student page: the socket is opened after the token is known; requests use it when open and fall back to HTTP when it is closed or gives no answer in 12 s. Reconnection uses exponential backoff with jitter (up to about 30 s). Answers are sent 3 s after the last change (at most every 10 s while typing), leaving the tab and finishing at once; other events are recorded and go with the next send. With the socket open, the safety sync runs every 3 minutes (60 s in the lobby) instead of every 15 s (5 s).
- Teacher page: polls every 60 s while the socket is open, otherwise every 10 s as before. Connection freshness thresholds are 60 s and 120 s.
- Without the `ROOMS` binding (today's production) the socket routes answer 503 and everything keeps working over HTTP.

Not done yet:
- The deploy script does not yet add the `ROOMS` binding and the Durable Object migration; to be added and checked at release.
- Batching journal writes inside the object (it still writes each batch to D1 as the HTTP route does).
- Everything on screens: how presence, reconnection and "дані запізнюються" look on the new class screen and the student page.
- Encryption: the socket will carry encrypted batches unchanged (see encryption.md); the object never needs to read them.

- Each running class is one Cloudflare Durable Object. The student's page keeps one WebSocket to it, and so does the teacher's class screen. The object uses the WebSocket Hibernation API, so an idle class costs no duration, and keep-alive pings are protocol pings that are not billed.
- Cloudflare bills 20 incoming WebSocket messages as one request. The teacher gets updates pushed instead of polling every 10 seconds.
- The object keeps live state and writes to D1 (or R2 for replay journals) in batches, not on every message.
- Rough cost (estimate, 6 lessons of 30 learners a day per teacher, replay kept 30 days): free plan about 5 to 7 teachers; Workers Paid ($5 a month) about $5 for 10 teachers and $11 to $12 for 50. Current request-per-action design for comparison: free about 1 teacher, $7 to $8 for 10, about $100 for 50. Sources: [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).

**Owner's rule for weak phones and bad networks** (his words, summarised): Wi-Fi and mobile internet in schools are bad. The student's device records everything locally, as today. When the connection drops, the test keeps working, and everything recorded is sent once the connection is back. The connection must never load the student's phone or network. A few seconds of delay before the teacher sees something is fine; a glitching phone or network for the student is not.

Consequences for the design:
- Local recording in IndexedDB stays the source of truth on the student's device; the socket only transports it.
- Messages are small and batched (for example, typing is sent as one message per pause, not per key).
- Reconnection uses backoff with jitter and resends unacknowledged batches by ID, so the server can deduplicate as it does today.
- No heavy work in the student's page while the socket reconnects; the test UI never waits for the network.
- If WebSocket is unavailable (blocked by a school proxy), fall back to sending the same batches over plain HTTP.

## Storage: the class room during a test, one file per run after (agreed 20 December 2026)

The owner chose this option on 20 December 2026 after comparing it with keeping live data in D1. Everything stays sealed (encryption.md); the server only moves and stores boxes.

- **During a test** the run's `ClassRoom` Durable Object keeps the live data in its own SQLite storage: attempts with their sealed answers, deliveries, sealed history batches and conflicts. The room is awake for the lesson anyway because of the connection, so keeping the data there adds little cost, and nothing lives in D1 while learners write. If the room restarts, its storage survives; learners' phones also keep their own copy until the receipt.
- **When the test is finished** (the teacher presses «Завершити тест», or the time and the grace period run out) the room writes the run to R2 as files and empties its storage:
  - `runs/<owner>/<run>/answers-v<n>.json`: plans, sealed answers, attempt keys, receipts, times and conflicts. Kept for good.
  - `runs/<owner>/<run>/history-v<n>.json`: sealed replay batches. Deleted after the retention period (deletes are free), so expiry never rewrites the answers file.
  - A rewrite (for example accepting a late draft) writes version n+1 and keeps version n until n+1 is written.
- **Grades and points** are small sealed records in D1 (`reviews`: run, attempt, box, revision), saved a few seconds after the teacher's last change, so the big file is never rewritten for a grade.
- **Pictures** are separate R2 objects `media/<owner>/<id>`, sealed in chunks.
- **D1** keeps only an index: the sealed documents (questions, classes, tests, settings), the run list (id, times, link digest, the teacher's sealed copy, where the files are), reviews, browser observations and agent marks.
- The learner's token starts with the run id, so the Worker sends each request straight to the right room without a database lookup.
- Rough capacity (estimate; 5 lessons of 45 minutes with 30 learners a day per teacher): free plan about 7 teachers, limited by the rooms' awake time (13,000 GB-s a day); Workers Paid ($5 a month) about 10 teachers included, then roughly $0.5 a month per teacher. History is compressed before sealing; 10 GB of R2 then holds dozens of teachers with 30 days of history. Sources: [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/).
- Rejected: one R2 object per event or per answer (a class would use thousands of the million free writes a month, and the live view would be slow); live data in D1 with a file at the end (3–4 D1 rows per answer, about 4–5 teachers on the free plan).
- R2 has to be switched on once in the Cloudflare dashboard before this is released.

### Built (20 December 2026)

- `room.js`: the `ClassRoom` Durable Object, one per run (named by the run id). Its schema is `migrations/room.sql`. A small adapter gives classroom.js, delivery.js, dashboard.js and replay-api.js the same `sql(...).first()/.all()/.run()` and `db.batch()` they used with D1, so the rules (revisions, locked answers, conflicts) are unchanged.
- The Worker only routes: learners by the run id in their token (or the link digest in `run_index` when joining), the teacher after checking the run's owner in `run_index`. The runs list is read from `run_index`; grades are `reviews` rows in D1, added to the run's attempts by the Worker.
- The room keeps `run_index` in step (link, times, counts) and, when it is over and quiet for 10 minutes (no open sockets, or none for 2 hours), writes `answers-v<n>.json.gz` (runs, attempts, activity, actions) and `history-v<n>.json.gz` (journal, conflicts, deliveries, former tokens, browser marks, agent marks) to R2, then empties itself. Files are gzip; the sealed boxes inside are already encrypted. The learners' own history batches are not compressed before sealing, because iOS 15 has no CompressionStream.
- Opening an archived run (results, replay, a late receipt, reopen, retry, a deletion) loads the files back into the room. If nothing changed, the next archive only empties the room; otherwise it writes version n+1. A deletion request writes the new version and removes all older ones.
- The nightly job deletes history files whose retention period (counted from the first archive) has passed and clears `run_index.history`; a room woken later does not write history again.
- Browser marks across runs (only when the teacher turned them on) are `profile_seen` rows in D1; the per-run "same browser, different names" marks stay in the room.
- Pictures: `media/<owner>/<id>` in R2 with a `media` row in D1; a learner continues a broken download from any byte with an R2 range read.
- Counts for the learner (21 December 2026, encryption.md): the answer key the teacher's page sends with «Почати для всіх» and the counts the room computes live in room-only tables (`room_meta`, `room_scores`) that are never copied into the R2 files. The key is removed when the test ends.
- Deploy (`scripts/deploy.js`) creates the `fiasko-files` bucket, binds `ROOMS` and `FILES` and adds the room class once (`rooms-v1`). It stops with a plain message if R2 is not turned on.

## Static files outside the daily limit (owner's yes, 21 December 2026)

Status: built in the work branch, not released.

The Workers free plan allows 100,000 Worker requests a day for the whole Cloudflare account (all teachers together), reset at 00:00 UTC (02:00 in Kyiv in winter, 03:00 in summer). Over the limit Cloudflare answers with its own error page (1027). Until 21 December 2026 the Worker served every file of the site itself, so each page, script and font counted: about 10 requests per learner per lesson, about 320 for a class of 30, room for roughly 300 lessons a day (estimate from the code).

Now the build writes the site's files to `dist/site` and the deploy script uploads them as [Workers static assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/): Cloudflare serves them itself, free, unlimited and not counted in the daily limit, and they still open after the limit is reached. Only these go to the Worker (`site.js`, `run_worker_first`): `/join` (refuses self-announced AI agents, docs/agents.md), `/play` (counts the agent game's opens) and `/api/*` (meeting point, connection settings, trap counters). About 3 Worker requests per learner per lesson remain, roughly 1,000 lessons a day (estimate, to be measured).

- Security and cache headers that the Worker set per file are in `dist/site/_headers` (CSP per page, `X-Robots-Tag` everywhere, fonts and the database engine cached for a week). Text files are revalidated on every visit (ETag), which is also free.
- `/teacher` is `teacher.html`, `/` is `index.html` (`html_handling: auto-trailing-slash`); unknown paths go to the Worker and answer 404 as before.
- The deploy script sends only files Cloudflare does not have yet; the local copy (dev.js, tests) uses the same routing through Miniflare.
- Next ceiling after this: Durable Object requests of the meeting points (100,000 a day, separate count). Measure before changing anything.

## The shared free limit (owner's yes, 21 December 2026, «все роби»)

Status: built in the work branch.

The 100,000 Worker requests a day are one limit for the whole site, shared by all teachers together, not one per teacher. The site shows it and protects running lessons:

- **Reading the number.** `.github/workflows/usage.yml` runs `scripts/usage.js` every 15 minutes on GitHub (free for a public repository, nothing from the limit). It asks Cloudflare's GraphQL analytics (`workersInvocationsAdaptive`, sum of requests since 00:00 UTC for the account) and writes one row into D1 (`usage`, migration 0012). The token needs **Account Analytics: Read**; the workflow uses `CLOUDFLARE_ANALYTICS_TOKEN` if set, otherwise the deploy token. Without that permission it writes nothing and the site says the numbers are still being collected. Analytics run a few minutes behind.
- **Home page.** No scripts (docs/agents.md, measure 1), so the bar is a picture: `/api/usage.svg`, drawn by the Worker in the device's light or dark colours, 20 blocks, the reset time in Kyiv time (02:00 in winter, 03:00 in summer). One Worker request per view, cached 2 minutes. Text under it says the limit is shared by all teachers.
- **Before a class opens** («Відкрити вхід для учнів»): the teacher's page asks `/api/usage` (one request). From 80% a window warns and says roughly how much this lesson takes (about 3 requests per learner plus a few for the teacher); the teacher decides. From 95% a window says no new class today and when it can be opened. If Cloudflare already refuses (429), the same window shows. Unknown numbers never stop a class.
- **On the meeting point.** From 95% the Worker marks the teacher's connection and a meeting point that has no teacher yet refuses it (meet.js). Classes that already have a teacher, and all learners, keep connecting, so the last 5% is left for lessons already running. Lessons are never cut on purpose.
- Data older than 3 hours counts as unknown; a new UTC day counts as 0%.

## Use, errors and feedback (owner's yes, 21 December 2026)

Status: built. What is used and what breaks, plus a feedback window, at almost no cost to the shared limit. Never who, never at what time: only the day and numbers.

- **Counted on the device** (`stats.js`, in localStorage, at most 14 days): screens opened (`екран: tests`), presses of the site's own buttons (`кнопка: Почати для всіх`; only labels written in the code, collected by the build into `statLabels`, so nothing a person typed), the kind of device and browser once a day (`пристрій: телефон, Android, Chrome 131`), and errors in the site's own scripts (file and line, message, browser). Words in «…» or "…" are cut out of messages, because they can be a test or question.
- **Learners' pages** count the same, prefixed `учень · `, and hand them to the teacher's page during the lesson every 2 minutes over the class connection (`report`, local/host.js). They never contact the site for this.
- **Sending:** the teacher's page sends finished days (never today) once: right after sign-in, or with the usage question before opening a class (`POST /api/usage`). About one Worker request per teacher per day. The Worker checks shapes and limits (14 days, 300 names, 50 errors a day per send) and adds the numbers up in D1 (`stats`, `errors`, migration 0013).
- **Feedback:** «Написати відгук» on the home page opens `/feedback`, a plain form without scripts (text up to 2,000 characters, optional email only). `POST /api/feedback` keeps the text and a valid email in `feedback`, then shows `/thanks`. Posts from other sites, a filled hidden field or a self-announced AI agent are thanked and dropped; at most 200 a day are kept. One Worker request per feedback.
- **Keeping:** the usage workflow deletes `stats` and `errors` older than 90 days. Feedback stays until the owner deletes it.
- **Reading:** Cloudflare dashboard → Storage & databases → D1 → `fiasko-production` → tables `feedback`, `stats`, `errors`; rows can be deleted there. Email delivery needs an own domain (Cloudflare Email), later.

### Paid plan (owner, 21 December 2026: only a note for the future)

Workers Paid ($5 a month) removes the daily stop. The owner does not want any card, payment or paid-plan code now («навіть якщо таке буде, це буде дуже нескоро»). Nothing in the site or the code depends on it. Revisit only when the free limit is really reached.

## Foundation storage

Migration 0001 seeds the pilot owner without credentials. The Worker limits sign-in to ten attempts per minute per hashed connecting IP. Session tokens are random and stored only as digests. The public shell contains no teacher records. All record routes use the teacher session and return non-cacheable responses.

D1 stores one versioned JSON aggregate per class or question. Student IDs survive spelling changes. Archive flags preserve records. Folder paths and tag names are embedded in each question. PUT and DELETE require the current revision. A single conditional UPDATE checks the full owner-scoped selection before changing weights. The teacher UI filters the complete active bank locally and clears selection when filters change. Creation dates use UTC. The foundation caps each roster at 500 entries and ordinary write bodies at 250,000 JavaScript string units. Question POST and PUT requests allow 8,388,608 units including encoded images. Each normalized question is limited to 250,000 units.

## Authoring storage and selection

Migration 0002 adds the owner-scoped authoring table and index without modifying foundation records. Apply only 0002 when upgrading from 0.1. Teacher endpoints under /api/teacher include questions/preview and questions/import for exchange, tests for revision-checked templates and snapshots for creation, listing and retrieval. The Worker validates all selected questions before one atomic insert with fresh question IDs.

Snapshots are append-only through the API. POST accepts a template ID and revision. The Worker resolves active owner questions again, freezes the template and candidate content, then stores 30 ordered assignments with effective weights and option IDs in a version 1 document. The teacher can reopen these previews. Classroom roster binding and student-safe projections belong to 0.3. Never serve the teacher snapshot to a student.

Each fixed pool references explicit IDs. Dynamic filters intersect type, folder prefix and tags. Explicit inclusion bypasses the filters and exclusion wins. Required items consume quota before matching. Each remaining slot takes a free question or finds an augmenting path through earlier assignments. Random selection shuffles candidates independently of question and option presentation order. Quotas are exact per variant. Frequency across different variants is random. The UI warns about possible unequal weights.

Pilot bounds are 50 pools, 200 drawn questions per variant and a snapshot smaller than 1,900,000 UTF-8 bytes. The foundation request size limit also applies to imports. Split larger imports into smaller sets.

## Classroom

[Classroom contracts](classroom.md) document migrations 0003 and 0004, admission, frozen assignments, authorized transitions, local storage and polling intervals. The delivery protocol and capacity estimates above describe the target synchronization design. Measure the actual workload before a pilot.

### Durable delivery

Migration 0004 adds deliveries and privacy, conflict identifiers and decisions, journal sequence tracking and retention indexes. A version 2 client sends a stable batch ID plus generation, expected revision, full draft, navigation and submission intent. D1 batches the conditional answer update and acknowledgment insert atomically. Identical retries receive the original acknowledgment with current state. Different content under the same ID is rejected. Server receipts survive history cleanup as part of the result. Former credentials cannot read a projection.

Diagnostics travel separately in chunks of up to 200 events and 80,000 serialized string units with independent IDs. A failed chunk remains queued. Unknown metadata is stripped. Invalid sequence entries produce gap markers. A backlog beyond 10,000 events keeps the in-flight chunk and records a gap. This affects replay only. The teacher dashboard uses the delta endpoint below.

### Teacher dashboard (0.5)

Migration 0005 adds scale and grade fields, the activity index, profile settings and dated observations. Apply the whole SQL migration including trigger bodies. Activity holds one row per attempt. Inserts and updates allocate an increasing SQLite cursor even when timestamps coincide. Only contact updates advance the separate receipt counter. Journal, profile and review changes refresh the row without announcing another answer receipt.

GET /api/teacher/runs/{id}/changes?after=0 returns run metadata, frozen roster, server time and attempt summaries. Subsequent requests supply the last cursor. Each response coalesces activity per attempt and omits drafts, keys and credential digests. Run revision changes cause a fresh initial request. The teacher fetches a selected attempt for review. The dashboard polls every ten seconds. A failed poll or a delay over 22 seconds marks the view stale. Freshness is based on server receipt time. Pulses last 600 ms and respect reduced motion.

The server still reads changed assignments and journal summaries to calculate metrics. Measure trigger writes, query costs and Worker CPU with the synthetic workload before relying on free-tier capacity.

### Replay (0.6)

GET /api/teacher/runs/{id}/replay?attempt={attemptId} checks the teacher session and run owner. The attempt must belong to that run. The response contains the frozen question and option order without keys, normalized retained events, server time, receipt age inputs and a cursor. A cursor match avoids retransmitting events. When the activity cursor or retained batch count changes, the viewer rebuilds the timeline from the retained journal. The endpoint applies the retention cutoff even before scheduled cleanup.

The compare=1 query pages through current attempts in groups of five and returns numerical summaries and descriptive filter flags. No peer text is sent in comparison responses. The viewer builds its checkpoint index in memory. No new D1 migration or independent replay archive is needed. Measure long-session journal reads, response sizes and Worker CPU before a classroom pilot.

### Media (0.7)

Migration 0006 stores immutable PNG bytes under an owner and content ID. Question writes and confirmed imports batch image inserts with the record changes. Bank revisions, prepared variants, runs and replay keep references and per-use descriptions. Keep old objects for historical views. There is no automatic collection of unused files. Include image space and one extra request per distinct assigned image per learner in pilot measurements.

Teacher image reads require a session for the owning account. Student reads use POST /api/attempt with the writer token and an image ID in the active frozen assignment. Responses are private and marked no-store. The learner preloads assigned images into IndexedDB under separate writer-specific keys, presents blob URLs and retries missing files during sync. The service worker caches only the shell. Offline display depends on successful initial loading and available storage. The browser attempts to remove the image entries on receipt, handover or observed writer conflict. A disconnected browser cannot be cleared remotely.
