// The meeting point (docs/local-first.md): the only part of a class that
// runs on Cloudflare. One Durable Object per class link. The teacher's page
// connects as the host, learners' pages as guests; the object passes their
// messages along so that their browsers can open a direct connection
// (WebRTC), and keeps passing messages for anyone whose network does not
// allow one. It stores nothing but a digest of the host's secret.
const meetPing = "ping";
const hostTag = "host";
const meetLimit = 262144;
export class Meeting {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(meetPing, "pong"),
    );
  }
  hosts() {
    return this.state.getWebSockets(hostTag);
  }
  send(ws, message) {
    try {
      ws.send(typeof message === "string" ? message : JSON.stringify(message));
    } catch {}
  }
  toHosts(message) {
    for (const ws of this.hosts()) this.send(ws, message);
  }
  guests() {
    return this.state
      .getWebSockets()
      .filter((ws) => ws.deserializeAttachment()?.role === "guest");
  }
  async fetch(req) {
    if (req.headers.get("Upgrade") !== "websocket")
      return new Response(null, { status: 426 });
    const url = new URL(req.url);
    const role = url.searchParams.get("role");
    const pair = new WebSocketPair();
    if (role === "host") {
      // The first host's secret is kept; later hosts must know it.
      const proof = url.searchParams.get("proof") || "";
      const kept = await this.state.storage.get("proof");
      if (!/^[0-9a-f]{64}$/.test(proof) || (kept && kept !== proof))
        return new Response("Доступ заборонено.", { status: 403 });
      // The shared free limit is almost used up: no new classes today.
      if (!kept && req.headers.get("X-Full") === "1")
        return new Response("Ліміт вичерпано.", { status: 429 });
      if (!kept) await this.state.storage.put("proof", proof);
      // One host at a time: a newer tab takes over.
      for (const old of this.hosts())
        try {
          old.close(4000, "replaced");
        } catch {}
      this.state.acceptWebSocket(pair[1], [hostTag]);
      pair[1].serializeAttachment({ role: "host" });
      this.send(pair[1], {
        t: "guests",
        guests: this.guests().map((ws) => ws.deserializeAttachment()),
      });
      for (const g of this.guests()) this.send(g, { t: "host", on: true });
    } else {
      const id = crypto.randomUUID().slice(0, 18);
      const agent = req.headers.get("X-Agent") === "1";
      this.state.acceptWebSocket(pair[1], ["g:" + id]);
      pair[1].serializeAttachment({ role: "guest", id, agent });
      this.send(pair[1], { t: "hello", id, host: this.hosts().length > 0 });
      this.toHosts({ t: "guest", id, agent });
    }
    // The meeting lives for a day after it was last used.
    await this.state.storage.setAlarm(Date.now() + 86400000);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > meetLimit) return;
    let m;
    try {
      m = JSON.parse(message);
    } catch {
      return;
    }
    const a = ws.deserializeAttachment() ?? {};
    if (a.role === "host") {
      if (m.t === "to" && typeof m.id === "string")
        for (const g of this.state.getWebSockets("g:" + m.id))
          this.send(g, { t: "m", m: m.m });
      if (m.t === "all")
        for (const g of this.guests()) this.send(g, { t: "m", m: m.m });
      return;
    }
    if (a.role === "guest") this.toHosts({ t: "from", id: a.id, m: m.m });
  }
  webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, "closed");
    } catch {}
    const a = ws.deserializeAttachment() ?? {};
    if (a.role === "guest") this.toHosts({ t: "gone", id: a.id });
    else if (!this.hosts().some((h) => h !== ws))
      for (const g of this.guests()) this.send(g, { t: "host", on: false });
  }
  webSocketError(ws) {
    this.webSocketClose(ws, 1006);
  }
  async alarm() {
    if (this.state.getWebSockets().length)
      return this.state.storage.setAlarm(Date.now() + 86400000);
    await this.state.storage.deleteAll();
  }
}
