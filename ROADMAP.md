# Implementation roadmap

0.1 through 0.7 are implemented and verified locally. Version numbers describe target increments. No release dates are implied.

| Target | Work | Exit demonstration |
|---|---|---|
| 0.1 Foundation | Worker, static UI shell, D1 migrations, owner boundary, teacher session, theme tokens, roster and bank CRUD, tags and bulk weights | Teacher creates a class and reusable questions. Anonymous access to teacher routes fails. |
| 0.2 Authoring | TXT and JSON exchange, prompts, preview, pools, constraints, randomization, immutable test snapshots | Import a generated block and preview 30 valid, balanced assignments. |
| 0.3 Classroom | Run links, lobby, name claims, transfer controls, durable assignment, local answer journal, start, extensions, submit and manual review | Two students finish one run. Another class reuses its template. |
| 0.4 Resilience | Retry queue, offline reload, deduplication, late delivery, conflict handling, redaction and retention | An offline student finishes, reconnects and receives one receipt. |
| 0.5 Teacher dashboard | Delta polling, sync indicator, approved profile history, summary metrics, grade suggestions and CSV | New batches animate once. Stale data is identifiable. |
| 0.6 Replay | Seek, snapshots, speed, live return, filters, comparison and gaps | Random seeks match sequential playback on a mixed-device attempt. |
| 0.7 Media | Images for prompts and options, accessible alternatives, limits, caching and export | Existing text tests round-trip unchanged. |

Define attempt, timing, privacy and event contracts before the first student screen. Capture supported edits from 0.3 even though playback arrives later. Add tests throughout. Before a classroom pilot, check the notice and retention settings with the school, run the failure cases and measure the free-tier workload. Use fictional data for development.

## Decisions to validate during pilot

- Proposed defaults: teacher-approved transfer, exact-set scoring, equal weights, optional 12-point suggestion and 30-day replay retention.
- Review whether shared classroom machines need a dedicated handover button. Check how often teachers actually need history beyond one run before enabling six months of profile links.
- Measure ordinary phone keyboards, offline restarts and teacher workload. Keep a list of browser limitations with actual versions tested.

## Later (not planned now)

- Workers Paid plan ($5 a month) if the free daily limit is ever really reached. The owner wants no card or payment set up now (21 December 2026); see docs/architecture.md, «Paid plan».
