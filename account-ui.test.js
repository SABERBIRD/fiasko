import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";
import { start } from "./dev.js";

test("teacher moves from the key to email and password, signs in and recovers access in Chromium", async (t) => {
  const invite = randomBytes(32).toString("hex");
  const mf = await start(invite);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const fill = (name, value) =>
    page.getByLabel(name, { exact: true }).fill(value);
  const email = "olena@school.example";

  await page.goto(origin + "/teacher");
  assert.equal(
    await page
      .getByRole("button", { name: "Створити обліковий запис" })
      .count(),
    0,
  );
  await fill("Ключ учителя", invite);
  await click("Увійти ключем");
  await click("Налаштування");
  await fill("Пошта", email);
  await fill("Пароль, щонайменше 10 знаків", "перший пароль 123");
  await fill("Повторіть пароль", "перший пароль 123");
  await click("Створити обліковий запис");
  const phrase = await page.locator(".phrase code").textContent();
  assert.match(phrase, /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  const next = page.getByRole("button", { name: "Продовжити", exact: true });
  assert.ok(await next.isDisabled());
  await page.getByLabel("Я зберіг фразу в надійному місці").check();
  await next.click();
  await page.getByText(email).waitFor();

  await click("Вийти");
  await fill("Пошта", email);
  await fill("Пароль", "перший пароль 123");
  await click("Увійти");
  await page.getByRole("button", { name: "Банк питань" }).waitFor();

  await click("Вийти");
  await click("Забули пароль?");
  await fill("Пошта", email);
  await fill("Фраза відновлення", phrase.toLowerCase());
  await fill("Новий пароль, щонайменше 10 знаків", "новий пароль 456");
  await click("Відновити");
  await page.getByRole("button", { name: "Банк питань" }).waitFor();
  await click("Налаштування");
  await page.getByText(email).waitFor();

  await click("Вийти");
  await fill("Ключ учителя", invite);
  await click("Увійти ключем");
  await page.getByText("Вхід ключем вимкнено").waitFor();
  assert.deepEqual(errors, []);
});
