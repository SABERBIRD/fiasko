# Identity, recovery and privacy

## Admission

A shared run link establishes access to the lobby. A name selection is a claim. There is no verification of the human without an independent check. Show only short disambiguated roster labels during the join window. Provide a way to select a previously claimed label for recovery without exposing progress. Never show another student's connection history, answers or scores. Allow the teacher to rotate or close the link.

1. Confirm the chosen label. Atomically create the first attempt for this run/student/attempt number. Give the browser a scoped, revocable resume credential. Return opaque IDs only.
2. With a valid credential, reload the same attempt, including local unsent work. If an active browser is being shared, offer a clear handover action. Warn about unsent changes before clearing local access. A completed attempt returns only its permitted receipt.
3. Without the credential, a second claim creates a pending transfer. Show neutral waiting text. Teacher sees last sync, progress and the request. Confirm the student out of band. Approval rotates the credential, increments writer generation and restores the last acknowledged draft, assignment and deadline. Rejection leaves the original writer intact. Allow device changes without installing anything.
4. A disconnected old writer may still have unsent edits. On reconnect, prevent overwrites, retain a recoverable conflict for teacher review and indicate delivery status. Never merge incompatible answer streams silently.
5. Teacher actions include disconnect, release seat, reassign with collision checks, invalidate, allow retry and reopen. Preserve actor, timestamp, reason and prior attribution. A retry gets a fresh attempt ID.

## Browser observations

Use a random first-party browser profile ID scoped to the teacher. Generate only after the collection notice. Keep separate from credentials and writer IDs. Derive a scoped server-side pseudonym and display a short alias such as B-42. Store associations as dated observations across attempts, never a permanent one-to-one device owner. Record on admitted connections, not on every heartbeat. If storage is unavailable, report unknown and allow work. Avoid counting transient IDs in long-term totals.

Teacher-only views:

- Within a run, show “Цей браузер уже використовували під іншим іменем” with both names, order, timestamps and any overlap.
- Across runs, optionally show unique profiles per learner, learners per profile, dates and run counts for a rolling six-calendar-month window. Distinguish simultaneous answers from sequential use. Allow marking a shared lab computer. Show observations without penalties, blocking, student warnings or automated conclusions.
- A phone may yield several profiles after a browser change, site-data cleanup or private browsing. A family or school may share one profile. Thirty aliases cannot establish thirty devices. A shared profile cannot establish who typed.

## Disclosure and data handling

Proposed pilot policy, subject to school review. Before collecting a name or profile, display a short Ukrainian explanation with a visible details link. No behavioral pop-ups during the test. Allow copy, paste and ordinary browser interaction. Example for the full feature set:

> Учитель бачить відповіді та перебіг роботи, зокрема редагування, вставлення тексту й час, коли сторінка тесту була прихована. Для порівняння входів зберігається випадковий код браузера. Докладніше про дані.

Match the text to enabled features. Explain live access, deleted drafts visible in replay, purpose, controller and contact, recipients, rights, retention and deletion in the details. Agree on appropriate student and guardian communication and lawful processing with the school. The notice does not by itself establish a lawful basis.

Default proposal: detailed edits expire after 30 days. Cross-run browser links are optional and off until configured. If enabled, expire each observation after at most six months and rotate stale identifiers. Remove indirect join keys from other logs too. Set separate retention for results and class rosters with the school. Provide export, correction and deletion paths. Purge local drafts after confirmed delivery and the recovery window. No GPS, camera, microphone, hardware fingerprint, third-party tracking, unrelated clipboard reads or keystrokes outside the answer editor. Avoid logging request bodies and identifying URLs.

References: [Ukrainian data protection law, especially Articles 2, 6, 11 and 12](https://zakon.rada.gov.ua/laws/show/2297-17#Text), [MDN on browser storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage).

## Retention and deletion in 0.4

The default history window is 30 days. A teacher can shorten it to 1–30 days in Налаштування. Saving runs immediate cleanup for that owner. A scheduled Worker invocation applies all owners' windows. Journal entries, separate conflict drafts and batch acknowledgments expire by server arrival. Cleanup removes writer and transfer credentials for expired completed or closed attempts. The student shell cache contains no API responses. After confirmation the browser removes the draft and attempts to send remaining diagnostics. Pending diagnostics have a one-day retry window and are cleared on successful delivery or expiry check when resumed. Browser storage on an offline device cannot be remotely erased.

Results and class rosters are separate from replay history. Explicit learner deletion requires closed runs. It removes class and frozen roster entries, attempts, events, conflicts, acknowledgment records, former credentials and related action records for that learner within the teacher's class. This is irreversible. Set result and roster policies with the school before using real data. Cross-run profile observations default to off.

## Dashboard observations (0.5)

The student client creates a random browser code after disclosure and name confirmation. By default its scope is one run. The server derives a run-local alias and stores at most one dated observation per admitted writer generation. Missing storage leaves the browser unknown. Pending applicants receive no history. A handover preserves the browser code independently of the attempt credential.

After school approval, a teacher can enable a separate owner-scoped history in Налаштування. Only subsequent admissions with that scope contribute. Disabling the setting clears cross-run associations and shared labels and rotates the scope on reactivation. The history endpoint filters by a rolling six-calendar-month cutoff. Scheduled cleanup removes expired observations and learner deletion cascades through attempts. Expired client codes are pruned on the next admission.

The dashboard shows contact intervals within a run. Optional history shows admission through the last retained delivery, grouped by learner and alias. A short retention window can shorten the observable interval. Overlap is descriptive and never affects access or scoring. The shared-computer label is a teacher annotation. Browser data can be reset or shared.
