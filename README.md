# Фіаско · Fiasko

Fiasko is a browser-based classroom testing tool for teachers who want to see how students arrive at their answers.

**Project status** — [Milestones 0.1–0.7](ROADMAP.md) are implemented. Since 21 December 2026 (work branch) the class runs on the teacher's own device: see [The class runs on the teacher's device](docs/local-first.md).

A teacher builds reusable tests, gives the class one link and starts everyone together. Students answer in a browser and keep working through connectivity problems. The teacher can review the sequence of decisions and edits behind an answer, compare timings and ask follow-up questions. Human review determines grades.

## Read first

- [Roadmap](ROADMAP.md) lists deliverables and exit criteria.
- [Product](docs/product.md) covers screens, pools, timing and grades.
- [Interface design](docs/design.md) records agreed navigation, main path, replay screen and visual style.
- [Encryption](docs/encryption.md) describes the agreed plan to keep data encrypted with the teacher's key.
- [AI agents](docs/agents.md) records the agreed protection against AI agents, including the optional font masking switch.
- [Identity and privacy](docs/identity.md) covers shared links, recovery, browser history and notices.
- [Architecture](docs/architecture.md) describes data ownership, API boundaries, synchronization and budget.
- [Replay](docs/replay.md) defines events, metrics and teacher controls.
- [Import and export](docs/exchange.md) includes two ready-to-copy Ukrainian prompts.
- [Acceptance tests](docs/acceptance.md) contains reproducible checks.
- [Agent instructions](AGENTS.md) explain where to begin.

## Pilot

One teacher, multiple classes, Ukrainian UI, English documentation. Target modern Android, iOS, iPadOS, Windows, Linux and macOS browsers. No mandatory install, student accounts, PINs, native application, embedded AI service or paid infrastructure dependency. One Cloudflare Worker serves static HTML, CSS and JavaScript, the meeting points where learners' pages find the teacher's page, and the agent game's counters in D1. The teacher's records, tests and class rooms live in the teacher's browser (SQLite WebAssembly, IndexedDB) and in the teacher's encrypted `.fiasko` file. IndexedDB stores student work during an attempt. Verify actual quotas with a synthetic class before relying on the free tier.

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

Tests default to /usr/bin/chromium. Set CHROMIUM to another executable path if needed. Node tests run the teacher's class server on SQLite WebAssembly with a fresh Miniflare for the site and meeting points (localkit.js). Development uses Miniflare on a free loopback port; the ignored .local directory keeps the meeting points and counters. Restart after editing source files. Open the printed address followed by /teacher and register with any name and password; the data stays in that browser and in the file you save. Use only synthetic data.

### Smoke check

1. Open /teacher in a private window. Expect «Вітаю!» with «Зареєструватися» and «Відкрити мій файл».
2. Register, create a class and a test, launch it. Expect «Зберегти і почати» once; save the file.
3. Open the copied link in another browser or on a phone. Join, answer, hand in. The class screen shows the learner; closing the teacher's tab stops the class until it is open again.
4. In another browser open /teacher, choose «Відкрити мій файл», pick the saved file and sign in with the same password. Expect the same tests and results.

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

### Production deployment

**Branch rule.** `main` is the live site: every push to `main` deploys automatically. Never push unfinished or untested work to `main`. Work in a separate branch and merge into `main` only when the change is finished, builds, passes `npm test` and is approved for release. See [AGENTS.md](AGENTS.md#branches-read-before-any-push).

Pushes to main run [Fiasko production](.github/workflows/deploy.yml). Use Actions → Fiasko production → Run workflow on main to retry. Protect main and review workflow changes. Only trusted maintainers should have write access. Review the [pilot requirements](ROADMAP.md) and [retention policy](docs/identity.md) before using real data.

Register a workers.dev subdomain in Cloudflare. Reserve the Worker name `fiasko` and D1 name `fiasko-production`. The workflow provisions these resources. In GitHub Settings → Secrets and variables → Actions add three repository secrets.

| Secret | Value |
| --- | --- |
| CLOUDFLARE_ACCOUNT_ID | Cloudflare account ID, 32 hex digits |
| CLOUDFLARE_API_TOKEN | API token restricted to this account with Workers Scripts Edit and D1 Edit |
| TEACHER_SHA256 | Lowercase SHA-256 hex of the teacher key, with no trailing newline in the input |

Generate the key on a trusted private computer. Save the first line in a password manager for teacher sign-in and put only the second line in TEACHER_SHA256. Never run this generator in Actions or paste its output in a ticket.

```sh
node -e "const c=require('node:crypto'), k=c.randomBytes(32).toString('hex'); console.log(k); console.log(c.createHash('sha256').update(k).digest('hex'))"
```

The job runs npm ci, npm run build and npm test before exposing credentials to `node scripts/deploy.js`. The script calls the Cloudflare API directly. It applies migrations 0001–0007 in order and tracks them in fiasko_migrations. Append new numbered migrations and keep published SQL unchanged. A pre-existing unmanaged database with application tables or Worker without the workflow tag stops the release. The Worker binds DB and TEACHER_SHA256, schedules cleanup at 02:00 UTC and serves HTTPS on workers.dev. The run summary links to the site after checking the teacher page and HTTP 401 for anonymous class access. A failed check after upload does not roll back a release. Inspect the run and D1 migration history before retrying interrupted changes.
