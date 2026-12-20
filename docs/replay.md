# Dashboard and session replay

## Class view

Show class, test, elapsed and remaining time, last successful teacher poll, counts by state and one row per learner. Include current question, answered/assigned count, last receipt age, visibility, connection freshness, paste count, hidden intervals, transfer requests, browser matches and time extension. Keep submission, connectivity and visibility independent. Use “сторінка видима” rather than claiming attention.

Place a small indicator before each name. On a newly received batch or heartbeat briefly brighten it and fade over about 600 ms. Drive it from a new receipt ID, never a local interval or an unchanged dashboard poll. Coalesce bursts. Keep a steady baseline between updates. Proposed thresholds: fresh through 30 s, delayed through 60 s, then unknown. Show exact time as accessible text. Under reduced motion update text without pulsing. When the teacher poll fails mark the whole display stale. Do not infer that the entire class disconnected.

## Agreed replay screen (December 2026)

Agreed with the product owner on a grey wireframe. This section overrides older wording below where they differ.

Terms used in UI and discussion: «відтворення» is the whole screen and feature, «журнал подій» is the event list, «шкала» is the time bar.

- One continuous timeline per learner per attempt. No per-answer timelines.
- Left: журнал подій, one row per event with time, icon and a plain explanation. The current event is highlighted and kept in view. Clicking a row seeks to it.
- Bottom: шкала like a video player. Drag it to scrub; the log follows and highlights the current event. Markers show events, hidden intervals are shaded. Buttons: previous event, play/pause, next event, speed. Keys: ← → previous and next event, Space play/pause, Home/End. An option skips pauses.
- Centre: all questions of the attempt as separate blocks in one list, in test order, as the teacher sees them. The block the learner is working on is framed and kept in view on the teacher's side.
- Actions are shown as icons and labels over the blocks: click on an option or field, typing, erasing, copy, paste, selection, moving to another question, leaving and returning to the tab, submit. Typing plays character by character. Pasted text stays marked while it remains in the answer.
- Do not reproduce the learner's screen. Screen size, orientation, scroll position and pointer coordinates are not recorded or shown. Pointer movement may be shown only as an informational event such as «рухав мишею, 3 с».
- Selection is mapped to content, not to the screen: record the element (question text, option, answer field) and the character range inside it. The teacher's view highlights the same text. Select-all highlights every block.
- While the learner was away from the tab, the centre shows a notice with the elapsed time of that interval. The notice disappears once the learner returns.

### Recording format (built in the working branch, December 2026)

- Content elements on the student page carry `data-part`: `prompt`, `o:<option id>` and `answer`.
- `selection` events carry `parts`, a string like `prompt:0-12;o:a:0-5;answer:3-9`: the element and the character range inside it, joined by `;`, at most 500 characters. A selection across several blocks lists every block, so select-all highlights everything. Older journals with `from` and `to` are read as a range inside the answer field. Recorded 400 ms after the selection settles and only when it changed.
- `pointer` events carry only `duration` in milliseconds for one burst of mouse movement. No coordinates.
- `press` events are mouse clicks inside the test with `moved`: whether the mouse moved in the 1.5 s before the click. Touch taps are not recorded.
- `start` and `resume` carry `automation: true` when the browser reports that a program controls it (`navigator.webdriver`).
- `scroll` events are no longer recorded. Old journals may still contain them.
- Flags for the teacher (see [agents.md](agents.md), measure 4): `still` (a click with no mouse movement before it), `automation`, and `quick` (a first answer on three questions of 80+ characters faster than 50 characters per second of reading). These are observations, not verdicts, and the thresholds are provisional until checked on real replays.

## Event contract

Store ordered semantic changes instead of video. Envelope contains schema version, attempt ID, writer generation, batch ID, clock segment, server arrival timestamp and an ordered event list. Each event has an increasing sequence, elapsed milliseconds, stable question ID when relevant and a typed payload. Example fixture:

```json
[
  {"seq":1,"ms":0,"kind":"open","q":"q7"},
  {"seq":2,"ms":5200,"kind":"copy","q":"q7","length":24},
  {"seq":3,"ms":5900,"kind":"visibility","state":"hidden"},
  {"seq":4,"ms":21000,"kind":"visibility","state":"visible"},
  {"seq":5,"ms":21710,"kind":"edit","q":"q7","at":0,"remove":0,"insert":"УНР","source":"paste"}
]
```

