# Interface design decisions

Decisions agreed with the product owner on clickable mockups in December 2026. Reviews check the interface against this page. Visible UI text is Ukrainian.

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

## Visual style (in progress)

- Direction chosen: retro computing. Pastel windows with a dark outline, a hard offset shadow without blur and coloured title bars; data such as the class list shown in an amber CRT-style terminal with scan lines and rare short glitches. The brighter pink palette is preferred over the muted yellow one.
- Avoid paths, file extensions and drive letters in visible text; use plain names such as «9-А · наживо».
- Weak devices: no blur, backdrop filters, large soft shadows or continuous animation. Static backgrounds are drawn once. Glitches and the blinking cursor stop under reduced motion.
- Two themes, chosen automatically from the device setting, with a manual switch in «Налаштування»:
  - Light: pastel windows on a light background; the terminal becomes a light "printout": dark amber text on cream paper, faint scan lines, no glow.
  - Dark: dark purple windows with the same coloured title bars; the terminal is amber on near-black with glow and scan lines.
  - Both themes keep text contrast at least 4.5:1. Title bar text is dark or white, whichever reads better on that bar colour.
- Window title bars carry three decorative dots on the right, about the size of small buttons, styled so they do not look pressable: no border, no hover state, default cursor, hidden from screen readers. Windows cannot be minimised, maximised or closed.
