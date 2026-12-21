// The teacher's page gets one of these after sign-in (docs/local-first.md):
// the teacher's records, the class rooms and the meeting points, all in this
// browser. request() answers what /api/teacher/ answered before.
function localServer(sqlite, saved, onChange) {
  const env = localEnv(sqlite, saved);
  const host = hosting(env);
  let syncing = false;
  env.changed = () => {
    onChange?.();
    if (syncing) return;
    syncing = true;
    setTimeout(() => {
      syncing = false;
      host.sync();
    }, 0);
  };
  host.sync();
  // History older than the teacher's retention period goes, as the nightly
  // job did on the server; checked on start and every few hours.
  const expire = () =>
    expireHistory(env, Date.now())
      .then(() => env.changed())
      .catch(() => {});
  expire();
  const timer = setInterval(expire, 6 * 3600000);
  return {
    env,
    host,
    async request(path, method = "GET", body, bytes) {
      const res = await teacherApi(env, path, method, body, bytes);
      if (res.ok && method !== "GET") {
        // A new link gets a meeting point where learners find this page.
        if (path === "runs" && method === "POST" && body?.link)
          await host.addLink(body.id, body.link);
        if (method === "PATCH" && body?.action === "rotate") {
          const data = await res.clone().json();
          if (data.link) await host.addLink(path.split("/")[1], data.link);
        }
        env.changed();
      }
      return res;
    },
    // The class screen: changes and presence, as the class socket gave them.
    listen(run, onmessage) {
      const room = env.ROOMS.room(run);
      const ws = localSocket((text) =>
        setTimeout(() => onmessage({ data: text }), 0),
      );
      room.ensure(run).then(() => room.attachTeacher(ws));
      return {
        get readyState() {
          return ws.readyState;
        },
        send(text) {
          if (text === "ping") return;
          try {
            if (JSON.parse(text).t === "presence")
              ws.send(JSON.stringify(room.presence()));
          } catch {}
        },
        close() {
          ws.close();
        },
      };
    },
    // What local/store.js saves: the records and every open class room.
    snapshot() {
      const rooms = {};
      for (const [id, room] of env.rooms)
        if (!room.disposed) rooms[id] = room.database.bytes();
      return { home: env.home.bytes(), rooms };
    },
    // Rows written so far, to tell whether a save is needed.
    written() {
      let n = env.home.totalChanges();
      for (const room of env.rooms.values()) n += room.database.totalChanges();
      return n + ":" + env.rooms.size;
    },
    live() {
      return [...env.rooms.keys()];
    },
    // A test has started and is not over: the screen is kept on.
    running() {
      return (
        env.home.run(
          "SELECT count(*) AS n FROM run_index WHERE started IS NOT NULL AND closed IS NULL",
        ).rows[0].n > 0
      );
    },
    stop() {
      clearInterval(timer);
      host.stop();
      for (const room of env.rooms.values()) room.state.stop();
    },
  };
}
