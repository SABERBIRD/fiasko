// One Durable Object per run: the class room (docs/architecture.md, "Storage:
// the class room during a test, one file per run after").
//
// - While a test is going, everything about it lives here, in the room's own
//   small SQLite database (migrations/room.sql): the run, attempts, sealed
//   answers, history batches. Pages keep one WebSocket each; the room answers
//   student requests itself, so a class costs the shared database nothing.
// - When the test is over and nobody has looked for a while, the room writes
//   two files to R2 and empties itself: answers-v<n> (kept) and history-v<n>
//   (deleted after the retention period). D1 keeps one index row per run.
// - Anyone opening an archived run (results, replay, a late receipt, a reopen)
//   wakes the room, which loads the files back and works as before. If
//   anything changed, the next archive writes version n+1.
// - "ping" from a page is answered with "pong" by the runtime without waking
//   the object; the time of the last ping tells the teacher who is connected.
const roomPing = "ping";
const studentTag = "student",
  teacherTag = "teacher";
const roomIdle = 10 * 60000;
// Tables saved in each file. The history file holds what the retention period
// deletes; the answers file holds what results need.
const answerTables = ["runs", "attempts", "activity", "run_actions"];
const historyTables = [
  "journal",
  "conflicts",
  "deliveries",
  "former_writers",
  "observations",
  "agent_marks",
  "trap",
];

