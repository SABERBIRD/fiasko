import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { start } from "./dev.js";

test("bare public pages and refusing self-announced AI agents", async (t) => {
  const password = randomBytes(32).toString("hex");
  const mf = await start(password);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const db = await mf.getD1Database("DB");

  const home = await fetch(origin + "/");
  const html = await home.text();
  assert.equal(home.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.doesNotMatch(html, /app\.js|student\.js|<script/);
  assert.match(html, /github\.com\/SABERBIRD\/fiasko/);
  assert.match(await (await fetch(origin + "/teacher")).text(), /\/app\.js/);
  assert.match(
    await (await fetch(origin + "/robots.txt")).text(),
    /Disallow: \//,
  );
  const api = await fetch(origin + "/api/teacher/classes");
  assert.equal(api.status, 401);
  assert.equal(api.headers.get("x-robots-tag"), "noindex, nofollow");

  const agentPage = await fetch(origin + "/join", {
    headers: { "Signature-Agent": '"https://chatgpt.com"' },
  });
  assert.equal(agentPage.status, 403);
  assert.match(await agentPage.text(), /ШІ-агента/);
  assert.equal((await fetch(origin + "/join")).status, 200);

  const login = await fetch(origin + "/api/teacher/session", {
    method: "POST",
    headers: { origin },
    body: JSON.stringify({
      proof: createHash("sha256").update(password).digest("hex"),
    }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const write = async (path, b, method = "POST") => {
    const res = await fetch(origin + "/api/teacher/" + path, {
      method,
      headers: { origin, cookie },
      body: JSON.stringify(b),
    });
    const data = await res.json();
    assert.ok(res.ok, path + " " + data.error);
    return data;
  };
  const { id: q } = await write("questions", {
    type: "written",
    prompt: "Поясніть вибір",
    folder: ["Навчання"],
    tags: [],
    options: [],
    correct: [],
  });
  const { id: testId } = await write("tests", {
    name: "Вправа",
    pools: [
      {
        name: "Текст",
        type: "written",
        include: [q],
        exclude: [],
        required: [],
        draw: 1,
        folder: [],
        tags: [],
      },
    ],
  });
  const { id: classId } = await write("classes", {
    name: "8-А",
    students: [{ name: "Анна Приклад", label: "Анна П." }],
  });
  const { id, link } = await write("runs", {
    classId,
    testId,
    minutes: 10,
    limit: 1,
  });
  const join = (b, headers = {}) =>
    fetch(origin + "/api/join", {
      method: "POST",
      headers: { origin, ...headers },
      body: JSON.stringify({ link, ...b }),
    });
  const roster = await (await join({})).json();
  const seat = roster.roster[0].seat;
  const refused = await join(
    { seat },
    { "Signature-Agent": '"https://chatgpt.com"' },
  );
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).error, /ШІ-агента/);
  const { token } = await (await join({ seat })).json();
  assert.ok(token);
  const attempt = (headers = {}) =>
    fetch(origin + "/api/attempt", {
      method: "POST",
      headers: { origin, ...headers },
      body: JSON.stringify({ token }),
    });
  assert.equal((await attempt()).status, 200);
  assert.equal(
    (await attempt({ "User-Agent": "Mozilla/5.0 Claude-User/1.0" })).status,
    403,
  );
  const changes = await (
    await fetch(origin + "/api/teacher/runs/" + id + "/changes?after=0", {
      headers: { cookie },
    })
  ).json();
  assert.deepEqual(
    changes.agents.map((x) => x.seat),
    [seat, seat],
  );
  const missing = await join(
    { link: "missing" },
    { "User-Agent": "ChatGPT-User" },
  );
  assert.equal(missing.status, 404);
  const marks = await db
    .prepare("SELECT count(*) AS n FROM agent_marks")
    .first();
  assert.equal(marks.n, 2);
});
