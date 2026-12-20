import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import "./build.js";

// The student page must run on iOS 15.0 (Safari 15.0). These APIs and syntax
// arrived later and break the page there, so they may appear only inside the
// guarded helpers uuid() and timeoutSignal() in public/app.js.
const unsupported = [
  [/\bcrypto\.randomUUID\(/, "crypto.randomUUID (Safari 15.4)"],
  [/\bAbortSignal\.timeout\(/, "AbortSignal.timeout (Safari 16)"],
  [/\bstructuredClone\(/, "structuredClone (Safari 15.4)"],
  [/\.at\(/, "Array/String .at() (Safari 15.4)"],
  [/\bObject\.hasOwn\(/, "Object.hasOwn (Safari 15.4)"],
  [/\.findLast(Index)?\(/, "findLast (Safari 15.4)"],
  [/\.to(Sorted|Reversed|Spliced)\(/, "change-array-by-copy (Safari 16)"],
  [/\bstatic\s*\{/, "class static blocks (Safari 16.4)"],
  [/\(\?<[=!]/, "regex lookbehind (Safari 16.4)"],
];

// The built student page: crypto, shared logic and the page itself.
function studentBundle() {
  const s = readFileSync("dist/worker.mjs", "utf8");
  return JSON.parse(s.slice("const assets=".length, s.indexOf(";\n")))[
    "/student.js"
  ][1];
}
function withoutGuards(source) {
  return source
    .replace(/function uuid\(\) \{[\s\S]*?\n\}\n/, "")
    .replace(/function timeoutSignal\(ms\) \{[\s\S]*?\n\}\n/, "");
}

test("student page avoids APIs missing on iOS 15.0", () => {
  const source = studentBundle();
  assert.match(source, /function uuid\(\)/);
  assert.match(source, /function timeoutSignal\(ms\)/);
  const body = withoutGuards(source);
  for (const [pattern, name] of unsupported)
    assert.doesNotMatch(body, pattern, name);
});

test("fallback uuid has version 4 layout", () => {
  const source = readFileSync("public/app.js", "utf8");
  const code = source.match(/function uuid\(\) \{[\s\S]*?\n\}\n/)[0];
  const fake = {
    getRandomValues: (a) => a.fill(255),
  };
  const uuid = new Function("crypto", code + "return uuid;")(fake);
  assert.match(
    uuid(),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
});
