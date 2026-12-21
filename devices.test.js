// Every pairing of devices (owner's question, 21 December 2026): the teacher
// on a phone or a computer, learners on phones and computers. The teacher's
// phone holds a class of 30: two learners in real browsers (a computer and
// a phone), 28 more through the meeting point from Node, like real pages.
// With WEBKIT=1 (CI installs Playwright's WebKit) a second round puts the
// teacher on an iPhone-like Safari. Skipped where no Chromium is installed.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, webkit, devices } from "playwright-core";
import { start } from "./dev.js";
import kit from "./testkit.js";

const executablePath = process.env.CHROMIUM || "/usr/bin/chromium";
const names = Array.from(
  { length: 30 },
  (_, i) => "Учень" + (i + 1) + " Тестовий",
);

async function lesson(t, teacherDevice) {
  const mf = await start();
  t.after(() => mf.dispose());
  const origin = String(await mf.ready).replace(/\/$/, "");
  const chrome = await chromium.launch({ executablePath });
  t.after(() => chrome.close());
  const errors = [];
  const setup = (file) => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => (window.__clip = text) },
    });
    const handle = {
      queryPermission: async () => "granted",
      requestPermission: async () => "granted",
      createWritable: async () => ({
        write: async () => {},
        close: async () => {},
      }),
    };
    window.showSaveFilePicker = async () => handle;
  };
  const open = async (browser, options) => {
    const context = await browser.newContext(options);
    await context.addInitScript(setup);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) =>
      d.type() === "prompt" ? d.accept("9-А") : d.accept(),
    );
    return page;
  };
  const button = (page, name) =>
    page.getByRole("button", { name, exact: true }).click();
  // Nothing sticks out to the side on a narrow screen.
  const fits = async (page, where) => {
    const { wide, view } = await page.evaluate(() => ({
      wide: document.documentElement.scrollWidth,
      view: innerWidth,
    }));
    assert.ok(wide <= view + 1, where + ": " + wide + " > " + view);
  };

  const teacher = await open(
    teacherDevice.browser ?? chrome,
    teacherDevice.options,
  );
  const narrow = teacherDevice.options.viewport.width < 600;
  await teacher.goto(origin + "/teacher");
  await button(teacher, "Зареєструватися");
  await teacher.getByLabel("Ім’я або логін").fill("Вчитель з телефона");
  await teacher.locator("input[name=password]").fill("Пароль для тесту");
  await button(teacher, "Зареєструватися");
  await teacher.getByText("Мої тести").first().waitFor();
  if (narrow) await fits(teacher, "tests");
  await teacher.evaluate(() => (location.hash = "#/classes"));
  await button(teacher, "+ Створити клас");
  await teacher.getByLabel("Учні, по імені в рядку").fill(names.join("\n"));
  await button(teacher, "Додати в клас");
  await teacher.getByText(names[29]).waitFor();
  if (narrow) await fits(teacher, "classes");
  await teacher.evaluate(() => (location.hash = "#/edit/new"));
  await teacher.getByLabel("Назва тесту").fill("Перевірка пристроїв");
  await button(teacher, "Вставити з буфера");
  await teacher
    .getByLabel("Текст питань")
    .fill(
      "? Скільки буде 2 + 2?\n- 3\n+ 4\n\n? По порядку\n> Один\n> Два\n> Три\n",
    );
  await button(teacher, "Додати");
  await button(teacher, "Далі: запуск");
  await button(teacher, "Відкрити вхід для учнів");
  await button(teacher, "Зберегти і почати");
  await button(teacher, "Копіювати посилання");
  const link = await teacher.evaluate(() => window.__clip);
  if (narrow) await fits(teacher, "class screen");
  // The class screen tells a phone or tablet teacher to stay on the page.
  await teacher
    .getByText(
      narrow
        ? "На телефоні чи планшеті не перемикайтеся"
        : "Можна перемикатися на інші вкладки й програми",
      { exact: false },
    )
    .first()
    .waitFor();

  // Two learners in browsers: a computer and a phone.
  const learners = [];
  for (const options of teacherDevice.learners) {
    const page = await open(options.browser ?? chrome, options.options);
    learners.push(page);
    const n = learners.length;
    await page.goto(link);
    await button(page, "Перейти до списку");
    await page.getByText("Учень" + n + " Т.", { exact: true }).click();
    await button(page, "Це я");
    await page.getByText("чекаємо початку").waitFor();
  }

  // 28 more learners from Node through the same meeting point.
  globalThis.location = { origin };
  const Base = globalThis.__BaseWebSocket ?? globalThis.WebSocket;
  globalThis.__BaseWebSocket = Base;
  globalThis.WebSocket = class extends Base {
    constructor(url, protocols) {
      super(url, { protocols, headers: { origin } });
    }
  };
  const local = await import("./dist/local.mjs");
  const parsed = kit.parseRunLink(link.split("#")[1]);
  const node = [];
  t.after(() => node.forEach((g) => g.close()));
  const first = local.guestLink(parsed.link);
  node.push(first);
  const roster = await first.request("join", { link: parsed.link });
  assert.equal(roster.status, 200, roster.data.error);
  const bundle = await kit.openStudentBundle(
    parsed.runKey,
    roster.data.student,
    parsed.fingerprint,
  );
  const publicKey = await kit.importPublicKey(bundle.publicKey);
  const seats = bundle.roster.slice(learners.length);
  const tokens = await Promise.all(
    seats.map(async (r, i) => {
      const g = i ? local.guestLink(parsed.link) : first;
      if (i) node.push(g);
      const key = (await kit.newAttemptKey(publicKey)).box;
      const res = await g.request(
        "join",
        { link: parsed.link, seat: r.seat, key },
        30000,
      );
      assert.equal(res.status, 200, res.data.error);
      return { g, token: res.data.token };
    }),
  );
  assert.equal(tokens.length, 28);

  await button(teacher, "Почати для всіх");
  for (const page of learners)
    await page.getByText("питання 1 з 2").waitFor({ timeout: 30000 });
  // Everyone answers at about the same time.
  const started = Date.now();
  const sent = await Promise.all(
    tokens.map(async ({ g, token }) => {
      const view = (await g.request("attempt", { token, full: true }, 30000))
        .data;
      assert.equal(view.state, "active");
      const p = view.plan[0];
      const box = await kit.sealAnswer(publicKey, view.id, p.id, [
        p.options[0],
      ]);
      const res = await g.request(
        "attempt",
        {
          token,
          version: 2,
          batch: crypto.randomUUID(),
          generation: view.generation,
          revision: view.revision,
          position: 0,
          furthest: 0,
          draft: { [p.id]: box },
        },
        30000,
      );
      return res.status;
    }),
  );
  assert.deepEqual([...new Set(sent)], [200]);
  for (const page of learners) {
    const area = page.locator(".grid-answer");
    if (await area.count())
      await page
        .locator(".grid-answer tbody tr:nth-child(1) button")
        .first()
        .click();
    else await page.locator(".choice").first().click();
    await page.getByText("збережено ✓").waitFor({ timeout: 30000 });
    if (narrow || page.viewportSize().width < 600) await fits(page, "learner");
  }
  console.log(
    teacherDevice.name +
      ": 30 learners answered in " +
      (Date.now() - started) +
      " ms",
  );
  // The teacher's phone still shows the class and counts everyone.
  await teacher.waitForFunction(() =>
    document.body.innerText.includes("Учень30"),
  );
  assert.deepEqual(errors, []);
}

