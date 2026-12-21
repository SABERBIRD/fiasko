import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import "./build.js";
test("Deploy twice, preserve data and reject an unrelated Worker", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const [key, value] of Object.entries({
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    CLOUDFLARE_API_TOKEN: "fixture",
    GITHUB_STEP_SUMMARY: "",
  })) {
    const old = process.env[key];
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
    process.env[key] = value;
  }
  let worker,
    database,
    uploads = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { pathname, hostname } = new URL(url);
    if (hostname === "fiasko.test.workers.dev") {
      assert.equal(init.headers, undefined);
      return pathname === "/teacher"
        ? new Response("/app.js")
        : Response.json({ iceServers: [] });
    }
    assert.equal(hostname, "api.cloudflare.com");
    const path = pathname.split(process.env.CLOUDFLARE_ACCOUNT_ID)[1];
    const ok = (result) => Response.json({ success: true, result });
    switch (path) {
      case "/workers/subdomain":
        return ok({ subdomain: "test" });
      case "/workers/scripts":
        return ok(worker ? [worker] : []);
      case "/d1/database":
        if (init.method === "POST") {
          assert.equal(database, undefined);
          database = { uuid: "fixture", ...JSON.parse(init.body) };
          return ok(database);
        }
        return ok(database ? [database] : []);
      case "/d1/database/fixture/query": {
        const { sql } = JSON.parse(init.body);
        const results = sql.startsWith("SELECT")
          ? db.prepare(sql).all()
          : (db.exec(sql), []);
        return ok([{ success: true, results }]);
      }
      case "/workers/scripts/fiasko": {
        const meta = JSON.parse(init.body.get("metadata"));
        assert.equal(meta.bindings[0].id, database.uuid);
        assert.ok(init.body.get(meta.main_module).size > 0);
        // Only the meeting points; no teacher secret, no file storage.
        assert.deepEqual(
          meta.bindings.map((b) => b.name),
          ["DB", "MEET"],
        );
        // The meeting class is created once; later uploads carry no migration.
        if (worker?.migration_tag) assert.equal(meta.migrations, undefined);
        else
          assert.deepEqual(meta.migrations.new_sqlite_classes, ["Meeting"]);
        worker = {
          id: "fiasko",
          tags: meta.tags,
          migration_tag: meta.migrations?.new_tag ?? worker?.migration_tag,
        };
        uploads++;
        return ok({});
      }
      case "/workers/scripts/fiasko/schedules":
      case "/workers/scripts/fiasko/subdomain":
        return ok({});
      default:
        throw Error(path);
    }
  });
  await import("./scripts/deploy.js?first");
  db.exec("INSERT INTO owners VALUES ('fixture')");
  await import("./scripts/deploy.js?second");
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM fiasko_migrations").get().n,
    11,
  );
  assert.equal(db.prepare("SELECT count(*) AS n FROM owners").get().n, 2);
  worker.tags = [];
  await assert.rejects(
    import("./scripts/deploy.js?collision"),
    /already in use/,
  );
  assert.equal(uploads, 2);
});
