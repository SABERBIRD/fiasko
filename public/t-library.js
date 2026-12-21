// «Класи», «Питання» and «Налаштування».
routes.classes = async (ticket, current) => {
  const classes = [...store.classes.values()].sort((a, b) =>
    a.value.name.localeCompare(b.value.name, "uk"),
  );
  const chosen = store.classes.get(current) ?? classes[0];
  const side = win(
    "мої класи",
    1,
    ...classes.map((c) =>
      h(
        "a",
        {
          class: "b" + (c === chosen ? " primary" : ""),
          href: "#/classes/" + c.id,
          style: "justify-content: space-between",
        },
        c.value.name,
        h(
          "span",
          { style: "font-weight: 400" },
          c.value.students.filter((s) => !s.archived).length + " учн.",
        ),
      ),
    ),
    button(
      "+ Створити клас",
      async () => {
        const name = prompt("Назва класу", "");
        if (!name?.trim()) return;
        const id = uuid();
        await saveDocs([
          { kind: "classes", id, value: { name: name.trim(), students: [] } },
        ]);
        go("#/classes/" + id);
      },
      true,
    ),
  );
  if (!chosen) {
    show(
      "Класи",
      "",
      h(
        "div",
        { class: "cols side-left" },
        side,
        win("клас", 2, el("p", "Створіть перший клас і вставте список учнів.")),
      ),
    );
    return;
  }
  const c = chosen.value;
  const name = h("input", {
    value: c.name,
    style: "width: 10rem",
    "aria-label": "Назва класу",
  });
  name.onchange = action(async () => {
    if (!name.value.trim()) throw Error("Назвіть клас.");
    await saveDocs([
      {
        kind: "classes",
        id: chosen.id,
        value: { ...c, name: name.value.trim() },
      },
    ]);
    route();
  });
  const students = c.students.filter((s) => !s.archived);
  const tbody = h("tbody");
  students.forEach((s, i) => {
    const remove = h(
      "a",
      { href: "#", "aria-label": "Прибрати " + s.name + " з класу" },
      "прибрати",
    );
    remove.onclick = action(async (e) => {
      e.preventDefault();
      if (
        !confirm(
          "Прибрати " + s.name + " з класу? Старі результати залишаться.",
        )
      )
        return;
      await saveDocs([
        {
          kind: "classes",
          id: chosen.id,
          value: { ...c, students: c.students.filter((x) => x.id !== s.id) },
        },
      ]);
      route();
    });
    tbody.append(
      h(
        "tr",
        null,
        h("td", { class: "dim" }, String(i + 1)),
        h("th", { scope: "row", style: "font-weight: 400" }, s.name),
        h("td", null, remove),
      ),
    );
  });
  const paste = h("textarea", {
    rows: "6",
    "aria-label": "Учні, по імені в рядку",
  });
  const add = button(
    "Додати в клас",
    async () => {
      const names = paste.value
        .split(/\r?\n/)
        .map((x) => x.replace(/\t/g, " ").trim().replace(/\s+/g, " "))
        .filter(Boolean);
      if (!names.length) throw Error("Вставте імена, по одному в рядку.");
      if (students.length + names.length > 500)
        throw Error("До 500 учнів у класі.");
      await saveDocs([
        {
          kind: "classes",
          id: chosen.id,
          value: {
            ...c,
            students: [
              ...c.students,
              ...names.map((n) => ({ id: uuid(), name: n })),
            ],
          },
        },
      ]);
      route();
    },
    true,
  );
  show(
    "Класи",
    "",
    h(
      "div",
      { class: "cols side-left" },
      side,
      win(
        "клас " + c.name,
        2,
        h(
          "div",
          { class: "row" },
          h("label", { class: "inline" }, "Назва ", name),
          h("span", { style: "flex: 1" }),
          button("Видалити клас", async () => {
            if (
              !confirm(
                "Видалити клас " + c.name + "? Старі результати залишаться.",
              )
            )
              return;
            await saveDocs([
              { kind: "classes", id: chosen.id, archived: true },
            ]);
            go("#/classes");
          }),
        ),
        h(
          "div",
          { class: "cols side-right" },
          h(
            "div",
            { class: "crt" },
            h(
              "p",
              { style: "margin-bottom: 8px" },
              "фіаско › класи › ",
              h("span", { class: "hi" }, c.name),
              " · " + students.length + " учнів",
            ),
            h(
              "div",
              {
                style: "max-height: 360px; overflow: auto",
                tabindex: "0",
                "aria-label": "Учні класу",
              },
              h(
                "table",
                null,
                h(
                  "thead",
                  null,
                  h(
                    "tr",
                    null,
                    h("th", { scope: "col", style: "width: 10%" }, "№"),
                    h("th", { scope: "col" }, "ІМ’Я"),
                    h(
                      "th",
                      { scope: "col", style: "width: 25%" },
                      h("span", { class: "sr" }, "Дія"),
                    ),
                  ),
                ),
                tbody,
              ),
            ),
          ),
          stack(
            label("Додати учнів: вставте список, по імені в рядку", paste),
            add,
            muted(
              "Видалення не чіпає старі результати: там ім’я лишається таким, як було в день тесту.",
            ),
          ),
        ),
      ),
    ),
  );
};

