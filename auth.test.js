import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { start } from "./dev.js";
import kit from "./testkit.js";

test("sign-in, origin checks, owner isolation and rate limits", async (t) => {
  const password = randomBytes(16).toString("hex");
  const mf = await start(password);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const db = await mf.getD1Database("DB");
  const call = (path, method = "GET", body, cookie = "", source = origin) =>
    fetch(origin + "/api/teacher/" + path, {
      method,
      headers: { origin: source, cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const login = await call("session", "POST", {
    proof: createHash("sha256").update(password).digest("hex"),
  });
  assert.equal(login.status, 200);
  const header = login.headers.get("set-cookie");
  assert.match(header, /Secure; HttpOnly; SameSite=Strict/);
  const cookie = header.split(";")[0];

  for (const path of ["docs", "runs", "vault", "session", "privacy"])
    for (const token of ["", "student=abc", "__Host-teacher=unknown"]) {
      const res = await call(path, "GET", undefined, token);
      assert.equal(res.status, 401, path);
      assert.equal(res.headers.get("cache-control"), "no-store");
    }

  const { vault } = await kit.createVault(password);
  const write = {
    kind: "questions",
    id: "q1",
    revision: 0,
    data: await kit.seal(vault.account, { prompt: "?" }, "questions/q1"),
  };
  assert.equal(
    (
      await call(
        "docs",
        "POST",
        { writes: [write] },
        cookie,
        "https://x.example",
      )
    ).status,
    403,
  );
  // Another owner cannot see or change these documents.
  await db.prepare("INSERT INTO owners VALUES ('second')").run();
  await db
    .prepare("INSERT INTO sessions VALUES (?,'second',?)")
    .bind(
      createHash("sha256").update("other").digest("hex"),
      Date.now() + 60000,
    )
    .run();
  const other = "__Host-teacher=other";
  assert.equal(
    (await call("docs", "POST", { writes: [write] }, other)).status,
    200,
  );
  assert.deepEqual(
    await (await call("docs", "GET", undefined, cookie)).json(),
    [],
  );
  assert.equal(
    (
      await call(
        "docs",
        "POST",
        { writes: [{ ...write, revision: 1 }] },
        cookie,
      )
    ).status,
    409,
  );
  assert.equal(
    (await call("docs", "POST", { writes: [write] }, cookie)).status,
    200,
  );
  assert.equal((await call("runs/none", "GET", undefined, other)).status, 404);

  assert.equal(
    (await call("session", "POST", { proof: "0".repeat(64) })).status,
    401,
  );
  let res;
  for (let i = 0; i < 11; i++)
    res = await call("session", "POST", { proof: "bad" });
  assert.equal(res.status, 429);
});
