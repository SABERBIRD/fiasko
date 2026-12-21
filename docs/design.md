# Interface design decisions

Decisions agreed with the product owner on clickable mockups in December 2026. Reviews check the interface against this page. Visible UI text is Ukrainian.

Status: all screens approved on 20 December 2026 (mockup pages «Фіаско: екрани в ретро-дизайні», «Фіаско: блоки питань» and «Фіаско: п’ять екранів»). The code follows this page; where an older mockup differs, this page wins.

## Teacher navigation

- Three tabs: «Тести», «Класи», «Питання», plus a gear button for «Налаштування».
- «Тести» has two sub-tabs: «Мої тести» (the list of tests with an «Іде зараз» card that opens a running class in one tap) and «Проведені» (past runs).
- Results live inside a run: a run row opens its results, a test's «Запустити» opens the launch screen.
- «Питання» is the bank; it also opens from «Взяти з банку» while editing a test.

## Main path

Add questions → launch → watch the class → see grades, in as few steps as possible.

## Screens (approved 20 December 2026)

Sign-in is the teacher key only (see [encryption](encryption.md#owners-decision-the-teacher-key-is-the-only-secret-20-december-2026)): no email, password, recovery phrase or account panel, even where an older mockup shows them.

- **Мої тести:** list of tests with «Результати» and «Запустити», «+ Новий тест», the «Іде зараз» card.
- **Проведені:** past runs, newest first, grouped by day («Сьогодні · п’ятниця, 18 грудня»). Each row: start time, test, class, a short line (submitted, average or time elapsed) and a state tag: «● іде зараз», «перевірити N», «перевірено». Older weeks and months are folded under «▸ Минулий тиждень · N проведень» and «▸ Листопад». Search by test name and a class filter on top.
- **Новий тест:** the editing block (see Question blocks) in the main column; the side column «додати питання» has «Вставити з буфера», «Взяти з банку», «Підказка для ШІ». After a paste a short plain message (not a terminal) says how many questions were added and how many lack a correct answer; those rows are marked yellow («немає правильної»). Pasting is forgiving (see [exchange](exchange.md)). «Зберегти без запуску», «Далі: запуск» at the bottom of the window.
- **Запуск:** class, minutes, questions per learner; checkboxes shuffle, allow going back, show counts after submit (on by default). «Додатково» is folded: how long joining stays open, attempts per learner, replay recording, browser observation, text masking against AI. The last used settings are remembered.
- **Клас:** one screen before and during the test (the separate lobby screen is gone).
  - Left column, narrow, top to bottom: «час» (elapsed time, start time, shared time, a bar with the extra-time part in `title-4`, «+2 хв усім», «Завершити тест»), the selected learner (question, connection, extra time, «+2 хв», «−2 хв», «Дивитися наживо»), and at the very bottom «вхід для учнів» (QR, «Копіювати посилання», «Копіювати QR-код», «Учні можуть зайти до 09:22», «Ще 10 хв на вхід»). Before the start the time window holds «Почати для всіх».
  - Right column: the class terminal directly under its title bar. Columns УЧЕНЬ, ПИТАННЯ (bar and n/12), СТАН, CTRL-C, CTRL-V, +ЧАС, ЗВ’ЯЗОК. A new copy or paste count stays highlighted (inverted) for 2 minutes. Clicking a header sorts: name А→Я by default, other columns from more to less, a second click reverses; the sorted header is underlined with ▲/▼. No ticking «seconds ago» column: connection shows «зараз» or the time it was lost.
  - Under the terminal, its own window «підсумок»: submitted, writing, without connection, and who has not joined yet.
- **Результати:** one summary window (average grade, submitted, waiting for review, «Перевірити по черзі»), sub-tabs «Учні» and «Питання», a run picker, «Завантажити таблицю», the results terminal (scrolls).
- **Відповіді учня:** «← Результати», previous/next learner; the learner's answers block (see Question blocks); a side column with points and grade, «як писав» (copy, paste and tab-leave counts, «Відтворити роботу») and the browser observation mark when there is one.
- **Відтворення:** as in [replay](replay.md). During a running test, opening a learner opens replay in live mode: the «Наживо» button is pressed, data arrives in batches every few seconds and typing plays at the learner's own pace, up to about 10 s behind. The teacher can rewind; «Наживо» jumps back to the end. Questions are shown with the answers block (thin lines, current question highlighted), the event log stays a terminal.
- **Класи:** list of classes, «+ Створити клас», the class roster (terminal), rename, «Видалити клас», paste a list of names to add. Removing a learner or class keeps old results with the name as it was.
- **Питання:** topics column («+ Нова тема», load from and save to a file), the bank block (see Question blocks). A deleted topic moves its questions to «Без теми».
- **Налаштування:** theme (device, light, dark), defaults for new runs (browser observation, text masking with its warning, replay retention days), sign out.
- **Learner (phone):** pick your name, wait for the start, one question per screen (question blocks), offline notice when the connection drops (answers stay on the phone and go when it returns), receipt with counts when allowed.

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

## Agreed additions (21 December 2026)

Built with the serverless rebuild (work branch, 21 December 2026). Matching and sequence answer as an NMT-style grid: numbered rows (left items, or places 1, 2, 3…) and lettered columns, a tap joins a row to a column. Pairs are stored as "row:column"; scoring in attempt.js `pairShare`. The message to all is sealed with the run key and kept by the class room until the test ends. Read aloud uses `speechSynthesis` with a voice whose language starts with "uk".

Chosen by the owner from a review of other testing sites (Google Forms, Classtime, Moodle, Wayground, Kahoot, the Ukrainian NMT format). They are built together with the serverless rework, once that is decided, so nothing is built twice. Each new screen part is shown to the owner as a mockup before code. Not wanted: post-test review for learners, badges or an end screen, «sure / not sure» marks, speed leaderboards.

1. **Message to all learners.** On the class screen the teacher types one line and sends it; every learner sees it on top of the current question until they close it (for example «У питанні 5 помилка, пропустіть»). One way only, no chat. It travels over the class connection that is already open; a learner who was offline gets it on reconnect.
2. **Matching and sequence questions** (as in the NMT history test, tasks 21–27).
   - Matching: a left list and a right list; the learner joins each left item to one right item. Sequence: the learner puts the items in order.
   - On phones both work by taps, never by dragging: tap an item, then tap its pair or its place. Keyboard works too.
   - Partial points (owner's yes, 21 December 2026): each correct pair or each item in its correct place earns its share of the question's weight, for example 3 of 4 pairs = 3/4 of the weight. «Several answers» questions stay all-or-nothing as today.
   - Both types go into the block editor, the bank, the paste parser and the AI prompt.
3. **Coming back to unanswered questions.**
   - «Далі» on the last question goes to the first question still without an answer; when all are answered it goes to handing in.
   - A «Список питань» button opens the list of the learner's questions in their own order, each marked answered or not; tapping one opens it.
   - Works only when going back is allowed in the launch settings. No flags.
4. **Read aloud.** A button on the question reads the question and its options with the device's own built-in voice (browser speech), only when pressed. Nothing is downloaded and nothing runs until the press. The button is hidden when the device has no Ukrainian voice, and when text masking against AI is on.

## Visual style

Retro computing: pastel "windows" with a dark outline, coloured title bars and a hard offset shadow, plus an amber terminal for data such as the class list. Pink palette. Two themes, chosen automatically from the device setting, with a manual switch in «Налаштування».

### Colour tokens

| Token         | Light                                                                          | Dark                                                     | Used for                                                        |
| ------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------- | --------------------------------------------------------------- |
| `bg`          | gradient `#f6a6c9 → #c9a7f5 → #9fd8f0 → #b7f5d8` with a faint white 48 px grid | gradient `#2a1638 → #1d1a3d → #10283a` with a faint grid | Page background, painted once                                   |
| `window`      | `#ffffff`                                                                      | `#2a2140`                                                | Window body                                                     |
| `window-soft` | `#f1e2ff`                                                                      | `#3b2d58`                                                | Secondary buttons, tracks, active tab                           |
| `ink`         | `#2b1745`                                                                      | `#f4eaff`                                                | Text                                                            |
| `muted`       | `#5b4775`                                                                      | `#c9b8e4`                                                | Secondary text                                                  |
| `outline`     | `#2b1745`                                                                      | `#05030a`                                                | Borders and hard shadows                                        |
| `title-1`     | `#7b3fe4`                                                                      | `#7b3fe4`                                                | Title bars (violet)                                             |
| `title-2`     | `#ff2bd6`                                                                      | `#c81ba8`                                                | Title bars (magenta)                                            |
| `title-3`     | `#14a3a8`                                                                      | `#0f7f84`                                                | Title bars (teal)                                               |
| `title-4`     | `#ffa41b`                                                                      | `#c97a00`                                                | Title bars (orange)                                             |
| `primary`     | `#ff2bd6` with `#1a1024` text                                                  | `#ff5fe0` with `#1a0f26` text                            | Main button                                                     |
| `selected`    | `#ffe1f6`                                                                      | `#55306e`                                                | Chosen answer option                                            |
| `logo`        | `#7b3fe4`                                                                      | `#ff8ae8`                                                | «ФІАСКО» wordmark                                               |
| `danger`      | `#b3261e`                                                                      | `#ff9a8f`                                                | Errors, wrong answers                                           |
| `notice`      | `#ffe58a` with `#5a3a00` text                                                  | `#ffd84d` with `#2b1d00` text                            | Warnings: waiting for review, offline, browser observation mark |

Title bar text is white or `#1a1024`, whichever gives at least 4.5:1 on that bar. The dark magenta and teal were darkened slightly in the code so white text on them passes 4.5:1; `look.test.js` checks every pair.

Terminal:

| Token         | Light ("printout")          | Dark ("amber CRT")                         |
| ------------- | --------------------------- | ------------------------------------------ |
| `term-bg`     | `#fff4dc`                   | `#0b0702`                                  |
| `term-text`   | `#7a4300`                   | `#ffb000`                                  |
| `term-dim`    | `#7f5c28`                   | `#b07800`                                  |
| `term-accent` | `#b3261e`                   | `#ffd36b`                                  |
| glow          | none                        | `text-shadow: 0 0 5px rgba(255,176,0,.45)` |
| scan lines    | 1 px lines at 7% every 3 px | 1 px lines at 28% every 3 px               |
| edge          | 1 px inset line             | inset vignette                             |

### Type

- Interface text: Rubik 400/500/700, 16 px body, 14 px labels.
- Window titles, terminal, codes and numbers in tables: IBM Plex Mono 400/600, 14–15 px.
- Wordmark and big timer only: Press Start 2P.
- All three cover Cyrillic. Self-host subset WOFF2 files (Cyrillic and Latin) instead of loading from Google, with `font-display: swap` and system fallbacks. The student page loads Rubik and IBM Plex Mono only.

### Components

- **Window:** 2 px `outline` border, hard shadow `5px 5px 0 outline`. The two top corners are rounded at about a quarter of the title bar height (8 px outside, 6 px on the title bar); bottom corners stay square. Title bar with the title on the left and three decorative dots on the right (11 px circles in the title text colour at 55% opacity; not buttons, default cursor, hidden from screen readers). Buttons, fields and the terminal keep square corners.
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

## Home page (approved 21 December 2026)

Mockup: https://claude.ai/artifact/BoKVBijJPaZ1YqTWxQ9PDZ. One window «фіаско»: logo, one line on what the site is («Короткі тести на уроці. Безкоштовно, без реклами, без акаунтів для учнів.»), four short points (joining by link or QR from any phone, answers kept on the learner's phone, live answers and replay, tests and results stay with the teacher), «Кабінет учителя», link to the code. A second window «спільний безкоштовний ліміт»: the bar picture, «Сьогодні всі вчителі разом використали N%», the reset time, and the line that the limit is one for the whole site, shared by all teachers. Follows the device's light or dark theme without a script. The two windows before opening a class (from 80% and 95%) are described in architecture.md, «The shared free limit».

## Search and link previews (owner's yes, 21 December 2026, «Так, додай»)

- Only the home page is open to search engines and agents: no `X-Robots-Tag` there, `robots.txt` allows `/`, `/card.png` and `/sitemap.xml` and disallows the rest. Every other page (teacher's cabinet, join page, game, files) keeps `noindex, nofollow`, so the agent protection (docs/agents.md) is unchanged.
- The home page has a title, a description, Open Graph tags with `card.png` (1200×630, drawn by `scripts/card.py` in the site's style) for messengers, a canonical address and schema.org data (`WebApplication`, free) in a JSON-LD block. The JSON-LD block is data, not a script; the home page still runs nothing.
- `sitemap.xml` lists the home page. The deploy script puts the site's own address in place of `__ORIGIN__` in the home page, `robots.txt` and the site map.
- Google Search Console: a URL-prefix property for the workers.dev address, verified with an HTML tag that the owner copies from Search Console; the tag is added to the home page, then the site map is submitted there.
- Moving to an own domain later: deploy the same site on the domain (the address line in `scripts/deploy.js`), make the workers.dev address answer with permanent redirects (301) to the same path on the domain, add the domain to Search Console and use its change-of-address tool. Positions may move for a few weeks.

## Feedback (approved 21 December 2026, email only)

Mockup: https://claude.ai/artifact/71XdGAdzNGi1RaTxF5oqpm. «Написати відгук» next to «Кабінет учителя» on the home page. The window «відгук»: one line inviting feedback, «Ваш відгук», «Пошта, щоб ми могли відповісти (необов’язково)» (email only, no phone, owner's words), a line that only what was written is kept, «Надіслати» and «На головну». After sending, the window «дякуємо» with «На головну». No scripts.
