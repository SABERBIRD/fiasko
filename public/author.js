import { eligible } from "/selection.js";
function copyBox() {
  const output = field("", "textarea");
  output.readOnly = true;
  output.rows = 6;
  return {
    node: label("Текст для копіювання", output),
    async copy(text) {
      output.value = text;
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = "Скопійовано.";
      } catch {
        output.focus();
        output.select();
        status.textContent = "Скопіюйте виділений текст вручну.";
      }
    },
  };
}
function prompts() {
  const box = copyBox();
  const fields = Object.entries({
    клас: "9 класу",
    тема: "",
    одна: "12",
    кілька: "6",
    письмові: "2",
    категорія: "",
    теги: "",
  }).map(([key, value]) => [key, field(value)]);
  function copy(i) {
    const values = Object.fromEntries(
      fields.map(([k, input]) => [k, input.value]),
    );
    return box.copy(
      instructions[i].replace(/\{([^}]+)\}/g, (_, key) => values[key]) +
        "\n\n" +
        instructions[2],
    );
  }
  return el(
    "details",
    el("summary", "Запити для чату"),
    row(...fields.map(([k, input]) => label(k, input))),
    row(
      button("Створити питання за джерелами", () => copy(0)),
      button("Перетворити готові питання", () => copy(1)),
    ),
    box.node,
  );
}
function fingerprint(q) {
  const norm = (s) => s.normalize().trim().toLowerCase().replace(/\s+/g, " ");
  return JSON.stringify([
    norm(q.prompt),
    q.media,
    q.options.map((o) => [norm(o.text), o.media]).sort(),
  ]);
}
function importView(records) {
  const source = field("", "textarea"),
    file = field("", "file"),
    folder = field(),
    tags = field(),
    weight = number(""),
    results = el("div");
  source.rows = 10;
  file.accept = ".txt,.json";
  let revision = 0;
  function reset() {
    revision++;
    results.replaceChildren();
  }
  for (const input of [source, folder, tags, weight]) input.oninput = reset;
  file.onchange = action(async () => {
    reset();
    if (file.files.length) source.value = await file.files[0].text();
  });
  async function preview() {
    reset();
    const current = revision;
    const result = await api("questions/preview", "POST", {
      source: source.value,
      folder: folder.value ? split(folder.value, "/") : null,
      tags: tags.value ? split(tags.value, ",") : null,
      weight: weight.value ? +weight.value : null,
    });
    if (current !== revision) return;
    const rows = result.rows ?? result,
      assets = result.assets ?? {};
    const known = new Set(records.map(fingerprint)),
      choices = [];
    for (const { line, error, notes, question: q } of rows) {
      const title =
        "Рядок " + line + (notes ? " · Виправлено: " + notes.join(" ") : "");
      if (error) {
        results.append(
          el(
            "article",
            title + " · " + error,
            button("Виправити", () => {
              source.focus();
              const lines = source.value.split("\n");
              const start =
                lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
              source.setSelectionRange(
                start,
                start + (lines[line - 1]?.length || 0),
              );
            }),
          ),
        );
        continue;
      }
      const key = fingerprint(q),
        duplicate = known.has(key),
        check = field(!duplicate, "checkbox");
      known.add(key);
      choices.push({ q, check });
      results.append(
        el(
          "article",
          label(
            title + (duplicate ? " · Можливий дублікат" : "") + " · Додати",
            check,
          ),
          el("h2", q.prompt),
          illustration(q, assets),
          [
            types[q.type],
            "Вага " + q.weight,
            q.folder.join(" → "),
            ...q.tags,
          ].join(" · "),
          ...q.options.map((o) =>
            el(
              "div",
              (q.correct.includes(o.id) ? "Правильно · " : "") + o.text,
              illustration(o, assets),
            ),
          ),
        ),
      );
    }
    if (choices.length)
      results.append(
        form("Імпортувати вибрані", async () => {
          const questions = choices
            .filter((c) => c.check.checked)
            .map((c) => c.q);
          if (!questions.length) throw Error("Виберіть питання.");
          await api("questions/import", "POST", {
            version: result.assets ? 2 : 1,
            questions,
            assets,
          });
          await openPage();
          status.textContent = "Додано питань: " + questions.length;
        }),
      );
  }
  section.replaceChildren(
    el("h1", "Імпорт питань"),
    prompts(),
    label("Файл TXT або JSON", file),
    label("Вставте текст або JSON", source),
    el("p", "Необов’язкова заміна для всіх питань"),
    row(label("Папка", folder), label("Теги", tags), label("Вага", weight)),
    row(button("Переглянути", preview, true), cancel("questions")),
    results,
  );
}
function formatted(q, mode) {
  const keys = mode === "keys";
  return [
    "? " + q.prompt + (q.media ? " [" + q.alt + "]" : ""),
    ...(mode === "prompt"
      ? []
      : q.options.map(
          (o) =>
            (keys && q.correct.includes(o.id) ? "+ " : "- ") +
            o.text +
            (o.media ? " [" + o.alt + "]" : ""),
        )),
  ].join("\n");
}
function exportView(records) {
  const box = copyBox(),
    mode = select({
      prompt: "Лише питання",
      options: "З варіантами",
      keys: "З варіантами та ключами",
    });
  async function download(format) {
    const questions = records.map(
      ({ prompt, folder, tags, options, type, weight, correct, ...rest }) => ({
        ...picture(rest),
        prompt,
        folder,
        tags,
        options: options.map(({ id, text, ...rest }) => ({
          id,
          text,
          ...picture(rest),
        })),
        type,
        weight,
        correct,
      }),
    );
    let text;
    const ids = new Set(
      questions.flatMap((q) =>
        [q, ...q.options].map((x) => x.media).filter(Boolean),
      ),
    );
    if (ids.size) {
      if (format !== "json") throw Error("Для зображень виберіть JSON.");
      if (
        ids.size > 64 ||
        new TextEncoder().encode(JSON.stringify(questions)).length +
          questions.reduce((n, q) => n + 100 + 30 * q.options.length, 0) >
          1800000
      )
        throw Error("Виберіть менше питань для експорту.");
      const assets = {};
      let size = JSON.stringify(questions).length;
      for (const id of ids) {
        const response = await fetch("/api/teacher/media/" + id);
        if (!response.ok) throw Error("Не вдалося отримати зображення.");
        assets[id] = await base64(await response.blob());
        size += assets[id].length;
        if (size > 8000000) throw Error("Виберіть менше питань для експорту.");
      }
      text = JSON.stringify({ version: 2, questions, assets });
      if (JSON.stringify({ source: text }).length > 8388400)
        throw Error("Виберіть менше питань для експорту.");
    } else if (format === "json")
      text = JSON.stringify({ version: 1, questions }, null, 2);
    else
      text = questions
        .map((q) => {
          if (
            /[eE]/.test(String(q.weight)) ||
            [
              q.prompt,
              ...q.folder,
              ...q.tags,
              ...q.options.map((o) => o.text),
            ].some((s) => /[\r\n]/.test(s)) ||
            q.folder.some((s) => s.includes("/")) ||
            q.tags.some((s) => s.includes(","))
          )
            throw Error("Для цих даних виберіть JSON.");
          const [prompt, ...options] = formatted(q, "keys").split("\n");
          return [
            "# " + q.folder.join(" / "),
            "@ " + q.tags.join(", "),
            prompt,
            "* " + q.weight,
            ...(options.length ? options : ["~"]),
          ].join("\n");
        })
        .join("\n\n");
    const a = el("a");
    a.download = "fiasko." + format;
    a.href = URL.createObjectURL(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  section.replaceChildren(
    el("h1", "Експорт · " + records.length),
    row(
      label("Вміст", mode),
      button("Копіювати", () =>
        box.copy(records.map((q) => formatted(q, mode.value)).join("\n\n")),
      ),
    ),
    box.node,
    row(
      button("TXT з ключами", () => download("txt")),
      button("JSON з ключами", () => download("json")),
      cancel("questions"),
    ),
  );
}
async function showTests(ticket) {
  const [tests, bank, snapshots] = await Promise.all(
    ["tests", "questions", "snapshots"].map((path) => api(path)),
  );
  if (ticket !== generation) return;
  section.append(button("Створити тест", () => editTest(bank), true));
  for (const t of tests)
    section.append(
      card(
        "tests",
        t,
        t.name,
        "Пулів: " + t.pools.length,
        (x) => editTest(bank, x),
        button("Підготувати 30 варіантів", async () => {
          const { id } = await api("snapshots", "POST", {
            testId: t.id,
            revision: t.revision,
          });
          await showSnapshot(id);
        }),
      ),
    );
  if (snapshots.length) section.append(el("h2", "Збережені знімки"));
  for (const s of snapshots)
    section.append(
      button(s.name + " · " + new Date(s.created).toLocaleString("uk"), () =>
        showSnapshot(s.id),
      ),
    );
}
function editTest(bank, test = {}, selected = new Set(bank.map((q) => q.id))) {
  const title = field(test.name),
    groups = el("div");
  function add(p = {}) {
    const name = field(p.name ?? "Пул " + (groups.children.length + 1)),
      draw = number(p.draw ?? 1),
      weight = number(p.weight ?? "");
    const source = select(
      { fixed: "Фіксований", dynamic: "Динамічний" },
      p.dynamic ? "dynamic" : "fixed",
    );
    const type = select({ "": "Усі", ...types }, p.type),
      folder = field(p.folder?.join("/")),
      tags = field(p.tags?.join(","));
    const random = field(p.random ?? true, "checkbox"),
      mixQ = field(p.mixQuestions ?? true, "checkbox"),
      mixO = field(p.mixOptions ?? true, "checkbox");
    const filters = row(
      label("Тип", type),
      label("Папка з підпапками", folder),
      label("Усі теги", tags),
    );
    const list = el("details", el("summary", "Вибір та винятки")),
      counts = el("p");
    const entries = bank.map((q) => {
      const state = select(
        { "": "За джерелом", include: "Включити", exclude: "Виключити" },
        p.include?.includes(q.id)
          ? "include"
          : p.exclude?.includes(q.id)
            ? "exclude"
            : "",
      );
      const required = field(p.required?.includes(q.id), "checkbox");
      list.append(row(label(q.prompt, state), label("Обов’язкове", required)));
      return { q, state, required };
    });
    const group = el(
      "article",
      row(label("Назва пулу", name), label("Джерело", source)),
      filters,
      list,
      row(
        label("Кількість для добору", draw),
        label("Вага замість банківської", weight),
      ),
      row(
        label("Випадковий добір", random),
        label("Перемішати питання", mixQ),
        label("Перемішати варіанти", mixO),
      ),
      counts,
      row(
        button("Вище", () => {
          if (group.previousElementSibling)
            groups.insertBefore(group, group.previousElementSibling);
        }),
        button("Вилучити пул", () => group.remove()),
      ),
    );
    group.read = () => {
      const ids = (fn) => entries.filter(fn).map((e) => e.q.id);
      return {
        name: name.value,
        draw: +draw.value,
        weight: weight.value ? +weight.value : null,
        dynamic: source.value === "dynamic",
        type: type.value,
        folder: split(folder.value, "/"),
        tags: split(tags.value, ","),
        random: random.checked,
        mixQuestions: mixQ.checked,
        mixOptions: mixO.checked,
        include: ids((e) => e.state.value === "include"),
        exclude: ids((e) => e.state.value === "exclude"),
        required: ids((e) => e.required.checked),
      };
    };
    // Keep explicit exceptions separate from the fixed selection.
    const states = {};
    let lastSource = source.value;
    source.oninput = () => {
      states[lastSource] = entries.map((e) => e.state.value);
      lastSource = source.value;
      entries.forEach((e, i) => {
        e.state.value = states[lastSource]?.[i] ?? "";
      });
    };
    group.oninput = () => {
      const pool = group.read();
      filters.hidden = !pool.dynamic;
      counts.textContent =
        "У банку: " +
        bank.length +
        " · Вибрано: " +
        bank.filter((q) => eligible(pool, q)).length +
        " · До варіанта: " +
        pool.draw;
    };
    group.oninput();
    groups.append(group);
  }
  function auto() {
    groups.replaceChildren();
    for (const [type, name] of Object.entries(types)) {
      const include = bank
        .filter((q) => selected.has(q.id) && q.type === type)
        .map((q) => q.id);
      if (include.length) add({ name, include, draw: include.length, type });
    }
  }
  if (test.pools) test.pools.forEach(add);
  else auto();
  section.replaceChildren(
    el("h1", "Редактор тесту"),
    form(
      "Зберегти тест",
      () =>
        save("tests", test, {
          name: title.value,
          pools: Array.from(groups.children, (g) => g.read()),
        }),
      label("Назва тесту", title),
      button("Згрупувати за типами", () => {
        if (confirm("Замінити поточні пули?")) auto();
      }),
      groups,
      row(
        button("Додати пул", () => add()),
        cancel("tests"),
      ),
    ),
  );
}
async function showSnapshot(id) {
  const ticket = ++generation;
  const snap = await api("snapshots/" + id);
  if (ticket !== generation) return;
  const questions = new Map(snap.questions.map((q) => [q.id, q]));
  const picker = select(
    Object.fromEntries(
      snap.totals.map((n, i) => [i, "Варіант " + (i + 1) + " · Вага " + n]),
    ),
  );
  const list = el("div"),
    box = copyBox();
  function ordered() {
    return snap.variants[picker.value].map((item) => {
      const q = questions.get(item.id);
      return {
        ...q,
        pool: snap.test.pools[item.pool].name,
        weight: item.weight,
        options: item.options.map((id) => q.options.find((o) => o.id === id)),
      };
    });
  }
  picker.onchange = () =>
    list.replaceChildren(
      ...ordered().map((q, i) =>
        el(
          "article",
          q.pool + " · Вага " + q.weight,
          el("h2", i + 1 + ". " + q.prompt),
          illustration(q),
          ...q.options.map((o) =>
            el(
              "div",
              (q.correct.includes(o.id) ? "Правильно · " : "") + o.text,
              illustration(o),
            ),
          ),
        ),
      ),
    );
  picker.onchange();
  section.replaceChildren(
    el("h1", snap.test.name + " · 30 варіантів"),
    snap.warning || new Set(snap.totals).size > 1
      ? "Увага! Сумарна вага варіантів може відрізнятися."
      : "Однакова сумарна вага.",
    row(
      label("Варіант", picker),
      button("Копіювати без ключів", () =>
        box.copy(
          ordered()
            .map((q) => formatted(q, "options"))
            .join("\n\n"),
        ),
      ),
      button("До тестів", () => openPage("tests")),
    ),
    box.node,
    list,
  );
}
