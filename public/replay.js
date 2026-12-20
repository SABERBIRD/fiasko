const replayLabels = {
  start: "Початок",
  resume: "Відновлення",
  open: "Відкрито питання",
  previous: "Назад",
  next: "Далі",
  jump: "Перехід",
  edit: "Редагування",
  toggle: "Вибір варіанта",
  clear: "Очищення",
  selection: "Виділення",
  copy: "Копіювання",
  visibility: "Видимість",
  focus: "Фокус",
  blur: "Втрата фокусу",
  offline: "Без мережі",
  online: "Зв’язок відновлено",
  submit: "Здача",
  received: "Отримано",
  timeout: "Час вичерпано",
  extension: "Час продовжено",
  snapshot: "Знімок",
  gap: "Пропуск даних",
  scroll: "Прокручування",
  pointer: "Рух мишею",
  press: "Клік мишею",
};
const filterNames = {
  sequence: "Копія → приховано → повернення → вставка",
  rapid: "Швидке завершення",
  bulk: "Велика вставка",
  regular: "Рівномірні інтервали",
  browser: "Спільний код браузера",
  still: "Клік без руху миші",
  automation: "Браузер під керуванням програми",
  quick: "Відповіді швидші за читання",
};
const laneNames = [
  "↔ Переходи",
  "✓ Вибір",
  "✎ Зміни",
  "↓ Вставки",
  "◐ Видимість і фокус",
  "… Без подій",
  "! Пропуски",
];
const replayTime = (t) =>
  durationText(t) + "." + String(Math.floor(t % 1000)).padStart(3, "0");
