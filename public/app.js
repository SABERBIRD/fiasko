const section = document.querySelector("section"),
  nav = document.querySelector("nav"),
  status = document.querySelector("[role=status]"),
  theme = document.querySelector("#theme");
const system = window.matchMedia?.("(prefers-color-scheme: light)");
function paint() {
  document.documentElement.dataset.theme =
    theme.value === "auto" ? (system?.matches ? "light" : "dark") : theme.value;
}
try {
  theme.value = localStorage.theme || "auto";
} catch {}
system?.addEventListener("change", paint);
theme.onchange = () => {
  paint();
  try {
    localStorage.theme = theme.value;
  } catch {}
};
paint();

function el(tag, ...children) {
  const node = document.createElement(tag);
  node.append(...children);
  return node;
}
function row(...items) {
  const r = el("div", ...items);
  r.className = "row";
  return r;
}
function label(text, input) {
  return el("label", text, input);
}
function field(value = "", type = "text") {
  const input = el(type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") input.type = type;
  if (type === "checkbox") input.checked = !!value;
  else input.value = value;
  return input;
}
function select(values, current) {
  const s = el("select");
  for (const [value, text] of Object.entries(values))
    s.add(new Option(text, value));
  if (current !== undefined) s.value = current;
  return s;
}
function action(fn) {
  return async (event) => {
    event.preventDefault();
    status.textContent = "";
    try {
      await fn();
    } catch (error) {
      status.textContent = error.message;
      status.scrollIntoView();
    }
  };
}
function button(text, fn, primary = false) {
  const b = el("button", text);
  b.type = "button";
  b.onclick = action(fn);
  if (primary) b.className = "primary";
  return b;
}
function form(text, fn, ...items) {
  const submit = el("button", text);
  submit.type = "submit";
  const f = el("form", ...items, submit);
  f.onsubmit = action(async () => {
    submit.disabled = true;
    try {
      await fn();
    } finally {
      submit.disabled = false;
    }
  });
  return f;
}
// Fallbacks for Safari before 15.4 and 16 (iOS 15 phones are still common in classrooms).
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
function timeoutSignal(ms) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
async function api(path, method = "GET", body) {
  const res = await fetch("/api/teacher/" + path, {
    method,
    body: JSON.stringify(body),
  }).catch(() => {
    throw Error("Немає зв’язку із сервером.");
  });
  const data = await res.json();
  if (!res.ok) {
    if (
      res.status === 401 &&
      !["session", "kdf", "account", "recover"].includes(path)
    )
      login();
    throw Error(data.error);
  }
  return data;
}
let generation = 0;
// Keys stay in memory for this tab only (stage 1 does not encrypt data yet).
let vault = null;
async function post(path, body) {
  return api(path, "POST", body);
}
function passwordField(autocomplete) {
  const input = field("", "password");
  input.autocomplete = autocomplete;
  input.minLength = 10;
  input.required = true;
  return input;
}
function emailField() {
  const input = field("", "email");
  input.autocomplete = "username";
  input.required = true;
  return input;
}
function showPhrase(phrase, done) {
  const saved = field(false, "checkbox"),
    next = button("Продовжити", done, true);
  next.disabled = true;
  saved.onchange = () => (next.disabled = !saved.checked);
  const code = el("p", el("code", phrase));
  code.className = "phrase";
  section.replaceChildren(
    el("h1", "Фраза відновлення"),
    el(
      "p",
      "Запишіть її та збережіть у надійному місці. Вона потрібна, якщо ви забудете пароль. Ми не зберігаємо ні пароль, ні цю фразу, тому без них дані не повернути.",
    ),
    code,
    label("Я зберіг фразу в надійному місці", saved),
    next,
  );
}
function login(mode = "signin") {
  generation++;
  vault = null;
  nav.replaceChildren();
  const email = emailField();
  const switcher = row(
    mode === "signin"
      ? button("Створити обліковий запис", () => login("signup"))
      : button("Уже є обліковий запис", () => login("signin")),
    mode === "recover" ? "" : button("Забули пароль?", () => login("recover")),
  );
  if (mode === "signup") {
    const invite = field("", "password"),
      password = passwordField("new-password"),
      repeat = passwordField("new-password");
    invite.autocomplete = "off";
    section.replaceChildren(
      el("h1", "Новий обліковий запис"),
      form(
        "Створити",
        async () => {
          if (password.value !== repeat.value)
            throw Error("Паролі не збігаються.");
          status.textContent = "Створюємо ключі…";
          const made = await createKeys(password.value);
          await post("account", {
            invite: invite.value,
            email: email.value,
            ...made.request,
          });
          const pw = await passwordKeys(password.value, made.request.kdf);
          vault = await unlockKeys(made.request.keys, pw.wrap);
          status.textContent = "";
          showPhrase(made.phrase, () => openPage());
        },
        label("Код запрошення", invite),
        label("Пошта", email),
        label("Пароль, щонайменше 10 знаків", password),
        label("Повторіть пароль", repeat),
      ),
      switcher,
    );
    return;
  }
  if (mode === "recover") {
    const phrase = field(""),
      password = passwordField("new-password");
    phrase.autocomplete = "off";
    section.replaceChildren(
      el("h1", "Відновлення доступу"),
      form(
        "Відновити",
        async () => {
          const rk = await recoveryKeys(phrase.value);
          const { keys } = await post("recover", {
            email: email.value,
            recovery: rk.auth,
          });
          const accountKey = await openAccountKey(
            keys.byRecovery,
            rk.wrap,
            true,
          );
          const next = await rewrapPassword(keys, accountKey, password.value);
          await api("account", "PUT", { proof: rk.auth, ...next });
          vault = await unlockKeys(next.keys, rk.wrap, "byRecovery");
          await openPage();
        },
        label("Пошта", email),
        label("Фраза відновлення", phrase),
        label("Новий пароль, щонайменше 10 знаків", password),
      ),
      switcher,
    );
    return;
  }
  const password = passwordField("current-password");
  const legacy = field("", "password");
  legacy.autocomplete = "current-password";
  section.replaceChildren(
    el("h1", "Кабінет учителя"),
    form(
      "Увійти",
      async () => {
        status.textContent = "Перевіряємо пароль…";
        const kdf = await post("kdf", { email: email.value });
        const pw = await passwordKeys(password.value, kdf);
        const { keys } = await post("session", {
          email: email.value,
          auth: pw.auth,
        });
        vault = await unlockKeys(keys, pw.wrap);
        status.textContent = "";
        await openPage();
      },
      label("Пошта", email),
      label("Пароль", password),
    ),
    switcher,
    el("h2", "Старий вхід"),
    form(
      "Увійти ключем",
      async () => {
        await post("session", { password: legacy.value });
        await openPage();
      },
      label("Ключ учителя", legacy),
    ),
  );
}
async function accountPanel(ticket) {
  const info = await api("account").catch(() => null);
  if (!info || generation !== ticket) return;
  const current = passwordField("current-password"),
    next = passwordField("new-password"),
    confirm = passwordField("current-password");
  async function open(password) {
    const pw = await passwordKeys(password, info.kdf);
    const accountKey = await openAccountKey(
      info.keys.byPassword,
      pw.wrap,
      true,
    );
    return { pw, accountKey };
  }
  section.append(
    el("h2", "Обліковий запис"),
    el("p", info.email),
    form(
      "Змінити пароль",
      async () => {
        const { pw, accountKey } = await open(current.value);
        const changed = await rewrapPassword(info.keys, accountKey, next.value);
        await api("account", "PUT", { proof: pw.auth, ...changed });
        Object.assign(info, { kdf: changed.kdf, keys: changed.keys });
        current.value = next.value = "";
        status.textContent = "Пароль змінено.";
      },
      label("Поточний пароль", current),
      label("Новий пароль, щонайменше 10 знаків", next),
    ),
    form(
      "Створити нову фразу відновлення",
      async () => {
        const { pw, accountKey } = await open(confirm.value);
        const fresh = await rewrapRecovery(info.keys, accountKey);
        await api("account", "PUT", {
          proof: pw.auth,
          kdf: info.kdf,
          auth: pw.auth,
          recovery: fresh.recovery,
          keys: fresh.keys,
        });
        showPhrase(fresh.phrase, () => openPage("settings"));
      },
      label("Пароль для підтвердження", confirm),
    ),
  );
}
const pages = {
  questions: "Банк питань",
  tests: "Тести",
  classes: "Класи",
  runs: "Проведення",
  results: "Результати",
  settings: "Налаштування",
};
async function openPage(kind = "questions") {
  const ticket = ++generation;
  nav.replaceChildren();
  for (const [key, title] of Object.entries(pages)) {
    const b = button(title, () => openPage(key));
    if (key === kind) b.setAttribute("aria-current", "page");
    nav.append(b);
  }
  nav.append(
    button("Вийти", async () => {
      await api("session", "DELETE");
      login();
    }),
  );
  section.replaceChildren(el("h1", pages[kind]));
  if (kind === "settings") {
    section.append("Виберіть тему у верхній частині сторінки.");
    await privacyPage(ticket);
    await profilesPanel(ticket);
    await accountPanel(ticket);
    return;
  }
  if (kind === "results") return resultsPage(ticket);
  if (kind === "runs") return runsPage(ticket);
  if (kind === "tests") return showTests(ticket);
  if (!["questions", "classes"].includes(kind)) {
    section.append("Розділ у розробці.");
    return;
  }
  const records = await api(kind);
  if (ticket !== generation) return;
  if (kind === "questions") bank(records);
  else {
    section.append(button("Створити клас", () => editClass(), true));
    for (const c of records)
      section.append(
        card(
          kind,
          c,
          c.name,
          c.students.filter((s) => !s.archived).length + " учн.",
          editClass,
        ),
      );
  }
}
function card(kind, item, title, detail, edit, ...actions) {
  return el(
    "article",
    el("h2", title),
    detail,
    row(
      button("Редагувати", () => edit(item)),
      ...actions,
      button("Архівувати", async () => {
        if (confirm("Перенести до архіву?")) {
          await api(kind + "/" + item.id, "DELETE", {
            revision: item.revision,
          });
          await openPage(kind);
        }
      }),
    ),
  );
}
async function save(kind, item, data) {
  await api(kind + (item.id ? "/" + item.id : ""), item.id ? "PUT" : "POST", {
    ...data,
    revision: item.revision,
  });
  await openPage(kind);
  status.textContent = "Збережено.";
}
function cancel(kind) {
  return button("Скасувати", () => openPage(kind));
}
function editClass(c = { students: [] }) {
  const name = field(c.name),
    paste = field("", "textarea"),
    size = field("", "number"),
    list = el("div");
  size.min = 1;
  size.max = 500;
  const entries = [];
  function add(s) {
    const full = field(s.name),
      short = field(s.label),
      archive = field(s.archived, "checkbox");
    entries.push(() => ({
      id: s.id,
      name: full.value,
      label: short.value,
      archived: archive.checked,
    }));
    list.append(
      row(
        label("Ім’я та прізвище", full),
        label("Короткий підпис", short),
        label("До архіву", archive),
      ),
    );
  }
  c.students.forEach(add);
  function preview() {
    const names = paste.value
      .split(/\r?\n/)
      .map((x) => x.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    if (!names.length && size.value)
      for (let i = 1; i <= Math.min(500, +size.value); i++)
        names.push("Учень " + (entries.length + i));
    if (!names.length || names.length + entries.length > 500)
      throw Error("Додайте від 1 до 500 учнів на клас.");
    const used = new Set(entries.map((read) => read().label.toLowerCase()));
    for (const name of names) {
      const [first, last] = name.split(" ");
      const base = first + (last ? " " + last[0] + "." : "");
      let label = base,
        n = 1;
      while (used.has(label.toLowerCase())) label = base + " " + ++n;
      used.add(label.toLowerCase());
      add({ name, label });
    }
    paste.value = size.value = "";
  }
  section.replaceChildren(
    el("h1", "Список класу"),
    form(
      "Зберегти клас",
      () => {
        if (paste.value.trim() || size.value)
          throw Error("Спочатку перегляньте список.");
        return save("classes", c, {
          name: name.value,
          students: entries.map((read) => read()),
        });
      },
      label("Назва класу", name),
      label("Вставте імена та прізвища з таблиці, по одному в рядку", paste),
      label("Або кількість учнів", size),
      button("Додати до перегляду", preview),
      list,
      cancel("classes"),
    ),
  );
}
const types = {
  single: "Одна відповідь",
  multiple: "Кілька відповідей",
  written: "Письмова відповідь",
};
const split = (s, separator) =>
  s
    .split(separator)
    .map((x) => x.trim())
    .filter(Boolean);
function number(n) {
  const x = field(n, "number");
  x.step = "any";
  return x;
}
function editQuestion(q = {}) {
  const photo = imageField(q),
    prompt = field(q.prompt, "textarea"),
    folder = field(q.folder?.join(" / ")),
    tags = field(q.tags?.join(", ")),
    type = select(types, q.type),
    weight = number(q.weight ?? 1);
  const choices = el("div"),
    options = el("div");
  function add(o = {}) {
    const id = o.id || uuid(),
      text = field(o.text),
      key = field(q.correct?.includes(id), "checkbox");
    const photo = imageField(o),
      line = row(
        label("Варіант", text),
        photo.node,
        label("Правильний", key),
        button("Вилучити", () => line.remove()),
      );
    line.read = (assets) => ({
      ...photo.read(assets),
      text: text.value,
      id,
      key: key.checked,
    });
    options.append(line);
  }
  (q.options?.length ? q.options : [{}, {}]).forEach(add);
  choices.append(
    options,
    button("Додати варіант", () => add()),
  );
  type.onchange = () => (choices.hidden = type.value === "written");
  type.onchange();
  section.replaceChildren(
    el("h1", "Питання"),
    form(
      "Зберегти питання",
      () => {
        const assets = {},
          rows = choices.hidden
            ? []
            : Array.from(options.children, (line) => line.read(assets));
        return save("questions", q, {
          prompt: prompt.value,
          ...photo.read(assets),
          assets,
          folder: split(folder.value, "/"),
          tags: split(tags.value, ","),
          type: type.value,
          weight: +weight.value,
          options: rows.map(({ key, ...option }) => option),
          correct: rows.filter((o) => o.key).map((o) => o.id),
        });
      },
      label("Текст питання", prompt),
      photo.node,
      label("Папка / підпапка", folder),
      label("Теги через кому", tags),
      row(label("Тип", type), label("Вага", weight)),
      choices,
      cancel("questions"),
    ),
  );
}
function bank(records) {
  const search = field(),
    folder = field(),
    tags = field(),
    mode = select({ any: "Будь-який", all: "Усі" }),
    type = select({ "": "Усі", ...types });
  const from = field("", "date"),
    to = field("", "date"),
    media = select({ "": "Усі", yes: "Є", no: "Немає" }),
    usage = select({ "": "Усі", yes: "Використані", no: "Нові" });
  const filters = el(
    "details",
    el("summary", "Фільтри"),
    row(
      label("Папка з підпапками", folder),
      label("Тип", type),
      label("Теги через кому", tags),
      label("Збіг тегів", mode),
    ),
    row(
      label("Створено від", from),
      label("Створено до", to),
      label("Зображення", media),
      label("Використання", usage),
    ),
  );
  const selected = new Set(),
    count = el("p"),
    list = el("div"),
    weight = number(1);
  let matches = [];
  function counts() {
    count.textContent = `Знайдено ${matches.length} з ${records.length} · Вибрано ${selected.size}`;
  }
  function render() {
    const path = split(folder.value.toLowerCase(), "/"),
      wanted = split(tags.value.toLowerCase(), ",");
    matches = records.filter((q) => {
      const date = new Date(q.created).toISOString().slice(0, 10);
      const labels = q.tags.map((t) => t.toLowerCase());
      return (
        (!type.value || type.value === q.type) &&
        path.every((part, i) => q.folder[i]?.toLowerCase() === part) &&
        (!wanted.length ||
          wanted[mode.value === "all" ? "every" : "some"]((t) =>
            labels.includes(t),
          )) &&
        [q.prompt, ...q.options.map((o) => o.text)].some((s) =>
          s.toLowerCase().includes(search.value.toLowerCase()),
        ) &&
        date >= from.value &&
        (!to.value || date <= to.value) &&
        (!media.value ||
          (media.value === "yes") ===
            !!(q.media || q.options.some((o) => o.media))) &&
        (!usage.value || (usage.value === "yes") === !!q.usage)
      );
    });
    list.replaceChildren();
    for (const q of matches) {
      const check = field(selected.has(q.id), "checkbox");
      check.onchange = () => {
        if (check.checked) selected.add(q.id);
        else selected.delete(q.id);
        counts();
      };
      const detail = el(
        "div",
        label("Вибрати", check),
        illustration(q),
        [
          q.folder.join(" → "),
          ...q.tags,
          types[q.type],
          "Вага " + q.weight,
        ].join(" · "),
      );
      list.append(
        card(
          "questions",
          q,
          q.prompt,
          detail,
          editQuestion,
          button("Дублювати", () => editQuestion({ ...q, id: undefined })),
        ),
      );
    }
    counts();
  }
  search.oninput = filters.oninput = () => {
    selected.clear();
    render();
  };
  section.append(
    button("Створити питання", () => editQuestion(), true),
    row(
      button("Імпорт", () => importView(records)),
      button("Експорт", () =>
        exportView(
          selected.size ? records.filter((q) => selected.has(q.id)) : records,
        ),
      ),
      button("Створити тест із вибраних", () => {
        if (!selected.size) throw Error("Виберіть питання.");
        editTest(records, {}, selected);
      }),
    ),
    label("Пошук", search),
    filters,
    count,
    row(
      button("Вибрати всі знайдені", () => {
        matches.forEach((q) => selected.add(q.id));
        render();
      }),
      button("Зняти вибір", () => {
        selected.clear();
        render();
      }),
      label("Нова вага", weight),
      button("Змінити вагу", async () => {
        if (!selected.size) throw Error("Виберіть питання.");
        if (
          confirm(
            `Змінити вагу на ${weight.value} для ${selected.size} питань?`,
          )
        ) {
          await api("questions/weights", "PATCH", {
            ids: [...selected],
            weight: +weight.value,
          });
          await openPage();
        }
      }),
    ),
    list,
  );
  render();
}
api("session")
  .then(() => openPage())
  .catch((e) => {
    login();
    if (e.message !== "Увійдіть до кабінету.") status.textContent = e.message;
  });
