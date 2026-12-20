// Teacher accounts (encryption stage 1, docs/encryption.md).
// The browser stretches the password and wraps the keys. The server keeps only
// SHA-256 hashes of the derived authentication values and the wrapped keys,
// so it can check a sign-in but cannot unwrap anything.
const kdfMinimum = 600000;
const same = (a, b) =>
  a.length === b.length &&
  crypto.subtle.timingSafeEqual(
    new TextEncoder().encode(a),
    new TextEncoder().encode(b),
  );
function emailValue(s) {
  requireValue(
    typeof s === "string" &&
      s.length <= 254 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim()),
    "Перевірте адресу пошти.",
  );
  return s.trim().toLowerCase().normalize();
}
function derived(s) {
  requireValue(typeof s === "string" && /^[A-Za-z0-9+/]{43}=$/.test(s));
  return s;
}
function kdfValue(k) {
  requireValue(
    k?.name === "PBKDF2" &&
      k.hash === "SHA-256" &&
      Number.isSafeInteger(k.iterations) &&
      k.iterations >= kdfMinimum &&
      k.iterations <= 5000000 &&
      /^[0-9a-f]{32}$/.test(k.salt),
  );
  return JSON.stringify({
    name: "PBKDF2",
    hash: "SHA-256",
    iterations: k.iterations,
    salt: k.salt,
  });
}
function keysValue(k) {
  const sealed = (x) =>
    typeof x?.iv === "string" &&
    /^[A-Za-z0-9+/]{16}$/.test(x.iv) &&
    typeof x.data === "string" &&
    /^[A-Za-z0-9+/=]{20,4000}$/.test(x.data);
  requireValue(
    k?.version === 1 &&
      sealed(k.byPassword) &&
      sealed(k.byRecovery) &&
      sealed(k.privateKey) &&
      typeof k.publicKey === "string" &&
      /^[A-Za-z0-9+/=]{80,400}$/.test(k.publicKey),
  );
  const { version, byPassword, byRecovery, privateKey, publicKey } = k;
  return JSON.stringify({
    version,
    byPassword: { iv: byPassword.iv, data: byPassword.data },
    byRecovery: { iv: byRecovery.iv, data: byRecovery.data },
    privateKey: { iv: privateKey.iv, data: privateKey.data },
    publicKey,
  });
}
async function throttle(sql, req, now) {
  const source = await digest(req.headers.get("CF-Connecting-IP") || "local");
  await sql("DELETE FROM login_limits WHERE until_ms<=?", now).run();
  const limit = await sql(
    "INSERT INTO login_limits VALUES(?,?,1) ON CONFLICT(source) DO UPDATE SET attempts=attempts+1 RETURNING attempts",
    source,
    now + 60000,
  ).first();
  requireValue(limit.attempts <= 10, "Спробуйте за хвилину.", 429);
}
async function openSession(sql, owner, now, data = {}) {
  const token = crypto.randomUUID() + crypto.randomUUID();
  await sql("DELETE FROM sessions WHERE expires<=?", now).run();
  await sql(
    "INSERT INTO sessions VALUES(?,?,?)",
    await digest(token),
    owner,
    now + 28800000,
  ).run();
  return reply(data, 200, cookie(token, 28800));
}
function inviteMatches(env, hash) {
  return env.TEACHER_SHA256?.length === 64 && same(hash, env.TEACHER_SHA256);
}
// Routes that work without a session: kdf, account (sign-up), recover, and
// session sign-in by email.
async function accountsOpen(sql, kind, b, req, env, now) {
  if (kind === "kdf") {
    const email = emailValue(b.email);
    const row = await sql(
      "SELECT kdf FROM accounts WHERE email=?",
      email,
    ).first();
    if (row) return reply(JSON.parse(row.kdf));
    // Unknown addresses get a stable made-up salt, so the answer does not
    // reveal whether an account exists.
    const salt = (
      await digest("kdf|" + (env.TEACHER_SHA256 ?? "") + "|" + email)
    ).slice(0, 32);
    return reply({
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: kdfMinimum,
      salt,
    });
  }
  await throttle(sql, req, now);
  if (kind === "account") {
    requireValue(
      inviteMatches(env, await digest(clean(b.invite))),
      "Невірний код запрошення.",
      401,
    );
    const email = emailValue(b.email);
    const kdf = kdfValue(b.kdf),
      keys = keysValue(b.keys),
      auth = await digest(derived(b.auth)),
      recovery = await digest(derived(b.recovery));
    requireValue(
      !(await sql("SELECT 1 FROM accounts WHERE email=?", email).first()),
      "Обліковий запис з цією поштою вже є.",
      409,
    );
    // The first account takes over the data made with the old teacher key.
    const pilot = !(await sql(
      "SELECT 1 FROM accounts WHERE owner='pilot'",
    ).first());
    const owner = pilot ? "pilot" : crypto.randomUUID();
    await env.DB.batch([
      sql("INSERT OR IGNORE INTO owners VALUES(?)", owner),
      sql(
        "INSERT INTO accounts(owner,email,auth,recovery,kdf,keys,created,updated) VALUES(?,?,?,?,?,?,?,?)",
        owner,
        email,
        auth,
        recovery,
        kdf,
        keys,
        now,
        now,
      ),
    ]);
    return openSession(sql, owner, now, { created: true });
  }
  const email = emailValue(b.email);
  const row = await sql("SELECT * FROM accounts WHERE email=?", email).first();
  const proof = await digest(
    derived(b[kind === "recover" ? "recovery" : "auth"]),
  );
  requireValue(
    row && same(proof, kind === "recover" ? row.recovery : row.auth),
    kind === "recover"
      ? "Невірна пошта або фраза відновлення."
      : "Невірна пошта або пароль.",
    401,
  );
  return openSession(sql, row.owner, now, {
    keys: JSON.parse(row.keys),
    kdf: JSON.parse(row.kdf),
  });
}
// Routes for a signed-in teacher: read the wrapped keys to unlock after a
// reload, or replace the password (and with it every wrapped copy).
async function accountsSigned(sql, owner, method, body, now) {
  const row = await sql("SELECT * FROM accounts WHERE owner=?", owner).first();
  requireValue(row, "Обліковий запис не знайдено.", 404);
  if (method === "GET")
    return reply({
      email: row.email,
      kdf: JSON.parse(row.kdf),
      keys: JSON.parse(row.keys),
    });
  requireValue(method === "PUT", "Не знайдено.", 404);
  const b = await body();
  const proof = await digest(derived(b.proof));
  requireValue(
    same(proof, row.auth) || same(proof, row.recovery),
    "Підтвердіть поточний пароль або фразу відновлення.",
    401,
  );
  // A new password alone keeps the recovery hash; a new phrase replaces it.
  await sql(
    "UPDATE accounts SET kdf=?,keys=?,auth=?,recovery=?,updated=? WHERE owner=?",
    kdfValue(b.kdf),
    keysValue(b.keys),
    await digest(derived(b.auth)),
    b.recovery == null ? row.recovery : await digest(derived(b.recovery)),
    now,
    owner,
  ).run();
  return reply({});
}
