# Encryption with the teacher's key

Status: agreed direction (December 2026), not implemented. The product owner chose to keep data on the server but encrypted so that only the teacher can read it, in the style of Proton and Bitwarden. Each teacher has their own keys; one teacher's data is never readable with another teacher's key.

## Update 21 December 2026: own password instead of the teacher key

The owner replaced the 22-character teacher key with an ordinary registration: a name and a password of the teacher's choice (docs/local-first.md). The password takes the key's place below: PBKDF2 → HKDF → the key that unwraps the account key, salt and wrapped keys in the browser and in the readable header of the `.fiasko` file. There is no sign-in on a server any more: no `TEACHER_SHA256`, no session, no `/api/teacher`. The records, class rooms and files that the sections below place "on the server" now live in the teacher's browser and file, still sealed as described. The rest of this page is kept as the record of the original decision.

## Owner's decision: the teacher key is the only secret (20 December 2026)

This overrides the account, password and recovery-phrase parts below where they differ.

- There are no accounts, emails, passwords or recovery phrases. The existing teacher key (a random 22-character value the owner gives to the teacher) stays the only way in, and it is also what the teacher's data is encrypted with.
- There is no open registration: the service runs on free plans, and several teachers could use up the limits. More teachers may be added later by the owner.
- The key never leaves the teacher's browser. To sign in, the browser sends SHA-256 of the key, which the Worker compares with the `TEACHER_SHA256` secret as today. For encryption, the browser stretches the key with PBKDF2-HMAC-SHA256 (600,000 iterations, salt stored on the server) and derives the account key wrapping key with HKDF. The server never sees the key itself, so it cannot decrypt anything. SHA-256 of a random 22-character key cannot be turned back into the key.
- If the key is lost, nobody, including the owner and the service, can read the encrypted data again. The owner keeps a copy of the key.
- An earlier attempt with accounts (email, password, recovery phrase) was built and reverted the same day.

### Built (stage 1, December 2026)

- `vault.js` (browser and Node tests): PBKDF2-HMAC-SHA256 600,000 rounds → HKDF → AES-256-GCM wrapping key; a random account key; an ECDH P-256 key pair whose private key is sealed with the account key; `seal`/`open` for JSON with associated data naming the record's place; `sealTo`/`openFrom` (ephemeral ECDH + HKDF + AES-GCM) for student devices; byte sealing for pictures; a 16-byte public key fingerprint.
- Sign-in sends `{proof}` = SHA-256 of the trimmed key; the Worker compares it with `TEACHER_SHA256` and never receives the key.
- `GET/PUT /api/teacher/vault` stores the wrapped keys once per owner (migration `0008_vault.sql`); a second `PUT` is refused.
- ~~The teacher app keeps the unwrapped keys in memory only. A reload asks for the key again.~~ Replaced on 21 December 2026, see "Staying signed in".

## Owner's decisions of 21 December 2026

