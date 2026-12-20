import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { start } from "./dev.js";
import {
  createKeys,
  passwordKeys,
  recoveryKeys,
  unlockKeys,
  openAccountKey,
  rewrapPassword,
  newPhrase,
  phraseBytes,
} from "./public/keys.js";

test("recovery phrase round trip and tolerant input", () => {
  const phrase = newPhrase();
  assert.match(phrase, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
  const bytes = phraseBytes(phrase.toLowerCase().replace(/-/g, " "));
  assert.equal(bytes.length, 20);
  assert.deepEqual(phraseBytes(phrase), bytes);
  assert.throws(() => phraseBytes("ABCD"), /32 знаки/);
});

test("teacher accounts: sign-up, sign-in, recovery, password change", async (t) => {
  const invite = randomBytes(32).toString("hex");
  const mf = await start(invite);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const db = await mf.getD1Database("DB");
  const call = async (path, body, method = "POST", cookie = "") => {
    const res = await fetch(origin + "/api/teacher/" + path, {
      method,
      headers: { origin, cookie },
      body: body && JSON.stringify(body),
    });
    return { res, data: await res.json() };
  };
  const cookieOf = (res) => res.headers.get("set-cookie").split(";")[0];

  // Data made with the old key belongs to "pilot".
  const legacy = await call("session", { password: invite });
  assert.equal(legacy.res.status, 200);
  const legacyCookie = cookieOf(legacy.res);
  await call(
    "classes",
    { name: "8-А", students: [{ name: "Анна Приклад", label: "Анна П." }] },
    "POST",
    legacyCookie,
  );

  const email = "olena@school.example";
  const made = await createKeys("перший пароль 123");
  const wrongInvite = await call("account", {
    invite: "nope",
    email,
    ...made.request,
  });
  assert.equal(wrongInvite.res.status, 401);
  const signup = await call("account", { invite, email, ...made.request });
  assert.equal(signup.res.status, 200, signup.data.error);
  const stored = await db.prepare("SELECT * FROM accounts").first();
  assert.equal(stored.owner, "pilot");
  assert.notEqual(stored.auth, made.request.auth);
  assert.ok(!JSON.stringify(stored).includes(made.phrase));
  assert.equal(
    (await call("account", { invite, email, ...made.request })).res.status,
    409,
  );

  // The old key stops working once an account owns its data.
  assert.equal((await call("session", { password: invite })).res.status, 401);

  const kdf = (await call("kdf", { email: "Olena@School.example " })).data;
  assert.deepEqual(kdf, made.request.kdf);
  const ghost = (await call("kdf", { email: "nobody@school.example" })).data;
  assert.deepEqual(
    ghost,
    (await call("kdf", { email: "nobody@school.example" })).data,
  );
  assert.match(ghost.salt, /^[0-9a-f]{32}$/);

  const pw = await passwordKeys("перший пароль 123", kdf);
  const login = await call("session", { email, auth: pw.auth });
  assert.equal(login.res.status, 200);
  const vault = await unlockKeys(login.data.keys, pw.wrap);
  assert.equal(vault.accountKey.extractable, false);
  const classes = await call("classes", null, "GET", cookieOf(login.res));
  assert.equal(classes.data.length, 1);
  const bad = await passwordKeys("інший пароль 123", kdf);
  assert.equal(
    (await call("session", { email, auth: bad.auth })).res.status,
    401,
  );

  // Ten sign-in attempts per minute per address; start a new minute.
  await db.prepare("DELETE FROM login_limits").run();
  // Forgotten password: the phrase opens the backup copy.
  const rk = await recoveryKeys(made.phrase);
  const recovered = await call("recover", { email, recovery: rk.auth });
  assert.equal(recovered.res.status, 200);
  const accountKey = await openAccountKey(
    recovered.data.keys.byRecovery,
    rk.wrap,
    true,
  );
  const next = await rewrapPassword(
    recovered.data.keys,
    accountKey,
    "новий пароль 456",
  );
  const changed = await call(
    "account",
    { proof: rk.auth, ...next },
    "PUT",
    cookieOf(recovered.res),
  );
  assert.equal(changed.res.status, 200, changed.data.error);
  const newPw = await passwordKeys("новий пароль 456", next.kdf);
  const again = await call("session", { email, auth: newPw.auth });
  assert.equal(again.res.status, 200);
  await unlockKeys(again.data.keys, newPw.wrap);
  assert.equal(
    (await call("session", { email, auth: pw.auth })).res.status,
    401,
  );
  // The phrase still works after a password change.
  assert.equal(
    (await call("recover", { email, recovery: rk.auth })).res.status,
    200,
  );

  // A second teacher gets an empty account of their own.
  const other = await createKeys("пароль другого 789");
  const second = await call("account", {
    invite,
    email: "taras@school.example",
    ...other.request,
  });
  assert.equal(second.res.status, 200);
  const theirs = await call("classes", null, "GET", cookieOf(second.res));
  assert.deepEqual(theirs.data, []);
  const mine = await call("account", null, "GET", cookieOf(second.res));
  assert.equal(mine.data.email, "taras@school.example");
});
