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
// Shared browser crypto (docs/encryption.md); the Worker never includes it.
const vaultCode = readFileSync("vault.js", "utf8")
  .replaceAll("export async function ", "async function ")
  .replaceAll("export function ", "function ");
assets["/app.js"][1] = vaultCode + "\n" + assets["/app.js"][1];
assets["/selection.js"] = [
  "text/javascript",
  readFileSync("selection.js", "utf8"),
];
const prompts = readFileSync("docs/exchange.md", "utf8")
  .split("\n")
  .filter((l) => l.startsWith("> "))
  .map((l) => l.slice(2));
assets["/app.js"][1] +=
  "\nconst instructions=" +
  JSON.stringify(prompts) +
  ";\n" +
  readFileSync("public/author.js", "utf8");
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
assets["/student.js"] = [
  "text/javascript",
  vaultCode +
    readFileSync("public/app.js", "utf8").split("async function api(")[0] +
    readFileSync("attempt.js", "utf8") +
    readFileSync("public/student.js", "utf8"),
];
assets["/app.js"][1] += "\n" + readFileSync("public/runs.js", "utf8");
assets["/app.js"][1] +=
  "\n" +
  [
    "attempt.js",
    "metrics.js",
    "public/dashboard.js",
    "replay.js",
    "public/replay.js",
  ]
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
assets["/app.js"][1] += "\n" + readFileSync("public/images.js", "utf8");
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
    ";\n" +
    [
      "selection.js",
      "exchange.js",
      "authoring.js",
      "media.js",
      "attempt.js",
      "classroom.js",
      "delivery.js",
      "privacy.js",
      "metrics.js",
      "dashboard.js",
      "replay.js",
      "replay-api.js",
      "room.js",
      "worker.js",
    ]
      .map((f) =>
        readFileSync(f, "utf8").replaceAll("export function ", "function "),
      )
      .join("\n"),
);
