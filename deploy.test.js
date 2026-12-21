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
    uploads = 0,
    sentFiles = 0,
    known = new Set(),
    sawHome = false;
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
      // Static files: only files Cloudflare does not have yet are sent.
      case "/workers/scripts/fiasko/assets-upload-session": {
        const { manifest } = JSON.parse(init.body);
        assert.ok(manifest["/index.html"] && manifest["/teacher.html"]);
        assert.ok(manifest["/fonts/rubik-latin-400.woff2"]);
        assert.equal(manifest["/_headers"], undefined);
        assert.equal(manifest["/join"], undefined);
        const fresh = Object.values(manifest)
          .map((f) => f.hash)
          .filter((h) => !known.has(h));
        return fresh.length
          ? ok({ jwt: "upload", buckets: [fresh] })
          : ok({ jwt: "done-already", buckets: [] });
      }
      case "/workers/assets/upload": {
        assert.equal(init.headers.Authorization, "Bearer upload");
        for (const [hash, file] of init.body) {
          assert.ok(file.type);
          // The site's own address goes into the home page for search.
          const text = Buffer.from(await file.text(), "base64").toString();
          assert.doesNotMatch(text, /__ORIGIN__/);
          if (text.includes("og:url")) {
            assert.match(
              text,
              /https:\/\/fiasko\.test\.workers\.dev\/card\.png/,
            );
            sawHome = true;
          }
          known.add(hash);
          sentFiles++;
        }
        return ok({ jwt: "done" });
      }
      case "/workers/scripts/fiasko": {
        const meta = JSON.parse(init.body.get("metadata"));
        assert.equal(meta.assets.jwt, uploads ? "done-already" : "done");
        assert.ok(meta.assets.config.run_worker_first.includes("/join"));
        assert.match(meta.assets.config._headers, /Content-Security-Policy/);
        assert.equal(meta.bindings[0].id, database.uuid);
        assert.ok(init.body.get(meta.main_module).size > 0);
        // Only the meeting points; no teacher secret, no file storage.
        assert.deepEqual(
          meta.bindings.map((b) => b.name),
          ["DB", "MEET"],
        );
        // The meeting class is created once; later uploads carry no migration.
        if (worker?.migration_tag) assert.equal(meta.migrations, undefined);
        else assert.deepEqual(meta.migrations.new_sqlite_classes, ["Meeting"]);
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
    12,
  );
  assert.equal(db.prepare("SELECT count(*) AS n FROM owners").get().n, 2);
  worker.tags = [];
  await assert.rejects(
    import("./scripts/deploy.js?collision"),
    /already in use/,
  );
  assert.equal(uploads, 2);
  // The second release sent no files again.
  assert.equal(sentFiles, known.size);
  assert.ok(sawHome);
});
