# Фіаско · Fiasko

Fiasko is a browser-based classroom testing tool for teachers who want to see how students arrive at their answers.

**Project status** — [Milestones 0.1–0.7](ROADMAP.md) are implemented locally.

A teacher builds reusable tests, gives the class one link and starts everyone together. Students answer in a browser and keep working through connectivity problems. The teacher can review the sequence of decisions and edits behind an answer, compare timings and ask follow-up questions. Human review determines grades.

## Read first

- [Roadmap](ROADMAP.md) lists deliverables and exit criteria.
- [Product](docs/product.md) covers screens, pools, timing and grades.
- [Identity and privacy](docs/identity.md) covers shared links, recovery, browser history and notices.
- [Architecture](docs/architecture.md) describes data ownership, API boundaries, synchronization and budget.
- [Replay](docs/replay.md) defines events, metrics and teacher controls.
- [Import and export](docs/exchange.md) includes two ready-to-copy Ukrainian prompts.
- [Acceptance tests](docs/acceptance.md) contains reproducible checks.
- [Agent instructions](AGENTS.md) explain where to begin.

## Pilot

One teacher, multiple classes, Ukrainian UI, English documentation. Target modern Android, iOS, iPadOS, Windows, Linux and macOS browsers. No mandatory install, student accounts, PINs, native application, embedded AI service or paid infrastructure dependency. One Cloudflare Worker serves static HTML, CSS and JavaScript with D1. IndexedDB stores student work during an attempt. Verify actual quotas with a synthetic class before relying on the free tier.

## Example lesson

Import 50 questions, select 30, draw 12 single-choice, six multiple-choice and two written items from the selection. Schedule separate runs for 9-А and 9-Б. Share one run link per class. Start from the lobby. Grant one student two extra minutes. Review submitted answers and replay changes. Editing the original test tomorrow leaves both runs intact.

## Local development

Use Node 24.22 or newer and a locally installed Chromium. Run from the repository root.

```sh
npm ci
npm run build
npm test
npm run dev
```

Tests default to /usr/bin/chromium. Set CHROMIUM to another executable path if needed. Tests use a fresh in-memory D1 database. Development uses Miniflare on a free loopback port and applies missing migrations 0001 through 0006 on startup. Restart after editing source files. The ignored .local directory holds the database and a newly generated teacher-key file for each startup. Open the printed address and paste the file contents into Ключ учителя. Use only synthetic data. Existing sessions last up to eight hours or until logout.

### Smoke check

1. Request /api/teacher/classes in a private browser window. Expect HTTP 401.
2. Sign in and choose Класи → Створити клас. Enter 9-Б and paste two identical rows of Оля Тестова. Choose Додати до перегляду, check the two short labels and save. Edit a name or archive a student from the class editor.
3. Choose Банк питань → Створити питання. Enter a prompt, use Історія / Козацтво as the folder and add comma-separated tags. Mark one correct option for single choice. Save, duplicate and select both questions. Confirm a new weight and reload.
4. Change the theme and reload. Sign out and verify that the protected route returns 401 again.

### Authoring smoke check

1. Open Банк питань → Імпорт. Paste the [TXT example](docs/exchange.md), click Переглянути and confirm the selected rows. Check the line numbers, keys and weights. Possible duplicates start unchecked.
2. Select questions in the bank and choose Експорт. With no selection the export covers the whole active bank. File downloads contain teacher keys. The default clipboard mode copies only prompts.
3. Select the three imported questions and choose Створити тест із вибраних. Enter a name, check each type quota and save. For custom pools use Додати пул. Dynamic pools match a folder subtree, type and all specified tags with explicit exceptions.
4. Choose Підготувати 30 варіантів. Inspect the totals, questions, options and keys in the variant selector. Edit a bank item, reopen the saved snapshot in Тести and compare it to a newly prepared set.

### Media smoke check

1. Attach a PNG, JPEG or WebP to a question and one option. Supply descriptions, save, then filter by Зображення → Є. Check the resized previews for legibility.
2. Export the selection as JSON and preview the file in Імпорт. Verify both images and descriptions. [Exchange formats](docs/exchange.md) cover the limits and text compatibility.
3. Start a run, edit the bank question and check that the learner still sees the original images. Wait for loading to finish, disconnect, reload and resume in the same browser. Reconnect before submitting. Check the original images in review and replay.

