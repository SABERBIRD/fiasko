import test from "node:test";
import assert from "node:assert/strict";
import { start } from "./dev.js";

// Use, errors and feedback (docs/architecture.md, «Use, errors and feedback»).
async function site(t) {
  const mf = await start();
  t.after(() => mf.dispose());
  const origin = String(await mf.ready).replace(/\/$/, "");
  return { origin, db: await mf.getD1Database("DB") };
}
const post = (origin, fields, headers = {}) =>
  fetch(origin + "/api/feedback", {
    method: "POST",
    redirect: "manual",
    headers: { origin, ...headers },
    body: new URLSearchParams(fields),
  });

test("feedback from the home page: text and only a valid email kept", async (t) => {
  const { origin, db } = await site(t);
  const home = await (await fetch(origin + "/")).text();
  assert.match(home, /href="\/feedback">Написати відгук/);
  const page = await fetch(origin + "/feedback");
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow");
  const html = await page.text();
  assert.match(html, /action="\/api\/feedback"/);
  assert.match(html, /type="email"/);
  assert.doesNotMatch(html, /<script|tel/);

  let res = await post(origin, { text: "Бракує таймера", email: "a@b.ua" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/thanks");
  res = await post(origin, { text: "Ще один", email: "+380 50 000 00 00" });
  assert.equal(res.status, 303);
  // Empty text goes back to the form; another site, a filled trap field or
  // an agent that says what it is keep nothing.
  assert.equal(
    (await post(origin, { text: "  " })).headers.get("location"),
    "/feedback",
  );
  assert.equal(
    (await post(origin, { text: "x" }, { origin: "https://evil.example" }))
      .status,
    403,
  );
  await post(origin, { text: "spam", website: "http://x" });
  await post(origin, { text: "bot" }, { "Signature-Agent": '"https://a.b"' });
  const { results } = await db
    .prepare("SELECT text,email FROM feedback ORDER BY id")
    .all();
  assert.deepEqual(results, [
    { text: "Бракує таймера", email: "a@b.ua" },
    { text: "Ще один", email: "" },
  ]);
  assert.equal((await fetch(origin + "/thanks")).status, 200);
});

test("finished days of counts are added up, junk is ignored", async (t) => {
  const { origin, db } = await site(t);
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const send = (days) =>
    fetch(origin + "/api/usage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ days }),
    });
  const batch = {
    [day]: {
      use: { "екран: tests": 3, "кнопка: Почати для всіх": 1, bad: -4 },
      errors: [["/app.js:10", "TypeError: x", "Chrome 131", 2], ["no"]],
    },
    "2001-01-01": { use: { old: 1 } },
    "not a day": { use: { x: 1 } },
  };
  let res = await send(batch);
  assert.equal(res.status, 200);
  assert.equal(typeof (await res.json()).known, "boolean");
  await send(batch);
  const { results } = await db
    .prepare("SELECT day,name,count FROM stats ORDER BY name")
    .all();
  assert.deepEqual(results, [
    { day, name: "екран: tests", count: 6 },
    { day, name: "кнопка: Почати для всіх", count: 2 },
  ]);
  const errors = await db.prepare("SELECT * FROM errors").all();
  assert.deepEqual(errors.results, [
    {
      day,
      place: "/app.js:10",
      message: "TypeError: x",
      browser: "Chrome 131",
      count: 4,
    },
  ]);
});
