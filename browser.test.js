// The main path in a real browser: the teacher registers, makes a class and a
// test, opens the run; a learner on a phone joins (through the meeting point
// and a direct channel to the teacher's page), answers and hands in; the
// teacher sees the results, one learner's work and its replay, saves the
// file and opens it in another browser with the password. Runs where a
// Chromium is installed (CI sets CHROMIUM); skipped elsewhere.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { start } from "./dev.js";

const executablePath = process.env.CHROMIUM || "/usr/bin/chromium";
const password = "Вишня весна 2026";

test(
  "teacher and learner in Chromium",
  { skip: !existsSync(executablePath) && "no Chromium here" },
  async (t) => {
    const pages = [];
    const errors = [];
    const notes = [];
    const wires = [];
    try {
      await mainPath(t, pages, errors, notes, wires);
    } catch (e) {
      // Say what every page showed when it broke.
      const shown = [];
      for (const p of pages)
        shown.push(
          p.url().split("#")[0] +
            ": " +
            (
              await p
                .locator("body")
                .innerText()
                .catch(() => "")
            )
              .replace(/\s+/g, " ")
              .slice(0, 400),
        );
      throw Error(
        e.message.split("\n")[0] +
          "\n" +
          shown.join("\n") +
          "\nerrors: " +
          [...errors, ...notes].join(" ; ") +
          "\nwire:\n" +
          wires.join("\n"),
      );
    }
  },
);
async function mainPath(t, pages, errors, notes, wires) {
  {
    const mf = await start();
    t.after(() => mf.dispose());
    const origin = String(await mf.ready).replace(/\/$/, "");
    // The long check runs Chrome with a window (under xvfb in CI), where a
    // tab in the background is hidden as on a teacher's computer.
    // Playwright turns off Chrome's slowing of background tabs by default;
    // the long check keeps it on, as on a teacher's computer.
    const long = process.env.FIASKO_LONG === "1";
    const browser = await chromium.launch({
      executablePath,
      headless: !long,
      ignoreDefaultArgs: long
        ? [
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
          ]
        : [],
    });
    t.after(() => browser.close());
    // The clipboard is replaced, so the copied link can be read back; the
    // file pickers are replaced, so the saved file can be read back and
    // opened again (a real picker is a window outside the page).
    const clipboard = (file) => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => (window.__clip = text),
          readText: async () => "",
        },
      });
      const handle = {
        queryPermission: async () => "granted",
        requestPermission: async () => "granted",
        createWritable: async () => ({
          write: async (bytes) => (window.__saved = new Uint8Array(bytes)),
          close: async () => {},
        }),
        getFile: async () =>
          new File(
            [new Uint8Array(file ?? [])],
            "Фіаско 2026-12-21 16-05.fiasko",
          ),
      };
      window.showSaveFilePicker = async () => handle;
      window.showOpenFilePicker = async () => [handle];
    };
    const open = async (options, file, prepare) => {
      const context = await browser.newContext(options);
      await context.addInitScript(clipboard, file);
      await prepare?.(context);
      const page = await context.newPage();
      pages.push(page);
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(e.message));
      // The meeting point's traffic, for reading a failure.
      const tag = "p" + pages.length + " ";
      const wire = (text) => {
        wires.push(tag + text.slice(0, 140));
        if (wires.length > 120) wires.shift();
      };
      page.on("websocket", (ws) => {
        wire("ws " + ws.url().split("?")[1]);
        ws.on("framesent", (f) => wire("> " + f.payload));
        ws.on("framereceived", (f) => wire("< " + f.payload));
        ws.on("close", () => wire("ws closed"));
        ws.on("socketerror", (e) => wire("ws error " + e));
      });
      page.on(
        "response",
        (r) => r.status() >= 400 && wire(r.status() + " " + r.url()),
      );
      page.on(
        "console",
        (m) => m.type() === "error" && notes.push(m.text().slice(0, 300)),
      );
      page.on("dialog", (d) =>
        d.type() === "prompt" ? d.accept("7-Б") : d.accept(),
      );
      return page;
    };
    // The teacher's connection to the meeting point can be cut, as when a
    // phone puts the page to sleep.
    const teacherCut = { on: false, open: new Set() };
    const teacher = await open(
      { viewport: { width: 1280, height: 900 } },
      null,
      (context) =>
        context.routeWebSocket(/\/api\/meet/, (ws) => {
          if (teacherCut.on) return ws.close();
          ws.connectToServer();
          teacherCut.open.add(ws);
          ws.onClose(() => teacherCut.open.delete(ws));
        }),
    );
    // On a failure, say what the page said and what broke in it.
    const button = async (page, name) => {
      try {
        await page.getByRole("button", { name, exact: true }).click();
      } catch (e) {
        const said = await page
          .locator("[role=status]")
          .first()
          .textContent()
          .catch(() => "");
        throw Error(
          e.message.split("\n")[0] +
            " | page says: " +
            said +
            " | errors: " +
            [...errors, ...notes].join(" ; "),
        );
      }
    };

    await teacher.goto(origin + "/teacher");
    await teacher.getByText("Вітаю!").waitFor();
    await button(teacher, "Зареєструватися");
    await teacher.getByLabel("Ім’я або логін").fill("Олена Петрівна");
    await teacher.locator("input[name=password]").fill(password);
    await button(teacher, "Показати");
    assert.equal(
      await teacher.locator("input[name=password]").getAttribute("type"),
      "text",
    );
    await button(teacher, "Зареєструватися");
    await teacher.getByText("Мої тести").first().waitFor();
    // This device is remembered: a reload opens straight away.
    await teacher.waitForTimeout(1000);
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
        "? У якому році почалося повстання?\n- 1647\n+ 1648\n- 1649\n\n? Поясніть причину.\n~\n\n? Розташуйте події по порядку.\n> Зборівський договір\n> Переяславська рада\n> Полтавська битва\n",
      );
    await button(teacher, "Додати");
    await teacher.getByText("Поясніть причину.").first().waitFor();
    await button(teacher, "Далі: запуск");
    await button(teacher, "Відкрити вхід для учнів");
    // Changes not in the file yet: it is saved before the class starts.
    await button(teacher, "Зберегти і почати");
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
    // A second learner whose phone cannot open a direct channel: everything
    // goes through the meeting point, which the test can cut off.
    const cut = { on: false, open: new Set() };
    const phone2 = await open(
      { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
      null,
      async (context) => {
        await context.addInitScript(() => delete window.RTCPeerConnection);
        await context.routeWebSocket(/\/api\/meet/, (ws) => {
          if (cut.on) return ws.close();
          ws.connectToServer();
          cut.open.add(ws);
          ws.onClose(() => cut.open.delete(ws));
        });
      },
    );
    await phone2.goto(link);
    await button(phone2, "Перейти до списку");
    await phone2.getByText("Іван К.").click();
    await button(phone2, "Це я");
    await phone2.getByText("чекаємо початку").waitFor();

    await button(teacher, "Почати для всіх");
    await phone.getByText("питання 1 з 3").waitFor({ timeout: 20000 });
    // Each question: a written one, a choice, or a sequence of taps in the
    // answer grid (no dragging).
    const answer = async () => {
      const area = phone.locator("textarea");
      if (await area.count()) return area.fill("Утиски шляхти");
      if (await phone.locator(".grid-answer").count()) {
        for (const row of [1, 2, 3])
          await phone
            .locator(`.grid-answer tbody tr:nth-child(${row}) button`)
            .nth(row - 1)
            .click();
        return;
      }
      await phone.getByText("1648", { exact: true }).click();
    };
    const title = async () =>
      (await phone.locator(".tb span").first().textContent()).trim();
    await answer();
    // A message to all learners appears on top of the question.
    await teacher
      .getByLabel("Повідомлення всім учням")
      .fill("У питанні 5 помилка, пропустіть");
    await button(teacher, "Надіслати всім");
    await phone
      .getByText("У питанні 5 помилка, пропустіть")
      .waitFor({ timeout: 20000 });
    await phone
      .locator(".notice-all")
      .getByRole("button", { name: "Закрити" })
      .click();
    // The teacher switches to another tab (a video call, a messenger): the
    // class goes on. FIASKO_LONG=1 makes the sleep and the cut connection
    // below last three minutes and one minute.
    // Another tab opens in the teacher's window and comes to the front, as
    // when the teacher switches to a video call. With a real window (the
    // long check) Chrome then treats the class tab as hidden.
    const popup = teacher.waitForEvent("popup");
    await teacher.evaluate((u) => window.open(u, "_blank"), origin + "/");
    const tab = await popup;
    await tab.bringToFront();
    await teacher.waitForTimeout(1000);
    const hidden = await teacher.evaluate(() => document.visibilityState);
    console.log("teacher tab in background: " + hidden);
    const saved2 = () =>
      phone2.getByText("збережено ✓").waitFor({ timeout: 60000 });
    const answer2 = async () => {
      const area = phone2.locator("textarea");
      if (await area.count()) return area.fill("Відповідь у фоні");
      if (await phone2.locator(".grid-answer").count())
        return phone2
          .locator(".grid-answer tbody tr:nth-child(1) button")
          .first()
          .click();
      await phone2.getByText("1647", { exact: true }).click();
    };
    const next2 = phone2.getByRole("button", { name: "Далі", exact: true });
    await phone2.getByText("питання 1 з 3").waitFor({ timeout: 20000 });
    await answer2();
    await saved2();
    // A phone or tablet puts the teacher's page to sleep when the teacher
    // switches apps, and its connection to the meeting point goes. The
    // learner keeps working; the answer waits on the learner's phone and
    // arrives once the teacher's page is back.
    teacherCut.on = true;
    for (const ws of teacherCut.open) await ws.close();
    await next2.click();
    await phone2.getByText("питання 2 з 3").waitFor();
    await answer2();
    await phone2
      .getByText("Збережено на телефоні · чекає інтернету")
      .waitFor({ timeout: 40000 });
    await phone2.waitForTimeout(long ? 180000 : 5000);
    teacherCut.on = false;
    await saved2();
    // The connection drops: the learner keeps working, answers wait on the
    // phone and arrive when the connection is back.
    cut.on = true;
    for (const ws of cut.open) await ws.close();
    await next2.click();
    await phone2.getByText("питання 3 з 3").waitFor();
    await answer2();
    await phone2
      .getByText("Збережено на телефоні · чекає інтернету")
      .waitFor({ timeout: 40000 });
    // While still without a connection the learner closes the page and
    // opens the link again: the page comes back from the phone's own
    // storage, on the same question with the same answer, and sends it all
    // once the connection is back.
    const back = await phone2.context().newPage();
    back.on("pageerror", (e) => errors.push(e.message));
    await phone2.close();
    await back.goto(link);
    await back.getByText("питання 3 з 3").waitFor({ timeout: 20000 });
    const kept =
      (await back.locator(".grid-answer .cell.on, .choice.on").count()) +
      (
        await back
          .locator("textarea")
          .inputValue({ timeout: 1000 })
          .catch(() => "")
      ).length;
    assert.ok(kept > 0, "the answer came back from the phone's storage");
    await back.waitForTimeout(long ? 60000 : 5000);
    cut.on = false;
    await back.getByText("збережено ✓").waitFor({ timeout: 60000 });
    await tab.close();
    await teacher.bringToFront();
    // Back and Next stay at the bottom of the phone screen.
    const next = phone.getByRole("button", { name: "Далі", exact: true });
    const box = await next.boundingBox();
    assert.ok(box.y + box.height > 844 - 140, "Далі is at the bottom");
    // Question 2 is left without an answer; «Далі» on the last question
    // comes back to it.
    await next.click();
    await phone.getByText("питання 2 з 3").waitFor();
    await next.click();
    await phone.getByText("питання 3 з 3").waitFor();
    await answer();
    await next.click();
    await phone.getByText("питання 2 з 3").waitFor();
    await answer();
    // «Список питань» shows every question answered.
    await button(phone, "Список питань");
    assert.equal(await phone.locator(".qlist .qdone").count(), 3);
    await phone
      .locator(".qlist")
      .getByRole("button", { name: "Закрити" })
      .click();
    assert.match(await title(), /питання 2 з 3/);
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
    // The file: saved, then opened in another browser with the password.
    await teacher.evaluate(() => (location.hash = "#/settings"));
    await button(teacher, "Зберегти у файл");
    await teacher.getByText("Збережено у файл.").waitFor();
    const saved = await teacher.evaluate(() => Array.from(window.__saved));
    assert.equal(String.fromCharCode(...saved.slice(0, 6)), "FIASKO");
    const laptop = await open(
      { viewport: { width: 1280, height: 800 } },
      saved,
    );
    await laptop.goto(origin + "/teacher");
    await button(laptop, "Відкрити мій файл");
    assert.equal(
      await laptop.getByLabel("Ім’я або логін").inputValue(),
      "Олена Петрівна",
    );
    await laptop.locator("input[name=password]").fill("не той пароль");
    await button(laptop, "Увійти");
    await laptop.getByText("Пароль не підходить.").waitFor();
    await laptop.locator("input[name=password]").fill(password);
    await button(laptop, "Увійти");
    await laptop.getByText("Козацтво").first().waitFor();
    // The agent game opens under its own strict page rules.
    await phone.goto(origin + "/play?from=button");
    await button(phone, "Почати гру");
    await phone.getByText("рівень 1 · крок 1 з 3").waitFor();
    assert.deepEqual(errors, []);
  }
}
