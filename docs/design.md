# Interface design decisions

Decisions agreed with the product owner on clickable mockups in December 2026. Reviews check the interface against this page. Visible UI text is Ukrainian.

Status: screen structure is being reworked in new mockups; the main path, the replay screen and the question blocks are agreed.

## Teacher navigation

- Three tabs: «Тести», «Класи», «Питання», plus a gear button for «Налаштування».
- «Тести» is the home page («Мої тести»): the list of tests and an «Іде зараз» card that opens a running class in one tap.
- The former «Проведення» and «Результати» sections live inside a test: «Запустити» on a test, and results per test with one row per learner.
- The former «Банк питань» is the «Питання» tab and also opens from «Вибрати з банку» when creating a test.

## Main path

Paste questions as text → launch → see grades, in as few steps as possible.

- New test: name, a text box for questions in the TXT format, a live preview of what was recognised and which line has an error, then «Далі: запуск».
- Launch: class, minutes, questions per learner and three checkboxes (shuffle, allow going back, show counts after submit). Everything rarer sits in a collapsed «Додатково» block.
- Live class: a QR code and copy-link button for joining, the list of who joined, «Почати для всіх», then each learner's progress.
- Results: a table with one row per learner. Opening a learner shows answers, points, the suggested grade and the replay.
- Learner: pick a name, wait for the start, answer one question per screen with a timer and a saved indicator, receive a receipt.

## Replay and browser observations

