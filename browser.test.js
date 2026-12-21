// The main path in a real browser: the teacher signs in, makes a class and a
// test, opens the run; a learner on a phone joins, answers and hands in; the
// teacher sees the results, one learner's work and its replay. Runs where a
// Chromium is installed (CI sets CHROMIUM); skipped elsewhere.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { start } from "./dev.js";

const executablePath = process.env.CHROMIUM || "/usr/bin/chromium";
const key = "Lm4nB6vC8xZ1qW3eR5tY7u";

test(
  "teacher and learner in Chromium",
  { skip: !existsSync(executablePath) && "no Chromium here" },
  async (t) => {
    const mf = await start(key);
    t.after(() => mf.dispose());
    const origin = String(await mf.ready).replace(/\/$/, "");
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const errors = [];
    // The clipboard is replaced, so the copied link can be read back.
    const clipboard = () => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => (window.__clip = text),
          readText: async () => "",
        },
      });
    };
    const open = async (options) => {
      const context = await browser.newContext(options);
      await context.addInitScript(clipboard);
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("dialog", (d) =>
        d.type() === "prompt" ? d.accept("7-Б") : d.accept(),
      );
      return page;
    };
    const teacher = await open({ viewport: { width: 1280, height: 900 } });
    const button = (page, name) =>
      page.getByRole("button", { name, exact: true }).click();

    await teacher.goto(origin + "/teacher");
    await teacher.getByLabel("Ключ учителя").fill(key);
    await button(teacher, "Увійти");
    await teacher.getByText("Мої тести").first().waitFor();
    // The key is remembered on this device: a reload opens straight away.
    await teacher.reload();
    await teacher.getByText("Мої тести").first().waitFor();

    await teacher.evaluate(() => (location.hash = "#/classes"));
    await button(teacher, "+ Створити клас");
    await teacher
      .getByLabel("Учні, по імені в рядку")
      .fill("Олена Петренко\nІван Коваль");
    await button(teacher, "Додати в клас");
    await teacher.getByText("Іван Коваль").waitFor();

    await teacher.evaluate(() => (location.hash = "#/edit/new"));
    await teacher.getByLabel("Назва тесту").fill("Козацтво");
    await button(teacher, "Вставити з буфера");
    await teacher
      .getByLabel("Текст питань")
      .fill(
        "? У якому році почалося повстання?\n- 1647\n+ 1648\n- 1649\n\n? Поясніть причину.\n~\n",
      );
    await button(teacher, "Додати");
    await teacher.getByText("Поясніть причину.").first().waitFor();
    await button(teacher, "Далі: запуск");
    await button(teacher, "Відкрити вхід для учнів");
    await button(teacher, "Копіювати посилання");
    const link = await teacher.evaluate(() => window.__clip);
    assert.match(link, /\/join#.+\..+\..+/);
    const classHash = await teacher.evaluate(() => location.hash);

    const phone = await open({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await phone.goto(link);
    await button(phone, "Перейти до списку");
    await phone.getByText("Олена П.").click();
    await button(phone, "Це я");
    await phone.getByText("чекаємо початку").waitFor();

    await button(teacher, "Почати для всіх");
    await phone.getByText("питання 1 з 2").waitFor({ timeout: 20000 });
    const answer = async () => {
      const area = phone.locator("textarea");
      if (await area.count()) await area.fill("Утиски шляхти");
      else await phone.getByText("1648", { exact: true }).click();
    };
    await answer();
    // Back and Next stay at the bottom of the phone screen.
    const next = phone.getByRole("button", { name: "Далі", exact: true });
    const box = await next.boundingBox();
    assert.ok(box.y + box.height > 844 - 140, "Далі is at the bottom");
    await next.click();
    await phone.getByText("питання 2 з 2").waitFor();
    await answer();
    // The teacher leaves the class screen: the room counts by itself.
    await teacher.evaluate(() => (location.hash = "#/tests"));
    await button(phone, "Здати роботу");
    await phone
      .getByText("Роботу прийнято")
      .first()
      .waitFor({ timeout: 20000 });
    await phone.getByText("перевірить учитель 1").waitFor();

    await teacher.evaluate(
      (hash) => (location.hash = hash.replace("#/class/", "#/results/")),
      classHash,
    );
    await teacher.getByText("Олена Петренко").first().click();
    await teacher.getByText("Відповідь учня: 1648").waitFor();
    await teacher.getByText("Відповідь учня: Утиски шляхти").waitFor();
    await teacher.getByRole("link", { name: "Відтворити роботу" }).click();
    await teacher.getByText("журнал подій").waitFor();
    await teacher.getByText("здав роботу").waitFor();
    // The agent game opens under its own strict page rules.
    await phone.goto(origin + "/play?from=button");
    await button(phone, "Почати гру");
    await phone.getByText("рівень 1 · крок 1 з 3").waitFor();
    assert.deepEqual(errors, []);
  },
);
