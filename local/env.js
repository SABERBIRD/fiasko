// The teacher's "Cloudflare" in the browser (docs/local-first.md): the same
// bindings the server code used, backed by SQLite in memory.
// - DB: the teacher's records (D1 interface), schema = the D1 migrations.
// - FILES: sealed pictures and finished runs (R2 interface), a table in DB.
// - ROOMS: one class room per run (Durable Object interface), each its own
//   SQLite database, exported and saved by local/store.js.
// The Durable Object API used by room.js that a browser has no use for.
globalThis.WebSocketRequestResponsePair ??= class {
  constructor(request, response) {
    Object.assign(this, { request, response });
  }
};
const filesTable =
  "CREATE TABLE IF NOT EXISTS files (key TEXT PRIMARY KEY, data BLOB NOT NULL)";
function localFiles(database) {
  const get = (key) =>
    database.run("SELECT data FROM files WHERE key=?", [key]).rows[0]?.data ??
    null;
  return {
    async put(key, bytes) {
      database.run(
        "INSERT INTO files VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data",
        [key, new Uint8Array(bytes)],
      );
    },
    async get(key, options) {
      const data = get(key);
      if (!data) return null;
      const from = options?.range?.offset ?? 0;
      if (from > data.length) return null;
      const part = data.subarray(from);
      return {
        size: data.length,
        body: new Blob([part]).stream(),
        arrayBuffer: async () => part.slice().buffer,
      };
    },
    async head(key) {
      const data = get(key);
      return data ? { size: data.length } : null;
    },
    async list({ prefix = "" } = {}) {
      return {
        objects: database
          .run("SELECT key FROM files WHERE substr(key,1,?)=? ORDER BY key", [
            prefix.length,
            prefix,
          ])
          .rows.map((r) => ({ key: r.key })),
      };
    },
    async delete(keys) {
      for (const key of [keys].flat())
        database.run("DELETE FROM files WHERE key=?", [key]);
    },
  };
}
// A class room in the browser. Learners' pages and the teacher's screens
// appear to it as WebSockets, so room.js keeps its own logic.
class LocalRoom extends ClassRoom {
  constructor(state, env, id) {
    super(state, env);
    this.id = id;
  }
  async archive(options) {
    await super.archive(options);
    // The run is in FILES now; the empty room is dropped.
    this.env.ROOMS.dispose(this.id);
  }
  // A learner's connection, after the page proved its token.
  async attachStudent(ws, token) {
    this.schema();
    await this.ensure(this.id);
    const row = await this.sql(
      "SELECT id FROM attempts WHERE writer=? AND current=1",
      await digest(token),
    ).first();
    if (!row) return false;
    await this.touch();
    this.state.acceptWebSocket(ws, [studentTag, "a:" + row.id]);
    ws.serializeAttachment({
      role: studentTag,
      attempt: row.id,
      since: Date.now(),
    });
    this.tellTeachers(this.presence());
    return true;
  }
  // The teacher's class screen listens for changes and presence.
  attachTeacher(ws) {
    this.schema();
    this.state.acceptWebSocket(ws, [teacherTag]);
    ws.serializeAttachment({ role: teacherTag, since: Date.now() });
    ws.send(JSON.stringify(this.presence()));
  }
}
// A socket-shaped end for room.js: send() goes to deliver(text).
function localSocket(deliver) {
  let attachment = null;
  const ws = {
    readyState: 1,
    tags: [],
    pingAt: 0,
    send(text) {
      if (ws.readyState === 1) deliver(text);
    },
    close() {
      ws.readyState = 3;
    },
    serializeAttachment(a) {
      attachment = JSON.parse(JSON.stringify(a));
    },
    deserializeAttachment() {
      return attachment;
    },
  };
  return ws;
}
function roomState(database, onAlarm) {
  let timer = null,
    at = null;
  const sockets = new Set();
  const alarms = {
    get: () => at,
    set(time) {
      clearTimeout(timer);
      at = time ? +time : null;
      if (at)
        timer = setTimeout(
          () => {
            at = null;
            onAlarm();
          },
          Math.min(2 ** 31 - 1, Math.max(0, at - Date.now())),
        );
    },
    clear() {
      this.set(null);
    },
  };
  const storage = roomStorage(database, alarms);
  storage.deleteAll = async () => {
    alarms.clear();
    const objects = database.run(
      "SELECT type,name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
    ).rows;
    for (const o of objects.filter((o) => o.type === "trigger"))
      database.run("DROP TRIGGER IF EXISTS " + o.name);
    for (const o of objects.filter((o) => o.type === "table"))
      database.run("DROP TABLE IF EXISTS " + o.name);
  };
  return {
    storage,
    setWebSocketAutoResponse() {},
    acceptWebSocket(ws, tags) {
      ws.tags = tags;
      sockets.add(ws);
    },
    getWebSockets(tag) {
      for (const ws of sockets) if (ws.readyState !== 1) sockets.delete(ws);
      return [...sockets].filter((ws) => !tag || ws.tags.includes(tag));
    },
    getWebSocketAutoResponseTimestamp(ws) {
      return ws.pingAt ? new Date(ws.pingAt) : null;
    },
    stop() {
      alarms.clear();
      for (const ws of sockets) ws.close();
      sockets.clear();
    },
  };
}
// saved: {home: bytes, rooms: {run: bytes}} from local/store.js.
function localEnv(sqlite, saved) {
  saved ??= {};
  const home = openDatabase(sqlite, saved.home);
  if (
    !home.run("SELECT name FROM sqlite_master WHERE name='owners'").rows.length
  )
    home.script(homeSchema);
  home.script(filesTable);
  const rooms = new Map();
  const env = {
    DB: d1(home),
    FILES: localFiles(home),
    home,
    rooms,
    // Set by local/store.js: called after anything may have changed.
    changed: null,
  };
  function openRoom(id, bytes) {
    const database = openDatabase(sqlite, bytes);
    let room;
    const state = roomState(database, () =>
      room
        .alarm()
        .catch((e) => console.error(e))
        .finally(() => env.changed?.()),
    );
    room = new LocalRoom(state, env, id);
    room.database = database;
    room.state = state;
    rooms.set(id, room);
    return room;
  }
  env.ROOMS = {
    idFromName: (name) => name,
    get(id) {
      const room = rooms.get(id) ?? openRoom(id);
      return {
        fetch: async (url, init) => {
          const res = await room.fetch(new Request(url, init));
          env.changed?.();
          return res;
        },
      };
    },
    room: (id) => rooms.get(id) ?? openRoom(id),
    dispose(id) {
      const room = rooms.get(id);
      if (!room) return;
      room.state.stop();
      rooms.delete(id);
      room.disposed = true;
      setTimeout(() => room.database.close(), 0);
    },
  };
  for (const [id, bytes] of Object.entries(saved.rooms ?? {})) {
    const room = openRoom(id, bytes);
    // Wake up later to archive the run if it is over and quiet.
    room.state.storage.setAlarm(Date.now() + roomIdle);
  }
  return env;
}
