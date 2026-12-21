import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import "./build.js";

// stats.js on a device: numbers by day, quoted text never kept.
function device(
  ua = "Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0 Mobile Safari/537.36",
) {
  const store = new Map();
  const ctx = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, String(v)),
    },
    navigator: { userAgent: ua, maxTouchPoints: 5 },
    addEventListener() {},
    location: { href: "https://site.test/", origin: "https://site.test" },
    URL,
  };
  vm.createContext(ctx);
  vm.runInContext(
    readFileSync("stats.js", "utf8") +
      "\nthis.api={countUse,countDevice,countError,statsTake,statsSent,statsMerge,statsLoad,set prefix(p){statsPrefix=p}};",
    ctx,
  );
  return { api: ctx.api, store };
}

test("counts by day, quoted words removed, finished days taken once", () => {
  const { api } = device();
  api.countUse("екран: tests");
  api.countUse("екран: tests");
  api.countDevice();
  api.countDevice();
  api.countError("/app.js:5", "Виправте питання «Яка столиця Франції?»");
  const s = api.statsLoad();
  const today = Object.keys(s.days)[0];
  assert.equal(s.days[today].use["екран: tests"], 2);
  assert.equal(s.days[today].use["пристрій: телефон, Android, Chrome 131"], 1);
  assert.doesNotMatch(JSON.stringify(s), /Франції/);
  // Today is not finished yet: the teacher's page sends nothing.
  assert.equal(api.statsTake(), null);
  // The learner's page hands over everything, then forgets what was sent.
  const all = api.statsTake(true);
  assert.equal(all[today].use["екран: tests"], 2);
  api.statsSent(all);
  api.countUse("екран: tests");
  assert.equal(api.statsLoad().days[today].use["екран: tests"], 1);
});

test("the teacher's page takes learners' counts only in the right shape", () => {
  const { api } = device();
  const day = new Date().toISOString().slice(0, 10);
  api.statsMerge({
    [day]: {
      use: { "учень · кнопка: Здати роботу": 3, bad: -1, huge: 1e9 },
      errors: [["учень · /student.js:9", "Error: «Іван»", "Safari 15", 2], "x"],
    },
    "2999-01-01": { use: { future: 1 } },
  });
  const s = api.statsLoad();
  assert.equal(
    JSON.stringify(s.days[day].use),
    JSON.stringify({ "учень · кнопка: Здати роботу": 3 }),
  );
  assert.equal(Object.keys(s.days[day].errors).length, 1);
  assert.doesNotMatch(JSON.stringify(s), /Іван|2999/);
});

test("only the site's own button labels are counted", () => {
  const app = readFileSync("dist/site/app.js", "utf8");
  const labels = JSON.parse(
    app.match(/const statLabels=new Set\((\[.*?\])\);/)[1],
  );
  assert.ok(labels.includes("Почати для всіх"));
  assert.ok(labels.includes("Відкрити вхід для учнів"));
  const student = readFileSync("dist/site/student.js", "utf8");
  assert.match(student, /const statLabels=new Set\(\[.*"Здати роботу"/);
});
