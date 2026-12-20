# Working agreement

## Branches: read before any push

- `main` is the live site. Every push to `main` deploys to production automatically through GitHub Actions, including database migrations.
- Never push or merge unfinished, untested or experimental work into `main`. Not even a "small fix".
- Do all work in a separate branch. Merge into `main` only when the change is finished, `npm run build` and `npm test` pass, the relevant acceptance checks were run, and the owner agreed to release it.
- Every push to any other branch runs the same build and tests on GitHub ("Fiasko check"). It never deploys. Check that it is green before asking to merge.
- Documentation-only changes follow the same rule, because a push to `main` still triggers a deployment.
- If `main` breaks the site, fix it in a branch and merge the fix; do not experiment on `main`.

Read README.md, ROADMAP.md and the relevant linked specification before changing code. Start with the first unfinished milestone unless assigned a narrower task. Keep changes reviewable. Record implementation status only after verification. Update the owning document when behavior changes.

- Use English in code and technical docs. Use Ukrainian for visible UI, errors, accessibility labels and teacher prompts.
- Keep one deployable project. Prefer browser and platform primitives. Introduce dependencies for a demonstrated need. Keep selection, scoring, attempt transitions and replay reducers independently testable.
- Preserve owner isolation and server authority. Never ship credentials, answer keys, teacher notes, class histories or other students’ drafts in student payloads. Treat imported text as untrusted content.
- Use synthetic learners and tests in fixtures, screenshots and logs. No external analytics, device fingerprinting or automatic misconduct verdicts.
- Preserve accepted answers if diagnostics fail. Never silently discard a pending submission. Version persisted events, snapshots and exchange formats.
- For each change run the relevant acceptance checks and report actual commands, outcomes, limitations and migrations. Add local setup, test and deployment commands to README when they exist. Keep secrets out of Git. Do not deploy or use real rosters as part of scaffolding.

First assignment: implement the 0.1 foundation with a synthetic teacher and class. Demonstrate one protected teacher route, import a roster and create a categorized question. Add tests for authorization and owner isolation. Leave later milestones in the plan.
