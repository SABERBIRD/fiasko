import { mediaChecks } from "./media-check.js";
import { classroomChecks } from "./classroom-check.js";
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { chromium } from "playwright-core";
import { start } from "./dev.js";

test("Foundation", async (t) => {
  const password = randomBytes(32).toString("hex");
  const mf = await start(password);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const db = await mf.getD1Database("DB");
  const call = (path, method = "GET", body, cookie = "", source = origin) =>
    fetch(origin + "/api/teacher/" + path, {
      method,
      headers: { origin: source, cookie },
      body: JSON.stringify(body),
    });
  const login = await call("session", "POST", {
    proof: createHash("sha256").update(password).digest("hex"),
  });
  assert.equal(login.status, 200);
  const header = login.headers.get("set-cookie");
  assert.match(header, /Secure; HttpOnly; SameSite=Strict/);
  const cookie = header.split(";")[0];
  const teacher = (path, method, body) => call(path, method, body, cookie);
  const q = {
    type: "single",
    prompt: "<script>Тест</script>",
    options: [
      { id: "a", text: "А" },
      { id: "b", text: "Б" },
    ],
    correct: ["a"],
    tags: ["Тема"],
    folder: ["Історія", "Козацтво"],
  };
  await t.test("authorization and origin", async () => {
    for (const path of [
      "classes",
      "questions",
      "questions/weights",
      "session",
    ]) {
      for (const token of ["", "student=abc", "__Host-teacher=unknown"]) {
        const res = await call(path, "GET", undefined, token);
        assert.equal(res.status, 401);
        assert.equal(res.headers.get("cache-control"), "no-store");
      }
    }
    assert.equal(
      (await call("questions", "POST", q, cookie, "https://foreign.example"))
        .status,
      403,
    );
    assert.equal(
      (await call("session", "POST", { proof: "0".repeat(64) })).status,
      401,
    );
  });
  await t.test(
    "owner isolation, validation, revisions and atomic bulk weights",
    async () => {
      const other = "__Host-teacher=other";
      await db.prepare("INSERT INTO owners VALUES ('second')").run();
      await db
        .prepare("INSERT INTO sessions VALUES (?,'second',?)")
        .bind(
          createHash("sha256").update("other").digest("hex"),
          Date.now() + 60000,
        )
        .run();
      for (const kind of ["classes", "questions"]) {
        const data = kind === "classes" ? { name: "9-А", students: [] } : q;
        const { id } = await (
          await call(kind, "POST", { ...data, owner: "pilot" }, other)
        ).json();
        assert.ok(id);
        assert.deepEqual(await (await teacher(kind)).json(), []);
        for (const method of ["GET", "PUT", "DELETE"])
          assert.equal(
            (
              await teacher(
                kind + "/" + id,
                method,
                method === "GET" ? undefined : { ...data, revision: 1 },
              )
            ).status,
            404,
          );
        if (kind === "classes") continue;
        for (const patch of [
          { correct: [] },
          { correct: ["c"] },
          { weight: 0 },
          { type: "multiple" },
          { type: "written" },
        ])
          assert.equal(
            (await teacher(kind, "POST", { ...q, ...patch })).status,
            400,
          );
        const ids = [];
        for (let i = 0; i < 3; i++)
          ids.push((await (await teacher(kind, "POST", q)).json()).id);
        const update = (ids) =>
          teacher("questions/weights", "PATCH", { ids, weight: 2.5 });
        assert.equal((await update([ids[0], id])).status, 409);
        assert.equal(
          (await (await teacher(kind + "/" + ids[0])).json()).weight,
          1,
        );
        assert.equal((await update(ids.slice(0, 2))).status, 200);
        const all = await (await teacher(kind)).json();
        assert.deepEqual(all.map((x) => x.weight).sort(), [1, 2.5, 2.5]);
        assert.equal(
          (await teacher(kind + "/" + ids[0], "PUT", { ...q, revision: 1 }))
            .status,
          409,
        );
        assert.equal(
          (await teacher(kind + "/" + ids[0], "DELETE", { revision: 2 }))
            .status,
          200,
        );
        assert.equal((await teacher(kind + "/" + ids[0])).status, 404);
      }
    },
  );
  await t.test("Chromium teacher and guest", async () => {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
      });
      page.setDefaultTimeout(3500);
      page.on("pageerror", (e) => console.error(e.message));
      const click = (name) =>
        page.getByRole("button", { name, exact: true }).click();
      const fill = (name, value) => page.getByLabel(name).fill(value);
      await page.goto(origin + "/teacher");
      await fill("Ключ учителя", password);
      await click("Увійти");
      await click("Класи");
      await click("Створити клас");
      await fill("Назва класу", "9-Б");
      await fill("Вставте", "Оля\tТестова\nОля\tТестова");
      await click("Додати до перегляду");
      await click("Зберегти клас");
      await page.getByText("9-Б").waitFor();
      const [c] = await (await teacher("classes")).json();
      assert.deepEqual(
        c.students.map((s) => s.label),
        ["Оля Т.", "Оля Т. 2"],
      );
      assert.notEqual(c.students[0].id, c.students[1].id);
      await click("Редагувати");
      await page.getByLabel("Ім’я").first().fill("Ольга Тестова");
      await click("Зберегти клас");
      await page.getByText("9-Б").waitFor();
      const saved = await (await teacher("classes/" + c.id)).json();
      assert.equal(saved.students[0].id, c.students[0].id);
      assert.equal(saved.students[0].name, "Ольга Тестова");
      await click("Банк питань");
      await click("Створити питання");
      await fill("Текст питання", "Опишіть подію");
      await fill("Папка / підпапка", "Історія / Козацтво");
      await page.getByLabel("Тип").selectOption("written");
      await click("Зберегти питання");
      await page.getByText("Опишіть подію").waitFor();
      for (const colorScheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme });
        await page.locator("html[data-theme=" + colorScheme + "]").waitFor();
      }
      await page.getByLabel("Тема").selectOption("dark");
      await page.getByLabel("Пошук").fill("Опишіть");
      await click("Вибрати всі знайдені");
      await fill("Нова вага", "3");
      page.once("dialog", (dialog) => dialog.accept());
      await click("Змінити вагу");
      await page.getByText(/Козацтво.*Вага 3/).waitFor();
      await page.reload();
      // Keys live only in memory: a reload asks for the teacher key again.
      await fill("Ключ учителя", password);
      await click("Увійти");
      await page.getByText("Опишіть подію").waitFor();
      assert.equal(
        await page.locator("html").getAttribute("data-theme"),
        "dark",
      );
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      await click("Імпорт");
      await fill(
        "Вставте текст",
        "? Столиця України?\n+ Київ\n- Львів\n\n? Опишіть Київ\n~",
      );
      await click("Переглянути");
      await click("Імпортувати вибрані");
      await page.getByText("Столиця України?").waitFor();
      await click("Вибрати всі знайдені");
      await click("Створити тест із вибраних");
      await fill("Назва тесту", "Географія");
      await click("Зберегти тест");
      await click("Підготувати 30 варіантів");
      await page.getByText("Географія · 30 варіантів").waitFor();
      await page.getByLabel("Варіант").selectOption("29");
      await page.getByText("Правильно · Київ").waitFor();
      await click("Банк питань");
      await fill("Пошук", "Київ");
      await click("Вибрати всі знайдені");
      await fill("Нова вага", "4");
      page.once("dialog", (d) => d.accept());
      await click("Змінити вагу");
      await page
        .getByText(/Вага 4$/)
        .first()
        .waitFor();
      await fill("Пошук", "Київ");
      await click("Вибрати всі знайдені");
      await click("Експорт");
      const pending = page.waitForEvent("download");
      await click("JSON з ключами");
      const path = await (await pending).path();
      const payload = JSON.parse(readFileSync(path, "utf8"));
      const textFields = ({
        prompt,
        folder,
        tags,
        options,
        type,
        weight,
        correct,
      }) => ({
        prompt,
        folder,
        tags,
        options: options.map(({ id, text }) => ({ id, text })),
        type,
        weight,
        correct,
      });
      const roundTrip = await (
        await teacher("questions/preview", "POST", {
          source: JSON.stringify(payload),
        })
      ).json();
      assert.deepEqual(payload, {
        version: 1,
        questions: roundTrip.map((row) => textFields(row.question)),
      });
      assert.equal(roundTrip.length, 2);
      assert.deepEqual(
        payload.questions.map((q) => q.weight),
        [4, 4],
      );
      await click("Скасувати");
      await click("Імпорт");
      await page.getByLabel("Файл TXT або JSON").setInputFiles(path);
      await page.waitForFunction(() =>
        document
          .querySelector("section > label textarea")
          .value.includes("Київ"),
      );
      await click("Переглянути");
      await page
        .getByText(/Можливий дублікат/)
        .first()
        .waitFor();
      const checks = page.locator("article input");
      assert.equal(await checks.count(), 2);
      assert.equal(await checks.first().isChecked(), false);
      await checks.first().check();
      await click("Імпортувати вибрані");
      await page.getByText("Додано питань: 1").waitFor();
      const [imported] = await (await teacher("questions")).json();
      assert.deepEqual(textFields(imported), payload.questions[0]);
      const guest = await browser.newPage();
      assert.equal(
        (await guest.goto(origin + "/api/teacher/classes")).status(),
        401,
      );
      await click("Вийти");
      await page.getByLabel("Ключ учителя").waitFor();
    } finally {
      await browser.close();
    }
  });
  await t.test(
    "A03 and A05: import, immutable owner snapshots, dynamic pool",
    async () => {
      const example = readFileSync("docs/exchange.md", "utf8")
        .split("```text")[1]
        .split("```")[0];
      const preview = (source) =>
        teacher("questions/preview", "POST", { source }).then((r) => r.json());
      const rows = await preview(example);
      assert.deepEqual(
        rows.map((r) => r.question.type),
        ["single", "multiple", "written"],
      );
      assert.deepEqual(
        rows.map((r) => r.question.weight),
        [1, 1, 3],
      );
      assert.equal((await preview("? X\n- A\n- B"))[0].line, 1);
      const questions = rows.map((r) => r.question);
      const roundtrip = await preview(
        JSON.stringify({ version: 1, questions }),
      );
      assert.deepEqual(
        roundtrip.map((r) => r.question),
        questions,
      );
      const commit = (questions) =>
        teacher("questions/import", "POST", { version: 1, questions });
      assert.equal((await commit([...questions, {}])).status, 400);
      assert.equal((await commit(questions)).status, 201);
      const pool = {
        name: "Пул",
        dynamic: true,
        type: "",
        folder: questions[0].folder,
        tags: ["9 клас"],
        include: [],
        exclude: [],
        required: [],
        draw: 3,
        weight: 2,
        random: true,
        mixQuestions: true,
        mixOptions: true,
      };
      const { id: testId } = await (
        await teacher("tests", "POST", { name: "Історія", pools: [pool] })
      ).json();
      assert.ok(testId);
      const prepare = () =>
        teacher("snapshots", "POST", { testId, revision: 1 }).then((r) =>
          r.json(),
        );
      const { id } = await prepare();
      const read = (id) => teacher("snapshots/" + id).then((r) => r.json());
      const first = await read(id);
      assert.equal(first.variants.length, 30);
      assert.ok(first.totals.every((n) => n === 6));
      assert.equal(first.questions.length, 3);
      assert.equal(
        (await teacher("snapshots/" + id, "DELETE", { revision: 1 })).status,
        405,
      );
      for (const path of ["tests/" + testId, "snapshots/" + id]) {
        assert.equal((await call(path)).status, 401);
        assert.equal(
          (await call(path, "GET", undefined, "__Host-teacher=other")).status,
          404,
        );
      }
      const old = first.questions[0];
      assert.equal(
        (
          await teacher("questions/" + old.id, "PUT", {
            ...old,
            prompt: "Змінено",
            weight: 10,
          })
        ).status,
        200,
      );
      await commit([questions[1]]);
      const next = await read((await prepare()).id);
      assert.equal(next.questions.length, 4);
      assert.ok(next.questions.some((q) => q.prompt === "Змінено"));
      assert.deepEqual(await read(id), first);
    },
  );
  await classroomChecks(t, { teacher, call, origin, db, password, mf });
  await mediaChecks(t, { origin, teacher, password, call });
  await t.test("revocation, expiry and throttling", async () => {
    assert.equal((await teacher("session", "DELETE")).status, 200);
    assert.equal((await teacher("classes")).status, 401);
    await db.prepare("UPDATE sessions SET expires=0").run();
    assert.equal(
      (await call("classes", "GET", undefined, "__Host-teacher=other")).status,
      401,
    );
    let res;
    for (let i = 0; i < 11; i++)
      res = await call("session", "POST", { proof: "bad" });
    assert.equal(res.status, 429);
  });
});
