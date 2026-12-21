/* The build prepends the static assets map. */
// Since 21 December 2026 the class runs on the teacher's own device
// (docs/local-first.md). Cloudflare serves the site's files itself (dist/site,
// not counted in the daily limit, see site.js). The Worker serves only /join
// and /play, introduces learners' pages to the teacher's page (meet.js) and
// hands out connection settings.
const robots = { "X-Robots-Tag": "noindex, nofollow" };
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
// Where an agent found the way to the game (docs/agents.md, measure 6).
const trapLayers = ["comment", "hidden", "llms", "button", "mask", "other"];
// Connection settings for WebRTC: Cloudflare's STUN, and its TURN relay when
// the owner has set TURN_KEY_ID and TURN_KEY_TOKEN (free up to 1,000 GB a
// month). Without TURN, learners whose network blocks a direct connection
// keep talking through the meeting point.
let iceCache = { until: 0, servers: null };
async function iceServers(env) {
  const stun = [{ urls: "stun:stun.cloudflare.com:3478" }];
  if (!env.TURN_KEY_ID || !env.TURN_KEY_TOKEN) return stun;
  if (iceCache.until > Date.now()) return iceCache.servers;
  try {
    const res = await fetch(
      "https://rtc.live.cloudflare.com/v1/turn/keys/" +
        env.TURN_KEY_ID +
        "/credentials/generate-ice-servers",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.TURN_KEY_TOKEN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl: 86400 }),
      },
    );
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.iceServers)) return stun;
    iceCache = { until: Date.now() + 3600000, servers: data.iceServers };
    return data.iceServers;
  } catch {
    return stun;
  }
}
// The shared free limit (docs/architecture.md, «The shared free limit»): one
// row written every 15 minutes from Cloudflare's analytics. The Workers free
// plan allows 100,000 requests a day for the whole account, reset at 00:00
// UTC. From 80% teachers are warned before opening a class; from 95% new
// classes are not opened, so the rest is left for classes already running.
const dailyLimit = 100000;
let usageCache = { until: 0, value: null };
async function usage(env) {
  if (usageCache.until > Date.now()) return usageCache.value;
  const now = Date.now();
  const midnight = new Date(now);
  midnight.setUTCHours(24, 0, 0, 0);
  let value = { known: false, percent: 0, reset: midnight.getTime() };
  try {
    const row = env.DB
      ? await env.DB.prepare(
          "SELECT day,requests,read_at FROM usage WHERE id=1",
        ).first()
      : null;
    const today = new Date(now).toISOString().slice(0, 10);
    // Analytics older than 3 hours say nothing reliable about now.
    if (row && now - row.read_at < 3 * 3600000)
      value = {
        known: true,
        percent:
          row.day === today
            ? Math.min(100, Math.round((row.requests / dailyLimit) * 100))
            : 0,
        reset: value.reset,
        read: row.read_at,
      };
  } catch {}
  usageCache = { until: Date.now() + 60000, value };
  return value;
}
// Use, errors and feedback (docs/architecture.md, «Use, errors and
// feedback»): numbers by day from teachers' pages, once a day, and what people
// write in the feedback window. Never who, never at what time.
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const shortText = (v, n) =>
  typeof v === "string" && v.length > 0 && v.length <= n;
const countOk = (n) => Number.isInteger(n) && n > 0 && n <= 100000;
async function recordStats(env, body) {
  const days = body?.days;
  if (!env.DB || !days || typeof days !== "object") return;
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const oldest = new Date(now - 30 * 86400000).toISOString().slice(0, 10);
  const statements = [];
  for (const [day, d] of Object.entries(days).slice(0, 14)) {
    if (!dayPattern.test(day) || day > today || day < oldest || !d) continue;
    for (const [name, n] of Object.entries(d.use ?? {}).slice(0, 300))
      if (shortText(name, 80) && countOk(n))
        statements.push(
          env.DB.prepare(
            "INSERT INTO stats(day,name,count) VALUES(?,?,?) ON CONFLICT(day,name) DO UPDATE SET count=count+excluded.count",
          ).bind(day, name, n),
        );
    for (const e of (Array.isArray(d.errors) ? d.errors : []).slice(0, 50))
      if (
        Array.isArray(e) &&
        shortText(e[0], 80) &&
        shortText(e[1], 160) &&
        shortText(e[2], 40) &&
        countOk(e[3])
      )
        statements.push(
          env.DB.prepare(
            "INSERT INTO errors(day,place,message,browser,count) VALUES(?,?,?,?,?) ON CONFLICT(day,place,message,browser) DO UPDATE SET count=count+excluded.count",
          ).bind(day, e[0], e[1], e[2], e[3]),
        );
  }
  if (statements.length) await env.DB.batch(statements.slice(0, 400));
}
const back = (location) =>
  new Response(null, {
    status: 303,
    headers: { ...robots, Location: location },
  });
