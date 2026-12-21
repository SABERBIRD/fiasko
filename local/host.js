// The teacher's page as the class server (docs/local-first.md). For every
// run that is still going, the page waits at the run's meeting point and
// answers learners' pages there: first through the meeting point, then
// through a direct channel once it is open. Each learner's request goes to
// the run's class room exactly as it did on the server.
function hostRun(env, run, meet, secret) {
  const guests = new Map(); // id -> {peer, framer, agent, ws, token}
  let socket = null,
    stopped = false,
    tries = 0,
    retry = 0,
    ping = 0;
  const room = () => env.ROOMS.room(run);
  function sendRaw(id, frame) {
    const g = guests.get(id);
    if (g?.peer?.send(frame)) return;
    if (socket?.readyState === 1)
      socket.send(JSON.stringify({ t: "to", id, m: frame }));
  }
  function send(id, message) {
    const g = guests.get(id);
    if (!g) return;
    for (const frame of g.framer.frames(message)) sendRaw(id, frame);
  }
  function guest(id, agent = false) {
    let g = guests.get(id);
    if (g) return g;
    g = { agent, framer: framer((m) => handle(id, m)), peer: null, ws: null };
    guests.set(id, g);
    return g;
  }
  function drop(id) {
    const g = guests.get(id);
    if (!g) return;
    guests.delete(id);
    g.peer?.close();
    if (g.ws) {
      g.ws.close();
      const r = env.rooms.get(run);
      r?.tellTeachers(r.presence());
    }
  }
  async function handle(id, m) {
    const g = guests.get(id);
    if (!g || !m || typeof m !== "object") return;
    if (g.ws) g.ws.pingAt = Date.now();
    if (m.t === "ping") return;
    if (m.t !== "q" || !m.body || typeof m.body !== "object") return;
    let res;
    try {
      if (JSON.stringify(m.body).length > 250000)
        res = Response.json({ error: "Завеликий запит." }, { status: 400 });
      else if (m.route === "report") {
        // A learner's page hands over its use and error counts (stats.js).
        globalThis.fiaskoReport?.(m.body.days);
        res = Response.json({ ok: true });
      } else if (m.route === "join") {
        // Only the run's current link lets new learners in.
        const known = env.home.run(
          "SELECT 1 FROM run_index WHERE id=? AND link=?",
          [run, await digest(clean(m.body.link))],
        ).rows.length;
        if (!known)
          res = Response.json(
            { error: "Вхід закрито або посилання застаріло." },
            { status: 404 },
          );
        else
          res = await env.ROOMS.get(run).fetch("https://room/op", {
            method: "POST",
            headers: { "X-Run": run },
            body: JSON.stringify({ op: "join", body: m.body, agent: g.agent }),
          });
      } else if (String(m.body.token ?? "").split(".")[0] !== run)
        res = Response.json(
          { error: "Доступ припинено. Зверніться до вчителя." },
          { status: 403 },
        );
      else {
        const r = room();
        await r.ensure(run);
        // The learner's connection joins the room once its token is known,
        // for presence and for "something changed, ask again".
        const token = typeof m.body.token === "string" ? m.body.token : "";
        if (token && g.token !== token) {
          const ws = localSocket((text) => {
            try {
              const msg = JSON.parse(text);
              if (msg.t === "poke") send(id, { t: "poke" });
            } catch {}
          });
          if (await r.attachStudent(ws, token)) {
            g.ws?.close();
            g.ws = ws;
            g.token = token;
          }
        }
        if (g.ws) {
          const a = g.ws.deserializeAttachment();
          a.last = Date.now();
          g.ws.serializeAttachment(a);
        }
        res = await r.operation({
          op: "attempt",
          body: m.body,
          agent: g.agent,
        });
        env.changed?.();
        r.tellTeachers({
          t: "changed",
          attempt: g.ws?.deserializeAttachment()?.attempt,
        });
      }
    } catch (e) {
      console.error(e);
      res = Response.json(
        { error: "Помилка на пристрої вчителя." },
        { status: 500 },
      );
    }
    let data;
    if (res.headers.get("X-Total-Length") !== null && res.ok) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      data = {
        b64: bytesToBase64(bytes),
        total: +res.headers.get("X-Total-Length"),
      };
    } else data = await res.json().catch(() => ({}));
    send(id, { t: "r", id: m.id, status: res.status, data });
  }
  async function signal(id, m) {
    const g = guest(id);
    if (m.sdp?.type === "offer") {
      g.peer?.close();
      g.peer = peer(
        (s) => {
          if (socket?.readyState === 1)
            socket.send(JSON.stringify({ t: "to", id, m: JSON.stringify(s) }));
        },
        (frame) => g.framer.receive(frame),
      );
      await g.peer.start(false);
    }
    await g.peer?.signal(m);
  }
  async function connect() {
    if (stopped) return;
    const proof = await digest(secret);
    socket = meetSocket(meet, "host", "&proof=" + proof);
    socket.onopen = () => {
      tries = 0;
      clearInterval(ping);
      ping = setInterval(
        () => socket?.readyState === 1 && socket.send("ping"),
        45000,
      );
    };
    socket.onmessage = (e) => {
      if (e.data === "pong") return;
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === "guests")
        for (const g of m.guests ?? []) guest(g.id, g.agent);
      else if (m.t === "guest") {
        drop(m.id);
        guest(m.id, m.agent);
      } else if (m.t === "gone") drop(m.id);
      else if (m.t === "from" && typeof m.m === "string") {
        let inner;
        try {
          inner = JSON.parse(m.m);
        } catch {
          return;
        }
        if (inner?.t === "sig") signal(m.id, inner);
        else guest(m.id).framer.receive(m.m);
      }
    };
    socket.onclose = (e) => {
      clearInterval(ping);
      socket = null;
      if (stopped || e.code === 4000) return;
      tries++;
      retry = setTimeout(
        connect,
        Math.min(30000, 1000 * 2 ** Math.min(tries, 5)) * (0.5 + Math.random()),
      );
    };
  }
  connect();
  return {
    run,
    meet,
    guests,
    // Back from sleep or offline: connect now instead of waiting.
    wake() {
      if (stopped || socket) return;
      clearTimeout(retry);
      tries = 0;
      connect();
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      clearInterval(ping);
      for (const id of [...guests.keys()]) drop(id);
      socket?.close();
    },
  };
}
function bytesToBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768)
    s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