const androidTeacher = {
  name: "Android phone teacher",
  options: { ...devices["Pixel 7"] },
  learners: [
    { options: { viewport: { width: 1280, height: 800 } } },
    { options: { ...devices["Pixel 7"] } },
  ],
};
test(
  "a teacher's Android phone runs a class of 30, learners on computers and phones",
  { skip: !existsSync(executablePath) && "no Chromium here" },
  (t) => lesson(t, androidTeacher),
);

test(
  "a teacher's computer with learners on Safari (WebKit)",
  { skip: process.env.WEBKIT !== "1" && "WebKit not installed here" },
  async (t) => {
    const safari = await webkit.launch();
    t.after(() => safari.close());
    await lesson(t, {
      name: "computer teacher, Safari learners",
      options: { viewport: { width: 1280, height: 800 } },
      learners: [
        { browser: safari, options: { ...devices["Desktop Safari"] } },
        { browser: safari, options: { ...devices["iPhone 14"] } },
      ],
    });
  },
);

test(
  "a teacher's iPhone (WebKit) runs the class",
  { skip: process.env.WEBKIT !== "1" && "WebKit not installed here" },
  async (t) => {
    const safari = await webkit.launch();
    t.after(() => safari.close());
    await lesson(t, {
      name: "iPhone teacher",
      browser: safari,
      options: { ...devices["iPhone 14"] },
      learners: [
        { options: { viewport: { width: 1280, height: 800 } } },
        { browser: safari, options: { ...devices["iPhone 14"] } },
      ],
    });
  },
);
