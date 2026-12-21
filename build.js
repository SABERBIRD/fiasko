import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync as writeNow,
  renameSync,
  mkdirSync,
  readdirSync,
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
assets["/app.js"][1] = [
  plain("vault.js"),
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
assets["/robots.txt"] = [
  "text/plain",
  "User-agent: *\nAllow: /$\nDisallow: /\n",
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
writeFileSync(
  "dist/worker.mjs",
  "const assets=" +
    JSON.stringify(assets) +
    ";\n" +
    ["meet.js", "worker.js"].map((f) => readFileSync(f, "utf8")).join("\n"),
);
