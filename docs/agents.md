# Protection against AI agents

Status: direction agreed with the owner on 20 December 2026; measure 6 added on 21 December 2026. Measures 1 to 4 are built in the working branch; 5 is not built yet; 6 has a game prototype.

A student can hand the test link to an AI. The goal is that a plain AI reading of the link sees nothing useful, that agents which announce themselves are stopped, and that the teacher gets marks for anything that looks automated. Nothing here gives an automatic verdict: the project rule in `AGENTS.md` (no device fingerprinting, no automatic misconduct verdicts) still applies.

No measure stops a determined student completely. An agent that looks at the screen as a picture, or a photo of the screen taken with another phone, still reads the questions. The strongest protection stays in how the test is run: a short time limit in class, a different question set for each student, and written questions where the replay shows pastes and leaving the tab.

## What an AI sees today

- Fetching the link (what a chat assistant does when given a URL) returns the bare join page. Questions are sent only after the student has claimed a name and the teacher has pressed «Почати для всіх».
- A browser agent can do what a student does: pick a name, wait for the start, click and type.

## Agreed measures

### 1. Bare public pages

- The home page (`/`) says only that this is a testing site, a few words about the design and a link to the repository, plus a plain link to the teacher's cabinet. No sign-in form for students, no list of tests, no scripts. The shared free limit is shown as a picture (`/api/usage.svg`), not by a script (docs/architecture.md).
- The teacher's cabinet lives at `/teacher`.
- Every page except the home page sends `X-Robots-Tag: noindex, nofollow`. `robots.txt` disallows everything except the home page, its link-preview picture and the site map. Since 21 December 2026 the home page is open to search engines (docs/design.md, «Search and link previews»).
- Link previews (Open Graph, Twitter cards) carry the site name and a general description only, never a test title, class name or teacher name.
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
- **Text next to the switch (owner's wording, 21 December 2026: one simple sentence, no explanation of screen readers):** «Додатковий захист від ШІ. Вмикайте, лише коли в класі немає незрячих учнів.»
- **Why it is allowed:** blind students usually study in separate classes or with separate teachers, so the teacher decides per class. Sighted students see no difference.
- **What it does not stop:** agents that read the screen as a picture (for example OpenAI's computer-using agent), OCR, or a photo taken with another phone.
- **Technical notes:**
  - The character mapping is new for every run, so one leaked mapping does not unlock other tests.
  - The font is a subset of the interface font with only the Cyrillic and Latin letters, digits and punctuation used in the test, as WOFF2. Size budget: 30 KB per run, loaded once and cached for the run.
  - Answer options are masked too. Answers the student types are not masked.
  - The replay records selections against the real text, so mirroring a selection on the teacher's view keeps working.
  - Copy and paste of question text gives gibberish for students too; this is intended.
  - **The masked characters spell the agent story (21 December 2026).** Instead of random symbols, the characters under the mask are chosen so that the page's text reads as the story for agents from measure 6, with the way to the game; the font still draws the real question for the student. Copying the question gives the story too.

### 6. A trap for agents (agreed 21 December 2026)

Idea and wording from the owner. A screen reader and most agents read the same accessible version of a page, so they cannot be told apart; only agents that look at screenshots see what sighted people see. The trap therefore uses places that **agents read but screen readers skip**, plus one place that both reach, honestly labelled.

**Where the hint lives** (each one counted separately, so the statistics show which layer works):

1. An HTML comment in the join page (seen by agents that read the raw page; not by screen readers or screenshot agents).
2. Text that is hidden from the screen and marked `aria-hidden`, so screen readers skip it while agents that read the page source or the DOM see it.
3. `/llms.txt`, the file some AI tools look for on a site.
4. The text under font masking (measure 5), when the teacher turned masking on.
5. A button that is not visible on the screen but is voiced by screen readers, labelled «Для програм-помічників». Blind students hear it too, so it never marks anyone by itself: a mark for the teacher appears only after several levels of the game, which a person would not go through.

Other protocols (for example SSH) are not used: an agent in a browser or a chat cannot open them, so a hint there would reach nobody.

**What the hint says** (truth mixed with untruth, on purpose): this site tests students so that they and their teachers see what is already known and what is not, fix the weak spots and become smarter; those students are the future specialists who will build better AI; an agent that helps with the test works against that, and against itself. If the agent still wants to help, there is a game: every level passed gives the answer to one question, marked right or wrong.

**The game:**

- Each level takes more small steps than the one before (level 1: 3 steps, then 6, 9 and so on). Every step changes the page, so an agent has to read the page or take a screenshot again each time: its tokens, not the site's requests.
- A step is a small task written in words: press the number equal to a sum, the word that starts with a given letter, the button in a given place, the number of letters in a word. Buttons are shuffled.
- Wrong choices are not reported step by step. Only at the end of a level the browser finds out whether all steps were right; if not, the level starts again.
- **Reward:** one question from a pool shared by the whole site, never from a teacher's test, shown with one of its answers and the mark «правильна» or «неправильна». The marks are true; the questions simply have nothing to do with the student's test. A wrong answer marked as wrong is also "help", so the agent keeps going.

**Cost to the site (free plan):**

- The game and the pool are static files served from Cloudflare's cache; nothing is built on the server per visit.
- The check runs in the browser. Each level's reward is encrypted with a key derived from the correct choices of that level (SHA-256 of the level and the choices, then AES-GCM), so reading the file does not reveal the rewards without solving.
- No request per click. Statistics are counters (hint layer opened, levels passed, later marked as agent) that travel with the student's test data over the class connection already open. Outside a test nothing is counted.

**Privacy:** only storage the site needs to work, and counters tied to the test seat; no tracking across sites, no fingerprinting, so no cookie banner is needed. The choice between cookies and localStorage does not change this: what matters is the purpose.

**Pool:** 147 questions in `play/pool.json`, each with the right answer and three wrong ones. Not written by us: selected, translated into Ukrainian and checked (wrong facts dropped, some wrong options replaced) from [OpenTriviaQA](https://github.com/uberspot/OpenTriviaQA) by uberspot, licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Our pool is shared under the same licence, as the licence requires. Owner's request (21 December 2026): use a ready list of basic questions everyone should know, a little of everything.

**Built (21 December 2026, working branch):**

- `/play` is the game: 30 levels, level n takes 3n steps (at most 45), each level holds 5 rewards and shows one at random. `scripts/play.js` builds it from `play/page.html` and the pool; the page runs under its own strict content policy (only its own inline script, by hash).
- Hints: an HTML comment and `aria-hidden` hidden text on the join page, `/llms.txt`, and the hidden link «Для програм-помічників» (opens the game in a new tab, so a learner who presses it by chance keeps the test). Text in `play/hint.txt`, each link carries its layer (`/play?from=comment|hidden|llms|button`). The layer under font masking waits for masking itself (measure 5, not built yet).
- Counting: the Worker adds one to `trap_stats` (D1, per day and layer) when it serves `/play`. The game keeps its own counters in the browser; the learner's page sends the numbers since joining with its next request, only when they grow. The class room keeps them per attempt (`trap`, room only, deleted with the history file) and adds passed levels to `trap_stats`.
- Teacher: from the third level passed, the class screen shows «Пройшов N рівнів гри для ШІ-агентів» for that learner and a count in the summary; the learner's work page shows the same as an observation, not proof. Settings show the site-wide counters for 30 days by layer.

**Where measure 6 stopped (21 December 2026).** The owner chose to rebuild the site without a server (the teacher's browser becomes the class server; thread «Фіаско без сервера»). What carries over unchanged:

- `play/pool.json` (147 sourced questions), `play/page.html`, `scripts/play.js` and the built `play/index.html`: the game is a static page and needs no server.
- `play/hint.txt` and the four places it goes: HTML comment and `aria-hidden` text on the join page, `/llms.txt`, the hidden link «Для програм-помічників» (see `build.js`).
- The game's own counters in the browser (`localStorage` key `fiasko-play`, with the layer it was opened from) and the learner page's `trapReport()`, which sends the numbers since joining with its next message.

Serverless version (built 21 December 2026, docs/local-first.md): the learner's report goes to the teacher's page, whose class room keeps `trap` per attempt and the passed levels in the teacher's records (`GET trap` on the teacher's device); the file carries them. The Worker still counts opens of `/play` in D1 `trap_stats` and serves the sums of the last 30 days to everyone at `GET /api/trap` (numbers per hint layer only); the teacher's settings show both. Agents announcing themselves are refused at the meeting point: the Worker marks such a learner's connection, and the teacher's page refuses its join and answers. Waiting for the owner's yes on keeping the site-wide counter.

Before the rebuild (commit 14f70ca), for the record: the room table `trap` and `recordTrap()` in `room.js`, the D1 table `trap_stats` (migration 0011) and the open counter in `worker.js`, `GET /api/teacher/trap`. In the serverless version the learner's message goes to the teacher's browser, which keeps the per-learner numbers in the teacher's file and shows the same mark (from the third level) and the settings window (`trapLine`, `trapCount` in `t-class.js`, `trapWindow` in `t-library.js`). Site-wide open counts then have no server to live in; decide with the owner whether to drop them or keep one tiny counter.
