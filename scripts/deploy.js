import { readFileSync, readdirSync, appendFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const {
  CLOUDFLARE_ACCOUNT_ID: account,
  CLOUDFLARE_API_TOKEN: token,
  TEACHER_SHA256: hash,
} = process.env;
const missing = [
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "TEACHER_SHA256",
].filter((name) => !process.env[name]);
if (missing.length)
  throw Error("Missing GitHub Actions secrets: " + missing.join(", "));
if (!/^[a-f0-9]{32}$/i.test(account) || !/^[a-f0-9]{64}$/.test(hash))
  throw Error("Invalid account ID or teacher digest");
const worker = "fiasko",
  database = "fiasko-production",
  tag = "fiasko-github-main";
const source = readFileSync("dist/worker.mjs", "utf8");
async function api(path, method = "GET", body) {
  const headers = { Authorization: "Bearer " + token };
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const res = await fetch(
    "https://api.cloudflare.com/client/v4/accounts/" + account + path,
    { method, body, headers, redirect: "error" },
  );
  const data = await res.json();
  if (!res.ok || !data.success)
    throw Error(
      method +
        " " +
        path +
        " failed (HTTP " +
        res.status +
        ", codes " +
        data.errors?.map((e) => e.code) +
        ")",
    );
  return data.result;
}
const { subdomain } = await api("/workers/subdomain");
if (!subdomain)
  throw Error("Register a workers.dev subdomain in Cloudflare first");
const script = "/workers/scripts/" + worker;
const existing = (await api("/workers/scripts")).find((s) => s.id === worker);
if (existing && !existing.tags?.includes(tag))
  throw Error("Worker name already in use outside this workflow");
const d1 = "/d1/database";
let db = (await api(d1 + "?name=" + database)).find((d) => d.name === database);
if (!db) {
  if (existing) throw Error("Production database missing");
  db = await api(d1, "POST", { name: database });
}
async function query(sql) {
  const results = await api(d1 + "/" + db.uuid + "/query", "POST", { sql });
  if (!results.length || results.some((r) => !r.success))
    throw Error("D1 query failed");
  return results.at(-1).results;
}
const tables = await query(
  "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
);
if (tables.length && !tables.some((t) => t.name === "fiasko_migrations"))
  throw Error("Refusing to adopt an unmanaged D1 database");
await query(
  "CREATE TABLE IF NOT EXISTS fiasko_migrations (name TEXT PRIMARY KEY)",
);
const applied = await query("SELECT name FROM fiasko_migrations ORDER BY name");
const files = readdirSync("migrations")
  .filter((f) => /^\d{4}_[a-z_]+\.sql$/.test(f))
  .sort();
if (!files.length || applied.some((row, i) => row.name !== files[i]))
  throw Error("Unexpected migration history");
for (const file of files.slice(applied.length)) {
  console.log("Applying", file);
  await query(
    readFileSync("migrations/" + file, "utf8") +
      "\nINSERT INTO fiasko_migrations VALUES ('" +
      file +
      "');",
  );
}
// Finished runs are saved as files in R2 (docs/architecture.md, "Storage").
// R2 has to be turned on once in the Cloudflare dashboard before this works.
const bucket = "fiasko-files";
let buckets;
try {
  buckets = (await api("/r2/buckets")).buckets ?? [];
} catch (e) {
  throw Error(
    "R2 is not turned on for this Cloudflare account. Open the Cloudflare dashboard, R2 Object Storage, and turn it on, then run the deploy again. (" +
      e.message +
      ")",
  );
}
if (!buckets.some((b) => b.name === bucket))
  await api("/r2/buckets", "POST", { name: bucket });
// One Durable Object class (the class room) with its own SQLite storage.
const roomsTag = "rooms-v1";
const migrations =
  existing?.migration_tag === roomsTag
    ? undefined
    : {
        ...(existing?.migration_tag ? { old_tag: existing.migration_tag } : {}),
        new_tag: roomsTag,
        new_sqlite_classes: ["ClassRoom"],
      };
const form = new FormData();
form.set(
  "metadata",
  JSON.stringify({
    main_module: "worker.mjs",
    compatibility_date: "2025-09-01",
    tags: [tag],
    bindings: [
      { name: "DB", type: "d1", id: db.uuid },
      { name: "TEACHER_SHA256", type: "secret_text", text: hash },
      {
        name: "ROOMS",
        type: "durable_object_namespace",
        class_name: "ClassRoom",
      },
      { name: "FILES", type: "r2_bucket", bucket_name: bucket },
    ],
    ...(migrations ? { migrations } : {}),
  }),
);
form.set(
  "worker.mjs",
  new Blob([source], { type: "application/javascript+module" }),
  "worker.mjs",
);
await api(script, "PUT", form);
await api(script + "/schedules", "PUT", [{ cron: "0 2 * * *" }]);
await api(script + "/subdomain", "POST", {
  enabled: true,
  previews_enabled: false,
});
const url = "https://" + worker + "." + subdomain + ".workers.dev";
console.log("Checking", url);
for (let i = 0; i < 18; i++) {
  const check = async (path) =>
    fetch(url + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
  const home = await check("/teacher");
  if (
    home?.status === 200 &&
    (await home.text()).includes("/app.js") &&
    (await check("/api/teacher/classes"))?.status === 401
  ) {
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        "[Fiasko](" + url + ") verified over HTTPS\n",
      );
    console.log("Verified", url);
    break;
  }
  if (i === 17) throw Error("HTTPS smoke check failed");
  await delay(5000);
}
