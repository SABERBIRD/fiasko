# Фіаско · Fiasko

Fiasko is a browser-based classroom testing tool for teachers who want to see how students arrive at their answers.

**Project status** — Product specification and implementation plan. Development starts with [milestone 0.1](ROADMAP.md).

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

One teacher, multiple classes, Ukrainian UI, English documentation. Target modern Android, iOS, iPadOS, Windows, Linux and macOS browsers. No mandatory install, student accounts, PINs, native application, embedded AI service or paid infrastructure dependency. Proposed stack is one Cloudflare Worker serving static HTML, CSS and JavaScript with D1 and browser IndexedDB. Verify actual quotas with a synthetic class before relying on the free tier.

## Example lesson

Import 50 questions, select 30, draw 12 single-choice, six multiple-choice and two written items from the selection. Schedule separate runs for 9-А and 9-Б. Share one run link per class. Start from the lobby. Grant one student two extra minutes. Review submitted answers and replay changes. Editing the original test tomorrow leaves both runs intact.
