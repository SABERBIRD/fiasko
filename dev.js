import "./build.js";
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";
import { workerFirst, assetConfig } from "./site.js";
// The site as Cloudflare runs it: static pages, meeting points and the
// agent trap's counters. Classes themselves run in the teacher's browser.
export async function start(persist = false) {
  const mf = new Miniflare({
    modules: true,
    scriptPath: "dist/worker.mjs",
    compatibilityDate: "2025-09-01",
    assets: {
      directory: "dist/site",
      routerConfig: {
        has_user_worker: true,
        static_routing: { user_worker: workerFirst },
      },
      assetConfig,
    },
    host: "127.0.0.1",
    port: 0,
    d1Databases: ["DB"],
    durableObjects: { MEET: { className: "Meeting", useSQLite: true } },
    d1Persist: persist ? ".local" : false,
    durableObjectsPersist: persist ? ".local" : false,
  });
  const db = await mf.getD1Database("DB");
  // What the Worker keeps in D1: the agent game's counters, the shared free
  // limit, and use, errors and feedback.
  for (const [table, file] of [
    ["trap_stats", "0011_trap.sql"],
    ["usage", "0012_usage.sql"],
    ["feedback", "0013_feedback.sql"],
  ])
    if (
      !(await db
        .prepare("SELECT name FROM sqlite_master WHERE name=?")
        .bind(table)
        .first())
    )
      await db
        .prepare(
          readFileSync("migrations/" + file, "utf8").replace(/^--.*\n/gm, ""),
        )
        .run();
  return mf;
}
if (import.meta.main) {
  const mf = await start(true);
  console.log(String(await mf.ready));
}
