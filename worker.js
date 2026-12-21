/* The build prepends the static assets map. */
// Since 21 December 2026 the class runs on the teacher's own device
// (docs/local-first.md). The Worker only serves the site, introduces learners'
// pages to the teacher's page (meet.js) and hands out connection settings.
const robots = { "X-Robots-Tag": "noindex, nofollow" };
// Decoded once per isolate: fonts and the database engine are served often.
const decoded = new Map();
function binaryAsset(path, base64) {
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
    if (asset && req.method === "GET" && asset[2] === "base64")
      return new Response(binaryAsset(url.pathname, asset[1]), {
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
    if (url.pathname === "/api/ice" && req.method === "GET")
      return reply({ iceServers: await iceServers(env) });
    return reply({ error: "Не знайдено." }, 404);
  },
};
