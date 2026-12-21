// SQLite in the teacher's browser (docs/local-first.md). The same engine
// (SQLite compiled to WebAssembly) runs the class rooms and the teacher's own
// records, with the two interfaces the server code was written against:
// D1 for the records (prepare/bind/first/all/run, batch) and the Durable
// Object storage for each room (sql.exec(...).toArray()/one(), transactions).
// Values: true/false become 1/0 and undefined becomes NULL, as in D1.
function sqlValue(v) {
  return v === undefined ? null : v === true ? 1 : v === false ? 0 : v;
}
// One database. sqlite is the initialised module; bytes, if given, is an
// exported database to open.
function openDatabase(sqlite, bytes) {
  const db = new sqlite.oo1.DB(":memory:");
  if (bytes?.length) {
    const p = sqlite.wasm.allocFromTypedArray(bytes);
    const rc = sqlite.capi.sqlite3_deserialize(
      db.pointer,
      "main",
      p,
      bytes.length,
      bytes.length,
      sqlite.capi.SQLITE_DESERIALIZE_FREEONCLOSE |
        sqlite.capi.SQLITE_DESERIALIZE_RESIZEABLE,
    );
    if (rc) throw Error("Не вдалося відкрити збережені дані.");
  }
  let depth = 0,
    total = 0;
  const run = (query, args = []) => {
    const rows = [];
    db.exec({
      sql: query,
      bind: args.length ? args.map(sqlValue) : undefined,
      rowMode: "object",
      resultRows: rows,
    });
    const changes = db.changes();
    total = db.changes(true);
    // Plain objects: callers spread and JSON.stringify rows.
    return { rows: rows.map((r) => ({ ...r })), changes };
  };
  return {
    run,
    script(text) {
      db.exec(text);
    },
    // Nested calls use savepoints, so a batch inside a transaction works.
    transaction(fn) {
      const name = "s" + ++depth;
      db.exec("SAVEPOINT " + name);
      try {
        const out = fn();
        db.exec("RELEASE " + name);
        return out;
      } catch (e) {
        db.exec("ROLLBACK TO " + name);
        db.exec("RELEASE " + name);
        throw e;
      } finally {
        depth--;
      }
    },
    totalChanges: () => db.changes(true),
    bytes: () => sqlite.capi.sqlite3_js_db_export(db.pointer),
    close: () => db.close(),
    get written() {
      return total;
    },
  };
}
// D1: env.DB.prepare(query).bind(...args).first()/all()/run(); db.batch([...]).
function d1(database) {
  const statement = (query, args = []) => ({
    bind: (...a) => statement(query, a),
    first: async (column) => {
      const row = database.run(query, args).rows[0] ?? null;
      return column && row ? row[column] : row;
    },
    all: async () => ({ results: database.run(query, args).rows }),
    run: async () => {
      const r = database.run(query, args);
      return { results: r.rows, meta: { changes: r.changes } };
    },
    runSync: () => {
      const r = database.run(query, args);
      return { results: r.rows, meta: { changes: r.changes } };
    },
  });
  return {
    prepare: (query) => statement(query),
    batch: async (statements) =>
      database.transaction(() => statements.map((s) => s.runSync())),
    exec: async (text) => database.script(text),
  };
}
// The part of a Durable Object's storage that room.js uses.
function roomStorage(database, alarms) {
  return {
    sql: {
      exec(query, ...args) {
        const { rows } = database.run(query, args);
        return {
          toArray: () => rows,
          one: () => {
            if (rows.length !== 1) throw Error("Expected one row");
            return rows[0];
          },
        };
      },
    },
    transactionSync: (fn) => database.transaction(fn),
    getAlarm: async () => alarms.get(),
    setAlarm: async (at) => alarms.set(at),
    deleteAlarm: async () => alarms.set(null),
    deleteAll: async () => alarms.clear(),
  };
}