The owner found two consequences of stage 1 annoying (re-typing the key after every reload; learners seeing their counts only while the teacher's class screen is open) and chose both fixes below.

### Staying signed in

- After the key unwraps the vault, the account key and the private key are imported as **non-extractable** WebCrypto keys. They are kept in the browser's IndexedDB (`fiasko-teacher`), so a reload opens the cabinet straight away. A page can use these keys but no script can read them out.
- The session cookie then lasts 30 days instead of 8 hours. When it ends, the key is asked once more.
- The sign-in form has «Не запам’ятовувати на цьому пристрої» for shared computers: then nothing is kept and the session lasts 8 hours, as before. «Вийти» deletes the remembered keys and the session.
- What this accepts: anyone who can use this browser profile can open the cabinet while the session lasts, like any "remember me" sign-in.

### Counts for the learner

- When the teacher presses «Почати для всіх», the teacher's page gives the class room the answer key of this run: for each question only its type, the right option ids, the weight and the point zone. Option ids are random and mean nothing without the sealed questions.
- When a learner hands in (or the time runs out), the learner's page sends its choices along with the sealed answers: option ids and points; for written questions only "answered", never the text. The room scores them and returns the counts (right, wrong, to be checked by the teacher), so the learner sees them even when no teacher page is open. The phone keeps the counts so a reload shows them again.
- The answer key and the counts stay in the class room only: never in D1 and never in the R2 files. The key is deleted when the teacher ends the test or when the time is over; the room's storage, counts included, is emptied when the run is archived.
- The key is kept in the room's own storage rather than only in its memory, because Cloudflare clears a room's memory whenever the class is quiet for a few seconds; in memory alone it would be lost in the middle of the test.
- What this accepts: while a test runs, the server knows the right answers and, at hand-in, which opaque options each learner picked, so it knows each learner's count. Questions, names, written text, the stored answers and grades stay sealed as before. The teacher still grades from the sealed answers; the room's counts are only what the learner sees (a learner who forges the choices fools only their own screen).
- If the room has no key (a run started before this change), the teacher's page still sends sealed counts as before (flow 7).

## How others do it

- **Proton.** The private key is generated in the browser and encrypted with the user's password before upload. The password is hashed with bcrypt and a per-user salt; the result encrypts the key with AES-256. A recovery phrase, generated at sign-up and never stored on the server, encrypts a backup copy of the account key; an optional recovery file does the same. Resetting the password without either makes old data unreadable. [Private key storage](https://proton.me/support/how-is-the-private-key-stored), [data recovery](https://proton.me/blog/data-recovery-end-to-end-encryption).
- **Bitwarden.** The master password is stretched into a master key (PBKDF2-SHA256, 600,000 iterations by default, or Argon2id). The master key unwraps a symmetric account key, which unwraps the private key and the data. The server stores only an authentication hash and wrapped keys. A new device signs in with the password and unwraps the keys locally, or is approved by an already signed-in device. [Security whitepaper](https://bitwarden.com/help/bitwarden-security-white-paper/).
- **Signal.** Keys live on devices. A PIN, stretched with Argon2, protects a recovery secret held in Intel SGX enclaves that limit guessing. Fiasko has no such hardware, so this model does not fit. [Secure Value Recovery](https://signal.org/blog/secure-value-recovery/).
- **OWASP** minimums for password stretching: PBKDF2-HMAC-SHA256 with 600,000 iterations, or Argon2id with 19 MiB memory and 2 iterations. [Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

Fiasko follows the Proton and Bitwarden model.

## Keys

| Key | Who creates it | Where it lives | Protects |
|---|---|---|---|
| Teacher password | Teacher | Teacher's head or password manager | Unwraps the account key |
| Account key (AES-256-GCM) | Teacher's browser at sign-up | Server, wrapped by the password key and by the recovery key | Question bank, classes, rosters, results, grades, notes, settings |
| Teacher key pair (ECDH P-256) | Teacher's browser at sign-up | Public key on the server in plain; private key on the server wrapped by the account key | Learner answers and replay journals sent from student devices |
| Recovery phrase | Teacher's browser at sign-up | Shown once; teacher stores it. Server keeps only a verifier | Backup copy of the account key |
| Run key (AES-256-GCM) | Teacher's browser when a run opens | In the run link after `#`, which browsers never send to the server; a copy is wrapped by the account key | The student-visible test (questions and options without answer keys) and the roster labels shown at admission |
| Attempt key (AES-256-GCM) | Student's browser on joining | Student's browser; a copy goes to the teacher encrypted to the teacher's public key | Messages from the teacher back to this student, such as result counts |

Password stretching uses PBKDF2-HMAC-SHA256 with at least 600,000 iterations and a random per-account salt, because WebCrypto supports it natively. Argon2id through a small WebAssembly library is an option for the teacher side only; students never stretch passwords. Sign-in sends the server a separate authentication value derived from the stretched key with HKDF, never the key itself, as Bitwarden does.

## Algorithms and weak devices

Use only the browser's built-in WebCrypto: ECDH P-256, HKDF-SHA256, AES-256-GCM and PBKDF2. Do not use X25519 yet: WebCrypto supports it only from Chrome 133, Safari and iOS 17, Firefox 130 and Samsung Internet 29 ([caniuse](https://caniuse.com/mdn-api_subtlecrypto_derivekey_x25519)), which would exclude older school phones. Students only encrypt (one ephemeral ECDH plus AES-GCM per batch), which is cheap on weak phones. The heavier work (password stretching, decrypting a class, scoring) runs on the teacher's device.

## What the server can and cannot see

The server cannot read: question text, answer keys, roster names, learner answers, written text, replay journals, grades, teacher notes or browser observations.

The server still sees, because it must route and time things: account email, that a run exists and when it starts and ends, deadlines and extensions, how many seats and attempts there are, opaque seat and attempt IDs, when batches arrive, their sizes and sequence numbers, how many items each learner has answered, connection freshness, and IP addresses at the network level. Sizes and timing can hint at activity; this is accepted and documented.

## Flows

1. **Sign-up.** The browser creates the account key, the key pair and the recovery phrase. It uploads the public key, the wrapped account key (twice: by password and by recovery phrase), the wrapped private key and the authentication value. The teacher must confirm they saved the recovery phrase before continuing.
2. **Sign-in on any device.** The teacher enters email and password. The browser derives keys locally, authenticates, downloads the wrapped keys and unwraps them. Nothing readable is cached on a shared computer after sign-out. A later option: approve a new device from a signed-in one with a QR code.
3. **Forgotten password.** The recovery phrase unwraps the backup copy of the account key and the teacher sets a new password. Without the password and the phrase, the data cannot be recovered by anyone, including the service. The interface must say this plainly at sign-up and in «Налаштування».
4. **Preparing a test.** Selection, pools and variants run in the teacher's browser (the selection code already runs in both places). The server stores the encrypted bank and snapshots.
5. **Opening a run.** The teacher's browser creates the run key, encrypts the student-visible test and the roster labels with it, and puts the run key and a fingerprint of the teacher's public key into the link after `#`. The fingerprint lets the student's browser detect a substituted public key.
6. **Student answers.** The student's browser decrypts the test with the run key, checks the teacher's key fingerprint, and encrypts every answer batch and replay chunk to the teacher's public key. The server stores and orders ciphertext, deduplicates by batch ID, enforces deadlines and keeps receipts as today.
7. **Live class and scoring.** The teacher's open browser decrypts incoming batches, scores choice answers against the keys it holds, and shows progress. If the teacher allowed «показати учню, скільки правильних», the teacher's browser encrypts each learner's counts with that learner's attempt key and the server passes them on. Counts therefore appear while the teacher's live view is open; otherwise when the teacher next opens results.
8. **Retention.** The server deletes expired replay journals by date without reading them, as today.

## Consequences for the current code (to plan, not done)

- Scoring, metrics, grade suggestions and CSV export move from the Worker to the teacher's browser.
- The Worker keeps authentication, ordering, idempotency, deadlines, timeouts, receipts and cleanup.
- Existing plaintext data needs a one-time migration: the teacher's browser downloads, encrypts and replaces it.
- Every encrypted record carries a format version and key ID, so keys can be rotated later.

## Decisions still open

- Whether to support changing the teacher key (re-wrapping the account key with a new one).
- PBKDF2 only, or Argon2id through WebAssembly on the teacher side.
