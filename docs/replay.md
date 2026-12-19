# Dashboard and session replay

## Class view

Show class, test, elapsed and remaining time, last successful teacher poll, counts by state and one row per learner. Include current question, answered/assigned count, last receipt age, visibility, connection freshness, paste count, hidden intervals, transfer requests, browser matches and time extension. Keep submission, connectivity and visibility independent. Use “сторінка видима” rather than claiming attention.

Place a small indicator before each name. On a newly received batch or heartbeat briefly brighten it and fade over about 600 ms. Drive it from a new receipt ID, never a local interval or an unchanged dashboard poll. Coalesce bursts. Keep a steady baseline between updates. Proposed thresholds: fresh through 30 s, delayed through 60 s, then unknown. Show exact time as accessible text. Under reduced motion update text without pulsing. When the teacher poll fails mark the whole display stale. Do not infer that the entire class disconnected.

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

- Record start, question open/previous/next/jump, option toggle, clear, relevant button action, selection range, copy length, sampled scroll position, submit and timeout. Infer unanswered states from snapshots.
- Record focus and visibility separately. Log reconnection, generation changes, known gaps and extensions. Preserve order through reloads with clock segments and sequence IDs. Browser clocks and reported times are approximate.
- Record text edits as replacements using UTF-16 offsets against the previous revision. Observe input and actual value changes. Use beforeinput, paste and composition events as hints. Deduplicate overlapping events. Handle deletion, correction, undo, redo, dictation, drag/drop and IME composition. Label unknown input honestly. Never infer paste solely from size.
- Restrict capture to the test UI. No system-wide input capture. Keep periodic checkpoints, e.g. every 60 seconds locally or generated from stored batches on demand. Include current question, order, drafts, selections, visibility and last applied sequence. Missing revisions require a gap marker and resumption from a valid snapshot.

## Playback and analysis

Open a learner from live rows or archives. Reconstruct the frozen test at time t by applying events after the nearest valid checkpoint. Include play/pause, scrub, jump to question, next paste or hidden interval, skip idle, ×1/2/4/8/16 and LIVE to return to latest received data. Keep collecting updates while the viewer is behind. Show the age of the latest data.

Use separate timeline lanes for navigation, selection, editing, paste, hidden/blur, idle and missing data. Provide symbols and text as well as color. Compare first-response delay, dwell time across visits, visible time, hidden time, edits, paste sizes, corrections and input intervals with class medians on the same question revision. Report sample counts. Exclude gaps from known durations. Keep insertion volume separate from typing speed. For example, pasted character share means pasted characters divided by all inserted characters including later deletions. Show unavailable for zero denominator.

Offer filters for copy → hidden → return → paste, rapid completion, bulk insertion, regular intervals and repeated browser aliases. A second screen, another phone, reading, actual identity and AI authorship are unobservable. No probability of cheating, automatic penalty or student-facing behavioral alert.

References: [visibility](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API), [input limitations](https://developer.mozilla.org/en-US/docs/Web/API/Element/beforeinput_event), [paste](https://developer.mozilla.org/en-US/docs/Web/API/Element/paste_event).
