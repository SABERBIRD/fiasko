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
  if (role === "join") {
    const b = await body();
    const res = await admission(sql, b, now, agent);
    if (b.seat && env.ROOMS) {
      const run = await sql(
        "SELECT id FROM runs WHERE link=?",
        await digest(clean(b.link)),
      ).first();
      await pokeRoom(env, run?.id);
    }
    return res;
  }
  if (role === "attempt") {
    const b = await body();
    const res = await student(sql, b, now, env.DB, agent);
    if (env.ROOMS && !b.media && typeof b.token === "string") {
      const row = await sql(
        "SELECT run FROM attempts WHERE writer=? AND current=1",
        await digest(b.token),
      ).first();
      await pokeRoom(env, row?.run);
    }
    return res;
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
    const hash = clean((await body()).proof, 64).toLowerCase();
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
      now + 28800000,
    ).run();
    return reply({}, 200, cookie(token, 28800));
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
    if (method === "PUT") return storeMedia(sql, owner, id, req, now);
    if (method === "GET") return mediaResponse(sql, owner, id);
  }
  if (kind === "profiles" && !id)
    return profileHistory(sql, env.DB, owner, method, body, now);
  if (kind === "privacy" && !id)
    return privacy(sql, env.DB, owner, method, body, now);
  if (extra[0] === "replay")
    return replayRoute(sql, owner, id, url.searchParams, now);
  if (extra[0] === "changes")
    return changes(
      sql,
      owner,
      id,
      Number(url.searchParams.get("after") ?? 0),
      now,
      Number(url.searchParams.get("journal") ?? 0),
    );
  if (kind === "runs") {
    const res = await classroom({
      sql,
      owner,
      method,
      id,
      now,
      body,
      db: env.DB,
      attemptId: url.searchParams.get("attempt"),
    });
    if (id && method !== "GET") await pokeRoom(env, id, { students: true });
    return res;
  }
  throw reply({ error: "Не знайдено." }, 404);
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
    name === "fiasko" && /^[0-9a-f-]{72}$/.test(token ?? ""),
    "Доступ припинено. Зверніться до вчителя.",
    403,
  );
  const row = await env.DB.prepare(
    "SELECT id,run FROM attempts WHERE writer=? AND current=1",
  )
    .bind(await digest(token))
    .first();
  requireValue(row, "Доступ припинено. Зверніться до вчителя.", 403);
  const headers = new Headers(req.headers);
  headers.set("X-Attempt", row.id);
  return env.ROOMS.get(env.ROOMS.idFromName(row.run)).fetch(
    "https://room/student",
    { headers },
  );
}
async function teacherSocket(req, env, url) {
  socketCheck(req, env, url);
  const id = url.pathname.split("/")[4];
  const key = await digest(
    req.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-teacher=([^;]+)/)?.[1] ||
      "",
  );
  const run = await env.DB.prepare(
    "SELECT r.id FROM sessions s JOIN runs r ON r.owner=s.owner WHERE s.digest=? AND s.expires>? AND r.id=?",
  )
    .bind(key, Date.now(), id)
    .first();
  requireValue(run, "Увійдіть до кабінету.", 401);
  return env.ROOMS.get(env.ROOMS.idFromName(run.id)).fetch(
    "https://room/teacher",
    { headers: req.headers },
  );
}
export default {
  async scheduled(event, env) {
    await expireHistory(env.DB, event.scheduledTime);
  },
  async fetch(req, env) {
    const url = new URL(req.url);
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