async function feedback(req, env, url) {
  if (req.headers.get("Origin") !== url.origin)
    return reply({ error: "Доступ заборонено." }, 403);
  let form;
  try {
    form = await req.formData();
  } catch {
    return back("/feedback");
  }
  const text = String(form.get("text") ?? "")
    .trim()
    .slice(0, 2000);
  if (!text) return back("/feedback");
  const email = String(form.get("email") ?? "")
    .trim()
    .slice(0, 200);
  // A field only programs fill in, or an agent that says what it is: thanked
  // like anyone, kept nowhere.
  if (form.get("website") || signedAgent(req) || !env.DB)
    return back("/thanks");
  const day = new Date().toISOString().slice(0, 10);
  const { n } = await env.DB.prepare(
    "SELECT count(*) AS n FROM feedback WHERE day=?",
  )
    .bind(day)
    .first();
  // At most 200 a day, so nobody can fill the database.
  if (n < 200)
    await env.DB.prepare("INSERT INTO feedback(day,text,email) VALUES(?,?,?)")
      .bind(day, text, /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "")
      .run();
  return back("/thanks");
}
// The home page has no scripts (docs/agents.md, measure 1), so the bar is a
// picture drawn here, in the device's light or dark colours.
function usageSvg(u) {
  const time = new Intl.DateTimeFormat("uk-UA", {
    timeZone: "Europe/Kyiv",
    hour: "2-digit",
    minute: "2-digit",
  }).format(u.reset);
  const state = !u.known
    ? "unknown"
    : u.percent >= 95
      ? "out"
      : u.percent >= 80
        ? "low"
        : "ok";
  const head = {
    unknown: "Дані про ліміт ще збираються",
    ok: "Сьогодні всі вчителі разом використали " + u.percent + "%",
    low: "Сьогодні всі вчителі разом використали " + u.percent + "%",
    out: "Спільний ліміт на сьогодні вичерпано",
  }[state];
  const line = {
    unknown: "Ліміт оновлюється щоночі о " + time + ".",
    ok: "Ліміт оновлюється щоночі о " + time + ".",
    low: "Ліміту лишилось мало. Він оновиться о " + time + ".",
    out: "Новий клас можна відкрити після " + time + ".",
  }[state];
  const on = u.known ? Math.round(u.percent / 5) : 0;
  const cells = Array.from(
    { length: 20 },
    (_, i) =>
      '<rect x="' +
      (6 + i * 25.4) +
      '" y="34" width="21.4" height="18" class="' +
      (i < on ? "on" : "off") +
      '"/>',
  ).join("");
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 82" role="img"><title>' +
    head +
    ". " +
    line +
    "</title><style>" +
    "text{font:15px system-ui,sans-serif;fill:#2b1745}.h{font-weight:700}" +
    ".frame{fill:#f1e2ff;stroke:#2b1745;stroke-width:2}.off{fill:none;stroke:rgba(43,23,69,.18)}" +
    ".on{stroke:#2b1745;fill:" +
    { unknown: "#14a3a8", ok: "#14a3a8", low: "#ffa41b", out: "#b3261e" }[
      state
    ] +
    "}@media(prefers-color-scheme:dark){text{fill:#f4eaff}.frame{fill:#3b2d58;stroke:#05030a}" +
    ".off{stroke:rgba(244,234,255,.18)}.on{stroke:#05030a;fill:" +
    { unknown: "#0f7f84", ok: "#0f7f84", low: "#c97a00", out: "#ff9a8f" }[
      state
    ] +
    "}}</style>" +
    '<text class="h" x="2" y="18">' +
    head +
    '</text><rect class="frame" x="1" y="29" width="518" height="28"/>' +
    cells +
    '<text x="2" y="77">' +
    line +
    "</text></svg>"
  );
}
async function meet(req, env, url) {
  if (req.headers.get("Upgrade") !== "websocket")
    return reply({ error: "Потрібне постійне з’єднання." }, 426);
  if (req.headers.get("Origin") !== url.origin)
    return reply({ error: "Доступ заборонено." }, 403);
  const room = url.searchParams.get("room") || "";
  const role = url.searchParams.get("role");
  if (!/^[0-9a-f]{64}$/.test(room) || !["host", "guest"].includes(role))
    return reply({ error: "Не знайдено." }, 404);
  if (!env.MEET) return reply({ error: "Зв’язок недоступний." }, 503);
  const headers = new Headers(req.headers);
  headers.set("X-Agent", role === "guest" && signedAgent(req) ? "1" : "0");
  // From 95% of the shared limit a new class is not opened; classes that
  // already have a teacher keep working (meet.js).
  const u = role === "host" ? await usage(env) : null;
  headers.set("X-Full", u?.known && u.percent >= 95 ? "1" : "0");
  return env.MEET.get(env.MEET.idFromName(room)).fetch(
    new Request(req.url, { headers }),
  );
}
export default {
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
    if (url.pathname === "/api/meet") return meet(req, env, url);
    // Site-wide counts of the agent game for the teachers' settings: plain
    // numbers per hint layer for the last 30 days, nobody's data.
    if (url.pathname === "/api/trap" && req.method === "GET") {
      if (!env.DB) return reply([]);
      const since = new Date(Date.now() - 30 * 86400000)
        .toISOString()
        .slice(0, 10);
      const { results } = await env.DB.prepare(
        "SELECT layer,SUM(opens) AS opens FROM trap_stats WHERE day>=? GROUP BY layer ORDER BY opens DESC",
      )
        .bind(since)
        .all();
      return reply(results);
    }
    if (url.pathname === "/api/usage" && req.method === "GET")
      return reply(await usage(env), 200, {
        "Cache-Control": "public, max-age=120",
      });
    // A teacher's page sends its finished days of counts with the usage
    // question it asks anyway.
    if (url.pathname === "/api/usage" && req.method === "POST") {
      const text = await req.text();
      if (text.length > 100000)
        return reply({ error: "Завеликий запит." }, 413);
      try {
        await recordStats(env, JSON.parse(text));
      } catch {}
      return reply(await usage(env));
    }
    if (url.pathname === "/api/feedback" && req.method === "POST")
      return feedback(req, env, url);
    if (url.pathname === "/api/usage.svg" && req.method === "GET")
      return new Response(usageSvg(await usage(env)), {
        headers: {
          ...robots,
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=120",
          "Content-Security-Policy":
            "default-src 'none'; style-src 'unsafe-inline'",
        },
      });
    if (url.pathname === "/api/ice" && req.method === "GET")
      return reply({ iceServers: await iceServers(env) });
    return reply({ error: "Не знайдено." }, 404);
  },
};
