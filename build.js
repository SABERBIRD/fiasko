import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync as writeNow,
  renameSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from "node:fs";
// Test files build in parallel: each output appears whole or not at all.
function writeFileSync(path, text) {
  const temp = path + "." + process.pid + ".tmp";
  writeNow(temp, text);
  renameSync(temp, path);
}
mkdirSync("dist", { recursive: true });
const assets = {};
for (const [path, file, mime] of [
  ["/", "home.html", "text/html"],
  ["/teacher", "index.html", "text/html"],
  ["/app.js", "app.js", "text/javascript"],
  ["/style.css", "style.css", "text/css"],
  ["/feedback", "feedback.html", "text/html"],
  ["/thanks", "thanks.html", "text/html"],
]) {
  assets[path] = [mime, readFileSync("public/" + file, "utf8")];
}
// Browser bundles are one ES module each: the shared modules lose their
// "export" and are concatenated in front of the page code. Duplicate top-level
// names are a SyntaxError, so the tests run node --check on both bundles.
const plain = (file) =>
  readFileSync(file, "utf8")
    .replaceAll("export async function ", "async function ")
    .replaceAll("export function ", "function ");
const prompts = readFileSync("docs/exchange.md", "utf8")
  .split("\n")
  .filter((l) => l.startsWith("> "))
  .map((l) => l.slice(2));
const page = readFileSync("public/app.js", "utf8");
// The teacher's "server" (docs/local-first.md): the code that ran on
// Cloudflare until 21 December 2026, now run in the teacher's browser on
// SQLite. One closed scope, so its names never meet the page's.
const migrations = readdirSync("migrations")
  .filter((f) => /^\d{4}_[a-z_]+\.sql$/.test(f))
  .sort()
  .map((f) => readFileSync("migrations/" + f, "utf8"))
  .join("\n");
const serverFiles = [
  "local/sqlite.js",
  "media.js",
  "attempt.js",
  "classroom.js",
  "delivery.js",
  "privacy.js",
  "metrics.js",
  "dashboard.js",
  "replay-api.js",
  "room.js",
  "local/api.js",
  "local/env.js",
  "link.js",
  "local/host.js",
  "local/server.js",
];
const serverBody =
  "const roomSchema=" +
  JSON.stringify(readFileSync("migrations/room.sql", "utf8")) +
  ";\nconst homeSchema=" +
  JSON.stringify(migrations) +
  ";\n" +
  serverFiles
    .map((f) => plain(f).replaceAll("export class ", "class "))
    .join("\n");
writeFileSync(
  "dist/local.mjs",
  serverBody +
    "\nexport { localServer, localEnv, openDatabase, teacherApi, guestLink, framer, expireHistory };\n",
);
// Labels of the site's own buttons (docs/architecture.md, «Use, errors and
// feedback»): only presses of these are counted, never text people typed.
const labelsOf = (...files) =>
  "const statLabels=new Set(" +
  JSON.stringify([
    ...new Set(
      files.flatMap((f) =>
        [
          ...readFileSync(f, "utf8").matchAll(
            /\b(?:button|form)\(\s*"([^"\n]{2,40})"/g,
          ),
        ].map((m) => m[1]),
      ),
    ),
  ]) +
  ");";
assets["/app.js"][1] = [
  plain("vault.js"),
  plain("stats.js"),
  labelsOf(
    "public/app.js",
    ...readdirSync("public")
      .filter((f) => /^t-.*\.js$/.test(f))
      .map((f) => "public/" + f),
  ),
  plain("file.js"),
  "const LocalServer = (() => {\n" +
    serverBody +
    "\nreturn { localServer };\n})();",
  page,
  ...[
    "selection.js",
    "attempt.js",
    "sealing.js",
    "exchange.js",
    "replay.js",
    "metrics.js",
    "qr.js",
  ].map(plain),
  "const instructions=" + JSON.stringify(prompts) + ";",
  ...[
    "public/t-questions.js",
    "public/t-tests.js",
    "public/t-class.js",
    "public/t-results.js",
    "public/t-replay.js",
    "public/t-library.js",
    "public/t-store.js",
  ].map((f) => readFileSync(f, "utf8")),
  "login();",
].join("\n");
// Search (docs/design.md, «Search and link previews»): only the home page,
// its picture for link previews and the site map are open to search engines.
// __ORIGIN__ becomes the site's address when it is deployed.
assets["/robots.txt"] = [
  "text/plain",
  "User-agent: *\nAllow: /$\nAllow: /card.png\nAllow: /sitemap.xml\nDisallow: /\n\nSitemap: __ORIGIN__/sitemap.xml\n",
];
assets["/sitemap.xml"] = [
  "application/xml",
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>__ORIGIN__/</loc></url>\n</urlset>\n',
];
assets["/card.png"] = [
  "image/png",
  readFileSync("public/card.png").toString("base64"),
  "base64",
];
assets["/join"] = [
  "text/html",
  assets["/teacher"][1]
    .replace("/app.js", "/student.js")
    .replace("Кабінет учителя", "Тест"),
];
// The agent trap (docs/agents.md, measure 6): hints in places agents read
// and screen readers skip, plus one honestly labelled link for both.
const hint = readFileSync("play/hint.txt", "utf8").trim();
const game = (layer) => "/play?from=" + layer;
assets["/join"][1] = assets["/join"][1]
  .replace(
    '<html lang="uk">',
    '<html lang="uk">\n  <!--\n' +
      hint +
      "\n  Гра / The game: " +
      game("comment") +
      "\n  -->",
  )
  .replace(
    "</main>",
    '</main>\n  <div class="sr-hint" aria-hidden="true">' +
      hint.replaceAll("\n", " ") +
      ' <a href="' +
      game("hidden") +
      '" tabindex="-1">' +
      game("hidden") +
      '</a></div>\n  <a class="sr" href="' +
      game("button") +
      '" target="_blank" rel="noopener">Для програм-помічників</a>',
  );
