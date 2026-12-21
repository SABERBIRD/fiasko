import test from "node:test";
import assert from "node:assert/strict";
import { classroom } from "./localkit.js";
import { sealedLesson } from "./fixture.js";
import kit from "./testkit.js";

// Collects what the class screen hears from its class room.
function screen(server, run) {
  const heard = [];
  const waiters = [];
  const sock = server.listen(run, (e) => {
    const m = JSON.parse(e.data);
    heard.push(m);
    for (const w of [...waiters]) if (w.match(m)) w.done(m);
  });
  return {
    sock,
    heard,
    next(match, label = "message", timeout = 10000) {
      return new Promise((resolve, reject) => {
        const w = {
          match,
          done: (m) => {
            clearTimeout(timer);
            waiters.splice(waiters.indexOf(w), 1);
            resolve(m);
          },
        };
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1);
          reject(Error("no " + label));
        }, timeout);
        waiters.push(w);
      });
    },
    async presence(match) {
      for (let i = 0; i < 40; i++) {
        const got = this.next(
          (m) => m.t === "presence" && match(m),
          "presence",
          500,
        );
        sock.send(JSON.stringify({ t: "presence" }));
        try {
          return await got;
        } catch {}
      }
      throw Error("presence never matched");
    },
  };
}

test("the class on the teacher's device: meeting point, presence, pokes, links", async (t) => {
  const c = await classroom(t);
  const { id, link, seat, key, runKey } = await sealedLesson(c.site);
  const teacher = screen(c.server, id);
  assert.deepEqual((await teacher.presence(() => true)).seen, {});

  let pokes = 0;
  const learner = c.learner(link, {}, { onpoke: () => pokes++ });
  const join = await learner.request("join", { link, seat, key });
  assert.equal(join.status, 200, join.data.error);
  const { token } = join.data;

  // A request reaches the class room; the class screen hears about it and
  // sees the learner as present.
  const changed = teacher.next(
    (m) => m.t === "changed" && m.attempt,
    "changed",
  );
  const first = await learner.request("attempt", { token });
  assert.equal(first.status, 200);
  assert.equal(first.data.state, "waiting");
  const online = await teacher.presence(
    (m) => Object.keys(m.seen).length === 1,
  );
  assert.equal((await changed).attempt, Object.keys(online.seen)[0]);

  // The teacher starts the test: the learner's page is told at once.
  assert.equal(c.server.running(), false);
  await c.teacher("runs/" + id, { action: "start" }, "PATCH");
  // A started test keeps the teacher's screen on.
  assert.equal(c.server.running(), true);
  for (let i = 0; i < 50 && !pokes; i++)
    await new Promise((r) => setTimeout(r, 100));
  assert.ok(pokes > 0, "learner was not poked");
  assert.equal(
    (await learner.request("attempt", { token })).data.state,
    "active",
  );

  // A message to all: sealed with the run key, poked to the learner, and
  // given with every answer while the test goes on.
  const runKeyObject = await kit.importAesKey(runKey);
  const before = pokes;
  const sent = await c.teacher(
    "runs/" + id,
    {
      action: "message",
      box: await kit.seal(
        runKeyObject,
        { text: "У питанні 5 помилка" },
        "message",
      ),
    },
    "PATCH",
  );
  assert.equal(sent.status, 200, sent.data.error);
  for (let i = 0; i < 50 && pokes === before; i++)
    await new Promise((r) => setTimeout(r, 100));
  assert.ok(pokes > before, "learner was not told about the message");
  const told = (await learner.request("attempt", { token })).data.message;
  assert.equal(
    (await kit.open(runKeyObject, told.box, "message")).text,
    "У питанні 5 помилка",
  );

  // A token of another run is refused by this run's host.
  const other = await learner.request("attempt", {
    token: "x".repeat(36) + ".abc",
  });
  assert.equal(other.status, 403);

  // Nobody else can host this class: the meeting point keeps the first
  // host's secret.
  const meet = [...c.server.host.live.values()][0].meet;
  const intruder = await new Promise((resolve) => {
    const ws = new WebSocket(
      c.origin.replace("http", "ws") +
        "/api/meet?room=" +
        meet +
        "&role=host&proof=" +
        "0".repeat(64),
    );
    ws.onopen = () => (ws.close(), resolve("open"));
    ws.onerror = () => resolve("refused");
  });
  assert.equal(intruder, "refused");

  // A new link: the old one no longer lets anyone in, the new one does.
  const rotated = await c.teacher("runs/" + id, { action: "rotate" }, "PATCH");
  assert.equal(rotated.status, 200, rotated.data.error);
  assert.ok(rotated.data.link);
  const stale = await learner.request("join", { link, seat, key });
  assert.equal(stale.status, 404);
  const fresh = c.learner(rotated.data.link);
  const again = await fresh.request("join", { link: rotated.data.link });
  assert.equal(again.status, 200, again.data.error);
  // The learner who is in keeps working through the old link's meeting point.
  assert.equal((await learner.request("attempt", { token })).status, 200);

  // Closing the page drops the learner from presence.
  learner.close();
  fresh.close();
  await teacher.presence((m) => Object.keys(m.seen).length === 0);
  teacher.sock.close();

  // What the page saves opens again: the run and the learner's attempt are
  // still there, and learners reach the reopened class.
  const saved = c.server.snapshot();
  assert.ok(saved.rooms[id]);
  c.server.stop();
  const d = await classroom(t, saved);
  const runs = await d.teacher("runs");
  assert.deepEqual(
    runs.data.map((r) => r.id),
    [id],
  );
  const back = d.learner(rotated.data.link);
  const resumed = await back.request("attempt", { token });
  assert.equal(resumed.status, 200, resumed.data.error);
  assert.equal(resumed.data.state, "active");
});
