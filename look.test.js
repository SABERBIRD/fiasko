import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { start } from "./dev.js";

const css = readFileSync("public/style.css", "utf8");

function tokens(block) {
  return Object.fromEntries(
    [...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [
      m[1],
      m[2],
    ]),
  );
}
function lum(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test("both themes keep title bars and text readable (4.5:1)", () => {
  const dark = css.indexOf(':root[data-theme="dark"]');
  const light = tokens(css.slice(css.indexOf(":root {"), dark));
  const darkT = {
    ...light,
    ...tokens(css.slice(dark, css.indexOf("}", dark))),
  };
  for (const [name, t] of [
    ["light", light],
    ["dark", darkT],
  ]) {
    for (const bar of ["t1", "t2", "t3", "t4"])
      assert.ok(
        contrast(t[bar], t[bar + "-ink"]) >= 4.5,
        `${name} ${bar} title text`,
      );
    assert.ok(contrast(t.window, t.ink) >= 4.5, name + " text");
    assert.ok(contrast(t.window, t.muted) >= 4.5, name + " muted text");
    assert.ok(contrast(t.primary, t["primary-ink"]) >= 4.5, name + " button");
    assert.ok(
      contrast(t["term-bg"], t["term-text"]) >= 4.5,
      name + " terminal",
    );
  }
});

test("windows round only the top corners, at a quarter of the title bar", () => {
  assert.match(css, /border-radius: 8px 8px 0 0/);
  assert.match(css, /\.tb \{[^}]*border-radius: 6px 6px 0 0/);
});

test("fonts are served from the site itself", async (t) => {
  const mf = await start(randomBytes(32).toString("hex"));
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const style = await (await fetch(origin + "/style.css")).text();
  const fonts = [...style.matchAll(/url\((\/fonts\/[a-z0-9-]+\.woff2)\)/g)].map(
    (m) => m[1],
  );
  assert.equal(fonts.length, 12);
  assert.doesNotMatch(style, /googleapis|gstatic/);
  for (const path of fonts) {
    const res = await fetch(origin + path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("content-type"), "font/woff2");
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(bytes, readFileSync("public" + path), path);
  }
});