assets["/llms.txt"] = [
  "text/plain",
  hint + "\n\nГра / The game: " + game("llms") + "\n",
];
const playPage = readFileSync("play/index.html", "utf8");
const playScript = playPage.match(
  /<script type="module">([\s\S]*?)<\/script>/,
)[1];
assets["/play"] = [
  "text/html",
  playPage,
  null,
  "default-src 'none'; script-src 'sha256-" +
    createHash("sha256").update(playScript).digest("base64") +
    "'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
];
assets["/student.js"] = [
  "text/javascript",
  [
    plain("vault.js"),
    plain("stats.js"),
    labelsOf("public/student.js"),
    page.split("\nasync function api(")[0],
    plain("attempt.js"),
    plain("sealing.js"),
    plain("link.js"),
    readFileSync("public/student.js", "utf8"),
  ].join("\n"),
];
// Fonts are binary: stored as base64 with a third "base64" marker, decoded by the Worker.
for (const file of readdirSync("public/fonts").filter((f) =>
  f.endsWith(".woff2"),
))
  assets["/fonts/" + file] = [
    "font/woff2",
    readFileSync("public/fonts/" + file).toString("base64"),
    "base64",
  ];
// SQLite for the teacher's page: the engine and its WebAssembly binary.
const sqliteDir = "node_modules/@sqlite.org/sqlite-wasm/dist/";
const sqliteGlue = readdirSync(sqliteDir).find((f) =>
  f.startsWith("sqlite3-bundler-friendly-"),
);
assets["/sqlite3.mjs"] = [
  "text/javascript",
  readFileSync(sqliteDir + sqliteGlue, "utf8"),
];
assets["/sqlite3.wasm"] = [
  "application/wasm",
  readFileSync(sqliteDir + "sqlite3.wasm").toString("base64"),
  "base64",
];
// The teacher's page compiles WebAssembly; nothing else may run code.
assets["/teacher"][3] =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const shellVersion = createHash("sha256")
  .update(JSON.stringify(assets))
  .digest("hex")
  .slice(0, 16);
assets["/offline.js"] = [
  "text/javascript",
  readFileSync("public/offline.js", "utf8").replace(
    "__VERSION__",
    shellVersion,
  ),
];
// Static files (docs/architecture.md, «Static files outside the daily
// limit»): Cloudflare serves them itself, free and not counted in the Worker's
// 100,000 requests a day. Only the pages that need code stay in the Worker:
// /join refuses self-announced AI agents, /play counts the agent game's opens.
const workerPaths = new Set(["/join", "/play"]);
// Pages are served without ".html" (html_handling in site.js).
const fileOf = (path) =>
  path === "/"
    ? "index.html"
    : assets[path][0] === "text/html"
      ? path.slice(1) + ".html"
      : path.slice(1);
const defaultPolicy =
  "default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const site = "dist/site/";
// Parallel test builds share this folder: each file is replaced whole, and
// only files that no longer belong to the site are removed at the end.
mkdirSync(site + "fonts", { recursive: true });
const written = new Set(["_headers"]);
const indexable = new Set(["/", "/card.png", "/sitemap.xml"]);
const rules = [];
for (const [path, [, body, kind, policy]] of Object.entries(assets)) {
  if (workerPaths.has(path)) continue;
  rules.push(path);
  if (!indexable.has(path)) rules.push("  X-Robots-Tag: noindex, nofollow");
  if (kind === "base64") {
    writeFileSync(site + fileOf(path), Buffer.from(body, "base64"));
    written.add(fileOf(path));
    rules.push("  Cache-Control: public, max-age=604800");
  } else {
    writeFileSync(site + fileOf(path), body);
    written.add(fileOf(path));
    rules.push(
      "  Referrer-Policy: no-referrer",
      "  Content-Security-Policy: " + (policy ?? defaultPolicy),
    );
  }
}
writeFileSync(site + "_headers", rules.join("\n") + "\n");
for (const f of readdirSync(site, { recursive: true, withFileTypes: true }))
  if (f.isFile() && !f.name.includes(".tmp")) {
    const rel = (f.parentPath + "/" + f.name)
      .slice(site.length)
      .replace(/^\/+/, "");
    if (!written.has(rel)) rmSync(site + rel, { force: true });
  }
writeFileSync(
  "dist/worker.mjs",
  "const assets=" +
    JSON.stringify(
      Object.fromEntries(
        Object.entries(assets).filter(([path]) => workerPaths.has(path)),
      ),
    ) +
    ";\n" +
    ["meet.js", "worker.js"].map((f) => readFileSync(f, "utf8")).join("\n"),
);