- Record start, question open/previous/next/jump, option toggle, clear, relevant button action, selection (element and character range), copy length, pointer-movement intervals without coordinates, submit and timeout. Do not record scroll positions or screen geometry. Infer unanswered states from snapshots.
- Record focus and visibility separately. Log reconnection, generation changes, known gaps and extensions. Preserve order through reloads with clock segments and sequence IDs. Browser clocks and reported times are approximate.
- Record text edits as replacements using UTF-16 offsets against the previous revision. Observe input and actual value changes. Use beforeinput, paste and composition events as hints. Deduplicate overlapping events. Handle deletion, correction, undo, redo, dictation, drag/drop and IME composition. Label unknown input honestly. Never infer paste solely from size.
- Restrict capture to the test UI. No system-wide input capture. Keep periodic checkpoints, e.g. every 60 seconds locally or generated from stored batches on demand. Include current question, order, drafts, selections, visibility and last applied sequence. Missing revisions require a gap marker and resumption from a valid snapshot.

## Playback and analysis

Open a learner from live rows or archives. Reconstruct the frozen test at time t by applying events after the nearest valid checkpoint. Include play/pause, scrub, jump to question, next paste or hidden interval, skip idle, ×1/2/4/8/16 and LIVE to return to latest received data. Keep collecting updates while the viewer is behind. Show the age of the latest data.

Use one шкала with event markers and shaded hidden and missing intervals, paired with the журнал подій (see Agreed replay screen). Provide symbols and text as well as color. Compare first-response delay, dwell time across visits, visible time, hidden time, edits, paste sizes, corrections and input intervals with class medians on the same question revision. Report sample counts. Exclude gaps from known durations. Keep insertion volume separate from typing speed. For example, pasted character share means pasted characters divided by all inserted characters including later deletions. Show unavailable for zero denominator.

Offer filters for copy → hidden → return → paste, rapid completion, bulk insertion, regular intervals and repeated browser aliases. A second screen, another phone, reading, actual identity and AI authorship are unobservable. No probability of cheating, automatic penalty or student-facing behavioral alert.

References: [visibility](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API), [input limitations](https://developer.mozilla.org/en-US/docs/Web/API/Element/beforeinput_event), [paste](https://developer.mozilla.org/en-US/docs/Web/API/Element/paste_event).

## Local implementation (0.6)

The viewer opens at the latest received state. It polls every ten seconds even while paused. НАЖИВО jumps to the newest retained state. A page refresh in the student browser starts a new clock segment. The server clamps reported elapsed times to receipt time and preserves sequence order. Older journals without run-relative timestamps use a segment offset estimated from the first batch arrival.

The viewer indexes immutable state checkpoints at snapshots, every 100 events or after 60 seconds of event time. A binary search finds the checkpoint preceding the requested event. The controls can step through events that share a timestamp. Timeline lanes group nearby markers into 60 time buckets. The event buttons remain available for individual changes. Idle skipping advances across pauses longer than five seconds.

Student diagnostics include bounded draft snapshots at opening and approximately once per minute while editing. Large drafts beyond the 79,000 serialized character diagnostic budget skip that snapshot. Answer delivery remains independent. Reloads, writer changes, missing sequences and invalid edit offsets can leave unknown intervals. The viewer stops applying relative edits until a validated snapshot restores state. If the latest acknowledged draft differs, a marked gap precedes the server snapshot. A missing or expired journal cannot be reconstructed from the result alone.

### Comparisons and filters

Comparisons use current attempts in the same frozen run, grouped by question ID. This fixes the question revision across the sample. Each row shows the selected learner's metric, the median across available learner values and the sample size. Refresh comparison data with Оновити порівняння. Dwell time sums observed visits up to the last event. First-response delay uses accumulated known time on that item before the first edit or option toggle. Visibility and focus remain separate. Input intervals are measured within a visit. Replacement offsets and insertion sizes count UTF-16 code units. Deletions, replacements that remove text and clears count as corrections. A zero insertion denominator has no pasted share.

The filters surface a copy followed by hiding, return and paste, completion in under ten seconds per assigned item on average without a known gap, insertion of at least 50 units in one edit, four consecutive positive input intervals with a spread of at most 50 ms, or reuse of a run-local browser alias. These are exploratory defaults. An insertion alone never establishes a paste. Discuss context with the learner.
