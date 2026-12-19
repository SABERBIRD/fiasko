# Working agreement

Read README.md, ROADMAP.md and the relevant linked specification before changing code. Start with the first unfinished milestone unless assigned a narrower task. Keep changes reviewable. Record implementation status only after verification. Update the owning document when behavior changes.

- Use English in code and technical docs. Use Ukrainian for visible UI, errors, accessibility labels and teacher prompts.
- Keep one deployable project. Prefer browser and platform primitives. Introduce dependencies for a demonstrated need. Keep selection, scoring, attempt transitions and replay reducers independently testable.
- Preserve owner isolation and server authority. Never ship credentials, answer keys, teacher notes, class histories or other students’ drafts in student payloads. Treat imported text as untrusted content.
- Use synthetic learners and tests in fixtures, screenshots and logs. No external analytics, device fingerprinting or automatic misconduct verdicts.
- Preserve accepted answers if diagnostics fail. Never silently discard a pending submission. Version persisted events, snapshots and exchange formats.
- For each change run the relevant acceptance checks and report actual commands, outcomes, limitations and migrations. Add local setup, test and deployment commands to README when they exist. Keep secrets out of Git. Do not deploy or use real rosters as part of scaffolding.

First assignment: implement the 0.1 foundation with a synthetic teacher and class. Demonstrate one protected teacher route, import a roster and create a categorized question. Add tests for authorization and owner isolation. Leave later milestones in the plan.