// D1-style statements over the room's SQLite, so classroom.js, delivery.js and
// dashboard.js run unchanged here: sql(query, ...args).first() / .all() / .run()
// and db.batch([...]) as one transaction.
function roomSql(storage) {
  const db = storage.sql;
  const value = (v) =>
    v === undefined ? null : v === true ? 1 : v === false ? 0 : v;
  const runSync = (query, args) => {
    const results = db.exec(query, ...args.map(value)).toArray();
    const changes = db.exec("SELECT changes() AS n").one().n;
    return { results, meta: { changes } };
  };
  const sql = (query, ...args) => ({
    first: async () => runSync(query, args).results[0] ?? null,
    all: async () => ({ results: runSync(query, args).results }),
    run: async () => runSync(query, args),
    runSync: () => runSync(query, args),
  });
  sql.batch = async (statements) =>
    storage.transactionSync(() => statements.map((s) => s.runSync()));
  return sql;
}
async function gzip(text) {
  const stream = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function gunzip(body) {
  const stream = body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}
function runPrefix(owner, run) {
  return "runs/" + owner + "/" + run + "/";
}

export class ClassRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = roomSql(state.storage);
    this.sql.d1 = (query, ...args) => env.DB.prepare(query).bind(...args);
    this.sql.files = env.FILES;
    this.db = { batch: this.sql.batch };
    state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(roomPing, "pong"),
    );
  }
  // ---- Storage ----
  schema() {
    const db = this.state.storage.sql;
    if (
      !db.exec("SELECT name FROM sqlite_master WHERE name='runs'").toArray()
        .length
    )
      for (const statement of roomSchema.split(/\n\s*\n/))
        if (statement.trim() && !statement.trim().startsWith("--"))
          db.exec(statement);
    // Room-only tables, never written to the R2 files.
    db.exec(
      "CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, value)",
    );
    db.exec(
      "CREATE TABLE IF NOT EXISTS room_scores (attempt TEXT PRIMARY KEY, counts TEXT NOT NULL)",
    );
  }
  meta(key, value) {
    const db = this.state.storage.sql;
    if (value === undefined)
      return db
        .exec("SELECT value FROM room_meta WHERE key=?", key)
        .toArray()[0]?.value;
    db.exec(
      "INSERT INTO room_meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      key,
      value,
    );
  }
  forget(key) {
    this.state.storage.sql.exec("DELETE FROM room_meta WHERE key=?", key);
  }
  changeCount() {
    return this.state.storage.sql.exec("SELECT total_changes() AS n").one().n;
  }
  // Loads an archived run back from R2 when the room is empty.
  async ensure(run) {
    this.schema();
    if (run && !this.meta("run")) this.meta("run", run);
    run ??= this.meta("run");
    const db = this.state.storage.sql;
    if (!run || db.exec("SELECT id FROM runs").toArray().length) return;
    const index = await this.env.DB.prepare(
      "SELECT owner,version,history FROM run_index WHERE id=?",
    )
      .bind(run)
      .first();
    if (!index?.version) return;
    const prefix = runPrefix(index.owner, run);
    const files = [prefix + "answers-v" + index.version + ".json.gz"];
    if (index.history)
      files.push(prefix + "history-v" + index.history + ".json.gz");
    const contents = [];
    for (const key of files) {
      const object = await this.env.FILES.get(key);
      requireValue(object || key !== files[0], "Проведення недоступне.", 404);
      if (object) contents.push(JSON.parse(await gunzip(object.body)));
    }
    if (db.exec("SELECT id FROM runs").toArray().length) return;
    this.state.storage.transactionSync(() => {
      for (const file of contents)
        for (const [table, rows] of Object.entries(file.tables)) {
          if (![...answerTables, ...historyTables].includes(table)) continue;
          if (table === "activity") continue;
          for (const row of rows) {
            const columns = Object.keys(row);
            db.exec(
              `INSERT OR REPLACE INTO ${table}(${columns.join(",")}) VALUES(${columns.map(() => "?").join(",")})`,
              ...columns.map((c) => row[c]),
            );
          }
        }
      // Triggers filled activity while loading; restore the saved cursors.
      db.exec("DELETE FROM activity");
      for (const row of contents[0].tables.activity ?? [])
        db.exec(
          "INSERT INTO activity(cursor,run,attempt,receipt_id) VALUES(?,?,?,?)",
          row.cursor,
          row.run,
          row.attempt,
          row.receipt_id,
        );
      this.meta("version", index.version);
      this.meta("history", index.history ?? 0);
      this.meta("dirty", 0);
    });
  }
  // Keeps the D1 index in step: link, timing and counts for the runs list.
  async syncIndex() {
    const row = await this.sql(
      `SELECT r.*, (SELECT count(*) FROM attempts a WHERE a.current=1 AND a.submitted IS NOT NULL) AS submitted,
 (SELECT count(*) FROM attempts a WHERE a.current=1) AS joined FROM runs r`,
    ).first();
    if (!row) return;
    const data = JSON.parse(row.data);
    const fields = [
      row.link,
      row.expires,
      row.join_until,
      row.started,
      row.closed,
      row.extra,
      row.submitted,
      row.joined,
      data.minutes,
      data.seats.length,
      row.teacher,
    ];
    const signature = JSON.stringify(fields);
    if (this.meta("synced") === signature) return;
    await this.env.DB.prepare(
      `INSERT INTO run_index(id,owner,created,link,expires,join_until,started,closed,extra,submitted,joined,minutes,seats,teacher)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET link=excluded.link,expires=excluded.expires,
 join_until=excluded.join_until,started=excluded.started,closed=excluded.closed,extra=excluded.extra,
 submitted=excluded.submitted,joined=excluded.joined,minutes=excluded.minutes,seats=excluded.seats,teacher=excluded.teacher`,
    )
      .bind(row.id, row.owner, row.created, ...fields)
      .run();
    this.meta("synced", signature);
  }
  // Wake up later to archive the run once it is over and quiet.
  async touch() {
    this.meta("last", Date.now());
    if (!(await this.state.storage.getAlarm()))
      await this.state.storage.setAlarm(Date.now() + roomIdle);
  }
  over(r, now) {
    if (r.closed) return true;
    const run = unpackRun(r);
    if (!r.started) return now > r.expires;
    const open = this.state.storage.sql
      .exec("SELECT extra FROM attempts WHERE current=1 AND submitted IS NULL")
      .toArray();
    const end = Math.max(
      deadline(run, { extra: 0 }),
      ...open.map((a) => deadline(run, a)),
    );
    return now > end + 60000 && now > (r.join_until ?? 0);
  }
  async alarm() {
    this.schema();
    const now = Date.now();
    const row = await this.sql("SELECT * FROM runs").first();
    if (!row) return;
    // The answer key is only for the time of the test.
    if (this.over(row, now)) this.forget("scoring");
    const quiet = now - (this.meta("last") ?? 0) >= roomIdle;
    const sockets = this.state.getWebSockets().length;
    if (
      this.over(row, now) &&
      quiet &&
      (!sockets || now - this.meta("last") > 7200000)
    )
      return this.archive();
    await this.state.storage.setAlarm(now + roomIdle);
  }
  // Writes the run to R2 (if it changed since it was loaded) and empties the room.
  async archive({ prune = false } = {}) {
    const now = Date.now();
    const row = await this.sql("SELECT * FROM runs").first();
    if (!row) return;
    const r = unpackRun(row);
    // Attempts whose time ran out are closed first, so the file is final.
    const before = this.changeCount();
    for (const entry of (
      await this.sql(
        "SELECT * FROM attempts WHERE current=1 AND submitted IS NULL",
      ).all()
    ).results)
      await finishExpired(this.sql, r, unpackAttempt(entry), now).catch(
        () => {},
      );
    const changed = this.meta("dirty") || this.changeCount() !== before;
    const prefix = runPrefix(row.owner, row.id);
    let version = this.meta("version") ?? 0,
      history = this.meta("history") ?? 0;
    if (changed || !version) {
      version++;
      const dump = async (tables) => {
        const out = {};
        for (const table of tables)
          out[table] = (await this.sql(`SELECT * FROM ${table}`).all()).results;
        return out;
      };
      const answers = {
        version: 1,
        archived: now,
        tables: await dump(answerTables),
      };
      const past = await dump(historyTables);
      await this.env.FILES.put(
        prefix + "answers-v" + version + ".json.gz",
        await gzip(JSON.stringify(answers)),
      );
      // History expires with the retention period counted from the first
      // archive; a room woken later must not bring it back.
      const kept = await this.env.DB.prepare(
        "SELECT r.archived,r.history,coalesce(p.days,30) AS days FROM run_index r LEFT JOIN privacy p ON p.owner=r.owner WHERE r.id=?",
      )
        .bind(row.id)
        .first();
      const expired =
        kept?.archived &&
        (now - kept.archived > kept.days * 86400000 ||
          (!kept.history && this.meta("history")));
      if (!expired && Object.values(past).some((rows) => rows.length)) {
        await this.env.FILES.put(
          prefix + "history-v" + version + ".json.gz",
          await gzip(
            JSON.stringify({ version: 1, archived: now, tables: past }),
          ),
        );
        history = version;
      } else history = 0;
      await this.syncIndex();
      await this.env.DB.prepare(
        "UPDATE run_index SET version=?,history=?,archived=coalesce(archived,?) WHERE id=?",
      )
        .bind(version, history || null, now, row.id)
        .run();
    }
    // After a deletion request older versions must go too.
    if (prune) {
      const listed = await this.env.FILES.list({ prefix });
      const keep = [
        prefix + "answers-v" + version + ".json.gz",
        prefix + "history-v" + history + ".json.gz",
      ];
      const old = listed.objects
        .map((o) => o.key)
        .filter((k) => !keep.includes(k));
      if (old.length) await this.env.FILES.delete(old);
    }
    const run = row.id;
    await this.state.storage.deleteAlarm();
    await this.state.storage.deleteAll();
    this.schema();
    this.meta("run", run);
  }

  // ---- Requests ----
  async fetch(req) {
    const url = new URL(req.url);
    const run = req.headers.get("X-Run") || undefined;
    try {
      await this.ensure(run);
    } catch (e) {
      if (e instanceof Response) return e;
      throw e;
    }
    if (url.pathname === "/op") return this.operation(await req.json());
    if (req.headers.get("Upgrade") !== "websocket")
      return new Response(null, { status: 426 });
    const role = url.pathname === "/teacher" ? teacherTag : studentTag;
    let attempt = "";
    if (role === studentTag) {
      const token = req.headers.get("X-Token") || "";
      const row = await this.sql(
        "SELECT id FROM attempts WHERE writer=? AND current=1",
        await digest(token),
      ).first();
      if (!row)
        return reply(
          { error: "Доступ припинено. Зверніться до вчителя." },
          403,
        );
      attempt = row.id;
    }
    await this.touch();
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(
      pair[1],
      role === studentTag ? [role, "a:" + attempt] : [role],
    );
    pair[1].serializeAttachment({ role, attempt, since: Date.now() });
    if (role === teacherTag) pair[1].send(JSON.stringify(this.presence()));
    else this.tellTeachers(this.presence());
    // The page sends its token as a subprotocol; answer with the name only.
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers:
        role === studentTag ? { "Sec-WebSocket-Protocol": "fiasko" } : {},
    });
  }
  // One request from the Worker: {op, owner, id, body, params, agent}.
  async operation(m) {
    const now = Date.now();
    const before = this.changeCount();
    let res;
    try {
      res = await this.handle(m, now);
    } catch (e) {
      res =
        e instanceof Response ? e : reply({ error: "Помилка сервера." }, 500);
    }
    const wrote = this.changeCount() !== before;
    if (wrote) this.meta("dirty", 1);
    if (await this.sql("SELECT id FROM runs").first()) {
      await this.touch();
      if (wrote) {
        await this.syncIndex().catch(() => {});
        this.notify({
          attempt: m.op === "attempt" ? undefined : m.body?.attempt,
          students: m.op === "teacher",
        });
      }
    }
    if (m.op === "erase" && res.ok) await this.archive({ prune: true });
    return res;
  }
  async handle(m, now) {
    const sql = this.sql,
      db = this.db;
    const body = async () => m.body;
    if (m.op === "join") return admission(sql, m.body, now, m.agent);
    if (m.op === "attempt") {
      await this.recordTrap(m.body, now);
      return this.withMessage(
        await this.withCounts(
          m.body,
          await student(sql, m.body, now, db, m.agent),
        ),
      );
    }
    if (m.op === "create")
      return classroom({ sql, owner: m.owner, method: "POST", now, body, db });
    // Only reachable from the room's own namespace (tests); the Worker never
    // sends it.
    if (m.op === "archive") {
      await this.archive();
      return reply({});
    }
    // The rest is the teacher's, for this run only.
    const row = await sql("SELECT owner FROM runs WHERE id=?", m.id).first();
    requireValue(row && row.owner === m.owner, "Не знайдено.", 404);
    // A message to all learners (docs/design.md, Agreed additions): one
    // line, sealed with the run key in the teacher's page, kept until the
    // test ends; every learner's page gets it with its next answer.
    if (m.op === "teacher" && m.body?.action === "message") {
      const run = await sql("SELECT closed FROM runs WHERE id=?", m.id).first();
      requireValue(!run.closed, "Тест уже завершено.");
      this.meta(
        "message",
        JSON.stringify({
          id: crypto.randomUUID(),
          at: now,
          box: m.body.box === null ? null : sealed(m.body.box, 4000),
        }),
      );
      return reply({});
    }
    if (m.op === "teacher") {
      const res = await classroom({
        sql,
        owner: m.owner,
        method: m.method,
        id: m.id,
        now,
        body,
        db,
        attemptId: m.params?.attempt ?? null,
      });
      if (res.ok && m.body?.action === "start" && m.body.scoring)
        this.meta("scoring", JSON.stringify(answerKey(m.body.scoring)));
      if (res.ok && m.body?.action === "close") this.forget("scoring");
      // Taking a late draft changes the answers, so the old grade goes.
      if (res.ok && m.body?.action === "resolve" && m.body.accept === true)
        await sql
          .d1(
            "DELETE FROM reviews WHERE run=? AND attempt=?",
            m.id,
            m.body.attempt,
          )
          .run();
      return res;
    }
    if (m.op === "changes")
      return changes(sql, m.owner, m.id, m.params.after, now, m.params.journal);
    if (m.op === "replay")
      return replayRoute(
        sql,
        m.owner,
        m.id,
        new URLSearchParams(m.params),
        now,
        m.days,
      );
    if (m.op === "erase") return eraseSeats(sql, db, m.id, m.body.seats);
    throw reply({ error: "Не знайдено." }, 404);
  }
  // The teacher's message to all goes along with every answer to a learner
  // who is still working.
  async withMessage(res) {
    const kept = this.meta("message");
    if (!kept || !res.ok || res.headers.get("X-Total-Length") !== null)
      return res;
    const data = await res
      .clone()
      .json()
      .catch(() => null);
    if (!data || !["waiting", "active"].includes(data.state)) return res;
    const message = JSON.parse(kept);
    if (!message.box) return res;
    return reply({ ...data, message: { id: message.id, box: message.box } });
  }
  // Counts for the learner (docs/encryption.md, "Counts for the learner"). On
  // handing in, the page sends its choices for questions with a right answer:
  // option ids and points, and only "answered" for written ones. The room
  // scores them with the answer key the teacher's page gave it at the start.
  // The sealed answers stay as they are; the teacher grades from those.
  async withCounts(body, res) {
    if (!res.ok || body.media) return res;
    const data = await res
      .clone()
      .json()
      .catch(() => null);
    if (data?.state !== "done" || typeof body.token !== "string") return res;
    const a = await this.sql(
      "SELECT a.id,a.assignment,r.data FROM attempts a JOIN runs r ON r.id=a.run WHERE a.writer=? AND a.current=1",
      await digest(clean(body.token)),
    ).first();
    if (!a) return res;
    let row = await this.sql(
      "SELECT counts FROM room_scores WHERE attempt=?",
      a.id,
    ).first();
    const key = this.meta("scoring");
    if (
      !row &&
      key &&
      body.score &&
      typeof body.score === "object" &&
      JSON.parse(a.data).summary
    ) {
      const answers = JSON.parse(key);
      const items = JSON.parse(a.assignment)
        .filter((p) => answers[p.id])
        .map((p) => ({ id: p.id, ...answers[p.id] }));
      const sheet = {};
      for (const q of items) {
        const v = body.score[q.id];
        if (q.type === "written") sheet[q.id] = v ? "answered" : null;
        else if (q.type === "point")
          sheet[q.id] =
            v && Number.isFinite(v.x) && Number.isFinite(v.y)
              ? { x: v.x, y: v.y }
              : null;
        else
          sheet[q.id] = Array.isArray(v)
            ? v.filter((x) => typeof x === "string").slice(0, 50)
            : null;
      }
      const { counts } = score(items, sheet, {});
      await this.sql(
        "INSERT OR IGNORE INTO room_scores VALUES(?,?)",
        a.id,
        JSON.stringify(counts),
      ).run();
      row = { counts: JSON.stringify(counts) };
    }
    if (!row) return res;
    return reply({ ...data, counts: JSON.parse(row.counts) });
  }
  // The agent trap (docs/agents.md, measure 6): the learner's page reports
  // what the game on this device counted since the learner joined. The room
  // keeps the highest numbers per attempt and adds new levels to the
  // site-wide counters in D1.
  async recordTrap(body, now) {
    const t = body.trap;
    if (
      !t ||
      typeof t !== "object" ||
      typeof body.token !== "string" ||
      ![t.opened, t.passed].every(
        (n) => Number.isSafeInteger(n) && n >= 0 && n < 100000,
      )
    )
      return;
    const layer = trapLayers.includes(t.layer) ? t.layer : "other";
    const a = await this.sql(
      "SELECT id FROM attempts WHERE writer=? AND current=1",
      await digest(clean(body.token)),
    ).first();
    if (!a) return;
    const old = await this.sql(
      "SELECT opened,passed FROM trap WHERE attempt=?",
      a.id,
    ).first();
    if (old && old.opened >= t.opened && old.passed >= t.passed) return;
    await this.sql(
      `INSERT INTO trap(attempt,opened,passed,layer,at) VALUES(?,?,?,?,?)
 ON CONFLICT(attempt) DO UPDATE SET opened=max(opened,excluded.opened),passed=max(passed,excluded.passed),layer=excluded.layer,at=excluded.at`,
      a.id,
      t.opened,
      t.passed,
      layer,
      now,
    ).run();
    const more = t.passed - (old?.passed ?? 0);
    if (more > 0)
      await this.sql
        .d1(
          "INSERT INTO trap_stats(day,layer,passed) VALUES(?,?,?) ON CONFLICT(day,layer) DO UPDATE SET passed=passed+excluded.passed",
          new Date(now).toISOString().slice(0, 10),
          layer,
          more,
        )
        .run()
        .catch(() => {});
  }
  // Who has a socket open and when each last sent anything (ping or message).
  presence() {
    const seen = {};
    for (const ws of this.state.getWebSockets(studentTag)) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const a = ws.deserializeAttachment();
      if (!a?.attempt) continue;
      const ping = this.state.getWebSocketAutoResponseTimestamp(ws);
      const last = Math.max(a.last ?? a.since, ping ? ping.getTime() : 0);
      seen[a.attempt] = Math.max(seen[a.attempt] ?? 0, last);
    }
    return { t: "presence", now: Date.now(), seen };
  }
  tellTeachers(message) {
    const text = JSON.stringify(message);
    for (const ws of this.state.getWebSockets(teacherTag)) {
      try {
        ws.send(text);
      } catch {}
    }
  }
  notify(detail = {}) {
    this.tellTeachers({ t: "changed", ...detail });
    if (detail.students)
      for (const ws of this.state.getWebSockets(studentTag)) {
        try {
          ws.send(JSON.stringify({ t: "poke" }));
        } catch {}
      }
  }
  async webSocketMessage(ws, message) {
    const a = ws.deserializeAttachment() ?? {};
    if (typeof message !== "string" || message.length > 300000) return;
    let m;
    try {
      m = JSON.parse(message);
    } catch {
      return;
    }
    if (a.role === teacherTag) {
      if (m?.t === "presence") ws.send(JSON.stringify(this.presence()));
      return;
    }
    if (m?.t !== "request" || !m.body || typeof m.body !== "object") return;
    a.last = Date.now();
    ws.serializeAttachment(a);
    await this.ensure();
    // Pictures are binary and stay on HTTP; the page never asks for them here.
    const res = await this.operation({
      op: "attempt",
      body: { ...m.body, media: undefined },
    });
    const data = await res.json().catch(() => ({}));
    try {
      ws.send(
        JSON.stringify({ t: "reply", id: m.id, status: res.status, data }),
      );
    } catch {}
    this.tellTeachers({ t: "changed", attempt: a.attempt });
  }
  webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, "closed");
    } catch {}
    this.tellTeachers(this.presence());
  }
  webSocketError() {
    this.tellTeachers(this.presence());
  }
}
// Where an agent found the way to the game (docs/agents.md, measure 6).
const trapLayers = ["comment", "hidden", "llms", "button", "mask", "other"];
// The answer key the teacher's page gives the room at the start of a test:
// per question only its type, right option ids, weight and point zone.
function answerKey(input) {
  requireValue(
    input &&
      typeof input === "object" &&
      !Array.isArray(input) &&
      Object.keys(input).length <= 1000 &&
      JSON.stringify(input).length < 300000,
    "Невірний ключ відповідей.",
  );
  const out = {};
  for (const [id, q] of Object.entries(input)) {
    requireValue(
      q &&
        ["single", "multiple", "written", "point", "match", "order"].includes(
          q.type,
        ) &&
        (q.correct ?? []).every((x) => typeof x === "string"),
      "Невірний ключ відповідей.",
    );
    out[id] = {
      type: q.type,
      correct: (q.correct ?? []).slice(0, 50),
      weight: Number(q.weight) > 0 ? Number(q.weight) : 1,
      zone:
        q.zone && ["x", "y", "r"].every((k) => Number.isFinite(q.zone[k]))
          ? {
              x: q.zone.x,
              y: q.zone.y,
              r: q.zone.r,
              aspect: Number(q.zone.aspect) || 1,
            }
          : undefined,
    };
  }
  return out;
}
// The Worker's way into a room. The room's name is the run id.
function roomOf(env, run) {
  return env.ROOMS.get(env.ROOMS.idFromName(run));
}
async function roomOperation(env, run, message) {
  return roomOf(env, run).fetch("https://room/op", {
    method: "POST",
    headers: { "X-Run": run },
    body: JSON.stringify(message),
  });
}