- Replay is a single screen per learner per attempt, described in [replay](replay.md#agreed-replay-screen-december-2026).
- Browser observations are switched off by default and the switch is inside «Додатково». A teacher sees only a small mark next to a learner when something happened, such as the same browser used under another name.

## Question blocks (approved 20 December 2026)

Agreed on the mockup page «Фіаско: блоки питань». Every place that shows questions uses these blocks, so questions look the same everywhere.

General rule: one window per list. Questions inside it are separated by a thin line, not wrapped in their own boxes; answer options are plain rows with a circle (one answer) or a square (several answers), without frames. No terminal in these blocks.

### Student: one question per screen

- The window holds the question and its answers; «Назад» and «Далі» are pinned to the bottom of the phone screen, not right under the question.
- Each time a question opens, its window title bar takes a new colour from the palette, also when the learner returns to a question already seen. The colour never carries meaning.
- Types: one answer, several answers, picture options, a written answer, a point on a picture. A picture in the question sits between the question text and the answers.
- Answer options: full-width rows of at least 56 px; the chosen row gets the `selected` background.
- Point on a picture:
  - Touch: a tap puts or moves the mark; dragging pans the picture; «+» and «−» zoom (pinch too).
  - Mouse: once zoomed in, the picture follows the pointer on hover in the opposite direction, so moving to an edge shows that edge; a click puts the mark.
  - Keyboard: arrow keys pan, Enter puts the mark in the centre of the view, for learners who cannot use a pointer.

### Teacher: editing questions

- One window «новий тест» with the test name and a row of text tools: «Вставити з буфера», «Взяти з банку», «Підказка для ШІ».
- Only the question being edited is open: its text, type («одна відповідь ▾»), weight, picture and answer rows. The others fold to one line with their number, text and a short type note.
- The correct answer is set by pressing the circle or square in front of an option. An empty «+ варіант» row and «+ нове питання» line add more.
- Fields have no boxes: text is edited in place with a dashed underline that becomes solid on focus.

### Teacher: browsing and picking (bank)

- One window: search, then the list with a checkbox per question, the question text, a small picture when there is one and the type on the right.
- «▸ варіанти» opens all answer options with the correct ones marked. Written questions have no such line.
- A bar at the bottom: «Вибрано N», «Перенести в тему», «Додати в тест».

### Teacher: a learner's answers

- One window per learner: each question with the learner's answer and the result on the right («✓ 1 з 1», «✗ 0 з 1», «чекає оцінки»).
- «▸ усі варіанти» opens the other options, with the correct ones and the learner's choice marked.
- Written answers show the points field inline.
- **Order:** questions are shuffled for learners, but the teacher always sees them in one fixed order (the test's order) for every learner, so a tricky question stays in the same place from one learner to the next.

## Visual style

Retro computing: pastel "windows" with a dark outline, coloured title bars and a hard offset shadow, plus an amber terminal for data such as the class list. Pink palette. Two themes, chosen automatically from the device setting, with a manual switch in «Налаштування».

### Colour tokens

| Token | Light | Dark | Used for |
|---|---|---|---|
| `bg` | gradient `#f6a6c9 → #c9a7f5 → #9fd8f0 → #b7f5d8` with a faint white 48 px grid | gradient `#2a1638 → #1d1a3d → #10283a` with a faint grid | Page background, painted once |
| `window` | `#ffffff` | `#2a2140` | Window body |
| `window-soft` | `#f1e2ff` | `#3b2d58` | Secondary buttons, tracks, active tab |
| `ink` | `#2b1745` | `#f4eaff` | Text |
| `muted` | `#5b4775` | `#c9b8e4` | Secondary text |
| `outline` | `#2b1745` | `#05030a` | Borders and hard shadows |
| `title-1` | `#7b3fe4` | `#7b3fe4` | Title bars (violet) |
| `title-2` | `#ff2bd6` | `#d61fb4` | Title bars (magenta) |
| `title-3` | `#14a3a8` | `#118a8f` | Title bars (teal) |
| `title-4` | `#ffa41b` | `#c97a00` | Title bars (orange) |
| `primary` | `#ff2bd6` with `#1a1024` text | `#ff5fe0` with `#1a0f26` text | Main button |
| `selected` | `#ffe1f6` | `#55306e` | Chosen answer option |
| `logo` | `#7b3fe4` | `#ff8ae8` | «ФІАСКО» wordmark |
| `danger` | `#b3261e` | `#ff9a8f` | Errors, wrong answers |
| `notice` | `#ffe58a` with `#5a3a00` text | `#ffd84d` with `#2b1d00` text | Warnings: waiting for review, offline, browser observation mark |

Title bar text is white or `#1a1024`, whichever gives at least 4.5:1 on that bar.

Terminal:

| Token | Light ("printout") | Dark ("amber CRT") |
|---|---|---|
| `term-bg` | `#fff4dc` | `#0b0702` |
| `term-text` | `#7a4300` | `#ffb000` |
| `term-dim` | `#7f5c28` | `#b07800` |
| `term-accent` | `#b3261e` | `#ffd36b` |
| glow | none | `text-shadow: 0 0 5px rgba(255,176,0,.45)` |
| scan lines | 1 px lines at 7% every 3 px | 1 px lines at 28% every 3 px |
| edge | 1 px inset line | inset vignette |

### Type

- Interface text: Rubik 400/500/700, 16 px body, 14 px labels.
- Window titles, terminal, codes and numbers in tables: IBM Plex Mono 400/600, 14–15 px.
- Wordmark and big timer only: Press Start 2P.
- All three cover Cyrillic. Self-host subset WOFF2 files (Cyrillic and Latin) instead of loading from Google, with `font-display: swap` and system fallbacks. The student page loads Rubik and IBM Plex Mono only.

### Components

- **Window:** 2 px `outline` border, square corners, hard shadow `5px 5px 0 outline`, title bar with the title on the left and three decorative dots on the right (12 px circles in the title text colour at 55% opacity; not buttons, default cursor, hidden from screen readers).
- **Button:** 2 px border, 3 px hard shadow, at least 44 px tall. Primary uses `primary`; secondary uses `window-soft`. Pressed state shifts by the shadow offset and drops the shadow. Visible 3 px focus outline.
- **Field:** 2 px border on `window`, at least 44 px tall, label above, error text below in the danger colour with the field border changed too.
- **Answer option:** full-width row inside one bordered list, separated by thin lines, at least 56 px tall, native radio or checkbox; the chosen option gets the `selected` background (see Question blocks).
- **Tab:** text button; the current tab gets a border, `window-soft` and a hard shadow.
- **Terminal:** only for large data, such as the class table or a long event log, never for a couple of lines. A monospace block with the terminal tokens; data tables inside it are plain `<table>` with dashed header line; progress as `█░` bars with the number beside them; problems shown inverted (`term-text` background).
- **Progress bar and timer:** 2 px bordered track filled with `title-3`; the big timer uses Press Start 2P.
- **Chips and marks:** short labels with a border, used for states such as «здано», «перевірити» and the browser observation mark.
- Labels are plain words: no drive letters, paths or file extensions in visible text. Use «9-А · наживо», «фіаско › 9-А › стан класу».

### Weak devices

- No blur, backdrop filters, soft shadows or continuous animation. Shadows are hard offsets. Backgrounds, grids and scan lines are static and painted once.
- Glitches: a single terminal row shifts for a fraction of a second every few seconds, using `transform` only. The terminal cursor blinks. Both stop under `prefers-reduced-motion`.
- Keep the student page small: no images except question pictures, only the needed font files, no framework.
