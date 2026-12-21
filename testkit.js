// Loads the browser modules the way the build joins them (one scope, no
// imports), so Node tests run the same code the pages run.
import { readFileSync } from "node:fs";
const files = [
  "vault.js",
  "selection.js",
  "attempt.js",
  "sealing.js",
  "file.js",
];
let code = "";
const names = new Set();
for (const f of files) {
  const src = readFileSync(new URL(f, import.meta.url), "utf8");
  for (const m of src.matchAll(/export (?:async )?function (\w+)/g))
    names.add(m[1]);
  code +=
    src
      .replaceAll("export async function ", "async function ")
      .replaceAll("export function ", "function ") + "\n";
}
code =
  "const uuid = () => crypto.randomUUID();\n" +
  code +
  "export {" +
  [...names].join(",") +
  "};";
const kit = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
export default kit;
