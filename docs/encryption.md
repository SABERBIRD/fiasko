# Encryption with the teacher's key

Status: agreed direction (December 2026). Stage 1 (accounts and keys) is built in the working branch; data is not encrypted yet. The product owner chose to keep data on the server but encrypted so that only the teacher can read it, in the style of Proton and Bitwarden. Each teacher has their own keys; one teacher's data is never readable with another teacher's key.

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
| Account key (AES-256-GCM) | Teacher's browser when the account is created | Server, wrapped by the password key and by the recovery key | Question bank, classes, rosters, results, grades, notes, settings |
| Teacher key pair (ECDH P-256) | Teacher's browser when the account is created | Public key on the server in plain; private key on the server wrapped by the account key | Learner answers and replay journals sent from student devices |
| Recovery phrase | Teacher's browser when the account is created | Shown once; teacher stores it. Server keeps only a verifier | Backup copy of the account key |
| Run key (AES-256-GCM) | Teacher's browser when a run opens | In the run link after `#`, which browsers never send to the server; a copy is wrapped by the account key | The student-visible test (questions and options without answer keys) and the roster labels shown at admission |
| Attempt key (AES-256-GCM) | Student's browser on joining | Student's browser; a copy goes to the teacher encrypted to the teacher's public key | Messages from the teacher back to this student, such as result counts |

Password stretching uses PBKDF2-HMAC-SHA256 with at least 600,000 iterations and a random per-account salt, because WebCrypto supports it natively. Argon2id through a small WebAssembly library is an option for the teacher side only; students never stretch passwords. Sign-in sends the server a separate authentication value derived from the stretched key with HKDF, never the key itself, as Bitwarden does.

## Algorithms and weak devices

Use only the browser's built-in WebCrypto: ECDH P-256, HKDF-SHA256, AES-256-GCM and PBKDF2. Do not use X25519 yet: WebCrypto supports it only from Chrome 133, Safari and iOS 17, Firefox 130 and Samsung Internet 29 ([caniuse](https://caniuse.com/mdn-api_subtlecrypto_derivekey_x25519)), which would exclude older school phones. Students only encrypt (one ephemeral ECDH plus AES-GCM per batch), which is cheap on weak phones. The heavier work (password stretching, decrypting a class, scoring) runs on the teacher's device.

## What the server can and cannot see

The server cannot read: question text, answer keys, roster names, learner answers, written text, replay journals, grades, teacher notes or browser observations.

The server still sees, because it must route and time things: account email, that a run exists and when it starts and ends, deadlines and extensions, how many seats and attempts there are, opaque seat and attempt IDs, when batches arrive, their sizes and sequence numbers, how many items each learner has answered, connection freshness, and IP addresses at the network level. Sizes and timing can hint at activity; this is accepted and documented.

## Flows

1. **Account creation.** The browser creates the account key, the key pair and the recovery phrase. It uploads the public key, the wrapped account key (twice: by password and by recovery phrase), the wrapped private key and the authentication value. The teacher must confirm they saved the recovery phrase before continuing.
2. **Sign-in on any device.** The teacher enters email and password. The browser derives keys locally, authenticates, downloads the wrapped keys and unwraps them. Nothing readable is cached on a shared computer after sign-out. A later option: approve a new device from a signed-in one with a QR code.
3. **Forgotten password.** The recovery phrase unwraps the backup copy of the account key and the teacher sets a new password. Without the password and the phrase, the data cannot be recovered by anyone, including the service. The interface must say this plainly when the account is created and in «Налаштування».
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

## Stages

1. **Accounts and keys (built in the working branch).** Sign-in, recovery and password change as described above, with nothing encrypted yet.
   - There is no sign-up page. The teacher signs in with the old teacher key once, and in «Налаштування» turns that session into an account with email and password. The account keeps all data made with the key (owner `pilot`), and the old key stops working.
   - The tables already allow more than one teacher (each account is its own owner), so the owner can add teachers by invitation later. No invitation flow exists yet.
   - The server stores SHA-256 of the derived authentication value and of the recovery value, the PBKDF2 parameters (600,000 iterations, random 16-byte salt) and the wrapped keys. An unknown address gets a stable made-up salt, so the sign-in form does not reveal which addresses have accounts.
   - Derivation: PBKDF2 gives 32 bytes; HKDF-SHA256 turns them into the authentication value (`fiasko auth v1`) and the wrapping key (`fiasko wrap v1`). The recovery phrase is 20 random bytes written as 32 Crockford base32 characters in groups of four; it goes through HKDF only, because it is already random.
   - Unwrapped keys stay in the tab's memory as non-extractable WebCrypto keys and are dropped on sign-out or reload. Stage 2 adds an unlock step after a reload.
   - Routes: `POST /api/teacher/kdf`, `POST /api/teacher/session` with an email (sign-in), `POST /api/teacher/recover`, and for a signed-in session `POST /api/teacher/account` (create the account), `GET` and `PUT /api/teacher/account`. Sign-in and recovery share the limit of ten attempts per minute per address.
2. **Encrypted bank, classes and tests.** The teacher's browser encrypts records with the account key. Import preview, validation and selection move to the browser.
3. **Encrypted runs.** Run key in the link, answers encrypted to the teacher's public key, scoring, dashboard, results and replay in the teacher's browser. Font masking (docs/agents.md, measure 5) is done here, in the teacher's browser, before the test is encrypted.

## Decisions taken for now

- **One teacher, no open registration** (owner's decision, 20 December 2026). The service runs on free plans, and several teachers signing up at once could use up the free limits and stop the site. More teachers may be added later by the owner's invitation. Rough capacity (estimate without real data, 6 lessons of 30 learners a day, replay kept 30 days): the free plan fits about one teacher and only with shorter replay retention; Workers Paid ($5 a month) fits about 10 to 12 teachers for about $7 to $8 a month in total. See [architecture.md](architecture.md) for the load figures.

Chosen as defaults on 20 December 2026 while the owner reviews the design; easy to revisit:

- PBKDF2 only, because the browser has it built in. Argon2id can come later.
- Recovery phrase only, no separate recovery file.
- Learners see result counts while the teacher's class screen is open.

## Decisions still open

- How the owner invites additional teachers later.
