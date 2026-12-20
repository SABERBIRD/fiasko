# Protection against AI agents

Status: direction agreed with the owner on 20 December 2026. Measures 1 to 4 are built in the working branch; 5 is not built yet.

A student can hand the test link to an AI. The goal is that a plain AI reading of the link sees nothing useful, that agents which announce themselves are stopped, and that the teacher gets marks for anything that looks automated. Nothing here gives an automatic verdict: the project rule in `AGENTS.md` (no device fingerprinting, no automatic misconduct verdicts) still applies.

No measure stops a determined student completely. An agent that looks at the screen as a picture, or a photo of the screen taken with another phone, still reads the questions. The strongest protection stays in how the test is run: a short time limit in class, a different question set for each student, and written questions where the replay shows pastes and leaving the tab.

## What an AI sees today

- Fetching the link (what a chat assistant does when given a URL) returns the bare join page. Questions are sent only after the student has claimed a name and the teacher has pressed «Почати для всіх».
- A browser agent can do what a student does: pick a name, wait for the start, click and type.

## Agreed measures

### 1. Bare public pages

- The home page (`/`) says only that this is a testing site, a few words about the design and a link to the repository, plus a plain link to the teacher's cabinet. No sign-in form for students, no list of tests, no scripts.
- The teacher's cabinet lives at `/teacher`.
- Every page sends `X-Robots-Tag: noindex, nofollow`. `robots.txt` disallows everything except the home page.
- Link previews (Open Graph, Twitter cards) carry the site name only, never a test title, class name or teacher name.
- The join page stays an empty shell until a seat is claimed and the run has started. Questions are never in the HTML.

### 2. Locked student seat

Already built (see [identity.md](identity.md)): once a student claims a name, the same name can be taken from another browser only with the teacher's permission. A cloud agent cannot silently take over a seat in the middle of a test.

### 3. Refuse agents that sign their requests

Some agents (ChatGPT agent, Goose, Browserbase, Anchor and others) sign their requests with HTTP Message Signatures following Cloudflare's Web Bot Auth. Such requests carry `Signature-Agent`, `Signature-Input` and `Signature` headers.

- The Worker refuses the join and answer endpoints when a request carries a `Signature-Agent` header or a known agent user-agent token. Verifying the signature is not needed for this: nobody adds these headers by mistake, and a false header only blocks its sender.
- The student page then shows «Цей тест не можна проходити через ШІ-агента».
- The teacher sees «Намагався зайти ШІ-агент» on the class screen with the time and the chosen name, if any. Marks are kept per run (at most 50) in `agent_marks` and removed with the run. A request with an unknown link records nothing.
- Recognised: the `Signature-Agent` header, and the user-agent tokens `ChatGPT-User`, `Claude-User` and `Perplexity-User` that assistants send when they open a page for a user.
- The token list lives in one place in the code and is updated by hand. Cloudflare's own signed-agent controls are Enterprise-only for now; revisit if they reach the free plan.
- Agents built into the student's own browser do not sign requests. Measure 4 covers them.

### 4. Suspicious signs in the replay

Recorded only as marks in the replay's event log and on the student's work page, never as a verdict or an automatic grade change:

- a click with no pointer movement before it,
- typing with near-identical intervals between keys,
- an answer given faster than the question could be read (first answer on three questions of 80+ characters faster than 50 characters per second),
- the browser reporting that it is controlled by automation (`navigator.webdriver`).

The wording always says what was seen, for example «клік без руху миші», and the page repeats that this is an observation, not proof. Thresholds are set from real replays before they are shown to teachers.

### 5. Font masking (separate switch, off by default)

The question text is sent with its letters replaced by other characters, and a special font draws the replaced characters as the right letters. A person sees normal text. Copying the text, or reading the page's text as an agent does, gives gibberish. The same idea is used by Sans AI (RMIT, December 2026) and the open source ShieldFont.

- **Where:** a checkbox in the launch screen's «Додатково» fold for one run, and a default for new runs in settings. Off by default in both places.
- **Warning shown next to the switch (Ukrainian UI text):** «Учні з програмою читання з екрана не зможуть прочитати питання: програма теж побачить набір незрозумілих символів. Зате це заважає ШІ-агентам, які читають текст сторінки. Скріншот або фото екрана це не зупиняє. Вмикайте, лише якщо в класі немає незрячих учнів.»
- **Why it is allowed:** blind students usually study in separate classes or with separate teachers, so the teacher decides per class. Sighted students see no difference.
- **What it does not stop:** agents that read the screen as a picture (for example OpenAI's computer-using agent), OCR, or a photo taken with another phone.
- **Technical notes:**
  - The character mapping is new for every run, so one leaked mapping does not unlock other tests.
  - The font is a subset of the interface font with only the Cyrillic and Latin letters, digits and punctuation used in the test, as WOFF2. Size budget: 30 KB per run, loaded once and cached for the run.
  - Answer options are masked too. Answers the student types are not masked.
  - The replay records selections against the real text, so mirroring a selection on the teacher's view keeps working.
  - Copy and paste of question text gives gibberish for students too; this is intended.

## Not planned

- Device fingerprinting or tracking across sites.
- Blocking based on timing or mouse behaviour alone.
- CAPTCHAs for students: they slow down every student, and agents solve many of them.
