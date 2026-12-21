// «Тести»: my tests, past runs, the editor and the launch screen.
let runsCache = null;
async function loadRuns() {
  const list = await api("runs");
  const out = [];
  for (const r of list) {
    try {
      out.push({ ...r, own: await openTeacherRun(keys, r) });
    } catch {}
  }
  runsCache = out;
  return out;
}
function runEnd(r) {
  return r.started ? r.started + r.minutes * 60000 + r.extra : null;
}
function runLive(r, now = Date.now()) {
  return r.started && !r.closed && now < runEnd(r) + 30 * 60000;
}
function testRuns(testId) {
  return (runsCache ?? []).filter((r) => r.own.test.id === testId);
}
function dayName(t) {
  const d = new Date(t),
    today = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const long = d.toLocaleDateString("uk", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  if (same(d, today)) return "сьогодні · " + long;
  if (same(d, yesterday)) return "вчора · " + long;
  return long;
}

routes.tests = async (ticket) => {
  await loadRuns();
  if (ticket !== generation) return;
  const tests = [...store.tests.values()].sort((a, b) => b.updated - a.updated);
  const list = h("ul", { class: "list" });
  for (const t of tests) {
    const runs = testRuns(t.id);
    const classes = [...new Set(runs.map((r) => r.own.className))].join(", ");
    const last = runs[0];
    const meta = [
      countText(t.value.questions.length, "питання", "питання", "питань"),
      classes,
      last
        ? "востаннє " + dayName(last.created).split(" · ")[0]
        : "ще не проводили",
    ].filter(Boolean);
    list.append(
      h(
        "li",
        { class: "row", style: "justify-content: space-between" },
        el(
          "div",
          h(
            "a",
            {
              href: "#/edit/" + t.id,
              style: "font-weight: 700; font-size: 1.1rem",
            },
            t.value.name,
          ),
          muted(meta.join(" · ")),
        ),
        row(
          last
            ? h("a", { class: "b", href: "#/results/" + last.id }, "Результати")
            : null,
          h("a", { class: "b", href: "#/launch/" + t.id }, "Запустити"),
        ),
      ),
    );
  }
  if (!tests.length)
    list.append(h("li", null, muted("Тестів ще немає. Створіть перший.")));
  const side = [];
  for (const r of runsCache
    .filter((r) => runLive(r) || (!r.started && !r.closed))
    .slice(0, 2))
    side.push(
      win(
        r.started ? "іде зараз" : "вхід відкрито",
        2,
        h(
          "p",
          { style: "font-size: 1.15rem; font-weight: 700" },
          r.own.test.name + " · " + r.own.className,
        ),
        r.started
          ? el(
              "p",
              "Минуло ",
              h("b", null, clock(Date.now() - r.started)),
              " з " + r.minutes + ":00",
            )
          : null,
        el("p", "Здали ", h("b", null, String(r.submitted)), " з " + r.seats),
        h(
          "a",
          { class: "b primary", href: "#/class/" + r.id },
          "Відкрити клас",
        ),
      ),
    );
  side.push(
    win(
      "підказка",
      3,
      el(
        "p",
        "Питання з усіх тестів лежать у вкладці «Питання». Їх можна брати в нові тести.",
      ),
    ),
  );
  show(
    "Тести",
    "",
    subTabs("Мої тести"),
    h(
      "div",
      { class: "cols side-right" },
      win(
        "мої тести",
        1,
        row(
          el("h1", "Мої тести"),
          h("span", { style: "flex: 1" }),
          h("a", { class: "b primary", href: "#/edit/new" }, "+ Новий тест"),
        ),
        list,
      ),
      stack(...side),
    ),
  );
};

routes.runs = async (ticket) => {
  await loadRuns();
  if (ticket !== generation) return;
  const search = h("input", {
    placeholder: "Пошук за назвою тесту",
    "aria-label": "Пошук",
    style: "flex: 1 1 260px; width: auto",
  });
  const classNames = [...new Set(runsCache.map((r) => r.own.className))];
  const cls = select(
    Object.fromEntries([["", "Усі класи"], ...classNames.map((c) => [c, c])]),
  );
  cls.setAttribute("aria-label", "Клас");
  cls.style.width = "auto";
  const body = el("div");
  function tag(r) {
    if (runLive(r)) return h("span", { class: "chip live" }, "● іде зараз");
    if (!r.started && !r.closed)
      return h("span", { class: "chip live" }, "вхід відкрито");
    const written = Object.values(r.own.keys).some((k) => k.type === "written");
    const left = r.submitted - r.reviewed;
    if (written && left > 0)
      return h("span", { class: "chip warn" }, "перевірити " + left);
    return h(
      "span",
      { class: "chip" },
      r.submitted ? "перевірено" : "без робіт",
    );
  }
  function line(r) {
    const info = runLive(r)
      ? "здали " +
        r.submitted +
        " з " +
        r.seats +
        " · минуло " +
        Math.floor((Date.now() - r.started) / 60000) +
        " хв"
      : "здали " + r.submitted + " з " + r.seats;
    return h(
      "a",
      {
        class: "run",
        href:
          runLive(r) || !r.started ? "#/class/" + r.id : "#/results/" + r.id,
      },
      h("span", { class: "when" }, timeOf(r.started ?? r.created)),
      el(
        "span",
        h("b", null, r.own.test.name),
        h("span", { class: "mut" }, " · " + r.own.className),
      ),
      h("span", { class: "mut", style: "font-size: .875rem" }, info),
      tag(r),
    );
  }
  function paint() {
    const q = search.value.trim().toLowerCase();
    const list = runsCache.filter(
      (r) =>
        (!q || r.own.test.name.toLowerCase().includes(q)) &&
        (!cls.value || r.own.className === cls.value),
    );
    body.replaceChildren();
    const startOfWeek = new Date();
    startOfWeek.setHours(0, 0, 0, 0);
    startOfWeek.setDate(
      startOfWeek.getDate() - ((startOfWeek.getDay() + 6) % 7),
    );
    const recent = list.filter((r) => r.created >= +startOfWeek);
    const older = list.filter((r) => r.created < +startOfWeek);
    body.append(el("h2", "Цей тиждень"));
    let day = "";
    for (const r of recent) {
      const d = dayName(r.created).toUpperCase();
      if (d !== day) body.append(h("p", { class: "day" }, (day = d)));
      body.append(line(r));
    }
    if (!recent.length) body.append(muted("Цього тижня тестів не було."));
    const groups = new Map();
    for (const r of older) {
      const d = new Date(r.created);
      const weekAgo = +startOfWeek - 7 * 86400000;
      const name =
        r.created >= weekAgo
          ? "Минулий тиждень"
          : d.toLocaleDateString("uk", { month: "long", year: "numeric" });
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(r);
    }
    for (const [name, runs] of groups) {
      const details = h(
        "details",
        { class: "more" },
        h(
          "summary",
          null,
          h("span", { class: "arr" }, "▸"),
          " " + name + " · " + runs.length + " проведень",
        ),
      );
      for (const r of runs) details.append(line(r));
      body.append(details);
    }
  }
  search.oninput = cls.onchange = paint;
  paint();
  show(
    "Тести",
    "",
    subTabs("Проведені"),
    win("проведені тести", 1, row(search, cls), body),
  );
};

// ---- Editor: the approved editing block in the main column ----
routes.edit = async (ticket, id) => {
  const existing = id === "new" ? undefined : store.tests.get(id);
  const testId = existing ? id : uuid();
  const draft = {
    name: existing?.value.name ?? "",
    items: (existing?.value.questions ?? [])
      .filter((q) => store.questions.has(q))
      .map((q) => ({
        id: q,
        value: JSON.parse(JSON.stringify(store.questions.get(q).value)),
      })),
  };
  let active = draft.items.length ? -1 : 0,
    note = null;
  if (!draft.items.length)
    draft.items.push({
      id: uuid(),
      value: {
        type: "single",
        prompt: "",
        options: [],
        correct: [],
        weight: 1,
      },
    });
  const name = h("input", {
    class: "edit",
    style: "font-size: 1.25rem; font-weight: 700",
    value: draft.name,
    "aria-label": "Назва тесту",
    placeholder: "Назва тесту",
  });
  name.oninput = () => (draft.name = name.value);
  const list = h("ol", { class: "list" });
  const message = el("div");
  function paint() {
    list.replaceChildren();
    draft.items.forEach((item, i) => {
      if (i === active)
        list.append(
          questionEditor(i + 1, item.value, {
            remove: () => {
              draft.items.splice(i, 1);
              active = -1;
              paint();
            },
          }),
        );
      else
        list.append(
          foldedRow(i + 1, item.value, () => {
            active = i;
            paint();
            list.children[i].scrollIntoView({ block: "nearest" });
          }),
        );
    });
    const ghost = h("input", {
      class: "edit mut prompt",
      placeholder: "+ нове питання",
      "aria-label": "Нове питання",
    });
    ghost.oninput = () => {
      draft.items.push({
        id: uuid(),
        value: {
          type: "single",
          prompt: ghost.value,
          options: [],
          correct: [],
          weight: 1,
        },
      });
      active = draft.items.length - 1;
      paint();
      const p = list.children[active].querySelector(".prompt");
      p.focus();
      p.setSelectionRange(p.value.length, p.value.length);
    };
    list.append(
      h(
        "li",
        { class: "qrow" },
        h("span", { class: "num" }, String(draft.items.length + 1)),
        ghost,
      ),
    );
  }
  function addParsed(text) {
    const { added, problems } = questionsFromText(text);
    for (const v of added) draft.items.push({ id: uuid(), value: v });
    if (!draft.name && added.length) draft.name = name.value = "Новий тест";
    active = -1;
    paint();
    const flagged = added.filter((q) => questionProblem(q)).length;
    message.replaceChildren(
      win(
        "після вставки",
        4,
        el("p", "Додано " + added.length + " питань."),
        flagged
          ? el(
              "p",
              flagged === 1
                ? "В одному немає правильної відповіді, воно позначене жовтим."
                : flagged + " питання треба виправити, вони позначені жовтим.",
            )
          : null,
        problems.length && !added.length
          ? muted(problems.slice(0, 3).join("; "))
          : null,
      ),
    );
  }
  async function save() {
    const testName = draft.name.trim();
    if (!testName) throw Error("Назвіть тест.");
    const items = draft.items.filter(
      (x) => x.value.prompt?.trim() || x.value.options?.length || x.value.image,
    );
    if (!items.length) throw Error("Додайте хоча б одне питання.");
    const changes = items.map((x) => ({
      kind: "questions",
      id: x.id,
      value: {
        ...x.value,
        topic: x.value.topic ?? testName,
        created: x.value.created ?? Date.now(),
      },
    }));
    changes.push({
      kind: "tests",
      id: testId,
      value: { name: testName, questions: items.map((x) => x.id) },
    });
    await saveDocs(changes);
    return items;
  }
  const paste = button(
    "Вставити з буфера",
    async () => {
      let text = "";
      try {
        text = await navigator.clipboard.readText();
      } catch {}
      if (!text.trim()) {
        const box = field("", "textarea");
        box.rows = 10;
        box.setAttribute("aria-label", "Текст питань");
        message.replaceChildren(
          win(
            "вставте текст",
            4,
            muted(
              "Браузер не дав прочитати буфер. Вставте текст сюди (Ctrl+V).",
            ),
            box,
            button("Додати", () => addParsed(box.value), true),
          ),
        );
        box.focus();
        return;
      }
      addParsed(text);
    },
    true,
  );
  const hint = button("Підказка для ШІ", async () => {
    await navigator.clipboard.writeText(instructions.join("\n"));
    say(
      "Підказку скопійовано. Дайте її будь-якому ШІ, а його відповідь вставте кнопкою «Вставити з буфера».",
    );
  });
  const fromBank = button("Взяти з банку", () => {
    pickFromBank(
      draft.items.map((x) => x.id),
      (ids) => {
        for (const q of ids)
          if (!draft.items.some((x) => x.id === q))
            draft.items.push({
              id: q,
              value: JSON.parse(JSON.stringify(store.questions.get(q).value)),
            });
        active = -1;
        paint();
      },
    );
  });
  paint();
  show(
    "Тести",
    "",
    h(
      "div",
      { class: "cols side-right" },
      win(
        existing ? "тест" : "новий тест",
        1,
        label("Назва тесту", name),
        list,
        h(
          "div",
          {
            class: "row",
            style:
              "justify-content: flex-end; border-top: 1px solid var(--hair); padding-top: .75rem",
          },
          existing
            ? button(
                "Видалити тест",
                async () => {
                  if (
                    !confirm(
                      "Видалити тест? Питання залишаться у вкладці «Питання».",
                    )
                  )
                    return;
                  await saveDocs([
                    { kind: "tests", id: testId, archived: true },
                  ]);
                  go("#/tests");
                },
                false,
                { class: "quiet" },
              )
            : null,
          button("Зберегти без запуску", async () => {
            await save();
            go("#/tests");
          }),
          button(
            "Далі: запуск",
            async () => {
              await save();
              go("#/launch/" + testId);
            },
            true,
          ),
        ),
      ),
      stack(
        win(
          "додати питання",
          3,
          paste,
          fromBank,
          hint,
          muted(
            "«Підказка для ШІ» копіює текст для будь-якого штучного інтелекту. Його відповідь вставляється першою кнопкою.",
          ),
        ),
        message,
      ),
    ),
  );
  if (!existing) name.focus();
};

// ---- Launch ----
routes.launch = async (ticket, id) => {
  const t = store.tests.get(id);
  if (!t) return go("#/tests");
  const s = settings().launch;
  const classes = [...store.classes.values()];
  if (!classes.length) {
    show(
      "Тести",
      "",
      win(
        "запуск: " + t.value.name,
        1,
        el("p", "Спершу створіть клас у вкладці «Класи»."),
        h("a", { class: "b primary", href: "#/classes" }, "До класів"),
      ),
    );
    return;
  }
  const count = t.value.questions.filter((q) => store.questions.has(q)).length;
  const cls = select(
    Object.fromEntries(
      classes.map((c) => [
        c.id,
        c.value.name +
          " · " +
          c.value.students.filter((x) => !x.archived).length +
          " учнів",
      ]),
    ),
    s.classId,
  );
  const minutes = h("input", {
    type: "number",
    min: "1",
    max: "1440",
    value: String(s.minutes),
  });
  const per = h("input", {
    type: "number",
    min: "1",
    max: String(count),
    value: String(s.perStudent && s.perStudent <= count ? s.perStudent : count),
  });
  const check = (text, on, hint) => {
    const input = field(on, "checkbox");
    return {
      input,
      node: h(
        "label",
        null,
        input,
        el(
          "span",
          text,
          hint ? el("br") : null,
          hint
            ? h("span", { class: "mut", style: "font-size: .875rem" }, hint)
            : null,
        ),
      ),
    };
  };
  const shuffle = check("Перемішати питання й варіанти", s.shuffle);
  const back = check("Можна повертатися до попередніх питань", s.back);
  const summary = check(
    "Після здачі показати учню, скільки правильних",
    s.summary,
    "Самі правильні відповіді учень не побачить",
  );
  const join = h("input", {
    type: "number",
    min: "1",
    max: "1440",
    value: String(s.joinMinutes),
    style: "width: 6rem",
  });
  const limit = h("input", {
    type: "number",
    min: "1",
    max: "10",
    value: String(s.limit),
    style: "width: 6rem",
  });
  const record = check(
    "Записувати, як учень писав відповіді",
    s.record,
    "Без цього не буде кнопки «Відтворити роботу»",
  );
  const observe = check(
    "Позначати, якщо з одного браузера заходили під різними іменами",
    s.observe,
    "Стандартне значення береться з налаштувань",
  );
  const mask = check(
    "Маскувати текст питань від ШІ",
    s.mask,
    "Додатковий захист від ШІ. Вмикайте, лише коли в класі немає незрячих учнів.",
  );
  const more = h(
    "details",
    { class: "box" },
    h("summary", null, "Додатково"),
    h("label", { class: "inline" }, "Вхід для учнів відкритий, хвилин ", join),
    h(
      "label",
      { class: "inline" },
      "Скільки разів учень може пройти тест ",
      limit,
    ),
    record.node,
    observe.node,
    mask.node,
  );
  async function launch() {
    const options = {
      minutes: +minutes.value,
      perStudent: Math.max(1, Math.min(count, +per.value || count)),
      shuffle: shuffle.input.checked,
      back: back.input.checked,
      edit: true,
      summary: summary.input.checked,
      joinMinutes: Math.max(1, +join.value || 10),
      limit: Math.max(1, Math.min(10, +limit.value || 1)),
      record: record.input.checked,
      observe: observe.input.checked,
      mask: mask.input.checked,
    };
    if (!(options.minutes >= 1 && options.minutes <= 1440))
      throw Error("Укажіть від 1 до 1440 хвилин.");
    const c = store.classes.get(cls.value);
    const questions = Object.fromEntries(
      t.value.questions
        .filter((q) => store.questions.has(q))
        .map((q) => [q, store.questions.get(q).value]),
    );
    for (const [qid, q] of Object.entries(questions))
      if (questionProblem(q))
        throw Error(
          "Виправте питання «" +
            (q.prompt || qid).slice(0, 60) +
            "»: " +
            questionProblem(q) +
            ".",
        );
    // Before a class starts, everything goes into the teacher's file once,
    // so the class results surely end up there (docs/local-first.md).
    const facts = [
      [
        "Клас",
        c.value.name +
          ", " +
          countText(c.value.students?.length ?? 0, "учень", "учні", "учнів"),
      ],
      ["Питань", String(options.perStudent)],
      ["Час", options.minutes + " хв"],
    ];
    if (!(await limitCheck(c.value.students?.length || 30))) return;
    if (!(await saveBeforeStart("Запуск: " + t.value.name, facts))) return;
    const runId = uuid();
    say("Готуємо зашифровані варіанти…");
    const { request } = await prepareRun({
      runId,
      test: { id, ...t.value },
      questions,
      cls: { id: c.id, ...c.value },
      options,
      vault: keys,
    });
    await api("runs", "POST", request);
    const cur = settings();
    await saveDocs([
      {
        kind: "settings",
        id: "main",
        value: { ...cur, launch: { ...cur.launch, ...options, classId: c.id } },
      },
    ]).catch(() => {});
    say("");
    go("#/class/" + runId);
  }
  show(
    "Тести",
    "",
    h(
      "div",
      { class: "cols side-right" },
      win(
        "запуск: " + t.value.name,
        1,
        muted(count + " питань у тесті · налаштування як минулого разу"),
        h(
          "div",
          { class: "grid3" },
          label("Клас", cls),
          label("Час на тест, хвилин", minutes),
          label("Питань кожному учню", per),
        ),
        shuffle.node,
        back.node,
        summary.node,
        more,
        h(
          "div",
          { class: "row", style: "justify-content: flex-end" },
          button("Відкрити вхід для учнів", launch, true),
        ),
      ),
      win(
        "як це працює",
        3,
        el("p", "Учні заходять за QR-кодом або посиланням, без реєстрації."),
        el("p", "Тест почнеться, коли ви натиснете «Почати для всіх»."),
        muted("Наступного разу ці налаштування будуть такими самими."),
      ),
    ),
  );
};
