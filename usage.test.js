import test from "node:test";
import assert from "node:assert/strict";

// scripts/usage.js: one number from Cloudflare's analytics into D1.
test("today's Worker requests go into the one usage row", async (t) => {
  for (const [key, value] of Object.entries({
    CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    CLOUDFLARE_API_TOKEN: "deploy",
    CLOUDFLARE_ANALYTICS_TOKEN: "",
  })) {
    const old = process.env[key];
    t.after(() =>
      old === undefined ? delete process.env[key] : (process.env[key] = old),
    );
    process.env[key] = value;
  }
  const deleted = [];
  let written = null,
    analytics = true;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { pathname } = new URL(url);
    assert.equal(init.headers.Authorization, "Bearer deploy");
    if (pathname.endsWith("/graphql"))
      return analytics
        ? Response.json({
            data: {
              viewer: {
                accounts: [
                  {
                    workersInvocationsAdaptive: [
                      { sum: { requests: 1200 } },
                      { sum: { requests: 34 } },
                    ],
                  },
                ],
              },
            },
          })
        : Response.json({ errors: [{ message: "not authorized" }] });
    if (pathname.endsWith("/d1/database"))
      return Response.json({
        success: true,
        result: [{ name: "fiasko-production", uuid: "db" }],
      });
    if (pathname.endsWith("/d1/database/db/query")) {
      const q = JSON.parse(init.body);
      if (q.sql.startsWith("INSERT")) written = q;
      else deleted.push(q);
      return Response.json({ success: true, result: [{ success: true }] });
    }
    throw Error(pathname);
  });
  await import("./scripts/usage.js?first");
  assert.match(written.sql, /INSERT INTO usage/);
  assert.equal(written.params[0], new Date().toISOString().slice(0, 10));
  assert.equal(written.params[1], 1234);
  // Counts older than 90 days go; feedback is never deleted by the job.
  assert.deepEqual(
    deleted.map((q) => q.sql.split(" ")[2]),
    ["stats", "errors"],
  );
  // Without the right to read analytics nothing is written and the run ends
  // quietly (the site then shows that numbers are still being collected).
  written = null;
  analytics = false;
  t.mock.method(process, "exit", () => {
    throw Error("exit");
  });
  await assert.rejects(import("./scripts/usage.js?second"), /exit/);
  assert.equal(written, null);
});