function eventText(e) {
  if (!e) return "До першої події";
  if (e.kind === "gap")
    return e.reason === "transfer"
      ? "Пропуск · зміна пристрою або доступу"
      : "Пропуск даних";
  if (e.kind === "copy") return "Копіювання · " + e.length + " симв.";
  if (e.kind === "edit" && typeof e.insert === "string")
    return (
      (e.source === "paste"
        ? "Вставка"
        : !e.source || e.source === "unknown"
          ? "Зміна без відомого джерела"
          : "Редагування") +
      " · додано " +
      e.insert.length +
      ", вилучено " +
      e.remove
    );
  if (e.kind === "visibility")
    return e.state === "hidden" ? "Сторінку приховано" : "Сторінка видима";
  if (e.kind === "pointer" && Number.isFinite(e.duration))
    return "Рухав мишею · " + (e.duration / 1000).toFixed(1) + " с";
  if (e.kind === "press")
    return e.moved === false ? "Клік без руху миші перед ним" : "Клік мишею";
  if (e.kind === "selection") {
    const parts = selectionParts(e.parts);
    if (parts) {
      const names = parts.map((p) =>
        p.part === "prompt"
          ? "текст питання"
          : p.part === "answer"
            ? "відповідь"
            : "варіант",
      );
      return "Виділення · " + [...new Set(names)].join(", ");
    }
  }
  return Object.hasOwn(replayLabels, e.kind)
    ? replayLabels[e.kind]
    : "Інша подія";
}
function laneFor(e) {
  if (["toggle", "selection"].includes(e.kind)) return 1;
  if (e.kind === "edit" && e.source === "paste") return 3;
  if (["edit", "clear", "copy"].includes(e.kind)) return 2;
  if (["visibility", "focus", "blur"].includes(e.kind)) return 4;
  if (["gap", "offline"].includes(e.kind)) return 6;
  return 0;
}
function drawLanes(index, jump) {
  const lanes = laneNames.map(() => new Map());
  let last = 0;
  const bucket = (t) =>
    Math.min(59, Math.floor((t * 60) / (index.duration || 1)));
  index.events.forEach((e, i) => {
    if (
      e.time - last > 5000 &&
      e.kind !== "gap" &&
      index.events[i - 1]?.kind !== "gap"
    )
      lanes[5].set(bucket(last), {
        title: "Пауза " + replayTime(e.time - last),
        i,
      });
    const group = lanes[laneFor(e)],
      key = bucket(e.time);
    if (!group.has(key)) group.set(key, { title: eventText(e), i });
    last = e.time;
  });
  const panel = el("div");
  lanes.forEach((entries, n) => {
    const rail = el("div");
    rail.className = "replay-rail";
    for (const [slot, { title, i }] of entries) {
      const marker = button(laneNames[n].split(" ")[0], () => jump(i));
      marker.title = title + " · " + replayTime(index.events[i].time);
      marker.setAttribute("aria-label", marker.title);
      marker.style.gridColumn = String(slot + 1);
      rail.append(marker);
    }
    const line = el("div", el("span", laneNames[n]), rail);
    line.className = "replay-lane";
    panel.append(line);
  });
  return panel;
}
function showFrame(node, items, state) {
  if (!state.known) {
    node.replaceChildren(
      el("h2", "Пропуск даних"),
      "Стан відповідей невідомий до наступного знімка.",
    );
    return;
  }
  const q = items.find((x) => x.id === state.q);
  if (!q) return;
  const answer = state.draft[q.id];
  node.replaceChildren(
    el(
      "p",
      "Питання " +
        (items.indexOf(q) + 1) +
        " з " +
        items.length +
        " · " +
        (state.visibility === "visible"
          ? "сторінка видима"
          : state.visibility === "hidden"
            ? "сторінка прихована"
            : "видимість невідома") +
        (state.focus === null
          ? ""
          : state.focus
            ? " · є фокус"
            : " · без фокусу"),
    ),
    el("h2", ...marked(q.prompt, state.highlight, "prompt")),
    illustration(q),
  );
  if (q.type === "written") {
    const text = answer ?? "",
      value = el("div");
    value.className = "replay-text";
    const [from, to] = state.selection ?? [];
    if (
      Number.isInteger(from) &&
      Number.isInteger(to) &&
      from >= 0 &&
      to >= from &&
      to <= text.length
    )
      value.append(
        text.slice(0, from),
        el("mark", text.slice(from, to) || "│"),
        text.slice(to),
      );
    else value.textContent = text || "Без відповіді";
    node.append(value);
  } else
    for (const o of q.options)
      node.append(
        el(
          "div",
          answer?.includes(o.id) ? "✓ " : "○ ",
          ...marked(o.text, state.highlight, "o:" + o.id),
          illustration(o),
        ),
      );
}
// Text with the learner's selection inside it shown as <mark>.
function marked(text, highlight, part) {
  const p = highlight?.find((x) => x.part === part);
  if (!p || p.to > text.length) return [text];
  return [
    text.slice(0, p.from),
    el("mark", text.slice(p.from, p.to)),
    text.slice(p.to),
  ];
}
function comparisonTable(metric, peers) {
  if (!metric) return el("p", "Немає спостережень для питання.");
  const columns = {
    delay: "До першої відповіді, с",
    dwell: "На питанні, с",
    visible: "Видима сторінка, с",
    hidden: "Прихована сторінка, с",
    edits: "Зміни тексту",
    corrections: "Зміни з вилученням",
    inserted: "Додано символів",
    pasted: "Вставлено символів",
    pasteSize: "Медіанний розмір вставки",
    share: "Частка вставленого, %",
    interval: "Медіана між змінами, с",
  };
  const table = el(
    "table",
    el(
      "tr",
      ...["Показник", "Учень", "Медіана класу", "Кількість"].map((s) =>
        el("th", s),
      ),
    ),
  );
  for (const [key, title] of Object.entries(columns)) {
    const samples = peers
      .map((p) => p.questions.find((q) => q.id === metric.id)?.[key])
      .filter(Number.isFinite);
    const format = (n) =>
      Number.isFinite(n)
        ? (n / (title.endsWith(", с") ? 1000 : 1)).toLocaleString("uk", {
            maximumFractionDigits: 2,
          })
        : "—";
    table.append(
      el(
        "tr",
        el("td", title),
        el("td", format(metric[key])),
        el("td", format(median(samples))),
        el("td", String(samples.length)),
      ),
    );
  }
  const wrapper = el("div", table);
  wrapper.className = "table-wrap";
  return wrapper;
}
async function replayView(run, attemptId, link) {
  const ticket = ++generation,
    path = "runs/" + run.id + "/replay";
  const learner = (id) =>
    run.roster.find(
      (s) => s.seat === run.attempts.find((a) => a.id === id)?.seat,
    )?.name ?? "Учень";
  const age = el("p"),
    main = el("div"),
    heading = el("h1", "Перебіг роботи · " + learner(attemptId));
  section.replaceChildren(
    heading,
    row(
      button("До класу", () => runView(run.id, link)),
      age,
    ),
    main,
  );
  let cursor = "",
    index,
    items,
    summary,
    peers = [],
    at = 0,
    live = true,
    playing = false,
    lastTick = performance.now(),
    latest = 0,
    lastFrame = -1,
    failed = false;
  const play = button(
    "Відтворити",
    () => {
      if (playing) {
        playing = false;
        paint();
        return;
      }
      if (at >= index.duration) at = 0;
      live = false;
      playing = true;
      lastTick = performance.now();
      paint();
    },
    true,
  );
  const speed = select({ 1: "×1", 2: "×2", 4: "×4", 8: "×8", 16: "×16" });
  const skip = field(false, "checkbox"),
    slider = field(0, "range"),
    time = el("strong"),
    event = el("p"),
    frame = el("article"),
    lanes = el("div"),
    comparison = el("div"),
    patterns = el("div");
  slider.min = 0;
  slider.step = 1;
  slider.setAttribute("aria-label", "Час відтворення");
  const choose = el("select"),
    filter = select({ "": "Усі роботи", ...filterNames });
  const jump = (i) => {
    status.textContent = "";
    if (i < 0 || i >= index.events.length) {
      status.textContent = "Наступної події немає.";
      return;
    }
    at = index.events[i].time;
    live = false;
    playing = false;
    paint(i);
  };
  choose.onchange = () =>
    jump(
      index.events.findIndex((e) => e.q === choose.value && e.kind !== "gap"),
    );
  slider.oninput = () => {
    at = +slider.value;
    live = false;
    playing = false;
    paint();
  };
  const next = (fn) =>
    jump(index.events.findIndex((e, i) => i > lastFrame && fn(e)));
  function paint(exact) {
    if (!index?.events.length) return;
    const i = exact ?? index.countAt(at) - 1;
    slider.value = at;
    time.textContent =
      (live ? "НАЖИВО · " : "") +
      replayTime(at) +
      " / " +
      replayTime(index.duration);
    play.textContent = playing ? "Пауза" : "Відтворити";
    if (i === lastFrame) return;
    lastFrame = i;
    const state = index.seekIndex(i + 1);
    event.textContent =
      eventText(index.events[i]) +
      " · № " +
      state.seq +
      " · Сеанс " +
      state.generation;
    choose.value = state.q;
    if (state.submitted) event.textContent += " · Роботу завершено";
    showFrame(frame, items, state);
  }
  function showPeers() {
    const matches = peers.filter(
      (p) => !filter.value || p.flags.includes(filter.value),
    );
    patterns.replaceChildren(el("p", "Знайдено робіт: " + matches.length));
    for (const p of matches)
      patterns.append(button(learner(p.id), () => replayView(run, p.id, link)));
  }
  filter.onchange = showPeers;
  const metricPicker = el("select");
  function compare() {
    comparison.replaceChildren(
      comparisonTable(
        summary.questions.find((q) => q.id === metricPicker.value),
        peers,
      ),
    );
  }
  metricPicker.onchange = compare;
  async function loadPeers() {
    const rows = [];
    let offset = 0;
    do {
      const page = await api(path + "?compare=1&offset=" + offset);
      if (ticket !== generation) return;
      rows.push(...page.summaries);
      offset = page.next;
    } while (offset !== null);
    peers = rows;
    compare();
    showPeers();
  }
  function layout() {
    choose.replaceChildren();
    metricPicker.replaceChildren();
    items.forEach((q, i) => {
      for (const menu of [choose, metricPicker])
        menu.add(new Option(i + 1 + ". " + q.prompt.slice(0, 70), q.id));
    });
    main.replaceChildren(
      row(
        play,
        label("Швидкість", speed),
        label("Пропускати паузи", skip),
        button("НАЖИВО", () => {
          playing = false;
          live = true;
          at = index.duration;
          paint();
        }),
      ),
      time,
      slider,
      row(
        button("Попередня подія", () => jump(lastFrame - 1)),
        button("Наступна подія", () => jump(lastFrame + 1)),
        button("Наступна вставка", () =>
          next((e) => e.kind === "edit" && e.source === "paste"),
        ),
        button("Наступне приховування", () =>
          next((e) => e.kind === "visibility" && e.state === "hidden"),
        ),
      ),
      label("Перейти до питання", choose),
      event,
      frame,
      lanes,
      el("h2", "Порівняння за весь час роботи"),
      label("Питання для порівняння", metricPicker),
      comparison,
      el(
        "p",
        "Враховано відомі проміжки часу. Розмір вставок не визначає швидкість набору.",
      ),
      el("h2", "Фільтри робіт класу"),
      label("Події", filter),
      el(
        "p",
        "Ознаки для перегляду не підтверджують авторство чи порушення. Велика вставка — від 50 символів за одну зміну. Швидке завершення — менше 10 с на питання. Рівномірність — чотири інтервали з розкидом до 50 мс.",
      ),
      patterns,
      button("Оновити порівняння", loadPeers),
    );
  }
  async function refresh() {
    if (ticket !== generation) return;
    try {
      const data = await api(
        path +
          "?attempt=" +
          encodeURIComponent(attemptId) +
          "&cursor=" +
          cursor,
      );
      if (ticket !== generation) return;
      failed = false;
      if (!data.unchanged) {
        cursor = data.cursor;
        latest = performance.now() - (data.now - data.received);
        const initial = !index?.events.length;
        items = data.items;
        index = indexReplay(items, data.events);
        if (!index.events.length) {
          playing = false;
          main.replaceChildren(
            el("p", "Історія ще не надійшла або строк її зберігання минув."),
          );
        } else {
          summary = replayMetrics(items, index.events);
          if (initial) {
            layout();
            loadPeers().catch(
              () => (patterns.textContent = "Порівняння недоступне."),
            );
          }
          slider.max = index.duration;
          if (live) at = index.duration;
          else at = Math.min(at, index.duration);
          lanes.replaceChildren(drawLanes(index, jump));
          const pinned =
            !live && !playing && index.events[lastFrame]?.time === at
              ? lastFrame
              : undefined;
          lastFrame = -2;
          paint(pinned);
          compare();
        }
      }
    } catch {
      failed = true;
    }
    if (ticket === generation) setTimeout(refresh, 10000);
  }
  const timer = setInterval(() => {
    if (ticket !== generation) {
      clearInterval(timer);
      return;
    }
    age.textContent = failed
      ? "Дані застаріли. Перевірте зв’язок."
      : !index
        ? "Завантаження…"
        : "Останні дані " +
          Math.max(0, Math.floor((performance.now() - latest) / 1000)) +
          " с тому";
    if (!playing || !index?.events.length) return;
    const now = performance.now();
    if (
      skip.checked &&
      index.events[lastFrame + 1]?.time - at > 5000 &&
      index.events[lastFrame + 1].kind !== "gap" &&
      index.events[lastFrame]?.kind !== "gap"
    )
      at = index.events[lastFrame + 1].time;
    else
      at = Math.min(
        index.duration,
        at + (now - lastTick) * Number(speed.value),
      );
    lastTick = now;
    if (at >= index.duration) playing = false;
    paint();
  }, 80);
  await refresh();
}
