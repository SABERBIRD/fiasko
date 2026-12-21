import test from "node:test";
import assert from "node:assert/strict";
import { start } from "./dev.js";

// The shared free limit (docs/architecture.md, «The shared free limit»).
async function site(t, requests) {
  const mf = await start();
  t.after(() => mf.dispose());
  if (requests !== undefined)
    await (
      await mf.getD1Database("DB")
    )
      .prepare("INSERT INTO usage(id,day,requests,read_at) VALUES(1,?,?,?)")
      .bind(new Date().toISOString().slice(0, 10), requests, Date.now())
      .run();
  return String(await mf.ready).replace(/\/$/, "");
}
function connect(origin, room, role, extra = "") {
  return new Promise((resolve) => {
    const ws = new WebSocket(
      origin.replace("http", "ws") +
        "/api/meet?room=" +
        room +
        "&role=" +
        role +
        extra,
      { headers: { origin } },
    );
    ws.onopen = () => (ws.close(), resolve("open"));
    ws.onerror = () => resolve("refused");
  });
}

test("no numbers yet: the bar says so and nothing is stopped", async (t) => {
  const origin = await site(t);
  const u = await (await fetch(origin + "/api/usage")).json();
  assert.equal(u.known, false);
  const svg = await (await fetch(origin + "/api/usage.svg")).text();
  assert.match(svg, /ще збираються/);
  assert.equal(
    await connect(origin, "c".repeat(64), "host", "&proof=" + "d".repeat(64)),
    "open",
  );
});

test("86%: the home page bar and the warning numbers", async (t) => {
  const origin = await site(t, 86000);
  const u = await (await fetch(origin + "/api/usage")).json();
  assert.equal(u.known, true);
  assert.equal(u.percent, 86);
  const res = await fetch(origin + "/api/usage.svg");
  assert.equal(res.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  const svg = await res.text();
  assert.match(svg, /всі вчителі разом використали 86%/);
  assert.equal((svg.match(/class="on"/g) ?? []).length, 17);
  // The home page shows it as a picture and still has no scripts.
  const home = await (await fetch(origin + "/")).text();
  assert.match(home, /\/api\/usage\.svg/);
  assert.match(home, /спільний для всіх учителів/);
  assert.doesNotMatch(
    home.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, ""),
    /<script/,
  );
});

test("95%: no new class, learners still reach a class", async (t) => {
  const origin = await site(t, 96000);
  const svg = await (await fetch(origin + "/api/usage.svg")).text();
  assert.match(svg, /вичерпано/);
  assert.equal(
    await connect(origin, "e".repeat(64), "host", "&proof=" + "f".repeat(64)),
    "refused",
  );
  assert.equal(await connect(origin, "e".repeat(64), "guest"), "open");
});
