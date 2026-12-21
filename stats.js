// Anonymous use and error counts (docs/architecture.md, «Use, errors and
// feedback»). Numbers by day only: never who, never at what time. Kept on
// this device in localStorage and sent once a day (the teacher's page) or
// handed to the teacher's page during a lesson (the learner's page).
const statsKey = "fiasko-stats";
const statsLimits = { days: 14, names: 300, errors: 50, text: 160 };
// "учень · " on the learner's page, so both sides are told apart.
let statsPrefix = "";
function statsLoad() {
  try {
    const s = JSON.parse(localStorage.getItem(statsKey));
    return s && typeof s === "object" && s.days ? s : { days: {} };
  } catch {
    return { days: {} };
  }
}
function statsSave(s) {
  try {
    const days = Object.keys(s.days).sort();
    for (const d of days.slice(0, Math.max(0, days.length - statsLimits.days)))
      delete s.days[d];
    localStorage.setItem(statsKey, JSON.stringify(s));
  } catch {}
}
function statsToday() {
  return new Date().toISOString().slice(0, 10);
}
function statsDayOf(s, day = statsToday()) {
  return (s.days[day] ??= { use: {}, errors: {} });
}
// Words in quotes can be someone's test or question: they never leave.
function statsClean(text) {
  return String(text ?? "")
    .replace(/«[^»]*»/g, "«…»")
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, statsLimits.text);
}
function countUse(name, n = 1) {
  const s = statsLoad();
  const d = statsDayOf(s);
  const key = statsClean(statsPrefix + name).slice(0, 80);
  if (!(key in d.use) && Object.keys(d.use).length >= statsLimits.names) return;
  d.use[key] = (d.use[key] || 0) + n;
  statsSave(s);
}
// Once a day per device: what kind of device and browser this is.
function countDevice() {
  const s = statsLoad();
  const d = statsDayOf(s);
  if (d.device) return;
  d.device = true;
  statsSave(s);
  countUse("пристрій: " + deviceName());
}
function deviceName() {
  const ua = navigator.userAgent || "";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/.test(ua) ||
        (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
      ? "iOS"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : "інша";
  const kind =
    /iPad|Tablet/.test(ua) ||
    (os === "iOS" && /Macintosh/.test(ua)) ||
    (os === "Android" && !/Mobile/.test(ua))
      ? "планшет"
      : /Mobile|iPhone|Android/.test(ua)
        ? "телефон"
        : "комп’ютер";
  return kind + ", " + os + ", " + browserName();
}
function browserName() {
  const ua = navigator.userAgent || "";
  for (const [name, re] of [
    ["Samsung", /SamsungBrowser\/(\d+)/],
    ["Edge", /Edg\w*\/(\d+)/],
    ["Opera", /OPR\/(\d+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
    ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
    ["Safari", /Version\/(\d+).*Safari/],
  ]) {
    const m = ua.match(re);
    if (m) return name + " " + m[1];
  }
  return "інший браузер";
}
function countError(place, message) {
  const s = statsLoad();
  const d = statsDayOf(s);
  const key = [
    statsClean(place).slice(0, 80),
    statsClean(message),
    browserName(),
  ].join("\u0001");
  if (!(key in d.errors) && Object.keys(d.errors).length >= statsLimits.errors)
    return;
  d.errors[key] = (d.errors[key] || 0) + 1;
  statsSave(s);
}
// Errors in this site's own code, with the file and line, never the page.
function watchErrors() {
  addEventListener("error", (e) => {
    if (
      !e.filename ||
      new URL(e.filename, location.href).origin !== location.origin
    )
      return;
    countError(
      prefix + new URL(e.filename).pathname + ":" + e.lineno,
      e.message,
    );
  });
  addEventListener("unhandledrejection", (e) => {
    if (e.reason instanceof Error)
      countError("обіцянка", e.reason.name + ": " + e.reason.message);
  });
}
// The days ready to send: finished days, or all of them (learner's page).
function statsTake(all = false) {
  const s = statsLoad();
  const today = statsToday();
  const out = {};
  for (const [day, d] of Object.entries(s.days))
    if (all || day < today) {
      const use = d.use;
      const errors = Object.entries(d.errors).map(([k, n]) => [
        ...k.split("\u0001"),
        n,
      ]);
      if (Object.keys(use).length || errors.length) out[day] = { use, errors };
    }
  return Object.keys(out).length ? out : null;
}
function statsSent(days) {
  const s = statsLoad();
  for (const day of Object.keys(days)) {
    const d = s.days[day];
    if (!d) continue;
    for (const [k, n] of Object.entries(days[day].use)) {
      d.use[k] -= n;
      if (d.use[k] <= 0) delete d.use[k];
    }
    for (const [place, message, browser, n] of days[day].errors) {
      const k = [place, message, browser].join("\u0001");
      d.errors[k] -= n;
      if (d.errors[k] <= 0) delete d.errors[k];
    }
    if (
      day < statsToday() &&
      !Object.keys(d.use).length &&
      !Object.keys(d.errors).length
    )
      delete s.days[day];
  }
  statsSave(s);
}
// The teacher's page adds what a learner's page handed over (local/host.js).
function statsMerge(days) {
  if (!days || typeof days !== "object") return;
  const s = statsLoad();
  for (const [day, d] of Object.entries(days).slice(0, statsLimits.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > statsToday() || !d) continue;
    const mine = statsDayOf(s, day);
    for (const [k, n] of Object.entries(d.use ?? {}).slice(
      0,
      statsLimits.names,
    )) {
      const key = statsClean(k).slice(0, 80);
      if (
        Number.isInteger(n) &&
        n > 0 &&
        n < 100000 &&
        (key in mine.use || Object.keys(mine.use).length < statsLimits.names)
      )
        mine.use[key] = (mine.use[key] || 0) + n;
    }
    for (const e of (Array.isArray(d.errors) ? d.errors : []).slice(
      0,
      statsLimits.errors,
    )) {
      if (!Array.isArray(e) || !Number.isInteger(e[3]) || e[3] < 1) continue;
      const key = [
        statsClean(e[0]).slice(0, 80),
        statsClean(e[1]),
        statsClean(e[2]).slice(0, 40),
      ].join("\u0001");
      if (
        key in mine.errors ||
        Object.keys(mine.errors).length < statsLimits.errors
      )
        mine.errors[key] = (mine.errors[key] || 0) + Math.min(e[3], 1000);
    }
  }
  statsSave(s);
}
