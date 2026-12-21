import { readFileSync, readdirSync, appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { extname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { workerFirst, assetConfig } from "../site.js";

const {
  CLOUDFLARE_ACCOUNT_ID: account,
  CLOUDFLARE_API_TOKEN: token,
  TURN_KEY_ID: turnId,
  TURN_KEY_TOKEN: turnToken,
} = process.env;
const missing = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"].filter(
  (name) => !process.env[name],
);
if (missing.length)
  throw Error("Missing GitHub Actions secrets: " + missing.join(", "));
if (!/^[a-f0-9]{32}$/i.test(account)) throw Error("Invalid account ID");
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
// Since 21 December 2026 classes run on the teacher's device
// (docs/local-first.md). Cloudflare keeps the static site, the meeting
// points (Durable Object "Meeting") and D1 for the agent trap's counters.
const meetTag = "meet-v1";
const migrations =
  existing?.migration_tag === meetTag
    ? undefined
    : {
        ...(existing?.migration_tag ? { old_tag: existing.migration_tag } : {}),
        new_tag: meetTag,
        new_sqlite_classes: ["Meeting"],
        ...(existing?.migration_tag === "rooms-v1"
          ? { deleted_classes: ["ClassRoom"] }
          : {}),
      };
// Static files (docs/architecture.md, «Static files outside the daily
// limit»): uploaded once per release and served by Cloudflare itself, free and
// not counted in the Worker's daily requests. Unchanged files are not sent
// again. _headers (security and cache headers) goes with the settings.
const siteDir = "dist/site/";
const types = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  woff2: "font/woff2",
  wasm: "application/wasm",
  png: "image/png",
  xml: "application/xml; charset=utf-8",
};
// The home page, robots.txt and the site map name the site's own address
// (search and link previews); a later own domain only changes this line.
const url = "https://" + worker + "." + subdomain + ".workers.dev";
const siteFiles = readdirSync(siteDir, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name !== "_headers")
  .map((f) =>
    (f.parentPath ?? f.path)
      .slice(siteDir.length)
      .concat("/", f.name)
      .replace(/^\/+/, ""),
  );
const manifest = {};
const byHash = {};
for (const file of siteFiles) {
  const ext = extname(file).slice(1);
  const raw = readFileSync(siteDir + file);
  const bytes = types[ext]?.includes("charset")
    ? Buffer.from(raw.toString("utf8").replaceAll("__ORIGIN__", url))
    : raw;
  if (!types[ext]) throw Error("No content type for " + file);
  const hash = createHash("sha256")
    .update(bytes.toString("base64") + ext)
    .digest("hex")
    .slice(0, 32);
  manifest["/" + file] = { hash, size: bytes.length };
  byHash[hash] = { bytes, type: types[ext], file };
}
const session = await api(script + "/assets-upload-session", "POST", {
  manifest,
});
let assetsJwt = session.jwt;
for (const bucket of session.buckets ?? []) {
  const parts = new FormData();
  for (const hash of bucket)
    parts.set(
      hash,
      new File([byHash[hash].bytes.toString("base64")], hash, {
        type: byHash[hash].type,
      }),
    );
  const res = await fetch(
    "https://api.cloudflare.com/client/v4/accounts/" +
      account +
      "/workers/assets/upload?base64=true",
    {
      method: "POST",
      body: parts,
      headers: { Authorization: "Bearer " + session.jwt },
      redirect: "error",
    },
  );
  const data = await res.json();
  if (!res.ok || !data.success)
    throw Error("Static files upload failed (HTTP " + res.status + ")");
  if (data.result?.jwt) assetsJwt = data.result.jwt;
}
console.log(
  "Static files:",
  siteFiles.length,
  "sent:",
  (session.buckets ?? []).flat().length,
);
const form = new FormData();
form.set(
  "metadata",
  JSON.stringify({
    main_module: "worker.mjs",
    compatibility_date: "2025-09-01",
    tags: [tag],
    bindings: [
      { name: "DB", type: "d1", id: db.uuid },
      { name: "MEET", type: "durable_object_namespace", class_name: "Meeting" },
      // Cloudflare's TURN relay, when the owner has added these secrets.
      ...(turnId && turnToken
        ? [
            { name: "TURN_KEY_ID", type: "secret_text", text: turnId },
            { name: "TURN_KEY_TOKEN", type: "secret_text", text: turnToken },
          ]
        : []),
    ],
    ...(migrations ? { migrations } : {}),
    assets: {
      jwt: assetsJwt,
      config: {
        ...assetConfig,
        run_worker_first: workerFirst,
        _headers: readFileSync(siteDir + "_headers", "utf8"),
      },
    },
  }),
);
form.set(
  "worker.mjs",
  new Blob([source], { type: "application/javascript+module" }),
  "worker.mjs",
);
await api(script, "PUT", form);
await api(script + "/schedules", "PUT", []);
await api(script + "/subdomain", "POST", {
  enabled: true,
  previews_enabled: false,
});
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
    (await check("/api/ice"))?.status === 200 &&
    (await check("/join"))?.status === 200 &&
    (await check("/fonts/rubik-latin-400.woff2"))?.status === 200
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
