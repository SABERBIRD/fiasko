import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
export async function mediaChecks(t, { origin, teacher, password, call }) {
  await t.test(
    "Media editor, portable exchange, scoped access and offline assignment",
    async () => {
      const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
      });
      try {
        const page = await browser.newPage();
        page.setDefaultTimeout(5000);
        page.on("pageerror", (e) => console.error(e.message));
        const click = (name) =>
          page.getByRole("button", { name, exact: true }).click();
        const write = async (path, b, method = "POST") => {
          const res = await teacher(path, method, b),
            data = await res.json();
          assert.ok(res.ok, path + " " + data.error);
          return data;
        };
        await page.goto(origin + "/teacher");
        await page.getByLabel("Ключ учителя").fill(password);
        await click("Увійти ключем");
        await click("Банк питань");
        await click("Створити питання");
        const prompt = "Виберіть фігуру";
        await page.getByLabel("Текст питання").fill(prompt);
        await page.getByLabel("Папка / підпапка").fill("Фігури");
        const png = await page.evaluate(() => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 16;
          canvas.getContext("2d").fillRect(0, 0, 16, 16);
          return canvas.toDataURL().split(",")[1];
        });
        for (let i = 0; i < 2; i++) {
          await page
            .getByLabel("Варіант", { exact: true })
            .nth(i)
            .fill(["Квадрат", "Коло"][i]);
          await page
            .locator("input[type=file]")
            .nth(i)
            .setInputFiles({
              name: "shape.png",
              mimeType: "image/png",
              buffer: Buffer.from(png, "base64"),
            });
          await page
            .getByLabel("Опис зображення")
            .nth(i)
            .fill("Фігура " + i);
        }
        await page.getByLabel("Правильний", { exact: true }).first().check();
        const saved = page.waitForResponse(
          (r) =>
            r.url().endsWith("/questions") && r.request().method() === "POST",
        );
        await click("Зберегти питання");
        const response = await saved;
        assert.ok(response.ok(), await response.text());
        const { id } = await response.json();
        await page.getByLabel("Пошук").fill(prompt);
        await click("Вибрати всі знайдені");
        await click("Експорт");
        const download = page.waitForEvent("download");
        await click("JSON з ключами");
        const source = await readFile(await (await download).path(), "utf8");
        const bundle = JSON.parse(source),
          [q] = bundle.questions;
        assert.equal(bundle.version, 2);
        assert.equal(q.media, q.options[0].media);
        assert.deepEqual(Object.keys(bundle.assets), [q.media]);
        const route = "media/" + q.media;
        assert.equal((await call(route)).status, 401);
        assert.equal(
          (await call(route, "GET", undefined, "__Host-teacher=other")).status,
          404,
        );
        const preview = await write("questions/preview", { source });
        assert.equal(preview.rows[0].question.alt, q.alt);
        assert.equal((await write("questions/import", bundle)).count, 1);
        for (const change of [
          { assets: {} },
          { assets: { [q.media]: "A".repeat(349529) } },
          { questions: [{ ...q, alt: " " }] },
          { questions: [{ ...q, media: "https://example.invalid" }] },
          { version: 1 },
        ]) {
          assert.equal(
            (
              await teacher("questions/import", "POST", {
                ...bundle,
                ...change,
              })
            ).status,
            400,
          );
        }
        const { id: testId } = await write("tests", {
          name: "Фігури",
          pools: [
            {
              name: "Фігури",
              type: "single",
              include: [id],
              exclude: [],
              required: [],
              draw: 1,
              folder: [],
              tags: [],
            },
          ],
        });
        const { id: classId } = await write("classes", {
          name: "7-Я",
          students: [{ name: "Тест Учень", label: "Тест У." }],
        });
        const run = await write("runs", { classId, testId, minutes: 10 });
        await write(
          "questions/" + id,
          {
            ...q,
            revision: 1,
            media: null,
            options: q.options.map(({ id, text }) => ({ id, text })),
          },
          "PUT",
        );
        await write("runs/" + run.id, { action: "start" }, "PATCH");
        page.on("dialog", (d) => d.accept());
        await page.goto(origin + "/join#" + run.link);
        await click("Перейти до списку");
        await page.locator("section select").selectOption({ index: 1 });
        await click("Підтвердити ім’я");
        const loaded = () =>
          page.waitForFunction(() =>
            [0, 1].every(
              (i) =>
                document.querySelector('img[alt="Фігура ' + i + '"]')
                  ?.naturalWidth === 16,
            ),
          );
        await loaded();
        const token = await page.evaluate(() =>
          localStorage.getItem("fiasko:" + location.hash.slice(1)),
        );
        const media = async (id) =>
          fetch(origin + "/api/attempt", {
            method: "POST",
            headers: { origin },
            body: JSON.stringify({ token, media: id }),
          });
        assert.equal((await media("0".repeat(64))).status, 404);
        await page.evaluate(() =>
          navigator.serviceWorker.ready.then(() => true),
        );
        await page.context().setOffline(true);
        await page.reload();
        await click("Повернутися до роботи");
        await loaded();
        await page.context().setOffline(false);
        await write("runs/" + run.id, { action: "close" }, "PATCH");
        assert.equal((await media(q.media)).status, 404);
      } finally {
        await browser.close();
      }
    },
  );
}
