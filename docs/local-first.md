# The class runs on the teacher's device (agreed direction, 21 December 2026)

Status: direction chosen by the owner on 21 December 2026, **not built**. A mockup of the new windows and moments comes first ([canvas](https://claude.ai/artifact/4Jqadyjg48PTPiK2mbG64L)); no code until he approves it. Where this file differs from architecture.md, encryption.md, identity.md and the channel rules "no open registration" and "the teacher key is the only login", this file wins once it is built.

## Why

The owner wants to open registration and never depend on free limits or look after servers. Today the class room (one Durable Object per run) is what uses up the free plan (about 5 to 7 teachers). Moving the class onto the teacher's own device removes that cost.

## What changes

- **The teacher's browser is the class server.** Learners connect to the teacher's page directly (WebRTC data channels, one connection per learner, a star, never learner to learner). The learner page keeps recording everything locally and sends it again after a drop, as today.
- **Cloudflare keeps only:** the static site (free, unlimited), a small "meeting point" that introduces learners to the teacher's page (a hibernating Durable Object), short-lived credentials for Cloudflare's relay (TURN; first 1,000 GB a month free, then $0.05 per GB), and counters for the agent trap. About 75 to 85% of devices connect directly; the rest go through the relay, which also works over port 443 like a normal site.
- **All teacher data** (questions, classes, learners, tests, results, replays, pictures) lives on the teacher's device. No D1 records, no R2 files, no class rooms.
- **No server account.** Registration is local (see «Registration with a password» below); the 22-character teacher key goes away.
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

## Owner's answers of 21 December 2026 (evening)

- **The six windows of the mockup are approved** ([canvas](https://claude.ai/artifact/4Jqadyjg48PTPiK2mbG64L)).
- **The file is encrypted with the teacher's key** («а чого ні?»). The existing vault.js does it: the file holds only sealed data plus the salt; the key unlocks it. Consequences, to be shown in a mockup before code:
  - «Почати з нуля» creates the teacher's key and shows it once, with a way to keep it (save or print). Losing it means nobody can open the file, as today.
  - Opening the file in a new browser asks for the key once; the browser then remembers it as today (non-extractable, «Не запам’ятовувати на цьому пристрої»).
- **The `.fiasko` file must work on iPhone and iPad too.** How:
  - Saving: a download with a fixed name «Фіаско 2026-12-21 16-05.fiasko» and the generic type `application/octet-stream`, so Safari keeps the name and does not add `.txt` or `.json`. iPhone and iPad put it in Files › Downloads.
  - Opening: «Відкрити мій файл» uses a plain file picker without a type filter, so Files shows and allows the file on iPhone, iPad and Android.
  - Tapping the file in Files or Finder will not open Фіаско by itself (no app is linked to the type); the teacher opens it from the site. This is the same on every system.

## Free hosting programmes (owner's question, 21 December 2026)

Checked whether a sponsor could run today's server design for free instead of the rework. Summary:

| Programme | Gives | Fits Фіаско? | Catch |
|---|---|---|---|
| [Cloudflare Project Alexandria](https://www.cloudflare.com/lp/project-alexandria) | Yearly credits: more Workers requests, R2, plan upgrade; amounts not published | Only one that runs today's code as is. Needs a recognised open-source licence (the repo has none yet) and "solely non-profit" | No numbers, no promise on Durable Objects, decided case by case, yearly; rules out the later paid option |
| [Cloudflare for nonprofits](https://blog.cloudflare.com/expanding-startups-for-nonprofits) | Up to $250,000 credits | No: registered non-profit organisation required | Needs a registered organisation |
| [Vercel open source](https://vercel.com/open-source-program) | $3,600 over 3 years | No: other platform (rework), applications closed | Cohorts, 3 years then ends |
| [AWS open source credits](https://aws.amazon.com/blogs/opensource/aws-cloud-credits-for-open-source-projects-affirming-our-commitment) | Credits, amount not stated | Weak: other platform, prefers projects useful to AWS | Excel form by email, reviewed monthly |
| DigitalOcean open source credits | — | — | [Ended in 2026](https://itsfoss.com/news/digitalocean-open-source-credits-end/), no renewals |
| Oracle Always Free | A small virtual server | No: a server to look after | [Halved without notice in June 2026](https://infoq.com/news/2026/07/oracle-cloud-free-tier-limits/) |

Conclusion (recommended to the owner): sponsorships are decided by others, can end without notice and give no numbers, so they cannot replace the device-based design. Alexandria can still be asked later for the small part that stays on Cloudflare.

## Decision: build it (owner, 21 December 2026, 18:17)

- «будуємо без сервера»: option 1 with the six approved windows, the encrypted `.fiasko` file and everything above. Built once, in the work branch, nothing to main without his OK.
- The same rebuild brings the four agreed additions in design.md (message to all, matching and sequence with partial points, back to unanswered with «Список питань», read aloud) and keeps the agent trap (agents.md).

## Registration with a password (owner's words, 21 December 2026, 18:17, summarised)

This **replaces the 22-character teacher key** and the old rules "no open registration" and "the key is the only login".

For the teacher it looks like an ordinary registration: open the site, press «Зареєструватися», type a name and a password of their own choice, no email. The browser offers to save the password. Under the hood nothing goes to a server: the password unlocks the teacher's file.

- **Form** (Chrome guidance, [autofill sign-up form](https://developer.chrome.com/docs/modern-web-guidance/guides/forms/autofill-sign-up-form)): a real `<form>` with a submit button; «Ім'я або логін» with `autocomplete="username"`; «Пароль» with `autocomplete="new-password"` and a «Показати» toggle; stable `name`/`id`. One password field, not two: the guidance advises against repeating it, and the toggle lets the teacher check what they typed. After pressing «Зареєструватися» the page moves to the teacher's cabinet (a real navigation), so every browser sees a finished sign-up and offers to save. At least 8 characters; no other rules.
- **Keys:** the password is stretched (PBKDF2-HMAC-SHA256, 600,000 rounds, salt in the file) into the key that unlocks the account key, as vault.js does today. The account key seals the file.
- **Recovery:** no recovery key; see «Recovery through Google» below.
- **Sign-in in another browser:** «Відкрити мій файл» → the file carries the teacher's name unencrypted, so the sign-in form shows it already filled in and the browser's saved password fills the rest. «Увійти», with «Не запам’ятовувати на цьому пристрої» as today. «Забули пароль?» → recovery through Google (below).
- **Same browser:** remembered as today (non-extractable keys, 30 days unless «Не запам’ятовувати»); no password asked on every visit.
- The welcome window's «Почати з нуля» becomes «Зареєструватися»; «Відкрити мій файл» stays.
- The teacher's name is only a label for the browser's password manager and the file; it is never checked against any list and two teachers may use the same name.

## Recovery through Google, data stays in the file (owner's decision, 21 December 2026, 18:30–18:59)

- **Rejected (his words, 18:30):** syncing the teacher's data through Google Drive. Many people's free Google storage is already full, and pictures take space. The tests stay in the teacher's own `.fiasko` file with the approved file windows.
- **Agreed (18:32 «Ну давай, да», 18:59 «Так, підходить"):** no recovery key or phrase. Google is only for a forgotten password:
  - The data is sealed with a random account key. The password locks one copy of that key (PBKDF2, as above); this copy lives in the file and in the browser.
  - Optionally, a second copy of the account key goes once into the hidden app folder of the teacher's own Google Drive (scope `drive.appdata`, non-sensitive, [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)). It is a few hundred bytes, written once, never the tests.
  - **Registration** is always «Ім'я або логін» + «Пароль» (approved window). Right after it, an optional window «Підключити Google для відновлення» with «Підключити Google» and «Пізніше». It can also be connected later from the settings.
  - **Daily sign-in** is by password only (approved window); Google is never needed for it.
  - **«Забули пароль?»** (a button in our design) → «Увійти через Google» → the site reads the key copy from Drive, opens the file, and asks for a new password. Nothing is re-encrypted: only the password's copy of the key is replaced. The teacher then saves the file as usual.
  - **Honest limits, said in the windows:** whoever can sign in to the teacher's Google account and has the file can open it; a completely full Google Drive refuses even this small copy, so connecting then fails with a plain message; without Google connected, a forgotten password cannot be restored.
- **Needs from the owner, when the build reaches Google:** a domain of our own (about $10 a year) with a homepage and a privacy policy page, verified for Google's brand check ([requirements](https://support.google.com/cloud/answer/13464321)), and a Google Cloud project (free). He will be told when this step is due.
- **Checked and set aside:** passkeys with PRF (not on Windows 10 or Windows 11 before the February 2026 update, [support matrix](https://www.corbado.com/blog/passkeys-prf-webauthn)); Apple (paid developer membership, sign-in stores nothing); Microsoft OneDrive (same idea as Google, possible second button later).

## Built (21 December 2026, work branch)

- **The class server is the teacher's page.** The code that ran on Cloudflare (classroom.js, room.js, delivery.js, dashboard.js, replay-api.js, media.js, privacy.js) runs unchanged in the teacher's browser on SQLite WebAssembly (`local/`): `local/env.js` gives it the same D1, R2 and Durable Object interfaces, each class room is its own SQLite database. `local/server.js` answers what `/api/teacher/…` answered.
- **Learners reach the teacher's page** through a meeting point (`meet.js`, one Durable Object per class link, addressed by a digest of the link so the link never reaches Cloudflare) and then a direct WebRTC data channel (`link.js`). Where a network blocks the direct channel, messages keep going through the meeting point. The teacher's page proves it is the host with a secret kept in its records; only the first host's secret is accepted. A new link gets a new meeting point; the old one only refuses new learners. TURN (Cloudflare, 1,000 GB a month free) switches on when the owner adds TURN_KEY_ID and TURN_KEY_TOKEN.
- **Storage:** every change goes into IndexedDB at once; the `.fiasko` file (`file.js`) holds the same records and class rooms, gzip, sealed with the account key; its readable header has only the name, the time of the last change and the password-wrapped keys. Saved at the approved moments: «Зберегти і почати», «Завершити і зберегти», the time-out line, the header status, the reminder after leaving; Chrome and Edge keep writing into the chosen file quietly. «Лишити новіші» when a file is older than the browser.
- **Switching away (owner's question, 21 December 2026, 19:37):** the class keeps going while the teacher's tab is in the background or the window is minimised (a video call, a messenger to resend the link): learners' requests arrive as network events, which browsers deliver to background tabs at once; only timers slow down. Only closing the tab stops the class. The class screen says so: «Можна перемикатися на інші вкладки й програми, лише не закривайте цю вкладку». Phones and tablets put a background page to sleep, so there the screen asks the teacher to stay on it; learners' answers wait on their phones and arrive when the teacher is back. Checked in Chrome with a real window (six minutes in the background, a learner's connection cut for a minute): browser.test.js with FIASKO_LONG=1, run by hand from GitHub Actions.
- **Screen stays on (owner, 21 December 2026, 19:53–19:57):** by default, with no setting, while a test runs: the teacher's page holds a Screen Wake Lock from «Почати для всіх» until the test ends, the learner's page while the learner answers; both take it again when the page comes back to the front. The note «Поки йде тест, екран не згасне» is shown only on the screen of a running test.
- **Teacher on a phone or tablet stays allowed (owner, 19:53).** Phones and tablets pause a page that is not on screen; this cannot be switched off from a website. The running test screen asks the teacher to keep Фіаско on screen; learners keep answering, and their answers arrive as soon as the teacher is back (both pages reconnect at once when they wake up or come back online).
- **A learner without a connection who closes the page (owner's question, 19:55):** every answer and event goes into the phone's IndexedDB the moment it happens, together with the questions and the seat. Opening the same link again in the same browser on the same device brings the test back on the same question with the same answers and sends everything once there is a connection. Answers that arrive after the test ended were recorded before its end (the learner's page stops taking answers at its own deadline), so the teacher's page takes them in and marks the learner «Надіслано із запізненням». Cannot be saved: a private (incognito) window that was closed, another device or browser, or browser data the learner cleared; then the learner's last sent answers stand.
- **Checked in CI** (browser.test.js, devices.test.js): the teacher's connection cut as a sleeping phone does, a learner's connection cut and the page closed and reopened offline, a teacher on an Android phone with a class of 30, learners on computers and phones, learners and a teacher on Safari's engine (WebKit).
- **One tab at a time** (Web Locks): a second tab shows «Фіаско вже відкрито» with «Працювати тут».
- **Registration and sign-in** as approved, **without Google for now** (owner, 21 December 2026, 19:02: no spare money for a domain this month). The registration hint says plainly that a forgotten password cannot be recovered; «Забули пароль?» says so too and suggests the password the browser saved. The Google recovery windows stay designed (canvas above) and are switched on when there is a domain.
- **Cloudflare keeps:** the static site, the meeting points, `/api/ice`, and D1 only for the agent game's site-wide counters (`/api/trap`). No teacher secret, no R2, no class rooms, no nightly job.

### A free address for Google's check (checked 21 December 2026)

Google's brand check needs the home page and privacy policy on a domain verified in Search Console ([requirements](https://developers.google.com/identity/verification/authentication-verification)). Free addresses on shared hosting (github.io, workers.dev, pages.dev, vercel.app, web.app) are on the Public Suffix List, so in theory `saberbird.github.io` could count as our own domain. In practice, through 2026 Google's forum is full of developers whose verified GitHub Pages, pages.dev, vercel.app and web.app addresses are refused: «Domain not found» when adding the authorized domain, or «home page is not registered to you» after Search Console verification, with no answer from Google ([github.io, October 2026](https://discuss.google.dev/t/google-oauth-domain-not-found-for-verified-github-pages-domain/404025), [pages.dev](https://discuss.google.dev/t/oauth-brand-verification-for-a-controlled-pages-dev-subdomain/406441), [vercel.app](https://discuss.google.dev/t/oauth-branding-verification-stuck-home-page-url-not-registered-despite-search-console-verification-vercel-app/396107), [web.app](https://discuss.google.dev/t/oauth-verification-stuck-on-homepage-requirements-firebase-web-app-domain-not-recognized/333105)). It costs nothing to try `saberbird.github.io` once, but it is unlikely to pass; an own domain is the reliable way.

## Open

- Registration windows ([canvas](https://claude.ai/artifact/HAzbvduugGCWSUvuE1Rksg)): welcome, registration and sign-in from a file built; the four Google recovery windows (approved 21 December 2026, 19:01) wait for a domain.
- Agent trap (agents.md): per-learner game records are in the teacher's browser and file. Built as recommended, waiting for the owner's yes: the site keeps counting game opens per hint layer in D1 (numbers only) and shows them to every teacher's settings through `/api/trap`, next to the levels their own learners passed.
