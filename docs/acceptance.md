# Acceptance and verification

Use deterministic fixtures and a fake clock for unit tests. Run integration tests against local Worker/D1 bindings. Exercise real browser flows with multiple isolated contexts and offline toggles. Document real iPhone/iPad and Android checks separately from automated browser emulation.

| ID | Scenario | Expected evidence |
|---|---|---|
| A01 | Guest, wrong owner and student request protected records | Access denied. No keys, credentials or other drafts in HTML, API, cache or logs. |
| A02 | Paste a roster with two identical names | Distinct IDs and understandable short labels. No public full roster outside join window. |
| A03 | Import the TXT example, bulk change two weights, export and reimport JSON | Three types, correct keys and only selected weights changed. Invalid records show line numbers. |
| A04 | Generate 1,000 assignments with overlapping pools, including {A,B} and {A} drawing one each | No repeats, exact quotas, mandatory items, correct shuffled keys. Impossible draws fail before start. |
| A05 | Change bank after launch and reopen an attempt | Frozen content, score, question and option order survive. Dynamic pools change only in future runs. |
| A06 | Race two claims, approve transfer, reconnect old offline tab | One writer, no answer leakage to pending claimant, preserved acknowledged draft, old edits quarantined. |
| A07 | Two learners share a browser, then one clears storage | Teacher sees sequential reuse and a new or unknown profile. No verdict, cross-student draft or automatic block. |
| A08 | Start class together, join late, extend one by 2 minutes then everyone by 5 | Correct deadlines after reload. Timeout seals once. Written items remain pending. |
| A09 | Disable network for 27 minutes, reload offline after shell cache, finish offline and retry twice | Local work survives, pending status then one receipt. Timing gaps and late delivery visible. |
| A10 | Corrupt an event, reorder batches and simulate storage exhaustion | Answer delivery remains possible, no false saved state, no silent duplicate or overwritten revision. |
| A11 | Type Ukrainian text, replace a word, paste emoji, use autocorrect and undo | Final value matches replay. Unknown input remains unknown. No behavioral warnings. |
| A12 | Replay at random seeks and across a transfer with a missing batch | Same state as sequential reduction when known. Gap stays visible. LIVE returns to latest receipt. |
| A13 | Poll repeatedly with unchanged data then receive a heartbeat | Exactly one new pulse. Reduced motion works. Stale teacher connection is distinguished from student state. |
| A14 | Review mixed written, blank and multi-choice items | Counts agree, no premature grade, no student key exposure. Manual override preserved. |
| A15 | Expire history and delete a student according to retention settings | No residual browser links in secondary tables. Replay unavailable after expiry. |
| A16 | Simulate six classes of 30 for 45 minutes with reconnect bursts | Record billed reads/writes, storage growth, CPU, API calls and final acknowledgments. Adjust before pilot. |
| A17 | Toggle system, dark and light themes on touch and desktop | Preference survives reload. Labels, focus order, contrast and keyboard actions remain usable. |
