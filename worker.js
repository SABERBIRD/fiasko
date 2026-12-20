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
function unique(items) {
  requireValue(
    new Set(items.map((x) => x.toLowerCase())).size === items.length,
    "Повторювані значення. Уточніть підписи або варіанти.",
  );
}
function weight(n) {
  requireValue(Number.isFinite(n) && n > 0, "Вага має бути додатною.");
  return n;
}
function validate(kind, b, previous) {
  if (kind === "classes") {
    requireValue(Array.isArray(b.students) && b.students.length <= 500);
    const students = b.students.map((s) => {
      requireValue(
        s && (!s.id || previous?.students.some((old) => old.id === s.id)),
      );
      return {
        id: s.id || crypto.randomUUID(),
        name: clean(s.name),
        label: clean(s.label),
        archived: s.archived === true,
      };
    });
    unique(students.map((s) => s.id));
    unique(students.filter((s) => !s.archived).map((s) => s.label));
    requireValue(
      !previous ||
        previous.students.every((old) => students.some((s) => s.id === old.id)),
      "Перенесіть учня до архіву.",
    );
    return { name: clean(b.name), students };
  }
  const { type, correct } = b;
  requireValue(
    ["single", "multiple", "written"].includes(type) &&
      Array.isArray(b.options) &&
      Array.isArray(correct) &&
      Array.isArray(b.tags) &&
      Array.isArray(b.folder) &&
      b.folder.length,
  );
  const options = b.options.map((o) => ({
    id: clean(o?.id),
    text: clean(o?.text, 2000),
    ...mediaFields(o),
  }));
  requireValue(
    mediaRefs([{ media: b.media, options }]).length <= 8,
    "До 8 різних зображень на питання.",
  );
  unique(options.map((o) => o.id));
  unique(options.map((o) => o.text));
  requireValue(correct.every((id) => options.some((o) => o.id === id)));
  unique(correct);
  requireValue(
    type === "written"
      ? !options.length && !correct.length
      : options.length >= 2 &&
          (type === "single" ? correct.length === 1 : correct.length >= 2),
    "Перевірте варіанти та кількість правильних відповідей.",
  );
  const tags = b.tags.map((t) => clean(t));
  unique(tags);
  const question = {
    type,
    options,
    correct,
    tags,
    folder: b.folder.map((t) => clean(t)),
    prompt: clean(b.prompt, 10000),
    weight: weight(b.weight ?? 1),
    ...mediaFields(b),
  };
  requireValue(JSON.stringify(question).length <= 250000, "Завелике питання.");
  return question;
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
        (role === "teacher" &&
        kind === "questions" &&
        ["POST", "PUT"].includes(method)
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
  if (kind === "media" && method === "GET")
    return imageResponse(sql, owner, id);
  if (kind === "profiles" && !id)
    return profileHistory(sql, env.DB, owner, method, body, now);
  if (extra[0] === "replay")
    return replayRoute(sql, owner, id, url.searchParams, now);
  if (extra.length)
    return changes(
      sql,
      owner,
      id,
      Number(url.searchParams.get("after") ?? 0),
      now,
    );
  if (kind === "vault" && !id) return vault(sql, owner, method, body, now);
  if (kind === "privacy" && !id)
    return privacy(sql, env.DB, owner, method, body, now);
  if (kind === "runs" && id && method !== "GET") {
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
    await pokeRoom(env, id, { students: true });
    return res;
  }
  if (kind === "runs")
    return classroom({
      sql,
      owner,
      method,
      id,
      now,
      body,
      db: env.DB,
      attemptId: url.searchParams.get("attempt"),
    });
  if (kind === "session" && !id) {
    if (method === "GET") return reply({});
    if (method === "DELETE") {
      await sql("DELETE FROM sessions WHERE digest=?", key).run();
      return reply({}, 200, cookie("", 0));
    }
  }
  requireValue(
    ["questions", "classes", "tests", "snapshots"].includes(kind),
    "Не знайдено.",
    404,
  );
  const table = ["tests", "snapshots"].includes(kind) ? "authoring" : "records";
  const scope = "owner=? AND kind=? AND archived=0";
  const unpack = ({ data, ...meta }) => ({ ...JSON.parse(data), ...meta });
  const select =
    "SELECT id,data,created,updated,revision FROM " + table + " WHERE " + scope;

  async function bank() {
    return (
      await sql(
        "SELECT id,data,created,updated,revision FROM records WHERE owner=? AND kind='questions' AND archived=0 ORDER BY created,rowid",
        owner,
      ).all()
    ).results.map(unpack);
  }
  if (kind === "questions" && method === "POST" && id === "preview")
    return reply(await previewImport(await body()));
  if (kind === "questions" && method === "POST" && id === "import") {
    const b = await body();
    requireValue(
      [1, 2].includes(b.version) &&
        Array.isArray(b.questions) &&
        b.questions.length,
    );
    const rows = b.questions.map((q) => {
      requireValue(q);
      return { id: crypto.randomUUID(), data: validate(kind, q) };
    });
    const questions = rows.map((r) => r.data);
    requireValue(b.version === 2 || !mediaRefs(questions).length);
    const records = JSON.stringify(rows);
    requireValue(
      new TextEncoder().encode(records).length <= 1800000,
      "Імпортуйте питання меншими групами.",
    );
    const writes = await mediaWrites(sql, owner, questions, b.assets, true);
    await env.DB.batch([
      ...writes,
      sql(
        "INSERT INTO records(owner,kind,id,data,created,updated) SELECT ?,?,json_extract(value,'$.id'),json_extract(value,'$.data'),?,? FROM json_each(?)",
        owner,
        kind,
        now,
        now,
        records,
      ),
    ]);
    return reply({ count: rows.length }, 201);
  }
  if (kind === "snapshots") {
    if (!id && method === "GET")
      return reply(
        (
          await sql(
            "SELECT id,created,json_extract(data,'$.test.name') AS name FROM authoring WHERE owner=? AND kind='snapshots' ORDER BY created DESC",
            owner,
          ).all()
        ).results,
      );
    if (!id && method === "POST") {
      const b = await body();
      requireValue(typeof b.testId === "string");
      const row = await sql(
        select + " AND id=?",
        owner,
        "tests",
        b.testId,
      ).first();
      requireValue(row, "Тест недоступний.", 404);
      requireValue(row.revision === b.revision, "Оновіть тест.", 409);
      const data = JSON.stringify(freezeTest(unpack(row), await bank()));
      requireValue(
        new TextEncoder().encode(data).length < 1900000,
        "Зменште розмір пулів.",
      );
      const newId = crypto.randomUUID();
      await sql(
        "INSERT INTO authoring(owner,kind,id,data,created,updated) VALUES(?,?,?,?,?,?)",
        owner,
        kind,
        newId,
        data,
        now,
        now,
      ).run();
      return reply({ id: newId }, 201);
    }
    requireValue(method === "GET", "Знімок незмінний.", 405);
  }
  async function persist(statement, b, data) {
    if (kind !== "questions" || !data) return statement.run();
    const writes = await mediaWrites(sql, owner, [data], b.assets);
    return (await env.DB.batch([...writes, statement])).at(-1);
  }
  async function checked(b, previous) {
    return kind === "tests"
      ? template(b, await bank())
      : validate(kind, b, previous);
  }
  if (!id && method === "GET")
    return reply(
      (
        await sql(select + " ORDER BY created DESC", owner, kind).all()
      ).results.map(unpack),
    );
  if (!id && method === "POST") {
    const b = await body(),
      data = await checked(b);
    const newId = crypto.randomUUID();
    await persist(
      sql(
        "INSERT INTO " +
          table +
          "(owner,kind,id,data,created,updated) VALUES(?,?,?,?,?,?)",
        owner,
        kind,
        newId,
        JSON.stringify(data),
        now,
        now,
      ),
      b,
      data,
    );
    return reply({ id: newId }, 201);
  }
  const conflict = "Дані змінилися. Оновіть сторінку.";
  if (kind === "questions" && id === "weights" && method === "PATCH") {
    const b = await body();
    requireValue(
      Array.isArray(b.ids) &&
        b.ids.length &&
        b.ids.every((x) => typeof x === "string"),
    );
    unique(b.ids);
    const ids = JSON.stringify(b.ids);
    const matches = scope + " AND id IN (SELECT value FROM json_each(?))";
    const res = await sql(
      `UPDATE records SET data=json_set(data,'$.weight',?),revision=revision+1,updated=? WHERE ${matches} AND (SELECT count(*) FROM records WHERE ${matches})=?`,
      weight(b.weight),
      now,
      owner,
      kind,
      ids,
      owner,
      kind,
      ids,
      b.ids.length,
    ).run();
    requireValue(res.meta.changes === b.ids.length, conflict, 409);
    return reply({ count: b.ids.length });
  }
  requireValue(id, "Не знайдено.", 404);
  const row = await sql(select + " AND id=?", owner, kind, id).first();
  requireValue(row, "Не знайдено.", 404);
  if (method === "GET") return reply(unpack(row));
  requireValue(["PUT", "DELETE"].includes(method), "Дія недоступна.", 405);
  const b = await body();
  requireValue(b.revision === row.revision, conflict, 409);
  const archive = method === "DELETE";
  const data = archive
    ? row.data
    : JSON.stringify(await checked(b, unpack(row)));
  const result = await persist(
    sql(
      "UPDATE " +
        table +
        " SET data=?,archived=?,updated=?,revision=revision+1 WHERE " +
        scope +
        " AND id=? AND revision=?",
      data,
      +archive,
      now,
      owner,
      kind,
      id,
      row.revision,
    ),
    b,
    archive ? null : JSON.parse(data),
  );
  requireValue(result.meta.changes, conflict, 409);
  return reply({});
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
