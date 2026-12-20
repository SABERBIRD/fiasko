// One Durable Object per running class (docs/architecture.md, "Target: one
// persistent connection per class"). It is only a transport: every student
// message is the same JSON body the HTTP route /api/attempt accepts and is
// handled by the same student() function, so both paths stay identical and
// the HTTP route remains the fallback.
//
// - Student and teacher pages keep one WebSocket each. The object uses the
//   hibernation API, so an idle class is not billed for duration.
// - "ping" from a page is answered with "pong" by the runtime without waking
//   the object; the time of the last ping tells the teacher who is connected.
// - After any student message or teacher action the teacher's sockets get a
//   short "changed" hint and fetch the delta over HTTP as before.
const roomPing = "ping";
const studentTag = "student",
  teacherTag = "teacher";
export class ClassRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(roomPing, "pong"),
    );
  }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/poke") {
      this.notify(await req.json().catch(() => ({})));
      return new Response(null, { status: 204 });
    }
    if (req.headers.get("Upgrade") !== "websocket")
      return new Response(null, { status: 426 });
    const role = url.pathname === "/teacher" ? teacherTag : studentTag;
    const attempt = req.headers.get("X-Attempt") || "";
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
    const sql = (query, ...args) => this.env.DB.prepare(query).bind(...args);
    let status = 500,
      data = { error: "Помилка сервера." };
    try {
      const res = await student(sql, m.body, Date.now(), this.env.DB);
      status = res.status;
      data = await res.json();
    } catch (e) {
      if (e instanceof Response) {
        status = e.status;
        data = await e.json().catch(() => ({}));
      }
    }
    // Images are binary and stay on HTTP; the page never asks for them here.
    try {
      ws.send(JSON.stringify({ t: "reply", id: m.id, status, data }));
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
// Called by the Worker after anything that changes a run: start, extension,
// closing, seat decisions, or a student batch that arrived over HTTP.
async function pokeRoom(env, run, detail = {}) {
  if (!env.ROOMS || !run) return;
  try {
    await env.ROOMS.get(env.ROOMS.idFromName(run)).fetch("https://room/poke", {
      method: "POST",
      body: JSON.stringify(detail),
    });
  } catch {}
}