// ---- Bank: browse, pick, move, delete ----
function bankBlock({ ids = null, picked = new Set(), onchange } = {}) {
  const search = h("input", {
    placeholder: "Пошук у питаннях",
    "aria-label": "Пошук",
  });
  const list = h("ol", { class: "list" });
  const all = () =>
    [...store.questions.values()]
      .filter((q) => !ids || ids.includes(q.id))
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  function paint() {
    const text = search.value.trim().toLowerCase();
    list.replaceChildren();
    for (const q of all().filter(
      (x) =>
        !text ||
        x.value.prompt.toLowerCase().includes(text) ||
        (x.value.topic ?? "").toLowerCase().includes(text),
    )) {
      const v = q.value;
      const box = h("input", {
        type: "checkbox",
        "aria-label": "Вибрати питання",
        checked: picked.has(q.id),
      });
      box.onchange = () => {
        if (box.checked) picked.add(q.id);
        else picked.delete(q.id);
        onchange?.();
      };
      const body = h(
        "div",
        { class: "body", style: "grid-column: 2 / 3" },
        h("span", { class: "prompt" }, v.prompt || "без тексту"),
      );
      if (v.image)
        body.append(
          h(
            "div",
            { style: "width: 140px" },
            pictureFrame(v.image, teacherBytes),
          ),
        );
      const pics = (v.options ?? []).map((o) => o.image).filter(Boolean);
      if (pics.length)
        body.append(
          h(
            "div",
            { class: "thumbs" },
            ...pics.map((p) => pictureFrame(p, teacherBytes)),
          ),
        );
      if (v.options?.length) {
        const more = h(
          "details",
          { class: "more" },
          h("summary", null, h("span", { class: "arr" }, "▸"), " варіанти"),
        );
        for (const o of v.options) {
          const right = v.correct?.includes(o.id);
          more.append(
            h(
              "div",
              { class: "opt" + (right ? " right" : "") },
              h(
                "span",
                {
                  class:
                    "mark" +
                    (v.type === "single" ? " round" : "") +
                    (right ? " on" : ""),
                },
                right ? "✓" : "",
              ),
              o.text,
            ),
          );
        }
        body.append(more);
      }
      list.append(
        h(
          "li",
          { class: "qrow" },
          h("label", { style: "padding-top: 2px; flex: none" }, box),
          body,
          h("span", { class: "meta" }, typeNames[v.type]?.split(" ")[0] ?? ""),
        ),
      );
    }
    if (!list.children.length)
      list.append(h("li", null, muted("Нічого не знайдено.")));
  }
  search.oninput = paint;
  paint();
  return { node: el("div", search, list), paint };
}
function pickFromBank(already, done) {
  const picked = new Set();
  const count = el("b", "Вибрано 0");
  const block = bankBlock({
    picked,
    onchange: () => (count.textContent = "Вибрано " + picked.size),
  });
  const dialog = h("dialog", {
    class: "w",
    style: "max-width: 52rem; width: 95vw; padding: 0",
  });
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.append(
    win(
      "питання · вибір",
      3,
      block.node,
      h(
        "div",
        {
          class: "row",
          style: "border-top: 1px solid var(--hair); padding-top: .75rem",
        },
        count,
        h("span", { style: "flex: 1" }),
        button("Скасувати", close),
        button(
          "Додати в тест",
          () => {
            done([...picked].filter((id) => !already.includes(id)));
            close();
          },
          true,
        ),
      ),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
}
routes.bank = async (ticket, topic = "") => {
  const questions = [...store.questions.values()];
  const topics = new Map();
  for (const q of questions)
    topics.set(
      q.value.topic || "Без теми",
      (topics.get(q.value.topic || "Без теми") ?? 0) + 1,
    );
  const chosen = topic || [...topics.keys()][0] || "";
  const ids = questions
    .filter((q) => (q.value.topic || "Без теми") === chosen)
    .map((q) => q.id);
  const picked = new Set();
  const count = el("b", "Вибрано 0");
  const block = bankBlock({
    ids,
    picked,
    onchange: () => (count.textContent = "Вибрано " + picked.size),
  });
  const fileInput = h("input", {
    type: "file",
    accept: ".txt,.json,text/plain,application/json",
    hidden: true,
  });
  fileInput.onchange = action(async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    const { added, problems } = questionsFromText(await file.text());
    if (!added.length) throw Error(problems[0] ?? "У файлі немає питань.");
    const name = chosen || file.name.replace(/\.\w+$/, "");
    await saveDocs(
      added.map((v) => ({
        kind: "questions",
        id: uuid(),
        value: { ...v, topic: name, created: Date.now() },
      })),
    );
    say("Додано " + added.length + " питань.");
    route();
  });
  show(
    "Питання",
    "",
    h(
      "div",
      { class: "cols side-left" },
      stack(
        win(
          "теми",
          3,
          ...[...topics].map(([name, n]) =>
            h(
              "a",
              {
                class: "b" + (name === chosen ? " primary" : ""),
                href: "#/bank/" + encodeURIComponent(name),
                style: "justify-content: space-between",
              },
              name,
              h("span", { style: "font-weight: 400" }, String(n)),
            ),
          ),
          topics.size
            ? null
            : muted(
                "Питань ще немає. Вони з’являються тут самі, коли ви створюєте тест.",
              ),
        ),
        win(
          "файл",
          4,
          button("Завантажити з файлу", () => fileInput.click()),
          fileInput,
          button("Зберегти всі у файл", () => {
            const data = {
              version: 1,
              questions: questions.map(({ value: v }) => ({
                type: v.type === "point" ? "written" : v.type,
                prompt: v.prompt,
                options:
                  v.options?.map((o) => ({ id: o.id, text: o.text })) ?? [],
                correct: v.correct ?? [],
                weight: v.weight ?? 1,
                folder: [v.topic || "Без теми"],
                tags: [],
              })),
            };
            h("a", {
              href: URL.createObjectURL(
                new Blob([JSON.stringify(data, null, 2)], {
                  type: "application/json",
                }),
              ),
              download: "питання.json",
            }).click();
          }),
          muted("Картинки у файл не потрапляють."),
        ),
      ),
      win(
        (chosen || "питання") +
          " · " +
          countText(ids.length, "питання", "питання", "питань"),
        1,
        block.node,
        h(
          "div",
          {
            class: "row",
            style: "border-top: 1px solid var(--hair); padding-top: .75rem",
          },
          count,
          h("span", { style: "flex: 1" }),
          button("Перенести в тему", async () => {
            if (!picked.size) throw Error("Виберіть питання.");
            const name = prompt("Назва теми", chosen);
            if (!name?.trim()) return;
            await saveDocs(
              [...picked].map((id) => ({
                kind: "questions",
                id,
                value: { ...store.questions.get(id).value, topic: name.trim() },
              })),
            );
            go("#/bank/" + encodeURIComponent(name.trim()));
          }),
          button("Видалити", async () => {
            if (!picked.size) throw Error("Виберіть питання.");
            if (
              !confirm(
                "Видалити " +
                  picked.size +
                  " питань? Старі результати не зміняться.",
              )
            )
              return;
            await saveDocs(
              [...picked].map((id) => ({
                kind: "questions",
                id,
                archived: true,
              })),
            );
            const changed = [...store.tests.values()].filter((t) =>
              t.value.questions.some((q) => picked.has(q)),
            );
            if (changed.length)
              await saveDocs(
                changed.map((t) => ({
                  kind: "tests",
                  id: t.id,
                  value: {
                    ...t.value,
                    questions: t.value.questions.filter((q) => !picked.has(q)),
                  },
                })),
              );
            route();
          }),
          button(
            "Створити тест",
            async () => {
              if (!picked.size) throw Error("Виберіть питання.");
              const id = uuid();
              await saveDocs([
                {
                  kind: "tests",
                  id,
                  value: {
                    name: chosen || "Новий тест",
                    questions: [...picked],
                  },
                },
              ]);
              go("#/edit/" + id);
            },
            true,
          ),
        ),
      ),
    ),
  );
};

// ---- Settings ----
routes.settings = async (ticket) => {
  const s = settings();
  let days = s.retention;
  try {
    days = (await api("privacy")).days;
  } catch {}
  // Opens are counted by the site for everyone, levels by this device for
  // the teacher's own learners.
  const mine = await api("trap").catch(() => []);
  const site = await fetch("/api/trap", { credentials: "omit" })
    .then((r) => r.json())
    .catch(() => []);
  const trap = [...new Set([...site, ...mine].map((r) => r.layer))].map(
    (layer) => ({
      layer,
      opens: site.find((r) => r.layer === layer)?.opens ?? 0,
      passed: mine.find((r) => r.layer === layer)?.passed ?? 0,
    }),
  );
  if (ticket !== generation) return;
  const theme = savedTheme();
  const radios = Object.entries({
    auto: "Як на пристрої",
    light: "Світла",
    dark: "Темна",
  }).map(([value, text]) => {
    const input = h("input", {
      type: "radio",
      name: "theme",
      value,
      checked: theme === value,
    });
    input.onchange = () => {
      try {
        localStorage.theme = value;
      } catch {}
      paint(value);
    };
    return h("label", null, input, text);
  });
  const observe = field(s.launch.observe, "checkbox");
  const mask = field(s.launch.mask, "checkbox");
  const keep = h("input", {
    type: "number",
    min: "1",
    max: "30",
    value: String(days),
    style: "width: 6rem",
  });
  const saveDefaults = action(async () => {
    const cur = settings();
    await saveDocs([
      {
        kind: "settings",
        id: "main",
        value: {
          ...cur,
          launch: {
            ...cur.launch,
            observe: observe.checked,
            mask: mask.checked,
          },
        },
      },
    ]);
    say("Збережено.");
  });
  observe.onchange = mask.onchange = saveDefaults;
  keep.onchange = action(async () => {
    await api("privacy", "PUT", {
      days: Math.max(1, Math.min(30, Math.round(+keep.value) || 30)),
    });
    say("Збережено.");
  });
  show(
    "Налаштування",
    "",
    h(
      "div",
      {
        class: "cols",
        style: "grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr))",
      },
      stack(
        win(
          "вигляд",
          1,
          h("p", { style: "font-weight: 700" }, "Тема"),
          ...radios,
        ),
        win(
          "для нових запусків",
          3,
          muted(
            "Це початкові значення. Для одного тесту їх можна змінити на екрані запуску, у розділі «Додатково».",
          ),
          h(
            "label",
            null,
            observe,
            el(
              "span",
              "Позначати, якщо з одного браузера заходили під різними іменами",
              el("br"),
              h(
                "span",
                { class: "mut", style: "font-size: .875rem" },
                "Наприклад, учень увійшов за себе, а потім за друга. Учні бачать попередження про це перед стартом. Перед увімкненням погодьте зі школою.",
              ),
            ),
          ),
          h(
            "label",
            null,
            mask,
            el(
              "span",
              "Маскувати текст питань від ШІ",
              el("br"),
              h(
                "span",
                { class: "mut", style: "font-size: .875rem" },
                "Додатковий захист від ШІ. Вмикайте, лише коли в класі немає незрячих учнів.",
              ),
            ),
          ),
          label("Скільки днів зберігати записи відтворення", keep),
        ),
      ),
      stack(
        win(
          "ваш файл",
          1,
          el(
            "p",
            "Тести, класи й результати лежать у цьому браузері та у вашому файлі. Щоб працювати на іншому пристрої, відкрийте там свій файл.",
          ),
          row(
            button(
              "Зберегти у файл",
              async () => {
                if (await saveToFile()) say("Збережено у файл.");
              },
              true,
            ),
            button("Відкрити інший файл", async () => {
              const picked = await pickFile();
              if (picked) await openPicked(picked);
            }),
          ),
        ),
        win(
          "безпека",
          2,
          el("p", "Дані зашифровані вашим паролем."),
          muted(
            "Сайт не бачить ні питань, ні відповідей: учні з’єднуються з вашим пристроєм напряму. Якщо пароль забути, дані не повернути.",
          ),
        ),
        trapWindow(trap),
        win(
          "вихід",
          4,
          button("Вийти", async () => {
            await persistNow();
            await forgetKeys();
            local?.stop();
            local = null;
            keys = null;
            login();
          }),
        ),
      ),
    ),
  );
};

// Site-wide counters of the agent trap (docs/agents.md, measure 6).
const trapNames = {
  comment: "прихований коментар у сторінці",
  hidden: "прихований текст",
  llms: "файл для ШІ",
  button: "кнопка «Для програм-помічників»",
  mask: "текст під маскуванням",
  other: "інше",
};
function trapWindow(rows) {
  const total = rows.reduce((n, r) => n + r.opens + r.passed, 0);
  return win(
    "пастка для ШІ · 30 днів",
    3,
    total
      ? h(
          "table",
          null,
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", { scope: "col" }, "Звідки"),
              h("th", { scope: "col" }, "Відкрили гру на сайті"),
              h("th", { scope: "col" }, "Рівнів пройшли ваші учні"),
            ),
          ),
          h(
            "tbody",
            null,
            ...rows.map((r) =>
              h(
                "tr",
                null,
                h("td", null, trapNames[r.layer] ?? r.layer),
                h("td", null, String(r.opens)),
                h("td", null, String(r.passed)),
              ),
            ),
          ),
        )
      : el("p", "Гру ще ніхто не відкривав."),
    muted("Лише числа, без імен і пристроїв."),
  );
}
