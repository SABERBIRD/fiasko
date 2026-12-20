const timeText = (ms) => new Date(ms).toLocaleTimeString("uk");
const durationText = (ms) => {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
};
function mergeRun(run, delta) {
  const map = new Map(run.attempts.map((a) => [a.id, a]));
  const pulses = new Set();
  for (const a of delta.attempts) {
    const old = map.get(a.id);
    if (a.receiptId > (old?.receiptId ?? 0)) pulses.add(a.id);
    map.set(a.id, a);
  }
  Object.assign(run, delta, { attempts: [...map.values()] });
  return pulses;
}
function contactLine(a, now) {
  const age = Math.max(0, now - a.received);
  const visibility =
    a.visibility === "visible"
      ? "сторінка видима"
      : a.visibility === "hidden"
        ? "сторінка прихована"
        : "видимість невідома";
  return [
    freshness(age),
    timeText(a.received) + " (" + Math.floor(age / 1000) + " с тому)",
    visibility,
  ].join(" · ");
}
function liveClock(run, ticket) {
  const banner = el("p"),
    clockText = el("p"),
    summary = el("p");
  banner.setAttribute("role", "status");
  section.append(banner, clockText, summary);
  let anchor = performance.now(),
    stale = false;
  function refresh() {
    const now = run.now + performance.now() - anchor;
    const delayed =
      stale || (!run.closed && performance.now() - anchor > 22000);
    const message =
      (delayed ? "Дані застаріли. Останнє оновлення " : "Оновлено ") +
      timeText(run.now);
    if (banner.textContent !== message) banner.textContent = message;
    banner.className = delayed ? "stale" : "";
    const end = run.closed ?? Math.min(now, run.deadline ?? now);
    clockText.textContent = run.started
      ? "Минуло " +
        durationText(end - run.started) +
        " · Залишилося " +
        durationText(run.closed ? 0 : run.deadline - now)
      : run.closed
        ? "Завершено"
        : "Лобі";
    const active = run.attempts.filter((a) => a.current);
    summary.textContent = [
      "Не входили: " + (run.roster.length - active.length),
      ...Object.entries(stateNames).map(
        ([state, title]) =>
          title + ": " + active.filter((a) => a.state === state).length,
      ),
      "Перевірити письмових: " +
        active
          .filter((a) => a.submitted)
          .reduce((n, a) => n + a.score.counts.pending, 0),
    ].join(" · ");
    for (const node of section.querySelectorAll("[data-contact]")) {
      const a = active.find((a) => a.id === node.dataset.contact);
      // Presence from the class socket counts as contact too.
      const seen = run.presence?.seen?.[a.id] ?? 0;
      if (a)
        node.textContent = contactLine(
          { ...a, received: Math.max(a.received, seen) },
          delayed ? run.now : now,
        );
    }
  }
  const timer = setInterval(() => {
    if (generation !== ticket) clearInterval(timer);
    else refresh();
  }, 1000);
  return (failed) => {
    stale = failed;
    if (!failed) anchor = performance.now();
    refresh();
  };
}
function pulse(dot) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  dot.animate?.(
    [
      { opacity: 0.55 },
      { opacity: 1, transform: "scale(1.6)", offset: 0.2 },
      { opacity: 0.55 },
    ],
    { duration: 600 },
  );
}
function matchesPanel(run) {
  const panel = el("div");
  if (run.agents?.length) {
    const article = el("article", el("h2", "Намагався зайти ШІ-агент"));
    for (const x of run.agents)
      article.append(
        el(
          "p",
          timeText(x.at) +
            (x.seat
              ? " · " + (run.roster.find((s) => s.seat === x.seat)?.name ?? "")
              : " · ім’я не вибрано"),
        ),
      );
    article.append(
      "Агент сам повідомив, що він ШІ. Сайт його не пустив. Це спостереження, не доказ, що учень списував.",
    );
    panel.append(article);
  }
  const groups = new Map();
  for (const a of run.attempts) {
    for (const o of a.observations) {
      const items = groups.get(o.alias) ?? [];
      items.push({
        ...o,
        seat: a.seat,
        name: run.roster.find((s) => s.seat === a.seat)?.name,
        end: o.generation === a.generation ? a.received : o.time,
      });
      groups.set(o.alias, items);
    }
  }
  for (const [alias, items] of groups) {
    if (new Set(items.map((x) => x.seat)).size < 2) continue;
    const article = el(
      "article",
      el("h2", "Цей браузер уже використовували під іншим іменем"),
      alias,
    );
    items.sort((a, b) => a.time - b.time);
    for (const x of items) {
      const overlap = items.some(
        (y) => y.seat !== x.seat && x.time < y.end && y.time < x.end,
      );
      article.append(
        el(
          "p",
          x.name +
            " · " +
            timeText(x.time) +
            " – " +
            timeText(Math.max(x.time, x.end)) +
            (overlap ? " · Перетин інтервалів зв’язку" : ""),
        ),
      );
    }
    article.append("Спільний браузер не підтверджує особу.");
    panel.append(article);
  }
  return panel;
}
function gradeControls(a, scores) {
  const scale = number(a.scale),
    grade = number(a.grade ?? ""),
    output = el("p"),
    suggest = button("Використати рекомендацію", () => {
      grade.value = calculate().suggestion ?? "";
    });
  scale.min = 1;
  scale.max = 100;
  scale.step = 1;
  grade.min = 1;
  grade.step = 1;
  const marks = () =>
    Object.fromEntries(
      scores
        .filter(([, f]) => f.value !== "")
        .map(([key, f]) => [key, +f.value]),
    );
  function calculate() {
    const result = score(a.assignment, a.draft, marks());
    const { percent, suggestion } = assessment(result, +scale.value);
    const valid =
      scale.value &&
      scale.checkValidity() &&
      scores.every(([, f]) => f.checkValidity());
    output.textContent = !valid
      ? "Перевірте бали та шкалу."
      : [
          "Правильних: " + result.counts.correct,
          "Неправильних: " + result.counts.incorrect,
          "Пропущено: " + result.counts.blank,
          "Очікують перевірки: " + result.counts.pending,
          "Бали: " + result.earned + " з " + result.possible,
          (result.counts.pending ? "Попередньо: " : "Перевірено: ") +
            (percent == null
              ? "немає перевірених балів"
              : percent.toFixed(1) +
                "% (" +
                result.earned +
                " / " +
                result.assessed +
                ")"),
          suggestion == null
            ? "Рекомендація після перевірки"
            : "Рекомендація: " +
              suggestion +
              " · " +
              scale.value +
              " × " +
              result.earned +
              " / " +
              result.possible +
              ", округлення до цілого від 1 до " +
              scale.value,
        ].join(" · ");
    grade.max = scale.value;
    grade.disabled = suggest.disabled = !valid || suggestion === null;
    return { suggestion };
  }
  for (const input of [scale, ...scores.map(([, f]) => f)])
    input.oninput = calculate;
  calculate();
  return {
    node: el(
      "article",
      output,
      row(
        label("Шкала", scale),
        suggest,
        label("Оцінка (необов’язково)", grade),
      ),
    ),
    values: () => ({
      revision: a.revision,
      scale: +scale.value,
      grade: grade.disabled || grade.value === "" ? null : +grade.value,
      marks: marks(),
    }),
  };
}
async function resultsPage(ticket) {
  const runs = await api("runs");
  if (ticket !== generation) return;
  if (!runs.length) {
    section.append("Ще немає проведень.");
    return;
  }
  const picker = menu(
    runs.map((r) => ({
      id: r.id,
      name:
        r.className +
        " · " +
        r.name +
        " · " +
        new Date(r.created).toLocaleString("uk"),
    })),
  );
  const output = el("div");
  section.append(label("Проведення", picker), output);
  async function load() {
    const id = picker.value;
    const run = await api("runs/" + id + "/changes?after=0");
    if (ticket !== generation || picker.value !== id) return;
    const headers = [
      "Учень",
      "Стан",
      "Спроба",
      "Правильні",
      "Неправильні",
      "Пропущені",
      "Очікують перевірки",
      "Бали",
      "Можливі",
      "Перевірена вага",
      "Відсоток",
      "Шкала",
      "Рекомендація",
      "Оцінка",
    ];
    const rows = run.roster.map((s) => {
      const a = run.attempts.find((x) => x.current && x.seat === s.seat);
      if (!a?.submitted)
        return [
          s.name,
          a ? stateNames[a.state] : "Не входили",
          a?.ordinal ?? "",
          ...Array(headers.length - 3).fill(""),
        ];
      const { counts, earned, possible, assessed } = a.score;
      return [
        s.name,
        "Здано",
        a.ordinal,
        counts.correct,
        counts.incorrect,
        counts.blank,
        counts.pending,
        earned,
        possible,
        assessed,
        a.percent?.toFixed(2),
        a.scale,
        a.suggestion,
        a.grade,
      ];
    });
    const done = run.attempts.filter((a) => a.current && a.submitted);
    const reviewed = done.filter(
      (a) => !a.score.counts.pending && a.percent != null,
    );
    const table = el(
      "table",
      el("thead", el("tr", ...headers.map((h) => el("th", h)))),
      el(
        "tbody",
        ...rows.map((row) =>
          el("tr", ...row.map((v) => el("td", String(v ?? "—")))),
        ),
      ),
    );
    const wrap = el("div", table);
    wrap.className = "table-wrap";
    output.replaceChildren(
      el(
        "p",
        "Здано " +
          done.length +
          " з " +
          run.roster.length +
          " · Перевірено " +
          reviewed.length +
          " · Середній відсоток перевірених: " +
          (reviewed.length
            ? (
                reviewed.reduce((n, a) => n + a.percent, 0) / reviewed.length
              ).toFixed(1) + "%"
            : "—"),
      ),
      row(
        button("Відкрити проведення", () => runView(id)),
        button("Завантажити CSV", () => {
          const a = el("a");
          a.download = "fiasko-results.csv";
          a.href = URL.createObjectURL(
            new Blob([csv([headers, ...rows])], {
              type: "text/csv;charset=utf-8",
            }),
          );
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }),
      ),
      wrap,
    );
  }
  picker.onchange = action(load);
  await load();
}
async function profilesPanel(ticket) {
  const { enabled, rows } = await api("profiles");
  if (ticket !== generation) return;
  section.append(
    el("h2", "Історія браузерів"),
    el(
      "p",
      "Випадкові коди допомагають помітити спільне використання браузера. Вони не визначають пристрій чи особу.",
    ),
    button(
      enabled
        ? "Вимкнути й видалити зв’язки між проведеннями"
        : "Увімкнути історію між проведеннями",
      async () => {
        if (
          !confirm(
            enabled
              ? "Видалити всі зв’язки між проведеннями?"
              : "Школа погодила порівняння входів за останні шість місяців і повідомила учнів?",
          )
        )
          return;
        await api("profiles", "PUT", { enabled: !enabled });
        await openPage("settings");
      },
    ),
  );
  if (!enabled) return;
  const learners = new Map(),
    profiles = new Map();
  for (const entry of rows) {
    for (const [map, key] of [
      [learners, entry.learner],
      [profiles, entry.alias],
    ]) {
      const group = map.get(key) ?? [];
      group.push(entry);
      map.set(key, group);
    }
  }
  for (const entries of learners.values())
    section.append(
      el(
        "p",
        entries[0].className +
          " · " +
          entries[0].name +
          " · Браузерів: " +
          new Set(entries.map((e) => e.alias)).size +
          " · Проведень: " +
          new Set(entries.map((e) => e.run)).size,
      ),
    );
  for (const [alias, entries] of profiles) {
    const first = entries[0];
    const card = el(
      "article",
      el("h2", alias + (first.shared ? " · Спільний комп’ютер" : "")),
      "Учнів: " +
        new Set(entries.map((x) => x.learner)).size +
        " · Проведень: " +
        new Set(entries.map((x) => x.run)).size,
    );
    for (const x of entries) {
      const overlap = entries.some(
        (y) =>
          x.learner !== y.learner &&
          x.admitted < y.lastAnswer &&
          y.admitted < x.lastAnswer,
      );
      card.append(
        el(
          "p",
          x.className +
            " · " +
            x.name +
            " · " +
            new Date(x.admitted).toLocaleString("uk") +
            " – " +
            timeText(x.lastAnswer) +
            (overlap
              ? " · Перетин інтервалів роботи"
              : " · Без зафіксованого перетину"),
        ),
      );
    }
    card.append(
      button(
        first.shared ? "Зняти позначку" : "Позначити спільним",
        async () => {
          await api("profiles", "PATCH", {
            attempt: first.attempt,
            generation: first.generation,
            shared: !first.shared,
          });
          await openPage("settings");
        },
      ),
    );
    section.append(card);
  }
}
