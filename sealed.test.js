import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { start } from "./dev.js";
import kit from "./testkit.js";

const teacherKey = "Qw7eRt9yUi2oPa4sDf6gHj";
const secretWords = ["Хмельницький", "Петренко", "1648", "утиски шляхти"];

test("a whole lesson is stored and delivered sealed, scored in the teacher's browser", async (t) => {
  const mf = await start(teacherKey);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const db = await mf.getD1Database("DB");
  const call = async (path, body, method = "POST", cookie = "") => {
    const res = await fetch(origin + "/api/" + path, {
      method,
      headers: { origin, cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json();
    return { status: res.status, data };
  };
  const login = await fetch(origin + "/api/teacher/session", {
    method: "POST",
    headers: { origin },
    body: JSON.stringify({
      proof: createHash("sha256").update(teacherKey).digest("hex"),
    }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const teacher = (path, body, method = "POST") =>
    call("teacher/" + path, body, body === undefined ? "GET" : method, cookie);

  const { record, vault } = await kit.createVault(teacherKey);
  assert.equal((await teacher("vault", { vault: record }, "PUT")).status, 201);

  // Documents are sealed in the browser and bound to their kind and id.
  const q1 = {
    type: "single",
    prompt: "Коли почалося повстання Богдана Хмельницького?",
    options: [
      { id: "a", text: "1647" },
      { id: "b", text: "1648" },
    ],
    correct: ["b"],
    weight: 1,
  };
  const q2 = {
    type: "written",
    prompt: "Поясніть причини.",
    options: [],
    correct: [],
    weight: 2,
  };
  const cls = {
    id: "c1",
    name: "9-А",
    students: [
      { id: "s1", name: "Олег Петренко" },
      { id: "s2", name: "Іван Дорошенко" },
    ],
  };
  const testDoc = { id: "t1", name: "Козацтво", questions: ["q1", "q2"] };
  const writes = [];
  for (const [kind, id, value] of [
    ["questions", "q1", q1],
    ["questions", "q2", q2],
    ["classes", "c1", cls],
    ["tests", "t1", testDoc],
  ])
    writes.push({
      kind,
      id,
      revision: 0,
      data: await kit.seal(vault.account, value, kind + "/" + id),
    });
  const saved = await teacher("docs", { writes });
  assert.equal(saved.status, 200, saved.data.error);
  assert.deepEqual(saved.data.revisions, [1, 1, 1, 1]);
  // A stale revision fails the whole batch.
  const stale = await teacher("docs", {
    writes: [
      { ...writes[0], revision: 1 },
      { ...writes[1], revision: 5 },
    ],
  });
  assert.equal(stale.status, 409);
  const docs = (await teacher("docs")).data;
  assert.equal(docs.length, 4);
  assert.equal(docs.find((d) => d.id === "q1").revision, 1);
  assert.deepEqual(
    await kit.open(
      vault.account,
      docs.find((d) => d.id === "q1").data,
      "questions/q1",
    ),
    q1,
  );
  await assert.rejects(
    kit.open(
      vault.account,
      docs.find((d) => d.id === "q1").data,
      "questions/q2",
    ),
  );
  assert.equal(
    (
      await teacher("docs", {
        writes: [{ kind: "questions", id: "q9", revision: 0, data: q1 }],
      })
    ).status,
    400,
  );

  // Launch: plans and sealed bundles are made in the teacher's browser.
  const { request, runKey } = await kit.prepareRun({
    runId: "r1",
    test: testDoc,
    questions: { q1, q2 },
    cls,
    options: { minutes: 20, perStudent: 2, shuffle: true, summary: true },
    vault,
  });
  const created = await teacher("runs", request);
  assert.equal(created.status, 201, created.data.error);
  const hash = kit
    .runLink(origin, request.link, runKey, vault.fingerprint)
    .split("#")[1];
  const parsed = kit.parseRunLink(hash);

  // Learner joins: the server sees only seat ids.
  const joined = await call("join", { link: parsed.link });
  assert.equal(joined.status, 200);
  const bundle = await kit.openStudentBundle(
    parsed.runKey,
    joined.data.student,
    parsed.fingerprint,
  );
  assert.equal(bundle.items.q1.correct, undefined);
  assert.equal(bundle.items.q1.prompt, q1.prompt);
  const me = bundle.roster.find((r) => r.label === "Олег П.");
  const publicKey = await kit.importPublicKey(bundle.publicKey);
  const attemptKey = await kit.newAttemptKey(publicKey);
  const { data: admitted } = await call("join", {
    link: parsed.link,
    seat: me.seat,
    key: attemptKey.box,
  });
  const token = admitted.token;
  assert.equal((await call("attempt", { token })).data.state, "waiting");
  // The teacher's page gives the room the answer key for this test only.
  const ownAtStart = await kit.openTeacherRun(
    vault,
    (await teacher("runs/r1")).data,
  );
  assert.equal(
    (
      await teacher(
        "runs/r1",
        { action: "start", scoring: ownAtStart.keys },
        "PATCH",
      )
    ).status,
    200,
  );
  const view = (await call("attempt", { token, full: true })).data;
  assert.equal(view.state, "active");
  assert.ok(view.student, "questions travel once");
  assert.equal((await call("attempt", { token })).data.student, undefined);
  assert.equal(view.plan.length, 2);

  const draft = {
    q1: await kit.sealAnswer(publicKey, view.id, "q1", ["b"]),
    q2: await kit.sealAnswer(
      publicKey,
      view.id,
      "q2",
      "Перша причина: утиски шляхти.",
    ),
  };
  const sent = await call("attempt", {
    token,
    version: 2,
    batch: crypto.randomUUID(),
    generation: view.generation,
    revision: view.revision,
    position: 1,
    furthest: 1,
    draft,
    submit: false,
  });
  assert.equal(sent.status, 200, sent.data.error);
  const history = await kit.sealTo(
    publicKey,
    { events: [{ seq: 1, kind: "edit", insert: "утиски шляхти" }] },
    kit.historyPlace(view.id, view.generation, "b1"),
  );
  const logged = await call("attempt", {
    token,
    history: true,
    generation: view.generation,
    batch: "b1",
    first: 1,
    last: 1,
    box: history,
  });
  assert.equal(logged.status, 200, logged.data.error);

  // The agent trap: hints on the join page and in llms.txt, the game counts
  // its opens by layer, and the learner's page reports levels with its seat.
  const joinPage = await (await fetch(origin + "/join")).text();
  assert.match(joinPage, /<!--[\s\S]*\/play\?from=comment[\s\S]*-->/);
  assert.match(joinPage, /aria-hidden="true"[^>]*>[^<]*ШІ-агентів/);
  assert.match(joinPage, />Для програм-помічників</);
  assert.match(
    await (await fetch(origin + "/llms.txt")).text(),
    /\/play\?from=llms/,
  );
  const play = await fetch(origin + "/play?from=comment");
  assert.match(play.headers.get("content-security-policy"), /sha256-/);
  await play.text();
  const reported = await call("attempt", {
    token,
    trap: { opened: 1, passed: 4, layer: "comment" },
  });
  assert.equal(reported.status, 200);
  const marked = (await teacher("runs/r1/changes?after=0")).data.attempts[0];
  assert.deepEqual(marked.trap, { opened: 1, passed: 4, layer: "comment" });
  const stats = (await teacher("trap")).data;
  assert.deepEqual(
    stats.find((x) => x.layer === "comment"),
    { layer: "comment", opens: 1, passed: 4 },
  );
  assert.equal(logged.data.gap, false);
  const done = await call("attempt", {
    token,
    version: 2,
    batch: crypto.randomUUID(),
    generation: view.generation,
    revision: sent.data.revision,
    position: 1,
    furthest: 1,
    draft,
    submit: true,
    score: { q1: ["b"], q2: 1 },
  });
  assert.equal(done.data.state, "done", done.data.error);
  // The room counted the choices itself; no teacher page was open.
  assert.deepEqual(done.data.counts, {
    correct: 1,
    incorrect: 0,
    blank: 0,
    pending: 1,
  });
  assert.deepEqual(
    (await call("attempt", { token })).data.counts,
    done.data.counts,
  );

  // Teacher opens, scores, reviews and sends counts back.
  const run = (await teacher("runs/r1")).data;
  const own = await kit.openTeacherRun(vault, run);
  assert.equal(own.className, "9-А");
  const a = run.attempts[0];
  const answers = await kit.openAnswers(vault, a.id, a.draft);
  assert.deepEqual(answers.q1, ["b"]);
  const result = kit.score(kit.scoringItems(own, a.plan), answers, { q2: 1.5 });
  assert.deepEqual(result.counts, {
    correct: 1,
    incorrect: 0,
    blank: 0,
    pending: 0,
  });
  assert.equal(result.earned, 2.5);
  const reviewBox = await kit.seal(
    vault.account,
    { marks: { q2: 1.5 }, grade: 10, scale: 12 },
    "review/" + a.id,
  );
  assert.equal(
    (
      await teacher(
        "runs/r1",
        {
          action: "review",
          attempt: a.id,
          review: reviewBox,
          revision: a.revision,
        },
        "PATCH",
      )
    ).status,
    200,
  );
  const k = await kit.openAttemptKey(vault, a.akey);
  const fresh = (await teacher("runs/r1")).data.attempts[0];
  const summaryBox = await kit.seal(
    k,
    { counts: result.counts },
    kit.summaryPlace(a.id),
  );
  const sentSummary = await teacher(
    "runs/r1",
    {
      action: "summary",
      attempt: a.id,
      summary: summaryBox,
      revision: fresh.revision,
    },
    "PATCH",
  );
  assert.equal(sentSummary.status, 200, sentSummary.data.error);
  const receipt = (await call("attempt", { token })).data;
  assert.equal(receipt.state, "done");
  assert.deepEqual(
    (await kit.open(attemptKey.key, receipt.summary, kit.summaryPlace(a.id)))
      .counts.correct,
    1,
  );
  const replay = (await teacher("runs/r1/replay?attempt=" + a.id)).data;
  assert.equal(replay.batches.length, 1);
  const events = await kit.openFrom(
    vault.privateKey,
    replay.batches[0].box,
    kit.historyPlace(a.id, a.generation, "b1"),
  );
  assert.equal(events.events[0].insert, "утиски шляхти");

  // The review is a separate record and comes back with the attempt.
  assert.deepEqual(fresh.review, reviewBox);

  // When the test is over the room writes two files to R2 and empties itself;
  // opening the run again loads them back.
  const rooms = await mf.getDurableObjectNamespace("ROOMS");
  const archived = await rooms
    .get(rooms.idFromName("r1"))
    .fetch("https://room/op", {
      method: "POST",
      headers: { "X-Run": "r1" },
      body: JSON.stringify({ op: "archive" }),
    });
  assert.equal(archived.status, 200);
  const files = await mf.getR2Bucket("FILES");
  const keys = (await files.list()).objects.map((o) => o.key).sort();
  assert.deepEqual(
    keys.filter((k) => k.startsWith("runs/")),
    ["runs/pilot/r1/answers-v1.json.gz", "runs/pilot/r1/history-v1.json.gz"],
  );
  const index = await db
    .prepare("SELECT version,history,submitted FROM run_index WHERE id='r1'")
    .first();
  assert.deepEqual(index, { version: 1, history: 1, submitted: 1 });
  const again = (await teacher("runs/r1")).data;
  assert.equal(again.attempts.length, 1);
  assert.deepEqual(again.attempts[0].draft, a.draft);
  assert.deepEqual(again.attempts[0].review, reviewBox);
  const replayAgain = (await teacher("runs/r1/replay?attempt=" + a.id)).data;
  assert.deepEqual(replayAgain.batches[0].box, replay.batches[0].box);
  assert.equal((await call("attempt", { token })).data.state, "done");

  // Nothing readable is stored on the server: not in D1, not in the files.
  const dump = [];
  for (const table of ["docs", "run_index", "reviews", "media"])
    dump.push(
      JSON.stringify(
        (await db.prepare("SELECT * FROM " + table).all()).results,
      ),
    );
  for (const key of keys) {
    const object = await files.get(key);
    const bytes = new Uint8Array(await object.arrayBuffer());
    dump.push(
      key.endsWith(".gz")
        ? await new Response(
            new Blob([bytes])
              .stream()
              .pipeThrough(new DecompressionStream("gzip")),
          ).text()
        : Buffer.from(bytes).toString("latin1"),
    );
  }
  for (const word of [...secretWords, "Олег", "9-А", "Козацтво"])
    assert.doesNotMatch(dump.join(" "), new RegExp(word), word);
  // The answer key and the counts never leave the room.
  assert.doesNotMatch(dump.join(" "), /scoring|room_scores|"correct"/);

  // After the retention period the history file goes; answers stay.
  const worker = await mf.getWorker();
  await worker.scheduled({
    scheduledTime: new Date(Date.now() + 31 * 86400000),
  });
  assert.deepEqual(
    (await files.list({ prefix: "runs/" })).objects.map((o) => o.key),
    ["runs/pilot/r1/answers-v1.json.gz"],
  );
  assert.equal(
    (await db.prepare("SELECT history FROM run_index WHERE id='r1'").first())
      .history,
    null,
  );
});

test("locked answers cannot change, even sealed again", async (t) => {
  const mf = await start(teacherKey);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const post = async (path, body, method = "POST", cookie = "") => {
    const res = await fetch(origin + "/api/" + path, {
      method,
      headers: { origin, cookie },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  const login = await fetch(origin + "/api/teacher/session", {
    method: "POST",
    headers: { origin },
    body: JSON.stringify({
      proof: createHash("sha256").update(teacherKey).digest("hex"),
    }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const { vault } = await kit.createVault(teacherKey);
  const q = {
    type: "single",
    prompt: "?",
    options: [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
    ],
    correct: ["a"],
  };
  const { request, runKey } = await kit.prepareRun({
    runId: "r2",
    test: { id: "t", name: "Т", questions: ["x", "y"] },
    questions: { x: q, y: q },
    cls: { id: "c", name: "К", students: [{ id: "s", name: "Анна Б" }] },
    options: { minutes: 5, shuffle: false, back: true, edit: false },
    vault,
  });
  const { data } = await post("teacher/runs", request, "POST", cookie);
  const joined = await post("join", { link: request.link });
  const bundle = await kit.openStudentBundle(runKey, joined.data.student);
  const pk = await kit.importPublicKey(bundle.publicKey);
  const akey = await kit.newAttemptKey(pk);
  const { token } = (
    await post("join", {
      link: request.link,
      seat: bundle.roster[0].seat,
      key: akey.box,
    })
  ).data;
  await post("teacher/runs/r2", { action: "start" }, "PATCH", cookie);
  const view = (await post("attempt", { token, full: true })).data;
  const box = await kit.sealAnswer(pk, view.id, "x", ["a"]);
  const first = await post("attempt", {
    token,
    version: 2,
    batch: "1",
    generation: view.generation,
    revision: view.revision,
    position: 1,
    furthest: 1,
    draft: { x: box },
  });
  assert.equal(first.status, 200, first.data.error);
  const resealed = await kit.sealAnswer(pk, view.id, "x", ["a"]);
  const second = await post("attempt", {
    token,
    version: 2,
    batch: "2",
    generation: view.generation,
    revision: first.data.revision,
    position: 1,
    furthest: 1,
    draft: { x: resealed },
  });
  assert.equal(second.status, 400);
  assert.match(second.data.error, /Редагування завершено/);
  const kept = await post("attempt", {
    token,
    version: 2,
    batch: "3",
    generation: view.generation,
    revision: first.data.revision,
    position: 1,
    furthest: 1,
    draft: { x: box },
  });
  assert.equal(kept.status, 200, kept.data.error);
});

test("pictures are sealed files in R2 and continue from any byte", async (t) => {
  const mf = await start(teacherKey);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const login = await fetch(origin + "/api/teacher/session", {
    method: "POST",
    headers: { origin },
    body: JSON.stringify({
      proof: createHash("sha256").update(teacherKey).digest("hex"),
    }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const bytes = crypto.getRandomValues(new Uint8Array(5000));
  const put = await fetch(origin + "/api/teacher/media/picture0123456789", {
    method: "PUT",
    headers: { origin, cookie },
    body: bytes,
  });
  assert.equal(put.status, 201);
  const back = await fetch(origin + "/api/teacher/media/picture0123456789", {
    headers: { cookie },
  });
  assert.deepEqual(new Uint8Array(await back.arrayBuffer()), bytes);
  const { vault } = await kit.createVault(teacherKey);
  const image = { id: "picture0123456789", key: "k", w: 40, h: 30, alt: "" };
  const { request, runKey } = await kit.prepareRun({
    runId: "r3",
    test: { id: "t", name: "Т", questions: ["x"] },
    questions: {
      x: { type: "written", prompt: "?", options: [], correct: [], image },
    },
    cls: { id: "c", name: "К", students: [{ id: "s", name: "Анна Б" }] },
    options: { minutes: 5 },
    vault,
  });
  const post = async (path, body, c = "") =>
    fetch(origin + "/api/" + path, {
      method: path.startsWith("teacher/runs/") ? "PATCH" : "POST",
      headers: { origin, cookie: c },
      body: JSON.stringify(body),
    });
  await fetch(origin + "/api/teacher/runs", {
    method: "POST",
    headers: { origin, cookie },
    body: JSON.stringify(request),
  });
  const first = await (await post("join", { link: request.link })).json();
  const bundle = await kit.openStudentBundle(runKey, first.student);
  assert.deepEqual(bundle.items.x.image, image);
  const pk = await kit.importPublicKey(bundle.publicKey);
  const { token } = await (
    await post("join", {
      link: request.link,
      seat: bundle.roster[0].seat,
      key: (await kit.newAttemptKey(pk)).box,
    })
  ).json();
  assert.match(token, /^r3\./);
  await post("teacher/runs/r3", { action: "start" }, cookie);
  const rest = await post("attempt", { token, media: image.id, from: 1200 });
  assert.equal(rest.headers.get("X-Total-Length"), "5000");
  assert.deepEqual(
    new Uint8Array(await rest.arrayBuffer()),
    bytes.subarray(1200),
  );
  const end = await post("attempt", { token, media: image.id, from: 5000 });
  assert.equal((await end.arrayBuffer()).byteLength, 0);
});