// Which runs the page hosts: every run whose class room is still open, at
// every link it has had. Called after anything changed.
const hostTable =
  "CREATE TABLE IF NOT EXISTS hosting (run TEXT NOT NULL, meet TEXT NOT NULL, secret TEXT NOT NULL, PRIMARY KEY(run,meet))";
function hosting(env) {
  env.home.script(hostTable);
  const live = new Map(); // run|meet -> host
  return {
    // A new link for a run (created or replaced) gets a meeting point.
    async addLink(run, link) {
      const meet = await meetingOf(link);
      const secret = crypto.randomUUID() + crypto.randomUUID();
      env.home.run("INSERT OR IGNORE INTO hosting VALUES(?,?,?)", [
        run,
        meet,
        secret,
      ]);
      env.changed?.();
      this.sync();
    },
    sync() {
      const rows = env.home.run(
        "SELECT h.run,h.meet,h.secret,r.version FROM hosting h JOIN run_index r ON r.id=h.run",
      ).rows;
      const want = new Set();
      for (const row of rows) {
        // A run saved as files and not open in a room needs no host.
        if (row.version && !env.rooms.has(row.run)) continue;
        const key = row.run + "|" + row.meet;
        want.add(key);
        if (!live.has(key))
          live.set(key, hostRun(env, row.run, row.meet, row.secret));
      }
      for (const [key, h] of live)
        if (!want.has(key)) {
          h.stop();
          live.delete(key);
        }
      // Old meeting points of runs that are gone.
      env.home.run(
        "DELETE FROM hosting WHERE run NOT IN (SELECT id FROM run_index)",
      );
    },
    stop() {
      for (const h of live.values()) h.stop();
      live.clear();
    },
    wake() {
      for (const h of live.values()) h.wake();
    },
    live,
  };
}
