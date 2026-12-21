// The class as the tests see it since it moved to the teacher's browser
// (docs/local-first.md): the site (meeting points) runs in Miniflare, the
// teacher's "server" runs here on SQLite exactly as the teacher's page runs
// it, and learners reach it through the meeting point like their pages do.
// site.fetch() keeps the old URLs so that tests read as before:
// /api/teacher/... goes to the teacher's device, /api/join and /api/attempt
// go through a learner's link (one per set of request headers, since an
// agent is recognised by its connection).
import { start } from "./dev.js";
import initSqlite from "@sqlite.org/sqlite-wasm";

let sqlite;
export async function classroom(t, saved = null) {
  const mf = await start();
  const origin = String(await mf.ready).replace(/\/$/, "");
  globalThis.location = { origin };
  const Base = globalThis.__BaseWebSocket ?? globalThis.WebSocket;
  globalThis.__BaseWebSocket = Base;
  // Headers for learners' first connections, in the order they connect.
  const pending = [];
  globalThis.WebSocket = class extends Base {
    constructor(url, protocols) {
      const extra = String(url).includes("role=guest")
        ? (pending.shift() ?? {})
        : {};
      super(url, { protocols, headers: { origin, ...extra } });
    }
  };
  const local = await import("./dist/local.mjs");
  sqlite ??= await initSqlite({ print: () => {}, printErr: () => {} });
  let changes = 0;
  const server = local.localServer(sqlite, saved, () => changes++);
  const links = new Map();
  t.after(async () => {
    for (const l of links.values()) l.close();
    server.stop();
    await new Promise((r) => setTimeout(r, 50));
    await mf.dispose();
  });
  function learner(link, headers = {}, events) {
    const key = link + "|" + JSON.stringify(headers);
    if (!links.has(key) || events) {
      pending.push(headers);
      links.get(key)?.close();
      links.set(key, local.guestLink(link, events));
    }
    return links.get(key);
  }
  async function teacher(path, body, method) {
    method ??= body === undefined ? "GET" : "POST";
    const res = await server.request(path, method, body);
    return { status: res.status, data: await res.json() };
  }
  // A learner's request: the link is the one the page was opened with.
  let lastLink = null;
  async function site(url, init = {}) {
    const path = new URL(url, origin).pathname;
    const method = init.method ?? "GET";
    const body =
      typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    if (path.startsWith("/api/teacher/")) {
      const rest = path.slice(13) + new URL(url, origin).search;
      return server.request(
        rest,
        method,
        body,
        init.body instanceof Uint8Array ? init.body : undefined,
      );
    }
    if (path === "/api/join" || path === "/api/attempt") {
      const headers = Object.fromEntries(
        Object.entries(init.headers ?? {}).filter(
          ([k]) => k.toLowerCase() !== "origin",
        ),
      );
      if (path === "/api/join" && typeof body?.link === "string")
        lastLink = body.link;
      const link = body?.link ?? lastLink;
      const g = learner(link, headers);
      const m = await g.request(path.slice(5), body);
      if (m.data && typeof m.data.b64 === "string")
        return new Response(Buffer.from(m.data.b64, "base64"), {
          status: m.status,
          headers: { "X-Total-Length": String(m.data.total) },
        });
      return Response.json(m.data, { status: m.status });
    }
    return fetch(origin + path + new URL(url, origin).search, init);
  }
  return {
    mf,
    origin,
    server,
    teacher,
    learner,
    site,
    local,
    sqlite,
    changes: () => changes,
  };
}
