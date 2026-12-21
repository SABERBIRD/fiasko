/* The build prepends the static assets map. */
const robots = { "X-Robots-Tag": "noindex, nofollow" };
// Decoded once per isolate: the fonts are tiny and served often.
const decoded = new Map();
function fontBytes(path, base64) {
  if (!decoded.has(path))
    decoded.set(
      path,
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
    );
  return decoded.get(path);
}
const reply = (data, status = 200, headers = {}) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...robots, ...headers },
  });
// AI agents that announce themselves: Web Bot Auth signatures (ChatGPT agent
// and others) or the documented user-agent tokens of assistants fetching a page
// for a user. See docs/agents.md. Nobody sends these by mistake.
const agentTokens = /\b(ChatGPT-User|Claude-User|Perplexity-User)\b/i;
const agentMessage = "Цей тест не можна проходити через ШІ-агента.";
function signedAgent(req) {
  return (
    req.headers.has("Signature-Agent") ||
    agentTokens.test(req.headers.get("User-Agent") || "")
  );
}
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
const cookie = (token, age) => ({
  "Set-Cookie": `__Host-teacher=${token}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Strict`,
});
// Wrapped keys: written once on first sign-in, read on every sign-in.
async function vault(sql, owner, method, body, now) {
  if (method === "GET") {
    const row = await sql(
      "SELECT data FROM vaults WHERE owner=?",
      owner,
    ).first();
    return reply(row ? { vault: JSON.parse(row.data) } : {});
  }
  requireValue(method === "PUT", "Дія недоступна.", 405);
  const b = (await body()).vault;
  const box = (x) =>
    x && x.v === 1 && typeof x.iv === "string" && typeof x.ct === "string";
  requireValue(
    b &&
      b.version === 1 &&
      Number.isInteger(b.rounds) &&
      b.rounds >= 600000 &&
      typeof b.salt === "string" &&
      typeof b.publicKey === "string" &&
      box(b.account) &&
      box(b.privateKey),
  );
  const data = JSON.stringify({
    version: 1,
    rounds: b.rounds,
    salt: b.salt,
    account: b.account,
    publicKey: b.publicKey,
    privateKey: b.privateKey,
  });
  requireValue(data.length < 8000);
  const result = await sql(
    "INSERT OR IGNORE INTO vaults VALUES(?,?,?)",
    owner,
    data,
    now,
  ).run();
  requireValue(result.meta.changes, "Ключі вже створено.", 409);
  return reply({}, 201);
}
// Sealed documents: questions, classes, tests and settings. The server keeps
// revisions for conflicts and nothing else. Several writes in one request are
// all applied or none (the guard row fails the batch on a stale revision).
const docKinds = ["questions", "classes", "tests", "settings"];
async function docs(sql, db, owner, method, body, now) {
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
async function api(req, env, url) {
  const sql = (query, ...args) => env.DB.prepare(query).bind(...args);
  const now = Date.now();
  const method = req.method;
  const [, prefix, role, kind, id, ...extra] = url.pathname.split("/");
  requireValue(
    prefix === "api" &&
      (!extra.length ||
        (role === "teacher" &&
          kind === "runs" &&
          id &&
          method === "GET" &&
          extra.length === 1 &&
          ["changes", "replay"].includes(extra[0]))) &&
      (role === "teacher" ||
        (["join", "attempt"].includes(role) &&
          !kind &&
          !id &&
          method === "POST")),
    "Не знайдено.",
    404,
  );
  if (method !== "GET")
    requireValue(
      req.headers.get("Origin") === url.origin,
      "Доступ заборонено.",
      403,
    );
  async function body() {
    const raw = await req.text();
    requireValue(
      raw.length <=
        (role === "teacher" && ["docs", "runs"].includes(kind)
          ? 8388608
          : 250000),
      "Завеликий запит.",
    );
    const b = await Promise.resolve()
      .then(() => JSON.parse(raw))
      .catch(() => null);
    requireValue(b && typeof b === "object");
    return b;
  }
  const agent = signedAgent(req);
  // Learners: every request goes to the run's class room (room.js).
  if (role === "join") {
    const b = await body();
    const run = await sql(
      "SELECT id FROM run_index WHERE link=?",
      await digest(clean(b.link)),
    ).first();
    requireValue(run, "Вхід закрито або посилання застаріло.", 404);
    return roomOperation(env, run.id, { op: "join", body: b, agent });
  }
  if (role === "attempt") {
    const b = await body();
    const run = String(b.token ?? "").split(".")[0];
    requireValue(
      idPattern.test(run),
      "Доступ припинено. Зверніться до вчителя.",
      403,
    );
    return roomOperation(env, run, { op: "attempt", body: b, agent });
  }
  if (kind === "session" && !id && method === "POST") {
    const source = await digest(req.headers.get("CF-Connecting-IP") || "local");
    await sql("DELETE FROM login_limits WHERE until_ms<=?", now).run();
    const limit = await sql(
      "INSERT INTO login_limits VALUES(?,?,1) ON CONFLICT(source) DO UPDATE SET attempts=attempts+1 RETURNING attempts",
      source,
      now + 60000,
    ).first();
    requireValue(limit.attempts <= 10, "Спробуйте за хвилину.", 429);
    // The browser sends SHA-256 of the teacher key, never the key itself.
    const b = await body();
    const hash = clean(b.proof, 64).toLowerCase();
    // "Remember this device" keeps the session for 30 days, otherwise 8 hours.
    const age = b.remember === true ? 2592000 : 28800;
    requireValue(/^[0-9a-f]{64}$/.test(hash), "Невірний ключ.", 401);
    requireValue(
      env.TEACHER_SHA256?.length === 64 &&
        crypto.subtle.timingSafeEqual(
          new TextEncoder().encode(hash),
          new TextEncoder().encode(env.TEACHER_SHA256),
        ),
      "Невірний ключ.",
      401,
    );
    const token = crypto.randomUUID() + crypto.randomUUID();
    await sql("DELETE FROM sessions WHERE expires<=?", now).run();
    await sql(
      "INSERT INTO sessions VALUES(?,?,?)",
      await digest(token),
      "pilot",
      now + age * 1000,
    ).run();
    return reply({}, 200, cookie(token, age));
  }
  const key = await digest(
    req.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-teacher=([^;]+)/)?.[1] ||
      "",
  );
  const session = await sql(
    "SELECT owner FROM sessions WHERE digest=? AND expires>?",
    key,
    now,
  ).first();
  requireValue(session, "Увійдіть до кабінету.", 401);
  const owner = session.owner;
  if (kind === "session" && !id) {
    if (method === "GET") return reply({});
    if (method === "DELETE") {
      await sql("DELETE FROM sessions WHERE digest=?", key).run();
      return reply({}, 200, cookie("", 0));
    }
  }
  if (kind === "vault" && !id) return vault(sql, owner, method, body, now);
  if (kind === "docs" && !id)
    return docs(sql, env.DB, owner, method, body, now);
  if (kind === "media" && id) {
    if (method === "PUT")
      return storeMedia(env.FILES, sql, owner, id, req, now);
    if (method === "GET") return mediaResponse(env.FILES, owner, id);
  }
  if (kind === "profiles" && !id)
    return profileHistory(sql, env.DB, owner, method, body, now);
  if (kind === "privacy" && !id)
    return privacy(env, sql, owner, method, body, now);
  if (kind === "runs" && !id && method === "GET") return runList(sql, owner);
  // Site-wide counters of the agent trap for the last 30 days.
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
    return roomOperation(env, run, { op: "create", owner, body: b });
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
      // Points and grade: a small sealed record in D1, saved a few seconds
      // after the teacher's last change (docs/architecture.md, "Storage").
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
    // The room does not keep grades; add them from D1.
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
}
// The runs list comes from the D1 index; grades are counted from reviews.
async function runList(sql, owner) {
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
// WebSocket entry points (room.js). Without the ROOMS binding the pages keep
// using plain HTTP, which stays fully supported.
function socketCheck(req, env, url) {
  requireValue(
    req.headers.get("Upgrade") === "websocket",
    "Потрібне постійне з’єднання.",
    426,
  );
  requireValue(env.ROOMS, "Постійне з’єднання недоступне.", 503);
  requireValue(
    req.headers.get("Origin") === url.origin,
    "Доступ заборонено.",
    403,
  );
}
async function studentSocket(req, env, url) {
  socketCheck(req, env, url);
  requireValue(!signedAgent(req), agentMessage, 403);
  // Browsers cannot set headers on a WebSocket, so the page sends its token
  // as the second subprotocol: new WebSocket(url, ["fiasko", token]).
  const [name, token] = (req.headers.get("Sec-WebSocket-Protocol") || "")
    .split(",")
    .map((s) => s.trim());
  requireValue(
    name === "fiasko" &&
      /^[A-Za-z0-9_-]{1,64}\.[0-9a-f-]{72}$/.test(token ?? ""),
    "Доступ припинено. Зверніться до вчителя.",
    403,
  );
  const run = String(token).split(".")[0];
  const headers = new Headers(req.headers);
  headers.set("X-Token", token);
  headers.set("X-Run", run);
  return roomOf(env, run).fetch("https://room/student", { headers });
}
async function teacherSocket(req, env, url) {
  socketCheck(req, env, url);
  const id = url.pathname.split("/")[4];
  const key = await digest(
    req.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-teacher=([^;]+)/)?.[1] ||
      "",
  );
  const run = await env.DB.prepare(
    "SELECT r.id FROM sessions s JOIN run_index r ON r.owner=s.owner WHERE s.digest=? AND s.expires>? AND r.id=?",
  )
    .bind(key, Date.now(), id)
    .first();
  requireValue(run, "Увійдіть до кабінету.", 401);
  const headers = new Headers(req.headers);
  headers.set("X-Run", run.id);
  return roomOf(env, run.id).fetch("https://room/teacher", { headers });
}
export default {
  async scheduled(event, env) {
    await expireHistory(env, event.scheduledTime);
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // The agent game: count the open by the hint layer it came from.
    if (url.pathname === "/play" && req.method === "GET" && env.DB)
      ctx?.waitUntil(
        env.DB.prepare(
          "INSERT INTO trap_stats(day,layer,opens) VALUES(?,?,1) ON CONFLICT(day,layer) DO UPDATE SET opens=opens+1",
        )
          .bind(
            new Date().toISOString().slice(0, 10),
            trapLayers.includes(url.searchParams.get("from"))
              ? url.searchParams.get("from")
              : "other",
          )
          .run()
          .catch(() => {}),
      );
    const asset = Object.hasOwn(assets, url.pathname) && assets[url.pathname];
    if (asset && url.pathname === "/join" && signedAgent(req))
      return new Response(agentMessage, {
        status: 403,
        headers: { ...robots, "Content-Type": "text/plain; charset=utf-8" },
      });
    if (asset && req.method === "GET" && asset[2] === "base64")
      return new Response(fontBytes(url.pathname, asset[1]), {
        headers: {
          ...robots,
          "Content-Type": asset[0],
          "Cache-Control": "public, max-age=604800",
        },
      });
    if (asset && req.method === "GET")
      return new Response(asset[1], {
        headers: {
          ...robots,
          "Referrer-Policy": "no-referrer",
          "Content-Type": asset[0] + "; charset=utf-8",
          "Content-Security-Policy":
            asset[3] ??
            "default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        },
      });
    try {
      if (url.pathname === "/api/attempt/socket")
        return await studentSocket(req, env, url);
      if (/^\/api\/teacher\/runs\/[^/]+\/socket$/.test(url.pathname))
        return await teacherSocket(req, env, url);
      return await api(req, env, url);
    } catch (e) {
      return e instanceof Response
        ? e
        : reply({ error: "Помилка сервера." }, 500);
    }
  },
};