### Classroom smoke check

1. Create two synthetic classes and a test. In Проведення choose the first class, template and minutes. Click Відкрити лобі and copy the link immediately. The server stores its digest. Use Замінити посилання if the original is lost.
2. Open the link in two isolated browser profiles on the same machine. Read the notice, choose different labels and confirm. Select Розпочати для всіх in the teacher window. The lobby checks for start every five seconds.
3. Enter answers. Reload one page online and choose Повернутися до роботи. In the teacher window add two minutes to one learner. Try claiming a taken name from a third profile and approve only after confirming the person independently.
4. Submit both attempts and check their receipts. In Проведення refresh, open Переглянути роботу and score written answers. Repeat with the second class and the same test. Use Передати пристрій before reusing a browser.

See [classroom contracts](docs/classroom.md) for timing, transfer and recovery limits. Local links use loopback and work only on the development machine. Use synthetic data only.

### Resilience smoke check

1. Start a synthetic attempt online and wait for the first question and service worker activation. Keep the same browser profile, origin and complete link. Disable networking, enter an answer and reload. Choose Повернутися до роботи.
2. Finish offline. The editor freezes and shows pending delivery. Reload again offline. Reconnect with the attempt open and check for a single receipt. Clear site data only after delivery. The browser must have working local storage and IndexedDB for offline reload.
3. In Проведення inspect any separately delivered drafts. A teacher decision is required to replace the accepted answers. In Налаштування set the history window and manage learner deletion. Test only on disposable fixtures.

### Dashboard smoke check

1. Open Проведення, start a synthetic run and allow two polling cycles. Check the update timestamp, remaining time and each learner’s question, receipt age and visibility. Disconnect just the teacher browser. Expect a stale banner and the last known learner states.
2. Submit a written answer and open Переглянути роботу. Enter points, inspect the recommendation, set a different optional grade and save. Check both columns in Результати and its CSV download.
3. Use Передати пристрій and join under a different synthetic name in the same browser. Check the ordered browser match. Cross-run history starts disabled. Review the notice and school approval requirements in [identity](docs/identity.md) before enabling it in Налаштування.

### Replay smoke check

1. Open a synthetic run and answer a written question. Edit Ukrainian text, paste an emoji, undo, change the active question and return to the original question. Synchronize.
2. In Проведення open Відтворити роботу for that learner. Scrub the timeline, jump to an insertion and step through changes. Check speed selection and pause skipping. Historical attempts are accessible through their review screen.
3. Keep the viewer paused while the learner adds another answer. After synchronization and the next teacher refresh, select НАЖИВО. Verify the latest received answer and data age.
4. Select a question in the comparison section. Check the class sample sizes and use the event filters. See [replay](docs/replay.md) for interpretation and limits.

The 0.6 upgrade uses the existing 0005 schema. Restart the local server after updating the code and close older student tabs to let the service worker update. Earlier journals can have less timing and recovery detail.

### Deployment preparation

`npm run build` emits a standalone ES module at dist/worker.mjs with embedded public assets. There is no deployment script. Before any future deployment, provision a fresh D1 database, apply migrations/0001_foundation.sql, migrations/0002_authoring.sql, migrations/0003_classroom.sql, migrations/0004_resilience.sql, migrations/0005_dashboard.sql and migrations/0006_media.sql once in order and bind it as DB. Use compatibility date 2025-09-01 or later. Generate a uniformly random 32-byte key encoded as 64 hexadecimal characters in a password manager. Store the lowercase SHA-256 hex digest of that exact ASCII string without a newline as the Worker secret TEACHER_SHA256. Keep the original key private. Human passwords are unsuitable for this verifier. Use HTTPS and review the pilot requirements in the roadmap before publishing.


From 0.4 apply 0005 and 0006 in order. From 0.5 or 0.6 apply only migrations/0006_media.sql. Configure a daily Worker Cron Trigger (for example `0 2 * * *` UTC) to invoke the scheduled cleanup handler. Without a trigger, saving the retention setting runs cleanup for the current teacher. The local tests invoke the handler explicitly. See [retention and deletion](docs/identity.md) before any pilot.
