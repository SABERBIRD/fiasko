# The class runs on the teacher's device (agreed direction, 21 December 2026)

Status: direction chosen by the owner on 21 December 2026, **not built**. A mockup of the new windows and moments comes first ([canvas](https://claude.ai/artifact/4Jqadyjg48PTPiK2mbG64L)); no code until he approves it. Where this file differs from architecture.md, encryption.md, identity.md and the channel rules "no open registration" and "the teacher key is the only login", this file wins once it is built.

## Why

The owner wants to open registration and never depend on free limits or look after servers. Today the class room (one Durable Object per run) is what uses up the free plan (about 5 to 7 teachers). Moving the class onto the teacher's own device removes that cost.

## What changes

- **The teacher's browser is the class server.** Learners connect to the teacher's page directly (WebRTC data channels, one connection per learner, a star, never learner to learner). The learner page keeps recording everything locally and sends it again after a drop, as today.
- **Cloudflare keeps only:** the static site (free, unlimited), a small "meeting point" that introduces learners to the teacher's page (a hibernating Durable Object), short-lived credentials for Cloudflare's relay (TURN; first 1,000 GB a month free, then $0.05 per GB), and counters for the agent trap. About 75 to 85% of devices connect directly; the rest go through the relay, which also works over port 443 like a normal site.
- **All teacher data** (questions, classes, learners, tests, results, replays, pictures) lives on the teacher's device. No D1 records, no R2 files, no class rooms.
- **No account.** Opening the site and starting is the whole "registration". The 22-character teacher key is no longer needed to sign in.
- Rough capacity (estimate): about 100 teachers on the free plan (Worker and meeting-point requests), relay traffic for about 250. To be measured.

## Where the data is kept (owner's words, 21 December 2026, summarised)

No "install as app" step: teachers may not know how. Instead the data file is woven into normal work, without feeling forced:

1. **Always in the browser first.** Every change is written to the browser's own storage (IndexedDB) at once, so a power cut loses nothing. The page asks the browser to keep this storage (`navigator.storage.persist()`).
2. **On opening the site.** If this browser already holds the teacher's data, the site opens straight to work, with no question. If it holds nothing (first visit, another browser, cleared data), a small welcome window offers **«Почати з нуля»** and **«Відкрити мій файл»**. A file can also be dropped onto the page.
3. **Saving to the file at natural moments.** The same moments on every system:
   - starting a test: the button reads **«Зберегти і почати»** while there are unsaved changes; one press saves, then starts;
   - finishing a test: **«Завершити і зберегти»**; if the time runs out on its own, the class screen shows a line «Результати ще не збережено у файл» with **«Зберегти»**;
   - leaving or closing the page with unsaved changes: the browser's own "leave the page?" question. Its text cannot be changed by the site, and it does not appear on iPhone or iPad or reliably on phones, so the moments above matter more.
   - **after that question, if the teacher stays** (owner's words, 21 December 2026): the page notices it is still open and shows its own small window «Не забудьте файл» with **«Зберегти»** and «Не зараз». «Зберегти» opens the system save dialog (or saves straight into the known file in Chrome and Edge). If the teacher leaves instead, the page is gone and cannot show anything; the data stays in the browser.
4. **Save status in the title bar,** like Google Docs and draw.io: «Збережено у файл о 15:40» or «Є незбережені зміни». Pressing it saves. No extra button.
5. **Opening an older file.** Each file carries the time of its last change. If the browser holds newer data than the file being opened, the site says so and offers to keep the newer data or open the file anyway, so an old copy never silently replaces newer work.

### How saving differs by browser (cannot be made identical)

- **Chrome and Edge on Windows, Mac, Linux:** the first save asks where to put the file; later saves write into the same file without a question (as Excalidraw does). After the browser is reopened, the first save asks once "allow editing this file?" (Chrome's "Allow on every visit"). Between the moments the site may also save into the file quietly, so the status is mostly «Збережено».
- **Safari (Mac, iPhone, iPad), Firefox, Android:** a site cannot write into an existing file there. Each save makes a new file in Downloads, named with the date and time (for example «Фіаско 21.12 15-40»), so the newest is easy to find. Opening means picking a file. Old copies pile up; the teacher may delete them.
- The visible flow (moments, buttons, status, welcome window) is the same everywhere; only where the file lands differs.
- In Chrome and Edge the save dialog lets the teacher click the existing file and replace it (the system asks "replace?"). Safari and Firefox by default save straight to Downloads without a dialog and add a number to a repeated name instead of replacing.

### File name and type (owner's question, 21 December 2026)

- Name: «Фіаско» plus date and time, for example «Фіаско 2026-12-21 16-05» (no colons: Windows forbids them).
- Own type `.fiasko`, so the file is recognisable. Inside it is plain JSON.
- The open dialog does **not** filter by type: on iPhone and some Android phones a filter by an unknown type greys the file out ([WebKit bug 279606](https://lists.webkit.org/pipermail/webkit-unassigned/2024-September/1184163.html)). The site checks the content after opening and says plainly if it is not a Фіаско file.

### Research

- Excalidraw: first save asks for a place, later saves are silent where the browser allows; elsewhere each save is a download ([web.dev](https://web.dev/articles/excalidraw-and-fugu)).
- draw.io: data stays in the browser until a place is chosen; a clickable "Unsaved changes" notice in the toolbar ([draw.io docs](https://www.drawio.com/docs/getting-started/save-diagram-files/)).
- `beforeunload`: generic browser text only, needs a prior user interaction, not reliable on mobile ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event)).
- File System Access support: Chromium desktop; Safari and Firefox none ([caniuse](https://caniuse.com/mdn-api_window_showsavefilepicker)); persistent permission prompt from Chrome 122 ([Chrome blog](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api)).
- Safari may delete script-written storage of a site unused for 7 days unless it is a home-screen app ([web.dev](https://web.dev/articles/storage-for-the-web)); the file is the safety copy for that.

## While a test runs

- The teacher's page must stay open and the computer awake. The page keeps the screen on (Screen Wake Lock) while it is visible; Chrome does not freeze a tab with an open data channel. A closed laptop lid stops the class.
- If the teacher's page drops: learners keep writing and send everything when it is back; new learners cannot join until then; learners see their counts after it is back; the live replay catches up.

## Code (estimate)

- Rewritten: the server part, about 2,800 lines (worker routes, room.js, classroom.js, delivery.js, dashboard.js, replay-api.js, media.js, privacy.js, sealing.js, attempt.js, metrics.js) moves into the teacher's browser; D1 migrations and R2 go away.
- Kept: the learner page and its local recording (only the transport changes), all teacher screens (only where they read data from changes), the replay player, the question parser, selection, QR, the agent trap game. vault.js stays for a possible password on the file and for the later paid option.

## Later

- Paid option: an encrypted copy on the owner's server, so the teacher can work from any device (today's sealing code).

## Open

- Whether the file gets a password. Default in the mockup: none, like an ordinary document on the teacher's own computer.
