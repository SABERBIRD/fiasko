import "./build.js";
import { Miniflare } from "miniflare";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
export async function start(password, persist = false) {
  const mf = new Miniflare({
    modules: true,
    scriptPath: "dist/worker.mjs",
    compatibilityDate: "2025-09-01",
    host: "127.0.0.1",
    port: 0,
    d1Databases: ["DB"],
    r2Buckets: ["FILES"],
    durableObjects: { ROOMS: { className: "ClassRoom", useSQLite: true } },
    d1Persist: persist ? ".local" : false,
    r2Persist: persist ? ".local" : false,
    durableObjectsPersist: persist ? ".local" : false,
    bindings: {
      TEACHER_SHA256: createHash("sha256").update(password).digest("hex"),
    },
  });
  const db = await mf.getD1Database("DB");
  for (const [table, file] of Object.entries({
    owners: "0001_foundation",
    authoring: "0002_authoring",
    runs: "0003_classroom",
    deliveries: "0004_resilience",
    activity: "0005_dashboard",
    media: "0006_media",
    agent_marks: "0007_agents",
    vaults: "0008_vault",
    docs: "0009_sealed",
    run_index: "0010_rooms",
    trap_stats: "0011_trap",
  })) {
    if (
      await db
        .prepare("SELECT name FROM sqlite_master WHERE name=?")
        .bind(table)
        .first()
    )
      continue;
    const statements = readFileSync("migrations/" + file + ".sql", "utf8")
      .split(/;(?=\s*(?:--|CREATE|INSERT|ALTER|DROP|$))/)
      .filter((x) => x.trim());
    await db.batch(statements.map((s) => db.prepare(s)));
  }
  return mf;
}
if (import.meta.main) {
  const password = randomBytes(32).toString("hex");
  const mf = await start(password, true);
  console.log(String(await mf.ready));
  mkdirSync(".local", { recursive: true });
  writeFileSync(".local/teacher-key", password, { mode: 0o600 });
  console.log(
    "Тимчасовий ключ для локального входу збережено у .local/teacher-key",
  );
}
