import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { score, phase, replacement } from "./attempt.js";
export async function classroomChecks(
  t,
  { teacher, call, origin, db, password, mf },
) {
  const write = async (path, b, method = "POST") => {
    const res = await teacher(path, method, b);
    const data = await res.json();
    assert.ok(res.ok, path + " " + data.error);
    return data;
  };
  const post = (route, b) =>
    fetch(origin + "/api/" + route, {
      method: "POST",
      headers: { origin },
      body: JSON.stringify(b),
    });
  const read = async (route, b) => {
    const res = await post(route, b);
    const data = await res.json();
    assert.ok(res.ok, route + " " + data.error);
    return data;
  };
  const attempt = (token, b = {}) => read("attempt", { token, ...b });
  const question = {
    type: "written",
    prompt: "Поясніть вибір",
    folder: ["Навчання"],
    tags: [],
    weight: 3,
    options: [],
    correct: [],
  };
  const { id: q } = await write("questions", question);
  const { id: testId } = await write("tests", {
    name: "Вправа",
    pools: [
      {
        name: "Текст",
        type: "written",
        include: [q],
        exclude: [],
        required: [],
        draw: 1,
        folder: [],
        tags: [],
      },
    ],
  });
  const students = ["Анна", "Данило"].map((name) => ({
    name: name + " Приклад",
    label: name + " П.",
  }));
  const { id: classId } = await write("classes", { name: "8-А", students });
  const { id: second } = await write("classes", { name: "8-Б", students });
  const { id, link } = await write("runs", {
    classId,
    testId,
    minutes: 10,
    limit: 2,
  });
  const path = "runs/" + id;
  const patch = (action, more = {}) =>
    write(path, { action, ...more }, "PATCH");
  const state = () => teacher(path).then((r) => r.json());
  await t.test("server clock, exact sets, UTF-16 edits", () => {
    const r = { started: 100, data: { minutes: 1 }, extra: 500 };
    assert.equal(phase(r, { extra: 100 }, 60699), "active");
    assert.equal(phase(r, { extra: 100 }, 60700), "expired");
    const questions = [
      { id: "a", type: "multiple", weight: 2, correct: ["x", "y"] },
      { ...question, id: "b" },
    ];
    assert.equal(score(questions, { a: ["y", "x"], b: " " }).earned, 2);
    assert.equal(score(questions, { a: ["x"], b: "x" }).counts.pending, 1);
    assert.equal(
      score(questions, { a: ["x"], b: "x" }, { b: 1.5 }).earned,
      1.5,
    );
    assert.deepEqual(replacement("а🙂б", "аЇб"), {
      at: 1,
      remove: 2,
      insert: "Ї",
    });
  });
  await t.test(
    "claims, transfer, isolation, deadline, review, retry and close",
    async () => {
      assert.equal((await call(path)).status, 401);
      assert.equal(
        (await call(path, "GET", undefined, "__Host-teacher=other")).status,
        404,
      );
      const { roster } = await read("join", { link });
      assert.deepEqual(Object.keys(roster[0]).sort(), ["label", "seat"]);
      const seat = roster[0].seat;
      const claims = await Promise.all([
        read("join", { link, seat }),
        read("join", { link, seat }),
      ]);
      const states = await Promise.all(claims.map((c) => attempt(c.token)));
      assert.deepEqual(states.map((s) => s.state).sort(), [
        "pending",
        "waiting",
      ]);
      const first =
        claims[states.findIndex((s) => s.state === "waiting")].token;
      const other = claims.find((c) => c.token !== first).token;
      assert.equal((await state()).attempts.length, 1);
      assert.ok(!states.some((s) => s.items));
      await patch("start");
      const a = await attempt(first);
      assert.equal(a.state, "active");
      assert.deepEqual(Object.keys(a.items[0]).sort(), [
        "id",
        "options",
        "prompt",
        "type",
      ]);
      const send = {
        revision: a.revision,
        generation: a.generation,
        draft: { [q]: "Так" },
        position: 0,
        events: [{ kind: "edit", seq: 1 }],
        batch: "one",
        segment: "start",
      };
      const saved = await attempt(first, send);
      assert.equal(saved.revision, 1);
      assert.deepEqual((await attempt(first, send)).ack, saved.ack);
      assert.equal(
        (await post("attempt", { token: first, ...send, draft: {} })).status,
        409,
      );
      assert.equal(
        (await post("attempt", { token: first, ...send, batch: "older" }))
          .status,
        409,
      );
      await patch("approve", { attempt: a.id });
      const restored = await attempt(other);
      assert.deepEqual(restored.draft, send.draft);
      assert.deepEqual(restored.items, a.items);
      assert.equal(restored.generation, 2);
      assert.equal(
        (await post("attempt", { token: first, ...send })).status,
        403,
      );
      assert.equal((await state()).conflicts.length, 1);
      await patch("extend", { attempt: a.id, minutes: 2 });
      assert.equal((await attempt(other)).deadline, a.deadline + 120000);
      const late = await read("join", { link, seat: roster[1].seat });
      assert.equal((await attempt(late.token)).deadline, a.deadline);
      const done = await attempt(other, {
        ...send,
        generation: 2,
        revision: restored.revision,
        submit: true,
        events: [null],
      });
      assert.ok(done.receipt && done.gap);
      assert.equal(done.counts.pending, 1);
      assert.equal((await attempt(other)).receipt, done.receipt);
      assert.ok(!done.items && !done.draft && !done.marks);
      await patch("review", { attempt: a.id, marks: { [q]: 2 } });
      assert.equal(
        (await state()).attempts.find((x) => x.id === a.id).score.earned,
        2,
      );
      await patch("reopen", { attempt: a.id, minutes: 2 });
      assert.equal((await attempt(other)).state, "active");
      await patch("retry", { attempt: a.id });
      const retry = await read("join", { link, seat });
      assert.notEqual((await attempt(retry.token)).id, a.id);
      const rotated = await patch("rotate");
      assert.equal((await post("join", { link })).status, 404);
      await patch("lock");
      assert.equal((await post("join", { link: rotated.link })).status, 404);
      await db.prepare("UPDATE runs SET started=1 WHERE id=?").bind(id).run();
      assert.equal((await attempt(late.token)).state, "done");
      await patch("close");
      assert.equal((await attempt(retry.token)).state, "done");
      assert.ok(
        (
          await db
            .prepare("SELECT count(*) AS n FROM journal WHERE attempt=?")
            .bind(a.id)
            .first()
        ).n,
      );
    },
  );
  await t.test(
    "seat correction, frozen choice keys, no-edit and private receipts",
    async () => {
      const { id: choice } = await write("questions", {
        ...question,
        prompt: "Оберіть число",
        type: "single",
        options: [
          { id: "answer", text: "1" },
          { id: "other", text: "2" },
        ],
        correct: ["answer"],
      });
      const { id: test } = await write("tests", {
        name: "Вибір",
        pools: [
          {
            name: "Пул",
            type: "",
            include: [choice, q],
            exclude: [],
            required: [],
            draw: 2,
            folder: [],
            tags: [],
          },
        ],
      });
      const r = await write("runs", {
        classId,
        testId: test,
        minutes: 5,
        edit: false,
        summary: false,
      });
      const path = "runs/" + r.id;
      const { roster } = await read("join", { link: r.link });
      const claim = (i) => read("join", { link: r.link, seat: roster[i].seat });
      const change = (action, attempt, seat) =>
        write(path, { action, attempt, seat, reason: "Тест" }, "PATCH");
      const one = await claim(0);
      const a = await attempt(one.token);
      await change("reassign", a.id, roster[1].seat);
      assert.equal((await post("attempt", { token: one.token })).status, 403);
      const two = await claim(0);
      const second = await attempt(two.token);
      assert.equal(
        (
          await teacher(path, "PATCH", {
            action: "reassign",
            attempt: second.id,
            seat: roster[1].seat,
            reason: "Тест",
          })
        ).status,
        409,
      );
      await change("release", second.id);
      const third = await claim(0);
      await change("start");
      await write("questions/" + choice, { revision: 1 }, "DELETE");
      const v = await attempt(third.token);
      const item = v.items.find((x) => x.id === choice);
      assert.ok(item);
      assert.ok(!JSON.stringify(item).includes("answer"));
      const draft = {
        [v.items[0].id]: v.items[0].type === "written" ? "Текст" : ["0"],
      };
      const payload = {
        token: third.token,
        draft,
        position: 1,
        revision: 0,
        generation: 1,
      };
      await attempt(third.token, payload);
      assert.equal(
        (await post("attempt", { ...payload, revision: 1, draft: {} })).status,
        400,
      );
      const final = await attempt(third.token, {
        ...payload,
        revision: 1,
        submit: true,
      });
      assert.ok(final.receipt && !final.counts);
      await change("invalidate", v.id);
      assert.equal((await post("attempt", { token: third.token })).status, 403);
    },
  );
  await t.test(
    "A09/A10: stable receipts, malformed diagnostics, stale and late drafts",
    async () => {
      const r = await write("runs", { classId, testId, minutes: 45 });
      const path = "runs/" + r.id;
      const { roster } = await read("join", { link: r.link });
      const { token } = await read("join", {
        link: r.link,
        seat: roster[0].seat,
      });
      await write(path, { action: "start" }, "PATCH");
      const a = await attempt(token);
      const base = {
        generation: 1,
        revision: 0,
        draft: { [q]: "До завершення" },
        position: 0,
        batch: "draft",
      };
      const results = await Promise.all([
        attempt(token, base),
        attempt(token, base),
      ]);
      assert.deepEqual(results[0].ack, results[1].ack);
      const history = await attempt(token, {
        generation: 1,
        history: true,
        batch: "bad",
        events: [null, { seq: 5, kind: "open", secret: "sensitive" }],
      });
      assert.ok(history.gap);
      const entry = await db
        .prepare("SELECT data FROM journal WHERE attempt=?")
        .bind(a.id)
        .first();
      assert.ok(!entry.data.includes("sensitive"));
      const bad = await post("attempt", {
        ...base,
        revision: 1,
        batch: "invalid",
        token,
        draft: { other: "x" },
      });
      assert.equal(bad.status, 400);
      assert.equal((await attempt(token)).revision, 1);
      await db.prepare("UPDATE runs SET started=1 WHERE id=?").bind(r.id).run();
      const final = {
        ...base,
        batch: "final",
        submit: true,
        revision: 1,
        draft: { [q]: "Після завершення" },
      };
      const done = await attempt(token, final);
      assert.ok(done.late);
      for (let i = 0; i < 2; i++)
        assert.equal((await attempt(token, final)).receipt, done.receipt);
      const run = await (await teacher(path)).json();
      assert.equal(run.conflicts.length, 1);
      assert.equal(run.attempts[0].draft[q], base.draft[q]);
      await write(
        path,
        {
          action: "resolve",
          attempt: a.id,
          conflict: run.conflicts[0].id,
          revision: run.attempts[0].revision,
          accept: true,
        },
        "PATCH",
      );
      assert.equal(
        (await (await teacher(path)).json()).attempts[0].draft[q],
        final.draft[q],
      );
      await write(path, { action: "close" }, "PATCH");
    },
  );
  await t.test(
    "A15: purge history, preserve results, erase a learner and secondary links",
    async () => {
      const { id: school } = await write("classes", {
        name: "Архів",
        students,
      });
      const r = await write("runs", { classId: school, testId, minutes: 45 });
      const path = "runs/" + r.id;
      const { roster } = await read("join", { link: r.link });
      const { token } = await read("join", {
        link: r.link,
        seat: roster[0].seat,
      });
      await write(path, { action: "start" }, "PATCH");
      const a = await attempt(token);
      const learner = (await (await teacher("privacy")).json()).students.find(
        (s) => s.classId === school,
      );
      assert.equal((await teacher("privacy", "DELETE", learner)).status, 409);
      await attempt(token, {
        generation: 1,
        revision: 0,
        position: 0,
        draft: { [q]: "Чернетка" },
        events: [{ seq: 1, kind: "open" }],
        batch: "example",
        submit: true,
      });
      await write(path, { action: "close" }, "PATCH");
      await db
        .prepare("UPDATE journal SET arrival=1 WHERE attempt=?")
        .bind(a.id)
        .run();
      await (await mf.getWorker()).scheduled({ scheduledTime: Date.now() });
      assert.equal(
        await db
          .prepare("SELECT attempt FROM journal WHERE attempt=?")
          .bind(a.id)
          .first(),
        null,
      );
      await write("privacy", { days: 1 }, "PUT");
      const count = async (table) =>
        (
          await db
            .prepare("SELECT count(*) AS n FROM " + table + " WHERE attempt=?")
            .bind(a.id)
            .first()
        ).n;
      assert.equal(await count("journal"), 0);
      const expired = await (
        await teacher(path + "/replay?attempt=" + a.id)
      ).json();
      assert.deepEqual(expired.events, []);
      assert.ok(!JSON.stringify(expired).includes("Чернетка"));
      assert.equal(await count("deliveries"), 1);
      assert.equal((await (await teacher(path)).json()).attempts.length, 1);
      assert.equal(
        (await call("privacy", "DELETE", learner, "__Host-teacher=other"))
          .status,
        404,
      );
      await write("privacy", learner, "DELETE");
      for (const table of [
        "deliveries",
        "activity",
        "observations",
        "former_writers",
        "conflicts",
        "journal",
      ])
        assert.equal(await count(table), 0);
      const run = await (await teacher(path)).json();
      assert.equal(run.attempts.length, 0);
      assert.equal(run.roster.length, 1);
      assert.equal(
        (await (await teacher("classes/" + school)).json()).students.length,
        1,
      );
      assert.equal((await post("attempt", { token })).status, 403);
    },
  );
  await t.test(
    "A07/A13/A14: scoped observations, monotonic changes, receipt identity and human grades",
    async () => {
      const profile = crypto.randomUUID();
      const r = await write("runs", { classId, testId, minutes: 40 });
      const path = "runs/" + r.id;
      const delta = async (after = 0) =>
        (await teacher(path + "/changes?after=" + after)).json();
      assert.equal((await call(path + "/changes")).status, 401);
      assert.equal(
        (
          await call(
            path + "/changes",
            "GET",
            undefined,
            "__Host-teacher=other",
          )
        ).status,
        404,
      );
      const { roster, policy } = await read("join", { link: r.link });
      assert.equal(policy.history, false);
      const tokens = [];
      for (const { seat } of roster) {
        const { token } = await read("join", { link: r.link, seat });
        tokens.push(token);
        await attempt(token, { scope: policy.scope, profile });
      }
      const initial = await delta();
      assert.equal(initial.attempts.length, 2);
      assert.equal(initial.attempts[0].suggestion, null);
      assert.equal(
        initial.attempts[0].observations[0].alias,
        initial.attempts[1].observations[0].alias,
      );
      assert.ok(!JSON.stringify(initial).includes(profile));
      assert.equal((await delta(initial.cursor)).attempts.length, 0);
      await write(path, { action: "start" }, "PATCH");
      const a = await attempt(tokens[0]);
      await db
        .prepare("UPDATE attempts SET received=1 WHERE id=?")
        .bind(a.id)
        .run();
      const before = await delta();
      await attempt(tokens[0], { heartbeat: true });
      const next = await delta(before.cursor);
      assert.ok(next.cursor > before.cursor);
      assert.equal(next.attempts.length, 1);
      assert.equal(
        next.attempts[0].receiptId,
        before.attempts.find((x) => x.id === a.id).receiptId + 1,
      );
      assert.deepEqual((await delta(next.cursor)).attempts, []);
      await attempt(tokens[0], {
        batch: "diag",
        generation: 1,
        history: true,
        events: [
          {
            kind: "visibility",
            state: "hidden",
            seq: 1,
            segment: "test",
            ms: 200,
          },
          { kind: "edit", source: "paste", seq: 2 },
          {
            kind: "visibility",
            state: "visible",
            seq: 3,
            segment: "test",
            ms: 3400,
          },
        ],
      });
      const logged = await delta(next.cursor);
      assert.equal(logged.attempts[0].pastes, 1);
      assert.equal(logged.attempts[0].hidden, 1);
      assert.equal(logged.attempts[0].visibility, "visible");
      assert.deepEqual(logged.attempts[0].intervals, [3200]);
      assert.equal(logged.attempts[0].receiptId, next.attempts[0].receiptId);
      const answer = {
        generation: 1,
        batch: "grade",
        revision: 0,
        draft: { [q]: "Відповідь" },
        submit: true,
        position: 0,
      };
      await attempt(tokens[0], answer);
      const done = await delta(logged.cursor);
      assert.equal(done.attempts[0].suggestion, null);
      assert.equal(done.attempts[0].percent, null);
      assert.ok(!JSON.stringify(done).includes("Відповідь"));
      const review = { action: "review", attempt: a.id, marks: {}, grade: 9 };
      assert.equal((await teacher(path, "PATCH", review)).status, 400);
      await write(path, { ...review, marks: { [q]: 2 } }, "PATCH");
      const scored = (await delta(done.cursor)).attempts[0];
      assert.equal(scored.suggestion, 8);
      assert.equal(scored.grade, 9);
      assert.equal(scored.receiptId, done.attempts[0].receiptId);
      assert.ok(!("grade" in (await attempt(tokens[0]))));
      await write("profiles", { enabled: true }, "PUT");
      const profiles = async () => (await teacher("profiles")).json();
      assert.deepEqual((await profiles()).rows, []);
      for (let i = 0; i < 2; i++) {
        const { link } = await write("runs", { classId, testId, minutes: 40 });
        const { roster, policy } = await read("join", { link });
        const { token } = await read("join", { link, seat: roster[i].seat });
        assert.ok(policy.history);
        await attempt(token, { profile, scope: policy.scope });
        await attempt(token, { profile, scope: policy.scope });
      }
      const rows = (await profiles()).rows;
      assert.equal(rows.length, 2);
      assert.equal(rows[0].alias, rows[1].alias);
      await write("profiles", { ...rows[0], shared: true }, "PATCH");
      assert.ok((await profiles()).rows.every((x) => x.shared));
      await db
        .prepare("UPDATE observations SET admitted=1 WHERE history IS NOT NULL")
        .run();
      await (await mf.getWorker()).scheduled({ scheduledTime: Date.now() });
      assert.deepEqual((await profiles()).rows, []);
      await write("profiles", { enabled: false }, "PUT");
    },
  );
  await t.test(
    "Chromium two learners, teacher lobby, reusable template and manual review",
    async () => {
      const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
      });
      try {
        const teacherPage = await browser.newPage();
        const click = (page, name) =>
          page
            .getByRole("button", { name, exact: true })
            .first()
            .click({ timeout: 5000 });
        await teacherPage.addInitScript(() => {
          const timer = window.setTimeout;
          window.setTimeout = (callback, delay, ...args) => {
            if (delay === 10000 && callback.name === "refresh") {
              window.replayRefresh = callback;
              return 0;
            }
            if (delay === 10000 && callback.name === "poll") {
              window.nextPoll = callback;
              return 0;
            }
            return timer(callback, delay, ...args);
          };
          window.pulses = 0;
          const original = Element.prototype.animate;
          Element.prototype.animate = function (...args) {
            if (this.classList.contains("sync-dot")) window.pulses++;
            return original.apply(this, args);
          };
        });
        await teacherPage.goto(origin + "/teacher");
        await teacherPage.getByLabel("Ключ учителя").fill(password);
        await click(teacherPage, "Увійти");
        await click(teacherPage, "Проведення");
        await teacherPage
          .getByRole("combobox", { name: "Клас", exact: true })
          .selectOption(second, { timeout: 4000 });
        await teacherPage
          .getByRole("combobox", { name: "Тест", exact: true })
          .selectOption(testId);
        await click(teacherPage, "Відкрити лобі");
        const url = await teacherPage
          .getByLabel("Посилання для класу")
          .inputValue({ timeout: 4000 });
        const pages = await Promise.all(
          students.map(async (s, i) => {
            const page = await (await browser.newContext()).newPage();
            page.on("dialog", (dialog) => dialog.accept());
            page.on("pageerror", (err) => console.error(err.message));
            page.setDefaultTimeout(9000);
            await page.goto(url);
            await click(page, "Перейти до списку");
            await page.locator("section select").selectOption({ index: i + 1 });
            await click(page, "Підтвердити ім’я");
            await page.getByText("Очікуємо початку").waitFor();
            return page;
          }),
        );
        const poll = () => teacherPage.evaluate(() => window.nextPoll());
        await poll();
        assert.equal(await teacherPage.evaluate(() => window.pulses), 2);
        await poll();
        assert.equal(await teacherPage.evaluate(() => window.pulses), 2);
        const received = async () =>
          db
            .prepare(
              "UPDATE attempts SET received=received+1 WHERE id=(SELECT id FROM attempts WHERE run=(SELECT id FROM runs ORDER BY created DESC LIMIT 1) LIMIT 1)",
            )
            .run();
        await teacherPage.getByText("Виправити вибір імені").first().click();
        const reason = teacherPage.getByLabel("Причина").first();
        await reason.fill("Перевірка");
        await received();
        await poll();
        assert.equal(await reason.inputValue(), "Перевірка");
        assert.ok(
          await reason.evaluate((input) => document.activeElement === input),
        );
        assert.equal(await teacherPage.evaluate(() => window.pulses), 3);
        await teacherPage.emulateMedia({ reducedMotion: "reduce" });
        await received();
        await poll();
        assert.equal(await teacherPage.evaluate(() => window.pulses), 3);
        await teacherPage.context().setOffline(true);
        await poll();
        assert.equal(await teacherPage.locator(".stale").count(), 1);
        await teacherPage.context().setOffline(false);
        await poll();
        assert.equal(await teacherPage.locator(".stale").count(), 0);
        await click(teacherPage, "Розпочати для всіх");
        await Promise.all(
          pages.map(async (page, i) => {
            await page.getByLabel("Ваша відповідь").fill("Текст " + i);
            if (!i) {
              await page.reload();
              await click(page, "Повернутися до роботи");
              assert.equal(
                await page.getByLabel("Ваша відповідь").inputValue(),
                "Текст 0",
              );
              await page.evaluate(() => {
                IDBObjectStore.prototype.put = () => {
                  throw new DOMException("Quota", "QuotaExceededError");
                };
              });
              await page
                .getByLabel("Ваша відповідь")
                .fill("Текст без локального сховища");
              await page.getByText(/Локальне збереження недоступне/).waitFor();
              const input = page.getByLabel("Ваша відповідь");
              await input.evaluate((node) => {
                function change(value, inputType) {
                  node.value = value;
                  node.dispatchEvent(
                    new InputEvent("input", { inputType, bubbles: true }),
                  );
                }
                change("Українська мовва", "insertText");
                change("Українська мова", "insertReplacementText");
                change("Українська мова 🙂", "insertFromPaste");
                change("Українська мова", "historyUndo");
                change("Українська мова 🙂", "historyRedo");
                change("Українська мова 🙂!", "");
              });
            }
            if (i) {
              // Selection is recorded against the question text, not the screen.
              await page.evaluate(() => {
                const h = document.querySelector("[data-part=prompt]");
                const r = document.createRange();
                r.setStart(h.firstChild, 1);
                r.setEnd(h.firstChild, 4);
                getSelection().removeAllRanges();
                getSelection().addRange(r);
              });
              await page.waitForTimeout(700);
              let recorded = false;
              for (let n = 0; n < 30 && !recorded; n++) {
                await page.evaluate(() => dispatchEvent(new Event("focus")));
                const rows = (
                  await db.prepare("SELECT data FROM journal").all()
                ).results;
                recorded = rows.some((r) =>
                  r.data.includes('"parts":"prompt:1-4"'),
                );
                if (!recorded) await page.waitForTimeout(500);
              }
              assert.ok(recorded, "selection mapped to the question text");
              await page.evaluate(() => getSelection().removeAllRanges());
              await page.evaluate(async () =>
                navigator.serviceWorker.ready.then(() => true),
              );
              const cached = await page.evaluate(async () => {
                const cache = await caches.open((await caches.keys())[0]);
                return (await cache.keys())
                  .map((r) => new URL(r.url).pathname)
                  .sort();
              });
              assert.deepEqual(cached, ["/join", "/student.js", "/style.css"]);
              const duplicate = await page.context().newPage();
              await duplicate.goto(url);
              await click(duplicate, "Повернутися до роботи");
              await duplicate
                .getByText("Роботу відкрито в іншій вкладці.")
                .waitFor({ timeout: 4000 });
              await duplicate.close();
              await page.context().setOffline(true);
              await page.addInitScript(() => {
                const base = Date.now;
                Date.now = () => base() + 27 * 60000;
              });
              await page.reload();
              await click(page, "Повернутися до роботи");
              assert.equal(
                await page.getByLabel("Ваша відповідь").inputValue(),
                "Текст 1",
              );
              await page.getByText(/Залишилося 1[78]:/).waitFor();
              await page.getByLabel("Ваша відповідь").fill("Офлайн 1");
            }
            await click(page, "Здати роботу");
            if (i) {
              await page.getByText(/Надсилання не підтверджено/).waitFor();
              await page.reload();
              await click(page, "Повернутися до роботи");
              await page.getByText(/Надсилання не підтверджено/).waitFor();
              assert.equal(
                await page.getByLabel("Ваша відповідь").inputValue(),
                "Офлайн 1",
              );
              assert.ok(await page.getByLabel("Ваша відповідь").isDisabled());
              const receipts = [];
              await page.route("**/api/attempt", async (route) => {
                if (!route.request().postDataJSON().submit)
                  return route.continue();
                const response = await route.fetch();
                receipts.push((await response.json()).receipt);
                if (receipts.length <= 2) return route.abort();
                await route.fulfill({ response });
              });
              await page.context().setOffline(false);
              await page
                .getByText("Роботу прийнято")
                .waitFor({ timeout: 14000 });
              // Two lost replies over HTTP; the third try may go over HTTP
              // or the class WebSocket. Every try gets the same receipt.
              assert.ok(receipts.length >= 2);
              assert.ok(receipts[0] && new Set(receipts).size === 1);
              await page.getByText("Квитанція " + receipts[0]).waitFor();
            }
            await page.getByText("Роботу прийнято").waitFor();
          }),
        );
        await click(teacherPage, "Оновити");
        await click(teacherPage, "Відтворити роботу");
        assert.equal(
          await teacherPage
            .locator(".replay-text")
            .textContent({ timeout: 4500 }),
          "Українська мова 🙂!",
        );
        await teacherPage.getByLabel("Час відтворення").fill("0");
        await click(teacherPage, "Наступна вставка");
        assert.equal(
          await teacherPage.locator(".replay-text").textContent(),
          "Українська мова 🙂",
        );
        await click(teacherPage, "Наступна подія");
        assert.equal(
          await teacherPage.locator(".replay-text").textContent(),
          "Українська мова",
        );
        await click(teacherPage, "До класу");
        await click(teacherPage, "Переглянути роботу");
        await teacherPage
          .getByLabel("Бали", { exact: true })
          .fill("2", { timeout: 4000 });
        await click(teacherPage, "Використати рекомендацію");
        const grade = teacherPage.getByLabel("Оцінка (необов’язково)");
        assert.equal(await grade.inputValue(), "8");
        await grade.fill("9");
        await click(teacherPage, "Зберегти бали");
        await teacherPage
          .getByRole("button", { name: "Оновити" })
          .waitFor({ timeout: 4000 });
        await click(teacherPage, "Результати");
        const download = teacherPage.waitForEvent("download", {
          timeout: 5000,
        });
        await click(teacherPage, "Завантажити CSV");
        const file = readFileSync(await (await download).path(), "utf8");
        assert.ok(file.includes('"12","8","9"'));
        assert.ok(!file.includes("Чернетка"));
        await write("profiles", { enabled: true }, "PUT");
        const shared = await browser.newPage();
        shared.setDefaultTimeout(5000);
        shared.on("dialog", (d) => d.accept());
        const sharedRun = await write("runs", { classId, testId, minutes: 30 });
        async function enter(link, index) {
          await shared.goto(origin + "/join#" + link);
          await click(shared, "Перейти до списку");
          await shared.locator("section select").selectOption({ index });
          await click(shared, "Підтвердити ім’я");
          await shared.getByText("Очікуємо початку").waitFor();
        }
        await enter(sharedRun.link, 1);
        await click(shared, "Передати пристрій");
        await shared.getByText("Перейти до списку").waitFor();
        await enter(sharedRun.link, 2);
        const history = async () =>
          (await (await teacher("profiles")).json()).rows;
        const entries = await history();
        assert.equal(entries.length, 2);
        assert.equal(entries[0].alias, entries[1].alias);
        await shared.evaluate(() => localStorage.clear());
        const fresh = await write("runs", { classId, testId, minutes: 30 });
        await shared.goto("about:blank");
        await enter(fresh.link, 1);
        assert.notEqual((await history())[2].alias, entries[0].alias);
        await write("profiles", { enabled: false }, "PUT");
        // A synthetic active attempt advances while the teacher is reviewing earlier edits.
        const live = await write("runs", { classId, testId, minutes: 40 });
        const { roster: seats } = await read("join", { link: live.link });
        const { token: writer } = await read("join", {
          link: live.link,
          seat: seats[0].seat,
        });
        const route = "runs/" + live.id;
        await write(route, { action: "start" }, "PATCH");
        await db
          .prepare("UPDATE runs SET started=started-10000 WHERE id=?")
          .bind(live.id)
          .run();
        const current = await attempt(writer);
        const send = (batch, revision, text, events) =>
          attempt(writer, {
            generation: 1,
            position: 0,
            batch,
            revision,
            draft: { [q]: text },
            events: events.map((e) => ({ ...e, q, segment: "active" })),
          });
        await send("start", 0, "Так", [
          { kind: "open", seq: 1, elapsed: 1000 },
          {
            kind: "edit",
            seq: 2,
            elapsed: 2000,
            at: 0,
            remove: 0,
            insert: "Так",
            source: "paste",
          },
        ]);
        const endpoint = route + "/replay?attempt=" + current.id;
        assert.equal((await call(endpoint)).status, 401);
        assert.equal(
          (await call(endpoint, "GET", undefined, "__Host-teacher=other"))
            .status,
          404,
        );
        const response = await teacher(endpoint);
        assert.equal(response.headers.get("cache-control"), "no-store");
        const timeline = await response.json();
        assert.ok(!JSON.stringify(timeline).includes("correct"));
        assert.ok(
          (
            await (
              await teacher(endpoint + "&cursor=" + timeline.cursor)
            ).json()
          ).unchanged,
        );
        assert.ok(
          !JSON.stringify(
            await (await teacher(route + "/replay?compare=1")).json(),
          ).includes("Так"),
        );
        await click(teacherPage, "Проведення");
        await click(teacherPage, "Відкрити");
        await click(teacherPage, "Відтворити роботу");
        const text = teacherPage.locator(".replay-text");
        assert.equal(await text.textContent({ timeout: 4000 }), "Так");
        assert.equal(await teacherPage.locator(".replay-lane").count(), 7);
        const slider = teacherPage.getByLabel("Час відтворення");
        await slider.fill("1000");
        await click(teacherPage, "Наступна вставка");
        assert.equal(await text.textContent(), "Так");
        await send("update", 1, "Так🙂", [
          { kind: "visibility", state: "hidden", seq: 3, elapsed: 3000 },
          { kind: "visibility", state: "visible", seq: 4, elapsed: 4000 },
          {
            kind: "edit",
            source: "unknown",
            seq: 5,
            at: 3,
            insert: "🙂",
            remove: 0,
            elapsed: 5000,
          },
        ]);
        await teacherPage.evaluate(() => window.replayRefresh());
        assert.equal(await text.textContent(), "Так");
        await click(teacherPage, "Наступне приховування");
        assert.equal(await slider.inputValue(), "3000");
        await click(teacherPage, "НАЖИВО");
        assert.equal(await text.textContent(), "Так🙂");
        await slider.fill("0");
        await teacherPage
          .getByRole("combobox", { name: "Швидкість" })
          .selectOption("16");
        await click(teacherPage, "Відтворити");
        await teacherPage
          .getByText("Так🙂", { exact: true })
          .waitFor({ timeout: 3000 });
      } finally {
        await browser.close();
      }
    },
  );
}
