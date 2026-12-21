// The teacher's "server", now in the teacher's own browser
// (docs/local-first.md). These are the routes the Worker used to serve under
// /api/teacher/, unchanged in what they check and store; only the place moved.
// env is made by local/env.js: DB (the teacher's records), FILES (sealed
// pictures and finished runs) and ROOMS (one class room per run).
const robots = {};
const owner = "pilot";
const reply = (data, status = 200, headers = {}) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
const agentMessage = "Цей тест не можна проходити через ШІ-агента.";
async function refuseAgent(sql, run, seat, now) {
  await sql(
    "INSERT INTO agent_marks(run,seat,at) SELECT ?,?,? WHERE (SELECT count(*) FROM agent_marks WHERE run=?)<50",
    run,
    seat,
    now,
    run,
  ).run();
  throw reply({ error: agentMessage }, 403);
}
function requireValue(
  value,
  message = "Перевірте введені дані.",
  status = 400,
) {
  if (!value) throw reply({ error: message }, status);
}
function clean(s, max = 150) {
  requireValue(typeof s === "string" && s.trim() && s.length <= max);
  return s.trim().normalize();
}
async function digest(value) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
// Sealed documents: questions, classes, tests and settings. Revisions catch
// two tabs changing the same record. Several writes are all applied or none.
const docKinds = ["questions", "classes", "tests", "settings"];
async function docs(sql, db, method, body, now) {
  if (method === "GET")
    return reply(
      (
        await sql(
          "SELECT kind,id,data,revision,created,updated FROM docs WHERE owner=? AND archived=0 ORDER BY created,rowid",
          owner,
        ).all()
      ).results.map((d) => ({ ...d, data: JSON.parse(d.data) })),
    );
  requireValue(method === "POST", "Дія недоступна.", 405);
  const { writes } = await body();
  requireValue(
    Array.isArray(writes) && writes.length && writes.length <= 500,
    "Від 1 до 500 змін за раз.",
  );
  const seen = new Set();
  const commands = [];
  for (const w of writes) {
    requireValue(
      w &&
        docKinds.includes(w.kind) &&
        typeof w.id === "string" &&
        idPattern.test(w.id) &&
        Number.isInteger(w.revision) &&
        w.revision >= 0,
    );
    const key = w.kind + "/" + w.id;
    requireValue(!seen.has(key));
    seen.add(key);
    if (w.archived === true) {
      requireValue(w.revision > 0);
      commands.push(
        sql(
          "UPDATE docs SET archived=1,updated=?,revision=revision+1 WHERE owner=? AND kind=? AND id=? AND revision=? AND archived=0",
          now,
          owner,
          w.kind,
          w.id,
          w.revision,
        ),
      );
    } else {
      const data = JSON.stringify(sealed(w.data, 400000));
      commands.push(
        w.revision === 0
          ? sql(
              "INSERT OR IGNORE INTO docs(owner,kind,id,data,created,updated) VALUES(?,?,?,?,?,?)",
              owner,
              w.kind,
              w.id,
              data,
              now,
              now,
            )
          : sql(
              "UPDATE docs SET data=?,updated=?,revision=revision+1 WHERE owner=? AND kind=? AND id=? AND revision=? AND archived=0",
              data,
              now,
              owner,
              w.kind,
              w.id,
              w.revision,
            ),
      );
    }
    commands.push(
      sql("INSERT INTO doc_guard(ok) SELECT CASE WHEN changes()=1 THEN 1 END"),
    );
  }
  commands.push(sql("DELETE FROM doc_guard"));
  try {
    await db.batch(commands);
  } catch {
    throw reply({ error: "Дані змінилися. Оновіть сторінку." }, 409);
  }
  return reply({
    revisions: writes.map((w) => (w.archived ? null : w.revision + 1)),
  });
}
// One teacher request: path is what follows /api/teacher/ (with any query).
async function teacherApi(env, path, method = "GET", payload, bytes) {
  const url = new URL("https://local/api/teacher/" + path);
  const sql = (query, ...args) => env.DB.prepare(query).bind(...args);
  const now = Date.now();
  const [kind, id, ...extra] = url.pathname.split("/").slice(3);
  const body = async () => {
    requireValue(payload && typeof payload === "object");
    return payload;
  };
  try {
    requireValue(
      !extra.length ||
        (kind === "runs" &&
          id &&
          method === "GET" &&
          extra.length === 1 &&
          ["changes", "replay"].includes(extra[0])),
      "Не знайдено.",
      404,
    );
    if (kind === "docs" && !id)
      return await docs(sql, env.DB, method, body, now);
    if (kind === "media" && id) {
      if (method === "PUT")
        return await storeMedia(
          env.FILES,
          sql,
          owner,
          id,
          { arrayBuffer: async () => bytes },
          now,
        );
      if (method === "GET") return await mediaResponse(env.FILES, owner, id);
    }
    if (kind === "profiles" && !id)
      return await profileHistory(sql, env.DB, owner, method, body, now);
    if (kind === "privacy" && !id)
      return await privacy(env, sql, owner, method, body, now);
    if (kind === "runs" && !id && method === "GET") return await runList(sql);
    // The agent trap: counts from this teacher's learners for the last 30
    // days (docs/agents.md, measure 6), kept by the class rooms.
    if (kind === "trap" && !id && method === "GET")
      return reply(
        (
          await sql(
            "SELECT layer,sum(opens) AS opens,sum(passed) AS passed FROM trap_stats WHERE day>=? GROUP BY layer",
            new Date(now - 30 * 86400000).toISOString().slice(0, 10),
          ).all()
        ).results,
      );
    if (kind === "runs" && !id && method === "POST") {
      const b = await body();
      const run = opaque(b.id);
      requireValue(
        !(await sql("SELECT id FROM run_index WHERE id=?", run).first()),
        "Проведення вже існує.",
        409,
      );
      return await roomOperation(env, run, { op: "create", owner, body: b });
    }
    if (kind === "runs" && id) {
      requireValue(
        await sql(
          "SELECT id FROM run_index WHERE id=? AND owner=?",
          id,
          owner,
        ).first(),
        "Не знайдено.",
        404,
      );
      const params = Object.fromEntries(url.searchParams);
      let message;
      if (extra[0] === "replay") {
        const days =
          (await sql("SELECT days FROM privacy WHERE owner=?", owner).first())
            ?.days ?? 30;
        message = { op: "replay", params, days };
      } else if (extra[0] === "changes")
        message = {
          op: "changes",
          params: {
            after: Number(params.after ?? 0),
            journal: Number(params.journal ?? 0),
          },
        };
      else if (method === "PATCH") {
        const b = await body();
        // Points and grade: a small sealed record, separate from the run.
        if (b.action === "review") {
          requireValue(typeof b.attempt === "string" && b.attempt.length <= 64);
          const box = JSON.stringify(sealed(b.review, 100000));
          await sql(
            "INSERT INTO reviews VALUES(?,?,?,?,?) ON CONFLICT(run,attempt) DO UPDATE SET box=excluded.box,updated=excluded.updated",
            id,
            b.attempt,
            owner,
            box,
            now,
          ).run();
          env.changed?.();
          return reply({});
        }
        message = { op: "teacher", method, body: b };
      } else message = { op: "teacher", method, params };
      const res = await roomOperation(env, id, { ...message, owner, id });
      if (
        !res.ok ||
        !(
          message.op === "changes" ||
          (message.op === "teacher" && method === "GET")
        )
      )
        return res;
      // The room does not keep grades; add them from the teacher's records.
      const data = await res.json();
      const reviews = new Map(
        (
          await sql("SELECT attempt,box FROM reviews WHERE run=?", id).all()
        ).results.map((r) => [r.attempt, JSON.parse(r.box)]),
      );
      for (const a of data.attempts ?? []) a.review = reviews.get(a.id) ?? null;
      return reply(data);
    }
    throw reply({ error: "Не знайдено." }, 404);
  } catch (e) {
    if (e instanceof Response) return e;
    console.error(e);
    return reply({ error: "Помилка на цьому пристрої." }, 500);
  }
}
async function runList(sql) {
  const rows = (
    await sql(
      `SELECT r.id,r.created,r.started,r.closed,r.extra,r.teacher,r.minutes,r.submitted,r.joined,r.seats,
 (SELECT count(*) FROM reviews v WHERE v.run=r.id) AS reviewed
 FROM run_index r WHERE r.owner=? ORDER BY r.created DESC`,
      owner,
    ).all()
  ).results;
  return reply(rows.map((r) => ({ ...r, teacher: JSON.parse(r.teacher) })));
}
