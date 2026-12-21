# Product behavior

## Surfaces

Teacher navigation: Банк питань, Тести, Класи, Проведення, Результати and Налаштування. Student flow: choose name, wait, answer, see receipt. Use responsive layouts and keyboard-accessible controls. Default theme Системна follows the OS live. Provide Світла and Темна overrides, persist locally and fall back to dark if detection fails. Respect reduced motion and provide textual status alongside color.

## Authoring

Create, edit, search, duplicate and archive questions. Support nested subject folders such as Історія України → Козацтво, Всесвітня історія and Правознавство. A question has one primary folder and any number of teacher tags. Search text, descendants, tags (any/all), type, image presence, dates and usage. Provide counts, select all matching, deselect individual items and clear selection. Show scope before applying changes across pages.

Single-choice requires exactly one key, multiple-choice at least two, written responses require manual review. Use stable option IDs. Default weight 1. Allow bulk assignment of a positive weight to selected questions with affected count and confirmation. Allow a test override without altering the bank. Freeze effective weights with the run. Keep the text of each prompt and option. Each may also have one image with a required alternative description of 1–500 UTF-16 units. Describe relevant details without disclosing the answer. Allow replacement and removal. Limit each question to eight distinct images. Accept PNG, JPEG and WebP files up to 5 MiB in the editor. Render a single frame to PNG, scaling proportionally to at most 1600 pixels on either side, then reducing dimensions until the file fits 256 KiB. Check small labels after conversion.

Create a class by name and roster size or paste spreadsheet rows of first and last names. Preview, correct duplicates and disambiguate names with minimal public labels. Use stable IDs independent of spelling. Archive students without corrupting prior runs.

## Templates and pools

A template contains ordered pools. Offer automatic grouping by answer type or custom teacher-defined groups. Each pool defines source, manual inclusions/exclusions, required items, draw count, random selection and option order. A fixed source stores IDs. A dynamic source stores filters and exclusions so later additions qualify. Show available, selected and drawn counts separately. “Select 30 of 50” can mean a fixed candidate set of 30 from which each student receives 20.

Resolve sources when preparing a run. Show a final validation preview and freeze before opening attempts. Keep prompt, options, keys, weights, pools, rules, roster references and template revision. Future bank edits cannot change historical results. A teacher can launch several runs from one template.

Reserve mandatory items first, counting them toward quotas. For overlapping pools, assign one slot per requested item and match slots to distinct eligible question IDs using randomized augmenting paths. A greedy draw can strand a narrow pool. If matching fails, identify competing pools and shortages before launch. Validate every generated assignment. Persist the actual ordered question and option IDs once per attempt. Never reroll on refresh or transfer. Separate toggles for question order and option order. Warn when possible total weights differ across variants. Offer equal-weight pools for comparable totals.

## Run and assessment

Choose class, template, common duration, navigation/backtracking, answer editing, attempt limit (default one) and summary visibility. Generate one expiring run link. Teacher starts the whole lobby together. Late joiners inherit the same end time. Show remaining time. Teacher can add time globally or per student with an editable field prefilled with 2 minutes and one confirmation button. Log extensions. Explicit teacher reopening is required after finalization.

At timeout freeze the draft and queue submission. Support early submission with confirmation. Show pending delivery distinctly from accepted receipt. After acceptance show only counts of correct, incorrect, blank and pending written items, never keys, question-level correctness or grades. Count questions once. A blank written answer counts as blank.

Default choice score is full weight for exact option-set equality, zero otherwise. Teacher awards written points from zero to the frozen weight. Show raw counts, earned and possible weights and pending reviews. Show provisional percent over assessed weight only, including blanks as zero. Handle zero denominator. After review offer a configurable scale, default 12 points. Suggested initial rule is nearest integer of 12 × earned / possible, clamped to 1–12. Make the conversion visible and editable. Teacher decides the final grade and may leave it empty.

## Teacher review (0.5)

The review editor recalculates provisional percent using assessed weight only. An empty denominator has no percentage. A recommendation appears after submission and review of all nonblank written responses. The scale is editable per attempt from 1 to 100, initially 12. Applying the recommendation is optional. The teacher can enter another integer on the selected scale or leave the grade empty. Reopening or replacing a submission clears its grade. The results view averages percentages over fully reviewed submissions and lists the current attempt for each roster member.

## Agreed additions (21 December 2026)

Message to all learners, matching and sequence questions with partial points per pair or position, return to unanswered questions with a question list, and read aloud. Not built yet; details in [design](design.md#agreed-additions-21-december-2026-not-built-yet).
