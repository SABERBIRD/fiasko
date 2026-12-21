import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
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
assets["/app.js"][1] = [
  plain("vault.js"),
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
    ";\nconst roomSchema=" +
    JSON.stringify(readFileSync("migrations/room.sql", "utf8")) +
    ";\n" +
    [
      "media.js",
      "attempt.js",
      "classroom.js",
      "delivery.js",
      "privacy.js",
      "metrics.js",
      "dashboard.js",
      "replay-api.js",
      "room.js",
      "worker.js",
    ]
      .map((f) =>
        readFileSync(f, "utf8").replaceAll("export function ", "function "),
      )
      .join("\n"),
);
