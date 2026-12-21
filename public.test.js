import test from "node:test";
import assert from "node:assert/strict";
import { classroom } from "./localkit.js";
import { sealedLesson } from "./fixture.js";

test("bare public pages and refusing self-announced AI agents", async (t) => {
  const c = await classroom(t);
  const { origin, site } = c;

  const home = await fetch(origin + "/");
  const html = await home.text();
  // The home page is the one page open to search engines, and runs nothing:
  // its only script block is data for them.
  assert.equal(home.headers.get("x-robots-tag"), null);
  assert.match(html, /name="description"/);
  assert.match(html, /og:image/);
  assert.doesNotMatch(
    html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, ""),
    /app\.js|student\.js|<script/,
  );
  const teacher = await fetch(origin + "/teacher");
  assert.equal(teacher.headers.get("x-robots-tag"), "noindex, nofollow");
  await teacher.body.cancel();
  assert.match(
    await (await fetch(origin + "/sitemap.xml")).text(),
    /<loc>.*\/<\/loc>/,
  );
  assert.equal(
    (await fetch(origin + "/card.png")).headers.get("content-type"),
    "image/png",
  );
  assert.match(html, /github\.com\/SABERBIRD\/fiasko/);
  assert.match(await (await fetch(origin + "/teacher")).text(), /\/app\.js/);
  assert.match(
    await (await fetch(origin + "/robots.txt")).text(),
    /Disallow: \//,
  );
  // Nothing about teachers or classes is on the site any more.
  const api = await fetch(origin + "/api/teacher/classes");
  assert.equal(api.status, 404);
  assert.equal(api.headers.get("x-robots-tag"), "noindex, nofollow");
  // The meeting point accepts only pages of this site.
  const foreign = await new Promise((resolve) => {
    const ws = new globalThis.__BaseWebSocket(
      origin.replace("http", "ws") +
        "/api/meet?room=" +
        "a".repeat(64) +
        "&role=guest",
      { headers: { origin: "https://evil.example" } },
    );
    ws.onopen = () => (ws.close(), resolve("open"));
    ws.onerror = () => resolve("refused");
  });
  assert.equal(foreign, "refused");

  const agentPage = await fetch(origin + "/join", {
    headers: { "Signature-Agent": '"https://chatgpt.com"' },
  });
  assert.equal(agentPage.status, 403);
  assert.match(await agentPage.text(), /ШІ-агента/);
  assert.equal((await fetch(origin + "/join")).status, 200);

  const { id, link, seat, key } = await sealedLesson(site);
  const join = (b, headers = {}) =>
    site("/api/join", {
      method: "POST",
      headers,
      body: JSON.stringify({ link, ...b }),
    });
  const refused = await join(
    { seat },
    { "Signature-Agent": '"https://chatgpt.com"' },
  );
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).error, /ШІ-агента/);
  const { token } = await (await join({ seat, key })).json();
  assert.ok(token);
  const attempt = (headers = {}) =>
    site("/api/attempt", {
      method: "POST",
      headers,
      body: JSON.stringify({ link, token }),
    });
  assert.equal((await attempt()).status, 200);
  assert.equal(
    (await attempt({ "User-Agent": "Mozilla/5.0 Claude-User/1.0" })).status,
    403,
  );
  const changes = await (
    await site("/api/teacher/runs/" + id + "/changes?after=0")
  ).json();
  assert.deepEqual(
    changes.agents.map((x) => x.seat),
    [seat, seat],
  );
  // A link that was never made finds no teacher; the page keeps waiting.
  const lone = c.learner("missing");
  await assert.rejects(lone.request("join", { link: "missing" }, 1500));
  assert.equal(lone.host, false);
});
